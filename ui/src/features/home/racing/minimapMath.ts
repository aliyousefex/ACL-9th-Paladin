/**
 * Pure circuit projection and radar marker geometry for the bottom-left racing minimap.
 * Zero DOM or Three.js dependencies so every coordinate and marker rule is unit-testable in Node.
 */
import { circuit, wrap, type Track, type TrackPoint } from "./track.ts";

export type MinimapMode = "fixed" | "radar";
export type MinimapSize = "compact" | "large";

export interface TrackBounds {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
  spanX: number;
  spanZ: number;
}

export interface MinimapCarMarker {
  x: number;
  z: number;
  heading: number;
  colour: string;
  number: number;
  position: number;
  gap: number;
  nearby: boolean;
  lapping: boolean;
  inPit: boolean;
  virtual?: boolean;
}

export interface MinimapSnapshot {
  playerX: number;
  playerZ: number;
  playerHeading: number;
  playerInPit: boolean;
  playerPos: number;
  cars: MinimapCarMarker[];
}

export interface CachedTrackGeometry {
  bounds: TrackBounds;
  outline: readonly (readonly [number, number])[];
  drsSegments: readonly (readonly (readonly [number, number])[])[];
  pitLane: readonly (readonly [number, number])[];
  sectors: readonly { x: number; z: number; rx: number; rz: number; index: 1 | 2 }[];
  startFinish: { x: number; z: number; rx: number; rz: number };
}

const geoCache = new Map<string, CachedTrackGeometry>();

/** Compute static world-space polylines directly from any active circuit spline (cached by track.id). */
export function buildMinimapTrackGeometry(track: Track = circuit()): CachedTrackGeometry {
  const hit = geoCache.get(track.id);
  if (hit) return hit;

  let minX = Infinity;
  let maxX = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;
  const outline: [number, number][] = [];
  const stride = Math.max(1, Math.floor(track.count / 320));

  for (let i = 0; i < track.count; i += stride) {
    const p = track.table[i];
    outline.push([p.x, p.z]);
    if (p.x < minX) minX = p.x;
    if (p.x > maxX) maxX = p.x;
    if (p.z < minZ) minZ = p.z;
    if (p.z > maxZ) maxZ = p.z;
  }

  const scratch: TrackPoint = { s: 0, x: 0, y: 0, z: 0, tx: 0, tz: 0, rx: 0, rz: 0, curv: 0 };

  // DRS zone polylines aligned right along each circuit's real OpenF1 DRS zones (supports wrap past start/finish)
  const drsSegments: [number, number][][] = track.drsZones.map(({ from, to }) => {
    const seg: [number, number][] = [];
    const sFrom = from * track.length;
    const span = (to >= from ? to - from : 1 - from + to) * track.length;
    for (let d = 0; d <= span; d += 16) {
      track.into(wrap(sFrom + d, track.length), scratch);
      seg.push([scratch.x, scratch.z]);
    }
    track.into(wrap(sFrom + span, track.length), scratch);
    seg.push([scratch.x, scratch.z]);
    return seg;
  });

  // Pit lane bypass clearly offset beside the main straight across start/finish
  const pitLane: [number, number][] = [];
  const pitBack = track.length - track.pit.from;
  const pitTotal = pitBack + track.pit.to;
  for (let d = 0; d <= pitTotal; d += 16) {
    const s = wrap(track.pit.from + d, track.length);
    track.into(s, scratch);
    const blend = Math.sin((d / Math.max(1, pitTotal)) * Math.PI);
    const offset = 22 + 34 * blend;
    pitLane.push([scratch.x + scratch.rx * offset, scratch.z + scratch.rz * offset]);
  }

  const s1 = track.at(track.sectors[0] * track.length);
  const s2 = track.at(track.sectors[1] * track.length);
  const sf = track.at(0);

  const result: CachedTrackGeometry = {
    bounds: {
      minX,
      maxX,
      minZ,
      maxZ,
      spanX: Math.max(1, maxX - minX),
      spanZ: Math.max(1, maxZ - minZ),
    },
    outline,
    drsSegments,
    pitLane,
    sectors: [
      { x: s1.x, z: s1.z, rx: s1.rx, rz: s1.rz, index: 1 },
      { x: s2.x, z: s2.z, rx: s2.rx, rz: s2.rz, index: 2 },
    ],
    startFinish: { x: sf.x, z: sf.z, rx: sf.rx, rz: sf.rz },
  };
  geoCache.set(track.id, result);
  return result;
}

/** Project a world-space (x, z) point into pixel space [0..width, 0..height] preserving true circuit aspect ratio. */
export function projectTrackPoint(
  x: number,
  z: number,
  bounds: TrackBounds,
  width: number,
  height: number,
  pad: number,
): [number, number] {
  const usableW = Math.max(1, width - pad * 2);
  const usableH = Math.max(1, height - pad * 2);
  const scale = Math.min(usableW / bounds.spanX, usableH / bounds.spanZ);
  const drawW = bounds.spanX * scale;
  const drawH = bounds.spanZ * scale;
  const ox = (width - drawW) * 0.5;
  const oy = (height - drawH) * 0.5;
  return [ox + (x - bounds.minX) * scale, oy + (z - bounds.minZ) * scale];
}

/** Compute uniform metres-to-pixels scale for the cached minimap canvas. */
export function trackPixelScale(bounds: TrackBounds, width: number, height: number, pad: number): number {
  return Math.min(Math.max(1, width - pad * 2) / bounds.spanX, Math.max(1, height - pad * 2) / bounds.spanZ);
}
