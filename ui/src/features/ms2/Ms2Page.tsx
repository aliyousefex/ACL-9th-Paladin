import { useMemo, useState } from "react";
import { ErrorNote, LightsLoader } from "../../components/Bits";
import { loadGraph, loadMilestone2, useResource } from "../../lib/data";
import type { GraphFile } from "../../lib/graph";
import type { Milestone2File } from "../../lib/knowledgeGraph";
import { href } from "../../lib/router";
import { EntityDetail } from "./EntityDetail";
import { Ms2GraphCanvas } from "./Ms2GraphCanvas";
import { QuerySection } from "./QuerySection";
import { SchemaDiagram } from "./SchemaDiagram";
import { SeasonScrubber } from "./SeasonScrubber";
import { availableSeasons, constructorChanges, createMs2Data, searchMs2Entities, type EntityKind } from "./data";
import { buildEgoScene, buildQueryScene, buildSeasonScene, filterScene, type EdgeKind, type Scene } from "./scenes";

const fmt = (n: number): string => n.toLocaleString("en-GB");

const ENTITY_KINDS: readonly { id: EntityKind; label: string }[] = [
  { id: "Driver", label: "Drivers" },
  { id: "Constructor", label: "Constructors" },
  { id: "Circuit", label: "Circuits" },
];

const EDGE_KINDS: readonly { id: EdgeKind; label: string }[] = [
  { id: "racedFor", label: "Raced for" },
  { id: "changedFrom", label: "2020 team" },
  { id: "teammate", label: "Teammates" },
  { id: "podiumAt", label: "Podium at" },
  { id: "path", label: "Shared path" },
];

type ExplorerTarget =
  | { mode: "season"; year: number; prevYear?: number }
  | { mode: "query"; num: 1 | 2 | 3 | 4 | 5 }
  | { mode: "ego"; kind: EntityKind; rawId: number; label: string };

export function Ms2Page() {
  const ms2Res = useResource("milestone2", loadMilestone2);
  const graphRes = useResource("graph", loadGraph);

  if (ms2Res.error || graphRes.error) {
    return (
      <div className="mx-auto max-w-[1320px] px-4 pt-28 pb-16 sm:px-6 lg:px-10">
        <ErrorNote detail="The Milestone 2 knowledge graph export could not be loaded." />
      </div>
    );
  }
  if (!ms2Res.data || !graphRes.data) {
    return (
      <div className="mx-auto max-w-[1320px] px-4 pt-28 pb-16 sm:px-6 lg:px-10">
        <LightsLoader label="Loading Milestone 2 knowledge graph" />
      </div>
    );
  }

  return <Ms2Workspace ms2={ms2Res.data} graphFile={graphRes.data} />;
}

function Ms2Workspace({ ms2, graphFile }: { ms2: Milestone2File; graphFile: GraphFile }) {
  const data = useMemo(() => createMs2Data(ms2, graphFile), [ms2, graphFile]);
  const [target, setTarget] = useState<ExplorerTarget>({ mode: "season", year: 2021, prevYear: 2020 });
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [searchText, setSearchText] = useState("");
  const [searchOpen, setSearchOpen] = useState(false);
  const [enabledKinds, setEnabledKinds] = useState<Record<EntityKind, boolean>>({
    Driver: true,
    Constructor: true,
    Circuit: true,
  });
  const [enabledEdges, setEnabledEdges] = useState<Record<EdgeKind, boolean>>({
    racedFor: true,
    changedFrom: true,
    teammate: true,
    podiumAt: true,
    path: true,
  });

  const baseScene: Scene = useMemo(() => {
    if (target.mode === "season") return buildSeasonScene(data, target.year, target.prevYear);
    if (target.mode === "query") return buildQueryScene(data, target.num);
    return buildEgoScene(data, target.kind, target.rawId);
  }, [data, target]);

  const filteredScene = useMemo(
    () => filterScene(baseScene, enabledKinds, enabledEdges),
    [baseScene, enabledKinds, enabledEdges],
  );

  const selectedNode = useMemo(() => {
    if (!selectedId) return null;
    return filteredScene.nodes.find((n) => n.id === selectedId) ?? null;
  }, [filteredScene.nodes, selectedId]);

  const searchHits = useMemo(() => searchMs2Entities(data, searchText, 10), [data, searchText]);
  const allSeasons = useMemo(() => availableSeasons(data), [data]);
  const activeScrubYear = target.mode === "season" ? target.year : 2021;
  const activeScrubChanges = useMemo(
    () => (activeScrubYear > allSeasons[0] ? constructorChanges(data, activeScrubYear - 1, activeScrubYear).length : 0),
    [data, activeScrubYear, allSeasons],
  );

  const selectSeason = (nextYear: number) => {
    const prev = nextYear > allSeasons[0] ? nextYear - 1 : undefined;
    setTarget({ mode: "season", year: nextYear, prevYear: prev });
    setSelectedId(null);
  };

  const entityLabels = ms2.schema.filter((s) => s.kind === "entity").length;
  const factLabels = ms2.schema.filter((s) => s.kind === "fact").length;

  const focusEntity = (kind: EntityKind, rawId: number, label: string) => {
    setTarget({ mode: "ego", kind, rawId, label });
    setSelectedId(`${kind}:${rawId}`);
    setSearchText("");
    setSearchOpen(false);
  };

  const jumpTo = (id: string) => {
    document.getElementById(id)?.scrollIntoView({ behavior: "smooth", block: "start" });
  };

  return (
    <div className="page-in mx-auto max-w-[1320px] px-4 pt-24 pb-16 sm:px-6 lg:px-10">
      {/* ------------------------------------------------------------ Header & Key Numbers */}
      <header className="border-b border-line pb-8">
        <div className="flex flex-wrap items-baseline justify-between gap-4">
          <div>
            <h1 className="display text-[clamp(2.2rem,5vw,3.8rem)] leading-[0.98] text-ink">
              Formula 1 Knowledge Graph
            </h1>
            <p className="mt-3 max-w-[74ch] text-[1.04rem] leading-relaxed text-steel">
              ACL-903 Milestone 2 models the {graphFile.source.yearFirst} to {graphFile.source.yearLast} Formula 1 CSV archive as a Neo4j property graph:
              six static entity labels and three per-race fact labels, validated with five multi-hop Cypher queries.
            </p>
          </div>
          <nav aria-label="Milestone 2 sections" className="flex flex-wrap items-center gap-2">
            {[
              { id: "ms2-explorer", label: "Graph explorer" },
              { id: "ms2-schema", label: "Neo4j schema" },
              { id: "ms2-queries", label: "Cypher queries" },
              { id: "ms2-scope", label: "Project scope" },
            ].map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => jumpTo(item.id)}
                className="min-h-11 border border-control bg-tower px-3.5 text-[0.88rem] font-semibold text-steel transition-colors hover:border-ink hover:text-ink"
              >
                {item.label}
              </button>
            ))}
          </nav>
        </div>

        {/* Hairline-divided key metrics ledger */}
        <dl className="mt-8 grid grid-cols-2 gap-px border border-line bg-line lg:grid-cols-4">
          <div className="bg-tower px-4 py-4">
            <dt className="text-[0.85rem] text-mute">Neo4j nodes</dt>
            <dd className="figure mt-1 font-display text-[2rem] font-bold leading-none text-ink">{fmt(ms2.counts.nodes)}</dd>
            <p className="mt-1.5 text-[0.82rem] text-steel">
              {entityLabels} entity labels · {factLabels} fact labels
            </p>
          </div>
          <div className="bg-tower px-4 py-4">
            <dt className="text-[0.85rem] text-mute">Directed relationships</dt>
            <dd className="figure mt-1 font-display text-[2rem] font-bold leading-none text-ink">{fmt(ms2.counts.relationships)}</dd>
            <p className="mt-1.5 text-[0.82rem] text-steel">{ms2.relationships.length} relationship patterns</p>
          </div>
          <div className="bg-tower px-4 py-4">
            <dt className="text-[0.85rem] text-mute">Source CSV tables</dt>
            <dd className="figure mt-1 font-display text-[2rem] font-bold leading-none text-ink">9</dd>
            <p className="mt-1.5 text-[0.82rem] text-steel">5 derived/lap tables excluded</p>
          </div>
          <div className="bg-tower px-4 py-4">
            <dt className="text-[0.85rem] text-mute">Verification queries</dt>
            <dd className="figure mt-1 font-display text-[2rem] font-bold leading-none text-ink">{ms2.questions.length}</dd>
            <p className="mt-1.5 text-[0.82rem] text-steel">Exact Cypher + CSV cross-check</p>
          </div>
        </dl>
      </header>

      {/* ------------------------------------------------------------ Interactive KG Explorer */}
      <section id="ms2-explorer" className="scroll-mt-24 border-b border-line py-10">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <h2 className="display text-[clamp(1.6rem,3vw,2.3rem)] text-ink">Interactive graph explorer</h2>
            <p className="mt-1.5 max-w-[74ch] text-[0.96rem] text-steel">
              Explore focused subgraphs or search across all {fmt(graphFile.drivers.length)} drivers, {fmt(graphFile.constructors.length)} constructors, and{" "}
              {fmt(graphFile.circuits.length)} circuits exported from the Milestone 2 CSV corpus.
            </p>
          </div>
          <p className="figure text-[0.88rem] text-mute">
            Showing <span className="text-ink">{filteredScene.nodes.length}</span> nodes · <span className="text-ink">{filteredScene.edges.length}</span> edges
          </p>
        </div>

        <div aria-live="polite" className="sr-only">
          {filteredScene.title}. {filteredScene.subtitle}
        </div>

        {/* Interactive season transition scrubber (Section 5.4) */}
        <div className="mt-4">
          <SeasonScrubber
            seasons={allSeasons}
            year={activeScrubYear}
            changeCount={activeScrubChanges}
            onChangeYear={selectSeason}
          />
        </div>

        {/* Scene buttons & Search bar */}
        <div className="mt-6 grid gap-4 lg:grid-cols-12">
          <div className="flex min-w-0 flex-wrap items-center gap-2 lg:col-span-8" role="group" aria-label="Curated Milestone 2 graph scenes">
            {(
              [
                { id: "s2021", label: "2020 to 2021 moves", target: { mode: "season", year: 2021, prevYear: 2020 } as ExplorerTarget },
                { id: "q1", label: "Q1: 2021 standings", target: { mode: "query", num: 1 } as ExplorerTarget },
                { id: "q2", label: "Q2: 2014 to 2021 teams", target: { mode: "query", num: 2 } as ExplorerTarget },
                { id: "q3", label: "Q3: Hamilton vs Bottas", target: { mode: "query", num: 3 } as ExplorerTarget },
                { id: "q4", label: "Q4: Monaco pre-2020", target: { mode: "query", num: 4 } as ExplorerTarget },
              ] as const
            ).map((btn) => {
              const active =
                (btn.target.mode === "season" && target.mode === "season" && target.year === btn.target.year) ||
                (btn.target.mode === "query" && target.mode === "query" && target.num === btn.target.num);
              return (
                <button
                  key={btn.id}
                  type="button"
                  aria-pressed={active}
                  onClick={() => {
                    setTarget(btn.target);
                    setSelectedId(null);
                  }}
                  className={`min-h-11 border px-3 text-[0.86rem] font-semibold transition-colors ${
                    active
                      ? "border-signal bg-signal text-white"
                      : "border-control bg-tower text-steel hover:border-ink hover:text-ink"
                  }`}
                >
                  {btn.label}
                </button>
              );
            })}
          </div>

          {/* Search across all 1,150 indexed entities */}
          <div className="relative lg:col-span-4">
            <label htmlFor="ms2-entity-search" className="sr-only">
              Search drivers, constructors, or circuits
            </label>
            <input
              id="ms2-entity-search"
              type="search"
              value={searchText}
              onFocus={() => setSearchOpen(true)}
              onBlur={() => window.setTimeout(() => setSearchOpen(false), 160)}
              onChange={(e) => {
                setSearchText(e.target.value);
                setSearchOpen(true);
              }}
              placeholder="Search driver, team, or circuit (e.g. Senna, Monaco)"
              className="min-h-11 w-full border border-control bg-tower px-3.5 text-[0.92rem] text-ink placeholder:text-mute focus:border-ink focus:outline-none"
            />
            {searchOpen && searchText.trim().length > 0 && (
              <div
                role="listbox"
                aria-label="Entity search results"
                className="absolute right-0 left-0 z-30 mt-1 max-h-72 overflow-y-auto border border-control bg-panel shadow-xl"
              >
                {searchHits.length === 0 ? (
                  <p className="px-3.5 py-3 text-[0.88rem] text-mute">No matching entity in the 1950 to 2024 export.</p>
                ) : (
                  searchHits.map((hit) => (
                    <button
                      key={hit.id}
                      type="button"
                      role="option"
                      aria-selected={selectedId === hit.id}
                      onMouseDown={(e) => {
                        e.preventDefault();
                        focusEntity(hit.kind, hit.rawId, hit.label);
                      }}
                      className="flex min-h-11 w-full items-center justify-between gap-3 border-b border-line px-3.5 py-2 text-left transition-colors last:border-b-0 hover:bg-panel2"
                    >
                      <span className="min-w-0">
                        <span className="block truncate font-semibold text-ink">{hit.label}</span>
                        <span className="block truncate text-[0.8rem] text-mute">{hit.meta}</span>
                      </span>
                      <span className="shrink-0 text-[0.8rem] font-semibold text-steel">{hit.kind}</span>
                    </button>
                  ))
                )}
              </div>
            )}
          </div>
        </div>

        {/* Filter bar: shows ONLY layers present in the active scene with clear non-color on/off state (G5, G6) */}
        <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-b border-line py-3">
          <div className="flex flex-wrap items-center gap-2">
            {target.mode === "ego" && (
              <button
                type="button"
                onClick={() => {
                  setTarget({ mode: "season", year: 2021, prevYear: 2020 });
                  setSelectedId(null);
                }}
                className="min-h-11 border border-control bg-panel2 px-3 text-[0.82rem] font-semibold text-ink hover:border-ink"
              >
                Back to 2020 to 2021 view
              </button>
            )}
            <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Filter entity types">
              {ENTITY_KINDS.filter((k) => baseScene.nodes.some((n) => n.kind === k.id)).map((k) => {
                const on = enabledKinds[k.id];
                return (
                  <button
                    key={k.id}
                    type="button"
                    aria-pressed={on}
                    onClick={() => setEnabledKinds((prev) => ({ ...prev, [k.id]: !prev[k.id] }))}
                    className={`min-h-10 border px-3 text-[0.82rem] font-semibold transition-colors ${
                      on ? "border-ink bg-panel2 text-ink" : "border-line bg-paper text-mute hover:text-steel"
                    }`}
                  >
                    {on ? "[x] " : "[ ] "}
                    {k.label}
                  </button>
                );
              })}
            </div>
            <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Filter relationship types">
              {EDGE_KINDS.filter((r) => baseScene.edges.some((e) => e.kind === r.id)).map((r) => {
                const on = enabledEdges[r.id];
                return (
                  <button
                    key={r.id}
                    type="button"
                    aria-pressed={on}
                    onClick={() => setEnabledEdges((prev) => ({ ...prev, [r.id]: !prev[r.id] }))}
                    className={`min-h-10 border px-3 text-[0.82rem] font-semibold transition-colors ${
                      on ? "border-ink bg-panel2 text-ink" : "border-line bg-paper text-mute hover:text-steel"
                    }`}
                  >
                    {on ? "[x] " : "[ ] "}
                    {r.label}
                  </button>
                );
              })}
            </div>
          </div>
        </div>

        {/* Graph canvas + Attached entity detail panel */}
        <div className="mt-4 grid gap-4 lg:grid-cols-12">
          <div className="min-w-0 lg:col-span-8">
            <Ms2GraphCanvas
              scene={filteredScene}
              selectedId={selectedId}
              onSelect={(node) => setSelectedId(node?.id ?? null)}
              onFocusNode={(node) => focusEntity(node.kind, node.rawId, node.label)}
            />
          </div>

          <aside aria-label="Selected entity details" className="flex min-w-0 flex-col lg:col-span-4 lg:max-h-[580px]">
            <EntityDetail
              scene={filteredScene}
              selectedNode={selectedNode}
              onSelectId={setSelectedId}
              onFocusNode={(n) => focusEntity(n.kind, n.rawId, n.label)}
            />
          </aside>
        </div>
      </section>

      {/* ------------------------------------------------------------ Interactive Schema Diagram & Worked Example */}
      <SchemaDiagram ms2={ms2} />

      {/* ------------------------------------------------------------ 5 Cypher Queries & Linked Charts */}
      <QuerySection
        data={data}
        onFocusEntity={(kind, rawId, label) => {
          focusEntity(kind, rawId, label);
          jumpTo("ms2-explorer");
        }}
      />

      {/* ------------------------------------------------------------ Project Connection & Provenance */}
      <section id="ms2-scope" className="scroll-mt-24 pt-10">
        <h2 className="display text-[clamp(1.6rem,3vw,2.3rem)] text-ink">How Milestone 2 fits the project</h2>
        <div className="mt-5 grid gap-px border border-line bg-line lg:grid-cols-3">
          <div className="min-w-0 bg-tower p-5">
            <h3 className="font-display text-[1.2rem] font-bold text-ink">Milestone 1: Podium prediction</h3>
            <p className="mt-2 text-[0.92rem] leading-relaxed text-steel">
              Tabular feature engineering and pre-race podium models trained on 1950 to 2019, selected on 2020 to 2021, and tested on unseen 2022 to 2024 seasons.
            </p>
            <div className="mt-4 flex flex-wrap gap-3 text-[0.88rem]">
              <a href={href("/model")} className="font-semibold text-ink underline decoration-line2 underline-offset-4 hover:decoration-ink">
                Open model analysis
              </a>
              <a href={href("/method")} className="font-semibold text-steel underline decoration-line2 underline-offset-4 hover:text-ink">
                Method walkthrough
              </a>
            </div>
          </div>

          <div className="min-w-0 bg-panel p-5">
            <h3 className="font-display text-[1.2rem] font-bold text-ink">Milestone 2: Knowledge graph</h3>
            <p className="mt-2 text-[0.92rem] leading-relaxed text-steel">
              Turns the same CSV corpus into a queryable Neo4j property graph (51,113 nodes, 163,510 relationships) preserving multi-team careers, teammate
              comparisons, circuit histories, and reliability over time.
            </p>
            <p className="mt-4 text-[0.84rem] text-mute">
              Local reproduction: <code className="font-mono text-ink">python milestone_2/Create_kg.py</code> then{" "}
              <code className="font-mono text-ink">python milestone_2/verify_kg.py</code>
            </p>
          </div>

          <div className="min-w-0 bg-tower p-5">
            <h3 className="font-display text-[1.2rem] font-bold text-ink">What is not in Milestone 2</h3>
            <p className="mt-2 text-[0.92rem] leading-relaxed text-steel">
              Milestone 2 focuses on ontology design, idempotent Neo4j ingestion, and verified Cypher querying. It does not include graph embeddings, GNN training,
              or a live database socket in the static web deployment.
            </p>
            <p className="mt-4 text-[0.84rem] text-mute">
              This page reads the deterministic exports produced by <code className="font-mono text-ink">scripts/export_graph_data.py</code>.
            </p>
          </div>
        </div>

        <footer className="mt-6 border-t border-line pt-4 text-[0.84rem] text-mute">
          <p>
            Verified static exports: <code className="font-mono text-steel">milestone2.json</code> (SHA-256{" "}
            <code className="font-mono text-steel">{ms2.source.sha256.slice(0, 12)}</code>, {ms2.source.files.length} files from{" "}
            <code className="font-mono text-steel">milestone_2/</code>) and <code className="font-mono text-steel">graph.json</code> (SHA-256{" "}
            <code className="font-mono text-steel">{graphFile.source.sha256.slice(0, 12)}</code>, {fmt(graphFile.stints.length)} stints,{" "}
            {fmt(graphFile.teammates.length)} teammate pairings, {fmt(graphFile.podiums.length)} circuit podium records).
          </p>
        </footer>
      </section>
    </div>
  );
}
