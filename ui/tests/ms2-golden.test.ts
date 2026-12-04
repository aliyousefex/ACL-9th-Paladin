import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import type { GraphFile } from "../src/lib/graph.ts";
import { share, type Milestone2File } from "../src/lib/knowledgeGraph.ts";
import {
  availableSeasons,
  buildCheck,
  circuitPodiums,
  constructorChanges,
  createMs2Data,
  findConstructorByName,
  findDriverByName,
  formatTeammateDetail,
  primaryConstructorsForSeason,
  q1Standings,
  q2Reliability,
  q3HeadToHead,
  q4Monaco,
  q5Changes,
  questionBlock,
  schemaCount,
  searchMs2Entities,
  selectPrimaryConstructor,
  sharedRaces,
  stintsForSeason,
  teammatePairs,
  workedExample,
} from "../src/features/ms2/data.ts";

const graphFile = JSON.parse(readFileSync(new URL("../public/data/graph/graph.json", import.meta.url), "utf8")) as GraphFile;
const ms2File = JSON.parse(readFileSync(new URL("../public/data/graph/milestone2.json", import.meta.url), "utf8")) as Milestone2File;
const data = createMs2Data(ms2File, graphFile);

test("golden counts: schema totals, individual labels, and A1 constructor alignment (212)", () => {
  assert.equal(ms2File.counts.nodes, 51_113);
  assert.equal(ms2File.counts.relationships, 163_510);

  const expectedLabels: [string, number][] = [
    ["Driver", 861],
    ["Constructor", 212],
    ["Circuit", 77],
    ["Season", 75],
    ["Status", 139],
    ["Race", 1_125],
    ["Result", 26_759],
    ["Qualifying", 10_494],
    ["PitStop", 11_371],
  ];
  for (const [label, count] of expectedLabels) {
    assert.equal(schemaCount(data, label), count, `${label} count`);
  }

  // A1: graph.json exports all 212 constructors matching constructors.csv and Neo4j (including Eagle, id 88)
  assert.equal(graphFile.constructors.length, 212);
  assert.equal(data.constructors.size, 212);
  assert.equal(data.constructors.get(88)?.name, "Eagle");
  assert.equal(graphFile.drivers.length, 861);
  assert.equal(graphFile.circuits.length, 77);

  const check = buildCheck(data);
  assert.equal(check.length, 3);
  assert.ok(check.every((row) => row.matches), "all three build checks match brief expectations");
});

test("golden Q1: all 21 rows of 2021 Grand Prix standings match brief output", () => {
  const rows = q1Standings(data);
  const expected: [string, number, number][] = [
    ["Max Verstappen", 388.5, 10],
    ["Lewis Hamilton", 385.5, 8],
    ["Valtteri Bottas", 219, 1],
    ["Sergio P\u00e9rez", 190, 1],
    ["Carlos Sainz", 163.5, 0],
    ["Lando Norris", 160, 0],
    ["Charles Leclerc", 159, 0],
    ["Daniel Ricciardo", 114, 1],
    ["Pierre Gasly", 110, 0],
    ["Fernando Alonso", 81, 0],
    ["Esteban Ocon", 74, 1],
    ["Sebastian Vettel", 43, 0],
    ["Lance Stroll", 34, 0],
    ["Yuki Tsunoda", 32, 0],
    ["George Russell", 16, 0],
    ["Kimi R\u00e4ikk\u00f6nen", 10, 0],
    ["Nicholas Latifi", 7, 0],
    ["Antonio Giovinazzi", 3, 0],
    ["Mick Schumacher", 0, 0],
    ["Nikita Mazepin", 0, 0],
    ["Robert Kubica", 0, 0],
  ];
  assert.equal(rows.length, expected.length);
  expected.forEach(([driver, points, wins], i) => {
    assert.deepEqual(rows[i], { Driver: driver, Points: points, Wins: wins }, `Q1 row ${i + 1}`);
  });
});

test("golden Q2: all 11 constructors (2014 to 2021) sorted by reliability and A3 heading matches ratio semantics", () => {
  const q2 = questionBlock(data, 2);
  assert.match(q2.title, /classified/i, "A3: Q2 heading reflects classification reliability");
  const rows = q2Reliability(data);
  const expected: [string, number, number, string][] = [
    ["Mercedes", 320, 298, "0.931"],
    ["Alfa Romeo", 120, 109, "0.908"],
    ["Ferrari", 320, 277, "0.866"],
    ["Force India", 200, 169, "0.845"],
    ["Williams", 320, 266, "0.831"],
    ["Red Bull", 320, 263, "0.822"],
    ["McLaren", 320, 248, "0.775"],
    ["Haas F1 Team", 244, 188, "0.770"],
    ["Renault", 200, 151, "0.755"],
    ["Sauber", 200, 149, "0.745"],
    ["Toro Rosso", 242, 180, "0.744"],
  ];
  assert.equal(rows.length, expected.length);
  expected.forEach(([constructor, entries, classified, rel], i) => {
    assert.equal(rows[i].Constructor, constructor);
    assert.equal(rows[i].Entries, entries);
    assert.equal(rows[i].Classified, classified);
    assert.equal(share(rows[i].Reliability), rel);
  });
});

test("golden Q3: Hamilton vs Bottas Mercedes head-to-head equals 100 shared races (75 to 25)", () => {
  const rows = q3HeadToHead(data);
  assert.deepEqual(rows, [{ Constructor: "Mercedes", Shared_Races: 100, Hamilton_Ahead: 75, Bottas_Ahead: 25 }]);
  const links = sharedRaces(data, 1, 822);
  assert.equal(links.length, 1);
  assert.equal(links[0].constructorName, "Mercedes");
  assert.equal(links[0].sharedRaces, 100);
  assert.equal(links[0].aAhead, 75);
  assert.equal(links[0].bAhead, 25);
});

test("golden Q4: Monaco pre-2020 has 106 rows and exact top four averages", () => {
  const rows = q4Monaco(data);
  assert.equal(rows.length, 106);
  const top4: [string, number, string, number][] = [
    ["Ayrton Senna", 10, "3.80", 6],
    ["Lewis Hamilton", 13, "4.00", 3],
    ["Phil Hill", 5, "4.20", 0],
    ["Jody Scheckter", 7, "4.29", 2],
  ];
  top4.forEach(([driver, starts, avg, wins], i) => {
    assert.equal(rows[i].Driver, driver);
    assert.equal(rows[i].Starts, starts);
    assert.equal(rows[i].Avg_Finish.toFixed(2), avg);
    assert.equal(rows[i].Wins, wins);
  });
});

test("golden Q5: six drivers changed primary constructor between 2020 and 2021", () => {
  const { summary, moves } = q5Changes(data);
  assert.equal(summary.Drivers_Changed, 6);
  const expectedMoves = [
    { driver: "Carlos Sainz", from: "McLaren", to: "Ferrari" },
    { driver: "Daniel Ricciardo", from: "Renault", to: "McLaren" },
    { driver: "Esteban Ocon", from: "Renault", to: "Alpine F1 Team" },
    { driver: "Lance Stroll", from: "Racing Point", to: "Aston Martin" },
    { driver: "Sebastian Vettel", from: "Ferrari", to: "Aston Martin" },
    { driver: "Sergio P\u00e9rez", from: "Racing Point", to: "Red Bull" },
  ];
  assert.deepEqual(summary.Drivers, expectedMoves.map((m) => m.driver));
  assert.deepEqual(moves, expectedMoves);

  // Selector constructorChanges(2020, 2021) reproduces Q5 directly from graph.json stints
  const derived = constructorChanges(data, 2020, 2021);
  assert.deepEqual(
    derived.map((c) => ({ driver: c.driverName, from: c.fromConstructor, to: c.toConstructor })),
    expectedMoves,
  );
});

test("data selectors: primary constructor tie-break, seasons, teammates, circuit podiums, search, and worked example", () => {
  // Primary constructor tie-break rule: most races wins; ties go to lower constructorId
  assert.equal(
    selectPrimaryConstructor([
      { constructorId: 10, races: 8 },
      { constructorId: 3, races: 8 },
      { constructorId: 1, races: 5 },
    ]),
    3,
  );
  assert.equal(
    selectPrimaryConstructor([
      { constructorId: 1, races: 4 },
      { constructorId: 9, races: 12 },
    ]),
    9,
  );
  assert.equal(selectPrimaryConstructor([]), null);

  const seasons = availableSeasons(data);
  assert.equal(seasons[0], 1950);
  assert.equal(seasons[seasons.length - 1], 2024);

  const stints2021 = stintsForSeason(data, 2021);
  assert.equal(stints2021.length, 21);
  const prim2021 = primaryConstructorsForSeason(data, 2021);
  assert.equal(prim2021.get(832)?.constructorName, "Ferrari");

  const mates2021 = teammatePairs(data, 2021);
  assert.ok(mates2021.some((p) => p.driverA === 832 && p.driverB === 844 && p.constructorName === "Ferrari"));

  const monacoPodiums = circuitPodiums(data, 6);
  assert.ok(monacoPodiums.length > 50);
  const sennaMonacoWins = monacoPodiums.filter((p) => p.driverName === "Ayrton Senna").reduce((sum, p) => sum + p.wins, 0);
  assert.equal(sennaMonacoWins, 6, "Senna won Monaco 6 times across Lotus (1) and McLaren (5)");

  assert.equal(findDriverByName(data, "Carlos Sainz")?.id, 832);
  assert.equal(findConstructorByName(data, "Eagle")?.id, 88);

  const eagleHits = searchMs2Entities(data, "Eagle");
  assert.ok(eagleHits.some((h) => h.kind === "Constructor" && h.rawId === 88));

  // G10 explicit teammate link wording
  const detail = formatTeammateDetail(
    "Carlos Sainz",
    { from: 832, to: 844, constructorId: 6, sharedRaces: 89, fromAhead: 36, toAhead: 53, firstYear: 2021, lastYear: 2024 },
    "Ferrari",
  );
  assert.equal(detail, "Carlos Sainz finished ahead 36 times, behind 53 times at Ferrari (89 shared races, 2021 to 2024)");

  // Worked example in milestone2.json
  const ex = workedExample(data);
  assert.ok(ex !== null);
  assert.equal(ex.result.resultId, 25047);
  assert.equal(ex.driver.name, "Carlos Sainz");
  assert.equal(ex.constructor.name, "Ferrari");
  assert.equal(ex.race.name, "Monaco Grand Prix");
  assert.equal(ex.race.year, 2021);
  assert.equal(ex.status.status, "Finished");
});
