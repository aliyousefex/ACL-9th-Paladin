import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { after, test } from "node:test";
import { indexGraph, type GraphFile } from "../src/lib/graph.ts";
import type { Milestone2File } from "../src/lib/knowledgeGraph.ts";
import {
  GRAPH_PRESETS,
  buildEgoSubgraph,
  buildPresetSubgraph,
  filterSubgraph,
  searchEntities,
} from "../src/features/ms2/ms2Graph.ts";
import { closeServer, loadModule, render } from "./helpers/ssr.ts";

after(closeServer);

const graphFile: GraphFile = JSON.parse(readFileSync(new URL("../public/data/graph/graph.json", import.meta.url), "utf8"));
const ms2File: Milestone2File = JSON.parse(readFileSync(new URL("../public/data/graph/milestone2.json", import.meta.url), "utf8"));
const graphIndex = indexGraph(graphFile);

test("ms2: milestone2.json matches verified Neo4j counts and five queries", () => {
  assert.equal(ms2File.counts.nodes, 51_113);
  assert.equal(ms2File.counts.relationships, 163_510);
  assert.equal(ms2File.schema.length, 9);
  assert.equal(ms2File.relationships.length, 11);
  assert.equal(ms2File.questions.length, 5);
});

test("ms2: all five curated graph presets build valid finite force layouts from real data", () => {
  for (const preset of GRAPH_PRESETS) {
    const sg = buildPresetSubgraph(graphIndex, ms2File, preset.id);
    assert.ok(sg.nodes.length >= 10, `${preset.id} has nodes (${sg.nodes.length})`);
    assert.ok(sg.edges.length >= 10, `${preset.id} has edges (${sg.edges.length})`);
    for (const n of sg.nodes) {
      assert.ok(Number.isFinite(n.x) && Number.isFinite(n.y), `${preset.id} node ${n.id} has finite coords`);
    }
    for (const e of sg.edges) {
      assert.ok(sg.nodeMap.has(e.source) && sg.nodeMap.has(e.target), `${preset.id} edge ${e.id} endpoints exist`);
    }
  }

  const s21 = buildPresetSubgraph(graphIndex, ms2File, "season2021");
  assert.ok(s21.nodes.some((n) => n.label === "Max Verstappen"));
  assert.ok(s21.nodes.some((n) => n.label === "Lewis Hamilton"));

  const hb = buildPresetSubgraph(graphIndex, ms2File, "hamBot");
  assert.ok(hb.nodes.some((n) => n.id === "Driver:1"));
  assert.ok(hb.nodes.some((n) => n.id === "Driver:822"));
  assert.ok(hb.nodes.some((n) => n.id === "Constructor:131"));

  const mon = buildPresetSubgraph(graphIndex, ms2File, "monaco");
  assert.ok(mon.nodes.some((n) => n.id === "Circuit:6"));
  assert.ok(mon.nodes.some((n) => n.label === "Ayrton Senna"));
});

test("ms2: searchEntities finds drivers, constructors, and circuits across all 1,149 entities", () => {
  const senna = searchEntities(graphIndex, "Senna");
  assert.ok(senna.some((h) => h.kind === "Driver" && h.label === "Ayrton Senna"));

  const merc = searchEntities(graphIndex, "Mercedes");
  assert.ok(merc.some((h) => h.kind === "Constructor" && h.label === "Mercedes"));

  const monaco = searchEntities(graphIndex, "Monaco");
  assert.ok(monaco.some((h) => h.kind === "Circuit" && h.label.includes("Monaco")));

  assert.deepEqual(searchEntities(graphIndex, "   "), []);
});

test("ms2: buildEgoSubgraph builds 1-hop neighborhoods for Driver, Constructor, and Circuit", () => {
  const driverEgo = buildEgoSubgraph(graphIndex, "Driver", 1);
  assert.ok(driverEgo.nodeMap.has("Driver:1"));
  assert.ok(driverEgo.edges.some((e) => e.kind === "RACED_FOR"));
  assert.ok(driverEgo.edges.some((e) => e.kind === "TEAMMATE"));
  assert.ok(driverEgo.edges.some((e) => e.kind === "PODIUM_AT"));

  const teamEgo = buildEgoSubgraph(graphIndex, "Constructor", 131);
  assert.ok(teamEgo.nodeMap.has("Constructor:131"));
  assert.ok(teamEgo.nodes.filter((n) => n.kind === "Driver").length >= 5);

  const circuitEgo = buildEgoSubgraph(graphIndex, "Circuit", 6);
  assert.ok(circuitEgo.nodeMap.has("Circuit:6"));
  assert.ok(circuitEgo.edges.some((e) => e.kind === "PODIUM_AT"));
});

test("ms2: filterSubgraph hides disabled entity kinds and drops dangling edges", () => {
  const hb = buildPresetSubgraph(graphIndex, ms2File, "hamBot");
  const noCircuits = filterSubgraph(
    hb,
    { Driver: true, Constructor: true, Circuit: false },
    { RACED_FOR: true, TEAMMATE: true, PODIUM_AT: true },
  );
  assert.equal(noCircuits.nodes.filter((n) => n.kind === "Circuit").length, 0);
  const keptIds = new Set(noCircuits.nodes.map((n) => n.id));
  for (const e of noCircuits.edges) {
    assert.ok(keptIds.has(e.source) && keptIds.has(e.target));
  }

  const noTeammates = filterSubgraph(
    hb,
    { Driver: true, Constructor: true, Circuit: true },
    { RACED_FOR: true, TEAMMATE: false, PODIUM_AT: true },
  );
  assert.equal(noTeammates.edges.filter((e) => e.kind === "TEAMMATE").length, 0);
});

test("ms2: direct /ms2 pathname and #/ms2 hash both resolve cleanly, and vercel.json rewrites /ms2", async () => {
  const { resolveRoute } = await loadModule<{ resolveRoute: (h: string, p: string, s?: string) => { path: string[]; query: URLSearchParams } }>("/src/lib/router.ts");
  assert.deepEqual(resolveRoute("", "/ms2").path, ["ms2"]);
  assert.deepEqual(resolveRoute("#/ms2", "/").path, ["ms2"]);
  assert.deepEqual(resolveRoute("#/model", "/ms2").path, ["model"]);
  assert.deepEqual(resolveRoute("", "/").path, []);
  assert.equal(resolveRoute("", "/ms2", "?q=4").query.get("q"), "4");

  const vercel = JSON.parse(readFileSync(new URL("../../vercel.json", import.meta.url), "utf8"));
  assert.ok(
    Array.isArray(vercel.rewrites) &&
      vercel.rewrites.some((r: { source: string; destination: string }) => r.source === "/ms2" && r.destination === "/index.html"),
    "vercel.json includes /ms2 -> /index.html SPA rewrite",
  );
});

test("ms2: Shell marks Research as current on /ms2 and exposes Milestone 2 links", async () => {
  const { Shell } = await loadModule<{ Shell: never }>("/src/components/Shell.tsx");
  const html = render(Shell, { section: "ms2", children: "ms2-content" });
  assert.equal((html.match(/aria-current="page"/g) ?? []).length, 2);
  assert.match(html, /aria-current="page"[^>]*>(?:<[^>]+>)*Research/);
  assert.match(html, /href="#\/ms2"/);
});

test("ms2: zero em dashes in new Milestone 2 source modules", () => {
  for (const file of ["../src/features/ms2/ms2Graph.ts", "../src/features/ms2/Ms2GraphCanvas.tsx", "../src/features/ms2/Ms2Page.tsx"]) {
    const text = readFileSync(new URL(file, import.meta.url), "utf8");
    assert.ok(!text.includes("\u2014"), `${file} contains an em dash`);
  }
});
