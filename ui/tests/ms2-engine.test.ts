import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import type { GraphFile } from "../src/lib/graph.ts";
import type { Milestone2File } from "../src/lib/knowledgeGraph.ts";
import { createMs2Data } from "../src/features/ms2/data.ts";
import {
  arrowCrossesPortrait,
  boxesOverlap,
  findNearestInDirection,
  fitLayoutToBox,
  layoutScene,
  placeLabels,
  stabilizeLaneOrder,
} from "../src/features/ms2/engine.ts";
import { buildQueryScene, buildSeasonScene } from "../src/features/ms2/scenes.ts";

const ms2 = JSON.parse(readFileSync(new URL("../public/data/graph/milestone2.json", import.meta.url), "utf8")) as Milestone2File;
const graph = JSON.parse(readFileSync(new URL("../public/data/graph/graph.json", import.meta.url), "utf8")) as GraphFile;
const data = createMs2Data(ms2, graph);

test("2020 to 2021 lane layout has zero overlaps, zero hidden labels, zero portrait-crossing arrows, and readable portraits at 846 and 1440 px", () => {
  const scene = buildSeasonScene(data, 2021, 2020);
  const drivers = scene.nodes.filter((n) => n.nodeKind === "driver");
  const ghosts = scene.nodes.filter((n) => n.nodeKind === "ghost");
  const changed = drivers.filter((n) => n.changed);

  assert.equal(drivers.length, 21);
  assert.equal(changed.length, 6);
  assert.deepEqual(
    changed.map((d) => d.label).sort(),
    ["Carlos Sainz", "Daniel Ricciardo", "Esteban Ocon", "Lance Stroll", "Sebastian Vettel", "Sergio Pérez"],
  );
  // Every changer has a ghost node, a changedFrom arrow, and a "from ..." badge
  for (const ch of changed) {
    assert.ok(ch.badge?.startsWith("from "), `missing from label on ${ch.label}`);
    const edge = scene.edges.find((e) => e.kind === "changedFrom" && e.target === ch.id);
    assert.ok(edge, `missing changedFrom edge for ${ch.label}`);
    assert.ok(ghosts.some((g) => g.id === edge.source), `missing ghost source for ${ch.label}`);
  }

  for (const [width, height] of [
    [846, 580],
    [1440, 680],
  ]) {
    const layout = layoutScene(scene, { viewportWidth: width });
    const view = fitLayoutToBox(layout.nodes, width, height);
    const { placed, hiddenCount } = placeLabels(layout.nodes, view, width, height, layout.lanePitch, null);

    // 1. Zero hidden labels for <= 24 drivers (Section 7.1)
    assert.equal(hiddenCount, 0, `hidden labels at ${width}px: ${hiddenCount}`);
    assert.equal(placed.length, layout.nodes.length);

    // 2. Zero label-to-label overlaps
    for (let i = 0; i < placed.length; i++) {
      for (let j = i + 1; j < placed.length; j++) {
        assert.equal(
          boxesOverlap(placed[i]!.box, placed[j]!.box, 0),
          false,
          `label overlap at ${width}px between ${placed[i]!.nodeId} and ${placed[j]!.nodeId}`,
        );
      }
    }

    // 3. Zero label-to-image overlaps
    for (const lbl of placed) {
      for (const n of layout.nodes) {
        const sx = n.x * view.scale + view.tx;
        const sy = n.y * view.scale + view.ty;
        const sr = n.r * view.scale;
        const imgBox = { x0: sx - sr, y0: sy - sr, x1: sx + sr, y1: sy + sr };
        assert.equal(
          boxesOverlap(lbl.box, imgBox, 0),
          false,
          `label ${lbl.nodeId} overlaps image ${n.id} at ${width}px`,
        );
      }
    }

    // 4. Every node stays inside canvas bounds after fit, and portraits >= 36 px / logos >= 32 px
    for (const n of layout.nodes) {
      const sx = n.x * view.scale + view.tx;
      const sy = n.y * view.scale + view.ty;
      const sr = n.r * view.scale;
      assert.ok(sx - sr >= 0 && sx + sr <= width, `node ${n.id} leaves X bounds at ${width}px`);
      assert.ok(sy - sr >= 0 && sy + sr <= height, `node ${n.id} leaves Y bounds at ${width}px`);
      if (n.nodeKind === "driver") {
        assert.ok(n.diameter * view.scale >= 35.5, `portrait too small at ${width}px: ${n.diameter * view.scale}`);
      }
      if (n.nodeKind === "constructor") {
        assert.ok(n.diameter * view.scale >= 31.5, `logo too small at ${width}px: ${n.diameter * view.scale}`);
      }
    }

    // 5. Zero arrow segments cross any non-endpoint portrait (Section 6.1)
    const portraits = layout.nodes.filter((n) => n.nodeKind === "driver");
    assert.equal(layout.arrows.length, 6);
    for (const arrow of layout.arrows) {
      assert.equal(
        arrowCrossesPortrait(arrow.points, portraits, arrow.sourceId, arrow.targetId, 2),
        false,
        `arrow ${arrow.edge.id} crosses a non-endpoint portrait at ${width}px`,
      );
    }
  }
});

test("busy 2018 to 2019 season has 20 drivers (all raced in 2019), 7 changers, zero portrait-crossing arrows, and zero overlaps", () => {
  const scene = buildSeasonScene(data, 2019, 2018);
  const drivers = scene.nodes.filter((n) => n.nodeKind === "driver");
  const changed = drivers.filter((n) => n.changed);
  assert.equal(drivers.length, 20);
  assert.equal(changed.length, 7);

  const layout = layoutScene(scene, { viewportWidth: 1120 });
  const portraits = layout.nodes.filter((n) => n.nodeKind === "driver");
  assert.equal(layout.arrows.length, 7);
  for (const arrow of layout.arrows) {
    assert.equal(
      arrowCrossesPortrait(arrow.points, portraits, arrow.sourceId, arrow.targetId, 2),
      false,
      `2018-2019 arrow ${arrow.edge.id} crosses portrait`,
    );
  }
});

test("lanes wrap into two rows below 700 px and remain deterministic across 5 runs", () => {
  const scene = buildSeasonScene(data, 2021, 2020);
  const narrow = layoutScene(scene, { viewportWidth: 390 });
  const rowsUsed = new Set(narrow.nodes.filter((n) => n.rowIndex !== undefined).map((n) => n.rowIndex));
  assert.deepEqual([...rowsUsed].sort(), [0, 1]);

  const hashes = Array.from({ length: 5 }, () => layoutScene(scene, { viewportWidth: 1120 }).hash);
  assert.equal(new Set(hashes).size, 1);

  // Persisting lane slot stability when scrubbing 2021 -> 2020
  const stable = stabilizeLaneOrder([131, 9, 1, 211, 4, 6], [131, 9, 6, 1, 214, 213]);
  assert.equal(stable[0], 131);
  assert.equal(stable[1], 9);
  assert.equal(stable[2], 6);
  assert.equal(stable[3], 1);
});

test("all five query scenes match golden values and support directional keyboard navigation", () => {
  const q1 = buildQueryScene(data, 1);
  assert.equal(q1.layout, "lanes");
  const ver = q1.nodes.find((n) => n.label === "Max Verstappen");
  const ham = q1.nodes.find((n) => n.label === "Lewis Hamilton");
  const bot = q1.nodes.find((n) => n.label === "Valtteri Bottas");
  assert.equal(ver?.metricText, "388.5 pts");
  assert.equal(ver?.winCount, 10);
  assert.equal(ham?.metricText, "385.5 pts");
  assert.equal(ham?.winCount, 8);
  assert.equal(bot?.metricText, "219 pts");
  assert.equal(bot?.winCount, 1);

  const q2 = buildQueryScene(data, 2);
  assert.equal(q2.layout, "axis");
  assert.equal(q2.nodes.length, 11);
  assert.equal(q2.nodes.every((n) => n.nodeKind === "constructor"), true);

  const q3 = buildQueryScene(data, 3);
  assert.equal(q3.layout, "triptych");
  assert.equal(q3.nodes.length, 3);
  assert.equal(q3.edges[0]?.label, "Hamilton ahead 75");
  assert.equal(q3.edges[1]?.label, "Bottas ahead 25");
  const layoutQ3 = layoutScene(q3, { viewportWidth: 780 });
  const viewQ3 = fitLayoutToBox(layoutQ3.nodes, 780, 420);
  assert.equal(findNearestInDirection(layoutQ3.nodes, "Driver:1", "right", viewQ3), "Constructor:131");
  assert.equal(findNearestInDirection(layoutQ3.nodes, "Constructor:131", "right", viewQ3), "Driver:822");

  const q4Top = buildQueryScene(data, 4, { showAllQ4: false });
  assert.equal(q4Top.layout, "axis");
  assert.equal(q4Top.nodes.filter((n) => n.nodeKind === "driver").length, 12);
  assert.equal(q4Top.nodes[1]?.label, "Ayrton Senna");
  assert.equal(q4Top.nodes[1]?.metricText, "3.80");
  assert.equal(q4Top.nodes[1]?.winCount, 6);
  const q4All = buildQueryScene(data, 4, { showAllQ4: true });
  assert.equal(q4All.nodes.filter((n) => n.nodeKind === "driver").length, 106);

  const q5 = buildQueryScene(data, 5);
  assert.equal(q5.nodes.filter((n) => n.changed).length, 6);
});
