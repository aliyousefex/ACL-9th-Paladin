import assert from "node:assert/strict";
import { test } from "node:test";
import {
  applyDeadzoneCurve,
  fpsCapIntervalMs,
  shortestAngleDelta,
  smoothDamp,
  smoothDampAngle,
  stepFixedAccumulator,
} from "../src/features/home/racing/timing.ts";
import {
  DEFAULT_RACING_PREFS,
  loadRacingPrefs,
  saveRacingPrefs,
  type RacingPrefs,
} from "../src/features/home/racing/circuitCatalog.ts";

test("critically damped spring approaches target monotonically with zero overshoot and framerate invariance", () => {
  const simulate = (hz: number) => {
    const dt = 1 / hz;
    let val = 0;
    let vel = 0;
    let maxVal = -Infinity;
    for (let i = 0; i < hz * 0.5; i++) {
      const next = smoothDamp(val, 10, vel, 0.14, dt);
      assert.ok(next.value >= val - 1e-9, `monotonic increase at ${hz} Hz`);
      val = next.value;
      vel = next.velocity;
      if (val > maxVal) maxVal = val;
    }
    return { val, maxVal };
  };

  const r30 = simulate(30);
  const r60 = simulate(60);
  const r120 = simulate(120);

  assert.ok(r30.maxVal <= 10 + 1e-6 && r60.maxVal <= 10 + 1e-6 && r120.maxVal <= 10 + 1e-6, "zero overshoot");
  assert.ok(r60.val > 9.4, `settled close to target: ${r60.val.toFixed(3)}`);
  assert.ok(Math.abs(r60.val - r120.val) < 0.08, `60 Hz (${r60.val.toFixed(3)}) matches 120 Hz (${r120.val.toFixed(3)})`);
  assert.ok(Math.abs(r30.val - r120.val) < 0.18, `30 Hz (${r30.val.toFixed(3)}) matches 120 Hz (${r120.val.toFixed(3)})`);
});

test("smoothDampAngle wraps cleanly across +/- PI boundary without long-way spin", () => {
  assert.ok(Math.abs(shortestAngleDelta(Math.PI - 0.1, -Math.PI + 0.1) - 0.2) < 1e-9);
  let ang = Math.PI - 0.1;
  let vel = 0;
  for (let i = 0; i < 30; i++) {
    const next = smoothDampAngle(ang, -Math.PI + 0.1, vel, 0.08, 1 / 60);
    ang = next.value;
    vel = next.velocity;
  }
  const err = Math.abs(shortestAngleDelta(ang, -Math.PI + 0.1));
  assert.ok(err < 0.01, `angle converged across wrap boundary, err=${err.toFixed(4)}`);
});

test("fixed-timestep accumulator clamps spikes, resets cleanly on tab switch, and bounds alpha in [0, 1]", () => {
  const fixedDt = 1 / 120;
  // Normal 60 Hz frame -> 2 fixed steps, alpha ~0
  const normal = stepFixedAccumulator(0, 1 / 60, fixedDt);
  assert.equal(normal.steps, 2);
  assert.equal(normal.reset, false);
  assert.ok(normal.alpha >= 0 && normal.alpha <= 1);

  // 144 Hz frame -> 0 or 1 step, fractional alpha for smooth interpolation
  const fast = stepFixedAccumulator(0, 1 / 144, fixedDt);
  assert.equal(fast.steps, 0);
  assert.ok(fast.alpha > 0.8 && fast.alpha < 0.9, `144 Hz alpha=${fast.alpha.toFixed(3)}`);

  // 80 ms frame hitch -> clamped to 50 ms (6 substeps max), no spiral of death
  const hitch = stepFixedAccumulator(0, 0.08, fixedDt);
  assert.equal(hitch.steps, 6);
  assert.equal(hitch.reset, false);

  // 2.5 s tab switch -> clean reset to 1 step, zero catch-up burst
  const tab = stepFixedAccumulator(0.004, 2.5, fixedDt);
  assert.equal(tab.reset, true);
  assert.equal(tab.steps, 1);
  assert.equal(tab.accum, 0);
});

test("gamepad deadzone curve suppresses stick drift and preserves full range", () => {
  assert.equal(applyDeadzoneCurve(0.04, 0.08, 1.45), 0);
  assert.equal(applyDeadzoneCurve(-0.07, 0.08, 1.45), 0);
  assert.equal(applyDeadzoneCurve(1, 0.08, 1.45), 1);
  assert.equal(applyDeadzoneCurve(-1, 0.08, 1.45), -1);
  const mid = applyDeadzoneCurve(0.54, 0.08, 1.45);
  assert.ok(mid > 0.25 && mid < 0.5, `curved mid steering=${mid.toFixed(3)}`);
  assert.equal(fpsCapIntervalMs(0), 0);
  assert.ok(Math.abs(fpsCapIntervalMs(60) - 16.6667) < 0.01);
  assert.ok(Math.abs(fpsCapIntervalMs(30) - 33.3333) < 0.01);
});

test("high-refresh 120/144 Hz and variable-rate interpolation produce smooth steady-speed displacement", () => {
  const FIXED_DT = 1 / 120;
  const speed = 88; // 317 km/h steady straight

  const measureRate = (dts: number[]) => {
    let prevPos = 0;
    let currPos = 0;
    let accum = 0;
    const rendered: number[] = [];
    for (const rawDt of dts) {
      const res = stepFixedAccumulator(accum, rawDt, FIXED_DT, 0.05, 6);
      accum = res.accum;
      for (let s = 0; s < res.steps; s++) {
        prevPos = currPos;
        currPos += speed * FIXED_DT;
      }
      rendered.push(prevPos + (currPos - prevPos) * res.alpha);
    }
    // After the 1-step interpolation buffer primes, normalized per-frame velocity matches exact car speed
    const velocities: number[] = [];
    for (let i = 2; i < rendered.length; i++) {
      velocities.push((rendered[i] - rendered[i - 1]) / dts[i]);
    }
    const maxErr = Math.max(...velocities.map((v) => Math.abs(v - speed)));
    return maxErr;
  };

  const err144 = measureRate(Array.from({ length: 120 }, () => 1 / 144));
  const err120 = measureRate(Array.from({ length: 120 }, () => 1 / 120));
  const jittery = measureRate(Array.from({ length: 120 }, (_, i) => (i % 3 === 0 ? 0.019 : i % 3 === 1 ? 0.015 : 0.0167)));
  assert.ok(err144 < 1e-6, `144 Hz interpolated velocity error=${err144}`);
  assert.ok(err120 < 1e-6, `120 Hz interpolated velocity error=${err120}`);
  assert.ok(jittery < 1e-6, `jittery variable-rate velocity error=${jittery}`);
});

test("race settings persistence saves, restores, and sanitizes malformed localStorage values", () => {
  const store = new Map<string, string>();
  const mockWindow = {
    localStorage: {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => {
        store.set(k, v);
      },
    },
  };
  const orig = (globalThis as { window?: unknown }).window;
  (globalThis as { window?: unknown }).window = mockWindow;
  try {
    assert.deepEqual(loadRacingPrefs(), DEFAULT_RACING_PREFS, "defaults when storage is empty");

    const custom: RacingPrefs = {
      circuitId: "suzuka",
      weather: "heavy_rain",
      timeOfDay: "night",
      compound: "wet",
      quality: "ultra",
      fpsCap: 60,
      mapMode: "radar",
      mapSize: "large",
      perfHud: true,
    };
    saveRacingPrefs(custom);
    assert.deepEqual(loadRacingPrefs(), custom, "round-trips every saved race option");

    // Malformed / invalid entries fall back safely to defaults
    store.set(
      "paladin:racing-prefs:v1",
      JSON.stringify({ circuitId: "nonexistent", weather: "tornado", fpsCap: 999, mapMode: "3d" }),
    );
    assert.deepEqual(loadRacingPrefs(), DEFAULT_RACING_PREFS, "invalid stored values fall back cleanly");
  } finally {
    if (orig === undefined) delete (globalThis as { window?: unknown }).window;
    else (globalThis as { window?: unknown }).window = orig;
  }
});
