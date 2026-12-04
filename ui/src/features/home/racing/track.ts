/**
 * Formula 1 circuit spline builder in plain numbers (zero Three.js or DOM dependencies).
 *
 * Supports both:
 *  1. The default original "paladin" 13-turn fictional circuit (`circuit()`)
 *  2. All 26 real-world circuit layouts in `ui/public/data/circuits/*.json` (`buildTrackFromCircuitJson` / `loadCircuitTrack`),
 *     resampled every 2 m along a closed centripetal Catmull-Rom loop with automatic figure-8 overpass clearance (Suzuka),
 *     OpenF1 sector splits & DRS zones, reference cornering speeds, and pit-lane windows.
 */
import { findCircuitMeta, type CircuitCatalogEntry } from "./circuitCatalog.ts";

export interface TrackPoint {
  /** Distance along the lap, metres, in [0, length). */
  s: number;
  x: number;
  /** Height of the road surface. */
  y: number;
  z: number;
  /** Unit tangent in the ground plane (the direction of travel). */
  tx: number;
  tz: number;
  /** Unit vector to the driver's right in the ground plane: (-tz, tx). */
  rx: number;
  rz: number;
  /** Signed curvature in 1/m: positive turns right, negative turns left. */
  curv: number;
}

export interface Corner {
  /** Distance of the middle of the corner. */
  apex: number;
  from: number;
  to: number;
  /** +1 right-hander, -1 left-hander. */
  side: 1 | -1;
  /** Tightest radius inside the corner, metres. */
  radius: number;
}

export interface DrsZone {
  from: number;
  to: number;
}

export interface CircuitLayoutJson {
  id: string;
  samples?: [number, number][];
  metersPerUnit?: number | null;
  sectors?: number[];
  drs?: { from: number; to: number; lengthM?: number }[];
  direction?: string;
}

/** Waypoints (metres) of the original clockwise Paladin circuit: a 1 km main straight, back straight, hairpin, chicane. */
const WAYPOINTS: readonly (readonly [number, number])[] = [
  [-420, 0], [-200, 0], [60, 0], [330, 0], [560, 0], [700, 4],
  // turn 1 to 3: a braking zone into a quick right, left, right
  [790, 42], [830, 118], [800, 190], [724, 226], [660, 290],
  // turn 4 to 6: a long right-hander that opens onto the back straight
  [680, 382], [640, 470], [540, 512],
  // the back straight, westbound, with a flat-out left-right kink
  [380, 520], [220, 540], [70, 522], [-60, 530],
  // turn 7: the hairpin
  [-190, 548], [-262, 604], [-250, 690], [-170, 716],
  // turn 8 to 10: a fast left-right-left sequence
  [-80, 690], [0, 650], [66, 664], [112, 724], [60, 790],
  [-60, 826], [-250, 836], [-420, 790],
  // turn 11 to 13: the long left that feeds the main straight
  [-560, 690], [-610, 540], [-590, 380], [-520, 250], [-470, 110],
];

/** Gentle undulation: whole numbers of waves per lap keep the height continuous at the line. */
const HILLS = [
  { amp: 2.4, waves: 3, phase: 0.6 },
  { amp: 1.1, waves: 7, phase: 2.1 },
] as const;

/** Reference speeds: top speed on a straight, the grip limit in a corner, and how hard a car can brake or accelerate. */
const V_MAX = 86; // 310 km/h
const A_LAT = 36; // m/s^2, with downforce
const A_BRAKE = 42;
const A_ACCEL = 11;
const STEP = 2;

export const TRACK_HALF_WIDTH = 7;

type V2 = readonly [number, number];

/** Centripetal Catmull-Rom (Barry and Goldman): passes through every waypoint and never loops or cusps. */
function crPoint(p0: V2, p1: V2, p2: V2, p3: V2, t: number): V2 {
  const d = (a: V2, b: V2) => Math.pow(Math.hypot(b[0] - a[0], b[1] - a[1]), 0.5);
  const t0 = 0;
  const t1 = t0 + d(p0, p1);
  const t2 = t1 + d(p1, p2);
  const t3 = t2 + d(p2, p3);
  const tt = t1 + t * (t2 - t1);
  const mix = (a: V2, b: V2, ta: number, tb: number): V2 => {
    const k = tb === ta ? 0 : (tt - ta) / (tb - ta);
    return [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k];
  };
  const a1 = mix(p0, p1, t0, t1);
  const a2 = mix(p1, p2, t1, t2);
  const a3 = mix(p2, p3, t2, t3);
  const b1 = mix(a1, a2, t0, t2);
  const b2 = mix(a2, a3, t1, t3);
  return mix(b1, b2, t1, t2);
}

export interface Track {
  id: string;
  name: string;
  length: number;
  step: number;
  count: number;
  halfWidth: number;
  /** Normalized sector boundary fractions [s1, s2] in (0, 1). */
  sectors: [number, number];
  /** Normalized DRS zone intervals [from, to] in [0, 1) (may wrap past 1.0 -> 0.0). */
  drsZones: readonly DrsZone[];
  /** Pit lane window in metres along the lap (typically wraps across s = 0). */
  pit: { from: number; to: number };
  /** The road at distance s (wraps round the lap). */
  at(s: number): TrackPoint;
  /** Same, written into a caller-owned object so the per-frame code allocates nothing. */
  into(s: number, out: TrackPoint): TrackPoint;
  /** The speed a car can hold at s, m/s: the top speed on a straight, less where it has to brake or turn. */
  limit(s: number): number;
  /** Metres from s to the next corner that needs real braking (0 inside one). */
  runway(s: number): number;
  corners: Corner[];
  /** The longest flat-out run: where the lap starts, and how long it is. */
  straight: { from: number; length: number };
  /** The raw table, for building geometry. */
  table: readonly TrackPoint[];
}

export const wrap = (s: number, length: number): number => ((s % length) + length) % length;

/** The signed shortest distance from a to b round a lap of this length, in (-length/2, length/2]. */
export const gap = (from: number, to: number, length: number): number => {
  let d = (to - from) % length;
  if (d > length / 2) d -= length;
  else if (d <= -length / 2) d += length;
  return d;
};

function segIntersect(a: V2, b: V2, c: V2, d: V2): boolean {
  const ccw = (p: V2, q: V2, r: V2) => (r[1] - p[1]) * (q[0] - p[0]) > (q[1] - p[1]) * (r[0] - p[0]);
  return ccw(a, c, d) !== ccw(b, c, d) && ccw(a, b, c) !== ccw(a, b, d);
}

interface BuildTrackSpec {
  id: string;
  name: string;
  dense: V2[];
  rotateToOrigin: boolean;
  elevationAmpM: number;
  usePaladinHills: boolean;
  detectOverpass: boolean;
  sectors: [number, number];
  drsZones: readonly DrsZone[] | null;
}

function buildFromDense(spec: BuildTrackSpec): Track {
  const { dense } = spec;
  // 1. Arc length, then resample every STEP metres
  const cum: number[] = [0];
  for (let i = 1; i <= dense.length; i++) {
    const a = dense[i - 1];
    const b = dense[i % dense.length];
    cum.push(cum[i - 1] + Math.hypot(b[0] - a[0], b[1] - a[1]));
  }
  const total = cum[cum.length - 1];
  const count = Math.max(240, Math.round(total / STEP));
  const length = count * STEP;
  const pts: V2[] = [];
  let j = 0;
  for (let i = 0; i < count; i++) {
    const target = (i / count) * total;
    while (j + 1 < cum.length - 1 && cum[j + 1] < target) j++;
    const k = (target - cum[j]) / (cum[j + 1] - cum[j] || 1);
    const a = dense[j % dense.length];
    const b = dense[(j + 1) % dense.length];
    pts.push([a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k]);
  }

  let ring: V2[];
  if (spec.rotateToOrigin) {
    let start = 0;
    let best = Infinity;
    for (let i = 0; i < count; i++) {
      const [x, z] = pts[i];
      const score = Math.abs(x) + Math.abs(z) * 3;
      if (score < best) {
        best = score;
        start = i;
      }
    }
    ring = Array.from({ length: count }, (_, i) => pts[(i + start) % count]);
  } else {
    ring = pts;
  }

  // 2. Tangents & curvature (clamped gently so tight street hairpins stay clean and driveable)
  const W = 3;
  const tan: V2[] = ring.map((_, i) => {
    const a = ring[(i - W + count) % count];
    const b = ring[(i + W) % count];
    const dx = b[0] - a[0];
    const dz = b[1] - a[1];
    const m = Math.hypot(dx, dz) || 1;
    return [dx / m, dz / m];
  });
  const rawCurv = ring.map((_, i) => {
    const a = tan[(i - 2 + count) % count];
    const b = tan[(i + 2) % count];
    const dx = b[0] - a[0];
    const dz = b[1] - a[1];
    const t = tan[i];
    const k = (dx * -t[1] + dz * t[0]) / (4 * STEP);
    return Math.max(-0.085, Math.min(0.085, k));
  });
  const curv = rawCurv.map((_, i) => {
    let sum = 0;
    let weight = 0;
    for (let k = -3; k <= 3; k++) {
      const w = 4 - Math.abs(k);
      sum += rawCurv[(i + k + count) % count] * w;
      weight += w;
    }
    return sum / weight;
  });

  // 3. Detect figure-8 crossover (e.g. Suzuka) so the overpass segment clears the underpass cleanly
  let underIdx = -1;
  let overIdx = -1;
  if (spec.detectOverpass) {
    const stride = 6;
    const coarseN = Math.floor(count / stride);
    for (let a = 0; a < coarseN && overIdx < 0; a++) {
      const p1 = ring[(a * stride) % count];
      const p2 = ring[((a + 1) * stride) % count];
      for (let b = a + 6; b < coarseN; b++) {
        if (a === 0 && b >= coarseN - 6) continue;
        const p3 = ring[(b * stride) % count];
        const p4 = ring[((b + 1) * stride) % count];
        if (segIntersect(p1, p2, p3, p4)) {
          // Lift the later pass (b) smoothly over the earlier pass (a)
          underIdx = (a * stride) % count;
          overIdx = (b * stride) % count;
          break;
        }
      }
    }
  }

  // 4. Reference speed profile
  const lim = curv.map((k) => Math.min(V_MAX, Math.sqrt(A_LAT / Math.max(Math.abs(k), 1e-5))));
  for (let pass = 0; pass < 2; pass++) {
    for (let i = count * 2 - 1; i >= 0; i--) {
      const a = i % count;
      const b = (i + 1) % count;
      lim[a] = Math.min(lim[a], Math.sqrt(lim[b] * lim[b] + 2 * A_BRAKE * STEP));
    }
    for (let i = 0; i < count * 2; i++) {
      const a = i % count;
      const b = (i + 1) % count;
      lim[b] = Math.min(lim[b], Math.sqrt(lim[a] * lim[a] + 2 * A_ACCEL * STEP));
    }
  }

  const baseY = new Float32Array(count);
  for (let i = 0; i < count; i++) {
    const s = i * STEP;
    let y = 0;
    if (spec.usePaladinHills) {
      for (const h of HILLS) y += h.amp * Math.sin((2 * Math.PI * h.waves * s) / length + h.phase);
    } else if (spec.elevationAmpM > 0) {
      const amp = spec.elevationAmpM;
      y =
        amp * 0.62 * Math.sin((2 * Math.PI * 2 * s) / length + 0.5) +
        amp * 0.38 * Math.sin((2 * Math.PI * 5 * s) / length + 1.9);
    }
    baseY[i] = y;
  }

  const overpassLift = new Float32Array(count);
  if (overIdx >= 0 && underIdx >= 0) {
    const clearance = Math.max(7.6, baseY[underIdx] + 7.6 - baseY[overIdx]);
    const halfSpan = 55; // 110 m each side of crossover
    for (let off = -halfSpan; off <= halfSpan; off++) {
      const idx = (overIdx + off + count) % count;
      const u = off / halfSpan;
      overpassLift[idx] = clearance * 0.5 * (1 + Math.cos(u * Math.PI));
    }
  }

  const table: TrackPoint[] = ring.map(([x, z], i) => {
    const s = i * STEP;
    const y = baseY[i] + overpassLift[i];
    const [tx, tz] = tan[i];
    return { s, x, y, z, tx, tz, rx: -tz, rz: tx, curv: curv[i] };
  });

  // 5. Corners
  const corners: Corner[] = [];
  const slow = lim.map((v) => v < V_MAX * 0.78);
  let first = slow.findIndex((v) => !v);
  if (first < 0) first = 0;
  for (let c = 0; c < count; ) {
    const i = (first + c) % count;
    if (!slow[i]) {
      c++;
      continue;
    }
    let len = 0;
    let minR = Infinity;
    let sumK = 0;
    let apexIdx = i;
    let apexK = 0;
    while (len < count && slow[(i + len) % count]) {
      const k = curv[(i + len) % count];
      sumK += k;
      if (Math.abs(k) > apexK) {
        apexK = Math.abs(k);
        apexIdx = (i + len) % count;
      }
      minR = Math.min(minR, 1 / Math.max(Math.abs(k), 1e-6));
      len++;
    }
    corners.push({ apex: apexIdx * STEP, from: i * STEP, to: ((i + len) % count) * STEP, side: sumK >= 0 ? 1 : -1, radius: minR });
    c += len;
  }

  // 6. Longest flat-out run
  let bestFrom = 0;
  let bestLen = 0;
  const fast = lim.map((v) => v >= V_MAX * 0.94);
  const firstSlow = fast.findIndex((f) => !f);
  for (let c = 0; c < count; ) {
    const i = (Math.max(firstSlow, 0) + c) % count;
    if (!fast[i]) {
      c++;
      continue;
    }
    let len = 0;
    while (len < count && fast[(i + len) % count]) len++;
    if (len > bestLen) {
      bestLen = len;
      bestFrom = i;
    }
    c += len;
  }

  // 7. Runway to next braking zone
  const runwayTable = new Float32Array(count);
  let ahead = 0;
  for (let i = count * 2 - 1; i >= 0; i--) {
    const a = i % count;
    ahead = lim[a] < V_MAX * 0.84 ? 0 : ahead + STEP;
    if (i < count) runwayTable[a] = ahead;
  }

  const drsZones: readonly DrsZone[] =
    spec.drsZones && spec.drsZones.length > 0
      ? spec.drsZones
      : [
          {
            from: (bestFrom * STEP) / length,
            to: wrap(bestFrom * STEP + Math.max(260, bestLen * STEP * 0.85), length) / length,
          },
        ];

  const pitBack = Math.min(220, Math.round(length * 0.055));
  const pitFwd = Math.min(320, Math.round(length * 0.075));
  const pit = { from: length - pitBack, to: pitFwd };

  const at = (s: number, out: TrackPoint): TrackPoint => {
    const f = wrap(s, length) / STEP;
    const i = Math.floor(f);
    const k = f - i;
    const a = table[i % count];
    const b = table[(i + 1) % count];
    out.s = wrap(s, length);
    out.x = a.x + (b.x - a.x) * k;
    out.y = a.y + (b.y - a.y) * k;
    out.z = a.z + (b.z - a.z) * k;
    let tx = a.tx + (b.tx - a.tx) * k;
    let tz = a.tz + (b.tz - a.tz) * k;
    const m = Math.hypot(tx, tz) || 1;
    tx /= m;
    tz /= m;
    out.tx = tx;
    out.tz = tz;
    out.rx = -tz;
    out.rz = tx;
    out.curv = a.curv + (b.curv - a.curv) * k;
    return out;
  };

  return {
    id: spec.id,
    name: spec.name,
    length,
    step: STEP,
    count,
    halfWidth: TRACK_HALF_WIDTH,
    sectors: spec.sectors,
    drsZones,
    pit,
    at: (s) => at(s, { s: 0, x: 0, y: 0, z: 0, tx: 0, tz: 0, rx: 0, rz: 0, curv: 0 }),
    into: at,
    limit: (s) => {
      const f = wrap(s, length) / STEP;
      const i = Math.floor(f);
      const k = f - i;
      return lim[i % count] + (lim[(i + 1) % count] - lim[i % count]) * k;
    },
    runway: (s) => runwayTable[Math.floor(wrap(s, length) / STEP) % count],
    corners,
    straight: { from: bestFrom * STEP, length: bestLen * STEP },
    table,
  };
}

function buildPaladin(): Track {
  const n = WAYPOINTS.length;
  const dense: V2[] = [];
  const PER = 48;
  for (let i = 0; i < n; i++) {
    const p0 = WAYPOINTS[(i - 1 + n) % n];
    const p1 = WAYPOINTS[i];
    const p2 = WAYPOINTS[(i + 1) % n];
    const p3 = WAYPOINTS[(i + 2) % n];
    for (let k = 0; k < PER; k++) dense.push(crPoint(p0, p1, p2, p3, k / PER));
  }
  return buildFromDense({
    id: "paladin",
    name: "Paladin Grand Prix",
    dense,
    rotateToOrigin: true,
    elevationAmpM: 3.5,
    usePaladinHills: true,
    detectOverpass: false,
    sectors: [1 / 3, 2 / 3],
    drsZones: [
      { from: 0.0, to: 0.145 },
      { from: 0.415, to: 0.565 },
    ],
  });
}

/** Build a driveable 3D Track from an exported circuit JSON (`ui/public/data/circuits/<id>.json`). */
export function buildTrackFromCircuitJson(json: CircuitLayoutJson, meta: CircuitCatalogEntry): Track {
  const raw = json.samples ?? [];
  const mpu = json.metersPerUnit ?? 0;
  if (raw.length < 24 || !(mpu > 0)) {
    throw new Error(`Circuit "${meta.id}" has no valid centerline samples or metersPerUnit scale`);
  }

  // Subsample evenly (~120 control knots) for smooth Catmull-Rom curvature without timing-map quantization jitter
  const stride = Math.max(1, Math.round(raw.length / 120));
  const knots: V2[] = [];
  let sumX = 0;
  let sumZ = 0;
  for (let i = 0; i < raw.length; i += stride) {
    const x = raw[i][0] * mpu;
    const z = raw[i][1] * mpu;
    knots.push([x, z]);
    sumX += x;
    sumZ += z;
  }
  const cx = sumX / knots.length;
  const cz = sumZ / knots.length;
  const centered: V2[] = knots.map(([x, z]) => [x - cx, z - cz]);

  const n = centered.length;
  const dense: V2[] = [];
  const PER = 14;
  for (let i = 0; i < n; i++) {
    const p0 = centered[(i - 1 + n) % n];
    const p1 = centered[i];
    const p2 = centered[(i + 1) % n];
    const p3 = centered[(i + 2) % n];
    for (let k = 0; k < PER; k++) dense.push(crPoint(p0, p1, p2, p3, k / PER));
  }

  const sectors: [number, number] =
    Array.isArray(json.sectors) && json.sectors.length >= 2 && json.sectors[0] > 0.05 && json.sectors[1] < 0.95
      ? [json.sectors[0], json.sectors[1]]
      : [1 / 3, 2 / 3];

  const drsZones: DrsZone[] | null =
    Array.isArray(json.drs) && json.drs.length > 0
      ? json.drs.map((z) => ({ from: ((z.from % 1) + 1) % 1, to: ((z.to % 1) + 1) % 1 }))
      : null;

  return buildFromDense({
    id: meta.id,
    name: meta.name,
    dense,
    rotateToOrigin: false,
    elevationAmpM: meta.elevationAmpM,
    usePaladinHills: false,
    detectOverpass: Boolean(meta.hasOverpass),
    sectors,
    drsZones,
  });
}

let cachedPaladin: Track | null = null;
const trackCache = new Map<string, Track>();

/** The default Paladin circuit. Built on first use and shared. */
export function circuit(): Track {
  if (!cachedPaladin) {
    cachedPaladin = buildPaladin();
    trackCache.set("paladin", cachedPaladin);
  }
  return cachedPaladin;
}

/** Load and cache any circuit from CIRCUIT_CATALOG on demand (`~13 kB` JSON). */
export async function loadCircuitTrack(id: string): Promise<Track> {
  if (id === "paladin") return circuit();
  const hit = trackCache.get(id);
  if (hit) return hit;
  const meta = findCircuitMeta(id);
  if (!meta.file) return circuit();
  const base = typeof import.meta !== "undefined" && import.meta.env?.BASE_URL ? import.meta.env.BASE_URL : "/";
  const resp = await fetch(`${base}${meta.file}`);
  if (!resp.ok) throw new Error(`Failed to load circuit ${meta.id}: ${resp.status}`);
  const json = (await resp.json()) as CircuitLayoutJson;
  const built = buildTrackFromCircuitJson(json, meta);
  trackCache.set(meta.id, built);
  return built;
}

export { V_MAX, A_BRAKE, A_ACCEL, A_LAT };
