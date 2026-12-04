/**
 * Formula 1 vehicle dynamics model:
 *  - Pacejka Magic Formula tyres with vertical load sensitivity and combined-slip friction ellipse
 *  - Four-wheel normal loads with longitudinal/lateral weight transfer and front/rear ARB roll distribution
 *  - Ride-height sensitive ground-effect aerodynamics, Venturi floor stall, and titanium plank bottoming
 *  - Separate tyre surface and core carcass thermal models, tread wear cliff, and wet aquaplaning
 *  - Adjustable brake bias, carbon-carbon brake thermal efficiency/fade, and limited-slip differential
 *  - 8-speed gearbox with upshift ignition cut and downshift blip, ERS deploy/harvest, DRS zones, fuel load
 *  - Contact impact energy, progressive aero damage, driving assists (TC, ABS, racing line), and pit stops
 *
 * Pure TypeScript with zero browser or Three.js dependencies, so it runs identically
 * in Node unit tests and at 180 Hz (3 substeps per 60 Hz frame) in the browser.
 */

export type TyreCompound = "soft" | "medium" | "hard" | "inter" | "wet";
/** Legacy combined lighting/weather preset kept for backward compatibility with tests. */
export type WeatherMode = "day" | "sunset" | "rain" | "night";
/** Independent weather condition selectable by the player. */
export type WeatherCondition = "dry" | "overcast" | "light_rain" | "heavy_rain" | "fog" | "dynamic";
/** Independent time-of-day lighting selectable by the player. */
export type TimeOfDay = "day" | "golden_hour" | "night";
export type TractionControl = "off" | "medium" | "full";
export type SurfaceKind = "tarmac" | "kerb" | "gravel" | "runoff";
export type PitPhase = "none" | "requested" | "entering" | "stopped" | "exiting";
export type FlagState = "green" | "yellow" | "blue" | "pit" | "checkered";

export interface CompoundSpec {
  id: TyreCompound;
  label: string;
  short: string;
  colour: string;
  /** Dry peak lateral/longitudinal grip multiplier relative to baseline F1 slick. */
  dryGrip: number;
  /** Wet grip multiplier when track wetness = 1. */
  wetGrip: number;
  /** Optimal operating core temperature (C). */
  optTemp: number;
  /** Wear rate per second at full load. */
  wearRate: number;
  /** Pacejka stiffness B, shape C, curvature E. */
  B: number;
  C: number;
  E: number;
}

export const COMPOUNDS: Record<TyreCompound, CompoundSpec> = {
  soft: { id: "soft", label: "Soft C5", short: "S", colour: "#e10600", dryGrip: 1.08, wetGrip: 0.42, optTemp: 96, wearRate: 0.0024, B: 11.4, C: 1.48, E: -0.35 },
  medium: { id: "medium", label: "Medium C3", short: "M", colour: "#f0b323", dryGrip: 1.0, wetGrip: 0.45, optTemp: 92, wearRate: 0.0014, B: 10.6, C: 1.45, E: -0.4 },
  hard: { id: "hard", label: "Hard C1", short: "H", colour: "#e8eaed", dryGrip: 0.93, wetGrip: 0.47, optTemp: 88, wearRate: 0.00085, B: 9.8, C: 1.42, E: -0.45 },
  inter: { id: "inter", label: "Inter", short: "I", colour: "#3ddc84", dryGrip: 0.87, wetGrip: 0.94, optTemp: 74, wearRate: 0.0017, B: 9.5, C: 1.38, E: -0.5 },
  wet: { id: "wet", label: "Full Wet", short: "W", colour: "#2e8eff", dryGrip: 0.76, wetGrip: 1.04, optTemp: 62, wearRate: 0.0021, B: 9.0, C: 1.35, E: -0.55 },
};

export interface Assists {
  tc: TractionControl;
  abs: boolean;
  racingLine: boolean;
  manualShift: boolean;
}

export const DEFAULT_ASSISTS: Assists = {
  tc: "medium",
  abs: true,
  racingLine: true,
  manualShift: false,
};

/** Driver-adjustable mechanical setup parameters. */
export interface VehicleSetup {
  /** Front brake bias share [0.54 .. 0.62]. Higher protects rears; lower rotates nose under trail braking. */
  brakeBias: number;
  /** On-throttle limited-slip differential locking [0.25 .. 0.85]. Higher improves exit drive; lower eases turn-in. */
  diffLock: number;
  /** Front anti-roll bar stiffness share [0.35 .. 0.65]. Higher shifts lateral load transfer forward (more understeer). */
  arbFront: number;
}

export const DEFAULT_SETUP: VehicleSetup = {
  brakeBias: 0.58,
  diffLock: 0.55,
  arbFront: 0.5,
};

/** Physical constants for a modern 2024-era ground-effect F1 car. */
export const CAR_MASS_DRY = 798; // kg
export const WHEELBASE = 3.6; // m
export const TRACK_WIDTH = 1.61; // m
export const CG_HEIGHT = 0.29; // m
export const FRONT_RADIUS = 0.335; // m
export const REAR_RADIUS = 0.355; // m
export const STATIC_RIDE_F = 0.026; // 26 mm static front clearance
export const STATIC_RIDE_R = 0.034; // 34 mm static rear clearance (ground-effect rake)
export const PLANK_CLEARANCE = 0.017; // 17 mm clearance below which titanium skid blocks strike tarmac
export const PIT_LIMIT_MS = 22.22; // 80 km/h pit speed limit
export const PIT_STOP_SECONDS = 2.4; // stationary tyre change duration

const clamp = (v: number, lo: number, hi: number) => (v < lo ? lo : v > hi ? hi : v);

/**
 * Pacejka Magic Formula normalized output in [-1, 1] for a given slip (radians or ratio).
 * Includes smooth low-slip linearity and post-peak progressive falloff.
 */
export function pacejka(slip: number, B: number, C: number, E: number): number {
  const bx = B * slip;
  return Math.sin(C * Math.atan(bx - E * (bx - Math.atan(bx))));
}

/**
 * Vertical tyre load sensitivity multiplier: real rubber loses coefficient of friction
 * as normal load increases, so heavy weight transfer costs net axle grip.
 */
export function loadSensitivity(fzN: number, refN = 3200): number {
  const ratio = Math.max(0.25, fzN / refN);
  return clamp(Math.pow(ratio, -0.11), 0.78, 1.18);
}

/**
 * Ground-effect Venturi floor aerodynamic efficiency [0.74 .. 1.06] as a function of
 * dynamic front and rear ride height (metres). Peaks near optimal throat clearance (~22 mm)
 * and loses suction when raised too high or choked/bottomed out below 12 mm.
 */
export function groundEffectAero(rideHeightF: number, rideHeightR: number): { aeroScale: number; bottoming: number } {
  const avgH = rideHeightF * 0.42 + rideHeightR * 0.58;
  const optimal = 0.022;
  const highDrop = Math.max(0, avgH - optimal) * 6.5;
  const chokeDrop = Math.max(0, 0.014 - avgH) * 26.0;
  const aeroScale = clamp(1.05 - highDrop - chokeDrop, 0.74, 1.06);
  const minH = Math.min(rideHeightF * 1.1, rideHeightR);
  const bottoming = clamp((PLANK_CLEARANCE - minH) / PLANK_CLEARANCE, 0, 1);
  return { aeroScale, bottoming };
}

/**
 * Carbon-carbon brake disc thermal friction efficiency [0.78 .. 1.02].
 * Cold carbon discs (< 240 C) bite poorly; optimal window is 360 to 860 C; fade begins above 930 C.
 */
export function brakeEfficiency(tempC: number): number {
  if (tempC < 320) {
    const cold = clamp((320 - tempC) / 220, 0, 1);
    return 1.0 - 0.16 * cold * cold;
  }
  if (tempC > 900) {
    const hot = clamp((tempC - 900) / 160, 0, 1);
    return 1.0 - 0.22 * hot * hot;
  }
  return 1.0;
}

/** Grip multiplier [0.76, 1.0] based on how close tyre temperature is to its compound window. */
export function thermalGrip(tempC: number, optTemp: number): number {
  const diff = tempC - optTemp;
  if (diff < 0) {
    const cold = Math.min(1, Math.abs(diff) / 65);
    return 1 - 0.16 * cold * cold;
  }
  const hot = Math.max(0, diff - 12) / 38;
  return Math.max(0.76, 1 - 0.22 * hot * hot);
}

/** Grip multiplier [0.72, 1.0] based on tread wear [0 = brand new, 1 = canvas]. */
export function wearGrip(wear: number): number {
  const w = Math.max(0, Math.min(1, wear));
  if (w < 0.72) return 1 - 0.11 * (w / 0.72);
  const cliff = (w - 0.72) / 0.28;
  return 0.89 - 0.17 * cliff * cliff;
}

/** Incandescent brake disc glow intensity [0, 1] from disc temperature (C). */
export function brakeGlowFor(tempC: number): number {
  if (tempC < 430) return 0;
  return Math.min(1, (tempC - 430) / 520);
}

/** Two DRS zones on the circuit (metres along the ~4700 m lap): main straight and back straight. */
export const DRS_ZONES: readonly (readonly [number, number])[] = [
  [120, 620],
  [1480, 2060],
];

/** Pit lane entry and exit range along the lap (metres). */
export const PIT_WINDOW = { entry: -180, exit: 120 } as const;

export function inDrsZone(s: number, trackLength?: number, zones?: readonly { from: number; to: number }[]): boolean {
  if (zones && zones.length > 0 && trackLength && trackLength > 0) {
    const u = (((s % trackLength) + trackLength) % trackLength) / trackLength;
    for (let i = 0; i < zones.length; i++) {
      const { from, to } = zones[i];
      if (from <= to ? u >= from && u <= to : u >= from || u <= to) return true;
    }
    return false;
  }
  for (let i = 0; i < DRS_ZONES.length; i++) {
    const [from, to] = DRS_ZONES[i];
    if (s >= from && s <= to) return true;
  }
  return false;
}

/** Map a WeatherCondition preset to its target surface wetness [0..1] and falling rain rate [0..1]. */
export function weatherTargets(cond: WeatherCondition, clockSec = 0): { wetness: number; rain: number; fogFactor: number } {
  if (cond === "dry") return { wetness: 0, rain: 0, fogFactor: 0 };
  if (cond === "overcast") return { wetness: 0, rain: 0, fogFactor: 0.2 };
  if (cond === "light_rain") return { wetness: 0.56, rain: 0.48, fogFactor: 0.45 };
  if (cond === "heavy_rain") return { wetness: 1.0, rain: 1.0, fogFactor: 0.72 };
  if (cond === "fog") return { wetness: 0.22, rain: 0, fogFactor: 1.0 };
  // Dynamic weather cycle (~150 s smooth evolution: dry -> shower -> heavy rain -> drying line)
  const phase = (clockSec % 150) / 150;
  if (phase < 0.22) return { wetness: 0, rain: 0, fogFactor: phase * 1.4 };
  if (phase < 0.45) {
    const t = (phase - 0.22) / 0.23;
    return { wetness: 0.15 + 0.55 * t, rain: 0.25 + 0.45 * t, fogFactor: 0.3 + 0.3 * t };
  }
  if (phase < 0.68) {
    const t = (phase - 0.45) / 0.23;
    return { wetness: 0.7 + 0.3 * Math.sin(t * Math.PI), rain: 0.7 + 0.3 * Math.sin(t * Math.PI), fogFactor: 0.65 };
  }
  // Drying phase
  const t = (phase - 0.68) / 0.32;
  return { wetness: Math.max(0, 0.7 * (1 - t)), rain: Math.max(0, 0.25 * (1 - t * 2)), fogFactor: 0.35 * (1 - t) };
}

export interface VehicleState {
  compound: TyreCompound;
  nextCompound: TyreCompound;
  weather: WeatherMode;
  weatherCondition: WeatherCondition;
  timeOfDay: TimeOfDay;
  /** Current surface water film depth [0..1], rain precipitation rate [0..1], and racing-line drying progress [0..1]. */
  wetness: number;
  rainIntensity: number;
  lineDryness: number;
  weatherClock: number;
  /** Real-time aquaplaning grip-loss indicator [0..1] when running too fast in standing water. */
  aquaplaning: number;
  assists: Assists;
  setup: VehicleSetup;
  /** Tyre wear 0..1 (FL, FR, RL, RR). */
  wear: [number, number, number, number];
  /** Tyre core carcass temperature C (FL, FR, RL, RR). */
  tyreTemp: [number, number, number, number];
  /** Fast-responding tyre tread surface temperature C (FL, FR, RL, RR). */
  tyreSurfaceTemp: [number, number, number, number];
  /** Carbon brake disc temperature C (FL, FR, RL, RR). */
  brakeTemp: [number, number, number, number];
  /** Brake disc glow intensity 0..1 (FL, FR, RL, RR). */
  brakeGlow: [number, number, number, number];
  /** Suspension compression metres (FL, FR, RL, RR), positive = compressed upward. */
  susp: [number, number, number, number];
  /** Suspension vertical velocities m/s (FL, FR, RL, RR) for rebound/bump damping. */
  suspVel: [number, number, number, number];
  /** Per-wheel vertical normal load Newtons (FL, FR, RL, RR). */
  loadN: [number, number, number, number];
  /** Accumulated wheel rotation angle radians [front, rear]. */
  wheelSpin: [number, number];
  /** Current dynamic ride height in metres (front and rear floor plank). */
  rideHeightF: number;
  rideHeightR: number;
  /** Ground-effect aero efficiency multiplier and physical plank bottoming depth [0..1]. */
  aeroEff: number;
  plankBottoming: number;
  /** Vertical force on the titanium skid blocks during bottoming (Newtons). */
  plankLoadN: number;
  /** Real-time slip angles (rad) and Pacejka balance (-1 understeer .. +1 oversteer). */
  slipAngle: number;
  slipFront: number;
  slipRear: number;
  slipRatio: number;
  balance: number;
  /** Per-axle lockup and overall lockup / rear wheelspin 0..1. */
  lockupFront: number;
  lockupRear: number;
  lockup: number;
  wheelspin: number;
  /** Dynamic chassis pitch (nose down negative) and roll (radians). */
  pitch: number;
  roll: number;
  /** ERS battery energy store 0..1, deployment and harvesting flags. */
  ers: number;
  ersDeploying: boolean;
  ersHarvesting: boolean;
  /** DRS zone availability and animated flap opening 0..1. */
  drsAvailable: boolean;
  drsOpen: number;
  /** Fuel remaining kg (affects mass and acceleration). */
  fuelKg: number;
  /** Front-wing / floor aero damage 0..1 (repaired during pit stop). */
  damage: number;
  /** Decaying impact energy 0..1 from barrier scrape or car contact (drives contact sparks and audio thud). */
  impactEnergy: number;
  /** Engine RPM (4500..15000), selected gear (1..8), upshift ignition cut and downshift blip. */
  rpm: number;
  gear: number;
  shiftCut: number;
  downshiftBlip: number;
  /** Turbocharger boost pressure 0..1 (lags throttle for authentic spool audio). */
  turbo: number;
  /** Surface currently under the car. */
  surface: SurfaceKind;
  /** Pit stop state machine. */
  pitPhase: PitPhase;
  pitTimer: number;
  pitStops: number;
  /** Lap & sector timing (seconds). */
  lapTime: number;
  lastLap: number | null;
  bestLap: number | null;
  sectorIdx: 0 | 1 | 2;
  sectorStart: number;
  sectors: [number | null, number | null, number | null];
  bestSectors: [number | null, number | null, number | null];
  delta: number | null;
  /** Track limits and race control flag. */
  offTrackTime: number;
  warnings: number;
  penaltySeconds: number;
  flag: FlagState;
  /** Physically derived titanium skid-block spark intensity 0..1 (ride height + load + speed + impacts). */
  sparks: number;
}

export function createVehicleState(
  compound: TyreCompound = "medium",
  weather: WeatherMode = "day",
  weatherCondition?: WeatherCondition,
  timeOfDay?: TimeOfDay,
): VehicleState {
  const cond: WeatherCondition = weatherCondition ?? (weather === "rain" ? "heavy_rain" : "dry");
  const tod: TimeOfDay = timeOfDay ?? (weather === "night" ? "night" : weather === "sunset" ? "golden_hour" : "day");
  const initT = weatherTargets(cond, 0);
  const startTemp = initT.wetness > 0.3 ? 68 : 84;
  return {
    compound,
    nextCompound: compound === "soft" ? "medium" : "soft",
    weather,
    weatherCondition: cond,
    timeOfDay: tod,
    wetness: initT.wetness,
    rainIntensity: initT.rain,
    lineDryness: 0,
    weatherClock: 0,
    aquaplaning: 0,
    assists: { ...DEFAULT_ASSISTS },
    setup: { ...DEFAULT_SETUP },
    wear: [0, 0, 0, 0],
    tyreTemp: [startTemp, startTemp, startTemp, startTemp],
    tyreSurfaceTemp: [startTemp, startTemp, startTemp, startTemp],
    brakeTemp: [280, 280, 250, 250],
    brakeGlow: [0, 0, 0, 0],
    susp: [0, 0, 0, 0],
    suspVel: [0, 0, 0, 0],
    loadN: [1950, 1950, 2300, 2300],
    wheelSpin: [0, 0],
    rideHeightF: STATIC_RIDE_F,
    rideHeightR: STATIC_RIDE_R,
    aeroEff: 1.0,
    plankBottoming: 0,
    plankLoadN: 0,
    slipAngle: 0,
    slipFront: 0,
    slipRear: 0,
    slipRatio: 0,
    balance: 0,
    lockupFront: 0,
    lockupRear: 0,
    lockup: 0,
    wheelspin: 0,
    pitch: 0,
    roll: 0,
    ers: 0.92,
    ersDeploying: false,
    ersHarvesting: false,
    drsAvailable: false,
    drsOpen: 0,
    fuelKg: 95,
    damage: 0,
    impactEnergy: 0,
    rpm: 5200,
    gear: 1,
    shiftCut: 0,
    downshiftBlip: 0,
    turbo: 0.15,
    surface: "tarmac",
    pitPhase: "none",
    pitTimer: 0,
    pitStops: 0,
    lapTime: 0,
    lastLap: null,
    bestLap: null,
    sectorIdx: 0,
    sectorStart: 0,
    sectors: [null, null, null],
    bestSectors: [null, null, null],
    delta: null,
    offTrackTime: 0,
    warnings: 0,
    penaltySeconds: 0,
    flag: "green",
    sparks: 0,
  };
}

/** Effective surface water film under the car (supports both legacy `weather === "rain"` and continuous `wetness` + drying racing line). */
export function effectiveWetness(v: VehicleState, absD = 0): number {
  const baseWet = v.weather === "rain" ? Math.max(v.wetness, 1) : v.wetness;
  if (baseWet <= 0.01) return 0;
  // Cars driving on the racing line clear water, creating a faster drying line; off-line stays wetter
  const onLine = 1 - clamp((absD - 2.2) / 3.2, 0, 1);
  return clamp(baseWet * (1 - v.lineDryness * 0.48 * onLine), 0, 1);
}

/** Aquaplaning grip penalty [0..0.34] from standing water, tyre tread clearing capacity, and speed. */
export function aquaplaningPenalty(v: VehicleState, speed: number, wet: number): number {
  if (wet < 0.28) return 0;
  const threshold = v.compound === "wet" ? 82 : v.compound === "inter" ? 68 : 44;
  const scale = v.compound === "wet" ? 0.08 : v.compound === "inter" ? 0.16 : 0.32;
  return clamp(((speed - threshold) / 48) * wet * scale, 0, 0.34);
}

/**
 * Combined tyre grip factor [0.30, 1.18] integrating compound, continuous wetness, drying racing line,
 * aquaplaning at speed, surface + carcass thermal window, wear cliff, vertical load sensitivity, and track surface.
 */
export function effectiveGripMultiplier(v: VehicleState, speed = 45, absD = 0): number {
  const spec = COMPOUNDS[v.compound];
  const wet = effectiveWetness(v, absD);
  const aqua = aquaplaningPenalty(v, speed, wet);
  const base = (spec.dryGrip * (1 - wet) + spec.wetGrip * wet) * (1 - aqua);

  // Per-corner thermal + wear + load sensitivity average
  let cornerSum = 0;
  for (let i = 0; i < 4; i++) {
    const effTemp = v.tyreTemp[i] * 0.65 + v.tyreSurfaceTemp[i] * 0.35;
    const th = thermalGrip(effTemp, spec.optTemp);
    const wr = wearGrip(v.wear[i]);
    const ls = loadSensitivity(v.loadN[i], i < 2 ? 2900 : 3500);
    cornerSum += th * wr * ls;
  }
  const surf = v.surface === "gravel" ? 0.44 : v.surface === "kerb" ? 0.74 : v.surface === "runoff" ? 0.86 : 1;
  return base * (cornerSum * 0.25) * surf;
}

/** Per-axle grip factors [front, rear] incorporating Pacejka load sensitivity, ARB balance, and thermal/wear state. */
export function axleGripMultipliers(v: VehicleState, speed = 45, absD = 0): [number, number] {
  const spec = COMPOUNDS[v.compound];
  const wet = effectiveWetness(v, absD);
  const aqua = aquaplaningPenalty(v, speed, wet);
  const base = (spec.dryGrip * (1 - wet) + spec.wetGrip * wet) * (1 - aqua);
  const surf = v.surface === "gravel" ? 0.44 : v.surface === "kerb" ? 0.74 : v.surface === "runoff" ? 0.86 : 1;

  const corner = (i: number, refN: number) => {
    const effTemp = v.tyreTemp[i] * 0.65 + v.tyreSurfaceTemp[i] * 0.35;
    return thermalGrip(effTemp, spec.optTemp) * wearGrip(v.wear[i]) * loadSensitivity(v.loadN[i], refN);
  };
  const fGrip = base * surf * ((corner(0, 2900) + corner(1, 2900)) * 0.5);
  const rGrip = base * surf * ((corner(2, 3500) + corner(3, 3500)) * 0.5);
  return [fGrip, rGrip];
}

/**
 * Step all physical subsystems for the player car over `dt` seconds.
 * Updates ground-effect ride height, 4-wheel normal loads (with ARB distribution),
 * Pacejka front/rear slip and balance, tyre surface/core thermals, carbon brake fade,
 * differential, ERS, DRS, fuel, plank bottoming sparks, sector timing, and pit stops in place.
 */
export function stepVehicle(
  v: VehicleState,
  dt: number,
  params: {
    s: number;
    d: number;
    speed: number;
    accelLong: number;
    accelLat: number;
    throttle: number;
    brake: number;
    steer: number;
    boost: boolean;
    kerb: number;
    wake: number;
    trackLength: number;
    released: boolean;
    manual: boolean;
    inCornerGravel: boolean;
    bumpNoise: number;
    impactImpulse?: number;
    drsZones?: readonly { from: number; to: number }[];
    sectors?: readonly [number, number];
    pitWindow?: { from: number; to: number };
  },
): void {
  const { s, d, speed, accelLong, accelLat, throttle, brake, steer, boost, kerb, wake, trackLength, released, manual, inCornerGravel, bumpNoise } = params;
  const spec = COMPOUNDS[v.compound];
  // Evolve dynamic weather and racing-line drying smoothly
  if (released) v.weatherClock += dt;
  const wTargets = weatherTargets(v.weatherCondition, v.weatherClock);
  if (v.weatherCondition === "dynamic") {
    v.wetness += (wTargets.wetness - v.wetness) * Math.min(1, 0.25 * dt);
    v.rainIntensity += (wTargets.rain - v.rainIntensity) * Math.min(1, 0.4 * dt);
  } else {
    const targetWet = v.weather === "rain" ? Math.max(wTargets.wetness, 1) : wTargets.wetness;
    const targetRain = v.weather === "rain" ? Math.max(wTargets.rain, 0.85) : wTargets.rain;
    v.wetness += (targetWet - v.wetness) * Math.min(1, 0.8 * dt);
    v.rainIntensity += (targetRain - v.rainIntensity) * Math.min(1, 1.2 * dt);
  }
  const absD = Math.abs(d);
  if (v.wetness > 0.08 && v.rainIntensity < 0.35 && released && speed > 22 && absD < 3.4) {
    v.lineDryness = Math.min(1, v.lineDryness + 0.032 * dt);
  } else if (v.rainIntensity >= 0.35) {
    v.lineDryness = Math.max(0, v.lineDryness - 0.08 * v.rainIntensity * dt);
  } else if (v.wetness < 0.05) {
    v.lineDryness = 0;
  }
  const wet = effectiveWetness(v, absD);
  v.aquaplaning = aquaplaningPenalty(v, speed, wet) / 0.34;

  // 1. Surface classification and contact impact impulse
  if (inCornerGravel && absD > 6.1) v.surface = "gravel";
  else if (kerb > 0.35) v.surface = "kerb";
  else if (absD > 6.95) v.surface = "runoff";
  else v.surface = "tarmac";

  if (params.impactImpulse && params.impactImpulse > 0) {
    v.impactEnergy = Math.min(1, v.impactEnergy + params.impactImpulse);
  }
  v.impactEnergy = Math.max(0, v.impactEnergy - dt * 2.8);

  // Decay shift cut and downshift blip timers
  v.shiftCut = Math.max(0, v.shiftCut - dt * 18);
  v.downshiftBlip = Math.max(0, v.downshiftBlip - dt * 9);

  // 2. Fuel burn (approx 1.75 kg per 90s lap)
  if (released && speed > 5) {
    v.fuelKg = Math.max(2, v.fuelKg - 0.019 * throttle * dt);
  }
  const mass = CAR_MASS_DRY + v.fuelKg;

  // 3. Ride-height sensitive ground-effect aerodynamics & 4-wheel normal loads (with ARB distribution)
  const aeroGe = groundEffectAero(v.rideHeightF, v.rideHeightR);
  v.aeroEff = aeroGe.aeroScale;
  const aeroEfficiency = (1 - wake) * (1 - 0.28 * v.damage) * (1 - 0.09 * v.drsOpen) * aeroGe.aeroScale;
  const downforceTotal = 0.5 * 1.225 * 3.55 * speed * speed * aeroEfficiency;
  // Aero balance shifts slightly forward under braking pitch and rearward under acceleration squat
  const frontAeroShare = clamp(0.44 - v.pitch * 1.4, 0.38, 0.5);
  const fzFrontBase = (mass * 9.81 * 0.46 + downforceTotal * frontAeroShare) * 0.5;
  const fzRearBase = (mass * 9.81 * 0.54 + downforceTotal * (1 - frontAeroShare)) * 0.5;

  const dLong = (mass * accelLong * CG_HEIGHT) / (WHEELBASE * 2);
  // Anti-roll bar distribution shifts lateral load transfer between front and rear axles
  const arbF = clamp(v.setup.arbFront, 0.35, 0.65);
  const arbR = 1 - arbF;
  const dLatTotal = (mass * accelLat * CG_HEIGHT) / TRACK_WIDTH;
  const dLatF = dLatTotal * arbF;
  const dLatR = dLatTotal * arbR;

  v.loadN[0] = Math.max(220, fzFrontBase - dLong + dLatF);
  v.loadN[1] = Math.max(220, fzFrontBase - dLong - dLatF);
  v.loadN[2] = Math.max(220, fzRearBase + dLong + dLatR);
  v.loadN[3] = Math.max(220, fzRearBase + dLong - dLatR);

  // 4. Chassis pitch, roll, 4-corner spring-damper suspension travel & dynamic ride height
  const targetPitch = clamp(accelLong * 0.00058, -0.025, 0.015);
  const targetRoll = clamp(-accelLat * 0.00055, -0.022, 0.022);
  const springRate = Math.min(1, 14 * dt);
  v.pitch += (targetPitch - v.pitch) * springRate;
  v.roll += (targetRoll - v.roll) * springRate;

  const kerbBump = kerb * 0.024 * bumpNoise;
  const roadBump = clamp(speed / 70, 0, 1) * 0.0055 * bumpNoise;
  for (let i = 0; i < 4; i++) {
    const isFront = i < 2;
    const restLoad = isFront ? 1950 : 2300;
    const springK = isFront ? 185000 : 172000; // N/m F1 heave + corner stiffness
    const staticDelta = clamp((v.loadN[i] - restLoad) / springK, -0.032, 0.044);
    const sideBump = (i % 2 === 0 ? (d < 0 ? 1 : 0.3) : d > 0 ? 1 : 0.3) * kerbBump;
    const targetSusp = clamp(staticDelta + sideBump + roadBump, -0.035, 0.048);
    // Asymmetric bump/rebound damping
    const err = targetSusp - v.susp[i];
    const rate = err > 0 ? 24 : 17;
    const nextSusp = v.susp[i] + err * Math.min(1, rate * dt);
    v.suspVel[i] = dt > 1e-5 ? (nextSusp - v.susp[i]) / dt : 0;
    v.susp[i] = nextSusp;
  }

  // Dynamic ride height (front and rear floor clearances in metres)
  const frontCompress = (v.susp[0] + v.susp[1]) * 0.5;
  const rearCompress = (v.susp[2] + v.susp[3]) * 0.5;
  v.rideHeightF = clamp(STATIC_RIDE_F - frontCompress * 0.72 + v.pitch * 0.42 - Math.abs(roadBump) * 0.6, 0.003, 0.055);
  v.rideHeightR = clamp(STATIC_RIDE_R - rearCompress * 0.92 - v.pitch * 0.55 - Math.abs(roadBump) * 0.9, 0.003, 0.068);
  const postGe = groundEffectAero(v.rideHeightF, v.rideHeightR);
  v.plankBottoming = postGe.bottoming;
  v.plankLoadN = v.plankBottoming * (v.loadN[2] + v.loadN[3]) * 0.38;

  // 5. Front & rear Pacejka slip angles, adjustable brake-bias lockup, diff-coupled wheelspin & balance
  const [fGrip, rGrip] = axleGripMultipliers(v, speed, absD);
  const fMaxLat = Math.max(2200, (v.loadN[0] + v.loadN[1]) * fGrip * 1.45);
  const rMaxLat = Math.max(2400, (v.loadN[2] + v.loadN[3]) * rGrip * 1.48);
  const fDemand = Math.abs(mass * accelLat * 0.48) / fMaxLat;
  const rDemand = Math.abs(mass * accelLat * 0.52) / rMaxLat;
  const signLat = Math.sign(accelLat || steer || 1);
  // Differential lock stabilizes rear on entry and drives straighter on exit
  const diffBias = (v.setup.diffLock - 0.55) * 0.05;
  v.slipFront = clamp((fDemand * 0.15 + Math.abs(steer) * 0.025) * signLat, -0.34, 0.34);
  v.slipRear = clamp((rDemand * 0.145 - diffBias * throttle + v.wheelspin * 0.09) * signLat, -0.34, 0.34);
  v.slipAngle = (v.slipFront + v.slipRear) * 0.5;

  // Pacejka normalized lateral utilization per axle determines understeer (-) vs oversteer (+)
  const fUtil = Math.abs(pacejka(v.slipFront, spec.B, spec.C, spec.E));
  const rUtil = Math.abs(pacejka(v.slipRear, spec.B, spec.C, spec.E));
  const rawBalance = (Math.abs(v.slipRear) - Math.abs(v.slipFront)) * 6.5 + (rUtil - fUtil) * 0.4;
  v.balance += (clamp(rawBalance, -1, 1) - v.balance) * Math.min(1, 12 * dt);

  // Lockup: driven by adjustable brakeBias (front vs rear) when ABS is off
  let targetLockF = 0;
  let targetLockR = 0;
  if (manual && !v.assists.abs && brake > 0.68 && speed > 14) {
    const biasF = clamp(v.setup.brakeBias, 0.54, 0.62);
    const biasR = 1 - biasF;
    const fBrakeRatio = (brake * (biasF / 0.58) * (1 + wet * 0.45)) / Math.max(0.45, fGrip);
    const rBrakeRatio = (brake * (biasR / 0.42) * (1 + wet * 0.45)) / Math.max(0.45, rGrip);
    targetLockF = clamp((fBrakeRatio - 0.76) * 1.95, 0, 1);
    targetLockR = clamp((rBrakeRatio - 0.84) * 1.85, 0, 1);
  }
  v.lockupFront += (targetLockF - v.lockupFront) * Math.min(1, 12 * dt);
  v.lockupRear += (targetLockR - v.lockupRear) * Math.min(1, 12 * dt);
  v.lockup = Math.max(v.lockupFront, v.lockupRear * 0.85);

  // Wheelspin: heavy throttle in low gears or wet/kerb with TC off/medium (tempered slightly by diffLock)
  let targetSpin = 0;
  if (manual && throttle > 0.7 && speed > 1 && speed < 58) {
    const tcCut = v.assists.tc === "full" ? 0 : v.assists.tc === "medium" ? 0.38 : 1;
    const diffTraction = 1 - (v.setup.diffLock - 0.55) * 0.22;
    const rawSpin = (throttle * (1 - speed / 64) * diffTraction * (1 + wet * 0.65 + kerb * 0.5)) / Math.max(0.5, rGrip);
    targetSpin = clamp((rawSpin - 0.54) * 1.48 * tcCut, 0, 1);
  }
  v.wheelspin += (targetSpin - v.wheelspin) * Math.min(1, 10 * dt);
  v.slipRatio = clamp(v.wheelspin * 0.26 - v.lockup * 0.38, -0.45, 0.35);

  // 6. Wheel angular spin (slows sharply during lockup, speeds up during wheelspin)
  const frontOmega = (speed / FRONT_RADIUS) * (1 - 0.82 * v.lockupFront);
  const rearOmega = (speed / REAR_RADIUS) * (1 + 0.38 * v.wheelspin - 0.65 * v.lockupRear);
  v.wheelSpin[0] = (v.wheelSpin[0] + frontOmega * dt) % (Math.PI * 200);
  v.wheelSpin[1] = (v.wheelSpin[1] + rearOmega * dt) % (Math.PI * 200);

  // 7. Carbon brake thermals + two-layer tyre surface & core thermal models + tread wear
  const ambient = v.timeOfDay === "night" || v.weather === "night" ? 18 : wet > 0.3 ? 16 : v.timeOfDay === "golden_hour" || v.weather === "sunset" ? 23 : 27;
  const slipEnergyF = Math.abs(v.slipFront) * speed * 1.05 + v.lockupFront * 22;
  const slipEnergyR = Math.abs(v.slipRear) * speed * 1.05 + v.wheelspin * 20 + v.lockupRear * 18;
  for (let i = 0; i < 4; i++) {
    const isFront = i < 2;
    const bias = isFront ? clamp(v.setup.brakeBias, 0.54, 0.62) : 1 - clamp(v.setup.brakeBias, 0.54, 0.62);
    const brakeHeat = brake * speed * (isFront ? 6.1 : 4.6) * bias;
    const brakeCool = (v.brakeTemp[i] - (ambient + 120)) * (0.045 + 0.0032 * speed + 0.05 * wet);
    v.brakeTemp[i] = clamp(v.brakeTemp[i] + (brakeHeat - brakeCool) * dt, ambient + 60, 1080);
    v.brakeGlow[i] = brakeGlowFor(v.brakeTemp[i]);

    const loadScale = v.loadN[i] / (isFront ? 2200 : 2600);
    const slipE = isFront ? slipEnergyF : slipEnergyR;
    // Fast surface layer heats quickly on slides/kerbs and conducts into core carcass
    const surfHeat = (slipE * loadScale * 0.95 + kerb * speed * 0.16) * (1 - 0.42 * wet);
    const surfToCore = (v.tyreSurfaceTemp[i] - v.tyreTemp[i]) * 0.45;
    const surfCool = (v.tyreSurfaceTemp[i] - (ambient + 28)) * (0.08 + 0.0022 * speed + 0.09 * wet);
    v.tyreSurfaceTemp[i] = clamp(v.tyreSurfaceTemp[i] + (surfHeat - surfToCore - surfCool) * dt, ambient + 12, 165);

    const coreHeat = surfToCore * 0.35 + (v.brakeTemp[i] - v.tyreTemp[i]) * 0.01;
    const coreCool = (v.tyreTemp[i] - (ambient + 32)) * (0.015 + 0.0006 * speed + 0.03 * wet);
    v.tyreTemp[i] = clamp(v.tyreTemp[i] + (coreHeat - coreCool) * dt, ambient + 15, 145);

    if (released && speed > 4) {
      const overheatMult = v.tyreSurfaceTemp[i] > spec.optTemp + 24 ? 1.55 : 1;
      const wearDelta = spec.wearRate * overheatMult * (0.35 + 0.65 * loadScale + (isFront ? v.lockupFront * 4.5 : v.wheelspin * 3.5)) * dt;
      v.wear[i] = Math.min(1, v.wear[i] + wearDelta);
    }
  }

  // 8. ERS battery (deploy on boost, harvest on brake/coast) & DRS flap
  v.ersDeploying = released && boost && v.ers > 0.02 && speed > 18;
  v.ersHarvesting = released && !v.ersDeploying && (brake > 0.15 || (throttle < 0.08 && speed > 30));
  if (v.ersDeploying) v.ers = Math.max(0, v.ers - 0.085 * dt);
  else if (v.ersHarvesting) v.ers = Math.min(1, v.ers + (0.058 * brake + 0.014) * dt);

  v.drsAvailable = released && wet < 0.25 && inDrsZone(s, trackLength, params.drsZones) && v.pitPhase === "none";
  const wantDrs = v.drsAvailable && throttle > 0.65 && brake < 0.1 && (boost || !manual || speed > 58);
  v.drsOpen += ((wantDrs ? 1 : 0) - v.drsOpen) * Math.min(1, 14 * dt);

  // 9. Turbo boost spool (smooth lag for authentic whistle & wastegate)
  const turboTarget = released ? clamp(throttle * 0.85 + (v.ersDeploying ? 0.15 : 0), 0.05, 1) : 0.25;
  v.turbo += (turboTarget - v.turbo) * Math.min(1, (turboTarget > v.turbo ? 4.5 : 8.5) * dt);

  // 10. Physically-driven titanium skid-block sparks: ride-height bottoming, vertical load, speed, kerb strike & impact energy
  const speedNorm = clamp((speed - 38) / 48, 0, 1);
  const loadNorm = clamp((v.loadN[2] + v.loadN[3]) / 14500, 0, 1.3);
  const bottomSpark = v.plankBottoming * speedNorm * loadNorm * 1.45;
  const kerbSpark = kerb > 0.45 && speed > 44 ? (kerb - 0.4) * speedNorm * 0.95 : 0;
  const contactSpark = v.impactEnergy * clamp(speed / 35, 0.3, 1.2) * 1.4;
  const wetDamp = 1 - wet * 0.55;
  const targetSparks = clamp((bottomSpark + kerbSpark) * wetDamp + contactSpark, 0, 1);
  v.sparks += (targetSparks - v.sparks) * Math.min(1, (targetSparks > v.sparks ? 28 : 14) * dt);

  // 11. Lap & sector timing + track limits
  if (released) {
    v.lapTime += dt;
    const s1 = params.sectors ? params.sectors[0] * trackLength : trackLength / 3;
    const s2 = params.sectors ? params.sectors[1] * trackLength : (trackLength * 2) / 3;
    const nextSector = (s < s1 ? 0 : s < s2 ? 1 : 2) as 0 | 1 | 2;
    if (nextSector !== v.sectorIdx) {
      const dur = v.lapTime - v.sectorStart;
      if (dur > 4 && dur < 120) {
        v.sectors[v.sectorIdx] = dur;
        const best = v.bestSectors[v.sectorIdx];
        if (best === null || dur < best) v.bestSectors[v.sectorIdx] = dur;
        else v.delta = dur - best;
      }
      v.sectorStart = v.lapTime;
      v.sectorIdx = nextSector;
    }
    if (manual && absD > 7.05 && v.pitPhase === "none") {
      v.offTrackTime += dt;
      if (v.offTrackTime > 0.45) {
        v.warnings++;
        v.offTrackTime = -1.8;
        if (v.warnings % 3 === 0) v.penaltySeconds += 5;
      }
    } else if (v.offTrackTime > 0) {
      v.offTrackTime = Math.max(0, v.offTrackTime - dt * 2);
    } else if (v.offTrackTime < 0) {
      v.offTrackTime = Math.min(0, v.offTrackTime + dt);
    }
  }

  // 12. Pit stop execution when requested and passing pit-lane entry window near start/finish
  const pitFrom = params.pitWindow ? params.pitWindow.from : trackLength + PIT_WINDOW.entry;
  const pitTo = params.pitWindow ? params.pitWindow.to : PIT_WINDOW.exit;
  if (v.pitPhase === "requested" && released && (s > pitFrom || s < pitTo)) {
    v.pitPhase = "entering";
    v.pitTimer = 0;
  } else if (v.pitPhase === "entering") {
    v.pitTimer += dt;
    if (v.pitTimer >= 2.2) {
      v.pitPhase = "stopped";
      v.pitTimer = 0;
    }
  } else if (v.pitPhase === "stopped") {
    v.pitTimer += dt;
    if (v.pitTimer >= PIT_STOP_SECONDS) {
      v.compound = v.nextCompound;
      const freshTemp = wet > 0.3 ? 68 : 86;
      v.wear = [0, 0, 0, 0];
      v.tyreTemp = [freshTemp, freshTemp, freshTemp, freshTemp];
      v.tyreSurfaceTemp = [freshTemp, freshTemp, freshTemp, freshTemp];
      v.damage = 0;
      v.pitStops++;
      v.pitPhase = "exiting";
      v.pitTimer = 0;
    }
  } else if (v.pitPhase === "exiting") {
    v.pitTimer += dt;
    if (v.pitTimer >= 2.4) {
      v.pitPhase = "none";
      v.pitTimer = 0;
    }
  }

  // 13. Race control flag state
  if (v.pitPhase !== "none") v.flag = "pit";
  else if (v.surface === "gravel" || v.lockup > 0.65 || v.impactEnergy > 0.3) v.flag = "yellow";
  else v.flag = "green";
}

/** Called when the player crosses the start/finish line to complete a lap. */
export function completeVehicleLap(v: VehicleState): void {
  if (v.lapTime < 25) return;
  const dur = v.lapTime - v.sectorStart;
  if (dur > 4 && dur < 120) {
    v.sectors[2] = dur;
    if (v.bestSectors[2] === null || dur < v.bestSectors[2]) v.bestSectors[2] = dur;
  }
  v.lastLap = v.lapTime;
  if (v.bestLap === null || v.lapTime < v.bestLap) v.bestLap = v.lapTime;
  v.delta = v.bestLap !== null ? v.lapTime - v.bestLap : null;
  v.lapTime = 0;
  v.sectorStart = 0;
  v.sectorIdx = 0;
}

/** Format lap seconds into authentic F1 timing format: M:SS.mmm */
export function formatLapTime(seconds: number | null): string {
  if (seconds === null || !Number.isFinite(seconds) || seconds <= 0) return "--:--.---";
  const mins = Math.floor(seconds / 60);
  const rem = seconds - mins * 60;
  const whole = Math.floor(rem);
  const ms = Math.floor((rem - whole) * 1000);
  return `${mins}:${String(whole).padStart(2, "0")}.${String(ms).padStart(3, "0")}`;
}
