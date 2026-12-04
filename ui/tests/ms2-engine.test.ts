import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import type { GraphFile } from "../src/lib/graph.ts";
import type { Milestone2File } from "../src/lib/knowledgeGraph.ts";
import { createMs2Data } from "../src/features/ms2/data.ts";
import {
  boxesOverlap,
  findNearestInDirection,
  fitLayoutToBox,
  layoutScene,
  placeLabels,
} from "../src/features/ms2/engine.ts";
import { buildEgoScene, buildQueryScene, buildSeasonScene } from "../src/features/ms2/scenes.ts";

const graphFile = JSON.parse(readFileSync(new URL("../public/data/graph/graph.json", import.meta.url), "utf8")) as GraphFile;
const ms2File = JSON.parse(readFileSync(new URL("../public/data/graph/milestone2.json", import.meta.url), "utf8")) as Milestone2File;
const data = createMs2Data(ms2File, graphFile);

test("geometry: 2020 to 2021 scene has zero label overlaps and every node inside viewport at 846 px and 1440 px", () => {
  const scene = buildSeasonScene(data, 2021, 2020);
  const laid = layoutScene(scene);

  // Deterministic across repeated runs
  const laidAgain = layoutScene(scene);
  assert.deepEqual(
    laid.map((n) => [n.id, n.x, n.y]),
    laidAgain.map((n) => [n.id, n.x, n.y]),
    "layout is deterministic",
  );

  // G4: All 6 changers have BOTH their 2020 changedFrom edge and 2021 racedFor edge
  const changedDrivers = scene.nodes.filter((n) => n.changed);
  assert.equal(changedDrivers.length, 6, "six 2020 to 2021 constructor changers");
  for (const d of changedDrivers) {
    assert.ok(scene.edges.some((e) => e.source === d.id && e.kind === "changedFrom"), `${d.label} has changedFrom edge`);
    assert.ok(scene.edges.some((e) => e.source === d.id && e.kind === "racedFor"), `${d.label} has racedFor edge`);
  }
  // Carlos Sainz has both McLaren (2020) and Ferrari (2021) in the scene
  assert.ok(scene.edges.some((e) => e.source === "Driver:832" && e.target === "Constructor:1" && e.kind === "changedFrom"));
  assert.ok(scene.edges.some((e) => e.source === "Driver:832" && e.target === "Constructor:6" && e.kind === "racedFor"));

  // Verify at both 846 px and 1440 px widths (usable canvas sizes)
  for (const [w, h] of [
    [800, 500], // canvas inside 846 px viewport
    [846, 520],
    [920, 560], // canvas inside 1440 px viewport
    [1440, 640],
  ]) {
    const view = fitLayoutToBox(laid, w, h, { top: 44, right: 20, bottom: 26, left: 20 });
    for (const n of laid) {
      const sx = n.x * view.scale + view.tx;
      const sy = n.y * view.scale + view.ty;
      assert.ok(sx >= 0 && sx <= w, `${n.id} sx=${sx.toFixed(1)} inside [0, ${w}]`);
      assert.ok(sy >= 0 && sy <= h, `${n.id} sy=${sy.toFixed(1)} inside [0, ${h}]`);
      assert.ok(n.r * 2 * view.scale >= 9, `${n.id} diameter=${(n.r * 2 * view.scale).toFixed(1)} >= 9 px`);
    }

    const labels = placeLabels(laid, view, w, h, null, null);
    assert.ok(labels.length >= 14, `at ${w}x${h} placed ${labels.length} legible labels`);

    // Assert zero pairwise overlap between placed labels
    for (let i = 0; i < labels.length; i++) {
      for (let j = i + 1; j < labels.length; j++) {
        assert.equal(
          boxesOverlap(labels[i].box, labels[j].box, 0),
          false,
          `labels "${labels[i].text}" and "${labels[j].text}" do not overlap at ${w}x${h}`,
        );
      }
    }
  }
});

test("scenes: all five query scenes and ego focus build finite layouts with keyboard navigation", () => {
  for (const qNum of [1, 2, 3, 4, 5] as const) {
    const sc = buildQueryScene(data, qNum);
    const laid = layoutScene(sc);
    assert.ok(laid.length >= 3, `Q${qNum} has nodes`);
    const view = fitLayoutToBox(laid, 720, 480);
    for (const n of laid) {
      assert.ok(Number.isFinite(n.x) && Number.isFinite(n.y));
      const sx = n.x * view.scale + view.tx;
      const sy = n.y * view.scale + view.ty;
      assert.ok(sx >= 0 && sx <= 720 && sy >= 0 && sy <= 480, `Q${qNum} ${n.id} inside viewport`);
    }
    const labels = placeLabels(laid, view, 720, 480, null, null);
    for (let i = 0; i < labels.length; i++) {
      for (let j = i + 1; j < labels.length; j++) {
        assert.equal(boxesOverlap(labels[i].box, labels[j].box, 0), false, `Q${qNum} zero label overlaps`);
      }
    }
  }

  // Q3 is the exact 3-node path Hamilton -- Mercedes -- Bottas
  const q3 = buildQueryScene(data, 3);
  assert.equal(q3.nodes.length, 3);
  assert.ok(q3.edges.some((e) => e.kind === "path" && e.label.includes("75")));

  // Keyboard spatial navigation moves cleanly along Q3 horizontal path
  const q3Laid = layoutScene(q3);
  const q3View = fitLayoutToBox(q3Laid, 720, 480);
  const nextRight = findNearestInDirection(q3Laid, "Driver:1", "right", q3View);
  assert.equal(nextRight, "Constructor:131");
  const nextRightAgain = findNearestInDirection(q3Laid, "Constructor:131", "right", q3View);
  assert.equal(nextRightAgain, "Driver:822");

  // Ego scene for Carlos Sainz explains teammate head-to-head in plain words (G10)
  const sainzEgo = buildEgoScene(data, "Driver", 832);
  const lecEdge = sainzEgo.edges.find((e) => e.kind === "teammate" && (e.source === "Driver:844" || e.target === "Driver:844"));
  assert.ok(lecEdge, "Sainz ego includes Leclerc teammate edge");
  assert.match(lecEdge!.detail, /finished ahead \d+ times, behind \d+ times/);
});
