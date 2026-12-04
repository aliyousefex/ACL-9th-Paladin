/**
 * Pure TypeScript data layer for the Milestone 2 (#/ms2) knowledge graph page.
 *
 * Wraps the static exports `milestone2.json` and `graph.json` and exposes typed,
 * deterministic selectors with zero React or DOM dependencies so every calculation
 * is directly unit-testable in Node.
 */
import {
  indexGraph,
  linksBetween,
  type DriverNode,
  type GraphFile,
  type GraphIndex,
  type Link,
} from "../../lib/graph.ts";
import type {
  ChangedRow,
  HeadToHeadRow,
  Milestone2File,
  MonacoRow,
  QuestionBlock,
  ReliabilityRow,
  SchemaNode,
  StandingRow,
  WorkedResultExample,
} from "../../lib/knowledgeGraph.ts";

export type EntityKind = "Driver" | "Constructor" | "Circuit";

export interface ConstructorEntity {
  id: number;
  name: string;
  nationality: string;
}

export interface CircuitEntity {
  id: number;
  name: string;
  country: string;
}

export interface SeasonStint {
  driverId: number;
  driverName: string;
  constructorId: number;
  constructorName: string;
  year: number;
  races: number;
  podiums: number;
  wins: number;
  points: number;
}

export interface ConstructorChange {
  driverId: number;
  driverName: string;
  fromYear: number;
  toYear: number;
  fromConstructorId: number;
  fromConstructor: string;
  toConstructorId: number;
  toConstructor: string;
}

export interface SeasonTeammatePair {
  driverA: number;
  driverAName: string;
  driverB: number;
  driverBName: string;
  constructorId: number;
  constructorName: string;
  sharedRaces: number;
  aAhead: number;
  bAhead: number;
  firstYear: number;
  lastYear: number;
}

export interface SharedTeamRecord {
  constructorId: number;
  constructorName: string;
  sharedRaces: number;
  aAhead: number;
  bAhead: number;
  firstYear: number;
  lastYear: number;
}

export interface CircuitPodiumRecord {
  circuitId: number;
  circuitName: string;
  constructorId: number;
  constructorName: string;
  driverId: number;
  driverName: string;
  podiums: number;
  wins: number;
  firstYear: number;
  lastYear: number;
}

export interface BuildCheckRow {
  id: "nodes" | "relationships" | "queries";
  label: string;
  built: number;
  expected: number;
  matches: boolean;
}

export interface EntitySearchHit {
  id: string;
  rawId: number;
  kind: EntityKind;
  label: string;
  meta: string;
}

export interface Ms2Data {
  ms2: Milestone2File;
  graphFile: GraphFile;
  index: GraphIndex;
  constructors: Map<number, ConstructorEntity>;
  circuits: Map<number, CircuitEntity>;
  driverByName: Map<string, DriverNode>;
  constructorByName: Map<string, ConstructorEntity>;
  stintsByYear: Map<number, SeasonStint[]>;
  seasons: number[];
}

export const BRIEF_EXPECTED = {
  nodes: 51_113,
  relationships: 163_510,
  queries: 5,
} as const;

export const entityNodeId = (kind: EntityKind, rawId: number): string => `${kind}:${rawId}`;

export function formatYearSpan(first: number, last: number): string {
  return first === last ? String(first) : `${first} to ${last}`;
}

export function createMs2Data(ms2: Milestone2File, graphFile: GraphFile): Ms2Data {
  const index = indexGraph(graphFile);

  const constructors = new Map<number, ConstructorEntity>();
  const constructorByName = new Map<string, ConstructorEntity>();
  for (const [id, name, nationality] of graphFile.constructors) {
    const entity: ConstructorEntity = { id, name, nationality };
    constructors.set(id, entity);
    constructorByName.set(name.toLowerCase(), entity);
  }

  const circuits = new Map<number, CircuitEntity>();
  for (const [id, name, country] of graphFile.circuits) {
    circuits.set(id, { id, name, country });
  }

  const driverByName = new Map<string, DriverNode>();
  for (const d of index.drivers.values()) {
    driverByName.set(d.name.toLowerCase(), d);
  }

  const stintsByYear = new Map<number, SeasonStint[]>();
  for (const [driverId, constructorId, year, races, podiums, wins, points] of graphFile.stints) {
    const driverName = index.drivers.get(driverId)?.name ?? `Driver #${driverId}`;
    const constructorName = constructors.get(constructorId)?.name ?? `Constructor #${constructorId}`;
    const stint: SeasonStint = {
      driverId,
      driverName,
      constructorId,
      constructorName,
      year,
      races,
      podiums,
      wins,
      points,
    };
    const list = stintsByYear.get(year);
    if (list) list.push(stint);
    else stintsByYear.set(year, [stint]);
  }

  for (const list of stintsByYear.values()) {
    list.sort((a, b) => b.points - a.points || b.races - a.races || a.driverId - b.driverId || a.constructorId - b.constructorId);
  }

  const seasons = [...stintsByYear.keys()].sort((a, b) => a - b);

  return {
    ms2,
    graphFile,
    index,
    constructors,
    circuits,
    driverByName,
    constructorByName,
    stintsByYear,
    seasons,
  };
}

export function buildCheck(data: Ms2Data): BuildCheckRow[] {
  const builtNodes = data.ms2.counts.nodes;
  const builtRels = data.ms2.counts.relationships;
  const matchedQueries = data.ms2.questions.filter((q) => q.rows.length > 0 && q.cypher.trim().length > 0).length;
  return [
    {
      id: "nodes",
      label: "Nodes built",
      built: builtNodes,
      expected: BRIEF_EXPECTED.nodes,
      matches: builtNodes === BRIEF_EXPECTED.nodes,
    },
    {
      id: "relationships",
      label: "Relationships built",
      built: builtRels,
      expected: BRIEF_EXPECTED.relationships,
      matches: builtRels === BRIEF_EXPECTED.relationships,
    },
    {
      id: "queries",
      label: "Queries matching reference",
      built: matchedQueries,
      expected: BRIEF_EXPECTED.queries,
      matches: matchedQueries === BRIEF_EXPECTED.queries,
    },
  ];
}

export function schemaCount(data: Ms2Data, label: string): number {
  return data.ms2.schema.find((s) => s.label === label)?.count ?? 0;
}

export function schemaNode(data: Ms2Data, label: string): SchemaNode | undefined {
  return data.ms2.schema.find((s) => s.label === label);
}

export function workedExample(data: Ms2Data): WorkedResultExample | null {
  return data.ms2.workedExample ?? null;
}

export function availableSeasons(data: Ms2Data): number[] {
  return data.seasons;
}

export function stintsForSeason(data: Ms2Data, year: number): SeasonStint[] {
  return data.stintsByYear.get(year) ?? [];
}

/**
 * Brief rule for a driver's primary constructor in a season:
 * the constructor with the most race entries; ties go to the lower constructorId.
 */
export function selectPrimaryConstructor(entries: readonly Pick<SeasonStint, "constructorId" | "races">[]): number | null {
  if (entries.length === 0) return null;
  let best = entries[0];
  for (let i = 1; i < entries.length; i++) {
    const cur = entries[i];
    if (cur.races > best.races || (cur.races === best.races && cur.constructorId < best.constructorId)) {
      best = cur;
    }
  }
  return best.constructorId;
}

export function primaryConstructorsForSeason(data: Ms2Data, year: number): Map<number, SeasonStint> {
  const byDriver = new Map<number, SeasonStint[]>();
  for (const s of stintsForSeason(data, year)) {
    const list = byDriver.get(s.driverId);
    if (list) list.push(s);
    else byDriver.set(s.driverId, [s]);
  }
  const primary = new Map<number, SeasonStint>();
  for (const [driverId, list] of byDriver) {
    const cid = selectPrimaryConstructor(list);
    const match = list.find((s) => s.constructorId === cid);
    if (match) primary.set(driverId, match);
  }
  return primary;
}

/**
 * Drivers who raced in both `fromYear` and `toYear` and had a different primary constructorId in `toYear`.
 * Sorted alphabetically by driver name to match Query 5.
 */
export function constructorChanges(data: Ms2Data, fromYear: number, toYear: number): ConstructorChange[] {
  const prev = primaryConstructorsForSeason(data, fromYear);
  const next = primaryConstructorsForSeason(data, toYear);
  const changes: ConstructorChange[] = [];
  for (const [driverId, toStint] of next) {
    const fromStint = prev.get(driverId);
    if (!fromStint) continue;
    if (fromStint.constructorId !== toStint.constructorId) {
      changes.push({
        driverId,
        driverName: toStint.driverName,
        fromYear,
        toYear,
        fromConstructorId: fromStint.constructorId,
        fromConstructor: fromStint.constructorName,
        toConstructorId: toStint.constructorId,
        toConstructor: toStint.constructorName,
      });
    }
  }
  return changes.sort((a, b) => a.driverName.localeCompare(b.driverName));
}

/** Pairs of drivers who raced for the same constructor during `year`. */
export function teammatePairs(data: Ms2Data, year: number): SeasonTeammatePair[] {
  const byTeam = new Map<number, Set<number>>();
  for (const s of stintsForSeason(data, year)) {
    const set = byTeam.get(s.constructorId);
    if (set) set.add(s.driverId);
    else byTeam.set(s.constructorId, new Set([s.driverId]));
  }

  const out: SeasonTeammatePair[] = [];
  for (const [driverA, driverB, constructorId, sharedRaces, aAhead, bAhead, firstYear, lastYear] of data.graphFile.teammates) {
    if (firstYear > year || lastYear < year) continue;
    const roster = byTeam.get(constructorId);
    if (!roster || !roster.has(driverA) || !roster.has(driverB)) continue;
    out.push({
      driverA,
      driverAName: data.index.drivers.get(driverA)?.name ?? `Driver #${driverA}`,
      driverB,
      driverBName: data.index.drivers.get(driverB)?.name ?? `Driver #${driverB}`,
      constructorId,
      constructorName: data.constructors.get(constructorId)?.name ?? `Constructor #${constructorId}`,
      sharedRaces,
      aAhead,
      bAhead,
      firstYear,
      lastYear,
    });
  }
  return out.sort((a, b) => b.sharedRaces - a.sharedRaces || a.driverA - b.driverA || a.driverB - b.driverB);
}

/** Career shared races between two specific drivers, oriented from `driverIdA` to `driverIdB`. */
export function sharedRaces(data: Ms2Data, driverIdA: number, driverIdB: number): SharedTeamRecord[] {
  return linksBetween(data.index, driverIdA, driverIdB).map((link) => ({
    constructorId: link.constructorId,
    constructorName: data.constructors.get(link.constructorId)?.name ?? `Constructor #${link.constructorId}`,
    sharedRaces: link.sharedRaces,
    aAhead: link.fromAhead,
    bAhead: link.toAhead,
    firstYear: link.firstYear,
    lastYear: link.lastYear,
  }));
}

export function circuitPodiums(data: Ms2Data, circuitId: number): CircuitPodiumRecord[] {
  const circuitName = data.circuits.get(circuitId)?.name ?? `Circuit #${circuitId}`;
  return (data.index.podiumsByCircuit.get(circuitId) ?? [])
    .map(([, constructorId, driverId, podiums, wins, firstYear, lastYear]) => ({
      circuitId,
      circuitName,
      constructorId,
      constructorName: data.constructors.get(constructorId)?.name ?? `Constructor #${constructorId}`,
      driverId,
      driverName: data.index.drivers.get(driverId)?.name ?? `Driver #${driverId}`,
      podiums,
      wins,
      firstYear,
      lastYear,
    }))
    .sort((a, b) => b.podiums - a.podiums || b.wins - a.wins || a.driverName.localeCompare(b.driverName));
}

export function questionBlock(data: Ms2Data, num: 1 | 2 | 3 | 4 | 5): QuestionBlock {
  const q = data.ms2.questions.find((item) => item.number === num);
  if (!q) throw new Error(`Missing Milestone 2 question ${num}`);
  return q;
}

export function q1Standings(data: Ms2Data): StandingRow[] {
  return questionBlock(data, 1).rows as unknown as StandingRow[];
}

export function q2Reliability(data: Ms2Data): ReliabilityRow[] {
  return questionBlock(data, 2).rows as unknown as ReliabilityRow[];
}

export function q3HeadToHead(data: Ms2Data): HeadToHeadRow[] {
  return questionBlock(data, 3).rows as unknown as HeadToHeadRow[];
}

export function q4Monaco(data: Ms2Data): MonacoRow[] {
  return questionBlock(data, 4).rows as unknown as MonacoRow[];
}

export function q5Changes(data: Ms2Data): { summary: ChangedRow; moves: { driver: string; from: string; to: string }[] } {
  const q = questionBlock(data, 5);
  return {
    summary: q.rows[0] as unknown as ChangedRow,
    moves: q.moves ?? [],
  };
}

export function findDriverByName(data: Ms2Data, fullName: string): DriverNode | undefined {
  return data.driverByName.get(fullName.toLowerCase());
}

export function findConstructorByName(data: Ms2Data, name: string): ConstructorEntity | undefined {
  return data.constructorByName.get(name.toLowerCase());
}

/** Explain a teammate link explicitly in words (fixes G10: never show bare "36 to 53"). */
export function formatTeammateDetail(fromName: string, link: Link, constructorName: string): string {
  const span = formatYearSpan(link.firstYear, link.lastYear);
  const raceWord = link.sharedRaces === 1 ? "shared race" : "shared races";
  return `${fromName} finished ahead ${link.fromAhead} times, behind ${link.toAhead} times at ${constructorName} (${link.sharedRaces} ${raceWord}, ${span})`;
}

/** Search across all 861 drivers, 212 constructors, and 77 circuits in the export. */
export function searchMs2Entities(data: Ms2Data, query: string, limit = 12): EntitySearchHit[] {
  const q = query.trim().toLowerCase();
  if (!q) return [];
  const scored: { hit: EntitySearchHit; score: number }[] = [];

  for (const d of data.index.drivers.values()) {
    const name = d.name.toLowerCase();
    const code = d.code.toLowerCase();
    const nat = d.nationality.toLowerCase();
    if (name.includes(q) || code === q || nat.includes(q)) {
      const starts = name.startsWith(q) || code === q ? 100 : 40;
      scored.push({
        hit: {
          id: entityNodeId("Driver", d.id),
          rawId: d.id,
          kind: "Driver",
          label: d.name,
          meta: `${d.nationality}, ${formatYearSpan(d.firstYear, d.lastYear)} (${d.wins} wins)`,
        },
        score: starts + Math.min(50, d.wins * 1.5 + d.starts * 0.1),
      });
    }
  }

  for (const c of data.constructors.values()) {
    const lower = c.name.toLowerCase();
    if (lower.includes(q) || c.nationality.toLowerCase().includes(q)) {
      scored.push({
        hit: {
          id: entityNodeId("Constructor", c.id),
          rawId: c.id,
          kind: "Constructor",
          label: c.name,
          meta: `Constructor, ${c.nationality}`,
        },
        score: lower.startsWith(q) ? 115 : 55,
      });
    }
  }

  for (const circ of data.circuits.values()) {
    const lower = circ.name.toLowerCase();
    if (lower.includes(q) || circ.country.toLowerCase().includes(q)) {
      scored.push({
        hit: {
          id: entityNodeId("Circuit", circ.id),
          rawId: circ.id,
          kind: "Circuit",
          label: circ.name,
          meta: `Circuit, ${circ.country}`,
        },
        score: lower.startsWith(q) ? 110 : 50,
      });
    }
  }

  scored.sort((a, b) => b.score - a.score || a.hit.label.localeCompare(b.hit.label));
  return scored.slice(0, limit).map((s) => s.hit);
}
