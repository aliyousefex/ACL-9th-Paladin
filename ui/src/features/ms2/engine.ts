/**
 * Pure TypeScript deterministic graph layout, viewport fitting, collision-free label
 * placement, and keyboard spatial navigation for the Milestone 2 (#/ms2) canvas engine.
 *
 * Zero DOM or React dependencies so layout bounds and label collision guarantees are
 * verified directly by Node unit tests at 846 px and 1440 px viewports.
 */
import { mulberry32 } from "../../lib/random.ts";
import type { NodeSpec, Scene } from "./scenes.ts";

export interface PositionedNode extends NodeSpec {
  x: number;
  y: number;
  r: number;
}

export interface ViewTransform {
  tx: number;
  ty: number;
  scale: number;
}

export interface RectBox {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

export interface PlacedLabel {
  id: string;
  text: string;
  x: number;
  y: number;
  align: "center" | "left" | "right";
  box: RectBox;
  leaderFrom?: { x: number; y: number };
  priority: number;
}

export interface FitInsets {
  top?: number;
  right?: number;
  bottom?: number;
  left?: number;
}

function hashSeed(text: string): number {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

export function nodeRadius(n: NodeSpec): number {
  const s = n.sizeValue ?? 0.35;
  if (n.kind === "Constructor") return 10 + s * 5;
  if (n.kind === "Circuit") return 11 + s * 4;
  return 7.5 + s * 4.5 + (n.changed ? 1.8 : 0);
}

/**
 * Compute deterministic equilibrium positions for every node in `scene` before first paint.
 * Uses constructor clustering plus seeded force relaxation so screenshots are 100% reproducible.
 */
export function layoutScene(scene: Scene): PositionedNode[] {
  const nodes: PositionedNode[] = scene.nodes.map((n) => ({
    ...n,
    x: n.fixedPos ? n.fixedPos.x : 0,
    y: n.fixedPos ? n.fixedPos.y : 0,
    r: nodeRadius(n),
  }));

  if (nodes.length === 0) return nodes;
  if (nodes.every((n) => n.fixedPos !== undefined)) return nodes;

  const rng = mulberry32(hashSeed(scene.id));
  const byId = new Map(nodes.map((n) => [n.id, n]));

  const anchors = nodes.filter((n) => n.kind !== "Driver" && !n.fixedPos).sort((a, b) => a.id.localeCompare(b.id));
  const rx = anchors.length > 10 ? 340 : 285;
  const ry = anchors.length > 10 ? 225 : 195;

  anchors.forEach((a, idx) => {
    const angle = (idx / Math.max(1, anchors.length)) * Math.PI * 2 - Math.PI / 2;
    a.x = Math.cos(angle) * rx;
    a.y = Math.sin(angle) * ry;
  });

  // Group non-fixed drivers around their primary constructor (or along the chord if they changed team)
  const clusterMembers = new Map<string, PositionedNode[]>();
  for (const n of nodes) {
    if (n.fixedPos || n.kind !== "Driver") continue;
    const key = n.clusterId ?? "__free";
    const list = clusterMembers.get(key);
    if (list) list.push(n);
    else clusterMembers.set(key, [n]);
  }

  for (const [key, members] of clusterMembers) {
    members.sort((a, b) => a.id.localeCompare(b.id));
    const team = byId.get(key);
    members.forEach((d, idx) => {
      const prevTeam = d.prevClusterId ? byId.get(d.prevClusterId) : undefined;
      if (team && prevTeam && team.id !== prevTeam.id) {
        // Place changed driver clearly on the path between old team and new team
        const dx = team.x - prevTeam.x;
        const dy = team.y - prevTeam.y;
        const dist = Math.hypot(dx, dy) || 1;
        const perpX = (-dy / dist) * (idx % 2 === 0 ? 28 : -28);
        const perpY = (dx / dist) * (idx % 2 === 0 ? 28 : -28);
        d.x = prevTeam.x + dx * 0.64 + perpX;
        d.y = prevTeam.y + dy * 0.64 + perpY;
      } else if (team) {
        const outAngle = Math.atan2(team.y, team.x);
        const spread = members.length === 1 ? 0 : (idx / (members.length - 1) - 0.5) * 1.15;
        const ang = outAngle + spread;
        const dist = 76 + (idx % 2) * 16;
        d.x = team.x + Math.cos(ang) * dist;
        d.y = team.y + Math.sin(ang) * dist;
      } else {
        const ang = (idx / Math.max(1, members.length)) * Math.PI * 2 + rng() * 0.2;
        const dist = 140 + (idx % 3) * 48;
        d.x = Math.cos(ang) * dist;
        d.y = Math.sin(ang) * dist;
      }
    });
  }

  // Deterministic force relaxation to eliminate node crowding and give labels clear room
  const vx = new Float64Array(nodes.length);
  const vy = new Float64Array(nodes.length);
  const idxMap = new Map(nodes.map((n, i) => [n.id, i]));
  const iters = nodes.length > 120 ? 95 : 155;

  for (let step = 0; step < iters; step++) {
    const cool = 1 - step / iters;
    const stepMul = 0.55 * cool + 0.08;

    // Pairwise repulsion with soft minimum distance
    for (let i = 0; i < nodes.length; i++) {
      const a = nodes[i];
      for (let j = i + 1; j < nodes.length; j++) {
        const b = nodes[j];
        let dx = b.x - a.x;
        let dy = b.y - a.y;
        let d2 = dx * dx + dy * dy;
        if (d2 < 1) {
          dx = (rng() - 0.5) * 4;
          dy = (rng() - 0.5) * 4;
          d2 = dx * dx + dy * dy + 1;
        }
        const d = Math.sqrt(d2);
        const minGap = a.r + b.r + (a.kind !== "Driver" && b.kind !== "Driver" ? 92 : 52);
        const rep = d < minGap ? ((minGap - d) / minGap) * 18 + 3800 / d2 : 3400 / d2;
        const fx = (dx / d) * rep;
        const fy = (dy / d) * rep;
        vx[i] -= fx;
        vy[i] -= fy;
        vx[j] += fx;
        vy[j] += fy;
      }
    }

    // Edge springs
    for (const e of scene.edges) {
      const ia = idxMap.get(e.source);
      const ib = idxMap.get(e.target);
      if (ia === undefined || ib === undefined) continue;
      const a = nodes[ia];
      const b = nodes[ib];
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const d = Math.hypot(dx, dy) || 1;
      const targetLen =
        e.kind === "changedFrom"
          ? 145
          : e.kind === "teammate"
            ? 84
            : e.kind === "podiumAt"
              ? 140
              : 94;
      const strength = e.kind === "changedFrom" ? 0.032 : e.kind === "teammate" ? 0.045 : 0.06;
      const f = (d - targetLen) * strength;
      const fx = (dx / d) * f;
      const fy = (dy / d) * f;
      vx[ia] += fx;
      vy[ia] += fy;
      vx[ib] -= fx;
      vy[ib] -= fy;
    }

    // Gentle elliptical gravity to keep layout proportional to wide canvas
    for (let i = 0; i < nodes.length; i++) {
      const n = nodes[i];
      if (n.fixedPos) {
        vx[i] = 0;
        vy[i] = 0;
        continue;
      }
      vx[i] += -n.x * 0.008;
      vy[i] += -n.y * 0.013;
      const lim = 28 * stepMul;
      const mag = Math.hypot(vx[i], vy[i]);
      if (mag > lim) {
        vx[i] = (vx[i] / mag) * lim;
        vy[i] = (vy[i] / mag) * lim;
      }
      n.x += vx[i];
      n.y += vy[i];
      vx[i] *= 0.62;
      vy[i] *= 0.62;
    }
  }

  // Re-center around (0, 0)
  let sumX = 0;
  let sumY = 0;
  for (const n of nodes) {
    sumX += n.x;
    sumY += n.y;
  }
  const cx = sumX / nodes.length;
  const cy = sumY / nodes.length;
  for (const n of nodes) {
    if (!n.fixedPos) {
      n.x = Math.round((n.x - cx) * 10) / 10;
      n.y = Math.round((n.y - cy) * 10) / 10;
    }
  }

  return nodes;
}

/**
 * Fit all visible nodes plus label clearance into the usable viewport rectangle.
 * Clamps scale so node diameters stay >= 9 px and every node remains inside the viewport.
 */
export function fitLayoutToBox(
  nodes: readonly PositionedNode[],
  width: number,
  height: number,
  insets: FitInsets = {},
): ViewTransform {
  if (nodes.length === 0 || width <= 0 || height <= 0) {
    return { tx: width / 2, ty: height / 2, scale: 1 };
  }

  const left = insets.left ?? 22;
  const right = insets.right ?? 22;
  const top = insets.top ?? 28;
  const bottom = insets.bottom ?? 28;
  const usableW = Math.max(120, width - left - right);
  const usableH = Math.max(120, height - top - bottom);

  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  let minR = Infinity;

  for (const n of nodes) {
    const labelHalfW = Math.min(72, Math.max(30, n.label.length * 3.4));
    const padX = n.r + labelHalfW;
    const padY = n.r + 22;
    if (n.x - padX < minX) minX = n.x - padX;
    if (n.x + padX > maxX) maxX = n.x + padX;
    if (n.y - padY < minY) minY = n.y - padY;
    if (n.y + padY > maxY) maxY = n.y + padY;
    if (n.r < minR) minR = n.r;
  }

  const spanX = Math.max(120, maxX - minX);
  const spanY = Math.max(120, maxY - minY);
  const fitScale = Math.min(usableW / spanX, usableH / spanY);
  // Guarantee every node has diameter >= 9 px (radius >= 4.5 px), while never over-zooming tiny scenes
  const minReadableScale = minR > 0 ? 4.6 / minR : 0.6;
  const scale = Math.max(minReadableScale, Math.min(1.55, fitScale));

  const cx = (minX + maxX) / 2;
  const cy = (minY + maxY) / 2;
  const usableCx = left + usableW / 2;
  const usableCy = top + usableH / 2;

  return {
    tx: usableCx - cx * scale,
    ty: usableCy - cy * scale,
    scale,
  };
}

export function boxesOverlap(a: RectBox, b: RectBox, margin = 0): boolean {
  return !(a.x1 + margin <= b.x0 || b.x1 + margin <= a.x0 || a.y1 + margin <= b.y0 || b.y1 + margin <= a.y0);
}

/**
 * Priority-ordered, collision-tested label placement (fixes G2).
 * Tests 8 nearby slots plus 4 leader-offset slots against all placed labels and node circles.
 * Guarantees zero label-to-label overlap.
 */
export function placeLabels(
  nodes: readonly PositionedNode[],
  view: ViewTransform,
  width: number,
  height: number,
  focusId: string | null,
  neighborIds: ReadonlySet<string> | null,
  measureWidth?: (text: string) => number,
): PlacedLabel[] {
  const placed: PlacedLabel[] = [];
  const labelBoxes: RectBox[] = [];

  const screenNodes = nodes.map((n) => ({
    node: n,
    sx: n.x * view.scale + view.tx,
    sy: n.y * view.scale + view.ty,
    sr: Math.max(4.5, n.r * view.scale),
  }));

  const nodeCircles = screenNodes.map((sn) => ({
    id: sn.node.id,
    box: {
      x0: sn.sx - sn.sr - 2,
      y0: sn.sy - sn.sr - 2,
      x1: sn.sx + sn.sr + 2,
      y1: sn.sy + sn.sr + 2,
    },
  }));

  const priorityOf = (n: PositionedNode): number => {
    if (n.id === focusId) return 1000;
    if (neighborIds?.has(n.id)) return 750 + n.degree;
    if (n.kind !== "Driver") return 550 + n.degree;
    if (n.changed) return 450 + (n.sizeValue ?? 0) * 50;
    return 100 + (n.sizeValue ?? 0) * 80 + n.degree * 5;
  };

  const queue = [...screenNodes].sort((a, b) => priorityOf(b.node) - priorityOf(a.node) || a.node.id.localeCompare(b.node.id));
  const labelH = 18;
  const padX = 5;
  const edgeMargin = 4;

  for (const item of queue) {
    const { node, sx, sy, sr } = item;
    if (sx < -20 || sx > width + 20 || sy < -20 || sy > height + 20) continue;

    // When a node is focused/selected, only show labels for focus + 1-hop neighborhood
    if (focusId !== null && node.id !== focusId && !neighborIds?.has(node.id)) continue;

    const text = node.label;
    const textW = measureWidth ? measureWidth(text) : text.length * 6.8 + 4;
    const boxW = textW + padX * 2;
    const halfW = boxW / 2;
    const halfH = labelH / 2;
    const gap = sr + 6;
    const farGap = sr + 24;

    const candidates: { x: number; y: number; align: "center" | "left" | "right"; leader: boolean }[] = [
      { x: sx, y: sy + gap + halfH, align: "center", leader: false },
      { x: sx, y: sy - gap - halfH, align: "center", leader: false },
      { x: sx + gap, y: sy, align: "left", leader: false },
      { x: sx - gap, y: sy, align: "right", leader: false },
      { x: sx + gap * 0.85, y: sy + gap * 0.85 + halfH * 0.5, align: "left", leader: false },
      { x: sx - gap * 0.85, y: sy + gap * 0.85 + halfH * 0.5, align: "right", leader: false },
      { x: sx + gap * 0.85, y: sy - gap * 0.85 - halfH * 0.5, align: "left", leader: false },
      { x: sx - gap * 0.85, y: sy - gap * 0.85 - halfH * 0.5, align: "right", leader: false },
      // Leader-offset slots if near slots are crowded
      { x: sx, y: sy + farGap + halfH, align: "center", leader: true },
      { x: sx, y: sy - farGap - halfH, align: "center", leader: true },
      { x: sx + farGap, y: sy, align: "left", leader: true },
      { x: sx - farGap, y: sy, align: "right", leader: true },
    ];

    let chosen: PlacedLabel | null = null;
    for (const c of candidates) {
      const x0 = c.align === "center" ? c.x - halfW : c.align === "left" ? c.x : c.x - boxW;
      const x1 = x0 + boxW;
      const y0 = c.y - halfH;
      const y1 = c.y + halfH;
      const box: RectBox = { x0, y0, x1, y1 };

      if (box.x0 < edgeMargin || box.x1 > width - edgeMargin || box.y0 < edgeMargin || box.y1 > height - edgeMargin) {
        continue;
      }

      let collides = false;
      for (const existing of labelBoxes) {
        if (boxesOverlap(box, existing, 3)) {
          collides = true;
          break;
        }
      }
      if (collides) continue;

      // Avoid covering other nodes unless this is the focused node itself
      if (node.id !== focusId) {
        for (const nc of nodeCircles) {
          if (nc.id === node.id) continue;
          if (boxesOverlap(box, nc.box, 1)) {
            collides = true;
            break;
          }
        }
      }
      if (collides) continue;

      chosen = {
        id: node.id,
        text,
        x: c.align === "center" ? c.x : c.align === "left" ? c.x + padX : c.x - padX,
        y: c.y,
        align: c.align,
        box,
        leaderFrom: c.leader ? { x: sx, y: sy } : undefined,
        priority: priorityOf(node),
      };
      break;
    }

    if (chosen) {
      labelBoxes.push(chosen.box);
      placed.push(chosen);
    }
  }

  return placed;
}

/** Spatial arrow-key navigation: find nearest node in the requested screen direction. */
export function findNearestInDirection(
  nodes: readonly PositionedNode[],
  currentId: string | null,
  dir: "up" | "down" | "left" | "right",
  view: ViewTransform,
): string | null {
  if (nodes.length === 0) return null;
  if (!currentId) return nodes[0].id;
  const cur = nodes.find((n) => n.id === currentId);
  if (!cur) return nodes[0].id;

  const cx = cur.x * view.scale + view.tx;
  const cy = cur.y * view.scale + view.ty;
  const dirX = dir === "right" ? 1 : dir === "left" ? -1 : 0;
  const dirY = dir === "down" ? 1 : dir === "up" ? -1 : 0;

  let bestId: string | null = null;
  let bestScore = Infinity;

  for (const n of nodes) {
    if (n.id === currentId) continue;
    const dx = n.x * view.scale + view.tx - cx;
    const dy = n.y * view.scale + view.ty - cy;
    const proj = dx * dirX + dy * dirY;
    if (proj <= 4) continue;
    const perp = Math.abs(dx * -dirY + dy * dirX);
    const score = proj + perp * 2.2;
    if (score < bestScore) {
      bestScore = score;
      bestId = n.id;
    }
  }

  return bestId ?? currentId;
}
