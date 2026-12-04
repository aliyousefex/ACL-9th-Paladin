import { useMemo, useState } from "react";
import { ErrorNote, LightsLoader } from "../../components/Bits";
import { loadGraph, loadMilestone2, useResource } from "../../lib/data";
import type { GraphFile } from "../../lib/graph";
import {
  DIAGRAM,
  POSITIONS,
  edgeBetween,
  highlightCypher,
  nameOfColumn,
  propertiesByType,
  share,
  type ChangedRow,
  type HeadToHeadRow,
  type Milestone2File,
  type MonacoRow,
  type QuestionBlock,
  type ReliabilityRow,
  type SchemaNode,
  type StandingRow,
} from "../../lib/knowledgeGraph";
import { href } from "../../lib/router";
import { EntityDetail } from "./EntityDetail";
import { Ms2GraphCanvas } from "./Ms2GraphCanvas";
import { SeasonScrubber } from "./SeasonScrubber";
import { availableSeasons, constructorChanges, createMs2Data, searchMs2Entities, type EntityKind } from "./data";
import { buildEgoScene, buildQueryScene, buildSeasonScene, filterScene, type EdgeKind, type Scene } from "./scenes";

const fmt = (n: number): string => n.toLocaleString("en-GB");
const fmtPts = (v: number): string => (Number.isInteger(v) ? String(v) : v.toFixed(1));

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

const EXCLUDED_TABLES: readonly { file: string; reason: string }[] = [
  { file: "lap_times.csv", reason: "Per-lap telemetry (~580k rows) is outside the 5 Milestone 2 verification questions." },
  { file: "driver_standings.csv", reason: "Cumulative standings are derived directly from Result nodes during Cypher queries." },
  { file: "constructor_standings.csv", reason: "Constructor totals are derivable from Result and Constructor nodes without duplication." },
  { file: "constructor_results.csv", reason: "Per-race team point aggregates duplicate the driver-level Result fact nodes." },
  { file: "sprint_results.csv", reason: "Omitted so Query 1 ranks 2021 Grand Prix Result points consistently with the brief." },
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
  const [activeSchemaLabel, setActiveSchemaLabel] = useState<string>("Result");
  const [activeQueryNum, setActiveQueryNum] = useState<1 | 2 | 3 | 4 | 5>(1);
  const [copiedQuery, setCopiedQuery] = useState<number | null>(null);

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
  const activeSchemaNode = ms2.schema.find((s) => s.label === activeSchemaLabel) ?? ms2.schema[0];
  const activeQuestion = ms2.questions.find((q) => q.number === activeQueryNum) ?? ms2.questions[0];

  const focusEntity = (kind: EntityKind, rawId: number, label: string) => {
    setTarget({ mode: "ego", kind, rawId, label });
    setSelectedId(`${kind}:${rawId}`);
    setSearchText("");
    setSearchOpen(false);
  };

  const jumpTo = (id: string) => {
    document.getElementById(id)?.scrollIntoView({ behavior: "smooth", block: "start" });
  };

  const copyCypher = async (q: QuestionBlock) => {
    try {
      await navigator.clipboard.writeText(q.cypher);
      setCopiedQuery(q.number);
      window.setTimeout(() => setCopiedQuery((prev) => (prev === q.number ? null : prev)), 1800);
    } catch {
      setCopiedQuery(null);
    }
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

      {/* ------------------------------------------------------------ Interactive Schema & Ontology */}
      <section id="ms2-schema" className="scroll-mt-24 border-b border-line py-10">
        <h2 className="display text-[clamp(1.6rem,3vw,2.3rem)] text-ink">Neo4j schema and ontology</h2>
        <p className="mt-1.5 max-w-[76ch] text-[0.96rem] text-steel">
          Stable attributes live on six <strong>entity</strong> labels (Driver, Constructor, Circuit, Season, Status, Race). Per-race events live on three{" "}
          <strong>fact</strong> labels (Result, Qualifying, PitStop) so a driver's team changes and race outcomes are never flattened onto one node. Click any label
          to inspect its unique constraint, typed properties, and relationships.
        </p>

        <div className="mt-6 grid gap-4 lg:grid-cols-12">
          {/* Interactive SVG diagram on md+ */}
          <div className="min-w-0 border border-line bg-tower p-3 lg:col-span-8">
            <div className="hidden md:block">
              <InteractiveSchemaSvg
                file={ms2}
                activeLabel={activeSchemaNode.label}
                onSelect={setActiveSchemaLabel}
              />
            </div>

            {/* Mobile selector grid */}
            <div className="grid grid-cols-2 gap-2 md:hidden" role="group" aria-label="Schema node labels">
              {ms2.schema.map((node) => {
                const active = node.label === activeSchemaNode.label;
                return (
                  <button
                    key={node.label}
                    type="button"
                    aria-pressed={active}
                    onClick={() => setActiveSchemaLabel(node.label)}
                    className={`min-h-11 border px-3 py-2 text-left transition-colors ${
                      active ? "border-signal bg-panel2 text-ink" : "border-line bg-panel text-steel"
                    }`}
                  >
                    <span className="block font-display text-[1.05rem] font-bold">{node.label}</span>
                    <span className="figure block text-[0.8rem] text-mute">
                      {node.kind} · {fmt(node.count)}
                    </span>
                  </button>
                );
              })}
            </div>

            <div className="mt-3 flex flex-wrap items-center gap-x-6 gap-y-1.5 border-t border-line pt-3 text-[0.84rem] text-mute">
              <span className="inline-flex items-center gap-2">
                <span aria-hidden className="inline-block h-3.5 w-6 border border-line2 bg-paper" /> Entity label (6)
              </span>
              <span className="inline-flex items-center gap-2">
                <span aria-hidden className="inline-block h-3.5 w-6 border-2 border-steel bg-panel2" /> Fact label (3)
              </span>
              <span>Arrows run from the fact or race node to the entity it references.</span>
            </div>
          </div>

          {/* Schema label inspector */}
          <div className="min-w-0 border border-line bg-tower p-5 lg:col-span-4">
            <div className="flex items-baseline justify-between gap-2 border-b border-line pb-3">
              <h3 className="font-display text-[1.5rem] font-bold text-ink">:{activeSchemaNode.label}</h3>
              <span className="figure text-[0.88rem] font-semibold text-steel">{fmt(activeSchemaNode.count)} nodes</span>
            </div>
            <dl className="mt-3 grid grid-cols-2 gap-3 border-b border-line pb-3 text-[0.88rem]">
              <div>
                <dt className="text-mute">Role</dt>
                <dd className="font-semibold text-ink">{activeSchemaNode.kind === "fact" ? "Fact node" : "Entity node"}</dd>
              </div>
              <div>
                <dt className="text-mute">Unique key</dt>
                <dd className="font-mono text-[0.84rem] text-ink">{activeSchemaNode.key}</dd>
              </div>
            </dl>

            <div className="mt-4">
              <p className="text-[0.86rem] font-semibold text-ink">Typed properties ({activeSchemaNode.properties.length})</p>
              <dl className="mt-2 space-y-2 text-[0.86rem]">
                {propertiesByType(activeSchemaNode).map((group) => (
                  <div key={group.type} className="border-l-2 border-line2 pl-3">
                    <dt className="text-[0.8rem] text-mute">{group.type}</dt>
                    <dd className="font-mono text-[0.82rem] text-steel">{group.names.join(", ")}</dd>
                  </div>
                ))}
              </dl>
            </div>

            <div className="mt-5 border-t border-line pt-4">
              <p className="text-[0.86rem] font-semibold text-ink">Connected relationships</p>
              <ul className="mt-2 space-y-1.5 text-[0.85rem]">
                {ms2.relationships
                  .filter((r) => r.from === activeSchemaNode.label || r.to === activeSchemaNode.label)
                  .map((r) => (
                    <li key={`${r.from}-${r.type}-${r.to}`} className="flex items-baseline justify-between gap-2 text-steel">
                      <span>
                        <span className="font-mono text-[0.8rem] text-ink">{r.from}</span>
                        {" -> "}
                        <span className="font-semibold text-signal-text">[:{r.type}]</span>
                        {" -> "}
                        <span className="font-mono text-[0.8rem] text-ink">{r.to}</span>
                      </span>
                      <span className="figure shrink-0 text-[0.82rem] text-mute">{fmt(r.count)}</span>
                    </li>
                  ))}
              </ul>
            </div>
          </div>
        </div>

        {/* Ingestion rules & Excluded tables */}
        <div className="mt-6 grid gap-6 lg:grid-cols-2">
          <div className="min-w-0 border border-line bg-tower p-5">
            <h3 className="font-display text-[1.25rem] font-bold text-ink">Ingestion and constraint rules</h3>
            <ul className="mt-3 space-y-2 text-[0.9rem] leading-relaxed text-steel">
              <li>
                <strong className="text-ink">9 uniqueness constraints:</strong> every label declares{" "}
                <code className="font-mono text-[0.84rem] text-ink">CREATE CONSTRAINT ... IS UNIQUE</code> before ingestion in{" "}
                <code className="font-mono text-[0.84rem] text-ink">milestone_2/Create_kg.py</code>.
              </li>
              <li>
                <strong className="text-ink">Idempotent loading:</strong> all nodes and relationships use{" "}
                <code className="font-mono text-[0.84rem] text-ink">UNWIND $rows AS row MERGE</code> in 5,000-row batches so re-running the loader creates zero duplicates.
              </li>
              <li>
                <strong className="text-ink">Missing-value hygiene:</strong> CSV <code className="font-mono text-[0.84rem] text-ink">\N</code> tokens and empty{" "}
                <code className="font-mono text-[0.84rem] text-ink">q2</code>/<code className="font-mono text-[0.84rem] text-ink">q3</code> strings are converted to{" "}
                <code className="font-mono text-[0.84rem] text-ink">None</code> so absent properties are omitted in Neo4j rather than stored as placeholder text.
              </li>
              <li>
                <strong className="text-ink">Typed casting:</strong> IDs, years, positions, and laps are stored as integers; points, coordinates, and durations as floats; race dates and DOBs as Neo4j{" "}
                <code className="font-mono text-[0.84rem] text-ink">date()</code> values.
              </li>
            </ul>
          </div>

          <div className="min-w-0 border border-line bg-tower p-5">
            <h3 className="font-display text-[1.25rem] font-bold text-ink">Tables excluded from Milestone 2 (5 of 14 CSVs)</h3>
            <ul className="mt-3 space-y-2 text-[0.9rem] leading-relaxed text-steel">
              {EXCLUDED_TABLES.map((t) => (
                <li key={t.file}>
                  <code className="font-mono text-[0.84rem] text-ink">{t.file}</code>: {t.reason}
                </li>
              ))}
            </ul>
          </div>
        </div>
      </section>

      {/* ------------------------------------------------------------ 5 Verification Cypher Queries */}
      <section id="ms2-queries" className="scroll-mt-24 border-b border-line py-10">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <h2 className="display text-[clamp(1.6rem,3vw,2.3rem)] text-ink">Verification Cypher queries</h2>
            <p className="mt-1.5 max-w-[74ch] text-[0.96rem] text-steel">
              All five Milestone 2 queries verbatim from <code className="font-mono text-[0.86rem] text-ink">milestone_2/queries.txt</code>, paired with their exact verified
              results from the 9 source CSVs.
            </p>
          </div>
        </div>

        {/* Query selector tabs */}
        <div className="mt-6 flex flex-wrap gap-2" role="tablist" aria-label="Milestone 2 verification queries">
          {ms2.questions.map((q) => {
            const active = q.number === activeQuestion.number;
            return (
              <button
                key={q.number}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setActiveQueryNum(q.number as 1 | 2 | 3 | 4 | 5)}
                className={`min-h-11 border px-3.5 text-left text-[0.88rem] font-semibold transition-colors ${
                  active ? "border-signal bg-signal text-white" : "border-control bg-tower text-steel hover:border-ink hover:text-ink"
                }`}
              >
                Q{q.number}: {q.title}
              </button>
            );
          })}
        </div>

        <div className="mt-4 border border-line bg-tower p-5">
          <div className="flex flex-wrap items-start justify-between gap-4 border-b border-line pb-4">
            <div className="max-w-[78ch]">
              <h3 className="font-display text-[1.45rem] font-bold text-ink">
                Query {activeQuestion.number}: {activeQuestion.title}
              </h3>
              <p className="mt-1 text-[0.98rem] text-ink">{activeQuestion.question}</p>
              <p className="mt-1.5 text-[0.88rem] text-mute">{activeQuestion.note}</p>
            </div>
            <button
              type="button"
              onClick={() => copyCypher(activeQuestion)}
              className="min-h-11 shrink-0 border border-control bg-panel2 px-3.5 text-[0.86rem] font-semibold text-ink hover:border-ink"
            >
              {copiedQuery === activeQuestion.number ? "Copied Cypher" : "Copy Cypher"}
            </button>
          </div>

          <div className="mt-5 grid gap-6 lg:grid-cols-12">
            <div className="min-w-0 lg:col-span-5">
              <p className="text-[0.86rem] font-semibold text-steel">Cypher query (milestone_2/queries.txt)</p>
              <pre className="mt-2 overflow-x-auto border border-line bg-paper p-4 font-mono text-[0.82rem] leading-relaxed text-steel">
                <code>
                  {highlightCypher(activeQuestion.cypher).map((tok, i) => (
                    <span
                      key={i}
                      className={
                        tok.kind === "keyword"
                          ? "font-semibold text-ink"
                          : tok.kind === "string"
                            ? "text-amber"
                            : "text-steel"
                      }
                    >
                      {tok.text}
                    </span>
                  ))}
                </code>
              </pre>
            </div>

            <div className="min-w-0 lg:col-span-7">
              <p className="text-[0.86rem] font-semibold text-steel">Verified result ({activeQuestion.rows.length} {activeQuestion.rows.length === 1 ? "row" : "rows"})</p>
              <div className="mt-2">
                <QueryResultView question={activeQuestion} />
              </div>
            </div>
          </div>
        </div>
      </section>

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

/* ------------------------------------------------------------------ Interactive Neo4j Schema SVG */

function InteractiveSchemaSvg({
  file,
  activeLabel,
  onSelect,
}: {
  file: Milestone2File;
  activeLabel: string;
  onSelect: (label: string) => void;
}) {
  const edges = file.relationships.map((r) => edgeBetween(r));
  return (
    <svg
      viewBox={`0 0 ${DIAGRAM.width} ${DIAGRAM.height}`}
      className="h-auto w-full select-none"
      role="img"
      aria-label="Interactive Milestone 2 Neo4j schema diagram with nine node labels and eleven relationships"
    >
      <defs>
        <marker id="ms2-arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto">
          <path d="M0,1 L9,5 L0,9 z" fill="var(--color-steel)" />
        </marker>
        <marker id="ms2-arrow-active" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto">
          <path d="M0,1 L9,5 L0,9 z" fill="var(--color-signal)" />
        </marker>
      </defs>

      {/* Relationships */}
      {edges.map((e) => {
        const incident = e.from === activeLabel || e.to === activeLabel;
        return (
          <g key={`${e.from}-${e.type}-${e.to}`} opacity={incident ? 1 : 0.35}>
            <line
              x1={e.start.x}
              y1={e.start.y}
              x2={e.end.x}
              y2={e.end.y}
              stroke={incident ? "var(--color-signal)" : "var(--color-steel)"}
              strokeWidth={incident ? 2 : 1.25}
              markerEnd={incident ? "url(#ms2-arrow-active)" : "url(#ms2-arrow)"}
            />
            <rect
              x={e.middle.x - e.type.length * 3.7 - 6}
              y={e.middle.y - 10}
              width={e.type.length * 7.4 + 12}
              height={20}
              fill="var(--color-tower)"
            />
            <text
              x={e.middle.x}
              y={e.middle.y + 4}
              textAnchor="middle"
              fontSize={12}
              fontFamily="monospace"
              fill={incident ? "var(--color-ink)" : "var(--color-mute)"}
            >
              {e.type}
            </text>
          </g>
        );
      })}

      {/* 9 Node labels */}
      {file.schema.map((node: SchemaNode) => {
        const pos = POSITIONS[node.label];
        if (!pos) return null;
        const x = pos.x - DIAGRAM.nodeWidth / 2;
        const y = pos.y - DIAGRAM.nodeHeight / 2;
        const active = node.label === activeLabel;
        const isFact = node.kind === "fact";

        return (
          <g
            key={node.label}
            role="button"
            tabIndex={0}
            aria-label={`Inspect ${node.label} (${fmt(node.count)} nodes)`}
            onClick={() => onSelect(node.label)}
            onKeyDown={(ev) => {
              if (ev.key === "Enter" || ev.key === " ") {
                ev.preventDefault();
                onSelect(node.label);
              }
            }}
            className="cursor-pointer"
          >
            <rect
              x={x}
              y={y}
              width={DIAGRAM.nodeWidth}
              height={DIAGRAM.nodeHeight}
              fill={active ? "var(--color-panel)" : isFact ? "var(--color-panel2)" : "var(--color-paper)"}
              stroke={active ? "var(--color-signal)" : isFact ? "var(--color-steel)" : "var(--color-line2)"}
              strokeWidth={active ? 2.5 : isFact ? 2 : 1.25}
            />
            <text
              x={pos.x}
              y={pos.y - 4}
              textAnchor="middle"
              fontSize={15}
              fontWeight={700}
              fill="var(--color-ink)"
            >
              {node.label}
            </text>
            <text
              x={pos.x}
              y={pos.y + 16}
              textAnchor="middle"
              fontSize={12}
              fill={active ? "var(--color-steel)" : "var(--color-mute)"}
            >
              {fmt(node.count)} nodes
            </text>
          </g>
        );
      })}
    </svg>
  );
}

/* ------------------------------------------------------------------ Query Result Renderers */

function QueryResultView({ question }: { question: QuestionBlock }) {
  const [showAllMonaco, setShowAllMonaco] = useState(false);

  if (question.number === 1) {
    const rows = question.rows as unknown as StandingRow[];
    return (
      <div className="relative max-h-[380px] overflow-auto border border-line bg-paper">
        <table className="w-full min-w-[420px] border-collapse text-left text-[0.88rem]">
          <caption className="sr-only">2021 driver championship standings from Grand Prix results</caption>
          <thead className="sticky top-0 bg-panel">
            <tr className="border-b border-ink text-steel">
              <th className="px-3 py-2 font-semibold">#</th>
              <th className="px-3 py-2 font-semibold">Driver</th>
              <th className="px-3 py-2 text-right font-semibold">Points</th>
              <th className="px-3 py-2 text-right font-semibold">Wins</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-line">
            {rows.map((r, idx) => (
              <tr key={r.Driver}>
                <td className="figure px-3 py-2 text-mute">{idx + 1}</td>
                <td className="px-3 py-2 font-semibold text-ink">{r.Driver}</td>
                <td className="figure px-3 py-2 text-right text-ink">{fmtPts(r.Points)}</td>
                <td className="figure px-3 py-2 text-right text-steel">{r.Wins}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    );
  }

  if (question.number === 2) {
    const rows = question.rows as unknown as ReliabilityRow[];
    return (
      <div className="relative overflow-x-auto border border-line bg-paper">
        <table className="w-full min-w-[460px] border-collapse text-left text-[0.88rem]">
          <caption className="sr-only">Constructor finish reliability across 2014 to 2021</caption>
          <thead className="bg-panel">
            <tr className="border-b border-ink text-steel">
              <th className="px-3 py-2 font-semibold">#</th>
              <th className="px-3 py-2 font-semibold">Constructor</th>
              <th className="px-3 py-2 text-right font-semibold">Entries</th>
              <th className="px-3 py-2 text-right font-semibold">Classified</th>
              <th className="px-3 py-2 text-right font-semibold">Reliability</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-line">
            {rows.map((r, idx) => (
              <tr key={r.Constructor}>
                <td className="figure px-3 py-2 text-mute">{idx + 1}</td>
                <td className="px-3 py-2 font-semibold text-ink">{r.Constructor}</td>
                <td className="figure px-3 py-2 text-right text-steel">{r.Entries}</td>
                <td className="figure px-3 py-2 text-right text-steel">{r.Classified}</td>
                <td className="figure px-3 py-2 text-right font-semibold text-ink">{share(r.Reliability)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    );
  }

  if (question.number === 3) {
    const rows = question.rows as unknown as HeadToHeadRow[];
    const row = rows[0];
    if (!row) return null;
    const hamPct = Math.round((row.Hamilton_Ahead / row.Shared_Races) * 100);
    const botPct = 100 - hamPct;
    return (
      <div className="border border-line bg-paper p-4">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <p className="font-display text-[1.25rem] font-bold text-ink">{row.Constructor}</p>
          <p className="figure text-[0.9rem] text-steel">{row.Shared_Races} shared races</p>
        </div>

        <div className="mt-4 flex h-5 w-full overflow-hidden border border-line">
          <div style={{ width: `${hamPct}%` }} className="bg-signal" />
          <div style={{ width: `${botPct}%` }} className="bg-steel/60" />
        </div>

        <div className="mt-3 grid grid-cols-2 gap-4 text-[0.92rem]">
          <div>
            <p className="text-mute">{nameOfColumn("Hamilton_Ahead")} ahead</p>
            <p className="figure font-display text-[1.8rem] font-bold text-ink">
              {row.Hamilton_Ahead} <span className="text-[0.9rem] font-normal text-steel">({hamPct}%)</span>
            </p>
          </div>
          <div className="text-right">
            <p className="text-mute">{nameOfColumn("Bottas_Ahead")} ahead</p>
            <p className="figure font-display text-[1.8rem] font-bold text-ink">
              {row.Bottas_Ahead} <span className="text-[0.9rem] font-normal text-steel">({botPct}%)</span>
            </p>
          </div>
        </div>
      </div>
    );
  }

  if (question.number === 4) {
    const rows = question.rows as unknown as MonacoRow[];
    const visible = showAllMonaco ? rows : rows.slice(0, 15);
    return (
      <div>
        <div className="relative max-h-[340px] overflow-auto border border-line bg-paper">
          <table className="w-full min-w-[440px] border-collapse text-left text-[0.88rem]">
            <caption className="sr-only">Circuit de Monaco pre-2020 leaders with at least 5 starts</caption>
            <thead className="sticky top-0 bg-panel">
              <tr className="border-b border-ink text-steel">
                <th className="px-3 py-2 font-semibold">#</th>
                <th className="px-3 py-2 font-semibold">Driver</th>
                <th className="px-3 py-2 text-right font-semibold">Starts</th>
                <th className="px-3 py-2 text-right font-semibold">Avg finish</th>
                <th className="px-3 py-2 text-right font-semibold">Wins</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {visible.map((r, idx) => (
                <tr key={r.Driver}>
                  <td className="figure px-3 py-2 text-mute">{idx + 1}</td>
                  <td className="px-3 py-2 font-semibold text-ink">{r.Driver}</td>
                  <td className="figure px-3 py-2 text-right text-steel">{r.Starts}</td>
                  <td className="figure px-3 py-2 text-right font-semibold text-ink">{r.Avg_Finish.toFixed(2)}</td>
                  <td className="figure px-3 py-2 text-right text-steel">{r.Wins}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="mt-3 flex flex-wrap items-center justify-between gap-3">
          <button
            type="button"
            onClick={() => setShowAllMonaco((v) => !v)}
            className="min-h-11 border border-control bg-panel2 px-3.5 text-[0.84rem] font-semibold text-ink hover:border-ink"
          >
            {showAllMonaco ? "Show top 15" : `Show all ${rows.length} drivers`}
          </button>
          {question.sharedDrives && question.sharedDrives.length > 0 && (
            <p className="text-[0.82rem] text-mute">
              Shared-drive check: {question.sharedDrives.length} historical cases (1955 to 1957) where one driver held two Result nodes in a single Monaco GP.
            </p>
          )}
        </div>
      </div>
    );
  }

  // Question 5: 2020 -> 2021 constructor changes
  const rows = question.rows as unknown as ChangedRow[];
  const summary = rows[0];
  const moves = question.moves ?? [];
  return (
    <div className="space-y-4">
      {summary && (
        <div className="border border-line bg-paper px-4 py-3">
          <p className="text-[0.85rem] text-mute">Drivers who changed primary constructor (2020 to 2021)</p>
          <p className="figure mt-1 font-display text-[2rem] font-bold leading-none text-ink">{summary.Drivers_Changed}</p>
        </div>
      )}
      {moves.length > 0 && (
        <div className="relative overflow-x-auto border border-line bg-paper">
          <table className="w-full min-w-[440px] border-collapse text-left text-[0.88rem]">
            <caption className="sr-only">Drivers who changed primary constructor between 2020 and 2021</caption>
            <thead className="bg-panel">
              <tr className="border-b border-ink text-steel">
                <th className="px-3 py-2 font-semibold">Driver</th>
                <th className="px-3 py-2 font-semibold">2020 primary constructor</th>
                <th className="px-3 py-2 font-semibold">2021 primary constructor</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {moves.map((m) => (
                <tr key={m.driver}>
                  <td className="px-3 py-2 font-semibold text-ink">{m.driver}</td>
                  <td className="px-3 py-2 text-steel">{m.from}</td>
                  <td className="px-3 py-2 font-semibold text-ink">{m.to}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
