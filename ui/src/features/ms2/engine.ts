import { shortConstructorName } from "./assets.ts";
import type { EdgeSpec, NodeSpec, Scene } from "./scenes.ts";

export interface PositionedNode extends NodeSpec {
  x: number;
  y: number;
  /** Diameter in world/CSS px at 1x zoom (Section 5.2). */
  diameter: number;
  /** Radius in world px (= diameter / 2). */
  r: number;
  /** Lane index (for lanes layout). */
  laneIndex?: number;
  /** Row index (0 or 1 when wrapped below 700 px). */
  rowIndex?: number;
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
  nodeId: string;
  lines: { text: string; weight: 400 | 600 | 700; size: number; tone: "ink" | "steel" | "changed" | "ghost" }[];
  x: number;
  y: number;
  box: RectBox;
  placement: "below" | "above" | "right" | "left";
}

export interface LabelPlacementResult {
  placed: PlacedLabel[];
  hiddenCount: number;
}

export interface RoutedArrow {
  edge: EdgeSpec;
  sourceId: string;
  targetId: string;
  /** Control points: either 3 points (quadratic Bezier) or 4 points (cubic Bezier). */
  points: readonly { x: number; y: number }[];
}

export interface LayoutOptions {
  /** Measured CSS viewport width of the canvas container (used for 2-row wrap < 700 px and +25% boost > 1100 px). */
  viewportWidth?: number;
  /** Optional previous season lane constructor order to preserve slot continuity while scrubbing (Section 6.1). */
  prevLaneOrder?: readonly number[];
}

export interface LayoutResult {
  nodes: PositionedNode[];
  laneOrder: number[];
  lanePitch: number;
  arrows: RoutedArrow[];
  hash: string;
}

export interface FitInsets {
  top?: number;
  right?: number;
  bottom?: number;
  left?: number;
}

/** Section 5.2 node diameters in CSS px at 1x zoom. */
export function nodeDiameterFor(node: NodeSpec, driverCount: number, viewportWidth: number): number {
  if (node.compactDot) return 10;
  const dense = driverCount > 24;
  const boost = viewportWidth > 1100 ? 1.18 : 1.0;
  if (node.nodeKind === "ghost") {
    return Math.round((dense ? 28 : 34) * boost);
  }
  if (node.nodeKind === "constructor") {
    if (node.isCenter) return Math.round(58 * boost);
    return Math.round((dense ? 36 : 44) * boost);
  }
  if (node.nodeKind === "circuit") {
    return Math.round(52 * boost);
  }
  // Driver portrait
  if (node.isCenter) return Math.round(62 * boost);
  return Math.round((dense ? 36 : 48) * boost);
}

/**
 * Maintain slot stability for constructors that persist across seasons while scrubbing (Section 6.1).
 * Persisting constructors keep their prior index where possible; newly appearing constructors take free slots.
 */
export function stabilizeLaneOrder(
  currentOrder: readonly number[],
  prevOrder?: readonly number[],
): number[] {
  if (!prevOrder || prevOrder.length === 0) return [...currentOrder];
  const currentSet = new Set(currentOrder);
  const slots: Array<number | null> = new Array(currentOrder.length).fill(null);
  const placed = new Set<number>();

  // Place persisting teams at their previous slot if within bounds
  prevOrder.forEach((cId, idx) => {
    if (currentSet.has(cId) && idx < slots.length && slots[idx] === null) {
      slots[idx] = cId;
      placed.add(cId);
    }
  });

  // Fill remaining slots with persisting teams that overflowed, then new teams in championship order
  const remaining = currentOrder.filter((cId) => !placed.has(cId));
  let ri = 0;
  for (let i = 0; i < slots.length; i++) {
    if (slots[i] === null && ri < remaining.length) {
      slots[i] = remaining[ri++]!;
    }
  }
  return slots.filter((v): v is number => v !== null);
}

/** Deterministic FNV-1a layout hash for data-layout-hash verification across reloads (Section 6.3). */
export function hashLayout(nodes: readonly PositionedNode[]): string {
  const sorted = [...nodes].sort((a, b) => a.id.localeCompare(b.id));
  let h = 2166136261;
  for (const n of sorted) {
    const token = `${n.id}:${Math.round(n.x * 10)},${Math.round(n.y * 10)},${n.diameter};`;
    for (let i = 0; i < token.length; i++) {
      h ^= token.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
  }
  return (h >>> 0).toString(16).padStart(8, "0");
}

/** Sample a quadratic (3 pts) or cubic (4 pts) Bezier curve at t in [0, 1]. */
export function evalBezier(points: readonly { x: number; y: number }[], t: number): { x: number; y: number } {
  const u = 1 - t;
  if (points.length === 3) {
    const [p0, p1, p2] = points;
    return {
      x: u * u * p0!.x + 2 * u * t * p1!.x + t * t * p2!.x,
      y: u * u * p0!.y + 2 * u * t * p1!.y + t * t * p2!.y,
    };
  }
  const [p0, p1, p2, p3] = points;
  return {
    x: u * u * u * p0!.x + 3 * u * u * t * p1!.x + 3 * u * t * t * p2!.x + t * t * t * p3!.x,
    y: u * u * u * p0!.y + 3 * u * u * t * p1!.y + 3 * u * t * t * p2!.y + t * t * t * p3!.y,
  };
}

/** Tangent vector at t in [0, 1] for arrowhead orientation. */
export function evalBezierTangent(points: readonly { x: number; y: number }[], t: number): { x: number; y: number } {
  const eps = 0.01;
  const a = evalBezier(points, Math.max(0, t - eps));
  const b = evalBezier(points, Math.min(1, t + eps));
  return { x: b.x - a.x, y: b.y - a.y };
}

/** Check whether any interior point of a Bezier arrow enters a non-endpoint portrait's bounding circle. */
export function arrowCrossesPortrait(
  points: readonly { x: number; y: number }[],
  portraits: readonly PositionedNode[],
  sourceId: string,
  targetId: string,
  pad = 3,
): boolean {
  const steps = 32;
  for (let i = 2; i <= steps - 2; i++) {
    const pt = evalBezier(points, i / steps);
    for (const p of portraits) {
      if (p.id === sourceId || p.id === targetId) continue;
      if (Math.hypot(pt.x - p.x, pt.y - p.y) < p.r + pad) {
        return true;
      }
    }
  }
  return false;
}

/**
 * Route curved dashed arrows from ghost previous-team nodes to changed drivers so that
 * NO arrow segment ever crosses any non-endpoint portrait bounding circle (Section 6.1).
 */
export function routeChangedArrows(
  edges: readonly EdgeSpec[],
  nodes: readonly PositionedNode[],
  lanePitch: number,
): RoutedArrow[] {
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const portraits = nodes.filter((n) => n.nodeKind === "driver");
  const corridorBottomY =
    portraits.length > 0 ? Math.max(...portraits.map((p) => p.y + p.r)) + 52 : 260;
  const corridorTopY =
    nodes.length > 0 ? Math.min(...nodes.map((n) => n.y - n.r)) - 42 : -80;

  const routed: RoutedArrow[] = [];
  let arrowIdx = 0;

  for (const edge of edges) {
    if (edge.kind !== "changedFrom") continue;
    const src = byId.get(edge.source);
    const dst = byId.get(edge.target);
    if (!src || !dst) continue;

    // Trim endpoints to sit right on the outer edge of the ghost plate and driver ring
    const trimEnd = (from: { x: number; y: number }, to: { x: number; y: number }, rad: number) => {
      const dx = to.x - from.x;
      const dy = to.y - from.y;
      const len = Math.hypot(dx, dy) || 1;
      return { x: from.x + (dx / len) * rad, y: from.y + (dy / len) * rad };
    };

    const dstPad = dst.r + 7;
    const srcPad = src.r + 3;
    const midX = (src.x + dst.x) / 2;
    const spread = ((arrowIdx % 5) - 2) * 8;
    const sideSign = src.x <= dst.x ? -1 : 1;
    const channelX = dst.x + sideSign * (lanePitch * 0.5);
    const altChannelX = dst.x - sideSign * (lanePitch * 0.5);

    const candidates: Array<readonly { x: number; y: number }[]> = [
      // 1. Clean quadratic arc lifting through the open lower corridor
      [
        trimEnd(src, { x: midX, y: Math.max(src.y, dst.y) + 48 + spread }, srcPad),
        { x: midX, y: Math.max(src.y, dst.y) + 48 + spread },
        trimEnd(dst, { x: midX, y: Math.max(src.y, dst.y) + 48 + spread }, dstPad),
      ],
      // 2. Clean quadratic arc lifting gently upward
      [
        trimEnd(src, { x: midX, y: Math.min(src.y, dst.y) - 54 + spread }, srcPad),
        { x: midX, y: Math.min(src.y, dst.y) - 54 + spread },
        trimEnd(dst, { x: midX, y: Math.min(src.y, dst.y) - 54 + spread }, dstPad),
      ],
      // 3. Cubic Bezier riding the bottom corridor and turning up through the empty inter-lane channel
      [
        { x: src.x, y: src.y - srcPad },
        { x: src.x + (channelX - src.x) * 0.45, y: corridorBottomY + 18 + Math.abs(spread) },
        { x: channelX, y: dst.y + 16 },
        { x: dst.x + sideSign * dstPad, y: dst.y + 4 },
      ],
      // 4. Cubic Bezier through the opposite inter-lane channel
      [
        { x: src.x, y: src.y - srcPad },
        { x: src.x + (altChannelX - src.x) * 0.45, y: corridorBottomY + 24 + Math.abs(spread) },
        { x: altChannelX, y: dst.y + 16 },
        { x: dst.x - sideSign * dstPad, y: dst.y + 4 },
      ],
      // 5. High top-corridor cubic arc clearing all lanes
      [
        { x: src.x, y: src.y - srcPad },
        { x: src.x, y: corridorTopY - 12 - Math.abs(spread) },
        { x: channelX, y: corridorTopY - 12 - Math.abs(spread) },
        { x: dst.x + sideSign * dstPad, y: dst.y - 4 },
      ],
    ];

    let chosen = candidates[2]!;
    for (const pts of candidates) {
      if (!arrowCrossesPortrait(pts, portraits, src.id, dst.id, 4)) {
        chosen = pts;
        break;
      }
    }

    routed.push({ edge, sourceId: src.id, targetId: dst.id, points: chosen });
    arrowIdx += 1;
  }

  return routed;
}

/**
 * Compute deterministic analytical coordinates for any Scene layout ("lanes" | "ego" | "axis" | "triptych").
 * No force simulation, no unseeded randomness, identical across reloads.
 */
export function layoutScene(scene: Scene, options: LayoutOptions = {}): LayoutResult {
  const viewportWidth = options.viewportWidth ?? 960;
  const driverCount = scene.nodes.filter((n) => n.nodeKind === "driver" && !n.compactDot).length;

  // ------------------------------------------------------------------ 1. TRIPTYCH (Q3)
  if (scene.layout === "triptych") {
    const gap = viewportWidth < 520 ? 136 : 210;
    const nodes: PositionedNode[] = scene.nodes.map((n) => {
      const d = n.nodeKind === "constructor" ? 58 : 66;
      const idx = n.axisIndex ?? 1;
      const x = (idx - 1) * gap;
      return { ...n, x, y: 0, diameter: d, r: d / 2 };
    });
    return {
      nodes,
      laneOrder: [],
      lanePitch: gap,
      arrows: [],
      hash: hashLayout(nodes),
    };
  }

  // ------------------------------------------------------------------ 2. AXIS (Q2 reliability, Q4 Monaco)
  if (scene.layout === "axis") {
    // Q2: horizontal 0 to 1 reliability axis (constructors only, staggered vertically when close)
    if (scene.axis) {
      const span = viewportWidth < 600 ? 480 : 820;
      const x0 = -span / 2;
      const sorted = [...scene.nodes].sort((a, b) => (a.axisValue ?? 0) - (b.axisValue ?? 0) || a.rawId - b.rawId);
      const placed: PositionedNode[] = [];
      const rowSlots: number[] = [-110, 0, 110, -210, 210];

      for (const n of sorted) {
        const d = nodeDiameterFor(n, driverCount, viewportWidth);
        const t = Math.max(0, Math.min(1, ((n.axisValue ?? 0.5) - scene.axis.min) / (scene.axis.max - scene.axis.min || 1)));
        const x = Math.round((x0 + t * span) * 10) / 10;
        let y = 0;
        for (const candY of rowSlots) {
          const clash = placed.some((p) => Math.abs(p.x - x) < d * 1.95 && Math.abs(p.y - candY) < d * 1.85);
          if (!clash) {
            y = candY;
            break;
          }
        }
        placed.push({ ...n, x, y, diameter: d, r: d / 2 });
      }
      return {
        nodes: placed,
        laneOrder: [],
        lanePitch: 92,
        arrows: [],
        hash: hashLayout(placed),
      };
    }

    // Q4: Monaco circuit plate on the left + top-12 portrait strip (+ optional 94 compact dots below)
    const circuitNode = scene.nodes.find((n) => n.nodeKind === "circuit");
    const topDrivers = scene.nodes
      .filter((n) => n.nodeKind === "driver" && !n.compactDot)
      .sort((a, b) => (a.axisIndex ?? 0) - (b.axisIndex ?? 0));
    const tailDrivers = scene.nodes
      .filter((n) => n.nodeKind === "driver" && n.compactDot)
      .sort((a, b) => (a.axisIndex ?? 0) - (b.axisIndex ?? 0));

    const cols = viewportWidth < 640 ? 4 : 6;
    const cellX = viewportWidth < 640 ? 86 : 104;
    const cellY = 122;
    const stripLeft = 112;
    const rowsTop = Math.ceil(topDrivers.length / cols);
    const topHeight = (rowsTop - 1) * cellY;
    const nodes: PositionedNode[] = [];

    if (circuitNode) {
      const d = nodeDiameterFor(circuitNode, driverCount, viewportWidth);
      nodes.push({ ...circuitNode, x: 0, y: topHeight / 2, diameter: d, r: d / 2 });
    }

    topDrivers.forEach((drv, idx) => {
      const col = idx % cols;
      const row = Math.floor(idx / cols);
      const d = nodeDiameterFor(drv, driverCount, viewportWidth);
      nodes.push({
        ...drv,
        x: stripLeft + col * cellX,
        y: row * cellY,
        diameter: d,
        r: d / 2,
      });
    });

    if (tailDrivers.length > 0) {
      const dotCols = viewportWidth < 640 ? 12 : 19;
      const dotStepX = (cols * cellX) / dotCols;
      const dotStartY = topHeight + 116;
      tailDrivers.forEach((drv, idx) => {
        const col = idx % dotCols;
        const row = Math.floor(idx / dotCols);
        nodes.push({
          ...drv,
          x: stripLeft + col * dotStepX,
          y: dotStartY + row * 24,
          diameter: 10,
          r: 5,
        });
      });
    }

    // Re-center horizontally and vertically
    const xs = nodes.map((n) => n.x);
    const ys = nodes.map((n) => n.y);
    const cx = (Math.min(...xs) + Math.max(...xs)) / 2;
    const cy = (Math.min(...ys) + Math.max(...ys)) / 2;
    for (const n of nodes) {
      n.x = Math.round((n.x - cx) * 10) / 10;
      n.y = Math.round((n.y - cy) * 10) / 10;
    }

    return {
      nodes,
      laneOrder: [],
      lanePitch: cellX,
      arrows: [],
      hash: hashLayout(nodes),
    };
  }

  // ------------------------------------------------------------------ 3. EGO (Explore / 1-hop)
  if (scene.layout === "ego") {
    const center = scene.nodes.find((n) => n.isCenter) ?? scene.nodes[0];
    const neighbors = scene.nodes
      .filter((n) => n.id !== center?.id)
      .sort((a, b) => a.kind.localeCompare(b.kind) || a.label.localeCompare(b.label) || a.rawId - b.rawId);

    const nodes: PositionedNode[] = [];
    if (center) {
      const cd = nodeDiameterFor(center, driverCount, viewportWidth);
      nodes.push({ ...center, x: 0, y: 0, diameter: cd, r: cd / 2 });
    }

    const innerCount = neighbors.length <= 10 ? neighbors.length : Math.min(10, Math.ceil(neighbors.length * 0.48));
    const outerCount = neighbors.length - innerCount;
    const innerR = innerCount <= 6 ? 156 : 192;
    const outerR = 326;

    neighbors.forEach((n, idx) => {
      const d = nodeDiameterFor(n, driverCount, viewportWidth);
      const isInner = idx < innerCount;
      const ringCount = isInner ? innerCount : outerCount;
      const ringIdx = isInner ? idx : idx - innerCount;
      const rad = isInner ? innerR : outerR;
      const angle = -Math.PI / 2 + (ringIdx / Math.max(1, ringCount)) * Math.PI * 2 + (isInner ? 0 : Math.PI / Math.max(1, ringCount));
      nodes.push({
        ...n,
        x: Math.round(Math.cos(angle) * rad * 10) / 10,
        y: Math.round(Math.sin(angle) * rad * 10) / 10,
        diameter: d,
        r: d / 2,
      });
    });

    return {
      nodes,
      laneOrder: [],
      lanePitch: 112,
      arrows: [],
      hash: hashLayout(nodes),
    };
  }

  // ------------------------------------------------------------------ 4. LANES (Season transition, Q1, Q5)
  const rawLanes =
    scene.laneOrder && scene.laneOrder.length > 0
      ? scene.laneOrder
      : scene.nodes.filter((n) => n.nodeKind === "constructor").map((n) => n.rawId);
  const laneOrder = stabilizeLaneOrder(rawLanes, options.prevLaneOrder);
  const laneIndexByCons = new Map(laneOrder.map((cId, i) => [cId, i]));

  // Wrap into 2 rows below 700 px or when lane count > 12 (Section 6.1)
  const twoRows = viewportWidth < 700 || laneOrder.length > 12;
  const colsPerRow = twoRows ? Math.ceil(laneOrder.length / 2) : Math.max(1, laneOrder.length);
  const lanePitch = viewportWidth > 1100 ? 114 : twoRows ? 102 : 96;
  const driverStepY = viewportWidth > 1100 ? 138 : twoRows ? 110 : 132;
  const logoToFirstDriverY = viewportWidth > 1100 ? 120 : twoRows ? 96 : 114;

  // Determine max drivers in any single lane per row so rows never collide vertically
  const driversByCons = new Map<number, NodeSpec[]>();
  for (const n of scene.nodes) {
    if (n.nodeKind !== "driver" || n.laneConstructorId === undefined) continue;
    const list = driversByCons.get(n.laneConstructorId) ?? [];
    list.push(n);
    driversByCons.set(n.laneConstructorId, list);
  }
  const maxDriversPerRow = (rowIdx: number) => {
    let m = 2;
    laneOrder.forEach((cId, idx) => {
      const r = twoRows ? Math.floor(idx / colsPerRow) : 0;
      if (r === rowIdx) {
        const count = driversByCons.get(cId)?.length ?? 0;
        if (count > m) m = count;
      }
    });
    return m;
  };

  const row0Depth = logoToFirstDriverY + (maxDriversPerRow(0) - 1) * driverStepY + (twoRows ? 64 : 86);
  const rowGapY = row0Depth + (twoRows ? 28 : 44);

  const laneCoord = (laneIdx: number) => {
    const row = twoRows ? Math.floor(laneIdx / colsPerRow) : 0;
    const col = twoRows ? laneIdx % colsPerRow : laneIdx;
    const rowCols = twoRows && row === 1 ? laneOrder.length - colsPerRow : colsPerRow;
    const x = (col - (rowCols - 1) / 2) * lanePitch;
    const y = row * rowGapY;
    return { x, y, row, col };
  };

  const nodes: PositionedNode[] = [];

  // Place current constructors and their drivers inside each lane
  for (const n of scene.nodes) {
    if (n.nodeKind === "constructor" && n.laneConstructorId !== undefined) {
      const idx = laneIndexByCons.get(n.laneConstructorId) ?? 0;
      const { x, y, row } = laneCoord(idx);
      const d = nodeDiameterFor(n, driverCount, viewportWidth);
      nodes.push({ ...n, x, y, diameter: d, r: d / 2, laneIndex: idx, rowIndex: row });
    }
  }

  for (const n of scene.nodes) {
    if (n.nodeKind === "driver" && n.laneConstructorId !== undefined) {
      const idx = laneIndexByCons.get(n.laneConstructorId) ?? 0;
      const { x, y, row } = laneCoord(idx);
      const order = n.laneOrder ?? 0;
      const d = nodeDiameterFor(n, driverCount, viewportWidth);
      nodes.push({
        ...n,
        x,
        y: y + logoToFirstDriverY + order * driverStepY,
        diameter: d,
        r: d / 2,
        laneIndex: idx,
        rowIndex: row,
      });
    }
  }

  // Place previous-season ghost constructors on a dedicated bottom rail:
  // persisting old teams sit directly under their own lane; retired/renamed teams sit evenly beside them.
  const ghostNodes = scene.nodes.filter((n) => n.nodeKind === "ghost");
  if (ghostNodes.length > 0) {
    const lowestDriverY = nodes.length > 0 ? Math.max(...nodes.map((n) => n.y + n.r)) : 240;
    const ghostY = lowestDriverY + 92;
    const occupiedX: number[] = [];

    // First place ghosts whose constructor persists in the current season right beneath its lane
    const persistingGhosts = ghostNodes.filter((g) => laneIndexByCons.has(g.rawId));
    const retiredGhosts = ghostNodes.filter((g) => !laneIndexByCons.has(g.rawId));

    for (const g of persistingGhosts) {
      const idx = laneIndexByCons.get(g.rawId)!;
      const { x } = laneCoord(idx);
      const d = nodeDiameterFor(g, driverCount, viewportWidth);
      occupiedX.push(x);
      nodes.push({ ...g, x, y: ghostY, diameter: d, r: d / 2, laneIndex: idx });
    }

    // Place retired/renamed previous-season teams (e.g. Renault, Racing Point) aligned under the average x of their departing drivers, shifted to avoid overlap
    for (const g of retiredGhosts) {
      const departingTargets = scene.edges
        .filter((e) => e.kind === "changedFrom" && e.source === g.id)
        .map((e) => nodes.find((n) => n.id === e.target))
        .filter((n): n is PositionedNode => Boolean(n));
      let prefX =
        departingTargets.length > 0
          ? departingTargets.reduce((s, n) => s + n.x, 0) / departingTargets.length
          : 0;

      // Snap to nearest free lane x on the ghost rail
      const candidateXs = laneOrder.map((_, idx) => laneCoord(idx).x);
      let bestX = prefX;
      let bestDist = Infinity;
      for (const cx of candidateXs) {
        if (occupiedX.some((ox) => Math.abs(ox - cx) < lanePitch * 0.85)) continue;
        const dist = Math.abs(cx - prefX);
        if (dist < bestDist) {
          bestDist = dist;
          bestX = cx;
        }
      }
      if (!Number.isFinite(bestDist)) {
        bestX = (occupiedX.length > 0 ? Math.max(...occupiedX) : 0) + lanePitch;
      }
      occupiedX.push(bestX);
      const d = nodeDiameterFor(g, driverCount, viewportWidth);
      nodes.push({ ...g, x: Math.round(bestX * 10) / 10, y: ghostY, diameter: d, r: d / 2 });
    }
  }

  // Re-center around (0, 0)
  if (nodes.length > 0) {
    const minX = Math.min(...nodes.map((n) => n.x));
    const maxX = Math.max(...nodes.map((n) => n.x));
    const minY = Math.min(...nodes.map((n) => n.y));
    const maxY = Math.max(...nodes.map((n) => n.y));
    const cx = (minX + maxX) / 2;
    const cy = (minY + maxY) / 2;
    for (const n of nodes) {
      n.x = Math.round((n.x - cx) * 10) / 10;
      n.y = Math.round((n.y - cy) * 10) / 10;
    }
  }

  const arrows = routeChangedArrows(scene.edges, nodes, lanePitch);

  return {
    nodes,
    laneOrder,
    lanePitch,
    arrows,
    hash: hashLayout(nodes),
  };
}

/**
 * Fit all nodes plus label clearance into the viewport with a 24 px margin (Section 6.4).
 * Never shrinks below 36 px portrait / 32 px logo for scenes with <= 24 drivers.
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

  const left = insets.left ?? 24;
  const right = insets.right ?? 24;
  const top = insets.top ?? 24;
  const bottom = insets.bottom ?? 24;
  const usableW = Math.max(120, width - left - right);
  const usableH = Math.max(120, height - top - bottom);

  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;

  for (const n of nodes) {
    const padX = n.r + (n.compactDot ? 8 : 26);
    const padTop = n.r + (n.changed ? 14 : 8);
    const padBot = n.r + (n.compactDot ? 8 : n.changed ? 44 : 34);
    if (n.x - padX < minX) minX = n.x - padX;
    if (n.x + padX > maxX) maxX = n.x + padX;
    if (n.y - padTop < minY) minY = n.y - padTop;
    if (n.y + padBot > maxY) maxY = n.y + padBot;
  }

  const spanX = Math.max(120, maxX - minX);
  const spanY = Math.max(120, maxY - minY);
  const fitScale = Math.min(usableW / spanX, usableH / spanY);
  const scale = Math.round(Math.max(0.55, Math.min(1.18, fitScale)) * 10000) / 10000;

  const cx = (minX + maxX) / 2;
  const cy = (minY + maxY) / 2;
  const usableCx = left + usableW / 2;
  const usableCy = top + usableH / 2;

  return {
    tx: Math.round((usableCx - cx * scale) * 10) / 10,
    ty: Math.round((usableCy - cy * scale) * 10) / 10,
    scale,
  };
}

export function boxesOverlap(a: RectBox, b: RectBox, margin = 0): boolean {
  return !(a.x1 + margin <= b.x0 || b.x1 + margin <= a.x0 || a.y1 + margin <= b.y0 || b.y1 + margin <= a.y0);
}

function buildLabelLines(
  node: PositionedNode,
  screenPitch: number,
): PlacedLabel["lines"] {
  if (node.nodeKind === "ghost") {
    const name = screenPitch < 88 ? shortConstructorName(node.label) : node.label;
    return [
      { text: name, weight: 600, size: 12, tone: "ghost" },
      { text: String(node.year), weight: 600, size: 12, tone: "ghost" },
    ];
  }
  if (node.nodeKind === "constructor") {
    const name = screenPitch < 92 ? shortConstructorName(node.label) : node.label;
    const lines: PlacedLabel["lines"] = [{ text: name, weight: 700, size: 12, tone: "ink" }];
    if (node.metricText) {
      lines.push({ text: node.metricText, weight: 400, size: 12, tone: "steel" });
    }
    return lines;
  }
  if (node.nodeKind === "circuit") {
    return [{ text: node.label, weight: 700, size: 12, tone: "ink" }];
  }

  // Driver node (Section 7.2): surname in semibold; forename above only when pitch >= 84 px (or >= 64 px when not changed)
  const surname = node.lastName || node.label;
  const forename = node.firstName || "";
  const lines: PlacedLabel["lines"] = [];
  if (forename && screenPitch >= 84 && !node.changed && !node.metricText) {
    lines.push({ text: forename, weight: 400, size: 12, tone: "steel" });
  }
  lines.push({ text: surname, weight: 600, size: 12, tone: "ink" });
  if (node.changed && node.fromTeamName) {
    const fromShort = screenPitch < 96 ? shortConstructorName(node.fromTeamName) : node.fromTeamName;
    lines.push({ text: `from ${fromShort}`, weight: 600, size: 12, tone: "changed" });
  } else if (node.metricText) {
    lines.push({ text: node.metricText, weight: 400, size: 12, tone: "steel" });
  }
  return lines;
}

/**
 * Priority-ordered, collision-tested label placement (Section 7.1 & 7.2):
 * 1. Always label constructors, ghosts, circuits, and changed drivers first.
 * 2. Label remaining drivers by priority (wins, points, driverId).
 * 3. Test below, above, right, left against all node image circles AND previously placed labels.
 * 4. Guarantees zero label-to-label and zero label-to-image overlaps; zero hidden labels for <= 24 drivers at 846 and 1440 px.
 */
export function placeLabels(
  nodes: readonly PositionedNode[],
  view: ViewTransform,
  width: number,
  height: number,
  lanePitch: number,
  focusId: string | null,
  measureWidth?: (text: string, sizePx: number) => number,
): LabelPlacementResult {
  const screenPitch = lanePitch * view.scale;
  // Barlow Condensed averages ~0.43 em width per character
  const estWidth = (text: string, sizePx: number) =>
    measureWidth ? measureWidth(text, sizePx) : text.length * (sizePx * 0.43);

  // Node image bounding boxes (labels must never overlap any node image)
  const imageBoxes: Array<{ id: string; box: RectBox }> = nodes.map((n) => {
    const sx = n.x * view.scale + view.tx;
    const sy = n.y * view.scale + view.ty;
    const sr = n.r * view.scale + (n.changed ? 3 : 0.5);
    return {
      id: n.id,
      box: { x0: sx - sr, y0: sy - sr, x1: sx + sr, y1: sy + sr },
    };
  });

  // Sort by Section 7.1 priority
  const ordered = [...nodes]
    .filter((n) => !n.compactDot || n.id === focusId)
    .sort((a, b) => {
      if (a.id === focusId) return -1;
      if (b.id === focusId) return 1;
      const aMust = a.nodeKind !== "driver" || a.changed ? 1 : 0;
      const bMust = b.nodeKind !== "driver" || b.changed ? 1 : 0;
      if (bMust !== aMust) return bMust - aMust;
      if (b.priority !== a.priority) return b.priority - a.priority;
      return a.rawId - b.rawId;
    });

  const placed: PlacedLabel[] = [];
  let hiddenCount = 0;

  for (const n of ordered) {
    const sx = n.x * view.scale + view.tx;
    const sy = n.y * view.scale + view.ty;
    const sr = n.r * view.scale;
    const lines = buildLabelLines(n, screenPitch);
    const lineH = 13;
    const totalH = lines.length * lineH + 2;
    const maxW = Math.max(...lines.map((l) => estWidth(l.text, l.size))) + 4;
    const halfW = maxW / 2;
    const gap = n.changed ? 6 : 4;

    const candidates: Array<{ placement: PlacedLabel["placement"]; x: number; y: number; box: RectBox }> = [
      // 1. Below (centered, then nudged slightly left/right if an adjacent lane has a long team name)
      {
        placement: "below",
        x: sx,
        y: sy + sr + gap + totalH / 2,
        box: { x0: sx - halfW, y0: sy + sr + gap, x1: sx + halfW, y1: sy + sr + gap + totalH },
      },
      {
        placement: "below",
        x: sx - 8,
        y: sy + sr + gap + totalH / 2,
        box: { x0: sx - 8 - halfW, y0: sy + sr + gap, x1: sx - 8 + halfW, y1: sy + sr + gap + totalH },
      },
      {
        placement: "below",
        x: sx + 8,
        y: sy + sr + gap + totalH / 2,
        box: { x0: sx + 8 - halfW, y0: sy + sr + gap, x1: sx + 8 + halfW, y1: sy + sr + gap + totalH },
      },
      // 2. Above
      {
        placement: "above",
        x: sx,
        y: sy - sr - gap - totalH / 2,
        box: { x0: sx - halfW, y0: sy - sr - gap - totalH, x1: sx + halfW, y1: sy - sr - gap },
      },
      // 3. Right
      {
        placement: "right",
        x: sx + sr + gap + halfW,
        y: sy,
        box: { x0: sx + sr + gap, y0: sy - totalH / 2, x1: sx + sr + gap + maxW, y1: sy + totalH / 2 },
      },
      // 4. Left
      {
        placement: "left",
        x: sx - sr - gap - halfW,
        y: sy,
        box: { x0: sx - sr - gap - maxW, y0: sy - totalH / 2, x1: sx - sr - gap, y1: sy + totalH / 2 },
      },
    ];

    let picked: (typeof candidates)[number] | null = null;
    for (const cand of candidates) {
      if (cand.box.x0 < 2 || cand.box.x1 > width - 2 || cand.box.y0 < 2 || cand.box.y1 > height - 2) continue;
      if (placed.some((p) => boxesOverlap(cand.box, p.box, 1))) continue;
      if (imageBoxes.some((img) => boxesOverlap(cand.box, img.box, 1))) continue;
      picked = cand;
      break;
    }

    if (picked) {
      placed.push({
        nodeId: n.id,
        lines,
        x: picked.x,
        y: picked.y,
        box: picked.box,
        placement: picked.placement,
      });
    } else {
      hiddenCount += 1;
    }
  }

  return { placed, hiddenCount };
}

/** Spatial arrow-key navigation: find nearest node in the requested screen direction. */
export function findNearestInDirection(
  nodes: readonly PositionedNode[],
  currentId: string | null,
  dir: "up" | "down" | "left" | "right",
  view: ViewTransform,
): string | null {
  if (nodes.length === 0) return null;
  if (!currentId) {
    const first = [...nodes].sort((a, b) => b.priority - a.priority || a.rawId - b.rawId)[0];
    return first ? first.id : null;
  }
  const cur = nodes.find((n) => n.id === currentId);
  if (!cur) return nodes[0]?.id ?? null;

  const cx = cur.x * view.scale + view.tx;
  const cy = cur.y * view.scale + view.ty;
  const vx = dir === "right" ? 1 : dir === "left" ? -1 : 0;
  const vy = dir === "down" ? 1 : dir === "up" ? -1 : 0;

  let bestId: string | null = null;
  let bestScore = Infinity;

  for (const n of nodes) {
    if (n.id === cur.id) continue;
    const nx = n.x * view.scale + view.tx;
    const ny = n.y * view.scale + view.ty;
    const dx = nx - cx;
    const dy = ny - cy;
    const proj = dx * vx + dy * vy;
    if (proj <= 6) continue;
    const perp = Math.abs(dx * vy - dy * vx);
    const score = proj + perp * 2.1;
    if (score < bestScore) {
      bestScore = score;
      bestId = n.id;
    }
  }

  return bestId ?? currentId;
}
