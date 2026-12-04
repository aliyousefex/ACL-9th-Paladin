import {
  circuitPodiums,
  constructorChanges,
  entityNodeId,
  findConstructorByName,
  findDriverByName,
  formatTeammateDetail,
  formatYearSpan,
  primaryConstructorsForSeason,
  sharedRaces,
  stintsForSeason,
  teammatePairs,
  type EntityKind,
  type Ms2Data,
} from "./data.ts";

const namePartsCache = new WeakMap<Ms2Data, Map<number, { first: string; last: string }>>();
function driverNameParts(data: Ms2Data, driverId: number): { first: string; last: string } {
  let map = namePartsCache.get(data);
  if (!map) {
    map = new Map();
    for (const [id, , forename, surname] of data.graphFile.drivers) {
      map.set(id, { first: forename, last: surname });
    }
    namePartsCache.set(data, map);
  }
  return map.get(driverId) ?? { first: "", last: data.index.drivers.get(driverId)?.name ?? `Driver #${driverId}` };
}

export type LayoutKind = "lanes" | "ego" | "axis" | "triptych";
export type NodeKind = "driver" | "constructor" | "circuit" | "ghost";
export type EdgeKind = "racedFor" | "changedFrom" | "teammate" | "podiumAt" | "path";

export interface NodeMetrics {
  starts?: number;
  wins?: number;
  podiums?: number;
  points?: number;
  entries?: number;
  classified?: number;
  reliability?: number;
  avgFinish?: number;
  sharedRaces?: number;
}

export interface NodeSpec {
  id: string;
  /** Semantic entity kind used for detail inspection and entity layer filtering. */
  kind: EntityKind;
  /** Visual node kind from the unified Section 8 scene contract. */
  nodeKind: NodeKind;
  rawId: number;
  label: string;
  firstName?: string;
  lastName?: string;
  nationality: string;
  country?: string;
  years?: string;
  /** Primary constructor ID and name for drivers (or self for constructors). */
  teamId?: number;
  teamName?: string;
  /** Active season year (or previous year for ghost nodes). */
  year: number;
  /** True when the driver changed primary constructor from the previous season. */
  changed?: boolean;
  fromTeamId?: number;
  fromTeamName?: string;
  fromYear?: number;
  /** True when this node is a previous-season ghost constructor marker. */
  isGhost?: boolean;
  /** Target lane constructorId that this node belongs to in a lane layout. */
  laneConstructorId?: number;
  /** Deterministic order inside a lane (0 = top driver, 1 = second driver, etc.). */
  laneOrder?: number;
  /** Deterministic index along an axis or strip layout. */
  axisIndex?: number;
  /** 0 to 1 normalized value for Q2 reliability axis. */
  axisValue?: number;
  /** Compact monogram dot mode for Q4 tail drivers (ranks 13 to 106). */
  compactDot?: boolean;
  /** Single-line concrete hover tooltip context. */
  tooltipLine: string;
  /** Metric numeral shown below surname (Q1 points, Q2 reliability, Q4 avg finish). */
  metricText?: string;
  /** Race win count badge (Q1 and Q4: numeral inside 1 px ring, never rays). */
  winCount?: number;
  badge?: string;
  metrics: NodeMetrics;
  degree: number;
  priority: number;
  /** True for ego center node. */
  isCenter?: boolean;
}

export interface EdgeSpec {
  id: string;
  source: string;
  target: string;
  kind: EdgeKind;
  weight: number;
  label?: string;
  detail: string;
  /** For teammate edges: true on the primary pairing drawn as a bracket beneath portraits. */
  primaryPairing?: boolean;
}

export interface SpotlightItem {
  id: string;
  label: string;
  note: string;
}

export interface SceneAnnotation {
  id: string;
  text: string;
}

export interface Scene {
  id: string;
  layout: LayoutKind;
  title: string;
  subtitle: string;
  year: number;
  prevYear?: number;
  /** Ordered constructor IDs defining the lane columns (championship order descending). */
  laneOrder?: number[];
  /** Ghost constructor IDs whose team did not race in the current season (dedicated ghost lanes). */
  ghostOnlyLanes?: number[];
  /** Optional axis metadata for Q2 and Q4. */
  axis?: {
    min: number;
    max: number;
    label: string;
    ticks: number[];
    formatTick: (v: number) => string;
  };
  metric?: { name: string; format: (n: number) => string };
  emphasis: { ids: string[] };
  annotations: SceneAnnotation[];
  nodes: NodeSpec[];
  edges: EdgeSpec[];
  spotlightTitle?: string;
  spotlightItems?: SpotlightItem[];
}

function finalizeDegrees(nodes: NodeSpec[], edges: EdgeSpec[]): void {
  const deg = new Map<string, number>();
  for (const e of edges) {
    deg.set(e.source, (deg.get(e.source) ?? 0) + 1);
    deg.set(e.target, (deg.get(e.target) ?? 0) + 1);
  }
  for (const n of nodes) n.degree = deg.get(n.id) ?? 0;
}

const fmtPts = (v: number): string => (Number.isInteger(v) ? String(v) : v.toFixed(1));

export function ghostNodeId(constructorId: number, prevYear: number): string {
  return `Ghost:${constructorId}:${prevYear}`;
}

/**
 * Season transition scene (Section 6.1 & 8):
 * Analytical lane layout, one lane per current constructor ordered by season points descending,
 * drivers stacked by race entries descending (ties by driverId), and previous-season ghosts
 * for changed drivers with curved directed arrows (from ghost to driver).
 */
export function buildSeasonScene(data: Ms2Data, year: number, prevYear?: number): Scene {
  const primaries = primaryConstructorsForSeason(data, year);
  const prevPrimaries = prevYear ? primaryConstructorsForSeason(data, prevYear) : new Map();
  const changes = prevYear ? constructorChanges(data, prevYear, year) : [];
  const changeByDriver = new Map(changes.map((c) => [c.driverId, c]));

  const nodes: NodeSpec[] = [];
  const edges: EdgeSpec[] = [];
  const nodeMap = new Map<string, NodeSpec>();

  // Aggregate current-season stats per driver and constructor
  const seasonDriverStats = new Map<number, { entries: number; wins: number; podiums: number; points: number }>();
  const seasonConsStats = new Map<number, { entries: number; wins: number; podiums: number; points: number }>();
  for (const s of stintsForSeason(data, year)) {
    const ds = seasonDriverStats.get(s.driverId) ?? { entries: 0, wins: 0, podiums: 0, points: 0 };
    ds.entries += s.races;
    ds.wins += s.wins;
    ds.podiums += s.podiums;
    ds.points += s.points;
    seasonDriverStats.set(s.driverId, ds);

    const cs = seasonConsStats.get(s.constructorId) ?? { entries: 0, wins: 0, podiums: 0, points: 0 };
    cs.entries += s.races;
    cs.wins += s.wins;
    cs.podiums += s.podiums;
    cs.points += s.points;
    seasonConsStats.set(s.constructorId, cs);
  }

  // Group current drivers by their primary constructor
  const driversByCons = new Map<number, { driverId: number; entries: number; points: number; wins: number }[]>();
  const currentConsIds = new Set<number>();
  for (const [driverId, primary] of primaries) {
    currentConsIds.add(primary.constructorId);
    const ds = seasonDriverStats.get(driverId) ?? { entries: primary.races, wins: 0, podiums: 0, points: 0 };
    const list = driversByCons.get(primary.constructorId) ?? [];
    list.push({ driverId, entries: primary.races, points: ds.points, wins: ds.wins });
    driversByCons.set(primary.constructorId, list);
  }

  // Order lanes by season constructors' points descending, ties by wins, then constructorId (Section 6.1)
  const laneOrder = [...currentConsIds].sort((a, b) => {
    const pa = seasonConsStats.get(a)?.points ?? 0;
    const pb = seasonConsStats.get(b)?.points ?? 0;
    if (pb !== pa) return pb - pa;
    const wa = seasonConsStats.get(a)?.wins ?? 0;
    const wb = seasonConsStats.get(b)?.wins ?? 0;
    if (wb !== wa) return wb - wa;
    return a - b;
  });

  // Add current constructor nodes
  for (const cId of laneOrder) {
    const cons = data.constructors.get(cId);
    if (!cons) continue;
    const cs = seasonConsStats.get(cId) ?? { entries: 0, wins: 0, podiums: 0, points: 0 };
    const id = entityNodeId("Constructor", cId);
    const node: NodeSpec = {
      id,
      kind: "Constructor",
      nodeKind: "constructor",
      rawId: cId,
      label: cons.name,
      nationality: cons.nationality,
      teamId: cId,
      teamName: cons.name,
      year,
      laneConstructorId: cId,
      tooltipLine: `${year}: ${fmtPts(cs.points)} pts, ${cs.wins} ${cs.wins === 1 ? "win" : "wins"}, ${cs.entries} entries`,
      metrics: { starts: cs.entries, wins: cs.wins, podiums: cs.podiums, points: cs.points },
      degree: 0,
      priority: 100,
    };
    nodeMap.set(id, node);
    nodes.push(node);
  }

  // Add driver nodes ordered inside each lane by race entries descending, ties by driverId
  const driverIdSet = new Set<number>();
  for (const cId of laneOrder) {
    const cons = data.constructors.get(cId);
    const list = (driversByCons.get(cId) ?? []).sort((a, b) => b.entries - a.entries || a.driverId - b.driverId);
    list.forEach((entry, orderIdx) => {
      const drv = data.index.drivers.get(entry.driverId);
      if (!drv) return;
      driverIdSet.add(drv.id);
      const id = entityNodeId("Driver", drv.id);
      const change = changeByDriver.get(drv.id);
      const ds = seasonDriverStats.get(drv.id) ?? { entries: entry.entries, wins: 0, podiums: 0, points: 0 };
      const teamName = cons?.name ?? "Constructor";
      const parts = driverNameParts(data, drv.id);
      const node: NodeSpec = {
        id,
        kind: "Driver",
        nodeKind: "driver",
        rawId: drv.id,
        label: drv.name,
        firstName: parts.first,
        lastName: parts.last,
        nationality: drv.nationality,
        years: formatYearSpan(drv.firstYear, drv.lastYear),
        teamId: cId,
        teamName,
        year,
        changed: Boolean(change),
        fromTeamId: change?.fromConstructorId,
        fromTeamName: change?.fromConstructor,
        fromYear: prevYear,
        laneConstructorId: cId,
        laneOrder: orderIdx,
        badge: change ? `from ${change.fromConstructor}` : undefined,
        tooltipLine: `${year}: ${teamName}, ${ds.entries} ${ds.entries === 1 ? "start" : "starts"}, ${fmtPts(ds.points)} points`,
        metrics: { starts: drv.starts, wins: drv.wins, podiums: drv.podiums, points: drv.points },
        degree: 0,
        priority: change ? 95 : 50 + ds.wins * 8 + Math.min(25, ds.points / 15),
      };
      nodeMap.set(id, node);
      nodes.push(node);

      edges.push({
        id: `rf:${drv.id}:${cId}:${year}`,
        source: id,
        target: entityNodeId("Constructor", cId),
        kind: "racedFor",
        weight: entry.entries,
        detail: `Primary constructor in ${year} (${entry.entries} ${entry.entries === 1 ? "entry" : "entries"})`,
      });
    });
  }

  // Add previous-season ghost constructors and directed changedFrom arrows (ghost -> driver)
  const ghostOnlySet = new Set<number>();
  if (prevYear) {
    for (const ch of changes) {
      const gId = ghostNodeId(ch.fromConstructorId, prevYear);
      const oldCons = data.constructors.get(ch.fromConstructorId);
      const persists = currentConsIds.has(ch.fromConstructorId);
      if (!persists) ghostOnlySet.add(ch.fromConstructorId);

      if (!nodeMap.has(gId)) {
        const gNode: NodeSpec = {
          id: gId,
          kind: "Constructor",
          nodeKind: "ghost",
          rawId: ch.fromConstructorId,
          label: ch.fromConstructor,
          nationality: oldCons?.nationality ?? "",
          teamId: ch.fromConstructorId,
          teamName: ch.fromConstructor,
          year: prevYear,
          isGhost: true,
          laneConstructorId: ch.fromConstructorId,
          badge: String(prevYear),
          tooltipLine: `${prevYear} constructor (previous team before ${year} moves)`,
          metrics: {},
          degree: 0,
          priority: 96,
        };
        nodeMap.set(gId, gNode);
        nodes.push(gNode);
      }

      const fromEntries = prevPrimaries.get(ch.driverId)?.races ?? 0;
      const toEntries = primaries.get(ch.driverId)?.races ?? 0;
      edges.push({
        id: `chg:${ch.driverId}:${ch.fromConstructorId}:${ch.toConstructorId}`,
        source: gId,
        target: entityNodeId("Driver", ch.driverId),
        kind: "changedFrom",
        weight: Math.max(1, fromEntries),
        label: `from ${ch.fromConstructor}`,
        detail: `Moved from ${ch.fromConstructor} (${prevYear}, ${fromEntries} entries) to ${ch.toConstructor} (${year}, ${toEntries} entries)`,
      });
    }
  }

  // Add teammate relationships between drivers sharing a primary constructor in this season
  const primaryPaired = new Set<number>();
  for (const cId of laneOrder) {
    const list = (driversByCons.get(cId) ?? []).sort((a, b) => b.entries - a.entries || a.driverId - b.driverId);
    if (list.length >= 2) {
      const a = list[0]!.driverId;
      const b = list[1]!.driverId;
      primaryPaired.add(Math.min(a, b) * 100000 + Math.max(a, b));
    }
  }

  for (const pair of teammatePairs(data, year)) {
    const pA = primaries.get(pair.driverA);
    const pB = primaries.get(pair.driverB);
    if (!pA || !pB) continue;
    if (pA.constructorId !== pair.constructorId || pB.constructorId !== pair.constructorId) continue;
    const lo = Math.min(pair.driverA, pair.driverB);
    const hi = Math.max(pair.driverA, pair.driverB);
    const isPrimary = primaryPaired.has(lo * 100000 + hi);
    const span = formatYearSpan(pair.firstYear, pair.lastYear);
    const raceWord = pair.sharedRaces === 1 ? "shared race" : "shared races";
    edges.push({
      id: `tm:${lo}:${hi}:${pair.constructorId}`,
      source: entityNodeId("Driver", pair.driverA),
      target: entityNodeId("Driver", pair.driverB),
      kind: "teammate",
      weight: pair.sharedRaces,
      primaryPairing: isPrimary,
      detail: `${pair.driverAName} finished ahead of ${pair.driverBName} in ${pair.aAhead} races, behind in ${pair.bAhead} at ${pair.constructorName} (${pair.sharedRaces} ${raceWord}, ${span})`,
    });
  }

  finalizeDegrees(nodes, edges);

  const emphasisIds = changes.map((c) => entityNodeId("Driver", c.driverId));
  const spotlightItems: SpotlightItem[] =
    changes.length > 0
      ? changes.map((c) => ({
          id: entityNodeId("Driver", c.driverId),
          label: c.driverName,
          note: `${c.fromConstructor} to ${c.toConstructor}`,
        }))
      : [...driverIdSet]
          .map((id) => ({ drv: data.index.drivers.get(id)!, pts: seasonDriverStats.get(id)?.points ?? 0 }))
          .sort((a, b) => b.pts - a.pts || a.drv.id - b.drv.id)
          .slice(0, 6)
          .map(({ drv, pts }) => ({
            id: entityNodeId("Driver", drv.id),
            label: drv.name,
            note: `${fmtPts(pts)} pts in ${year}`,
          }));

  return {
    id: prevYear ? `season-${prevYear}-${year}` : `season-${year}`,
    layout: "lanes",
    title: prevYear ? `${prevYear} to ${year} constructor transition` : `${year} Formula 1 grid`,
    subtitle: prevYear
      ? `${driverIdSet.size} drivers in ${year}; ${changes.length} changed primary constructor from ${prevYear}.`
      : `${driverIdSet.size} drivers across ${laneOrder.length} constructors in ${year}.`,
    year,
    prevYear,
    laneOrder,
    ghostOnlyLanes: [...ghostOnlySet].sort((a, b) => a - b),
    emphasis: { ids: emphasisIds },
    annotations: changes.map((c) => ({
      id: entityNodeId("Driver", c.driverId),
      text: `from ${c.fromConstructor}`,
    })),
    nodes,
    edges,
    spotlightTitle: changes.length > 0 ? `Changed primary team (${prevYear} to ${year})` : `Top points in ${year}`,
    spotlightItems,
  };
}

/**
 * Query scenes (Section 8) driven by the same graph engine and contract.
 */
export function buildQueryScene(data: Ms2Data, queryNumber: 1 | 2 | 3 | 4 | 5, options?: { showAllQ4?: boolean }): Scene {
  if (queryNumber === 5) {
    const base = buildSeasonScene(data, 2021, 2020);
    return {
      ...base,
      id: "q5",
      title: "Query 5: 2020 to 2021 constructor changes",
    };
  }

  if (queryNumber === 1) {
    const q1 = data.ms2.questions.find((q) => q.number === 1);
    const base = buildSeasonScene(data, 2021);
    const byName = new Map<string, { points: number; wins: number }>();
    for (const r of q1?.rows ?? []) {
      byName.set(String(r.Driver), { points: Number(r.Points ?? 0), wins: Number(r.Wins ?? 0) });
    }
    const nodes = base.nodes.map((n) => {
      if (n.nodeKind !== "driver") return n;
      const row = byName.get(n.label);
      if (!row) return n;
      return {
        ...n,
        metricText: `${fmtPts(row.points)} pts`,
        winCount: row.wins > 0 ? row.wins : undefined,
        tooltipLine: `2021: ${n.teamName ?? "Constructor"}, ${fmtPts(row.points)} points, ${row.wins} ${row.wins === 1 ? "win" : "wins"}`,
        priority: 60 + row.wins * 10 + Math.min(30, row.points / 12),
      };
    });
    return {
      ...base,
      id: "q1",
      title: "Query 1: 2021 championship standings",
      subtitle: "21 drivers in team lanes. Points below each surname; race wins in the corner ring.",
      metric: { name: "Points", format: (v) => `${fmtPts(v)} pts` },
      nodes,
    };
  }

  if (queryNumber === 2) {
    const q2 = data.ms2.questions.find((q) => q.number === 2);
    const nodes: NodeSpec[] = [];
    const rows = q2?.rows ?? [];
    rows.forEach((row, idx) => {
      const name = String(row.Constructor ?? "");
      const cons = findConstructorByName(data, name);
      if (!cons) return;
      const entries = Number(row.Entries ?? 0);
      const classified = Number(row.Classified ?? 0);
      const rel = Number(row.Reliability ?? 0);
      nodes.push({
        id: entityNodeId("Constructor", cons.id),
        kind: "Constructor",
        nodeKind: "constructor",
        rawId: cons.id,
        label: cons.name,
        nationality: cons.nationality,
        teamId: cons.id,
        teamName: cons.name,
        year: 2021,
        axisIndex: idx,
        axisValue: rel,
        metricText: `${(rel * 100).toFixed(1)}% · ${entries}`,
        tooltipLine: `2014 to 2021: ${classified} classified of ${entries} entries (${rel.toFixed(3)})`,
        metrics: { entries, classified, reliability: rel },
        degree: 0,
        priority: 100 - idx,
      });
    });

    return {
      id: "q2",
      layout: "axis",
      title: "Query 2: constructor reliability, 2014 to 2021",
      subtitle: "11 constructors with at least 100 entries, placed along a 0 to 1 classification axis.",
      year: 2021,
      axis: {
        min: 0,
        max: 1,
        label: "Classification reliability (0.00 to 1.00)",
        ticks: [0, 0.25, 0.5, 0.75, 1],
        formatTick: (v) => v.toFixed(2),
      },
      metric: { name: "Reliability", format: (v) => v.toFixed(3) },
      emphasis: { ids: nodes.slice(0, 3).map((n) => n.id) },
      annotations: [],
      nodes,
      edges: [],
      spotlightTitle: "Most reliable (2014 to 2021)",
      spotlightItems: nodes.slice(0, 6).map((n) => ({
        id: n.id,
        label: n.label,
        note: `${((n.metrics.reliability ?? 0) * 100).toFixed(1)}% (${n.metrics.entries} entries)`,
      })),
    };
  }

  if (queryNumber === 3) {
    const q3 = data.ms2.questions.find((q) => q.number === 3);
    const row = q3?.rows[0] ?? { Constructor: "Mercedes", Shared_Races: 100, Hamilton_Ahead: 75, Bottas_Ahead: 25 };
    const shared = Number(row.Shared_Races ?? 100);
    const hamAhead = Number(row.Hamilton_Ahead ?? 75);
    const botAhead = Number(row.Bottas_Ahead ?? 25);
    const consName = String(row.Constructor ?? "Mercedes");

    const ham = data.index.drivers.get(1);
    const bot = data.index.drivers.get(822);
    const mer = findConstructorByName(data, consName) ?? data.constructors.get(131);

    const nodes: NodeSpec[] = [];
    const edges: EdgeSpec[] = [];

    if (ham && bot && mer) {
      const hamId = entityNodeId("Driver", ham.id);
      const merId = entityNodeId("Constructor", mer.id);
      const botId = entityNodeId("Driver", bot.id);

      const hamParts = driverNameParts(data, ham.id);
      const botParts = driverNameParts(data, bot.id);
      nodes.push(
        {
          id: hamId,
          kind: "Driver",
          nodeKind: "driver",
          rawId: ham.id,
          label: ham.name,
          firstName: hamParts.first,
          lastName: hamParts.last,
          nationality: ham.nationality,
          years: formatYearSpan(ham.firstYear, ham.lastYear),
          teamId: mer.id,
          teamName: mer.name,
          year: 2021,
          axisIndex: 0,
          tooltipLine: `Finished ahead in ${hamAhead} of ${shared} shared ${mer.name} races`,
          metrics: { starts: ham.starts, wins: ham.wins, podiums: ham.podiums, points: ham.points },
          degree: 1,
          priority: 100,
        },
        {
          id: merId,
          kind: "Constructor",
          nodeKind: "constructor",
          rawId: mer.id,
          label: mer.name,
          nationality: mer.nationality,
          teamId: mer.id,
          teamName: mer.name,
          year: 2021,
          axisIndex: 1,
          metricText: `${shared} shared races`,
          tooltipLine: `${mer.name}: ${shared} shared races between Hamilton and Bottas`,
          metrics: { sharedRaces: shared },
          degree: 2,
          priority: 100,
        },
        {
          id: botId,
          kind: "Driver",
          nodeKind: "driver",
          rawId: bot.id,
          label: bot.name,
          firstName: botParts.first,
          lastName: botParts.last,
          nationality: bot.nationality,
          years: formatYearSpan(bot.firstYear, bot.lastYear),
          teamId: mer.id,
          teamName: mer.name,
          year: 2021,
          axisIndex: 2,
          tooltipLine: `Finished ahead in ${botAhead} of ${shared} shared ${mer.name} races`,
          metrics: { starts: bot.starts, wins: bot.wins, podiums: bot.podiums, points: bot.points },
          degree: 1,
          priority: 100,
        },
      );

      edges.push(
        {
          id: "q3:ham-mer",
          source: hamId,
          target: merId,
          kind: "path",
          weight: hamAhead,
          label: `Hamilton ahead ${hamAhead}`,
          detail: `Lewis Hamilton finished ahead of Valtteri Bottas in ${hamAhead} of ${shared} shared ${mer.name} races`,
        },
        {
          id: "q3:bot-mer",
          source: merId,
          target: botId,
          kind: "path",
          weight: botAhead,
          label: `Bottas ahead ${botAhead}`,
          detail: `Valtteri Bottas finished ahead of Lewis Hamilton in ${botAhead} of ${shared} shared ${mer.name} races`,
        },
      );
    }

    return {
      id: "q3",
      layout: "triptych",
      title: `Query 3: Hamilton and Bottas at ${consName}`,
      subtitle: `${shared} shared races: Hamilton ahead ${hamAhead}, Bottas ahead ${botAhead}.`,
      year: 2021,
      emphasis: { ids: nodes.map((n) => n.id) },
      annotations: [{ id: "q3-shared", text: `${shared} shared races` }],
      nodes,
      edges,
      spotlightTitle: "Head to head at Mercedes",
      spotlightItems: nodes.map((n) => ({
        id: n.id,
        label: n.label,
        note: n.id === "Driver:1" ? `Ahead ${hamAhead}` : n.id === "Driver:822" ? `Ahead ${botAhead}` : `${shared} shared races`,
      })),
    };
  }

  // Query 4: Monaco before 2020 (circuit plate on left + top 12 portrait strip + optional remaining 94 dots)
  const q4 = data.ms2.questions.find((q) => q.number === 4);
  const monaco = data.circuits.get(6) ?? [...data.circuits.values()].find((c) => c.name.includes("Monaco"));
  const rows = q4?.rows ?? [];
  const showAll = Boolean(options?.showAllQ4);
  const visibleRows = showAll ? rows : rows.slice(0, 12);

  const nodes: NodeSpec[] = [];
  const edges: EdgeSpec[] = [];
  const monacoId = monaco ? entityNodeId("Circuit", monaco.id) : "Circuit:6";

  if (monaco) {
    nodes.push({
      id: monacoId,
      kind: "Circuit",
      nodeKind: "circuit",
      rawId: monaco.id,
      label: monaco.name,
      nationality: monaco.country,
      country: monaco.country,
      year: 2019,
      axisIndex: -1,
      tooltipLine: `${monaco.name}, ${monaco.country} (${rows.length} drivers with 5+ starts before 2020)`,
      metrics: {},
      degree: 0,
      priority: 100,
    });
  }

  const monacoPodiums = monaco ? circuitPodiums(data, monaco.id) : [];
  const monacoTeamByDriver = new Map<number, { id: number; name: string }>();
  for (const p of monacoPodiums) {
    if (!monacoTeamByDriver.has(p.driverId)) {
      const c = data.constructors.get(p.constructorId);
      if (c) monacoTeamByDriver.set(p.driverId, { id: c.id, name: c.name });
    }
  }

  const lastTeamByDriver = new Map<number, number>();
  for (const [dId, cId] of data.graphFile.stints) {
    lastTeamByDriver.set(dId, cId);
  }

  visibleRows.forEach((row, idx) => {
    const name = String(row.Driver ?? "");
    const drv = findDriverByName(data, name);
    if (!drv) return;
    const starts = Number(row.Starts ?? 0);
    const avg = Number(row.Avg_Finish ?? 0);
    const wins = Number(row.Wins ?? 0);
    const dId = entityNodeId("Driver", drv.id);
    const team = monacoTeamByDriver.get(drv.id);
    const fallbackTeamId = team?.id ?? lastTeamByDriver.get(drv.id) ?? 0;
    const fallbackCons = data.constructors.get(fallbackTeamId);
    const parts = driverNameParts(data, drv.id);

    nodes.push({
      id: dId,
      kind: "Driver",
      nodeKind: "driver",
      rawId: drv.id,
      label: drv.name,
      firstName: parts.first,
      lastName: parts.last,
      nationality: drv.nationality,
      years: formatYearSpan(drv.firstYear, drv.lastYear),
      teamId: team?.id ?? fallbackTeamId,
      teamName: team?.name ?? fallbackCons?.name ?? "",
      year: Math.min(2019, drv.lastYear),
      axisIndex: idx,
      axisValue: avg,
      compactDot: idx >= 12,
      metricText: avg.toFixed(2),
      winCount: wins > 0 ? wins : undefined,
      tooltipLine: `Monaco before 2020: ${avg.toFixed(2)} avg finish across ${starts} starts, ${wins} ${wins === 1 ? "win" : "wins"}`,
      metrics: { starts, wins, avgFinish: avg, podiums: drv.podiums, points: drv.points },
      degree: 1,
      priority: idx < 12 ? 95 - idx : 10,
    });

    if (idx < 12) {
      edges.push({
        id: `q4:${drv.id}`,
        source: dId,
        target: monacoId,
        kind: "podiumAt",
        weight: Math.max(1, wins),
        detail: `${starts} Monaco starts before 2020, average finish ${avg.toFixed(2)}, ${wins} wins`,
      });
    }
  });

  finalizeDegrees(nodes, edges);

  return {
    id: "q4",
    layout: "axis",
    title: "Query 4: Circuit de Monaco before 2020",
    subtitle: showAll
      ? `All ${rows.length} drivers with 5+ Monaco starts before 2020 (top 12 portraits, ranks 13 to ${rows.length} as monogram dots).`
      : `Top 12 of ${rows.length} drivers with 5+ Monaco starts before 2020, ranked by average finish.`,
    year: 2019,
    metric: { name: "Avg finish", format: (v) => v.toFixed(2) },
    emphasis: { ids: nodes.slice(1, 5).map((n) => n.id) },
    annotations: [],
    nodes,
    edges,
    spotlightTitle: "Lowest Monaco average finish",
    spotlightItems: nodes.slice(1, 7).map((n) => ({
      id: n.id,
      label: n.label,
      note: `Avg ${n.metrics.avgFinish?.toFixed(2)} (${n.metrics.wins ?? 0} wins)`,
    })),
  };
}

/**
 * Ego 1-hop neighborhood scene (Section 6.2):
 * Chosen entity centered at (0, 0), neighbors ordered stably on 1 or 2 concentric rings.
 */
export function buildEgoScene(data: Ms2Data, kind: EntityKind, rawId: number): Scene {
  const nodes: NodeSpec[] = [];
  const edges: EdgeSpec[] = [];
  const nodeMap = new Map<string, NodeSpec>();

  if (kind === "Driver") {
    const drv = data.index.drivers.get(rawId);
    if (!drv) return buildSeasonScene(data, 2021, 2020);
    const centerId = entityNodeId("Driver", drv.id);
    const byTeam = new Map<number, { entries: number; first: number; last: number; wins: number; points: number }>();
    for (const [dId, cId, year, races, , wins, points] of data.graphFile.stints) {
      if (dId !== drv.id) continue;
      const cur = byTeam.get(cId) ?? { entries: 0, first: year, last: year, wins: 0, points: 0 };
      cur.entries += races;
      cur.first = Math.min(cur.first, year);
      cur.last = Math.max(cur.last, year);
      cur.wins += wins;
      cur.points += points;
      byTeam.set(cId, cur);
    }
    const sortedTeams = [...byTeam.entries()].sort((a, b) => b[1].last - a[1].last || a[0] - b[0]);
    const lastTeamId = sortedTeams[0]?.[0] ?? 0;
    const lastTeamName = data.constructors.get(lastTeamId)?.name ?? "";

    const centerParts = driverNameParts(data, drv.id);
    const center: NodeSpec = {
      id: centerId,
      kind: "Driver",
      nodeKind: "driver",
      rawId: drv.id,
      label: drv.name,
      firstName: centerParts.first,
      lastName: centerParts.last,
      nationality: drv.nationality,
      years: formatYearSpan(drv.firstYear, drv.lastYear),
      teamId: lastTeamId,
      teamName: lastTeamName,
      year: drv.lastYear,
      isCenter: true,
      tooltipLine: `${formatYearSpan(drv.firstYear, drv.lastYear)}: ${drv.starts} starts, ${drv.wins} wins, ${fmtPts(drv.points)} points`,
      metrics: { starts: drv.starts, wins: drv.wins, podiums: drv.podiums, points: drv.points },
      degree: 0,
      priority: 100,
    };
    nodeMap.set(centerId, center);
    nodes.push(center);

    for (const [cId, info] of sortedTeams) {
      const cons = data.constructors.get(cId);
      if (!cons) continue;
      const cid = entityNodeId("Constructor", cId);
      const cNode: NodeSpec = {
        id: cid,
        kind: "Constructor",
        nodeKind: "constructor",
        rawId: cId,
        label: cons.name,
        nationality: cons.nationality,
        teamId: cId,
        teamName: cons.name,
        year: info.last,
        metricText: formatYearSpan(info.first, info.last),
        tooltipLine: `${centerParts.last} at ${cons.name}: ${info.entries} entries, ${info.wins} wins`,
        metrics: { starts: info.entries, wins: info.wins, points: info.points },
        degree: 0,
        priority: 90,
      };
      nodeMap.set(cid, cNode);
      nodes.push(cNode);
      edges.push({
        id: `ego-rf:${drv.id}:${cId}`,
        source: centerId,
        target: cid,
        kind: "racedFor",
        weight: info.entries,
        detail: `${formatYearSpan(info.first, info.last)}: ${info.entries} entries, ${info.wins} wins`,
      });
    }

    const neighborIds = data.index.neighbours.get(drv.id) ?? [];
    const egoLinks: Array<{
      to: number;
      constructorId: number;
      constructorName: string;
      sharedRaces: number;
      aAhead: number;
      bAhead: number;
      firstYear: number;
      lastYear: number;
    }> = [];
    for (const otherId of neighborIds) {
      for (const rec of sharedRaces(data, drv.id, otherId)) {
        egoLinks.push({ to: otherId, ...rec });
      }
    }
    egoLinks.sort((a, b) => b.sharedRaces - a.sharedRaces || a.to - b.to);

    for (const link of egoLinks.slice(0, 10)) {
      const other = data.index.drivers.get(link.to);
      if (!other) continue;
      const oid = entityNodeId("Driver", other.id);
      const otherParts = driverNameParts(data, other.id);
      const detail = formatTeammateDetail(
        drv.name,
        {
          from: drv.id,
          to: link.to,
          constructorId: link.constructorId,
          sharedRaces: link.sharedRaces,
          fromAhead: link.aAhead,
          toAhead: link.bAhead,
          firstYear: link.firstYear,
          lastYear: link.lastYear,
        },
        link.constructorName,
      );
      if (!nodeMap.has(oid)) {
        const oNode: NodeSpec = {
          id: oid,
          kind: "Driver",
          nodeKind: "driver",
          rawId: other.id,
          label: other.name,
          firstName: otherParts.first,
          lastName: otherParts.last,
          nationality: other.nationality,
          years: formatYearSpan(other.firstYear, other.lastYear),
          teamId: link.constructorId,
          teamName: link.constructorName,
          year: other.lastYear,
          metricText: `${link.sharedRaces} shared`,
          tooltipLine: detail,
          metrics: { starts: other.starts, wins: other.wins, podiums: other.podiums, points: other.points },
          degree: 0,
          priority: 80,
        };
        nodeMap.set(oid, oNode);
        nodes.push(oNode);
      }
      edges.push({
        id: `ego-tm:${drv.id}:${other.id}:${link.constructorId}`,
        source: centerId,
        target: oid,
        kind: "teammate",
        weight: link.sharedRaces,
        detail,
      });
    }

    finalizeDegrees(nodes, edges);
    return {
      id: `explore-driver-${drv.id}`,
      layout: "ego",
      title: `${drv.name}: 1-hop neighborhood`,
      subtitle: `${sortedTeams.length} constructors and top teammate pairings across ${formatYearSpan(drv.firstYear, drv.lastYear)}.`,
      year: drv.lastYear,
      emphasis: { ids: [centerId] },
      annotations: [],
      nodes,
      edges,
      spotlightTitle: "Connections",
      spotlightItems: nodes.slice(1, 7).map((n) => ({
        id: n.id,
        label: n.label,
        note: n.metricText ?? n.kind,
      })),
    };
  }

  if (kind === "Constructor") {
    const cons = data.constructors.get(rawId);
    if (!cons) return buildSeasonScene(data, 2021, 2020);
    const centerId = entityNodeId("Constructor", cons.id);
    const byDriver = new Map<number, { entries: number; wins: number; first: number; last: number }>();
    for (const [dId, cId, year, races, , wins] of data.graphFile.stints) {
      if (cId !== cons.id) continue;
      const cur = byDriver.get(dId) ?? { entries: 0, wins: 0, first: year, last: year };
      cur.entries += races;
      cur.wins += wins;
      cur.first = Math.min(cur.first, year);
      cur.last = Math.max(cur.last, year);
      byDriver.set(dId, cur);
    }
    const topDrivers = [...byDriver.entries()]
      .sort((a, b) => b[1].entries - a[1].entries || a[0] - b[0])
      .slice(0, 16);

    nodes.push({
      id: centerId,
      kind: "Constructor",
      nodeKind: "constructor",
      rawId: cons.id,
      label: cons.name,
      nationality: cons.nationality,
      teamId: cons.id,
      teamName: cons.name,
      year: topDrivers[0]?.[1].last ?? 2021,
      isCenter: true,
      tooltipLine: `${cons.name} (${cons.nationality}): ${byDriver.size} drivers across export history`,
      metrics: { starts: [...byDriver.values()].reduce((s, x) => s + x.entries, 0) },
      degree: 0,
      priority: 100,
    });

    for (const [dId, info] of topDrivers) {
      const drv = data.index.drivers.get(dId);
      if (!drv) continue;
      const id = entityNodeId("Driver", dId);
      const parts = driverNameParts(data, drv.id);
      nodes.push({
        id,
        kind: "Driver",
        nodeKind: "driver",
        rawId: dId,
        label: drv.name,
        firstName: parts.first,
        lastName: parts.last,
        nationality: drv.nationality,
        years: formatYearSpan(drv.firstYear, drv.lastYear),
        teamId: cons.id,
        teamName: cons.name,
        year: info.last,
        metricText: `${info.entries} starts`,
        tooltipLine: `${drv.name} at ${cons.name}: ${info.entries} starts (${formatYearSpan(info.first, info.last)})`,
        metrics: { starts: drv.starts, wins: drv.wins, podiums: drv.podiums, points: drv.points },
        degree: 0,
        priority: 85,
      });
      edges.push({
        id: `ego-c:${cons.id}:${dId}`,
        source: id,
        target: centerId,
        kind: "racedFor",
        weight: info.entries,
        detail: `${info.entries} starts (${formatYearSpan(info.first, info.last)}), ${info.wins} wins`,
      });
    }

    finalizeDegrees(nodes, edges);
    return {
      id: `explore-constructor-${cons.id}`,
      layout: "ego",
      title: `${cons.name}: 1-hop drivers`,
      subtitle: `Top ${topDrivers.length} of ${byDriver.size} drivers by entries for ${cons.name}.`,
      year: topDrivers[0]?.[1].last ?? 2021,
      emphasis: { ids: [centerId] },
      annotations: [],
      nodes,
      edges,
      spotlightTitle: `Most entries for ${cons.name}`,
      spotlightItems: nodes.slice(1, 7).map((n) => ({
        id: n.id,
        label: n.label,
        note: n.metricText ?? "",
      })),
    };
  }

  // Circuit ego scene
  const cir = data.circuits.get(rawId);
  if (!cir) return buildSeasonScene(data, 2021, 2020);
  const centerId = entityNodeId("Circuit", cir.id);
  const podiums = circuitPodiums(data, cir.id);
  const byDrv = new Map<number, { wins: number; podiums: number; teamId: number }>();
  for (const p of podiums) {
    const cur = byDrv.get(p.driverId) ?? { wins: 0, podiums: 0, teamId: p.constructorId };
    cur.wins += p.wins;
    cur.podiums += p.podiums;
    byDrv.set(p.driverId, cur);
  }
  const top = [...byDrv.entries()]
    .sort((a, b) => b[1].wins - a[1].wins || b[1].podiums - a[1].podiums || a[0] - b[0])
    .slice(0, 14);

  nodes.push({
    id: centerId,
    kind: "Circuit",
    nodeKind: "circuit",
    rawId: cir.id,
    label: cir.name,
    nationality: cir.country,
    country: cir.country,
    year: 2024,
    isCenter: true,
    tooltipLine: `${cir.name}, ${cir.country}`,
    metrics: {},
    degree: 0,
    priority: 100,
  });

  for (const [dId, info] of top) {
    const drv = data.index.drivers.get(dId);
    if (!drv) continue;
    const id = entityNodeId("Driver", dId);
    const team = data.constructors.get(info.teamId);
    const parts = driverNameParts(data, drv.id);
    nodes.push({
      id,
      kind: "Driver",
      nodeKind: "driver",
      rawId: dId,
      label: drv.name,
      firstName: parts.first,
      lastName: parts.last,
      nationality: drv.nationality,
      years: formatYearSpan(drv.firstYear, drv.lastYear),
      teamId: info.teamId,
      teamName: team?.name ?? "",
      year: drv.lastYear,
      metricText: `${info.wins}W / ${info.podiums}P`,
      winCount: info.wins > 0 ? info.wins : undefined,
      tooltipLine: `${drv.name} at ${cir.name}: ${info.wins} wins, ${info.podiums} podiums`,
      metrics: { starts: drv.starts, wins: drv.wins, podiums: drv.podiums, points: drv.points },
      degree: 0,
      priority: 85,
    });
    edges.push({
      id: `ego-cir:${cir.id}:${dId}`,
      source: id,
      target: centerId,
      kind: "podiumAt",
      weight: info.podiums,
      detail: `${info.wins} wins and ${info.podiums} podiums at ${cir.name}`,
    });
  }

  finalizeDegrees(nodes, edges);
  return {
    id: `explore-circuit-${cir.id}`,
    layout: "ego",
    title: `${cir.name}: podium leaders`,
    subtitle: `Top ${top.length} drivers by wins and podiums at ${cir.name}, ${cir.country}.`,
    year: 2024,
    emphasis: { ids: [centerId] },
    annotations: [],
    nodes,
    edges,
    spotlightTitle: `Podium leaders at ${cir.name}`,
    spotlightItems: nodes.slice(1, 7).map((n) => ({
      id: n.id,
      label: n.label,
      note: n.metricText ?? "",
    })),
  };
}

/** Filter a scene by enabled entity kinds and relationship kinds while keeping ghost nodes linked to Constructors. */
export function filterScene(
  scene: Scene,
  enabledKinds: Record<EntityKind, boolean>,
  enabledEdges: Record<EdgeKind, boolean>,
): Scene {
  const showChanged = enabledEdges.changedFrom;
  const keptNodes = scene.nodes.filter((n) => {
    if (n.isGhost) return enabledKinds.Constructor && showChanged;
    return enabledKinds[n.kind];
  });
  const keptIds = new Set(keptNodes.map((n) => n.id));
  const keptEdges = scene.edges.filter(
    (e) => enabledEdges[e.kind] && keptIds.has(e.source) && keptIds.has(e.target),
  );
  return {
    ...scene,
    nodes: keptNodes,
    edges: keptEdges,
  };
}
