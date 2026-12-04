/**
 * The 3D Formula 1 renderer:
 *  - Fixed-timestep (120 Hz) physics accumulator with smooth render-state interpolation for butter-smooth motion
 *  - Critically damped exponential chase camera + 5 camera modes (cockpit, tcam, chase, tv, heli)
 *  - Dedicated native-MSAA post-FX cockpit foreground pass keeping the 3-bar Halo & steering wheel tack-sharp at every speed
 *  - Quality presets (auto, low, medium, high, ultra) with dynamic resolution scaling & real 1% low frame-time profiling
 *  - Live decoupled WeatherCondition x TimeOfDay switching, dynamic weather, night floodlights, and 27 driveable circuits
 *
 * Loaded dynamically on demand so none of three.js is on the homepage's critical path.
 */
import * as THREE from "three";
import { EffectComposer } from "three/addons/postprocessing/EffectComposer.js";
import { RenderPass } from "three/addons/postprocessing/RenderPass.js";
import { UnrealBloomPass } from "three/addons/postprocessing/UnrealBloomPass.js";
import { ShaderPass } from "three/addons/postprocessing/ShaderPass.js";
import { OutputPass } from "three/addons/postprocessing/OutputPass.js";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import { circuit, loadCircuitTrack, wrap, type Track, type TrackPoint } from "./track.ts";
import { findCircuitMeta, type QualityPreset } from "./circuitCatalog.ts";
import { createRaceAudio } from "./audio.ts";
import { gripLat } from "./dynamics.ts";
import { CAR_LENGTH, NUMBERS, createRace, gearFor, revFraction, stepRace, FIELD, LAPS, type Input, type Race, type RaceEvent } from "./traffic.ts";
import { speedFx } from "./post.ts";
import { createEffects } from "./effects.ts";
import { createReplayBuffer, REPLAY_HZ, type ReplayFrame } from "./replayBuffer.ts";
import type { MinimapCarMarker, MinimapSnapshot } from "./minimapMath.ts";
import {
  COMPOUNDS,
  weatherTargets,
  type Assists,
  type FlagState,
  type PitPhase,
  type TimeOfDay,
  type TyreCompound,
  type VehicleSetup,
  type WeatherCondition,
  type WeatherMode,
} from "./vehicle.ts";
import {
  EYE,
  LIVERIES,
  PLAYER_LIVERY,
  assembleCar,
  buildCarGeometry,
  buildWheelRigs,
  NUMBER_PLATES,
  bodyMaterial,
  buildSteeringWheel,
  carMaterials,
  liveryTexture,
  numberAtlas,
  numberCell,
  playerMaterials,
  type CarGeometry,
  type WheelRig,
} from "./cars.ts";
import { buildWorld, type World } from "./world.ts";
import * as tex from "./textures.ts";
import {
  applyDeadzoneCurve,
  fpsCapIntervalMs,
  smoothDamp,
  smoothDampAngle,
  stepFixedAccumulator,
  type FpsCap,
} from "./timing.ts";

export type CameraMode = "cockpit" | "tcam" | "chase" | "tv" | "heli";
export const CAMERA_MODES: readonly CameraMode[] = ["cockpit", "tcam", "chase", "tv", "heli"];
export const CAMERA_LABELS: Record<CameraMode, string> = {
  cockpit: "Cockpit",
  tcam: "T-Cam",
  chase: "Chase",
  tv: "TV Cam",
  heli: "Heli",
};

/** One line of the running order around the player. */
export interface TowerRow {
  position: number;
  label: string;
  gap: number | null;
  colour: string;
  you: boolean;
}

export interface Hud {
  kmh: number;
  gear: number;
  rpm: number;
  position: number;
  lap: number;
  field: number;
  laps: number;
  boost: boolean;
  rev: number;
  throttle: number;
  brake: number;
  gLat: number;
  gLong: number;
  tower: TowerRow[];
  lights: number;
  green: boolean;
  released: boolean;
  // Extended F1 telemetry
  ers: number;
  ersDeploying: boolean;
  ersHarvesting: boolean;
  drsAvailable: boolean;
  drsOpen: boolean;
  compound: TyreCompound;
  nextCompound: TyreCompound;
  tyreTemp: number;
  tyreWear: number;
  brakeTemp: number;
  fuelKg: number;
  damage: number;
  pitPhase: PitPhase;
  pitStops: number;
  flag: FlagState;
  lapTime: number;
  lastLap: number | null;
  bestLap: number | null;
  delta: number | null;
  warnings: number;
  penaltySeconds: number;
  camera: CameraMode;
  weather: WeatherMode;
  weatherCondition: WeatherCondition;
  timeOfDay: TimeOfDay;
  wetness: number;
  aquaplaning: number;
  circuitId: string;
  circuitName: string;
  replaying: boolean;
  replayProgress: number;
  replaySpeed: number;
  fps: number;
  avgMs: number;
  p95Ms: number;
  onePctLowFps: number;
  inputLatencyMs: number;
  fpsCap: FpsCap;
  gamepadConnected: boolean;
  frameHistory: Float32Array;
  frameHistoryIdx: number;
  draws: number;
  tris: number;
  dpr: number;
  qualityPreset: QualityPreset;
  brakeBias: number;
  diffLock: number;
  arbFront: number;
  rideHeightMm: number;
  minimap: MinimapSnapshot;
}

export interface SceneOptions {
  canvas: HTMLCanvasElement;
  quality: QualityPreset;
  fpsCap?: FpsCap;
  maxCars: number;
  circuitId?: string;
  weather?: WeatherCondition;
  timeOfDay?: TimeOfDay;
  compound?: TyreCompound;
  seed?: number;
  onHud?: (h: Hud) => void;
  onEvent?: (e: RaceEvent) => void;
  onContextLost?: () => void;
}

export interface RacingScene {
  readonly input: Input;
  noteInputTimestamp(ts: number): void;
  setSize(width: number, height: number): void;
  readonly sound: boolean;
  setSound(on: boolean): boolean;
  setCamera(mode: CameraMode): void;
  cycleCamera(): CameraMode;
  setWeather(mode: WeatherMode): Promise<void>;
  setConditions(weather: WeatherCondition, timeOfDay: TimeOfDay): Promise<void>;
  setCircuit(circuitId: string): Promise<Track>;
  getTrack(): Track;
  setCompound(compound: TyreCompound): void;
  setNextCompound(compound: TyreCompound): void;
  setAssists(patch: Partial<Assists>): void;
  getAssists(): Assists;
  setSetup(patch: Partial<VehicleSetup>): void;
  getSetup(): VehicleSetup;
  requestPit(): void;
  setQuality(q: QualityPreset): void;
  setFpsCap(cap: FpsCap): void;
  setReplay(on: boolean): boolean;
  setReplaySpeed(speed: number): void;
  seekReplay(fraction: number): void;
  play(): void;
  pause(): void;
  still(seconds: number): void;
  readonly playing: boolean;
  restart(): void;
  dispose(): void;
}

interface PresetConfig {
  dprCap: number;
  shadows: boolean;
  shadowSize: number;
  shadowRadius: number;
  shadowEveryN: number;
  useComposerInDryDay: boolean;
  bloom: boolean;
  samples: number;
  worldQuality: tex.Quality;
}

const PRESET_CONFIG: Record<QualityPreset, PresetConfig> = {
  low: { dprCap: 1.0, shadows: false, shadowSize: 512, shadowRadius: 50, shadowEveryN: 4, useComposerInDryDay: false, bloom: false, samples: 0, worldQuality: "low" },
  medium: { dprCap: 1.25, shadows: true, shadowSize: 1024, shadowRadius: 54, shadowEveryN: 4, useComposerInDryDay: false, bloom: false, samples: 2, worldQuality: "medium" },
  auto: { dprCap: 1.5, shadows: true, shadowSize: 1024, shadowRadius: 52, shadowEveryN: 4, useComposerInDryDay: false, bloom: true, samples: 2, worldQuality: "medium" },
  high: { dprCap: 1.5, shadows: true, shadowSize: 1024, shadowRadius: 52, shadowEveryN: 2, useComposerInDryDay: true, bloom: true, samples: 2, worldQuality: "high" },
  ultra: { dprCap: 2.0, shadows: true, shadowSize: 2048, shadowRadius: 58, shadowEveryN: 1, useComposerInDryDay: true, bloom: true, samples: 4, worldQuality: "high" },
};

const DPR_CAP: Record<QualityPreset, number> = { low: 1.0, medium: 1.25, auto: 1.5, high: 1.5, ultra: 2.0 };
const FIXED_DT = 1 / 120;
const clamp = (v: number, lo: number, hi: number) => (v < lo ? lo : v > hi ? hi : v);

function lerpWrappedS(a: number, b: number, alpha: number, length: number): number {
  let d = b - a;
  if (d > length * 0.5) d -= length;
  else if (d < -length * 0.5) d += length;
  return wrap(a + d * alpha, length);
}

/** Merge the 3 car number plates into 1 single BufferGeometry per car (-12 draw calls across 6 opponents). */
function buildMergedNumberPlates(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = NUMBER_PLATES.map((p) => {
    const g = new THREE.PlaneGeometry(p.w, p.h);
    g.rotateX(p.rx);
    g.rotateY(p.ry);
    g.translate(p.x, p.y, p.z);
    return g.toNonIndexed();
  });
  const merged = mergeGeometries(parts, false)!;
  for (const p of parts) p.dispose();
  return merged;
}

function updateMergedPlateUvs(geo: THREE.BufferGeometry, u0: number, u1: number, v0: number, v1: number): void {
  const uv = geo.attributes.uv as THREE.BufferAttribute;
  const arr = uv.array as Float32Array;
  // Each non-indexed PlaneGeometry has 6 vertices (2 triangles: 0,2,1 and 2,3,1 -> TL,BL,TR and BL,BR,TR)
  for (let p = 0; p < NUMBER_PLATES.length; p++) {
    const o = p * 12;
    arr[o + 0] = u0; arr[o + 1] = v1;
    arr[o + 2] = u0; arr[o + 3] = v0;
    arr[o + 4] = u1; arr[o + 5] = v1;
    arr[o + 6] = u0; arr[o + 7] = v0;
    arr[o + 8] = u1; arr[o + 9] = v0;
    arr[o + 10] = u1; arr[o + 11] = v1;
  }
  uv.needsUpdate = true;
}

interface InterpCar {
  active: boolean;
  s: number;
  d: number;
  yaw: number;
  a: number;
  steer: number;
  wheelSpin: number;
  brakeGlow: number;
  drs: number;
  livery: number;
  number: number;
}

interface InterpState {
  t: number;
  s: number;
  d: number;
  v: number;
  a: number;
  yaw: number;
  steer: number;
  boost: number;
  kerb: number;
  pitch: number;
  roll: number;
  drsOpen: number;
  sparks: number;
  impactEnergy: number;
  wheelSpinF: number;
  wheelSpinR: number;
  susp0: number;
  susp1: number;
  susp2: number;
  susp3: number;
  cars: InterpCar[];
}

export async function createRacingScene(opts: SceneOptions): Promise<RacingScene> {
  const { canvas } = opts;
  let quality: QualityPreset = opts.quality ?? "auto";
  let fpsCap: FpsCap = opts.fpsCap ?? 0;
  let cfg = PRESET_CONFIG[quality];

  let activeCircuitId = opts.circuitId ?? "paladin";
  let track: Track = await loadCircuitTrack(activeCircuitId).catch(() => {
    activeCircuitId = "paladin";
    return circuit();
  });

  const renderer = new THREE.WebGLRenderer({ canvas, antialias: quality !== "low", powerPreference: "high-performance", stencil: false });
  renderer.info.autoReset = false;
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.NeutralToneMapping;
  renderer.toneMappingExposure = 1.38;
  renderer.shadowMap.enabled = cfg.shadows;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  renderer.shadowMap.autoUpdate = false;
  renderer.shadowMap.needsUpdate = true;

  const nativeDpr = typeof window === "undefined" ? 1 : window.devicePixelRatio || 1;
  let dpr = Math.min(typeof window === "undefined" ? 1 : window.devicePixelRatio || 1, DPR_CAP[quality]);
  renderer.setPixelRatio(dpr);

  const lost = (e: Event) => {
    e.preventDefault();
    opts.onContextLost?.();
  };
  canvas.addEventListener("webglcontextlost", lost);

  const maxAniso = Math.min(16, renderer.capabilities.getMaxAnisotropy());
  let world: World = await buildWorld({ quality: cfg.worldQuality, maxAnisotropy: Math.min(8, maxAniso), track });
  const scene = new THREE.Scene();
  scene.add(world.root);
  const fog = new THREE.Fog(world.fogColour, 75, 540);
  scene.fog = fog;

  const rebuildEnv = (): THREE.WebGLRenderTarget => {
    const pmrem = new THREE.PMREMGenerator(renderer);
    const target = pmrem.fromScene(world.skyScene, 0, 0.1, 120);
    pmrem.dispose();
    return target;
  };
  let envTarget = rebuildEnv();
  scene.environment = envTarget.texture;
  scene.environmentIntensity = 1.0;

  // ---- Dedicated crisp native-MSAA foreground scene for cockpit Halo + Steering Wheel (zero post-FX blur!)
  const cockpitScene = new THREE.Scene();
  cockpitScene.environment = envTarget.texture;
  cockpitScene.environmentIntensity = 1.0;
  const cockpitSun = new THREE.DirectionalLight(0xfff1dc, 3.2);
  const cockpitHemi = new THREE.HemisphereLight(0xa9c3e6, 0x5b6a4a, 0.45);
  const cockpitRig = new THREE.Group();
  cockpitScene.add(cockpitSun, cockpitHemi, cockpitRig);

  // ---- sun shadow setup helper (reused when circuit or quality changes)
  const worldUp = new THREE.Vector3(0, 1, 0);
  const lightRight = new THREE.Vector3();
  const lightUp = new THREE.Vector3();
  const shadowAt = new THREE.Vector3();
  let shadowTexel = 0.1;

  const configureSunShadow = () => {
    const sun = world.sun;
    sun.castShadow = cfg.shadows;
    if (cfg.shadows) {
      const S = cfg.shadowSize;
      const R = cfg.shadowRadius;
      sun.shadow.mapSize.set(S, S);
      Object.assign(sun.shadow.camera, { left: -R, right: R, top: R, bottom: -R, near: 1, far: 440 });
      sun.shadow.camera.updateProjectionMatrix();
      sun.shadow.bias = -0.00035;
      sun.shadow.normalBias = 0.04;
      if (sun.shadow.map) {
        sun.shadow.map.dispose();
        sun.shadow.map = null;
      }
      shadowTexel = (R * 2) / S;
    }
    lightRight.crossVectors(worldUp, world.sunDir).normalize();
    lightUp.crossVectors(world.sunDir, lightRight).normalize();
    cockpitSun.position.copy(world.sunDir).multiplyScalar(50);
    cockpitSun.color.copy(world.sun.color);
    cockpitSun.intensity = world.sun.intensity;
    cockpitHemi.color.copy(world.hemi.color);
    cockpitHemi.groundColor.copy(world.hemi.groundColor);
    cockpitHemi.intensity = world.hemi.intensity;
    renderer.shadowMap.needsUpdate = true;
  };
  configureSunShadow();

  // ---- cars (optimized draw calls: merged number plates, hidden cold brake rotors, zero dummy meshes)
  const mats = carMaterials();
  const geos: CarGeometry[] = [];
  let sharedFrontSets!: ReturnType<typeof buildCarGeometry>["frontWheelSets"];
  let sharedRearSets!: ReturnType<typeof buildCarGeometry>["rearWheelSets"];
  for (let i = 0; i < 5; i++) {
    const built = buildCarGeometry(LIVERIES[i], false, i === 0);
    if (i === 0) {
      sharedFrontSets = built.frontWheelSets;
      sharedRearSets = built.rearWheelSets;
    } else {
      for (const k of ["carbon", "halo", "rubber", "metal", "glow", "drsFlap"] as const) built.geo[k].dispose();
      for (const ws of [...built.frontWheelSets, ...built.rearWheelSets]) {
        ws.rubber.dispose();
        ws.metal.dispose();
        ws.marker.dispose();
        ws.duct.dispose();
        ws.disc.dispose();
      }
    }
    geos.push(built.geo);
  }
  const shared = geos[0];
  // Merge opponent carbon + halo into one geometry (-6 draw calls) and keep player Halo separate for cockpit MSAA
  const oppCarbonWithHalo = mergeGeometries([shared.carbon, shared.halo], false)!;
  const oppAtlasSize = cfg.worldQuality === "high" ? 1024 : 512;
  const playerAtlasSize = cfg.worldQuality === "high" ? 2048 : 1024;
  const paints = [0, 1, 2, 3, 4, 5].map((i) => liveryTexture(i, i === PLAYER_LIVERY ? playerAtlasSize : oppAtlasSize));
  const liveryMats = [0, 1, 2, 3, 4].map((i) => bodyMaterial(paints[i], true));
  const blobTexture = new THREE.CanvasTexture(tex.blobTexture());
  const blobMat = new THREE.MeshBasicMaterial({
    map: blobTexture,
    transparent: true,
    depthWrite: false,
    opacity: 0.62,
    polygonOffset: true,
    polygonOffsetFactor: -4,
    polygonOffsetUnits: -4,
    fog: true,
  });
  const blobGeo = new THREE.PlaneGeometry(2.9, 6.8).rotateX(-Math.PI / 2);
  const numberTexture = new THREE.CanvasTexture(numberAtlas(NUMBERS));
  numberTexture.colorSpace = THREE.SRGBColorSpace;
  numberTexture.anisotropy = Math.min(8, maxAniso);
  const numberMat = new THREE.MeshBasicMaterial({
    map: numberTexture,
    transparent: true,
    alphaTest: 0.35,
    side: THREE.DoubleSide,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
  });
  const helmetMats: THREE.MeshPhysicalMaterial[] = [];
  const wheelRigDisposables: WheelRig[] = [];

  const slots = Array.from({ length: opts.maxCars }, () => {
    const car = assembleCar({ ...shared, body: geos[0].body, carbon: oppCarbonWithHalo }, mats, cfg.shadows);
    car.haloMesh.visible = false; // already merged into oppCarbonWithHalo (-6 draw calls)
    car.body.material = liveryMats[0];
    // Opponent body + ground AO blob already provide the complete shadow footprint; skip secondary carbon shadow pass
    for (const child of car.group.children) {
      if (child !== car.body) child.castShadow = false;
    }
    // Opponents skip inner brake ducts (-24 draw calls) and hide cold brake discs
    const rigs = buildWheelRigs(sharedFrontSets, sharedRearSets, mats, LIVERIES[0].ring, false, false);
    for (const r of rigs) {
      car.group.add(r.upright);
      wheelRigDisposables.push(r);
    }
    car.wheels = rigs;
    const blob = new THREE.Mesh(blobGeo, blobMat);
    blob.position.set(0, 0.03, 0.25);
    car.group.add(blob);
    const helmetMat = new THREE.MeshPhysicalMaterial({ vertexColors: true, roughness: 0.25, metalness: 0.12, clearcoat: 1, clearcoatRoughness: 0.05 });
    helmetMats.push(helmetMat);
    const helmet = new THREE.Mesh(shared.helmet!, helmetMat);
    helmet.castShadow = false;
    car.group.add(helmet);
    const plateMesh = new THREE.Mesh(buildMergedNumberPlates(), numberMat);
    car.group.add(plateMesh);
    car.group.visible = false;
    car.group.frustumCulled = true;
    scene.add(car.group);
    return { ...car, helmet, helmetMat, plateMesh, livery: -1, number: -1 };
  });

  const dress = (slot: (typeof slots)[number], livery: number, number: number) => {
    if (slot.livery !== livery) {
      slot.body.geometry = geos[livery].body;
      slot.body.material = liveryMats[livery];
      slot.livery = livery;
      const ringCol = LIVERIES[livery].ring;
      for (const w of slot.wheels) w.markerMat.color.set(ringCol);
    }
    if (slot.number !== number) {
      slot.number = number;
      const [u0, u1, v0, v1] = numberCell(NUMBERS, number);
      updateMergedPlateUvs(slot.plateMesh.geometry, u0, u1, v0, v1);
    }
    const l = LIVERIES[livery];
    const options = [l.helmet, "#f2f2ef", l.secondary, l.primary];
    slot.helmetMat.color.set(options[number % options.length]);
  };

  // ---- player's car
  const player = buildCarGeometry(LIVERIES[PLAYER_LIVERY], false, true);
  const pMats = playerMaterials(mats, paints[PLAYER_LIVERY]);
  const playerExtBodyMat = bodyMaterial(paints[PLAYER_LIVERY], true);
  const playerCar = assembleCar(player.geo, pMats, cfg.shadows);
  const playerRigs = buildWheelRigs(player.frontWheelSets, player.rearWheelSets, pMats, COMPOUNDS.medium.colour, false, true);
  for (const r of playerRigs) {
    playerCar.group.add(r.upright);
    wheelRigDisposables.push(r);
  }
  playerCar.wheels = playerRigs;
  const playerBlob = new THREE.Mesh(blobGeo, blobMat);
  playerBlob.position.set(0, 0.03, 0.25);
  playerCar.group.add(playerBlob);
  const playerHelmetMat = new THREE.MeshPhysicalMaterial({ color: LIVERIES[PLAYER_LIVERY].helmet, vertexColors: true, roughness: 0.24, metalness: 0.14, clearcoat: 1, clearcoatRoughness: 0.05 });
  const playerHelmet = new THREE.Mesh(player.geo.helmet!, playerHelmetMat);
  playerHelmet.castShadow = false;
  playerHelmet.visible = false;
  playerCar.group.add(playerHelmet);
  const wheel = buildSteeringWheel();
  playerCar.group.add(wheel.group);
  scene.add(playerCar.group);

  // ---- particle & surface effects
  const effects = createEffects(track, cfg.worldQuality);
  scene.add(effects.group);

  // ---- camera, dedicated tight-frustum cockpit camera & cost-aware post-processing
  const camera = new THREE.PerspectiveCamera(76, 1, 0.11, 1150);
  const cockpitCamera = new THREE.PerspectiveCamera(76, 1, 0.05, 4.5);
  const cockpitCamPos = new THREE.Vector3();
  const cockpitCamQuat = new THREE.Quaternion();
  let lastFov = 76;
  let lastAspect = 1;

  const maxSamples = renderer.capabilities.maxSamples || 0;
  let composer: EffectComposer | null = null;
  const bloom = new UnrealBloomPass(new THREE.Vector2(2, 2), 0.3, 0.38, 1.12);
  const fx = new ShaderPass(speedFx);
  const renderPass = new RenderPass(scene, camera);
  const outputPass = new OutputPass();

  const rebuildComposer = (w: number, h: number) => {
    composer?.dispose();
    composer = null;
    if (quality === "low") return;
    const samples = Math.min(cfg.samples, maxSamples);
    const rt = new THREE.WebGLRenderTarget(Math.max(2, Math.round(w * dpr)), Math.max(2, Math.round(h * dpr)), {
      type: THREE.HalfFloatType,
      samples,
    });
    composer = new EffectComposer(renderer, rt);
    composer.setPixelRatio(dpr);
    composer.setSize(Math.max(2, w), Math.max(2, h));
    bloom.setSize(Math.max(2, w >> 1), Math.max(2, h >> 1));
    bloom.enabled = cfg.bloom;
    bloom.strength = cfg.bloom ? 0.3 : 0;
    composer.addPass(renderPass);
    composer.addPass(bloom);
    composer.addPass(fx);
    composer.addPass(outputPass);
  };
  rebuildComposer(Math.max(2, canvas.clientWidth || 640), Math.max(2, canvas.clientHeight || 480));

  // ---- TV broadcast camera positions (rebuilt whenever circuit changes)
  let tvPoints: THREE.Vector3[] = [];
  let tvS: number[] = [];
  const rebuildTvPoints = () => {
    tvPoints = [];
    tvS = [];
    const tpInit: TrackPoint = { s: 0, x: 0, y: 0, z: 0, tx: 0, tz: 0, rx: 0, rz: 0, curv: 0 };
    const countTv = Math.max(6, Math.floor(track.length / 260));
    for (let i = 0; i < countTv; i++) {
      const s = i * 260 + 80;
      track.into(s, tpInit);
      const side = tpInit.curv >= 0 ? -1 : 1;
      tvS.push(s);
      tvPoints.push(new THREE.Vector3(tpInit.x + tpInit.rx * side * 16.5, tpInit.y + 4.4, tpInit.z + tpInit.rz * side * 16.5));
    }
  };
  rebuildTvPoints();

  // ---- race, weather, replay & pre-allocated scratch
  const audio = createRaceAudio();
  const replayBuf = createReplayBuffer();
  let race: Race = createRace(opts.seed ?? 7, opts.maxCars, track);
  let weatherCondition: WeatherCondition = opts.weather ?? "dry";
  let timeOfDay: TimeOfDay = opts.timeOfDay ?? "day";
  let weatherMode: WeatherMode = timeOfDay === "night" ? "night" : timeOfDay === "golden_hour" ? "sunset" : weatherCondition === "light_rain" || weatherCondition === "heavy_rain" ? "rain" : "day";
  race.vehicle.weatherCondition = weatherCondition;
  race.vehicle.timeOfDay = timeOfDay;
  race.vehicle.weather = weatherMode;
  const initW = weatherTargets(weatherCondition, 0);
  race.vehicle.wetness = initW.wetness;
  race.vehicle.rainIntensity = initW.rain;
  if (opts.compound) {
    race.vehicle.compound = opts.compound;
    race.vehicle.nextCompound = opts.compound;
  }

  const input: Input = { throttle: 0, brake: 0, steer: 0, boost: false, manual: false };
  let cameraMode: CameraMode = "cockpit";
  let prevLiveCamera: CameraMode = "cockpit";
  let replaying = false;
  let replayCursor = 0;
  let replaySpeed = 0.5;
  let replayAccum = 0;
  let simAccum = 0;

  // Fixed-timestep interpolation snapshots (zero allocations!)
  const makeSnap = (): InterpState => ({
    t: race.t,
    s: race.player.s,
    d: race.player.d,
    v: race.player.v,
    a: race.player.a,
    yaw: race.player.yaw,
    steer: race.player.steer,
    boost: race.player.boost,
    kerb: race.player.kerb,
    pitch: race.vehicle.pitch,
    roll: race.vehicle.roll,
    drsOpen: race.vehicle.drsOpen,
    sparks: race.vehicle.sparks,
    impactEnergy: race.vehicle.impactEnergy,
    wheelSpinF: race.vehicle.wheelSpin[0],
    wheelSpinR: race.vehicle.wheelSpin[1],
    susp0: race.vehicle.susp[0],
    susp1: race.vehicle.susp[1],
    susp2: race.vehicle.susp[2],
    susp3: race.vehicle.susp[3],
    cars: Array.from({ length: opts.maxCars }, () => ({
      active: false,
      s: 0,
      d: 0,
      yaw: 0,
      a: 0,
      steer: 0,
      wheelSpin: 0,
      brakeGlow: 0,
      drs: 0,
      livery: 0,
      number: 0,
    })),
  });
  let prevSnap = makeSnap();
  let currSnap = makeSnap();

  const captureSnap = (dst: InterpState) => {
    const p = race.player;
    const v = race.vehicle;
    dst.t = race.t;
    dst.s = p.s;
    dst.d = p.d;
    dst.v = p.v;
    dst.a = p.a;
    dst.yaw = p.yaw;
    dst.steer = p.steer;
    dst.boost = p.boost;
    dst.kerb = p.kerb;
    dst.pitch = v.pitch;
    dst.roll = v.roll;
    dst.drsOpen = v.drsOpen;
    dst.sparks = v.sparks;
    dst.impactEnergy = v.impactEnergy;
    dst.wheelSpinF = v.wheelSpin[0];
    dst.wheelSpinR = v.wheelSpin[1];
    dst.susp0 = v.susp[0];
    dst.susp1 = v.susp[1];
    dst.susp2 = v.susp[2];
    dst.susp3 = v.susp[3];
    for (let i = 0; i < dst.cars.length; i++) {
      const c = race.cars[i];
      const o = dst.cars[i];
      if (!c || !c.active) {
        o.active = false;
        continue;
      }
      o.active = true;
      o.s = c.s;
      o.d = c.d;
      o.yaw = c.yaw;
      o.a = c.a;
      o.steer = c.steer;
      o.wheelSpin = c.wheelSpin;
      o.brakeGlow = c.brakeGlow;
      o.drs = c.drs;
      o.livery = c.livery;
      o.number = c.number;
    }
  };
  captureSnap(prevSnap);
  captureSnap(currSnap);

  const tp: TrackPoint = { s: 0, x: 0, y: 0, z: 0, tx: 0, tz: 0, rx: 0, rz: 0, curv: 0 };
  const tp2: TrackPoint = { ...tp };
  const camWorld = new THREE.Vector3();
  const chaseLookTarget = new THREE.Vector3();
  // Car-local 2nd-order critically damped spring states for chase camera (zero world-space velocity lag!)
  let chaseInit = false;
  let chaseBack = 6.6;
  let chaseBackVel = 0;
  let chaseLat = 0;
  let chaseLatVel = 0;
  let chaseHeight = 2.24;
  let chaseHeightVel = 0;
  let chaseHeading = 0;
  let chaseHeadingVel = 0;
  let chaseFovVal = 64;
  let chaseFovVel = 0;
  const resetChaseSprings = () => {
    chaseInit = false;
    chaseBackVel = 0;
    chaseLatVel = 0;
    chaseHeightVel = 0;
    chaseHeadingVel = 0;
    chaseFovVel = 0;
  };
  const yawOf = (p: TrackPoint) => Math.atan2(-p.tx, -p.tz);
  let gear = 5;
  let aspect = 1;

  // Cockpit MSAA overlay management: Halo + Steering Wheel render crisp above post-FX in cockpit view
  const attachCamera = (mode: CameraMode) => {
    cameraMode = mode;
    const isCockpit = mode === "cockpit";
    const isOnCar = isCockpit || mode === "tcam";
    playerHelmet.visible = !isCockpit;
    playerCar.body.material = isOnCar ? pMats.body : playerExtBodyMat;
    audio.setPerspective(!isCockpit);

    if (isCockpit) {
      if (playerCar.haloMesh.parent !== cockpitRig) cockpitRig.add(playerCar.haloMesh);
      if (wheel.group.parent !== cockpitRig) cockpitRig.add(wheel.group);
    } else {
      if (playerCar.haloMesh.parent !== playerCar.group) playerCar.group.add(playerCar.haloMesh);
      if (wheel.group.parent !== playerCar.group) playerCar.group.add(wheel.group);
    }

    if (isOnCar) {
      if (camera.parent !== playerCar.group) {
        scene.remove(camera);
        playerCar.group.add(camera);
      }
    } else {
      if (camera.parent !== scene) {
        playerCar.group.remove(camera);
        scene.add(camera);
        chaseInit = false;
      }
    }
  };
  camera.position.copy(EYE);
  attachCamera("cockpit");

  const place = (group: THREE.Object3D, s: number, d: number, yawExtra: number, pitchExtra: number, roll: number, lift = 0) => {
    track.into(s, tp);
    track.into(s + 3, tp2);
    const slope = Math.atan2(tp2.y - tp.y, 3);
    group.position.set(tp.x + tp.rx * d, tp.y + lift, tp.z + tp.rz * d);
    group.rotation.set(slope + pitchExtra, yawOf(tp) + yawExtra, roll, "YXZ");
  };

  const applyWheelRigs = (
    rigs: WheelRig[],
    spinF: number,
    spinR: number,
    steer: number,
    s0: number,
    s1: number,
    s2: number,
    s3: number,
    glowF: number,
    glowR: number,
  ) => {
    const steerRad = -steer * 0.34;
    rigs[0].upright.rotation.y = steerRad;
    rigs[1].upright.rotation.y = steerRad;
    rigs[0].upright.position.y = rigs[0].baseY + s0;
    rigs[1].upright.position.y = rigs[1].baseY + s1;
    rigs[2].upright.position.y = rigs[2].baseY + s2;
    rigs[3].upright.position.y = rigs[3].baseY + s3;
    rigs[0].spin.rotation.x = -spinF;
    rigs[1].spin.rotation.x = -spinF;
    rigs[2].spin.rotation.x = -spinR;
    rigs[3].spin.rotation.x = -spinR;
    const showF = glowF > 0.05;
    const showR = glowR > 0.05;
    rigs[0].discMesh.visible = showF;
    rigs[1].discMesh.visible = showF;
    rigs[2].discMesh.visible = showR;
    rigs[3].discMesh.visible = showR;
    if (showF) {
      rigs[0].brakeMat.emissiveIntensity = glowF * 7.5;
      rigs[1].brakeMat.emissiveIntensity = glowF * 7.5;
    }
    if (showR) {
      rigs[2].brakeMat.emissiveIntensity = glowR * 6.0;
      rigs[3].brakeMat.emissiveIntensity = glowR * 6.0;
    }
  };

  const recordSnapshot = () => {
    const f = replayBuf.nextSlot();
    const p = race.player;
    const v = race.vehicle;
    f.t = race.t;
    f.lap = race.lap;
    f.position = race.position;
    f.s = p.s;
    f.d = p.d;
    f.v = p.v;
    f.a = p.a;
    f.yaw = p.yaw;
    f.steer = p.steer;
    f.pitch = v.pitch;
    f.roll = v.roll;
    f.kerb = p.kerb;
    f.throttle = p.throttle;
    f.brake = p.brake;
    f.drsOpen = v.drsOpen;
    f.wheelSpinF = v.wheelSpin[0];
    f.wheelSpinR = v.wheelSpin[1];
    f.susp0 = v.susp[0];
    f.susp1 = v.susp[1];
    f.susp2 = v.susp[2];
    f.susp3 = v.susp[3];
    f.brakeGlowF = (v.brakeGlow[0] + v.brakeGlow[1]) * 0.5;
    f.brakeGlowR = (v.brakeGlow[2] + v.brakeGlow[3]) * 0.5;
    f.sparks = v.sparks;
    f.impactEnergy = v.impactEnergy;
    for (let i = 0; i < f.cars.length; i++) {
      const dst = f.cars[i];
      const src = race.cars[i];
      if (!src || !src.active) {
        dst.active = false;
        continue;
      }
      dst.active = true;
      dst.livery = src.livery;
      dst.number = src.number;
      dst.s = src.s;
      dst.d = src.d;
      dst.v = src.v;
      dst.a = src.a;
      dst.yaw = src.yaw;
      dst.steer = src.steer;
      dst.wheelSpin = src.wheelSpin;
      dst.brakeGlow = src.brakeGlow;
      dst.drs = src.drs;
      dst.plankSparks = src.plankSparks;
      dst.inPit = src.inPit;
    }
  };

  let shadowFrameCounter = 0;
  const shouldUseComposer = () => {
    if (!composer || quality === "low") return false;
    if (cfg.useComposerInDryDay) return true;
    // Steady mode-based switching (never toggles mid-frame on transient sparks to avoid pipeline stalls)
    return timeOfDay !== "day" || race.vehicle.rainIntensity > 0.05;
  };

  const draw = () => {
    renderer.info.reset();
    if (cfg.shadows) {
      shadowFrameCounter++;
      if (shadowFrameCounter >= cfg.shadowEveryN) {
        shadowFrameCounter = 0;
        renderer.shadowMap.needsUpdate = true;
      }
    }
    const useComp = shouldUseComposer();
    if (useComp && composer) {
      // Constant bloom pass topology (never toggle bloom.enabled mid-race to avoid pipeline stalls);
      // scale bloom strength smoothly with lighting & sparks instead.
      const bloomBoost = timeOfDay === "night" ? 0.34 : timeOfDay === "golden_hour" ? 0.28 : 0.14;
      bloom.strength = cfg.bloom ? bloomBoost + race.vehicle.sparks * 0.22 + race.vehicle.brakeGlow[0] * 0.12 : 0;
      composer.render();
    } else {
      renderer.render(scene, camera);
    }
    // Render crisp Halo + Steering Wheel in native hardware MSAA using a dedicated tight-frustum
    // cockpit camera (near 0.05..far 4.5) for maximum near-field depth precision and zero post-FX blur.
    if (cameraMode === "cockpit") {
      playerCar.group.updateMatrixWorld(false);
      camera.updateMatrixWorld(false);
      camera.getWorldPosition(cockpitCamPos);
      camera.getWorldQuaternion(cockpitCamQuat);
      cockpitCamera.position.copy(cockpitCamPos);
      cockpitCamera.quaternion.copy(cockpitCamQuat);
      if (Math.abs(cockpitCamera.fov - camera.fov) > 0.01 || Math.abs(cockpitCamera.aspect - camera.aspect) > 1e-4) {
        cockpitCamera.fov = camera.fov;
        cockpitCamera.aspect = camera.aspect;
        cockpitCamera.updateProjectionMatrix();
      }
      cockpitRig.position.copy(playerCar.group.position);
      cockpitRig.rotation.copy(playerCar.group.rotation);
      const prevAuto = renderer.autoClear;
      renderer.autoClear = false;
      renderer.clearDepth();
      renderer.render(cockpitScene, cockpitCamera);
      renderer.autoClear = prevAuto;
    }
  };

  const update = (dt: number, alpha: number, replayFrame: ReplayFrame | null = null) => {
    const wet = race.vehicle.wetness > 0.25;
    const t = replayFrame ? replayFrame.t : prevSnap.t + (currSnap.t - prevSnap.t) * alpha;
    const blink = Math.floor(t * 6) % 2 === 0;

    // 1. Place opponent cars (smoothly interpolated between fixed physics steps!)
    if (replayFrame) {
      for (let i = 0; i < slots.length; i++) {
        const slot = slots[i];
        const snap = replayFrame.cars[i];
        if (!snap || !snap.active) {
          slot.group.visible = false;
          continue;
        }
        slot.group.visible = true;
        dress(slot, snap.livery, snap.number);
        place(slot.group, snap.s, snap.d, snap.yaw, clamp(snap.a * 0.0006, -0.028, 0.015), 0);
        applyWheelRigs(slot.wheels, snap.wheelSpin, snap.wheelSpin, snap.steer, 0, 0, 0, 0, snap.brakeGlow, snap.brakeGlow * 0.7);
        slot.drsFlap.rotation.x = snap.drs * 0.56;
        slot.rainLightMat.emissiveIntensity = wet || snap.a < -8 ? (blink ? 7.5 : 1.0) : 0.6;
      }
    } else {
      for (let i = 0; i < slots.length; i++) {
        const c1 = currSnap.cars[i];
        const c0 = prevSnap.cars[i];
        const slot = slots[i];
        if (!c1 || !c1.active) {
          slot.group.visible = false;
          continue;
        }
        slot.group.visible = true;
        dress(slot, c1.livery, c1.number);
        const canLerp = c0 && c0.active && c0.number === c1.number;
        const cs = canLerp ? lerpWrappedS(c0.s, c1.s, alpha, track.length) : c1.s;
        const cd = canLerp ? c0.d + (c1.d - c0.d) * alpha : c1.d;
        const cyaw = canLerp ? c0.yaw + (c1.yaw - c0.yaw) * alpha : c1.yaw;
        const ca = canLerp ? c0.a + (c1.a - c0.a) * alpha : c1.a;
        const csteer = canLerp ? c0.steer + (c1.steer - c0.steer) * alpha : c1.steer;
        const cspin = canLerp ? c0.wheelSpin + (c1.wheelSpin - c0.wheelSpin) * alpha : c1.wheelSpin;
        place(slot.group, cs, cd, cyaw, clamp(ca * 0.0006, -0.028, 0.015), 0);
        applyWheelRigs(slot.wheels, cspin, cspin, csteer, 0, 0, 0, 0, c1.brakeGlow, c1.brakeGlow * 0.7);
        slot.drsFlap.rotation.x = c1.drs * 0.56;
        slot.rainLightMat.emissiveIntensity = wet || ca < -8 ? (blink ? 7.5 : 1.0) : 0.6;
      }
    }

    // 2. Player car kinematics (every channel interpolated between 120 Hz fixed physics steps)
    const v = race.vehicle;
    const ps = replayFrame ? replayFrame.s : lerpWrappedS(prevSnap.s, currSnap.s, alpha, track.length);
    const pd = replayFrame ? replayFrame.d : prevSnap.d + (currSnap.d - prevSnap.d) * alpha;
    const pv = replayFrame ? replayFrame.v : prevSnap.v + (currSnap.v - prevSnap.v) * alpha;
    const pa = replayFrame ? replayFrame.a : prevSnap.a + (currSnap.a - prevSnap.a) * alpha;
    const pyaw = replayFrame ? replayFrame.yaw : prevSnap.yaw + (currSnap.yaw - prevSnap.yaw) * alpha;
    const psteer = replayFrame ? replayFrame.steer : prevSnap.steer + (currSnap.steer - prevSnap.steer) * alpha;
    const pboost = replayFrame ? 0 : prevSnap.boost + (currSnap.boost - prevSnap.boost) * alpha;
    const pkerb = replayFrame ? replayFrame.kerb : prevSnap.kerb + (currSnap.kerb - prevSnap.kerb) * alpha;
    const pPitch = replayFrame ? replayFrame.pitch : prevSnap.pitch + (currSnap.pitch - prevSnap.pitch) * alpha;
    const pRoll = replayFrame ? replayFrame.roll : prevSnap.roll + (currSnap.roll - prevSnap.roll) * alpha;
    const pDrs = replayFrame ? replayFrame.drsOpen : prevSnap.drsOpen + (currSnap.drsOpen - prevSnap.drsOpen) * alpha;
    const pSparks = replayFrame ? replayFrame.sparks : prevSnap.sparks + (currSnap.sparks - prevSnap.sparks) * alpha;
    const pImpact = replayFrame ? replayFrame.impactEnergy : prevSnap.impactEnergy + (currSnap.impactEnergy - prevSnap.impactEnergy) * alpha;

    const s0 = replayFrame ? replayFrame.susp0 : prevSnap.susp0 + (currSnap.susp0 - prevSnap.susp0) * alpha;
    const s1 = replayFrame ? replayFrame.susp1 : prevSnap.susp1 + (currSnap.susp1 - prevSnap.susp1) * alpha;
    const s2 = replayFrame ? replayFrame.susp2 : prevSnap.susp2 + (currSnap.susp2 - prevSnap.susp2) * alpha;
    const s3 = replayFrame ? replayFrame.susp3 : prevSnap.susp3 + (currSnap.susp3 - prevSnap.susp3) * alpha;

    const speed = clamp(pv / 85, 0, 1);
    const aLat = pv * pv * track.into(ps, tp).curv;
    const lean = clamp(aLat / 42, -1, 1);
    // Band-limited road & kerb motion (< 20 rad/s, strictly below 60 Hz Nyquist to eliminate aliased micro-judder)
    const suspHeave = (s0 + s1 + s2 + s3) * 0.12;
    const kerbWave = pkerb > 0.08 ? Math.sin(t * 20) * pkerb : 0;
    const smoothRoad = speed * 0.0005 * Math.sin(t * 11.5);
    place(
      playerCar.group,
      ps,
      pd,
      pyaw,
      pPitch + kerbWave * 0.0018,
      pRoll + lean * -0.01 + kerbWave * 0.0016,
      smoothRoad + suspHeave * 0.22 + kerbWave * 0.0032,
    );

    if (replayFrame) {
      applyWheelRigs(
        playerCar.wheels,
        replayFrame.wheelSpinF,
        replayFrame.wheelSpinR,
        psteer,
        s0,
        s1,
        s2,
        s3,
        replayFrame.brakeGlowF,
        replayFrame.brakeGlowR,
      );
    } else {
      applyWheelRigs(
        playerCar.wheels,
        prevSnap.wheelSpinF + (currSnap.wheelSpinF - prevSnap.wheelSpinF) * alpha,
        prevSnap.wheelSpinR + (currSnap.wheelSpinR - prevSnap.wheelSpinR) * alpha,
        psteer,
        s0,
        s1,
        s2,
        s3,
        (v.brakeGlow[0] + v.brakeGlow[1]) * 0.5,
        (v.brakeGlow[2] + v.brakeGlow[3]) * 0.5,
      );
    }
    playerCar.drsFlap.rotation.x = pDrs * 0.56;
    playerCar.rainLightMat.emissiveIntensity = wet || v.ersHarvesting || pa < -9 ? (blink ? 8.0 : 1.0) : 0.7;
    playerHelmet.rotation.y = -psteer * 0.26;
    wheel.steer(-psteer * 1.15);

    // 3. Camera positioning across all 5 modes (car-local 2nd-order critically damped spring in Chase)
    const brake = clamp(-pa / 40, 0, 1);
    const push = clamp(pa / 18, 0, 1);
    const rumbleAmp = pImpact * 0.01 + (pkerb > 0.15 ? (pkerb - 0.15) * 0.0022 : 0) + pSparks * 0.0006;
    const shakeX = rumbleAmp * Math.sin(t * 16.5);
    const shakeY = rumbleAmp * Math.cos(t * 19.0);
    let nextFov = camera.fov;

    if (cameraMode === "cockpit") {
      camera.position.set(EYE.x - lean * 0.036 + shakeX * 0.6, EYE.y - brake * 0.01 + push * 0.004 + shakeY * 0.6, EYE.z - brake * 0.028);
      const ahead = track.into(ps + 26, tp).curv;
      const look = clamp(ahead * 70, -0.1, 0.1) + psteer * 0.04;
      camera.rotation.set(-brake * 0.022 + push * 0.011 - 0.085, -look, lean * 0.022, "YXZ");
      const hFov = (92 + speed * 3.5 + pboost * 3 + pDrs * 2) * (Math.PI / 180);
      const vFov = 2 * Math.atan(Math.tan(hFov / 2) / aspect);
      nextFov = clamp((vFov * 180) / Math.PI, 62, 86);
    } else if (cameraMode === "tcam") {
      camera.position.set(-lean * 0.02 + shakeX * 0.45, 1.36 + shakeY * 0.45, 0.42);
      const ahead = track.into(ps + 30, tp).curv;
      camera.rotation.set(-0.13 - brake * 0.015, -clamp(ahead * 50, -0.07, 0.07), lean * 0.016, "YXZ");
      const hFov = (86 + speed * 3 + pboost * 2.5) * (Math.PI / 180);
      const vFov = 2 * Math.atan(Math.tan(hFov / 2) / aspect);
      nextFov = clamp((vFov * 180) / Math.PI, 58, 80);
    } else if (cameraMode === "chase") {
      track.into(ps, tp);
      const px = tp.x + tp.rx * pd;
      const py = tp.y;
      const pz = tp.z + tp.rz * pd;
      const targetHeading = Math.atan2(tp.tx, tp.tz) + pyaw * 0.35;
      const targetBack = 6.45 + speed * 1.05 + pboost * 0.35 - brake * 0.35;
      const targetLat = -lean * 0.85;
      const targetHeight = 2.22 + speed * 0.14;
      const targetFov = clamp(62 + speed * 7 + pboost * 3.8, 58, 76);

      if (!chaseInit || dt <= 0) {
        chaseHeading = targetHeading;
        chaseBack = targetBack;
        chaseLat = targetLat;
        chaseHeight = targetHeight;
        chaseFovVal = targetFov;
        chaseHeadingVel = chaseBackVel = chaseLatVel = chaseHeightVel = chaseFovVel = 0;
        chaseInit = true;
      } else {
        // Anchor directly to exact interpolated car pose; run 2nd-order critically damped springs
        // ONLY on bounded car-local offsets so world-space velocity never causes lag or frame-to-frame judder!
        const sHead = smoothDampAngle(chaseHeading, targetHeading, chaseHeadingVel, 0.14, dt);
        chaseHeading = sHead.value;
        chaseHeadingVel = sHead.velocity;
        const sBack = smoothDamp(chaseBack, targetBack, chaseBackVel, 0.22, dt);
        chaseBack = sBack.value;
        chaseBackVel = sBack.velocity;
        const sLat = smoothDamp(chaseLat, targetLat, chaseLatVel, 0.18, dt);
        chaseLat = sLat.value;
        chaseLatVel = sLat.velocity;
        const sH = smoothDamp(chaseHeight, targetHeight, chaseHeightVel, 0.22, dt);
        chaseHeight = sH.value;
        chaseHeightVel = sH.velocity;
        const sF = smoothDamp(chaseFovVal, targetFov, chaseFovVel, 0.2, dt);
        chaseFovVal = sF.value;
        chaseFovVel = sF.velocity;
      }

      const fxDir = Math.sin(chaseHeading);
      const fzDir = Math.cos(chaseHeading);
      const rxDir = -fzDir;
      const rzDir = fxDir;
      camera.position.set(
        px - fxDir * chaseBack + rxDir * chaseLat + shakeX * 0.5,
        py + chaseHeight + shakeY * 0.4,
        pz - fzDir * chaseBack + rzDir * chaseLat,
      );
      chaseLookTarget.set(px + fxDir * 9.0, py + 0.92, pz + fzDir * 9.0);
      camera.lookAt(chaseLookTarget);
      nextFov = chaseFovVal;
    } else if (cameraMode === "tv") {
      track.into(ps, tp);
      const px = tp.x + tp.rx * pd;
      const py = tp.y;
      const pz = tp.z + tp.rz * pd;
      let bestIdx = 0;
      let bestDist = Infinity;
      for (let i = 0; i < tvS.length; i++) {
        let ds = tvS[i] - ps;
        if (ds > track.length * 0.5) ds -= track.length;
        else if (ds < -track.length * 0.5) ds += track.length;
        const score = Math.abs(ds - 35);
        if (score < bestDist) {
          bestDist = score;
          bestIdx = i;
        }
      }
      camera.position.copy(tvPoints[bestIdx]);
      chaseLookTarget.set(px, py + 0.7, pz);
      camera.lookAt(chaseLookTarget);
      const dCam = camera.position.distanceTo(chaseLookTarget);
      nextFov = clamp(54 - dCam * 0.24, 24, 52);
    } else {
      track.into(ps, tp);
      const px = tp.x + tp.rx * pd;
      const py = tp.y;
      const pz = tp.z + tp.rz * pd;
      const ang = t * 0.18;
      camera.position.set(px + Math.cos(ang) * 32 - tp.tx * 10, py + 26, pz + Math.sin(ang) * 32 - tp.tz * 10);
      chaseLookTarget.set(px + tp.tx * 8, py + 0.6, pz + tp.tz * 8);
      camera.lookAt(chaseLookTarget);
      nextFov = 46;
    }

    if (Math.abs(nextFov - lastFov) > 0.025 || Math.abs(aspect - lastAspect) > 1e-4) {
      camera.fov = nextFov;
      camera.aspect = aspect;
      camera.updateProjectionMatrix();
      lastFov = nextFov;
      lastAspect = aspect;
    }

    // 4. Horizon followers, texel-snapped sun shadow, night stadium pool light, flags & GPU effects
    camera.getWorldPosition(camWorld);
    for (const f of world.followers) {
      f.position.x = camWorld.x;
      f.position.z = camWorld.z;
      if (f === world.followers[0]) f.position.y = camWorld.y;
    }
    track.into(ps + 28, tp);
    if (cfg.shadows) {
      shadowAt.set(tp.x, tp.y, tp.z);
      const a = Math.round(shadowAt.dot(lightRight) / shadowTexel) * shadowTexel;
      const b = Math.round(shadowAt.dot(lightUp) / shadowTexel) * shadowTexel;
      const c = shadowAt.dot(world.sunDir);
      shadowAt.copy(lightRight).multiplyScalar(a).addScaledVector(lightUp, b).addScaledVector(world.sunDir, c);
      world.sun.target.position.copy(shadowAt);
      world.sun.position.copy(shadowAt).addScaledVector(world.sunDir, 220);
    }
    if (world.nightLight.intensity > 0) {
      world.nightLight.position.set(tp.x, tp.y + 16, tp.z);
    }

    world.setLiveWetness(v.wetness, v.lineDryness);
    world.tick(t);
    world.setFlag(v.flag, t);
    const fxDt = replayFrame ? dt * replaySpeed : dt;
    if (fxDt > 0) effects.update(race, camWorld, fxDt, timeOfDay, v.rainIntensity, v.wetness, replayFrame);
  };

  // ---- Rolling 120-frame performance tracker (exact FPS, avg ms, p95 ms, 1% low FPS & input latency)
  const FRAME_HIST = 120;
  const frameRing = new Float32Array(FRAME_HIST).fill(16.67);
  const frameSortBuf = new Float32Array(FRAME_HIST);
  let frameRingIdx = 0;
  let frameRingFilled = 0;
  let currentFps = 60;
  let currentAvgMs = 16.67;
  let currentP95Ms = 16.7;
  let currentOnePctLow = 60;
  let pendingInputTs = 0;
  let currentInputLatencyMs = 0;
  let gamepadConnected = false;
  let prevGpShiftUp = false;
  let prevGpShiftDown = false;
  let prevGpCam = false;

  const kmh = () => race.player.v * 3.6;
  let hudAt = 0;
  let wheelAt = 0;
  const hudState: Hud = {
    kmh: 0,
    gear: 1,
    rpm: 5200,
    position: 0,
    lap: 0,
    field: FIELD,
    laps: LAPS,
    boost: false,
    rev: 0,
    throttle: 0,
    brake: 0,
    gLat: 0,
    gLong: 0,
    tower: [],
    lights: 0,
    green: false,
    released: false,
    ers: 0.92,
    ersDeploying: false,
    ersHarvesting: false,
    drsAvailable: false,
    drsOpen: false,
    compound: race.vehicle.compound,
    nextCompound: race.vehicle.nextCompound,
    tyreTemp: 84,
    tyreWear: 0,
    brakeTemp: 240,
    fuelKg: 95,
    damage: 0,
    pitPhase: "none",
    pitStops: 0,
    flag: "green",
    lapTime: 0,
    lastLap: null,
    bestLap: null,
    delta: null,
    warnings: 0,
    penaltySeconds: 0,
    camera: "cockpit",
    weather: weatherMode,
    weatherCondition,
    timeOfDay,
    wetness: race.vehicle.wetness,
    aquaplaning: 0,
    circuitId: track.id,
    circuitName: track.name,
    replaying: false,
    replayProgress: 1,
    replaySpeed: 0.5,
    fps: 60,
    avgMs: 16.7,
    p95Ms: 16.7,
    onePctLowFps: 60,
    inputLatencyMs: 0,
    fpsCap,
    gamepadConnected: false,
    frameHistory: frameRing,
    frameHistoryIdx: 0,
    draws: 0,
    tris: 0,
    dpr,
    qualityPreset: quality,
    brakeBias: 0.58,
    diffLock: 0.55,
    arbFront: 0.5,
    rideHeightMm: 34,
    minimap: { playerX: 0, playerZ: 0, playerHeading: 0, playerInPit: false, playerPos: 6, cars: [] },
  };

  // Zero-allocation object pools for minimap markers & timing tower rows (zero GC churn per HUD emit)
  const MAX_MARKER_POOL = 32;
  const markerPool: MinimapCarMarker[] = Array.from({ length: MAX_MARKER_POOL }, () => ({
    x: 0,
    z: 0,
    heading: 0,
    colour: "#9ca5b4",
    number: 0,
    position: 1,
    gap: 0,
    nearby: false,
    lapping: false,
    inPit: false,
    virtual: false,
  }));
  const minimapMarkers: MinimapCarMarker[] = [];
  const towerPool: TowerRow[] = Array.from({ length: 6 }, () => ({
    position: 1,
    label: "",
    gap: null,
    colour: "#e10600",
    you: false,
  }));
  const towerRows: TowerRow[] = [];
  const activeCarsScratch: Race["cars"][number][] = [];
  const aheadScratch: Race["cars"][number][] = [];
  const behindScratch: Race["cars"][number][] = [];

  const pushMarker = (
    x: number,
    z: number,
    heading: number,
    colour: string,
    number: number,
    position: number,
    gap: number,
    nearby: boolean,
    lapping: boolean,
    inPit: boolean,
    virtual: boolean,
  ) => {
    const idx = minimapMarkers.length;
    if (idx >= MAX_MARKER_POOL) return;
    const m = markerPool[idx];
    m.x = x;
    m.z = z;
    m.heading = heading;
    m.colour = colour;
    m.number = number;
    m.position = position;
    m.gap = gap;
    m.nearby = nearby;
    m.lapping = lapping;
    m.inPit = inPit;
    m.virtual = virtual;
    minimapMarkers.push(m);
  };

  const buildMinimap = (snap: ReplayFrame | null): MinimapSnapshot => {
    const p = race.player;
    const v = race.vehicle;
    const ps = snap ? snap.s : p.s;
    const pd = snap ? snap.d : p.d;
    const pyaw = snap ? snap.yaw : p.yaw;
    const pInPit = !snap && (v.pitPhase === "entering" || v.pitPhase === "stopped" || v.pitPhase === "exiting");
    const pLat = pInPit ? 24 : pd;
    track.into(ps, tp);
    const playerX = tp.x + tp.rx * pLat;
    const playerZ = tp.z + tp.rz * pLat;
    const playerHeading = Math.atan2(tp.tz, tp.tx) - pyaw;

    minimapMarkers.length = 0;

    if (snap) {
      for (let i = 0; i < snap.cars.length; i++) {
        const c = snap.cars[i];
        if (!c.active) continue;
        const cLat = c.inPit ? 24 : c.d;
        track.into(c.s, tp);
        let g = (c.s - ps) % track.length;
        if (g > track.length * 0.5) g -= track.length;
        else if (g < -track.length * 0.5) g += track.length;
        pushMarker(
          tp.x + tp.rx * cLat,
          tp.z + tp.rz * cLat,
          Math.atan2(tp.tz, tp.tx) - c.yaw,
          LIVERIES[c.livery].primary,
          c.number,
          Math.max(1, Math.min(FIELD, snap.position + (g > 0 ? -1 : 1))),
          g,
          Math.abs(g) < 65,
          false,
          c.inPit,
          false,
        );
      }
    } else {
      activeCarsScratch.length = 0;
      aheadScratch.length = 0;
      behindScratch.length = 0;
      for (let i = 0; i < race.cars.length; i++) {
        const c = race.cars[i];
        if (!c.active) continue;
        activeCarsScratch.push(c);
        if (c.g > 0) aheadScratch.push(c);
        else behindScratch.push(c);
      }
      aheadScratch.sort((a, b) => a.g - b.g);
      behindScratch.sort((a, b) => b.g - a.g);

      for (let i = 0; i < activeCarsScratch.length; i++) {
        const c = activeCarsScratch[i];
        const cLat = c.inPit ? 24 : c.d;
        track.into(c.s, tp);
        let pos = race.position;
        if (c.g > 0) {
          const idx = aheadScratch.indexOf(c);
          if (idx >= 0) pos = Math.max(1, race.position - 1 - idx);
        } else {
          const idx = behindScratch.indexOf(c);
          if (idx >= 0) pos = Math.min(FIELD, race.position + 1 + idx);
        }
        pushMarker(
          tp.x + tp.rx * cLat,
          tp.z + tp.rz * cLat,
          Math.atan2(tp.tz, tp.tx) - c.yaw,
          LIVERIES[c.livery].primary,
          c.number,
          pos,
          c.g,
          Math.abs(c.g) < 65,
          (c.role === "slow" && c.g > -15 && c.g < 140) || (c.role === "passMe" && c.g > -110 && c.g < 25),
          c.inPit,
          false,
        );
      }

      const vAhead = race.virtualAhead;
      for (let i = 0; i < vAhead; i++) {
        const vs = wrap(ps + 440 + i * ((track.length * 0.42) / Math.max(1, vAhead)), track.length);
        track.into(vs, tp);
        pushMarker(tp.x, tp.z, Math.atan2(tp.tz, tp.tx), "#9ca5b4", 0, Math.max(1, i + 1), 500, false, false, false, true);
      }
      const vBehind = race.virtualBehind;
      for (let i = 0; i < vBehind; i++) {
        const vs = wrap(ps - 380 - i * ((track.length * 0.44) / Math.max(1, vBehind)), track.length);
        track.into(vs, tp);
        pushMarker(tp.x, tp.z, Math.atan2(tp.tz, tp.tx), "#9ca5b4", 0, Math.min(FIELD, FIELD - i), -500, false, false, false, true);
      }
    }

    hudState.minimap.playerX = playerX;
    hudState.minimap.playerZ = playerZ;
    hudState.minimap.playerHeading = playerHeading;
    hudState.minimap.playerInPit = pInPit;
    hudState.minimap.playerPos = snap ? snap.position : race.position;
    hudState.minimap.cars = minimapMarkers;
    return hudState.minimap;
  };

  const buildTower = (): TowerRow[] => {
    const p = race.player;
    aheadScratch.length = 0;
    behindScratch.length = 0;
    for (let i = 0; i < race.cars.length; i++) {
      const c = race.cars[i];
      if (!c.active) continue;
      if (c.g > 0) aheadScratch.push(c);
      else if (c.g < 0) behindScratch.push(c);
    }
    aheadScratch.sort((a, b) => a.g - b.g);
    behindScratch.sort((a, b) => b.g - a.g);
    towerRows.length = 0;
    const writeCarRow = (c: Race["cars"][number], position: number) => {
      const slot = towerPool[towerRows.length];
      if (!slot) return;
      const metres = Math.abs(c.g) - CAR_LENGTH;
      slot.position = position;
      slot.label = String(c.number);
      slot.gap = Math.abs(c.g) > 380 ? null : Math.max(0, metres) / Math.max(c.g > 0 ? p.v : c.v, 20);
      slot.colour = LIVERIES[c.livery].primary;
      slot.you = false;
      towerRows.push(slot);
    };
    const nA = Math.min(2, aheadScratch.length);
    for (let i = nA - 1; i >= 0; i--) writeCarRow(aheadScratch[i], race.position - 1 - i);
    const youSlot = towerPool[towerRows.length];
    if (youSlot) {
      youSlot.position = race.position;
      youSlot.label = "You";
      youSlot.gap = null;
      youSlot.colour = LIVERIES[PLAYER_LIVERY].secondary;
      youSlot.you = true;
      towerRows.push(youSlot);
    }
    const nB = Math.min(2, behindScratch.length);
    for (let i = 0; i < nB; i++) writeCarRow(behindScratch[i], race.position + 1 + i);
    return towerRows;
  };

  const emit = (now: number, force = false) => {
    if (!force && now - hudAt < 90) return;
    hudAt = now;
    const v = race.vehicle;
    gear = v.assists.manualShift ? v.gear : gearFor(kmh(), gear);
    hudState.kmh = kmh();
    hudState.gear = gear;
    hudState.rpm = v.rpm;
    hudState.position = race.position;
    hudState.lap = race.lap;
    hudState.boost = race.player.boost > 0.5;
    hudState.rev = revFraction(kmh(), gear);
    hudState.throttle = race.player.throttle;
    hudState.brake = race.player.brake;
    const sideways = race.player.v * race.player.v * track.into(race.player.s, tp).curv;
    const cap = race.player.v > 0 ? gripLat(race.player.v) : 0;
    hudState.gLat = (input.manual ? Math.sign(sideways) * Math.min(Math.abs(sideways), cap) : sideways) / 9.81;
    hudState.gLong = race.player.a / 9.81;
    hudState.tower = buildTower();
    hudState.lights = race.lights;
    hudState.green = race.green;
    hudState.released = race.released;
    hudState.ers = v.ers;
    hudState.ersDeploying = v.ersDeploying;
    hudState.ersHarvesting = v.ersHarvesting;
    hudState.drsAvailable = v.drsAvailable;
    hudState.drsOpen = v.drsOpen > 0.5;
    hudState.compound = v.compound;
    hudState.nextCompound = v.nextCompound;
    hudState.tyreTemp = (v.tyreTemp[0] + v.tyreTemp[1] + v.tyreTemp[2] + v.tyreTemp[3]) * 0.25;
    hudState.tyreWear = (v.wear[0] + v.wear[1] + v.wear[2] + v.wear[3]) * 0.25;
    hudState.brakeTemp = Math.max(v.brakeTemp[0], v.brakeTemp[1]);
    hudState.fuelKg = v.fuelKg;
    hudState.damage = v.damage;
    hudState.pitPhase = v.pitPhase;
    hudState.pitStops = v.pitStops;
    hudState.flag = v.flag;
    hudState.lapTime = v.lapTime;
    hudState.lastLap = v.lastLap;
    hudState.bestLap = v.bestLap;
    hudState.delta = v.delta;
    hudState.warnings = v.warnings;
    hudState.penaltySeconds = v.penaltySeconds;
    hudState.camera = cameraMode;
    hudState.weather = weatherMode;
    hudState.weatherCondition = weatherCondition;
    hudState.timeOfDay = timeOfDay;
    hudState.wetness = v.wetness;
    hudState.aquaplaning = v.aquaplaning;
    hudState.circuitId = track.id;
    hudState.circuitName = track.name;
    hudState.replaying = replaying;
    hudState.replayProgress = replayBuf.count > 1 ? replayCursor / (replayBuf.count - 1) : 1;
    hudState.replaySpeed = replaySpeed;
    hudState.fps = currentFps;
    hudState.avgMs = currentAvgMs;
    hudState.p95Ms = currentP95Ms;
    hudState.onePctLowFps = currentOnePctLow;
    hudState.inputLatencyMs = currentInputLatencyMs;
    hudState.fpsCap = fpsCap;
    hudState.gamepadConnected = gamepadConnected;
    hudState.frameHistory = frameRing;
    hudState.frameHistoryIdx = frameRingIdx;
    hudState.draws = renderer.info.render.calls;
    hudState.tris = renderer.info.render.triangles;
    hudState.dpr = dpr;
    hudState.qualityPreset = quality;
    hudState.brakeBias = v.setup.brakeBias;
    hudState.diffLock = v.setup.diffLock;
    hudState.arbFront = v.setup.arbFront;
    hudState.rideHeightMm = Math.round(v.rideHeightR * 1000);
    hudState.minimap = buildMinimap(replaying && replayBuf.count > 1 ? replayBuf.at(replayCursor) : null);
    opts.onHud?.(hudState);
  };

  const drain = () => {
    if (race.events.length === 0) return;
    for (const e of race.events) opts.onEvent?.(e);
    race.events.length = 0;
  };

  const drawWheel = (now: number, force = false) => {
    const interval = cameraMode === "cockpit" ? 140 : 320;
    if (!force && now - wheelAt < interval) return;
    wheelAt = now;
    const v = race.vehicle;
    const spec = COMPOUNDS[v.compound];
    wheel.draw(gear, kmh(), revFraction(kmh(), gear), race.position, race.lap, {
      ers: v.ers,
      drs: v.drsOpen > 0.5,
      drsAvailable: v.drsAvailable,
      compoundShort: spec.short,
      compoundColour: spec.colour,
      tyreTemp: (v.tyreTemp[0] + v.tyreTemp[1] + v.tyreTemp[2] + v.tyreTemp[3]) * 0.25,
      pit: v.pitPhase !== "none",
    });
  };

  // ---- Main loop, performance stats, shader warm-up & Gamepad API polling
  let raf = 0;
  let last = 0;
  let lastRenderAt = 0;
  let litNow = -1;
  let greenNow = false;
  let runs = 0;
  let playing = false;
  let frames = 0;
  let lastCompound: TyreCompound = race.vehicle.compound;

  const adapt = (ms: number) => {
    if (ms > 1 && ms < 250) {
      frameRing[frameRingIdx] = ms;
      frameRingIdx = (frameRingIdx + 1) % FRAME_HIST;
      if (frameRingFilled < FRAME_HIST) frameRingFilled++;
      if (++frames % 15 === 0 && frameRingFilled >= 10) {
        let sum = 0;
        for (let i = 0; i < frameRingFilled; i++) {
          const val = frameRing[i];
          frameSortBuf[i] = val;
          sum += val;
        }
        const avg = sum / frameRingFilled;
        frameSortBuf.subarray(0, frameRingFilled).sort();
        const p95Idx = Math.min(frameRingFilled - 1, Math.floor(frameRingFilled * 0.95));
        const worst = Math.max(1, Math.ceil(frameRingFilled * 0.01));
        let topSum = 0;
        for (let i = frameRingFilled - worst; i < frameRingFilled; i++) topSum += frameSortBuf[i];
        currentAvgMs = Math.round(avg * 10) / 10;
        currentP95Ms = Math.round(frameSortBuf[p95Idx] * 10) / 10;
        currentFps = Math.round(1000 / Math.max(avg, 4));
        currentOnePctLow = Math.round(1000 / Math.max(topSum / worst, 4));
        // Note: never reallocate HalfFloat MSAA render targets mid-race (eliminates 100+ ms DPR-resize hitches).
      }
    }
  };

  /** Pre-compile all world, opponent, brake-disc, particle, and cockpit shaders before green lights. */
  const warmUpShaders = async () => {
    const firstSlot = slots[0];
    const prevSlotVis = firstSlot ? firstSlot.group.visible : false;
    const prevDiscVis = playerCar.wheels[0]?.discMesh.visible ?? false;
    if (firstSlot) firstSlot.group.visible = true;
    if (playerCar.wheels[0]) playerCar.wheels[0].discMesh.visible = true;
    try {
      const rAny = renderer as THREE.WebGLRenderer & {
        compileAsync?: (s: THREE.Object3D, c: THREE.Camera) => Promise<THREE.Object3D>;
      };
      if (typeof rAny.compileAsync === "function") {
        await rAny.compileAsync(scene, camera);
        await rAny.compileAsync(cockpitScene, cockpitCamera);
      } else {
        renderer.compile(scene, camera);
        renderer.compile(cockpitScene, cockpitCamera);
      }
    } catch {
      /* safe fallback on headless or partial WebGL drivers */
    } finally {
      if (firstSlot) firstSlot.group.visible = prevSlotVis;
      if (playerCar.wheels[0]) playerCar.wheels[0].discMesh.visible = prevDiscVis;
    }
  };

  /** Poll connected standard Gamepad / steering wheel right before the fixed step (zero extra latency). */
  const pollGamepad = (now: number) => {
    if (typeof navigator === "undefined" || typeof navigator.getGamepads !== "function") {
      gamepadConnected = false;
      return;
    }
    const pads = navigator.getGamepads();
    let pad: Gamepad | null = null;
    for (let i = 0; i < pads.length; i++) {
      if (pads[i] && pads[i]!.connected) {
        pad = pads[i];
        break;
      }
    }
    gamepadConnected = pad !== null;
    if (!pad) return;

    const steerAxis = applyDeadzoneCurve(pad.axes[0] ?? 0, 0.08, 1.45);
    const gasBtn = pad.buttons[7]?.value ?? 0;
    const brakeBtn = pad.buttons[6]?.value ?? 0;
    const boostBtn = Boolean(pad.buttons[0]?.pressed || pad.buttons[2]?.pressed);
    const shiftUp = Boolean(pad.buttons[5]?.pressed);
    const shiftDown = Boolean(pad.buttons[4]?.pressed);
    const camBtn = Boolean(pad.buttons[3]?.pressed);

    const anyDrive = Math.abs(steerAxis) > 0.02 || gasBtn > 0.05 || brakeBtn > 0.05 || boostBtn;
    if (anyDrive) {
      if (!input.manual) input.manual = true;
      input.steer = steerAxis;
      input.throttle = gasBtn > 0.04 ? gasBtn : 0;
      input.brake = brakeBtn > 0.04 ? brakeBtn : 0;
      input.boost = boostBtn;
      if (pendingInputTs === 0) pendingInputTs = now;
    }
    if (shiftUp && !prevGpShiftUp) input.shiftUp = true;
    if (shiftDown && !prevGpShiftDown) input.shiftDown = true;
    if (camBtn && !prevGpCam) self.cycleCamera();
    prevGpShiftUp = shiftUp;
    prevGpShiftDown = shiftDown;
    prevGpCam = camBtn;
  };

  const syncLights = () => {
    if (race.lights === litNow && race.green === greenNow) return;
    litNow = race.lights;
    greenNow = race.green;
    world.setStartLights(litNow, greenNow);
  };

  const syncCompoundColour = () => {
    if (race.vehicle.compound === lastCompound) return;
    lastCompound = race.vehicle.compound;
    const hex = COMPOUNDS[lastCompound].colour;
    for (const w of playerCar.wheels) w.markerMat.color.set(hex);
  };
  {
    const hex = COMPOUNDS[lastCompound].colour;
    for (const w of playerCar.wheels) w.markerMat.color.set(hex);
  }

  const applyLightingResult = (res: { fogColour: THREE.Color; fogNear: number; fogFar: number; exposure: number; envIntensity: number }) => {
    fog.color.copy(res.fogColour);
    fog.near = res.fogNear;
    fog.far = res.fogFar;
    renderer.toneMappingExposure = res.exposure;
    scene.environmentIntensity = res.envIntensity;
    cockpitScene.environmentIntensity = res.envIntensity;
    const prevEnv = envTarget;
    envTarget = rebuildEnv();
    scene.environment = envTarget.texture;
    cockpitScene.environment = envTarget.texture;
    prevEnv.dispose();
    configureSunShadow();
  };

  // Apply initial weather & time-of-day if non-default
  if (weatherCondition !== "dry" || timeOfDay !== "day") {
    const res = await world.setConditions(weatherCondition, timeOfDay, race.vehicle.wetness);
    applyLightingResult(res);
  }

  const benchCamPos = new THREE.Vector3();
  const benchProj = new THREE.Vector3();
  let benchRecording = false;
  let benchFrames: {
    t: number;
    frameMs: number;
    simSteps: number;
    alpha: number;
    cameraMode: CameraMode;
    carX: number;
    carY: number;
    carZ: number;
    camX: number;
    camY: number;
    camZ: number;
    carScreenX: number;
    carScreenY: number;
    speedKmh: number;
    steer: number;
    renderedWheelYaw: number;
    draws: number;
    tris: number;
    geoms: number;
    textures: number;
    dpr: number;
  }[] = [];

  const recordBenchFrame = (now: number, frameMs: number, simSteps: number, alpha: number) => {
    if (!benchRecording) return;
    camera.updateMatrixWorld();
    camera.getWorldPosition(benchCamPos);
    benchProj.copy(playerCar.group.position);
    benchProj.y += 0.55;
    benchProj.project(camera);
    const w = canvas.clientWidth || canvas.width / Math.max(1, dpr);
    const h = canvas.clientHeight || canvas.height / Math.max(1, dpr);
    benchFrames.push({
      t: now,
      frameMs,
      simSteps,
      alpha,
      cameraMode,
      carX: playerCar.group.position.x,
      carY: playerCar.group.position.y,
      carZ: playerCar.group.position.z,
      camX: benchCamPos.x,
      camY: benchCamPos.y,
      camZ: benchCamPos.z,
      carScreenX: (benchProj.x * 0.5 + 0.5) * w,
      carScreenY: (-benchProj.y * 0.5 + 0.5) * h,
      speedKmh: race.player.v * 3.6,
      steer: race.player.steer,
      renderedWheelYaw: playerHelmet.rotation.y,
      draws: renderer.info.render.calls,
      tris: renderer.info.render.triangles,
      geoms: renderer.info.memory.geometries,
      textures: renderer.info.memory.textures,
      dpr,
    });
  };

  const frame = (now: number) => {
    raf = requestAnimationFrame(frame);
    // Single monotonic rAF clock: seed `last` on the very first rAF callback after play()/resume
    if (last === 0) {
      last = now;
      lastRenderAt = now;
      return;
    }

    // Optional FPS cap pacing (0 = uncapped native VSync)
    const minInterval = fpsCapIntervalMs(fpsCap);
    if (minInterval > 0 && now - lastRenderAt < minInterval - 0.6) {
      return;
    }

    const rawDt = (now - last) / 1000;
    last = now;
    lastRenderAt = now;

    if (replaying && replayBuf.count > 1) {
      const dt = Math.min(0.05, Math.max(0, rawDt));
      replayCursor += dt * REPLAY_HZ * replaySpeed;
      if (replayCursor >= replayBuf.count - 1) replayCursor = 0;
      const snap = replayBuf.at(replayCursor);
      update(dt, 1, snap);
      emit(now);
      fx.uniforms.uSpeed.value = snap ? clamp(snap.v / 85, 0, 1) * 0.7 : 0;
      fx.uniforms.uHeat.value = race.vehicle.wetness > 0.2 ? 0 : 0.4;
      fx.uniforms.uRain.value = race.vehicle.rainIntensity * 0.9;
      fx.uniforms.uTime.value = now / 1000;
      draw();
      recordBenchFrame(now, rawDt * 1000, 0, 1);
      adapt(rawDt * 1000);
      return;
    }

    // Poll Gamepad API immediately before fixed simulation steps for minimum input latency
    pollGamepad(now);

    // Fixed-timestep accumulator (120 Hz physics) with spike clamp, tab-resume reset & interpolation alpha
    const stepRes = stepFixedAccumulator(simAccum, rawDt, FIXED_DT, 0.05, 6);
    const dt = stepRes.dt;
    simAccum = stepRes.accum;
    if (stepRes.reset) resetChaseSprings();

    for (let sIdx = 0; sIdx < stepRes.steps; sIdx++) {
      const tmp = prevSnap;
      prevSnap = currSnap;
      currSnap = tmp;
      captureSnap(prevSnap);
      stepRace(race, FIXED_DT, input);
      input.shiftUp = false;
      input.shiftDown = false;
      captureSnap(currSnap);
    }
    const alpha = stepRes.alpha;

    syncCompoundColour();
    world.setRacingLine(input.manual && race.vehicle.assists.racingLine);
    replayAccum += dt;
    if (replayAccum >= 1 / REPLAY_HZ) {
      replayAccum %= 1 / REPLAY_HZ;
      recordSnapshot();
    }
    update(dt, alpha, null);
    drawWheel(now);
    audio.update(race, dt);
    drain();
    syncLights();

    const spdNorm = clamp(race.player.v / 85, 0, 1);
    fx.uniforms.uSpeed.value = spdNorm * (1 + race.player.boost * 0.4 + race.vehicle.drsOpen * 0.12);
    fx.uniforms.uHeat.value = race.vehicle.wetness > 0.15 || timeOfDay === "night" ? 0 : spdNorm * (timeOfDay === "golden_hour" ? 0.75 : 0.5);
    fx.uniforms.uRain.value = race.vehicle.rainIntensity * 0.92;
    fx.uniforms.uTime.value = now / 1000;
    draw();

    // Measure live input-to-render latency once the frame carrying a new manual input finishes drawing
    if (pendingInputTs > 0) {
      const lat = performance.now() - pendingInputTs;
      if (lat >= 0 && lat < 250) {
        currentInputLatencyMs = currentInputLatencyMs === 0 ? lat : currentInputLatencyMs * 0.7 + lat * 0.3;
      }
      pendingInputTs = 0;
    }

    emit(now);
    recordBenchFrame(now, rawDt * 1000, stepRes.steps, alpha);
    adapt(rawDt * 1000);
  };

  const sync = () => {
    captureSnap(prevSnap);
    captureSnap(currSnap);
    update(0, 1, null);
    syncLights();
    emit(performance.now(), true);
    drawWheel(performance.now(), true);
  };
  sync();
  await warmUpShaders();

  const applyConditionsInternal = async (w: WeatherCondition, tod: TimeOfDay) => {
    weatherCondition = w;
    timeOfDay = tod;
    weatherMode = tod === "night" ? "night" : tod === "golden_hour" ? "sunset" : w === "light_rain" || w === "heavy_rain" ? "rain" : "day";
    race.vehicle.weatherCondition = w;
    race.vehicle.timeOfDay = tod;
    race.vehicle.weather = weatherMode;
    race.vehicle.weatherClock = 0;
    const wt = weatherTargets(w, 0);
    race.vehicle.wetness = wt.wetness;
    race.vehicle.rainIntensity = wt.rain;
    const res = await world.setConditions(w, tod, wt.wetness);
    applyLightingResult(res);
    sync();
    await warmUpShaders();
    if (!playing) draw();
  };

  const self: RacingScene = {
    input,
    noteInputTimestamp(ts: number) {
      if (pendingInputTs === 0) pendingInputTs = ts;
    },
    get playing() {
      return playing;
    },
    setSize(w, h) {
      if (w <= 0 || h <= 0) return;
      aspect = w / h;
      camera.aspect = aspect;
      cockpitCamera.aspect = aspect;
      renderer.setSize(w, h, false);
      composer?.setSize(w, h);
      bloom.setSize(Math.max(2, w >> 1), Math.max(2, h >> 1));
      fx.uniforms.uAspect.value = aspect;
      camera.updateProjectionMatrix();
      cockpitCamera.updateProjectionMatrix();
      lastAspect = aspect;
      sync();
      if (!playing) draw();
    },
    get sound() {
      return audio.on;
    },
    setSound(on) {
      if (on) return audio.enable();
      audio.disable();
      return false;
    },
    setCamera(mode) {
      attachCamera(mode);
      resetChaseSprings();
      if (!replaying) prevLiveCamera = mode;
      sync();
      if (!playing) draw();
    },
    cycleCamera() {
      const idx = (CAMERA_MODES.indexOf(cameraMode) + 1) % CAMERA_MODES.length;
      const next = CAMERA_MODES[idx];
      self.setCamera(next);
      return next;
    },
    async setConditions(w, tod) {
      await applyConditionsInternal(w, tod);
    },
    async setWeather(mode) {
      if (mode === "rain") await applyConditionsInternal("heavy_rain", "day");
      else if (mode === "sunset") await applyConditionsInternal("dry", "golden_hour");
      else if (mode === "night") await applyConditionsInternal("dry", "night");
      else await applyConditionsInternal("dry", "day");
    },
    async setCircuit(circuitId) {
      const meta = findCircuitMeta(circuitId);
      const nextTrack = await loadCircuitTrack(meta.id);
      activeCircuitId = nextTrack.id;
      track = nextTrack;
      const prevWorld = world;
      const nextWorld = await buildWorld({ quality: cfg.worldQuality, maxAnisotropy: Math.min(8, maxAniso), track });
      scene.remove(prevWorld.root);
      prevWorld.dispose();
      world = nextWorld;
      scene.add(world.root);
      rebuildTvPoints();
      effects.setTrack(track);
      const res = await world.setConditions(weatherCondition, timeOfDay, race.vehicle.wetness);
      applyLightingResult(res);
      self.restart();
      await warmUpShaders();
      return track;
    },
    getTrack() {
      return track;
    },
    setCompound(compound) {
      race.vehicle.compound = compound;
      race.vehicle.wear = [0, 0, 0, 0];
      syncCompoundColour();
      emit(performance.now(), true);
    },
    setNextCompound(compound) {
      race.vehicle.nextCompound = compound;
      emit(performance.now(), true);
    },
    setAssists(patch) {
      Object.assign(race.vehicle.assists, patch);
      world.setRacingLine(input.manual && race.vehicle.assists.racingLine);
      emit(performance.now(), true);
    },
    getAssists() {
      return { ...race.vehicle.assists };
    },
    setSetup(patch) {
      if (patch.brakeBias !== undefined) race.vehicle.setup.brakeBias = clamp(patch.brakeBias, 0.54, 0.62);
      if (patch.diffLock !== undefined) race.vehicle.setup.diffLock = clamp(patch.diffLock, 0.25, 0.85);
      if (patch.arbFront !== undefined) race.vehicle.setup.arbFront = clamp(patch.arbFront, 0.35, 0.65);
      emit(performance.now(), true);
    },
    getSetup() {
      return { ...race.vehicle.setup };
    },
    requestPit() {
      if (race.vehicle.pitPhase === "none") race.vehicle.pitPhase = "requested";
      else if (race.vehicle.pitPhase === "requested") race.vehicle.pitPhase = "none";
      emit(performance.now(), true);
    },
    setQuality(q) {
      quality = q;
      cfg = PRESET_CONFIG[q];
      dpr = Math.min(nativeDpr, DPR_CAP[q]);
      renderer.setPixelRatio(dpr);
      renderer.shadowMap.enabled = cfg.shadows;
      configureSunShadow();
      const w = canvas.clientWidth || 640;
      const h = canvas.clientHeight || 480;
      renderer.setSize(w, h, false);
      rebuildComposer(w, h);
      emit(performance.now(), true);
      if (!playing) draw();
    },
    setFpsCap(cap) {
      fpsCap = cap;
      lastRenderAt = 0;
      emit(performance.now(), true);
    },
    setReplay(on) {
      if (on) {
        if (replayBuf.count < 8) return false;
        replaying = true;
        replayCursor = 0;
        prevLiveCamera = cameraMode;
        attachCamera(cameraMode === "cockpit" ? "tv" : cameraMode);
        audio.run(false);
        emit(performance.now(), true);
        return true;
      }
      replaying = false;
      attachCamera(prevLiveCamera);
      if (playing) audio.run(true);
      emit(performance.now(), true);
      return false;
    },
    setReplaySpeed(speed) {
      replaySpeed = clamp(speed, 0, 2);
      emit(performance.now(), true);
    },
    seekReplay(fraction) {
      if (replayBuf.count === 0) return;
      replayCursor = clamp(fraction, 0, 1) * (replayBuf.count - 1);
      if (replaying) {
        update(0, 1, replayBuf.at(replayCursor));
        draw();
      }
      emit(performance.now(), true);
    },
    play() {
      if (playing) return;
      playing = true;
      if (!replaying) audio.run(true);
      // Seed `last = 0` so frame() aligns strictly to rAF DOMHighResTimeStamp (single monotonic clock)
      last = 0;
      lastRenderAt = 0;
      simAccum = 0;
      resetChaseSprings();
      raf = requestAnimationFrame(frame);
    },
    pause() {
      playing = false;
      audio.run(false);
      cancelAnimationFrame(raf);
    },
    restart() {
      runs++;
      replaying = false;
      attachCamera(prevLiveCamera);
      replayBuf.clear();
      effects.clear();
      audio.reset();
      const prevCompound = race.vehicle.compound;
      const prevAssists = { ...race.vehicle.assists };
      const prevSetup = { ...race.vehicle.setup };
      race = createRace((opts.seed ?? 7) + runs, opts.maxCars, track);
      race.vehicle.weather = weatherMode;
      race.vehicle.weatherCondition = weatherCondition;
      race.vehicle.timeOfDay = timeOfDay;
      const wt = weatherTargets(weatherCondition, 0);
      race.vehicle.wetness = wt.wetness;
      race.vehicle.rainIntensity = wt.rain;
      race.vehicle.compound = prevCompound;
      race.vehicle.nextCompound = prevCompound;
      race.vehicle.assists = prevAssists;
      race.vehicle.setup = prevSetup;
      syncCompoundColour();
      input.manual = false;
      input.throttle = input.brake = input.steer = 0;
      input.boost = false;
      litNow = -1;
      simAccum = 0;
      resetChaseSprings();
      sync();
      if (!playing) draw();
    },
    still(seconds) {
      race = createRace(opts.seed ?? 7, opts.maxCars, track);
      const off: Input = { ...input, manual: false };
      for (let t = 0; t < seconds; t += 1 / 30) stepRace(race, 1 / 30, off);
      race.events.length = 0;
      sync();
      draw();
    },
    dispose() {
      playing = false;
      audio.dispose();
      cancelAnimationFrame(raf);
      canvas.removeEventListener("webglcontextlost", lost);
      const seen = new Set<unknown>();
      const disposeTree = (rootObj: THREE.Object3D) => {
        rootObj.traverse((o) => {
          const mesh = o as THREE.Mesh;
          if (mesh.geometry && !seen.has(mesh.geometry)) {
            seen.add(mesh.geometry);
            mesh.geometry.dispose();
          }
        });
      };
      disposeTree(scene);
      disposeTree(cockpitScene);
      for (const g of geos) g.body.dispose();
      shared.helmet?.dispose();
      shared.drsFlap.dispose();
      shared.halo.dispose();
      for (const ws of [...sharedFrontSets, ...sharedRearSets, ...player.frontWheelSets, ...player.rearWheelSets]) {
        ws.rubber.dispose();
        ws.metal.dispose();
        ws.marker.dispose();
        ws.duct.dispose();
        ws.disc.dispose();
      }
      for (const r of wheelRigDisposables) {
        r.brakeMat.dispose();
        r.markerMat.dispose();
      }
      for (const sl of slots) {
        sl.rainLightMat.dispose();
        sl.plateMesh.geometry.dispose();
      }
      playerCar.rainLightMat.dispose();
      playerHelmetMat.dispose();
      for (const m of [...liveryMats, ...helmetMats, numberMat]) m.dispose();
      for (const t2 of [...paints, numberTexture]) t2.dispose();
      shared.carbon.dispose();
      oppCarbonWithHalo.dispose();
      shared.rubber.dispose();
      shared.metal.dispose();
      shared.glow.dispose();
      for (const m of [mats.body, pMats.body, playerExtBodyMat, mats.carbon, mats.halo, mats.rubber, mats.metal, mats.glow, blobMat]) m.dispose();
      blobTexture.dispose();
      blobGeo.dispose();
      wheel.dispose();
      effects.dispose();
      world.dispose();
      envTarget.dispose();
      bloom.dispose();
      composer?.dispose();
      renderer.dispose();
      renderer.forceContextLoss();
      if (typeof window !== "undefined") {
        delete (window as unknown as Record<string, unknown>).__PALADIN_BENCH__;
      }
    },
  };
  if (typeof window !== "undefined") {
    (window as unknown as Record<string, unknown>).__PALADIN_BENCH__ = {
      startRecording() {
        benchFrames = [];
        benchRecording = true;
      },
      stopRecording() {
        benchRecording = false;
        return benchFrames;
      },
      setCamera(mode: CameraMode) {
        self.setCamera(mode);
      },
      setQuality(q: QualityPreset) {
        self.setQuality(q);
      },
      setFpsCap(cap: FpsCap) {
        self.setFpsCap(cap);
      },
      setConditions(w: WeatherCondition, tod: TimeOfDay) {
        return self.setConditions(w, tod);
      },
      setCircuit(id: string) {
        return self.setCircuit(id);
      },
      setInput(partial: Partial<Input>) {
        Object.assign(input, partial);
      },
      getState() {
        return {
          cameraMode,
          speedKmh: race.player.v * 3.6,
          released: race.released,
          s: race.player.s,
          lap: race.lap,
          dpr,
          quality,
          circuitId: track.id,
          weatherCondition,
          timeOfDay,
          sparks: race.vehicle.sparks,
          wetness: race.vehicle.wetness,
        };
      },
    };
  }
  return self;
}
