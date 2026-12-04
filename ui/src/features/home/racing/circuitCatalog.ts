/**
 * Catalog of all driveable circuits in the 3D F1 game, plus localStorage preference persistence.
 *
 * The default "paladin" layout is the repository's original fictional 13-turn circuit (instant load, zero fetch).
 * Every real-world circuit layout below is streamed on demand from `ui/public/data/circuits/<id>.json`,
 * built by `scripts/build_circuit_data.py` from F1 timing centerlines cross-checked within ~1.5% against
 * the MIT-licensed `bacinger/f1-circuits` GeoJSON dataset and OpenF1 telemetry (sectors & DRS zones).
 * Zero ripped, paid, or trademarked 3D circuit assets or sponsor logos are used.
 */
import type { TimeOfDay, TyreCompound, WeatherCondition } from "./vehicle.ts";
import type { FpsCap } from "./timing.ts";
import type { MinimapMode, MinimapSize } from "./minimapMath.ts";

export type QualityPreset = "auto" | "low" | "medium" | "high" | "ultra";

export interface CircuitCatalogEntry {
  id: string;
  name: string;
  country: string;
  lengthM: number;
  turns: number;
  /** Path relative to public/ (null for built-in Paladin GP). */
  file: string | null;
  /** True when OpenF1 sector & DRS telemetry is present in the JSON. */
  hasTelemetry: boolean;
  /** Gentle parametric elevation amplitude in metres (0 for flat street circuits; 2D map data lacks Z). */
  elevationAmpM: number;
  /** True for figure-8 crossover circuits requiring a smooth overpass lift (Suzuka). */
  hasOverpass?: boolean;
  /** Suggested time of day when inspecting the circuit card. */
  typicalTimeOfDay: TimeOfDay;
  sourceNote: string;
}

export interface ExcludedCircuitNote {
  id: string;
  name: string;
  reason: string;
}

export const CIRCUIT_CATALOG: readonly CircuitCatalogEntry[] = [
  {
    id: "paladin",
    name: "Paladin Grand Prix",
    country: "Original",
    lengthM: 5060,
    turns: 13,
    file: null,
    hasTelemetry: true,
    elevationAmpM: 3.5,
    typicalTimeOfDay: "day",
    sourceNote: "Original fictional Catmull-Rom circuit included in repo",
  },
  {
    id: "monza",
    name: "Monza",
    country: "Italy",
    lengthM: 5793,
    turns: 11,
    file: "data/circuits/monza.json",
    hasTelemetry: true,
    elevationAmpM: 2.0,
    typicalTimeOfDay: "day",
    sourceNote: "OpenF1 telemetry + bacinger/f1-circuits (MIT)",
  },
  {
    id: "spa",
    name: "Spa-Francorchamps",
    country: "Belgium",
    lengthM: 7004,
    turns: 19,
    file: "data/circuits/spa.json",
    hasTelemetry: true,
    elevationAmpM: 12.0,
    typicalTimeOfDay: "day",
    sourceNote: "OpenF1 telemetry + bacinger/f1-circuits (MIT)",
  },
  {
    id: "silverstone",
    name: "Silverstone",
    country: "United Kingdom",
    lengthM: 5891,
    turns: 18,
    file: "data/circuits/silverstone.json",
    hasTelemetry: true,
    elevationAmpM: 2.5,
    typicalTimeOfDay: "day",
    sourceNote: "OpenF1 telemetry + bacinger/f1-circuits (MIT)",
  },
  {
    id: "monaco",
    name: "Monaco",
    country: "Monaco",
    lengthM: 3337,
    turns: 19,
    file: "data/circuits/monaco.json",
    hasTelemetry: true,
    elevationAmpM: 4.5,
    typicalTimeOfDay: "day",
    sourceNote: "OpenF1 telemetry + bacinger/f1-circuits (MIT)",
  },
  {
    id: "suzuka",
    name: "Suzuka",
    country: "Japan",
    lengthM: 5807,
    turns: 18,
    file: "data/circuits/suzuka.json",
    hasTelemetry: true,
    elevationAmpM: 6.0,
    hasOverpass: true,
    typicalTimeOfDay: "day",
    sourceNote: "OpenF1 telemetry + bacinger/f1-circuits (MIT); figure-8 overpass lifted automatically",
  },
  {
    id: "interlagos",
    name: "Interlagos",
    country: "Brazil",
    lengthM: 4309,
    turns: 15,
    file: "data/circuits/interlagos.json",
    hasTelemetry: true,
    elevationAmpM: 8.0,
    typicalTimeOfDay: "day",
    sourceNote: "OpenF1 telemetry + bacinger/f1-circuits (MIT)",
  },
  {
    id: "red_bull_ring",
    name: "Red Bull Ring",
    country: "Austria",
    lengthM: 4318,
    turns: 10,
    file: "data/circuits/red_bull_ring.json",
    hasTelemetry: true,
    elevationAmpM: 10.0,
    typicalTimeOfDay: "day",
    sourceNote: "OpenF1 telemetry + bacinger/f1-circuits (MIT)",
  },
  {
    id: "bahrain",
    name: "Bahrain",
    country: "Bahrain",
    lengthM: 5412,
    turns: 15,
    file: "data/circuits/bahrain.json",
    hasTelemetry: true,
    elevationAmpM: 2.5,
    typicalTimeOfDay: "night",
    sourceNote: "OpenF1 telemetry + bacinger/f1-circuits (MIT)",
  },
  {
    id: "jeddah",
    name: "Jeddah Corniche",
    country: "Saudi Arabia",
    lengthM: 6174,
    turns: 27,
    file: "data/circuits/jeddah.json",
    hasTelemetry: true,
    elevationAmpM: 0.8,
    typicalTimeOfDay: "night",
    sourceNote: "OpenF1 telemetry + bacinger/f1-circuits (MIT)",
  },
  {
    id: "albert_park",
    name: "Albert Park",
    country: "Australia",
    lengthM: 5278,
    turns: 14,
    file: "data/circuits/albert_park.json",
    hasTelemetry: true,
    elevationAmpM: 1.0,
    typicalTimeOfDay: "day",
    sourceNote: "OpenF1 telemetry + bacinger/f1-circuits (MIT)",
  },
  {
    id: "imola",
    name: "Imola",
    country: "Italy",
    lengthM: 4909,
    turns: 19,
    file: "data/circuits/imola.json",
    hasTelemetry: true,
    elevationAmpM: 5.5,
    typicalTimeOfDay: "day",
    sourceNote: "OpenF1 telemetry + bacinger/f1-circuits (MIT)",
  },
  {
    id: "miami",
    name: "Miami",
    country: "United States",
    lengthM: 5412,
    turns: 19,
    file: "data/circuits/miami.json",
    hasTelemetry: true,
    elevationAmpM: 0.8,
    typicalTimeOfDay: "day",
    sourceNote: "OpenF1 telemetry + bacinger/f1-circuits (MIT)",
  },
  {
    id: "catalunya",
    name: "Barcelona-Catalunya",
    country: "Spain",
    lengthM: 4657,
    turns: 14,
    file: "data/circuits/catalunya.json",
    hasTelemetry: true,
    elevationAmpM: 4.5,
    typicalTimeOfDay: "day",
    sourceNote: "OpenF1 telemetry + bacinger/f1-circuits (MIT)",
  },
  {
    id: "baku",
    name: "Baku City",
    country: "Azerbaijan",
    lengthM: 6003,
    turns: 20,
    file: "data/circuits/baku.json",
    hasTelemetry: true,
    elevationAmpM: 2.0,
    typicalTimeOfDay: "golden_hour",
    sourceNote: "OpenF1 telemetry + bacinger/f1-circuits (MIT)",
  },
  {
    id: "villeneuve",
    name: "Gilles Villeneuve",
    country: "Canada",
    lengthM: 4361,
    turns: 14,
    file: "data/circuits/villeneuve.json",
    hasTelemetry: true,
    elevationAmpM: 1.0,
    typicalTimeOfDay: "day",
    sourceNote: "OpenF1 telemetry + bacinger/f1-circuits (MIT)",
  },
  {
    id: "hungaroring",
    name: "Hungaroring",
    country: "Hungary",
    lengthM: 4381,
    turns: 14,
    file: "data/circuits/hungaroring.json",
    hasTelemetry: true,
    elevationAmpM: 5.5,
    typicalTimeOfDay: "day",
    sourceNote: "OpenF1 telemetry + bacinger/f1-circuits (MIT)",
  },
  {
    id: "zandvoort",
    name: "Zandvoort",
    country: "Netherlands",
    lengthM: 4259,
    turns: 14,
    file: "data/circuits/zandvoort.json",
    hasTelemetry: true,
    elevationAmpM: 4.0,
    typicalTimeOfDay: "day",
    sourceNote: "OpenF1 telemetry + bacinger/f1-circuits (MIT)",
  },
  {
    id: "marina_bay",
    name: "Marina Bay",
    country: "Singapore",
    lengthM: 4940,
    turns: 19,
    file: "data/circuits/marina_bay.json",
    hasTelemetry: true,
    elevationAmpM: 0.6,
    typicalTimeOfDay: "night",
    sourceNote: "OpenF1 telemetry + bacinger/f1-circuits (MIT)",
  },
  {
    id: "americas",
    name: "COTA Austin",
    country: "United States",
    lengthM: 5513,
    turns: 20,
    file: "data/circuits/americas.json",
    hasTelemetry: true,
    elevationAmpM: 8.5,
    typicalTimeOfDay: "day",
    sourceNote: "OpenF1 telemetry + bacinger/f1-circuits (MIT)",
  },
  {
    id: "rodriguez",
    name: "Hermanos Rodriguez",
    country: "Mexico",
    lengthM: 4304,
    turns: 17,
    file: "data/circuits/rodriguez.json",
    hasTelemetry: true,
    elevationAmpM: 1.0,
    typicalTimeOfDay: "day",
    sourceNote: "OpenF1 telemetry + bacinger/f1-circuits (MIT)",
  },
  {
    id: "yas_marina",
    name: "Yas Marina",
    country: "UAE",
    lengthM: 5281,
    turns: 16,
    file: "data/circuits/yas_marina.json",
    hasTelemetry: true,
    elevationAmpM: 1.5,
    typicalTimeOfDay: "golden_hour",
    sourceNote: "OpenF1 telemetry + bacinger/f1-circuits (MIT)",
  },
  {
    id: "losail",
    name: "Lusail",
    country: "Qatar",
    lengthM: 5419,
    turns: 16,
    file: "data/circuits/losail.json",
    hasTelemetry: true,
    elevationAmpM: 0.8,
    typicalTimeOfDay: "night",
    sourceNote: "OpenF1 telemetry + bacinger/f1-circuits (MIT)",
  },
  {
    id: "vegas",
    name: "Las Vegas Strip",
    country: "United States",
    lengthM: 6201,
    turns: 17,
    file: "data/circuits/vegas.json",
    hasTelemetry: true,
    elevationAmpM: 0.6,
    typicalTimeOfDay: "night",
    sourceNote: "OpenF1 telemetry + bacinger/f1-circuits (MIT)",
  },
  {
    id: "shanghai",
    name: "Shanghai",
    country: "China",
    lengthM: 5451,
    turns: 16,
    file: "data/circuits/shanghai.json",
    hasTelemetry: true,
    elevationAmpM: 2.0,
    typicalTimeOfDay: "day",
    sourceNote: "OpenF1 telemetry + bacinger/f1-circuits (MIT)",
  },
  {
    id: "istanbul",
    name: "Istanbul Park",
    country: "Turkey",
    lengthM: 5338,
    turns: 14,
    file: "data/circuits/istanbul.json",
    hasTelemetry: false,
    elevationAmpM: 7.5,
    typicalTimeOfDay: "day",
    sourceNote: "Timing centerline + bacinger/f1-circuits (MIT); sectors/DRS fallback (pre-OpenF1)",
  },
  {
    id: "ricard",
    name: "Paul Ricard",
    country: "France",
    lengthM: 5842,
    turns: 15,
    file: "data/circuits/ricard.json",
    hasTelemetry: false,
    elevationAmpM: 2.0,
    typicalTimeOfDay: "day",
    sourceNote: "Timing centerline + bacinger/f1-circuits (MIT); sectors/DRS fallback (2022 layout)",
  },
];

export const EXCLUDED_CIRCUITS: readonly ExcludedCircuitNote[] = [
  { id: "sepang", name: "Sepang", reason: "Exported as outline-only GeoJSON with zero resampled centerline points or metersPerUnit scale." },
  { id: "magny_cours", name: "Magny-Cours", reason: "Exported as outline-only GeoJSON with zero resampled centerline points or metersPerUnit scale." },
  { id: "marina_bay-2022", name: "Marina Bay (2022 layout)", reason: "2022 23-turn timing map is unavailable; modern 2023/2024 layout is included instead." },
];

export function findCircuitMeta(id: string): CircuitCatalogEntry {
  return CIRCUIT_CATALOG.find((c) => c.id === id) ?? CIRCUIT_CATALOG[0];
}

export interface RacingPrefs {
  circuitId: string;
  weather: WeatherCondition;
  timeOfDay: TimeOfDay;
  compound: TyreCompound;
  quality: QualityPreset;
  fpsCap: FpsCap;
  mapMode: MinimapMode;
  mapSize: MinimapSize;
  perfHud: boolean;
}

const PREFS_KEY = "paladin:racing-prefs:v1";

export const DEFAULT_RACING_PREFS: RacingPrefs = {
  circuitId: "paladin",
  weather: "dry",
  timeOfDay: "day",
  compound: "medium",
  quality: "auto",
  fpsCap: 0,
  mapMode: "fixed",
  mapSize: "compact",
  perfHud: false,
};

const VALID_WEATHER = new Set<WeatherCondition>(["dry", "overcast", "light_rain", "heavy_rain", "fog", "dynamic"]);
const VALID_TOD = new Set<TimeOfDay>(["day", "golden_hour", "night"]);
const VALID_COMPOUND = new Set<TyreCompound>(["soft", "medium", "hard", "inter", "wet"]);
const VALID_QUALITY = new Set<QualityPreset>(["auto", "low", "medium", "high", "ultra"]);
const VALID_FPS_CAP = new Set<FpsCap>([0, 30, 60]);
const VALID_MAP_MODE = new Set<MinimapMode>(["fixed", "radar"]);
const VALID_MAP_SIZE = new Set<MinimapSize>(["compact", "large"]);

export function loadRacingPrefs(): RacingPrefs {
  if (typeof window === "undefined") return { ...DEFAULT_RACING_PREFS };
  try {
    const raw = window.localStorage.getItem(PREFS_KEY);
    if (!raw) return { ...DEFAULT_RACING_PREFS };
    const parsed = JSON.parse(raw) as Partial<RacingPrefs>;
    return {
      circuitId: typeof parsed.circuitId === "string" && CIRCUIT_CATALOG.some((c) => c.id === parsed.circuitId) ? parsed.circuitId : DEFAULT_RACING_PREFS.circuitId,
      weather: parsed.weather && VALID_WEATHER.has(parsed.weather) ? parsed.weather : DEFAULT_RACING_PREFS.weather,
      timeOfDay: parsed.timeOfDay && VALID_TOD.has(parsed.timeOfDay) ? parsed.timeOfDay : DEFAULT_RACING_PREFS.timeOfDay,
      compound: parsed.compound && VALID_COMPOUND.has(parsed.compound) ? parsed.compound : DEFAULT_RACING_PREFS.compound,
      quality: parsed.quality && VALID_QUALITY.has(parsed.quality) ? parsed.quality : DEFAULT_RACING_PREFS.quality,
      fpsCap: typeof parsed.fpsCap === "number" && VALID_FPS_CAP.has(parsed.fpsCap as FpsCap) ? (parsed.fpsCap as FpsCap) : DEFAULT_RACING_PREFS.fpsCap,
      mapMode: parsed.mapMode && VALID_MAP_MODE.has(parsed.mapMode) ? parsed.mapMode : DEFAULT_RACING_PREFS.mapMode,
      mapSize: parsed.mapSize && VALID_MAP_SIZE.has(parsed.mapSize) ? parsed.mapSize : DEFAULT_RACING_PREFS.mapSize,
      perfHud: typeof parsed.perfHud === "boolean" ? parsed.perfHud : DEFAULT_RACING_PREFS.perfHud,
    };
  } catch {
    return { ...DEFAULT_RACING_PREFS };
  }
}

export function saveRacingPrefs(prefs: RacingPrefs): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(PREFS_KEY, JSON.stringify(prefs));
  } catch {
    /* private mode or blocked storage */
  }
}
