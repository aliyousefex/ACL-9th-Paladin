import { useEffect, useMemo, useState } from "react";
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
import {
  availableSeasons,
  buildCheck,
  constructorChanges,
  createMs2Data,
  searchMs2Entities,
  type EntityKind,
} from "./data";
import { buildEgoScene, buildSeasonScene, filterScene, type EdgeKind, type Scene } from "./scenes";
import "./ms2.css";

const fmt = (n: number): string => n.toLocaleString("en-GB");

const SECTIONS = [
  { id: "ms2-opening", label: "Graph & transitions" },
  { id: "ms2-schema", label: "Entities vs facts" },
  { id: "ms2-queries", label: "Five questions" },
  { id: "ms2-build", label: "How it was built" },
  { id: "ms2-provenance", label: "Provenance" },
] as const;

const ENTITY_KINDS: readonly { id: EntityKind; label: string }[] = [
  { id: "Driver", label: "Drivers" },
  { id: "Constructor", label: "Constructors" },
  { id: "Circuit", label: "Circuits" },
];

const EDGE_KINDS: readonly { id: EdgeKind; label: string }[] = [
  { id: "racedFor", label: "Raced for" },
  { id: "changedFrom", label: "Previous team" },
  { id: "teammate", label: "Teammates" },
  { id: "podiumAt", label: "Podium at" },
  { id: "path", label: "Shared path" },
];

const EXCLUDED_TABLES: readonly { file: string; reason: string }[] = [
  { file: "lap_times.csv", reason: "Per-lap timing (about 580,000 rows) is outside the five brief queries." },
  { file: "driver_standings.csv", reason: "Season standings are summed directly from Result nodes during queries." },
  { file: "constructor_standings.csv", reason: "Team totals can be computed from Result and Constructor nodes without storing duplicates." },
  { file: "constructor_results.csv", reason: "Per-race team point aggregates duplicate the driver-level Result facts." },
  { file: "sprint_results.csv", reason: "Excluded so Query 1 ranks 2021 Grand Prix Result points consistently with the brief." },
];

const REPRO_COMMANDS = [
  { id: "neo4j", label: "Load CSVs into Neo4j", cmd: "python milestone_2/Create_kg.py" },
  { id: "export", label: "Regenerate static browser exports", cmd: "python scripts/export_graph_data.py" },
] as const;

type ExplorerTarget =
  | { mode: "season"; year: number; prevYear?: number }
  | { mode: "ego"; kind: EntityKind; rawId: number; label: string };

export function Ms2Page() {
  const ms2Res = useResource("milestone2", loadMilestone2);
  const graphRes = useResource("graph", loadGraph);

  // Page-scoped hook for opaque site nav (P5) and safe gutter BackToTop (P4) on #/ms2 only
  useEffect(() => {
    document.documentElement.dataset.page = "ms2";
    return () => {
      if (document.documentElement.dataset.page === "ms2") {
        delete document.documentElement.dataset.page;
      }
    };
  }, []);

  if (ms2Res.error || graphRes.error) {
    return (
      <div className="ms2-page mx-auto max-w-[1380px] px-4 pt-24 pb-20 sm:px-6 lg:px-10">
        <ErrorNote detail="The Milestone 2 knowledge graph export could not be loaded." />
      </div>
    );
  }
  if (!ms2Res.data || !graphRes.data) {
    return (
      <div className="ms2-page mx-auto max-w-[1380px] px-4 pt-24 pb-20 sm:px-6 lg:px-10">
        <LightsLoader label="Loading Milestone 2 knowledge graph" />
      </div>
    );
  }

  return <Ms2Workspace ms2={ms2Res.data} graphFile={graphRes.data} />;
}

function Ms2Workspace({ ms2, graphFile }: { ms2: Milestone2File; graphFile: GraphFile }) {
  const data = useMemo(() => createMs2Data(ms2, graphFile), [ms2, graphFile]);
  const checkRows = useMemo(() => buildCheck(data), [data]);
  const allSeasons = useMemo(() => availableSeasons(data), [data]);

  // Open on the 2020 to 2021 transition showing all six Q5 constructor changers
  const [target, setTarget] = useState<ExplorerTarget>({ mode: "season", year: 2021, prevYear: 2020 });
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [searchText, setSearchText] = useState("");
  const [searchOpen, setSearchOpen] = useState(false);
  const [activeSection, setActiveSection] = useState<string>("ms2-opening");
  const [copiedCmd, setCopiedCmd] = useState<string | null>(null);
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

  // Track active section in the sticky index
  useEffect(() => {
    const els = SECTIONS.map((s) => document.getElementById(s.id)).filter((el): el is HTMLElement => Boolean(el));
    if (els.length === 0 || typeof IntersectionObserver === "undefined") return;
    const obs = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) setActiveSection(entry.target.id);
        }
      },
      { rootMargin: "-20% 0px -65% 0px", threshold: 0 },
    );
    for (const el of els) obs.observe(el);
    return () => obs.disconnect();
  }, []);

  const baseScene: Scene = useMemo(() => {
    if (target.mode === "season") return buildSeasonScene(data, target.year, target.prevYear);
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

  const focusEntity = (kind: EntityKind, rawId: number, label: string) => {
    setTarget({ mode: "ego", kind, rawId, label });
    setSelectedId(`${kind}:${rawId}`);
    setSearchText("");
    setSearchOpen(false);
  };

  const jumpTo = (id: string) => {
    const reduced = typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    document.getElementById(id)?.scrollIntoView({ behavior: reduced ? "auto" : "smooth", block: "start" });
  };

  const copyCommand = async (id: string, cmd: string) => {
    try {
      await navigator.clipboard.writeText(cmd);
      setCopiedCmd(id);
      window.setTimeout(() => setCopiedCmd((prev) => (prev === id ? null : prev)), 2000);
    } catch {
      setCopiedCmd(null);
    }
  };

  const visibleEntityFilters = ENTITY_KINDS.filter((k) => baseScene.nodes.some((n) => n.kind === k.id));
  const visibleEdgeFilters = EDGE_KINDS.filter((r) => baseScene.edges.some((e) => e.kind === r.id));

  // Derive the Carlos Sainz concrete opening example straight from the 2020 to 2021 data
  const sainzMove = useMemo(
    () => constructorChanges(data, 2020, 2021).find((c) => c.driverId === 832),
    [data],
  );

  return (
    <div className="ms2-page mx-auto max-w-[1460px] px-4 pt-20 pb-24 sm:px-6 lg:px-8">
      {/* Compact single-line scrolling section index below 1100 px (P11) */}
      <nav
        aria-label="Page sections"
        tabIndex={0}
        className="sticky top-[68px] z-20 -mx-4 mb-6 flex items-center gap-5 overflow-x-auto border-b border-line bg-paper px-4 sm:-mx-6 sm:px-6 min-[1100px]:hidden"
      >
        {SECTIONS.map((s) => {
          const current = activeSection === s.id;
          return (
            <button
              key={s.id}
              type="button"
              aria-current={current ? "location" : undefined}
              onClick={() => jumpTo(s.id)}
              className={`min-h-11 shrink-0 border-b-2 text-[0.86rem] font-semibold whitespace-nowrap transition-colors ${
                current ? "border-signal text-ink" : "border-transparent text-steel hover:text-ink"
              }`}
            >
              {s.label}
            </button>
          );
        })}
      </nav>

      <div className="grid grid-cols-[minmax(0,1fr)] items-start gap-8 min-[1100px]:grid-cols-[176px_minmax(0,1fr)]">
        {/* Quiet sticky left rail index at 1100 px and wider (P11) */}
        <aside className="sticky top-24 hidden min-[1100px]:block" aria-label="Page sections">
          <nav className="border-l border-line">
            <ul className="space-y-0.5">
              {SECTIONS.map((s) => {
                const current = activeSection === s.id;
                return (
                  <li key={s.id}>
                    <button
                      type="button"
                      aria-current={current ? "location" : undefined}
                      onClick={() => jumpTo(s.id)}
                      className={`-ml-px flex min-h-10 w-full items-center border-l-2 pl-3.5 text-left text-[0.86rem] transition-colors ${
                        current
                          ? "border-signal font-semibold text-ink"
                          : "border-transparent text-steel hover:border-line2 hover:text-ink"
                      }`}
                    >
                      {s.label}
                    </button>
                  </li>
                );
              })}
            </ul>
          </nav>
        </aside>

        {/* Main editorial column */}
        <div className="min-w-0">
          {/* ------------------------------------------------------------ 1 & 2. Opening Viewport + Live Graph & Scrubber */}
          <section id="ms2-opening" className="scroll-mt-24 pb-10">
            <div role="status" aria-live="polite" className="sr-only">
              {filteredScene.title}. {filteredScene.subtitle}
            </div>

            <div className="grid grid-cols-[minmax(0,1fr)] items-start gap-6 lg:grid-cols-12">
              {/* Left column: title, concrete opening, 3-row build check, and attached entity detail (P1, P2, G8) */}
              <div className="flex min-w-0 flex-col gap-5 lg:col-span-4">
                <div>
                  <h1 className="ms2-h1">Formula 1 knowledge graph</h1>
                  <p className="mt-3 max-w-[60ch] text-[1rem] leading-relaxed text-steel">
                    {sainzMove
                      ? `${sainzMove.driverName}'s primary constructor was ${sainzMove.fromConstructor} in ${sainzMove.fromYear} and ${sainzMove.toConstructor} in ${sainzMove.toYear}. `
                      : "Drivers switch constructors across seasons. "}
                    A flat driver table cannot keep both teams without overwriting history, so this graph holds each driver fixed and links every race result to its team, race, and status.
                  </p>
                  <p className="mt-2 max-w-[60ch] text-[0.94rem] leading-relaxed text-steel">
                    Scrub seasons from {graphFile.source.yearFirst} to {graphFile.source.yearLast}, search all {fmt(graphFile.drivers.length)} drivers, {fmt(graphFile.constructors.length)} constructors, and {fmt(graphFile.circuits.length)} circuits, or inspect the five brief queries below.
                  </p>
                </div>

                {/* Ruled three-row build check replacing generic stat tiles (Section 5.2, P2) */}
                <dl className="border-t border-b border-line divide-y divide-line text-[0.88rem]" aria-label="Build check against course brief">
                  {checkRows.map((row) => (
                    <div key={row.id} className="flex items-baseline justify-between gap-3 py-2">
                      <dt className="text-steel">{row.label}</dt>
                      <dd className="figure flex items-baseline gap-2 text-right">
                        <span className="font-semibold text-ink">{fmt(row.built)}</span>
                        <span className="text-[0.8rem] text-mute">of {fmt(row.expected)}</span>
                        <span className={row.matches ? "text-[0.8rem] font-semibold text-hit" : "text-[0.8rem] font-semibold text-signal-text"}>
                          {row.matches ? "Match" : "Mismatch"}
                        </span>
                      </dd>
                    </div>
                  ))}
                </dl>

                {/* Attached entity detail on wide screens (lg+): visible without scrolling when clicking a node (G8) */}
                <div className="hidden lg:block">
                  <EntityDetail
                    scene={filteredScene}
                    selectedNode={selectedNode}
                    onSelectId={setSelectedId}
                    onFocusNode={(n) => focusEntity(n.kind, n.rawId, n.label)}
                  />
                </div>
              </div>

              {/* Right column: graph in the first viewport + search + scrubber + layer toggles (P1, G1, G4, G6) */}
              <div className="min-w-0 lg:col-span-8">
                {/* Search and active layer toggles */}
                <div className="mb-3 flex flex-wrap items-center justify-between gap-2.5">
                  <div className="relative min-w-[15rem] flex-1">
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
                      placeholder={`Search ${fmt(graphFile.drivers.length)} drivers, ${fmt(graphFile.constructors.length)} teams, ${fmt(graphFile.circuits.length)} circuits`}
                      className="min-h-11 w-full border border-control bg-panel px-3.5 text-[0.94rem] text-ink placeholder:text-mute focus:border-ink"
                    />
                    {searchOpen && searchText.trim().length > 0 && (
                      <div
                        role="listbox"
                        aria-label="Entity search results"
                        className="absolute right-0 left-0 z-30 mt-1 max-h-72 overflow-y-auto border border-control bg-paper"
                      >
                        {searchHits.length === 0 ? (
                          <p className="px-3.5 py-3 text-[0.88rem] text-mute">
                            No match in the {graphFile.source.yearFirst} to {graphFile.source.yearLast} export.
                          </p>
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
                                <span className="block truncate text-[0.82rem] text-mute">{hit.meta}</span>
                              </span>
                              <span className="shrink-0 text-[0.82rem] font-semibold text-steel">{hit.kind}</span>
                            </button>
                          ))
                        )}
                      </div>
                    )}
                  </div>

                  {target.mode === "ego" && (
                    <button
                      type="button"
                      onClick={() => selectSeason(2021)}
                      className="ms2-btn-control min-h-11 px-3.5 text-[0.84rem] font-semibold"
                    >
                      Back to 2020 to 2021
                    </button>
                  )}
                </div>

                {/* Live fitted graph canvas: >= 60svh on mobile (<800px), 520px on wide screens */}
                <Ms2GraphCanvas
                  scene={filteredScene}
                  selectedId={selectedId}
                  onSelect={(node) => setSelectedId(node?.id ?? null)}
                  onFocusNode={(node) => focusEntity(node.kind, node.rawId, node.label)}
                  minHeight={490}
                  className="max-md:min-h-[60svh]"
                />

                {/* Season timeline scrubber directly attached beneath canvas (Section 5.4) */}
                <SeasonScrubber
                  seasons={allSeasons}
                  year={activeScrubYear}
                  changeCount={activeScrubChanges}
                  onChangeYear={selectSeason}
                />

                {/* Layer toggles: only show layers present in active scene, clear non-color state (G5, G6) */}
                <div className="flex flex-wrap items-center gap-2 pt-3">
                  <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Show or hide node types">
                    {visibleEntityFilters.map((k) => {
                      const on = enabledKinds[k.id];
                      return (
                        <button
                          key={k.id}
                          type="button"
                          aria-pressed={on}
                          onClick={() => setEnabledKinds((prev) => ({ ...prev, [k.id]: !prev[k.id] }))}
                          className="ms2-btn-control min-h-10 px-3 text-[0.82rem] font-semibold"
                        >
                          <span className="ms2-mono mr-1.5 text-[0.78rem]" aria-hidden="true">
                            {on ? "[x]" : "[ ]"}
                          </span>
                          {k.label}
                        </button>
                      );
                    })}
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Show or hide link types">
                    {visibleEdgeFilters.map((r) => {
                      const on = enabledEdges[r.id];
                      return (
                        <button
                          key={r.id}
                          type="button"
                          aria-pressed={on}
                          onClick={() => setEnabledEdges((prev) => ({ ...prev, [r.id]: !prev[r.id] }))}
                          className="ms2-btn-control min-h-10 px-3 text-[0.82rem] font-semibold"
                        >
                          <span className="ms2-mono mr-1.5 text-[0.78rem]" aria-hidden="true">
                            {on ? "[x]" : "[ ]"}
                          </span>
                          {r.label}
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* Mobile/tablet (<lg) attached entity detail right below the graph (G8) */}
                <div className="mt-4 lg:hidden">
                  <EntityDetail
                    scene={filteredScene}
                    selectedNode={selectedNode}
                    onSelectId={setSelectedId}
                    onFocusNode={(n) => focusEntity(n.kind, n.rawId, n.label)}
                  />
                </div>
              </div>
            </div>
          </section>

          {/* ------------------------------------------------------------ 3. Schema Diagram & Worked Example */}
          <SchemaDiagram ms2={ms2} />

          {/* ------------------------------------------------------------ 4. Five Questions & Linked Sticky Graph */}
          <QuerySection
            data={data}
            onFocusEntity={(kind, rawId, label) => {
              focusEntity(kind, rawId, label);
              jumpTo("ms2-opening");
            }}
          />

          {/* ------------------------------------------------------------ 5. How it was built (Section 5.8) */}
          <section id="ms2-build" className="ms2-section scroll-mt-24">
            <div className="max-w-[72ch]">
              <h2 className="ms2-h2">How the graph is built</h2>
              <p className="mt-2 text-[1rem] leading-relaxed text-steel">
                The loader in <code className="ms2-mono text-[0.88rem] text-ink">milestone_2/Create_kg.py</code> declares nine uniqueness constraints (one key per node label) before reading any rows, then inserts nodes and relationships in 5,000-row batches with <code className="ms2-mono text-[0.88rem] text-ink">UNWIND $rows AS row MERGE</code> so re-running the script updates matching keys instead of creating duplicates.
              </p>
              <p className="mt-2.5 text-[1rem] leading-relaxed text-steel">
                Missing markers (<code className="ms2-mono text-[0.88rem] text-ink">\N</code>) and empty qualifying times (<code className="ms2-mono text-[0.88rem] text-ink">q2</code>, <code className="ms2-mono text-[0.88rem] text-ink">q3</code>) are dropped so absent properties are omitted rather than stored as placeholder strings. Identifiers, positions, years, and laps are cast to integers; points, coordinates, and durations to floats; and birth and race dates to Neo4j <code className="ms2-mono text-[0.88rem] text-ink">date()</code> values.
              </p>
            </div>

            {/* One ruled two-column table for the 5 excluded CSV tables */}
            <div className="mt-6 max-w-[76ch]">
              <h3 className="ms2-h3">Tables omitted from the nine-CSV build (5 of 14 archive files)</h3>
              <div tabIndex={0} aria-label="Omitted CSV tables" className="relative mt-3 overflow-x-auto">
                <table className="w-full min-w-[460px] border-collapse text-left text-[0.9rem]">
                  <caption className="sr-only">Five CSV tables excluded from the Milestone 2 graph build and the reason for each</caption>
                  <thead>
                    <tr className="border-t border-b border-line2 text-steel">
                      <th className="py-2 pr-4 font-semibold">CSV file</th>
                      <th className="py-2 font-semibold">Reason excluded</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-line">
                    {EXCLUDED_TABLES.map((t) => (
                      <tr key={t.file}>
                        <td className="ms2-mono py-2.5 pr-4 align-top text-[0.84rem] text-ink">{t.file}</td>
                        <td className="py-2.5 text-steel">{t.reason}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>

            {/* Reproduction commands with Copy buttons */}
            <div className="mt-6 max-w-[76ch] border-t border-line pt-5">
              <h3 className="ms2-h3">Reproduce locally</h3>
              <div className="mt-3 divide-y divide-line border-t border-b border-line">
                {REPRO_COMMANDS.map((item) => (
                  <div key={item.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
                    <div className="min-w-0">
                      <p className="text-[0.86rem] text-steel">{item.label}</p>
                      <code className="ms2-mono mt-0.5 block text-[0.86rem] text-ink">{item.cmd}</code>
                    </div>
                    <button
                      type="button"
                      onClick={() => copyCommand(item.id, item.cmd)}
                      className="ms2-btn-control min-h-10 shrink-0 px-3 text-[0.82rem] font-semibold"
                    >
                      {copiedCmd === item.id ? "Copied" : "Copy"}
                    </button>
                  </div>
                ))}
              </div>
            </div>
          </section>

          {/* ------------------------------------------------------------ 6. Provenance (P10 + Milestone 1 link) */}
          <footer id="ms2-provenance" className="ms2-section scroll-mt-24 pb-4">
            <h2 className="ms2-h2">Provenance and project links</h2>
            <p className="mt-2 max-w-[72ch] text-[0.96rem] leading-relaxed text-steel">
              This page runs without a live database by reading static JSON exports; each SHA-256 hash below fingerprints the raw CSV and Cypher input files so you can check that the browser view matches the exact Milestone 2 files loaded into Neo4j.
            </p>

            <dl className="mt-4 max-w-[76ch] divide-y divide-line border-t border-b border-line text-[0.88rem]">
              <div className="flex flex-wrap items-baseline justify-between gap-2 py-2.5">
                <dt className="ms2-mono text-ink">milestone2.json</dt>
                <dd className="text-steel">
                  SHA-256 <code className="ms2-mono text-ink">{ms2.source.sha256.slice(0, 12)}</code> · {ms2.source.files.length} files from{" "}
                  <code className="ms2-mono text-ink">milestone_2/</code>
                </dd>
              </div>
              <div className="flex flex-wrap items-baseline justify-between gap-2 py-2.5">
                <dt className="ms2-mono text-ink">graph.json</dt>
                <dd className="text-steel">
                  SHA-256 <code className="ms2-mono text-ink">{graphFile.source.sha256.slice(0, 12)}</code> · {fmt(graphFile.stints.length)} stints,{" "}
                  {fmt(graphFile.teammates.length)} teammate pairings, {fmt(graphFile.podiums.length)} circuit podium rows
                </dd>
              </div>
            </dl>

            <div className="mt-5 flex flex-wrap items-center gap-6 text-[0.94rem]">
              <a
                href={href("/model")}
                className="inline-flex min-h-11 items-center font-semibold text-ink underline decoration-line2 underline-offset-4 hover:decoration-ink"
              >
                Milestone 1: Podium prediction model
              </a>
              <a
                href={href("/method")}
                className="inline-flex min-h-11 items-center font-semibold text-steel underline decoration-line2 underline-offset-4 hover:text-ink"
              >
                Method and data pipeline
              </a>
              <a
                href={href("/")}
                className="inline-flex min-h-11 items-center font-semibold text-steel underline decoration-line2 underline-offset-4 hover:text-ink"
              >
                Back to season overview
              </a>
            </div>
          </footer>
        </div>
      </div>
    </div>
  );
}
