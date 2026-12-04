/**
 * Pure TypeScript knowledge-graph subgraph extraction, search, filtering, and
 * deterministic force-directed layout for the Milestone 2 (/ms2) explorer.
 *
 * Uses only the real Milestone 2 CSV-exported data in `graph.json` and `milestone2.json`.
 * Zero DOM or React dependencies so all logic runs identically in Node unit tests.
 */
import type { GraphIndex } from "../../lib/graph.ts";
import type { Milestone2File } from "../../lib/knowledgeGraph.ts";

export type EntityKind = "Driver" | "Constructor" | "Circuit";
export type RelationKind = "RACED_FOR" | "TEAMMATE" | "PODIUM_AT";
export type GraphPresetId = "season2021" | "hamBot" | "monaco" | "reliability" | "modern";

export interface PresetMeta {
  id: GraphPresetId;
  label: string;
  summary: string;
}

export const GRAPH_PRESETS: readonly PresetMeta[] = [
  { id: "season2021", label: "2021 season (Q1, Q5)", summary: "Every 2021 driver, their constructor, teammate pairs, and the six 2020 to 2021 constructor switches." },
  { id: "hamBot", label: "Hamilton vs Bottas (Q3)", summary: "Lewis Hamilton, Valtteri Bottas, Mercedes, their teammates, and circuits where they shared podiums." },
  { id: "monaco", label: "Monaco pre-2020 (Q4)", summary: "Top pre-2020 Monaco starters and winners linked to Circuit de Monaco and their constructors." },
  { id: "reliability", label: "2014 to 2021 teams (Q2)", summary: "The eleven constructors with 100+ entries in 2014 to 2021 and their lead drivers." },
  { id: "modern", label: "2022 to 2024 grid", summary: "Drivers, constructors, and top circuits across the ground-effect seasons in the dataset." },
];

export interface KgNode {
  id: string;
  rawId: number;
  kind: EntityKind;
  label: string;
  sublabel: string;
  nationality: string;
  years: string;
  metrics: {
    starts?: number;
    wins?: number;
    podiums?: number;
    points?: number;
  };
  highlight?: boolean;
  degree: number;
  x: number;
  y: number;
  vx: number;
  vy: number;
  pinned?: boolean;
}

export interface KgEdge {
  id: string;
  source: string;
  target: string;
  kind: RelationKind;
  label: string;
  weight: number;
  detail: string;
}

export interface KgSubgraph {
  nodes: KgNode[];
  edges: KgEdge[];
  nodeMap: Map<string, KgNode>;
  title: string;
  description: string;
}

export interface SearchHit {
  id: string;
  rawId: number;
  kind: EntityKind;
  label: string;
  meta: string;
}

const nodeId = (kind: EntityKind, rawId: number) => `${kind}:${rawId}`;
const yearSpan = (a: number, b: number) => (a === b ? String(a) : `${a} to ${b}`);

/** Search across every real Driver (861), Constructor (211), and Circuit (77) in graph.json. */
export function searchEntities(index: GraphIndex, query: string, limit = 12): SearchHit[] {
  const q = query.trim().toLowerCase();
  if (!q) return [];
  const hits: { hit: SearchHit; score: number }[] = [];

  for (const d of index.drivers.values()) {
    const name = d.name.toLowerCase();
    const code = d.code.toLowerCase();
    const nat = d.nationality.toLowerCase();
    if (name.includes(q) || code === q || nat.includes(q)) {
      const starts = name.startsWith(q) || code === q ? 100 : 40;
      hits.push({
        hit: {
          id: nodeId("Driver", d.id),
          rawId: d.id,
          kind: "Driver",
          label: d.name,
          meta: `${d.nationality}, ${yearSpan(d.firstYear, d.lastYear)} (${d.wins} wins)`,
        },
        score: starts + Math.min(50, d.wins * 1.5 + d.starts * 0.1),
      });
    }
  }

  for (const [id, name, nat] of index.file.constructors) {
    const lower = name.toLowerCase();
    if (lower.includes(q) || nat.toLowerCase().includes(q)) {
      hits.push({
        hit: {
          id: nodeId("Constructor", id),
          rawId: id,
          kind: "Constructor",
          label: name,
          meta: `Constructor, ${nat}`,
        },
        score: lower.startsWith(q) ? 115 : 55,
      });
    }
  }

  for (const [id, name, country] of index.file.circuits) {
    const lower = name.toLowerCase();
    if (lower.includes(q) || country.toLowerCase().includes(q)) {
      hits.push({
        hit: {
          id: nodeId("Circuit", id),
          rawId: id,
          kind: "Circuit",
          label: name,
          meta: `Circuit, ${country}`,
        },
        score: lower.startsWith(q) ? 110 : 50,
      });
    }
  }

  hits.sort((a, b) => b.score - a.score || a.hit.label.localeCompare(b.hit.label));
  return hits.slice(0, limit).map((h) => h.hit);
}

/** Internal builder that guarantees unique nodes, valid edges, and deterministic initial placement. */
function createBuilder(index: GraphIndex) {
  const nodes = new Map<string, KgNode>();
  const edges = new Map<string, KgEdge>();

  const constructorNat = new Map<number, string>(index.file.constructors.map(([id, , nat]) => [id, nat]));

  const addDriver = (id: number, highlight = false): string | null => {
    const d = index.drivers.get(id);
    if (!d) return null;
    const key = nodeId("Driver", id);
    const existing = nodes.get(key);
    if (existing) {
      if (highlight) existing.highlight = true;
      return key;
    }
    nodes.set(key, {
      id: key,
      rawId: id,
      kind: "Driver",
      label: d.name,
      sublabel: d.code || d.nationality,
      nationality: d.nationality,
      years: yearSpan(d.firstYear, d.lastYear),
      metrics: { starts: d.starts, wins: d.wins, podiums: d.podiums, points: d.points },
      highlight,
      degree: 0,
      x: 0,
      y: 0,
      vx: 0,
      vy: 0,
    });
    return key;
  };

  const addConstructor = (id: number, highlight = false): string | null => {
    const name = index.constructors.get(id);
    if (!name) return null;
    const key = nodeId("Constructor", id);
    const existing = nodes.get(key);
    if (existing) {
      if (highlight) existing.highlight = true;
      return key;
    }
    nodes.set(key, {
      id: key,
      rawId: id,
      kind: "Constructor",
      label: name,
      sublabel: constructorNat.get(id) ?? "Constructor",
      nationality: constructorNat.get(id) ?? "",
      years: "",
      metrics: {},
      highlight,
      degree: 0,
      x: 0,
      y: 0,
      vx: 0,
      vy: 0,
    });
    return key;
  };

  const addCircuit = (id: number, highlight = false): string | null => {
    const c = index.circuits.get(id);
    if (!c) return null;
    const key = nodeId("Circuit", id);
    const existing = nodes.get(key);
    if (existing) {
      if (highlight) existing.highlight = true;
      return key;
    }
    nodes.set(key, {
      id: key,
      rawId: id,
      kind: "Circuit",
      label: c.name,
      sublabel: c.country,
      nationality: c.country,
      years: "",
      metrics: {},
      highlight,
      degree: 0,
      x: 0,
      y: 0,
      vx: 0,
      vy: 0,
    });
    return key;
  };

  const addEdge = (source: string | null, target: string | null, kind: RelationKind, label: string, weight: number, detail: string) => {
    if (!source || !target || source === target) return;
    const pair = kind === "TEAMMATE" && source > target ? `${target}|${source}` : `${source}|${target}`;
    const key = `${kind}:${pair}`;
    const prev = edges.get(key);
    if (prev) {
      prev.weight += weight;
      return;
    }
    edges.set(key, { id: key, source, target, kind, label, weight, detail });
  };

  const finish = (title: string, description: string): KgSubgraph => {
    const edgeList = [...edges.values()].filter((e) => nodes.has(e.source) && nodes.has(e.target));
    for (const e of edgeList) {
      nodes.get(e.source)!.degree++;
      nodes.get(e.target)!.degree++;
    }
    const nodeList = [...nodes.values()];
    layoutForce(nodeList, edgeList, 140);
    return { nodes: nodeList, edges: edgeList, nodeMap: nodes, title, description };
  };

  return { addDriver, addConstructor, addCircuit, addEdge, finish };
}

/** Build one of the five curated MS2 graph slices directly from real graph.json + milestone2.json data. */
export function buildPresetSubgraph(index: GraphIndex, ms2: Milestone2File, preset: GraphPresetId): KgSubgraph {
  const b = createBuilder(index);

  if (preset === "season2021") {
    const q5 = ms2.questions.find((q) => q.number === 5);
    const movedNames = new Set((q5?.moves ?? []).map((m) => m.driver));
    const driverSet = new Set<number>();
    const teamSet = new Set<number>();

    for (const [dId, cId, year, races, podiums, wins, pts] of index.file.stints) {
      if (year !== 2021) continue;
      const d = index.drivers.get(dId);
      const isMoved = d ? movedNames.has(d.name) : false;
      const dk = b.addDriver(dId, isMoved);
      const ck = b.addConstructor(cId, false);
      driverSet.add(dId);
      teamSet.add(cId);
      b.addEdge(dk, ck, "RACED_FOR", `${races} races`, races, `2021: ${races} starts, ${wins} wins, ${podiums} podiums, ${pts} pts`);
    }
    for (const [a, c2, cId, shared, aAhead, bAhead, y0, y1] of index.file.teammates) {
      if (y0 <= 2021 && y1 >= 2021 && driverSet.has(a) && driverSet.has(c2) && teamSet.has(cId)) {
        const teamName = index.constructors.get(cId) ?? "Team";
        b.addEdge(nodeId("Driver", a), nodeId("Driver", c2), "TEAMMATE", `${shared} shared`, shared, `Teammates at ${teamName} (${yearSpan(y0, y1)}): ${aAhead} to ${bAhead}`);
      }
    }
    return b.finish(
      "2021 season graph (Queries 1 and 5)",
      "All 21 drivers with 2021 entries, their constructors, shared teammate edges, and the 6 primary-constructor changes highlighted.",
    );
  }

  if (preset === "hamBot") {
    const ham = b.addDriver(1, true);
    const bot = b.addDriver(822, true);
    const merc = b.addConstructor(131, true);
    b.addEdge(ham, merc, "RACED_FOR", "Mercedes", 246, "Lewis Hamilton at Mercedes");
    b.addEdge(bot, merc, "RACED_FOR", "Mercedes", 101, "Valtteri Bottas at Mercedes");
    b.addEdge(ham, bot, "TEAMMATE", "100 shared", 100, "Query 3: 100 shared Mercedes races (Hamilton ahead 75, Bottas ahead 25)");

    // Add both drivers' other constructors
    for (const dId of [1, 822]) {
      const byTeam = new Map<number, number>();
      for (const [, cId, , races] of index.stints.get(dId) ?? []) {
        byTeam.set(cId, (byTeam.get(cId) ?? 0) + races);
      }
      for (const [cId, races] of byTeam) {
        const ck = b.addConstructor(cId, cId === 131);
        b.addEdge(nodeId("Driver", dId), ck, "RACED_FOR", `${races} races`, races, `${races} total starts for ${index.constructors.get(cId)}`);
      }
    }
    // Add top teammates of Hamilton & Bottas
    for (const [a, bId, cId, shared, aA, bA, y0, y1] of index.file.teammates) {
      if ((a === 1 || bId === 1 || a === 822 || bId === 822) && shared >= 18) {
        const ak = b.addDriver(a);
        const bk = b.addDriver(bId);
        const ck = b.addConstructor(cId);
        b.addEdge(ak, bk, "TEAMMATE", `${shared} shared`, shared, `Teammates at ${index.constructors.get(cId)} (${yearSpan(y0, y1)}): ${aA} to ${bA}`);
        b.addEdge(ak, ck, "RACED_FOR", "stint", 1, `Raced for ${index.constructors.get(cId)}`);
        b.addEdge(bk, ck, "RACED_FOR", "stint", 1, `Raced for ${index.constructors.get(cId)}`);
      }
    }
    // Add top circuits where both stood on the Mercedes podium
    const mercPodiumCircuits = new Map<number, number>();
    for (const [circId, cId, dId, pods] of index.file.podiums) {
      if (cId === 131 && (dId === 1 || dId === 822)) {
        mercPodiumCircuits.set(circId, (mercPodiumCircuits.get(circId) ?? 0) + pods);
      }
    }
    const topCircuits = [...mercPodiumCircuits.entries()].sort((a, b2) => b2[1] - a[1]).slice(0, 8);
    for (const [circId] of topCircuits) {
      const crk = b.addCircuit(circId);
      for (const [cRow, cId, dId, pods, wins] of index.podiumsByCircuit.get(circId) ?? []) {
        if (cRow === circId && cId === 131 && (dId === 1 || dId === 822)) {
          b.addEdge(nodeId("Driver", dId), crk, "PODIUM_AT", `${pods} podiums`, pods, `${pods} Mercedes podiums (${wins} wins) at ${index.circuits.get(circId)?.name}`);
        }
      }
    }
    return b.finish(
      "Hamilton vs Bottas neighborhood (Query 3)",
      "Lewis Hamilton (driverId 1), Valtteri Bottas (driverId 822), Mercedes (100 shared races: 75 to 25), career teams, teammates, and top shared podium circuits.",
    );
  }

  if (preset === "monaco") {
    const monacoId = 6;
    const mk = b.addCircuit(monacoId, true);
    const q4 = ms2.questions.find((q) => q.number === 4);
    const topNames = new Set(((q4?.rows ?? []) as { Driver: string }[]).slice(0, 18).map((r) => r.Driver));
    const driverIds = new Set<number>();

    for (const d of index.drivers.values()) {
      if (topNames.has(d.name)) {
        driverIds.add(d.id);
        b.addDriver(d.id, d.wins >= 20);
      }
    }
    for (const [, cId, dId, pods, wins, y0, y1] of index.podiumsByCircuit.get(monacoId) ?? []) {
      if (!driverIds.has(dId)) continue;
      const ck = b.addConstructor(cId);
      b.addEdge(nodeId("Driver", dId), mk, "PODIUM_AT", `${pods} podiums`, pods, `${pods} Monaco podiums (${wins} wins, ${yearSpan(y0, y1)})`);
      b.addEdge(nodeId("Driver", dId), ck, "RACED_FOR", index.constructors.get(cId) ?? "", pods, `Monaco podium constructor: ${index.constructors.get(cId)}`);
    }
    return b.finish(
      "Circuit de Monaco pre-2020 leaders (Query 4)",
      "Top 18 drivers by average finish at Circuit de Monaco (circuitId 6) with at least 5 starts before 2020, linked to Monaco and their podium constructors.",
    );
  }

  if (preset === "reliability") {
    const q2 = ms2.questions.find((q) => q.number === 2);
    const targetNames = new Set(((q2?.rows ?? []) as { Constructor: string }[]).map((r) => r.Constructor));
    const teamIds = new Set<number>();
    for (const [id, name] of index.file.constructors) {
      if (targetNames.has(name)) {
        teamIds.add(id);
        b.addConstructor(id, name === "Mercedes" || name === "Ferrari" || name === "Red Bull");
      }
    }
    // Top 3 drivers by 2014-2021 starts per qualifying constructor
    const teamDriverStarts = new Map<number, Map<number, number>>();
    for (const [dId, cId, year, races] of index.file.stints) {
      if (year < 2014 || year > 2021 || !teamIds.has(cId)) continue;
      const m = teamDriverStarts.get(cId) ?? new Map<number, number>();
      m.set(dId, (m.get(dId) ?? 0) + races);
      teamDriverStarts.set(cId, m);
    }
    const addedDrivers = new Set<number>();
    for (const [cId, m] of teamDriverStarts) {
      const top = [...m.entries()].sort((a, b2) => b2[1] - a[1]).slice(0, 3);
      for (const [dId, races] of top) {
        addedDrivers.add(dId);
        const dk = b.addDriver(dId);
        b.addEdge(dk, nodeId("Constructor", cId), "RACED_FOR", `${races} starts`, races, `2014 to 2021: ${races} starts for ${index.constructors.get(cId)}`);
      }
    }
    for (const [a, bId, cId, shared, aA, bA, y0, y1] of index.file.teammates) {
      if (y1 >= 2014 && y0 <= 2021 && addedDrivers.has(a) && addedDrivers.has(bId) && teamIds.has(cId) && shared >= 20) {
        b.addEdge(nodeId("Driver", a), nodeId("Driver", bId), "TEAMMATE", `${shared} shared`, shared, `Teammates at ${index.constructors.get(cId)} (${yearSpan(y0, y1)}): ${aA} to ${bA}`);
      }
    }
    return b.finish(
      "2014 to 2021 constructor reliability cohort (Query 2)",
      "The 11 constructors with at least 100 entries in 2014 to 2021 and their highest-start drivers across the turbo-hybrid era.",
    );
  }

  // Default: modern 2022-2024 grid
  const modernDrivers = new Map<number, number>();
  const modernTeams = new Set<number>();
  for (const [dId, cId, year, races] of index.file.stints) {
    if (year < 2022) continue;
    modernDrivers.set(dId, (modernDrivers.get(dId) ?? 0) + races);
    modernTeams.add(cId);
  }
  const keptDrivers = new Set(
    [...modernDrivers.entries()]
      .filter(([, r]) => r >= 12)
      .map(([id]) => id),
  );
  for (const cId of modernTeams) b.addConstructor(cId);
  const pairTotals = new Map<string, { dId: number; cId: number; races: number; wins: number; pts: number }>();
  for (const [dId, cId, year, races, , wins, pts] of index.file.stints) {
    if (year < 2022 || !keptDrivers.has(dId)) continue;
    const k = `${dId}-${cId}`;
    const cur = pairTotals.get(k) ?? { dId, cId, races: 0, wins: 0, pts: 0 };
    cur.races += races;
    cur.wins += wins;
    cur.pts += pts;
    pairTotals.set(k, cur);
  }
  for (const { dId, cId, races, wins, pts } of pairTotals.values()) {
    const dk = b.addDriver(dId, wins >= 5);
    b.addEdge(dk, nodeId("Constructor", cId), "RACED_FOR", `${races} races`, races, `2022 to 2024: ${races} starts, ${wins} wins, ${pts} pts`);
  }
  for (const [a, bId, cId, shared, aA, bA, y0, y1] of index.file.teammates) {
    if (y1 >= 2022 && keptDrivers.has(a) && keptDrivers.has(bId) && modernTeams.has(cId)) {
      b.addEdge(nodeId("Driver", a), nodeId("Driver", bId), "TEAMMATE", `${shared} shared`, shared, `Teammates at ${index.constructors.get(cId)} (${yearSpan(y0, y1)}): ${aA} to ${bA}`);
    }
  }
  return b.finish(
    "2022 to 2024 ground-effect grid",
    "Drivers with at least 12 starts across 2022 to 2024, their constructors, and shared teammate connections.",
  );
}

/** Build a focused 1-hop ego neighborhood around any searched or clicked Driver, Constructor, or Circuit. */
export function buildEgoSubgraph(index: GraphIndex, kind: EntityKind, rawId: number): KgSubgraph {
  const b = createBuilder(index);

  if (kind === "Driver") {
    const d = index.drivers.get(rawId);
    const dk = b.addDriver(rawId, true);
    // Career constructors aggregated
    const teamAgg = new Map<number, { races: number; wins: number; podiums: number; y0: number; y1: number }>();
    for (const [, cId, year, races, podiums, wins] of index.stints.get(rawId) ?? []) {
      const cur = teamAgg.get(cId) ?? { races: 0, wins: 0, podiums: 0, y0: year, y1: year };
      cur.races += races;
      cur.wins += wins;
      cur.podiums += podiums;
      cur.y0 = Math.min(cur.y0, year);
      cur.y1 = Math.max(cur.y1, year);
      teamAgg.set(cId, cur);
    }
    for (const [cId, s] of teamAgg) {
      const ck = b.addConstructor(cId);
      b.addEdge(dk, ck, "RACED_FOR", `${s.races} races`, s.races, `${index.constructors.get(cId)} (${yearSpan(s.y0, s.y1)}): ${s.races} starts, ${s.wins} wins, ${s.podiums} podiums`);
    }
    // Top 14 teammates by shared races
    const mates: { other: number; cId: number; shared: number; ahead: number; behind: number; y0: number; y1: number }[] = [];
    for (const [a, bId, cId, shared, aA, bA, y0, y1] of index.file.teammates) {
      if (a === rawId) mates.push({ other: bId, cId, shared, ahead: aA, behind: bA, y0, y1 });
      else if (bId === rawId) mates.push({ other: a, cId, shared, ahead: bA, behind: aA, y0, y1 });
    }
    mates.sort((x, y) => y.shared - x.shared);
    for (const m of mates.slice(0, 14)) {
      const ok = b.addDriver(m.other);
      b.addEdge(dk, ok, "TEAMMATE", `${m.shared} shared`, m.shared, `Teammates at ${index.constructors.get(m.cId)} (${yearSpan(m.y0, m.y1)}): ${m.ahead} to ${m.behind}`);
      b.addEdge(ok, nodeId("Constructor", m.cId), "RACED_FOR", "", 1, `Raced for ${index.constructors.get(m.cId)}`);
    }
    // Top 8 podium circuits
    const circAgg = new Map<number, { pods: number; wins: number }>();
    for (const [circId, , dId, pods, wins] of index.file.podiums) {
      if (dId !== rawId) continue;
      const cur = circAgg.get(circId) ?? { pods: 0, wins: 0 };
      cur.pods += pods;
      cur.wins += wins;
      circAgg.set(circId, cur);
    }
    for (const [circId, s] of [...circAgg.entries()].sort((x, y) => y[1].pods - x[1].pods).slice(0, 8)) {
      const crk = b.addCircuit(circId);
      b.addEdge(dk, crk, "PODIUM_AT", `${s.pods} podiums`, s.pods, `${s.pods} podiums (${s.wins} wins) at ${index.circuits.get(circId)?.name}`);
    }
    return b.finish(
      `${d?.name ?? `Driver #${rawId}`} ego graph`,
      `Career constructors, top teammates by shared races, and most frequent podium circuits for ${d?.name ?? `Driver #${rawId}`}.`,
    );
  }

  if (kind === "Constructor") {
    const name = index.constructors.get(rawId) ?? `Constructor #${rawId}`;
    const ck = b.addConstructor(rawId, true);
    const dAgg = new Map<number, { races: number; wins: number; podiums: number; y0: number; y1: number }>();
    for (const [dId, cId, year, races, podiums, wins] of index.file.stints) {
      if (cId !== rawId) continue;
      const cur = dAgg.get(dId) ?? { races: 0, wins: 0, podiums: 0, y0: year, y1: year };
      cur.races += races;
      cur.wins += wins;
      cur.podiums += podiums;
      cur.y0 = Math.min(cur.y0, year);
      cur.y1 = Math.max(cur.y1, year);
      dAgg.set(dId, cur);
    }
    const topDrivers = [...dAgg.entries()].sort((x, y) => y[1].races - x[1].races).slice(0, 22);
    const kept = new Set(topDrivers.map(([id]) => id));
    for (const [dId, s] of topDrivers) {
      const dk = b.addDriver(dId, s.wins > 0);
      b.addEdge(dk, ck, "RACED_FOR", `${s.races} starts`, s.races, `${yearSpan(s.y0, s.y1)}: ${s.races} starts, ${s.wins} wins, ${s.podiums} podiums`);
    }
    for (const [a, bId, cId, shared, aA, bA, y0, y1] of index.file.teammates) {
      if (cId === rawId && kept.has(a) && kept.has(bId) && shared >= 10) {
        b.addEdge(nodeId("Driver", a), nodeId("Driver", bId), "TEAMMATE", `${shared} shared`, shared, `Teammates at ${name} (${yearSpan(y0, y1)}): ${aA} to ${bA}`);
      }
    }
    const circAgg = new Map<number, number>();
    for (const [circId, cId, , pods] of index.file.podiums) {
      if (cId !== rawId) continue;
      circAgg.set(circId, (circAgg.get(circId) ?? 0) + pods);
    }
    for (const [circId, pods] of [...circAgg.entries()].sort((x, y) => y[1] - x[1]).slice(0, 8)) {
      const crk = b.addCircuit(circId);
      b.addEdge(ck, crk, "PODIUM_AT", `${pods} podiums`, pods, `${pods} podiums for ${name} at ${index.circuits.get(circId)?.name}`);
    }
    return b.finish(
      `${name} constructor graph`,
      `Highest-start drivers for ${name}, their shared teammate pairings at the team, and top podium circuits.`,
    );
  }

  // Circuit
  const circ = index.circuits.get(rawId);
  const crk = b.addCircuit(rawId, true);
  const rows = [...(index.podiumsByCircuit.get(rawId) ?? [])].sort((x, y) => y[3] - x[3] || y[4] - x[4]).slice(0, 24);
  for (const [, cId, dId, pods, wins, y0, y1] of rows) {
    const dk = b.addDriver(dId, wins > 0);
    const ck = b.addConstructor(cId);
    b.addEdge(dk, crk, "PODIUM_AT", `${pods} podiums`, pods, `${pods} podiums (${wins} wins, ${yearSpan(y0, y1)})`);
    b.addEdge(dk, ck, "RACED_FOR", index.constructors.get(cId) ?? "", pods, `Podium constructor at ${circ?.name}: ${index.constructors.get(cId)}`);
  }
  return b.finish(
    `${circ?.name ?? `Circuit #${rawId}`} podium graph`,
    `Top podium drivers and constructors at ${circ?.name ?? `Circuit #${rawId}`} (${circ?.country ?? ""}).`,
  );
}

/** Deterministic Fruchterman-Reingold force layout that settles cleanly in ~3-5 ms for 20-120 nodes. */
export function layoutForce(nodes: KgNode[], edges: KgEdge[], iterations = 140): void {
  const n = nodes.length;
  if (n === 0) return;

  // Deterministic concentric initial positions grouped by entity kind so layouts stay legible and repeatable
  const radiusBase = Math.max(120, Math.sqrt(n) * 44);
  for (let i = 0; i < n; i++) {
    const node = nodes[i];
    const angle = (i / n) * Math.PI * 2 + (node.kind === "Constructor" ? 0.3 : node.kind === "Circuit" ? 0.8 : 0);
    const ring = node.highlight ? 0.25 : node.kind === "Constructor" ? 0.52 : node.kind === "Circuit" ? 0.92 : 0.78;
    node.x = Math.cos(angle) * radiusBase * ring;
    node.y = Math.sin(angle) * radiusBase * ring;
    node.vx = 0;
    node.vy = 0;
  }

  const byId = new Map<string, KgNode>(nodes.map((nd) => [nd.id, nd]));
  const ideal = Math.max(76, 130 - n * 0.45);
  const kRepel = ideal * ideal * 1.15;

  for (let step = 0; step < iterations; step++) {
    const cool = 1 - step / iterations;
    // Repulsion between all pairs (O(n^2) is ~0.04 ms/step for n <= 80)
    for (let i = 0; i < n; i++) {
      const a = nodes[i];
      for (let j = i + 1; j < n; j++) {
        const b = nodes[j];
        let dx = a.x - b.x;
        let dy = a.y - b.y;
        const d2 = dx * dx + dy * dy + 16;
        const dist = Math.sqrt(d2);
        const f = kRepel / d2;
        dx = (dx / dist) * f;
        dy = (dy / dist) * f;
        a.vx += dx;
        a.vy += dy;
        b.vx -= dx;
        b.vy -= dy;
      }
    }

    // Spring attraction along edges
    for (let i = 0; i < edges.length; i++) {
      const e = edges[i];
      const a = byId.get(e.source);
      const b = byId.get(e.target);
      if (!a || !b) continue;
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const dist = Math.hypot(dx, dy) + 0.01;
      const targetLen = e.kind === "TEAMMATE" ? ideal * 0.82 : ideal * 1.05;
      const f = (dist - targetLen) * 0.065;
      const fx = (dx / dist) * f;
      const fy = (dy / dist) * f;
      a.vx += fx;
      a.vy += fy;
      b.vx -= fx;
      b.vy -= fy;
    }

    // Gentle centering gravity + damped integration
    const maxMove = 18 * (0.25 + 0.75 * cool);
    for (let i = 0; i < n; i++) {
      const nd = nodes[i];
      if (nd.pinned) {
        nd.vx = nd.vy = 0;
        continue;
      }
      nd.vx -= nd.x * 0.012;
      nd.vy -= nd.y * 0.012;
      nd.vx *= 0.68;
      nd.vy *= 0.68;
      const mag = Math.hypot(nd.vx, nd.vy);
      if (mag > maxMove) {
        nd.vx = (nd.vx / mag) * maxMove;
        nd.vy = (nd.vy / mag) * maxMove;
      }
      nd.x += nd.vx;
      nd.y += nd.vy;
    }
  }
}

/** Return visible nodes and edges after applying entity-kind and relation-kind filters. */
export function filterSubgraph(
  graph: KgSubgraph,
  enabledKinds: Record<EntityKind, boolean>,
  enabledRels: Record<RelationKind, boolean>,
): { nodes: KgNode[]; edges: KgEdge[] } {
  const visibleNodes = graph.nodes.filter((n) => enabledKinds[n.kind]);
  const ids = new Set(visibleNodes.map((n) => n.id));
  const visibleEdges = graph.edges.filter((e) => enabledRels[e.kind] && ids.has(e.source) && ids.has(e.target));
  return { nodes: visibleNodes, edges: visibleEdges };
}
