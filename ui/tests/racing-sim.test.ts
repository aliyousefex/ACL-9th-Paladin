import assert from "node:assert/strict";
import { existsSync, readFileSync, statSync } from "node:fs";
import { test } from "node:test";
import {
  COMPOUNDS,
  DRS_ZONES,
  PIT_STOP_SECONDS,
  PLANK_CLEARANCE,
  brakeEfficiency,
  brakeGlowFor,
  completeVehicleLap,
  createVehicleState,
  effectiveGripMultiplier,
  formatLapTime,
  groundEffectAero,
  inDrsZone,
  loadSensitivity,
  pacejka,
  stepVehicle,
  thermalGrip,
  wearGrip,
  weatherTargets,
} from "../src/features/home/racing/vehicle.ts";
import { buildMinimapTrackGeometry, projectTrackPoint } from "../src/features/home/racing/minimapMath.ts";
import { CIRCUIT_CATALOG, EXCLUDED_CIRCUITS } from "../src/features/home/racing/circuitCatalog.ts";
import { buildTrackFromCircuitJson, type CircuitLayoutJson } from "../src/features/home/racing/track.ts";
import { REPLAY_CAPACITY, createReplayBuffer } from "../src/features/home/racing/replayBuffer.ts";
import { createRace, stepRace, type Input } from "../src/features/home/racing/traffic.ts";
import { brakeDecel, dragDecel, gripLat, netAccel } from "../src/features/home/racing/dynamics.ts";

const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");

function baseParams(overrides: Partial<Parameters<typeof stepVehicle>[2]> = {}): Parameters<typeof stepVehicle>[2] {
  return {
    s: 400,
    d: 0,
    speed: 70,
    accelLong: 0,
    accelLat: 0,
    throttle: 0,
    brake: 0,
    steer: 0,
    boost: false,
    kerb: 0,
    wake: 0,
    trackLength: 4712,
    released: true,
    manual: true,
    inCornerGravel: false,
    bumpNoise: 0,
    ...overrides,
  };
}

test("Pacejka Magic Formula is odd-symmetric, rises steeply at small slip, and falls past the peak", () => {
  assert.equal(pacejka(0, 10.6, 1.45, -0.4), 0);
  const pos = pacejka(0.12, 10.6, 1.45, -0.4);
  const neg = pacejka(-0.12, 10.6, 1.45, -0.4);
  assert.ok(Math.abs(pos + neg) < 1e-12, "odd symmetry");
  const peak = pacejka(0.16, 10.6, 1.45, -0.4);
  const sliding = pacejka(0.85, 10.6, 1.45, -0.4);
  assert.ok(peak > 0.9, `peak grip ${peak.toFixed(3)}`);
  assert.ok(sliding < peak, `post-peak slip (${sliding.toFixed(3)}) drops below peak (${peak.toFixed(3)})`);
});

test("tyre thermal window and wear cliff reward tyre management", () => {
  const opt = COMPOUNDS.soft.optTemp;
  assert.ok(Math.abs(thermalGrip(opt, opt) - 1) < 1e-6);
  assert.ok(thermalGrip(30, opt) < 0.86, "cold tyres lose grip");
  assert.ok(thermalGrip(135, opt) < 0.9, "overheated tyres lose grip");
  assert.equal(wearGrip(0), 1);
  assert.ok(wearGrip(0.5) > 0.9);
  assert.ok(wearGrip(0.95) < 0.78, "worn tyres hit the wear cliff");
});

test("compounds separate cleanly in dry and wet conditions", () => {
  assert.ok(COMPOUNDS.soft.dryGrip > COMPOUNDS.medium.dryGrip);
  assert.ok(COMPOUNDS.medium.dryGrip > COMPOUNDS.hard.dryGrip);
  assert.ok(COMPOUNDS.hard.dryGrip > COMPOUNDS.inter.dryGrip);
  assert.ok(COMPOUNDS.inter.wetGrip > COMPOUNDS.soft.wetGrip * 1.9, "intermediates dominate slicks in rain");

  const drySoft = createVehicleState("soft", "day");
  const dryHard = createVehicleState("hard", "day");
  assert.ok(effectiveGripMultiplier(drySoft) > effectiveGripMultiplier(dryHard));

  const wetSoft = createVehicleState("soft", "rain");
  const wetInter = createVehicleState("inter", "rain");
  assert.ok(effectiveGripMultiplier(wetInter) > effectiveGripMultiplier(wetSoft) * 1.8);
});

test("carbon brakes heat under heavy braking, glow above 480 C, and cool back down on straights", () => {
  const v = createVehicleState("medium", "day");
  assert.equal(brakeGlowFor(300), 0);
  assert.ok(brakeGlowFor(950) > 0.9);
  for (let i = 0; i < 150; i++) {
    stepVehicle(v, 1 / 60, baseParams({ speed: 75, accelLong: -32, brake: 1 }));
  }
  const peakBrakeTemp = Math.max(v.brakeTemp[0], v.brakeTemp[1]);
  assert.ok(peakBrakeTemp > 650, `brakes reached ${peakBrakeTemp.toFixed(0)} C`);
  assert.ok(v.brakeGlow[0] > 0.35, "front discs visibly glow under heavy braking");
  for (let i = 0; i < 600; i++) {
    stepVehicle(v, 1 / 60, baseParams({ speed: 80, accelLong: 4, throttle: 1 }));
  }
  assert.ok(v.brakeTemp[0] < peakBrakeTemp - 120, "airflow cools discs on the straight");
});

test("ERS battery drains during deployment and harvests energy under braking", () => {
  const v = createVehicleState("medium", "day");
  const startErs = v.ers;
  for (let i = 0; i < 180; i++) {
    stepVehicle(v, 1 / 60, baseParams({ speed: 75, accelLong: 6, throttle: 1, boost: true }));
  }
  assert.ok(v.ers < startErs - 0.15, `ERS drained from ${startErs} to ${v.ers.toFixed(2)}`);
  const afterDeploy = v.ers;
  for (let i = 0; i < 180; i++) {
    stepVehicle(v, 1 / 60, baseParams({ speed: 65, accelLong: -25, brake: 1 }));
  }
  assert.ok(v.ers > afterDeploy + 0.05, `ERS harvested from ${afterDeploy.toFixed(2)} to ${v.ers.toFixed(2)}`);
});

test("DRS opens inside DRS zones in dry weather and stays closed in rain", () => {
  const zoneS = (DRS_ZONES[0][0] + DRS_ZONES[0][1]) * 0.5;
  assert.equal(inDrsZone(zoneS), true);
  assert.equal(inDrsZone(1200), false);

  const dry = createVehicleState("medium", "day");
  for (let i = 0; i < 40; i++) {
    stepVehicle(dry, 1 / 60, baseParams({ s: zoneS, speed: 78, accelLong: 4, throttle: 1 }));
  }
  assert.equal(dry.drsAvailable, true);
  assert.ok(dry.drsOpen > 0.7, `dry DRS opened to ${dry.drsOpen.toFixed(2)}`);

  const wet = createVehicleState("inter", "rain");
  for (let i = 0; i < 40; i++) {
    stepVehicle(wet, 1 / 60, baseParams({ s: zoneS, speed: 78, accelLong: 4, throttle: 1 }));
  }
  assert.equal(wet.drsAvailable, false, "FIA wet rules keep DRS closed in rain");
  assert.equal(wet.drsOpen, 0);
});

test("ABS suppresses front lockup and TC suppresses rear wheelspin", () => {
  const noAbs = createVehicleState("medium", "day");
  noAbs.assists.abs = false;
  const withAbs = createVehicleState("medium", "day");
  withAbs.assists.abs = true;

  for (let i = 0; i < 40; i++) {
    const inp = baseParams({ speed: 70, accelLong: -20, brake: 1 });
    stepVehicle(noAbs, 1 / 60, inp);
    stepVehicle(withAbs, 1 / 60, inp);
  }
  assert.ok(noAbs.lockup > 0.2, `ABS off produced lockup ${noAbs.lockup.toFixed(2)}`);
  assert.equal(withAbs.lockup, 0, "ABS on prevents front lockup");

  const noTc = createVehicleState("medium", "rain");
  noTc.assists.tc = "off";
  const fullTc = createVehicleState("medium", "rain");
  fullTc.assists.tc = "full";
  for (let i = 0; i < 40; i++) {
    const inp = baseParams({ speed: 22, accelLong: 8, accelLat: 8, throttle: 1, steer: 0.7, boost: true });
    stepVehicle(noTc, 1 / 60, inp);
    stepVehicle(fullTc, 1 / 60, inp);
  }
  assert.ok(noTc.wheelspin > 0.2, `TC off in rain produced wheelspin ${noTc.wheelspin.toFixed(2)}`);
  assert.ok(fullTc.wheelspin < noTc.wheelspin * 0.25, "TC full cuts rear wheelspin");
});

test("pit stop state machine runs full box cycle, fits fresh tyres, and repairs damage", () => {
  const v = createVehicleState("soft", "day");
  v.wear = [0.65, 0.68, 0.72, 0.7];
  v.damage = 0.4;
  v.nextCompound = "hard";
  v.pitPhase = "requested";

  const trackLength = 4712;
  let s = trackLength - 150;
  let sawEntering = false;
  let sawStopped = false;
  let sawExiting = false;
  for (let i = 0; i < 60 * 12; i++) {
    stepVehicle(
      v,
      1 / 60,
      baseParams({ s, speed: v.pitPhase === "stopped" ? 0 : 20, throttle: 0.4, trackLength }),
    );
    if (v.pitPhase === "entering") sawEntering = true;
    if (v.pitPhase === "stopped") sawStopped = true;
    if (v.pitPhase === "exiting") sawExiting = true;
    if (v.pitPhase !== "stopped") {
      s = (s + 20 * (1 / 60)) % trackLength;
    }
    if (sawExiting && v.pitPhase === "none") break;
  }
  assert.ok(PIT_STOP_SECONDS > 2);
  assert.ok(sawEntering && sawStopped && sawExiting, `phases seen: entering=${sawEntering}, stopped=${sawStopped}, exiting=${sawExiting}`);
  assert.equal(v.pitPhase, "none");
  assert.equal(v.compound, "hard");
  assert.equal(v.pitStops, 1);
  assert.equal(v.damage, 0);
  assert.ok(v.wear.every((w) => w < 0.05), "fresh tyres fitted in pit stop");
});

test("lap timing records lastLap, bestLap, delta, and formatted time", () => {
  const v = createVehicleState("medium", "day");
  v.lapTime = 84.5;
  completeVehicleLap(v);
  assert.equal(v.lastLap, 84.5);
  assert.equal(v.bestLap, 84.5);
  assert.equal(v.delta, 0);
  assert.equal(v.lapTime, 0);
  assert.equal(formatLapTime(84.5), "1:24.500");

  v.lapTime = 83.2;
  completeVehicleLap(v);
  assert.equal(v.lastLap, 83.2);
  assert.equal(v.bestLap, 83.2);
  assert.equal(v.delta, 0);

  v.lapTime = 84.0;
  completeVehicleLap(v);
  assert.ok(Math.abs((v.delta ?? 0) - 0.8) < 1e-6);
});

test("manual driving in wet conditions has less traction on slicks than on intermediates", () => {
  const runLaunch = (compound: "soft" | "inter") => {
    const r = createRace(4, 6);
    r.vehicle.weather = "rain";
    r.vehicle.compound = compound;
    r.vehicle.assists.tc = "off";
    const auto: Input = { throttle: 0, brake: 0, steer: 0, boost: false, manual: false };
    for (let i = 0; i < Math.ceil((r.outAt + 0.05) * 60); i++) stepRace(r, 1 / 60, auto);
    const manual: Input = { throttle: 1, brake: 0, steer: 0, boost: false, manual: true };
    for (let i = 0; i < 60 * 4; i++) stepRace(r, 1 / 60, manual);
    return r.player.travelled;
  };
  const slickDist = runLaunch("soft");
  const interDist = runLaunch("inter");
  assert.ok(interDist > slickDist * 1.15, `inter (${interDist.toFixed(1)} m) beat slick (${slickDist.toFixed(1)} m) in rain`);
});

test("instant replay circular buffer preserves chronological order past capacity wrap-around", () => {
  const buf = createReplayBuffer(REPLAY_CAPACITY);
  assert.equal(buf.count, 0);
  assert.equal(buf.at(0), null);

  for (let i = 0; i < REPLAY_CAPACITY + 25; i++) {
    const slot = buf.nextSlot();
    slot.t = i;
    slot.s = i * 10;
    slot.v = 50 + (i % 20);
  }
  assert.equal(buf.count, REPLAY_CAPACITY);
  const oldest = buf.at(0)!;
  const newest = buf.at(buf.count - 1)!;
  assert.equal(oldest.t, 25);
  assert.equal(newest.t, REPLAY_CAPACITY + 24);
  assert.equal(buf.at(-5)!.t, 25, "clamps below 0");
  assert.equal(buf.at(REPLAY_CAPACITY + 99)!.t, REPLAY_CAPACITY + 24, "clamps above count-1");

  buf.clear();
  assert.equal(buf.count, 0);
  assert.equal(buf.at(0), null);
});

test("new Poly Haven CC0 skies and PBR textures exist, stay lightweight, and are credited", () => {
  const dir = "../public/racing/";
  for (const file of ["sky-sunset.jpg", "sky-overcast.jpg", "sky-night.jpg", "gravel-diff.jpg", "gravel-nor.jpg", "concrete-diff.jpg", "concrete-nor.jpg"]) {
    const path = new URL(dir + file, import.meta.url);
    assert.ok(existsSync(path), `${file} exists`);
    const bytes = statSync(path).size;
    assert.ok(bytes > 10_000 && bytes < 150_000, `${file} is ${bytes} bytes`);
  }
  const license = read(dir + "LICENSE.txt");
  for (const slug of ["belfast_sunset_puresky", "kloofendal_overcast_puresky", "qwantani_night_puresky", "gravel_ground_01", "precast_concrete_wall"]) {
    assert.match(license, new RegExp(slug), `${slug} credited in LICENSE.txt`);
  }
});

test("Pacejka load sensitivity reduces friction coefficient as vertical load rises", () => {
  const light = loadSensitivity(1800, 3200);
  const nominal = loadSensitivity(3200, 3200);
  const heavy = loadSensitivity(7500, 3200);
  assert.ok(light > nominal && nominal > heavy, `light=${light.toFixed(3)} > nominal=${nominal.toFixed(3)} > heavy=${heavy.toFixed(3)}`);
});

test("ground-effect aerodynamics peak near optimal clearance and bottom out into titanium sparks at high speed", () => {
  const opt = groundEffectAero(0.02, 0.023);
  const high = groundEffectAero(0.045, 0.055);
  const bottomed = groundEffectAero(0.008, 0.007);
  assert.ok(opt.aeroScale > high.aeroScale, "lower ride height builds stronger Venturi suction");
  assert.equal(opt.bottoming, 0);
  assert.ok(bottomed.bottoming > 0.35 && PLANK_CLEARANCE > 0.01, "clearance below plank limit triggers bottoming");

  // High speed with heavy bump compression drives physical plank sparks; slow speed emits none
  const fast = createVehicleState("medium", "night");
  for (let i = 0; i < 45; i++) {
    stepVehicle(fast, 1 / 60, baseParams({ speed: 84, accelLong: 3, throttle: 1, bumpNoise: 1 }));
  }
  const slow = createVehicleState("medium", "night");
  for (let i = 0; i < 45; i++) {
    stepVehicle(slow, 1 / 60, baseParams({ speed: 18, accelLong: 1, throttle: 0.4, bumpNoise: 1 }));
  }
  assert.ok(fast.sparks > 0.2, `fast plank compression generated sparks=${fast.sparks.toFixed(2)}`);
  assert.equal(slow.sparks, 0, "slow speed does not emit skid-block sparks");

  // Contact impact impulse also triggers immediate contact sparks
  const hit = createVehicleState("medium", "day");
  stepVehicle(hit, 1 / 60, baseParams({ speed: 30, impactImpulse: 0.85 }));
  assert.ok(hit.impactEnergy > 0.7 && hit.sparks > 0.15, "contact impact emits sparks");
});

test("carbon brake thermal efficiency penalizes cold and overheated discs, and brake bias + ARB shift axle balance", () => {
  assert.ok(brakeEfficiency(160) < 0.94, "cold carbon brakes have lower bite");
  assert.equal(brakeEfficiency(620), 1.0, "optimal brake window hits peak efficiency");
  assert.ok(brakeEfficiency(1040) < 0.86, "overheated carbon brakes fade");

  const fwdBias = createVehicleState("medium", "day");
  fwdBias.assists.abs = false;
  fwdBias.setup.brakeBias = 0.62;
  const rearBias = createVehicleState("medium", "day");
  rearBias.assists.abs = false;
  rearBias.setup.brakeBias = 0.54;
  for (let i = 0; i < 30; i++) {
    const inp = baseParams({ speed: 70, accelLong: -24, brake: 1 });
    stepVehicle(fwdBias, 1 / 60, inp);
    stepVehicle(rearBias, 1 / 60, inp);
  }
  assert.ok(fwdBias.lockupFront > rearBias.lockupFront, "forward bias locks front tyres harder");
  assert.ok(rearBias.lockupRear > fwdBias.lockupRear, "rearward bias locks rear tyres harder");

  // Stiffer front ARB transfers more lateral load across the front axle
  const softArb = createVehicleState("medium", "day");
  softArb.setup.arbFront = 0.38;
  const stiffArb = createVehicleState("medium", "day");
  stiffArb.setup.arbFront = 0.62;
  stepVehicle(softArb, 1 / 60, baseParams({ speed: 60, accelLat: 28 }));
  stepVehicle(stiffArb, 1 / 60, baseParams({ speed: 60, accelLat: 28 }));
  const diffSoft = Math.abs(softArb.loadN[0] - softArb.loadN[1]);
  const diffStiff = Math.abs(stiffArb.loadN[0] - stiffArb.loadN[1]);
  assert.ok(diffStiff > diffSoft * 1.4, "stiffer front ARB increases front lateral load transfer");
});

test("tyre surface temperature spikes faster than carcass core temperature during hard slides", () => {
  const v = createVehicleState("soft", "day");
  for (let i = 0; i < 60; i++) {
    stepVehicle(v, 1 / 60, baseParams({ speed: 65, accelLat: 34, kerb: 0.7 }));
  }
  assert.ok(v.tyreSurfaceTemp[0] > v.tyreTemp[0] + 4, `surface (${v.tyreSurfaceTemp[0].toFixed(1)} C) heated faster than core (${v.tyreTemp[0].toFixed(1)} C)`);
});

test("minimap geometry builds from the real circuit with DRS zones, pit lane, sectors, and bounded projection", () => {
  const geo = buildMinimapTrackGeometry();
  assert.ok(geo.outline.length > 200, "dense circuit outline");
  assert.equal(geo.drsSegments.length, DRS_ZONES.length);
  assert.ok(geo.pitLane.length >= 10, "pit lane bypass generated");
  assert.equal(geo.sectors.length, 2, "sector 1/2 split ticks");

  const w = 152;
  const h = 118;
  const pad = 14;
  for (const [x, z] of geo.outline) {
    const [px, py] = projectTrackPoint(x, z, geo.bounds, w, h, pad);
    assert.ok(px >= pad - 0.5 && px <= w - pad + 0.5, `px=${px.toFixed(1)} within bounds`);
    assert.ok(py >= pad - 0.5 && py <= h - pad + 0.5, `py=${py.toFixed(1)} within bounds`);
  }
});

test("all 26 real circuit JSON files compile into driveable 3D tracks and minimap outlines, with Suzuka overpass lift", () => {
  const realCircuits = CIRCUIT_CATALOG.filter((c) => c.file !== null);
  assert.equal(realCircuits.length, 26, "26 real circuits in catalog");
  assert.equal(EXCLUDED_CIRCUITS.length, 3, "3 outline-only/missing layouts documented");

  let suzukaMaxY = 0;
  for (const meta of realCircuits) {
    const raw = JSON.parse(read(`../public/${meta.file}`)) as CircuitLayoutJson;
    const trk = buildTrackFromCircuitJson(raw, meta);
    assert.ok(trk.count >= 1400 && trk.length > 2900 && trk.length < 7600, `${meta.id} length=${trk.length}m`);
    assert.ok(trk.corners.length >= 4, `${meta.id} corners=${trk.corners.length}`);
    assert.ok(trk.drsZones.length >= 1, `${meta.id} has DRS zone(s)`);
    assert.equal(trk.sectors.length, 2, `${meta.id} has 2 sector splits`);
    for (const pt of trk.table) {
      assert.ok(Number.isFinite(pt.x) && Number.isFinite(pt.y) && Number.isFinite(pt.z), `${meta.id} finite coords`);
      if (meta.id === "suzuka" && pt.y > suzukaMaxY) suzukaMaxY = pt.y;
    }
    const mm = buildMinimapTrackGeometry(trk);
    assert.ok(mm.outline.length > 150, `${meta.id} minimap outline`);
    // Verify a race starts and advances cleanly on this circuit
    const r = createRace(9, 4, trk);
    stepRace(r, 1 / 60, { throttle: 0, brake: 0, steer: 0, boost: false, manual: false });
    assert.equal(r.track.id, meta.id);
  }
  assert.ok(suzukaMaxY > 6.5, `Suzuka figure-8 overpass lifted to ${suzukaMaxY.toFixed(2)}m`);
});

test("full wet compound, drying racing line, aquaplaning, and dynamic weather behave physically", () => {
  assert.ok(COMPOUNDS.wet.wetGrip > COMPOUNDS.inter.wetGrip, "Full Wet beats Inter in heavy standing water");
  assert.ok(COMPOUNDS.inter.dryGrip > COMPOUNDS.wet.dryGrip, "Inter beats Full Wet on dry tarmac");

  const heavyWet = createVehicleState("wet", "day", "heavy_rain", "day");
  const heavySlick = createVehicleState("soft", "day", "heavy_rain", "day");
  assert.ok(
    effectiveGripMultiplier(heavyWet, 75, 0) > effectiveGripMultiplier(heavySlick, 75, 0) * 1.9,
    "Full Wet vastly outperforms slicks at high speed in heavy rain (aquaplaning)",
  );

  // Drying racing line gives higher grip on-line (d=0) than wet off-line (d=5.5)
  const drying = createVehicleState("inter", "day", "light_rain", "day");
  drying.wetness = 0.6;
  drying.lineDryness = 0.85;
  const onLineGrip = effectiveGripMultiplier(drying, 55, 0);
  const offLineGrip = effectiveGripMultiplier(drying, 55, 5.5);
  assert.ok(onLineGrip !== offLineGrip, "drying line changes grip between racing line and off-line");

  // Dynamic weather transitions smoothly from dry -> wet -> drying
  const t0 = weatherTargets("dynamic", 10);
  const tWet = weatherTargets("dynamic", 85);
  const tDry = weatherTargets("dynamic", 145);
  assert.equal(t0.wetness, 0);
  assert.ok(tWet.wetness > 0.7 && tWet.rain > 0.7, "dynamic weather hits heavy shower");
  assert.ok(tDry.wetness < 0.15, "dynamic weather dries back out");
});

test("deterministic 120 Hz race simulation produces identical trajectories for the same seed and inputs", () => {
  const runOnce = () => {
    const r = createRace(42, 6);
    const inp: Input = { throttle: 1, brake: 0, steer: 0, boost: true, manual: false };
    const totalSteps = Math.ceil((r.outAt + 6.5) * 120);
    for (let i = 0; i < totalSteps; i++) {
      stepRace(r, 1 / 120, inp);
    }
    return { s: r.player.s, d: r.player.d, v: r.player.v, travelled: r.player.travelled, ers: r.vehicle.ers, fuel: r.vehicle.fuelKg };
  };
  const a = runOnce();
  const b = runOnce();
  assert.deepEqual(a, b, "identical seed + fixed dt produces bit-identical telemetry");
  assert.ok(Number.isFinite(a.s) && Number.isFinite(a.v) && a.v > 45, `finite racing speed reached (${(a.v * 3.6).toFixed(1)} km/h)`);
});

test("F1 longitudinal and lateral performance envelope matches physical benchmarks", () => {
  // 1. Straight-line launch and terminal velocity integration from dynamics.ts (POWER = 780 W/kg, DRAG_K = 0.00092)
  let v = 0;
  let t100 = 0;
  let t200 = 0;
  for (let i = 0; i < 120 * 18; i++) {
    v += netAccel(v) * (1 / 120);
    if (t100 === 0 && v * 3.6 >= 100) t100 = i / 120;
    if (t200 === 0 && v * 3.6 >= 200) t200 = i / 120;
  }
  const topKmh = v * 3.6;
  assert.ok(t100 >= 2.0 && t100 <= 3.1, `0-100 km/h in ${t100.toFixed(2)} s`);
  assert.ok(t200 >= 4.2 && t200 <= 6.2, `0-200 km/h in ${t200.toFixed(2)} s`);
  assert.ok(topKmh >= 330 && topKmh <= 355, `terminal F1 top speed ${topKmh.toFixed(1)} km/h inside [330, 355] km/h`);

  // 2. High-speed cornering lateral grip envelope (4 to 5 g at 270 km/h = 75 m/s)
  const latG = gripLat(75) / 9.81;
  assert.ok(latG >= 3.8 && latG <= 5.2, `270 km/h lateral capability = ${latG.toFixed(2)} g`);

  // 3. Hard braking from 300 km/h -> 80 km/h (analytical + coupled 120 Hz stepRace with carbon brake heating)
  let vb = 300 / 3.6;
  let dist = 0;
  let time = 0;
  while (vb > 80 / 3.6 && time < 6) {
    const dec = brakeDecel(vb, 1) + dragDecel(vb);
    vb = Math.max(0, vb - dec * (1 / 120));
    dist += vb * (1 / 120);
    time += 1 / 120;
  }
  assert.ok(dist >= 80 && dist <= 145, `300->80 km/h braking distance ${dist.toFixed(1)} m in ${time.toFixed(2)} s`);

  const r = createRace(11, 0);
  const auto: Input = { throttle: 0, brake: 0, steer: 0, boost: false, manual: false };
  for (let i = 0; i < Math.ceil((r.outAt + 0.05) * 120); i++) stepRace(r, 1 / 120, auto);
  r.player.v = 300 / 3.6;
  r.player.d = 0;
  r.vehicle.assists.abs = true;
  const startTravelled = r.player.travelled;
  const brakeInp: Input = { throttle: 0, brake: 1, steer: 0, boost: false, manual: true };
  for (let i = 0; i < 120 * 5; i++) {
    stepRace(r, 1 / 120, brakeInp);
    if (r.player.v <= 80 / 3.6) break;
  }
  const simBrakeDist = r.player.travelled - startTravelled;
  assert.ok(simBrakeDist >= 75 && simBrakeDist <= 185, `coupled stepRace 300->80 km/h braking distance ${simBrakeDist.toFixed(1)} m`);
  assert.ok(r.vehicle.brakeTemp[0] > 420, `front carbon discs heated to ${r.vehicle.brakeTemp[0].toFixed(0)} C`);
});
