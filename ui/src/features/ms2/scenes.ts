/**
 * Unified Scene contract and builders for the Milestone 2 (#/ms2) graph engine.
 *
 * Drives the opening 2020 to 2021 transition view, the interactive season scrubber,
 * all five Cypher query views (Q1 to Q5), and 1-hop entity focus views from one contract.
 */
import { driverSeasons, linksBetween, teammatesOf } from "../../lib/graph.ts";
import {
  circuitPodiums,
  constructorChanges,
  entityNodeId,
  findConstructorByName,
  findDriverByName,
  formatTeammateDetail,
  formatYearSpan,
  primaryConstructorsForSeason,
  q1Standings,
  q2Reliability,
  q3HeadToHead,
  q4Monaco,
  stintsForSeason,
  teammatePairs,
  type EntityKind,
  type Ms2Data,
} from "./data.ts";

export type EdgeKind = "racedFor" | "teammate" | "podiumAt" | "changedFrom" | "path";

export interface NodeSpec {
  id: string;
  rawId: number;
  kind: EntityKind;
  label: string;
  nationality: string;
  years: string;
  sizeValue?: number;
  scaleValue?: number;
  badge?: string;
  changed?: boolean;
  clusterId?: string;
  prevClusterId?: string;
  fixedPos?: { x: number; y: number };
  metrics: {
    starts?: number;
    wins?: number;
    podiums?: number;
    points?: number;
    entries?: number;
    classified?: number;
    reliability?: number;
    avgFinish?: number;
  };
  degree: number;
}

export interface EdgeSpec {
  id: string;
  source: string;
  target: string;
  kind: EdgeKind;
  label: string;
  weight: number;
  detail: string;
}

export interface Scene {
  id: string;
  title: string;
  subtitle: string;
  nodes: NodeSpec[];
  edges: EdgeSpec[];
  emphasis: { ids: string[]; style: "path" | "changed" | "size" };
  annotations: { id: string; text: string }[];
  /** Optional scene-specific highlight list for the side panel when nothing is selected (replaces G9). */
  spotlightTitle?: string;
  spotlightItems?: { id: string; label: string; note: string }[];
}

function finalizeDegrees(nodes: NodeSpec[], edges: EdgeSpec[]): void {
  const counts = new Map<string, number>();
  for (const e of edges) {
    counts.set(e.source, (counts.get(e.source) ?? 0) + 1);
    counts.set(e.target, (counts.get(e.target) ?? 0) + 1);
  }
  for (const n of nodes) n.degree = counts.get(n.id) ?? 0;
}

function addDriverNode(map: Map<string, NodeSpec>, data: Ms2Data, driverId: number, patch?: Partial<NodeSpec>): NodeSpec | null {
  const id = entityNodeId("Driver", driverId);
  const existing = map.get(id);
  if (existing) {
    if (patch) Object.assign(existing, patch);
    return existing;
  }
  const d = data.index.drivers.get(driverId);
  if (!d) return null;
  const node: NodeSpec = {
    id,
    rawId: driverId,
    kind: "Driver",
    label: d.name,
    nationality: d.nationality,
    years: formatYearSpan(d.firstYear, d.lastYear),
    metrics: {
      starts: d.starts,
      wins: d.wins,
      podiums: d.podiums,
      points: d.points,
    },
    degree: 0,
    ...patch,
  };
  map.set(id, node);
  return node;
}

function addConstructorNode(map: Map<string, NodeSpec>, data: Ms2Data, constructorId: number, patch?: Partial<NodeSpec>): NodeSpec | null {
  const id = entityNodeId("Constructor", constructorId);
  const existing = map.get(id);
  if (existing) {
    if (patch) Object.assign(existing, patch);
    return existing;
  }
  const c = data.constructors.get(constructorId);
  if (!c) return null;
  const node: NodeSpec = {
    id,
    rawId: constructorId,
    kind: "Constructor",
    label: c.name,
    nationality: c.nationality,
    years: "",
    metrics: {},
    degree: 0,
    ...patch,
  };
  map.set(id, node);
  return node;
}

function addCircuitNode(map: Map<string, NodeSpec>, data: Ms2Data, circuitId: number, patch?: Partial<NodeSpec>): NodeSpec | null {
  const id = entityNodeId("Circuit", circuitId);
  const existing = map.get(id);
  if (existing) {
    if (patch) Object.assign(existing, patch);
    return existing;
  }
  const circ = data.circuits.get(circuitId);
  if (!circ) return null;
  const node: NodeSpec = {
    id,
    rawId: circuitId,
    kind: "Circuit",
    label: circ.name,
    nationality: circ.country,
    years: "",
    metrics: {},
    degree: 0,
    ...patch,
  };
  map.set(id, node);
  return node;
}

/**
 * Season graph scene for `year`. When `prevYear` is provided (default: `year - 1`),
 * every driver who changed primary constructor between `prevYear` and `year` is marked
 * with `changed: true` and keeps a `changedFrom` edge back to their `prevYear` constructor.
 */
export function buildSeasonScene(data: Ms2Data, year: number, prevYear?: number, idOverride?: string): Scene {
  const nodesMap = new Map<string, NodeSpec>();
  const edges: EdgeSpec[] = [];
  const edgeIds = new Set<string>();
  const annotations: { id: string; text: string }[] = [];

  const stints = stintsForSeason(data, year);
  const primary = primaryConstructorsForSeason(data, year);
  const changes = prevYear !== undefined ? constructorChanges(data, prevYear, year) : [];
  const changeByDriver = new Map(changes.map((c) => [c.driverId, c]));

  const maxPts = Math.max(1, ...stints.map((s) => s.points));

  for (const s of stints) {
    const teamId = entityNodeId("Constructor", s.constructorId);
    const change = changeByDriver.get(s.driverId);
    const isPrimary = primary.get(s.driverId)?.constructorId === s.constructorId;

    addConstructorNode(nodesMap, data, s.constructorId);
    addDriverNode(nodesMap, data, s.driverId, {
      changed: Boolean(change),
      clusterId: isPrimary ? teamId : undefined,
      prevClusterId: change ? entityNodeId("Constructor", change.fromConstructorId) : undefined,
      sizeValue: Math.max(0.18, s.points / maxPts),
      badge: change ? `${change.fromConstructor} to ${change.toConstructor}` : s.points > 0 ? `${s.points} pts` : undefined,
    });

    const dId = entityNodeId("Driver", s.driverId);
    const eid = `rf:${dId}->${teamId}:${year}`;
    if (!edgeIds.has(eid)) {
      edgeIds.add(eid);
      const raceWord = s.races === 1 ? "race" : "races";
      const winPart = s.wins > 0 ? `, ${s.wins} ${s.wins === 1 ? "win" : "wins"}` : "";
      edges.push({
        id: eid,
        source: dId,
        target: teamId,
        kind: "racedFor",
        label: String(year),
        weight: s.races,
        detail: `${s.driverName} drove for ${s.constructorName} in ${year}: ${s.races} ${raceWord}, ${s.points} points${winPart}`,
      });
    }
  }

  // Draw the previous-year constructor and changedFrom trail for every driver who changed team (G4)
  for (const ch of changes) {
    const prevTeamId = entityNodeId("Constructor", ch.fromConstructorId);
    const dId = entityNodeId("Driver", ch.driverId);
    addConstructorNode(nodesMap, data, ch.fromConstructorId, {
      badge: `${ch.fromYear} team`,
    });
    const eid = `cf:${dId}->${prevTeamId}:${ch.fromYear}`;
    if (!edgeIds.has(eid)) {
      edgeIds.add(eid);
      edges.push({
        id: eid,
        source: dId,
        target: prevTeamId,
        kind: "changedFrom",
        label: `${ch.fromYear} team`,
        weight: 2,
        detail: `${ch.driverName} primary constructor in ${ch.fromYear} was ${ch.fromConstructor}, before moving to ${ch.toConstructor} in ${ch.toYear}`,
      });
    }
    annotations.push({ id: dId, text: `${ch.fromConstructor} to ${ch.toConstructor}` });
  }

  // Teammates in `year`
  for (const pair of teammatePairs(data, year)) {
    const aId = entityNodeId("Driver", pair.driverA);
    const bId = entityNodeId("Driver", pair.driverB);
    if (!nodesMap.has(aId) || !nodesMap.has(bId)) continue;
    const eid = `tm:${aId}-${bId}:${pair.constructorId}`;
    if (!edgeIds.has(eid)) {
      edgeIds.add(eid);
      const raceWord = pair.sharedRaces === 1 ? "shared race" : "shared races";
      edges.push({
        id: eid,
        source: aId,
        target: bId,
        kind: "teammate",
        label: `${pair.sharedRaces}`,
        weight: pair.sharedRaces,
        detail: `${pair.driverAName} finished ahead ${pair.aAhead} times, ${pair.driverBName} ahead ${pair.bAhead} times at ${pair.constructorName} (${pair.sharedRaces} ${raceWord}, ${formatYearSpan(pair.firstYear, pair.lastYear)})`,
      });
    }
  }

  const nodes = [...nodesMap.values()];
  finalizeDegrees(nodes, edges);

  const spotlightItems =
    changes.length > 0
      ? changes.map((c) => ({
          id: entityNodeId("Driver", c.driverId),
          label: c.driverName,
          note: `${c.fromConstructor} to ${c.toConstructor}`,
        }))
      : stints.slice(0, 8).map((s) => ({
          id: entityNodeId("Driver", s.driverId),
          label: s.driverName,
          note: `${s.constructorName}, ${s.points} pts`,
        }));

  const changedIds = changes.map((c) => entityNodeId("Driver", c.driverId));
  return {
    id: idOverride ?? `season-${year}`,
    title: prevYear !== undefined ? `${prevYear} to ${year} constructor transition` : `${year} Formula 1 grid`,
    subtitle:
      changes.length > 0
        ? `${stints.length} drivers in ${year}; ${changes.length} changed primary constructor from ${prevYear}.`
        : `${stints.length} drivers and their constructors in ${year}.`,
    nodes,
    edges,
    emphasis: { ids: changedIds, style: "changed" },
    annotations,
    spotlightTitle: changes.length > 0 ? `Changed primary team (${prevYear} to ${year})` : `Top points in ${year}`,
    spotlightItems,
  };
}

/** Build the graph scene coupled to one of the five brief Cypher queries. */
export function buildQueryScene(data: Ms2Data, queryNum: 1 | 2 | 3 | 4 | 5): Scene {
  if (queryNum === 5) {
    return buildSeasonScene(data, 2021, 2020, "q5");
  }

  if (queryNum === 1) {
    const rows = q1Standings(data);
    const maxPts = Math.max(1, ...rows.map((r) => r.Points));
    const base = buildSeasonScene(data, 2021, undefined, "q1");
    const byName = new Map(rows.map((r) => [r.Driver.toLowerCase(), r]));
    for (const n of base.nodes) {
      if (n.kind !== "Driver") continue;
      const r = byName.get(n.label.toLowerCase());
      if (r) {
        n.sizeValue = Math.max(0.16, r.Points / maxPts);
        n.metrics = { ...n.metrics, points: r.Points, wins: r.Wins };
        n.badge = r.Wins > 0 ? `${r.Points} pts, ${r.Wins} ${r.Wins === 1 ? "win" : "wins"}` : `${r.Points} pts`;
      }
    }
    const topIds = rows
      .slice(0, 3)
      .map((r) => findDriverByName(data, r.Driver))
      .filter((d): d is NonNullable<typeof d> => Boolean(d))
      .map((d) => entityNodeId("Driver", d.id));
    base.title = "Query 1: 2021 championship standings";
    base.subtitle = "21 drivers sized by Grand Prix points, linked to their 2021 constructors.";
    base.emphasis = { ids: topIds, style: "size" };
    base.spotlightTitle = "Top 2021 scorers (Grand Prix points)";
    base.spotlightItems = rows.slice(0, 8).map((r) => {
      const d = findDriverByName(data, r.Driver);
      return {
        id: d ? entityNodeId("Driver", d.id) : r.Driver,
        label: r.Driver,
        note: `${r.Points} pts, ${r.Wins} ${r.Wins === 1 ? "win" : "wins"}`,
      };
    });
    return base;
  }

  if (queryNum === 2) {
    const rows = q2Reliability(data);
    const nodesMap = new Map<string, NodeSpec>();
    const edges: EdgeSpec[] = [];
    const maxEntries = Math.max(1, ...rows.map((r) => r.Entries));
    const minRel = Math.min(...rows.map((r) => r.Reliability));
    const maxRel = Math.max(...rows.map((r) => r.Reliability));
    const relSpan = Math.max(0.01, maxRel - minRel);

    const teamIds: string[] = [];
    const teamDriverCounts = new Map<number, Map<number, number>>();
    for (let y = 2014; y <= 2021; y++) {
      for (const s of stintsForSeason(data, y)) {
        let m = teamDriverCounts.get(s.constructorId);
        if (!m) {
          m = new Map();
          teamDriverCounts.set(s.constructorId, m);
        }
        m.set(s.driverId, (m.get(s.driverId) ?? 0) + s.races);
      }
    }

    for (const r of rows) {
      const c = findConstructorByName(data, r.Constructor);
      if (!c) continue;
      const cid = entityNodeId("Constructor", c.id);
      teamIds.push(cid);
      addConstructorNode(nodesMap, data, c.id, {
        sizeValue: r.Entries / maxEntries,
        scaleValue: (r.Reliability - minRel) / relSpan,
        badge: `${(r.Reliability * 100).toFixed(1)}% (${r.Classified}/${r.Entries})`,
        metrics: { entries: r.Entries, classified: r.Classified, reliability: r.Reliability },
      });

      const driverMap = teamDriverCounts.get(c.id);
      if (driverMap) {
        const topDrivers = [...driverMap.entries()].sort((a, b) => b[1] - a[1] || a[0] - b[0]).slice(0, 2);
        for (const [driverId, races] of topDrivers) {
          const dNode = addDriverNode(nodesMap, data, driverId, { clusterId: cid, sizeValue: Math.min(1, races / 160) });
          if (!dNode) continue;
          edges.push({
            id: `rf:${dNode.id}->${cid}:1421`,
            source: dNode.id,
            target: cid,
            kind: "racedFor",
            label: `${races} races`,
            weight: races,
            detail: `${dNode.label} made ${races} starts for ${c.name} between 2014 and 2021`,
          });
        }
      }
    }

    const nodes = [...nodesMap.values()];
    finalizeDegrees(nodes, edges);
    return {
      id: "q2",
      title: "Query 2: constructor reliability, 2014 to 2021",
      subtitle: "11 constructors with at least 100 entries, sized by entries and shaded by classified share, with lead drivers.",
      nodes,
      edges,
      emphasis: { ids: teamIds, style: "size" },
      annotations: rows.slice(0, 3).map((r) => {
        const c = findConstructorByName(data, r.Constructor);
        return { id: c ? entityNodeId("Constructor", c.id) : r.Constructor, text: `${r.Reliability.toFixed(3)}` };
      }),
      spotlightTitle: "Highest classified finish share",
      spotlightItems: rows.slice(0, 6).map((r) => {
        const c = findConstructorByName(data, r.Constructor);
        return {
          id: c ? entityNodeId("Constructor", c.id) : r.Constructor,
          label: r.Constructor,
          note: `${r.Reliability.toFixed(3)} (${r.Classified}/${r.Entries})`,
        };
      }),
    };
  }

  if (queryNum === 3) {
    const [row] = q3HeadToHead(data);
    const nodesMap = new Map<string, NodeSpec>();
    const ham = addDriverNode(nodesMap, data, 1, {
      fixedPos: { x: -210, y: 0 },
      sizeValue: 0.95,
      badge: `Ahead ${row.Hamilton_Ahead} times`,
    });
    const merc = addConstructorNode(nodesMap, data, 131, {
      fixedPos: { x: 0, y: 0 },
      sizeValue: 1,
      badge: `${row.Shared_Races} shared races`,
    });
    const bot = addDriverNode(nodesMap, data, 822, {
      fixedPos: { x: 210, y: 0 },
      sizeValue: 0.72,
      badge: `Ahead ${row.Bottas_Ahead} times`,
    });

    const edges: EdgeSpec[] = [];
    if (ham && merc && bot) {
      edges.push(
        {
          id: "q3:ham-merc",
          source: ham.id,
          target: merc.id,
          kind: "path",
          label: `${row.Hamilton_Ahead} ahead`,
          weight: row.Hamilton_Ahead,
          detail: `Lewis Hamilton finished ahead of Valtteri Bottas in ${row.Hamilton_Ahead} of ${row.Shared_Races} shared races at Mercedes`,
        },
        {
          id: "q3:bot-merc",
          source: bot.id,
          target: merc.id,
          kind: "path",
          label: `${row.Bottas_Ahead} ahead`,
          weight: row.Bottas_Ahead,
          detail: `Valtteri Bottas finished ahead of Lewis Hamilton in ${row.Bottas_Ahead} of ${row.Shared_Races} shared races at Mercedes`,
        },
        {
          id: "q3:ham-bot",
          source: ham.id,
          target: bot.id,
          kind: "teammate",
          label: `${row.Shared_Races} shared races`,
          weight: row.Shared_Races,
          detail: `Lewis Hamilton finished ahead ${row.Hamilton_Ahead} times, behind ${row.Bottas_Ahead} times at Mercedes (${row.Shared_Races} shared races, 2017 to 2021)`,
        },
      );
    }

    const nodes = [...nodesMap.values()];
    finalizeDegrees(nodes, edges);
    return {
      id: "q3",
      title: "Query 3: Hamilton and Bottas at Mercedes",
      subtitle: `${row.Shared_Races} shared races: Hamilton finished ahead ${row.Hamilton_Ahead} times, Bottas ${row.Bottas_Ahead} times.`,
      nodes,
      edges,
      emphasis: { ids: nodes.map((n) => n.id), style: "path" },
      annotations: [
        { id: "Constructor:131", text: `${row.Shared_Races} shared races` },
      ],
      spotlightTitle: "Head-to-head path",
      spotlightItems: [
        { id: "Driver:1", label: "Lewis Hamilton", note: `Ahead ${row.Hamilton_Ahead} of ${row.Shared_Races}` },
        { id: "Constructor:131", label: "Mercedes", note: `${row.Shared_Races} shared races` },
        { id: "Driver:822", label: "Valtteri Bottas", note: `Ahead ${row.Bottas_Ahead} of ${row.Shared_Races}` },
      ],
    };
  }

  // Query 4: Monaco before 2020
  const rows = q4Monaco(data);
  const top = rows.slice(0, 22);
  const nodesMap = new Map<string, NodeSpec>();
  const edges: EdgeSpec[] = [];
  const monaco = addCircuitNode(nodesMap, data, 6, {
    fixedPos: { x: 0, y: 0 },
    sizeValue: 1,
    badge: `${rows.length} drivers (5+ starts)`,
  });

  const minAvg = top[0]?.Avg_Finish ?? 3.8;
  const maxAvg = top[top.length - 1]?.Avg_Finish ?? 8.0;
  const maxStarts = Math.max(1, ...top.map((r) => r.Starts));

  top.forEach((r, idx) => {
    const d = findDriverByName(data, r.Driver);
    if (!d || !monaco) return;
    // Place radially by average finish: best average closest to Circuit de Monaco
    const norm = (r.Avg_Finish - minAvg) / Math.max(0.5, maxAvg - minAvg);
    const ringRadius = 115 + norm * 165;
    const angle = (idx / top.length) * Math.PI * 2 - Math.PI / 2;
    const node = addDriverNode(nodesMap, data, d.id, {
      fixedPos: {
        x: Math.cos(angle) * ringRadius * 1.25,
        y: Math.sin(angle) * ringRadius * 0.92,
      },
      sizeValue: Math.max(0.22, r.Starts / maxStarts),
      badge: `avg ${r.Avg_Finish.toFixed(2)}, ${r.Starts} starts`,
      metrics: { starts: r.Starts, wins: r.Wins, avgFinish: r.Avg_Finish, podiums: d.podiums, points: d.points },
    });
    if (!node) return;
    edges.push({
      id: `q4:${node.id}->${monaco.id}`,
      source: node.id,
      target: monaco.id,
      kind: r.Wins > 0 ? "podiumAt" : "racedFor",
      label: r.Avg_Finish.toFixed(2),
      weight: r.Starts,
      detail: `${r.Driver} at Monaco before 2020: ${r.Starts} starts, average finish ${r.Avg_Finish.toFixed(2)}, ${r.Wins} ${r.Wins === 1 ? "win" : "wins"}`,
    });
  });

  const nodes = [...nodesMap.values()];
  finalizeDegrees(nodes, edges);
  const topIds = [
    "Circuit:6",
    ...top
      .slice(0, 4)
      .map((r) => findDriverByName(data, r.Driver))
      .filter((d): d is NonNullable<typeof d> => Boolean(d))
      .map((d) => entityNodeId("Driver", d.id)),
  ];

  return {
    id: "q4",
    title: "Query 4: Circuit de Monaco before 2020",
    subtitle: `Top ${top.length} of ${rows.length} qualifying drivers placed by average finish (closest to center = best average).`,
    nodes,
    edges,
    emphasis: { ids: topIds, style: "size" },
    annotations: top.slice(0, 4).map((r) => {
      const d = findDriverByName(data, r.Driver);
      return { id: d ? entityNodeId("Driver", d.id) : r.Driver, text: `avg ${r.Avg_Finish.toFixed(2)}` };
    }),
    spotlightTitle: "Best Monaco averages (pre-2020)",
    spotlightItems: top.slice(0, 6).map((r) => {
      const d = findDriverByName(data, r.Driver);
      return {
        id: d ? entityNodeId("Driver", d.id) : r.Driver,
        label: r.Driver,
        note: `avg ${r.Avg_Finish.toFixed(2)} (${r.Starts} starts, ${r.Wins} wins)`,
      };
    }),
  };
}

/** Focused 1-hop neighborhood for any driver, constructor, or circuit. */
export function buildEgoScene(data: Ms2Data, kind: EntityKind, rawId: number): Scene {
  const nodesMap = new Map<string, NodeSpec>();
  const edges: EdgeSpec[] = [];
  const centerId = entityNodeId(kind, rawId);

  if (kind === "Driver") {
    const center = addDriverNode(nodesMap, data, rawId, { fixedPos: { x: 0, y: 0 }, sizeValue: 1 });
    if (center) {
      const seasons = driverSeasons(data.index, rawId);
      const byTeam = new Map<number, { races: number; wins: number; points: number; first: number; last: number }>();
      for (const s of seasons) {
        const cur = byTeam.get(s.constructorId);
        if (!cur) byTeam.set(s.constructorId, { races: s.races, wins: s.wins, points: s.points, first: s.year, last: s.year });
        else {
          cur.races += s.races;
          cur.wins += s.wins;
          cur.points += s.points;
          cur.first = Math.min(cur.first, s.year);
          cur.last = Math.max(cur.last, s.year);
        }
      }
      for (const [cid, agg] of byTeam) {
        const team = addConstructorNode(nodesMap, data, cid, { years: formatYearSpan(agg.first, agg.last) });
        if (!team) continue;
        edges.push({
          id: `ego-rf:${center.id}->${team.id}`,
          source: center.id,
          target: team.id,
          kind: "racedFor",
          label: `${agg.races} races`,
          weight: agg.races,
          detail: `${center.label} drove for ${team.label} (${formatYearSpan(agg.first, agg.last)}): ${agg.races} races, ${agg.wins} wins, ${agg.points} points`,
        });
      }

      const mates = teammatesOf(data.index, rawId).slice(0, 12);
      for (const mate of mates) {
        const mNode = addDriverNode(nodesMap, data, mate.id);
        if (!mNode) continue;
        const links = linksBetween(data.index, rawId, mate.id);
        const primaryLink = links[0];
        const teamName = primaryLink ? data.constructors.get(primaryLink.constructorId)?.name ?? `#${primaryLink.constructorId}` : mate.constructors[0] ?? "";
        edges.push({
          id: `ego-tm:${center.id}-${mNode.id}`,
          source: center.id,
          target: mNode.id,
          kind: "teammate",
          label: `${mate.sharedRaces} shared`,
          weight: mate.sharedRaces,
          detail: primaryLink
            ? formatTeammateDetail(center.label, primaryLink, teamName)
            : `${center.label} and ${mNode.label} shared ${mate.sharedRaces} races (${formatYearSpan(mate.firstYear, mate.lastYear)})`,
        });
      }

      const podiumByCircuit = new Map<number, { podiums: number; wins: number; first: number; last: number }>();
      for (const [circId, , driverId, podiums, wins, first, last] of data.graphFile.podiums) {
        if (driverId !== rawId) continue;
        const cur = podiumByCircuit.get(circId);
        if (!cur) podiumByCircuit.set(circId, { podiums, wins, first, last });
        else {
          cur.podiums += podiums;
          cur.wins += wins;
          cur.first = Math.min(cur.first, first);
          cur.last = Math.max(cur.last, last);
        }
      }
      const topCircuits = [...podiumByCircuit.entries()].sort((a, b) => b[1].podiums - a[1].podiums || b[1].wins - a[1].wins).slice(0, 8);
      for (const [circId, agg] of topCircuits) {
        const cNode = addCircuitNode(nodesMap, data, circId);
        if (!cNode) continue;
        edges.push({
          id: `ego-pod:${center.id}->${cNode.id}`,
          source: center.id,
          target: cNode.id,
          kind: "podiumAt",
          label: `${agg.podiums} podiums`,
          weight: agg.podiums,
          detail: `${center.label} scored ${agg.podiums} ${agg.podiums === 1 ? "podium" : "podiums"} (${agg.wins} ${agg.wins === 1 ? "win" : "wins"}) at ${cNode.label} (${formatYearSpan(agg.first, agg.last)})`,
        });
      }
    }
  } else if (kind === "Constructor") {
    const center = addConstructorNode(nodesMap, data, rawId, { fixedPos: { x: 0, y: 0 }, sizeValue: 1 });
    if (center) {
      const byDriver = new Map<number, { races: number; wins: number; points: number; first: number; last: number }>();
      for (const [driverId, cid, year, races, , wins, points] of data.graphFile.stints) {
        if (cid !== rawId) continue;
        const cur = byDriver.get(driverId);
        if (!cur) byDriver.set(driverId, { races, wins, points, first: year, last: year });
        else {
          cur.races += races;
          cur.wins += wins;
          cur.points += points;
          cur.first = Math.min(cur.first, year);
          cur.last = Math.max(cur.last, year);
        }
      }
      const topDrivers = [...byDriver.entries()].sort((a, b) => b[1].races - a[1].races || b[1].wins - a[1].wins).slice(0, 18);
      for (const [driverId, agg] of topDrivers) {
        const dNode = addDriverNode(nodesMap, data, driverId);
        if (!dNode) continue;
        edges.push({
          id: `ego-rf:${dNode.id}->${center.id}`,
          source: dNode.id,
          target: center.id,
          kind: "racedFor",
          label: `${agg.races} races`,
          weight: agg.races,
          detail: `${dNode.label} drove ${agg.races} races for ${center.label} (${formatYearSpan(agg.first, agg.last)}), ${agg.wins} wins`,
        });
      }
    }
  } else {
    const center = addCircuitNode(nodesMap, data, rawId, { fixedPos: { x: 0, y: 0 }, sizeValue: 1 });
    if (center) {
      const rows = circuitPodiums(data, rawId).slice(0, 18);
      for (const row of rows) {
        const dNode = addDriverNode(nodesMap, data, row.driverId);
        if (!dNode) continue;
        edges.push({
          id: `ego-pod:${dNode.id}->${center.id}:${row.constructorId}`,
          source: dNode.id,
          target: center.id,
          kind: "podiumAt",
          label: `${row.podiums} podiums`,
          weight: row.podiums,
          detail: `${dNode.label} scored ${row.podiums} ${row.podiums === 1 ? "podium" : "podiums"} (${row.wins} ${row.wins === 1 ? "win" : "wins"}) with ${row.constructorName} at ${center.label} (${formatYearSpan(row.firstYear, row.lastYear)})`,
        });
      }
    }
  }

  const nodes = [...nodesMap.values()];
  finalizeDegrees(nodes, edges);
  const centerLabel = nodesMap.get(centerId)?.label ?? centerId;
  return {
    id: `ego-${centerId}`,
    title: `${centerLabel}: 1-hop neighborhood`,
    subtitle: `${nodes.length - 1} directly connected entities in the 1950 to 2024 export.`,
    nodes,
    edges,
    emphasis: { ids: [centerId], style: "path" },
    annotations: [],
    spotlightTitle: "Directly connected",
    spotlightItems: nodes
      .filter((n) => n.id !== centerId)
      .slice(0, 8)
      .map((n) => ({ id: n.id, label: n.label, note: n.kind })),
  };
}

export function filterScene(
  scene: Scene,
  enabledKinds: Record<EntityKind, boolean>,
  enabledEdges: Record<EdgeKind, boolean>,
): Scene {
  const nodes = scene.nodes.filter((n) => enabledKinds[n.kind]);
  const keepIds = new Set(nodes.map((n) => n.id));
  const edges = scene.edges.filter((e) => enabledEdges[e.kind] && keepIds.has(e.source) && keepIds.has(e.target));
  return { ...scene, nodes, edges };
}
