import { useEffect, useMemo, useRef, useState } from "react";
import {
  constructorAccentColor,
  constructorLogoAsset,
  constructorShortCode,
  driverInitials,
  driverPortraitAsset,
} from "./assets.ts";
import {
  evalBezier,
  evalBezierTangent,
  findNearestInDirection,
  fitLayoutToBox,
  layoutScene,
  placeLabels,
  type LayoutResult,
  type PositionedNode,
  type RoutedArrow,
  type ViewTransform,
} from "./engine.ts";
import type { NodeSpec, Scene } from "./scenes.ts";
import { SpriteManager, spriteLod, type SpriteSpec } from "./sprites.ts";

export interface Ms2GraphCanvasProps {
  scene: Scene;
  selectedId: string | null;
  externalHighlightId?: string | null;
  onSelect: (node: NodeSpec | null) => void;
  onHoverNode?: (id: string | null) => void;
  onFocusNode: (node: NodeSpec) => void;
  /** Optional shared lane order ref across season scrubs to keep persisting teams locked in slot. */
  prevLaneOrder?: readonly number[];
  onLaneOrderChange?: (order: number[]) => void;
  minHeight?: number;
  className?: string;
}

const CANVAS_BG = "#0b0c10";
const AXIS_RULE = "#343c4a";
const LINK_RACED = "rgba(182, 190, 204, 0.28)";
const LINK_RACED_HI = "rgba(242, 242, 240, 0.88)";
const LINK_CHANGED = "#e10600";
const LINK_CHANGED_HI = "#ff5a4d";
const LINK_BRACKET = "#7dd3b0";
const LINK_PATH = "#f2f2f0";
const LINK_PODIUM = "rgba(96, 165, 250, 0.42)";
const WIN_RING = "#e8b931";
const INK_LIGHT = "#f2f2f0";
const INK_STEEL = "#b9c0cc";
const INK_GHOST = "#959ead";
const INK_CHANGED = "#ff786e";
const CIRCUIT_BLUE = "#58a6ff";

const TWEEN_MS = 450;
const GHOST_FADE_MS = 200;

/** Shared sprite manager across canvas instances (hard 300-sprite LRU cap per Section 5.3). */
const sharedSprites = new SpriteManager();

function toSpriteSpec(n: PositionedNode): SpriteSpec {
  if (n.nodeKind === "driver") {
    return {
      kind: "driver",
      id: n.id,
      driverId: n.rawId,
      firstName: n.firstName ?? "",
      lastName: n.lastName ?? n.label,
      teamId: n.teamId ?? 0,
      teamName: n.teamName ?? "",
      year: n.year,
      changed: n.changed,
    };
  }
  if (n.nodeKind === "circuit") {
    return {
      kind: "circuit",
      id: n.id,
      circuitId: n.rawId,
      name: n.label,
      country: n.country ?? n.nationality,
    };
  }
  return {
    kind: n.nodeKind === "ghost" ? "ghost" : "constructor",
    id: n.id,
    constructorId: n.rawId,
    name: n.label,
    year: n.year,
  };
}

function strokeBezier(ctx: CanvasRenderingContext2D, pts: readonly { x: number; y: number }[]): void {
  ctx.beginPath();
  ctx.moveTo(pts[0]!.x, pts[0]!.y);
  if (pts.length === 3) {
    ctx.quadraticCurveTo(pts[1]!.x, pts[1]!.y, pts[2]!.x, pts[2]!.y);
  } else if (pts.length >= 4) {
    ctx.bezierCurveTo(pts[1]!.x, pts[1]!.y, pts[2]!.x, pts[2]!.y, pts[3]!.x, pts[3]!.y);
  }
  ctx.stroke();
}

function drawArrowhead(
  ctx: CanvasRenderingContext2D,
  tip: { x: number; y: number },
  tangent: { x: number; y: number },
  size: number,
  color: string,
): void {
  const angle = Math.atan2(tangent.y, tangent.x);
  ctx.save();
  ctx.translate(tip.x, tip.y);
  ctx.rotate(angle);
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.moveTo(0, 0);
  ctx.lineTo(-size, -size * 0.55);
  ctx.lineTo(-size * 0.72, 0);
  ctx.lineTo(-size, size * 0.55);
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}

/** Small flat wins count ring beside portrait (Section 8 Q1/Q4: numeral inside 1 px ring, never rays). */
function drawWinBadge(ctx: CanvasRenderingContext2D, sx: number, sy: number, sr: number, wins: number): void {
  const bx = sx + sr * 0.74;
  const by = sy - sr * 0.72;
  const br = Math.max(8, Math.min(10.5, sr * 0.4));
  ctx.save();
  ctx.beginPath();
  ctx.arc(bx, by, br, 0, Math.PI * 2);
  ctx.fillStyle = CANVAS_BG;
  ctx.fill();
  ctx.strokeStyle = WIN_RING;
  ctx.lineWidth = 1.25;
  ctx.stroke();

  ctx.fillStyle = INK_LIGHT;
  ctx.font = `700 ${wins >= 10 ? 9.5 : 10.5}px "Barlow Condensed", sans-serif`;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(String(wins), bx, by + 0.5);
  ctx.restore();
}

/** Compact 56 px portrait or logo inside the flat hover tooltip (Section 9.1). */
function TooltipMedia({ node }: { node: PositionedNode }) {
  if (node.nodeKind === "driver") {
    const asset = driverPortraitAsset(node.rawId);
    const fail = sharedSprites.isForcedFail(node.id);
    if (asset && !fail) {
      return (
        <img
          src={asset.url}
          alt=""
          width={56}
          height={56}
          className="h-14 w-14 shrink-0 rounded-full border border-control object-cover"
          style={{ objectPosition: `${Math.round(asset.focus[0] * 100)}% ${Math.round(asset.focus[1] * 100)}%` }}
        />
      );
    }
    const initials = driverInitials(node.firstName ?? "", node.lastName ?? node.label);
    return (
      <span
        aria-hidden="true"
        className="flex h-14 w-14 shrink-0 items-center justify-center rounded-full border border-control bg-panel2 font-display text-[1.25rem] font-bold text-ink"
      >
        {initials}
      </span>
    );
  }
  if (node.nodeKind === "constructor" || node.nodeKind === "ghost") {
    const asset = constructorLogoAsset(node.rawId, node.label);
    const fail = sharedSprites.isForcedFail(node.id);
    if (asset && !fail) {
      return (
        <span className="flex h-14 w-14 shrink-0 items-center justify-center border border-control bg-panel2 p-2">
          <img
            src={asset.url}
            alt=""
            className="max-h-full max-w-full object-contain"
            style={{ filter: "brightness(0) invert(1)", opacity: node.isGhost ? 0.6 : 0.96 }}
          />
        </span>
      );
    }
    return (
      <span className="flex h-14 w-14 shrink-0 items-center justify-center border border-control bg-panel2 font-display text-[1.1rem] font-bold text-ink">
        {constructorShortCode(node.rawId, node.label)}
      </span>
    );
  }
  return (
    <span className="flex h-14 w-14 shrink-0 items-center justify-center border border-control bg-panel2 font-display text-[1.05rem] font-bold text-ink">
      {node.country?.slice(0, 3).toUpperCase() || "CIR"}
    </span>
  );
}

export function Ms2GraphCanvas({
  scene,
  selectedId,
  externalHighlightId = null,
  onSelect,
  onHoverNode,
  onFocusNode,
  prevLaneOrder,
  onLaneOrderChange,
  minHeight = 520,
  className = "",
}: Ms2GraphCanvasProps) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);

  // Decouple callback props from canvas effect dependencies so parent re-renders NEVER trigger re-fit (fixes GR1 & GR5)
  const onSelectRef = useRef(onSelect);
  const onHoverNodeRef = useRef(onHoverNode);
  const onFocusNodeRef = useRef(onFocusNode);
  const onLaneOrderChangeRef = useRef(onLaneOrderChange);
  onSelectRef.current = onSelect;
  onHoverNodeRef.current = onHoverNode;
  onFocusNodeRef.current = onFocusNode;
  onLaneOrderChangeRef.current = onLaneOrderChange;

  const [boxSize, setBoxSize] = useState<{ w: number; h: number }>({ w: 0, h: minHeight });
  const [viewMode, setViewMode] = useState<"canvas" | "table">("canvas");
  const [fitScaleState, setFitScaleState] = useState<number>(1);
  const [zoomPct, setZoomPct] = useState<number>(100);
  const [hoverInfo, setHoverInfo] = useState<{ node: PositionedNode; x: number; y: number } | null>(null);
  const [kbdFocusId, setKbdFocusId] = useState<string | null>(null);
  const [showKeyMap, setShowKeyMap] = useState(false);

  const viewRef = useRef<ViewTransform>({ tx: 0, ty: 0, scale: 1 });
  const hoveredRef = useRef<string | null>(null);
  const kbdFocusRef = useRef<string | null>(null);
  const selectedRef = useRef<string | null>(selectedId);
  const externalHighlightRef = useRef<string | null>(externalHighlightId);
  selectedRef.current = selectedId;
  externalHighlightRef.current = externalHighlightId;

  const prevSnapshotRef = useRef<{
    sceneId: string;
    nodes: Map<string, PositionedNode>;
  }>({ sceneId: "", nodes: new Map() });

  const animRef = useRef<{
    start: number;
    duration: number;
    from: Map<string, PositionedNode>;
    exiting: PositionedNode[];
    arrowsByTarget: Map<string, RoutedArrow>;
    raf: number;
  }>({
    start: 0,
    duration: 0,
    from: new Map(),
    exiting: [],
    arrowsByTarget: new Map(),
    raf: 0,
  });

  const dragRef = useRef<
    | { mode: "none" }
    | { mode: "pan"; startX: number; startY: number; origTx: number; origTy: number; moved: boolean }
  >({ mode: "none" });
  const redrawRef = useRef<() => void>(() => {});

  // Measure the settled container box once on mount and on resize (never clamps 0 -> 280 and causes GR1)
  useEffect(() => {
    if (viewMode !== "canvas") return;
    const wrap = wrapRef.current;
    if (!wrap) return;

    const measure = (rawW: number, rawH: number) => {
      const w = Math.round(rawW);
      const h = Math.max(minHeight, Math.round(rawH));
      if (w < 100) return;
      setBoxSize((prev) => (Math.abs(prev.w - w) <= 2 && Math.abs(prev.h - h) <= 2 ? prev : { w, h }));
    };

    const rect = wrap.getBoundingClientRect();
    measure(rect.width, rect.height);

    const ro = new ResizeObserver((entries) => {
      for (const entry of entries) {
        measure(entry.contentRect.width, entry.contentRect.height);
      }
    });
    ro.observe(wrap);
    return () => ro.disconnect();
  }, [viewMode, minHeight]);

  // Compute deterministic analytical layout for the measured viewport width
  const layout: LayoutResult = useMemo(() => {
    const effectiveW = boxSize.w >= 100 ? boxSize.w : 960;
    return layoutScene(scene, { viewportWidth: effectiveW, prevLaneOrder });
  }, [scene, boxSize.w, prevLaneOrder]);

  const layoutRef = useRef<LayoutResult>(layout);
  layoutRef.current = layout;

  useEffect(() => {
    if (scene.layout === "lanes" && layout.laneOrder.length > 0) {
      onLaneOrderChangeRef.current?.(layout.laneOrder);
    }
  }, [scene.layout, layout.laneOrder]);

  // Present visual elements for dynamic legend (Section 9.5)
  const legendFlags = useMemo(() => {
    const hasDrivers = scene.nodes.some((n) => n.nodeKind === "driver");
    const hasConstructors = scene.nodes.some((n) => n.nodeKind === "constructor");
    const hasGhosts = scene.nodes.some((n) => n.nodeKind === "ghost");
    const hasCircuits = scene.nodes.some((n) => n.nodeKind === "circuit");
    const hasChanged = scene.nodes.some((n) => n.changed);
    const hasTeammates = scene.edges.some((e) => e.kind === "teammate" && e.primaryPairing);
    const hasWinsBadge = scene.nodes.some((n) => (n.winCount ?? 0) > 0);
    const hasMetric = Boolean(scene.metric);
    const hasPath = scene.edges.some((e) => e.kind === "path");
    return {
      hasDrivers,
      hasConstructors,
      hasGhosts,
      hasCircuits,
      hasChanged,
      hasTeammates,
      hasWinsBadge,
      hasMetric,
      hasPath,
    };
  }, [scene]);

  // Main render + fit + tween + pointer lifecycle (runs ONLY when scene, layout, or settled box size changes)
  useEffect(() => {
    if (viewMode !== "canvas" || boxSize.w < 100) return;
    const canvas = canvasRef.current;
    if (!canvas) return;

    const { w, h } = boxSize;
    const nodes = layout.nodes;
    const arrows = layout.arrows;
    const arrowsByTarget = new Map(arrows.map((a) => [a.targetId, a]));

    // Build 1-hop adjacency map for selection dimming (25% outside neighborhood)
    const adj = new Map<string, Set<string>>();
    for (const e of scene.edges) {
      if (!adj.has(e.source)) adj.set(e.source, new Set());
      if (!adj.has(e.target)) adj.set(e.target, new Set());
      adj.get(e.source)!.add(e.target);
      adj.get(e.target)!.add(e.source);
    }

    // One-time deterministic fit for this (scene, layout, boxSize) with 24 px margin (Section 6.4)
    const initialView = fitLayoutToBox(nodes, w, h, { top: 24, right: 24, bottom: 24, left: 24 });
    viewRef.current = initialView;
    setFitScaleState(initialView.scale);
    setZoomPct(Math.round(initialView.scale * 100));

    const reducedMotion =
      typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;

    // Configure 450 ms tween when scrubbing between season scenes (Section 9.2)
    if (animRef.current.raf) {
      cancelAnimationFrame(animRef.current.raf);
      animRef.current.raf = 0;
    }

    const prevSnap = prevSnapshotRef.current;
    const sameScene = prevSnap.sceneId === scene.id;
    const canTween =
      !reducedMotion &&
      !sameScene &&
      prevSnap.nodes.size > 0 &&
      scene.layout === "lanes" &&
      prevSnap.sceneId.startsWith("season-") &&
      scene.id.startsWith("season-");

    const curIds = new Set(nodes.map((n) => n.id));
    const exiting = canTween ? [...prevSnap.nodes.values()].filter((p) => !curIds.has(p.id)) : [];

    animRef.current = {
      start: performance.now(),
      duration: canTween ? TWEEN_MS : 0,
      from: canTween ? new Map(prevSnap.nodes) : new Map(),
      exiting,
      arrowsByTarget,
      raf: 0,
    };

    let disposed = false;

    // Pre-compute static final label placement once per (layout, view) to keep 450 ms tween frames < 2 ms CPU
    let cachedLabelViewKey = "";
    let cachedPlaced = placeLabels(nodes, initialView, w, h, layout.lanePitch, null).placed;

    const draw = () => {
      if (disposed) return;
      const ctx = canvas.getContext("2d");
      if (!ctx) return;

      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const targetW = Math.round(w * dpr);
      const targetH = Math.round(h * dpr);
      if (canvas.width !== targetW || canvas.height !== targetH) {
        canvas.width = targetW;
        canvas.height = targetH;
      }

      const now = performance.now();
      let rawT = 1;
      let ease = 1;
      if (animRef.current.duration > 0) {
        const elapsed = now - animRef.current.start;
        rawT = Math.max(0, Math.min(1, elapsed / animRef.current.duration));
        ease = 1 - Math.pow(1 - rawT, 3);
        if (rawT >= 1) animRef.current.duration = 0;
      }

      const ghostAlpha =
        animRef.current.duration > 0 ? Math.min(1, (now - animRef.current.start) / GHOST_FADE_MS) : 1;

      // Interpolate positions cleanly along straight lines (persisting) or routed Bezier curves (changers)
      const renderNodes: Array<PositionedNode & { alpha: number }> = nodes.map((n) => {
        if (ease >= 1) return { ...n, alpha: 1 };
        const prev = animRef.current.from.get(n.id);
        if (n.isGhost) {
          return { ...n, alpha: ghostAlpha };
        }
        if (n.changed) {
          const arrow = animRef.current.arrowsByTarget.get(n.id);
          if (arrow) {
            const pt = evalBezier(arrow.points, ease);
            return { ...n, x: pt.x, y: pt.y, alpha: 1 };
          }
        }
        if (prev) {
          return {
            ...n,
            x: prev.x + (n.x - prev.x) * ease,
            y: prev.y + (n.y - prev.y) * ease,
            alpha: 1,
          };
        }
        return { ...n, alpha: ease };
      });
      const renderById = new Map(renderNodes.map((n) => [n.id, n]));

      ctx.save();
      ctx.scale(dpr, dpr);
      ctx.fillStyle = CANVAS_BG;
      ctx.fillRect(0, 0, w, h);

      const view = viewRef.current;
      const { tx, ty, scale } = view;
      const toScreen = (wx: number, wy: number) => ({ sx: wx * scale + tx, sy: wy * scale + ty });

      const activeSelectId = selectedRef.current;
      const activeFocusId =
        hoveredRef.current ?? kbdFocusRef.current ?? externalHighlightRef.current ?? activeSelectId;
      const focusNeighbors = activeFocusId ? adj.get(activeFocusId) ?? new Set<string>() : null;
      const isDimmed = (id: string) =>
        activeFocusId !== null && id !== activeFocusId && !(focusNeighbors?.has(id) ?? false);

      // 1. Optional horizontal 0 to 1 reliability axis for Q2
      if (scene.axis) {
        const axisY = 175 * scale + ty;
        const leftPt = toScreen(-410, 0);
        const rightPt = toScreen(410, 0);
        const yClamped = Math.min(h - 32, Math.max(h - 46, axisY));
        ctx.save();
        ctx.strokeStyle = AXIS_RULE;
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(leftPt.sx, yClamped);
        ctx.lineTo(rightPt.sx, yClamped);
        ctx.stroke();

        ctx.fillStyle = INK_STEEL;
        ctx.font = `600 12px "Barlow", system-ui, sans-serif`;
        ctx.textAlign = "center";
        ctx.textBaseline = "top";
        for (const tick of scene.axis.ticks) {
          const txTick = leftPt.sx + ((tick - scene.axis.min) / (scene.axis.max - scene.axis.min)) * (rightPt.sx - leftPt.sx);
          ctx.beginPath();
          ctx.moveTo(txTick, yClamped - 4);
          ctx.lineTo(txTick, yClamped + 4);
          ctx.stroke();
          ctx.fillText(scene.axis.formatTick(tick), txTick, yClamped + 7);
        }
        ctx.restore();
      }

      // 2. Structural lane lines, teammate brackets, Q3/Q4 edges, and routed changedFrom arrows (world space)
      ctx.save();
      ctx.translate(tx, ty);
      ctx.scale(scale, scale);

      for (const e of scene.edges) {
        if (e.kind === "changedFrom") continue; // drawn separately via collision-free Bezier router
        const a = renderById.get(e.source);
        const b = renderById.get(e.target);
        if (!a || !b) continue;

        const incident = activeFocusId !== null && (e.source === activeFocusId || e.target === activeFocusId);
        const dimmed = activeFocusId !== null && !incident;

        if (e.kind === "teammate") {
          if (!e.primaryPairing && scene.layout === "lanes") continue;
          // Section 4.4: thin bracket connecting two teammates in the same lane (never long dashed line across space)
          if (scene.layout === "lanes" && Math.abs(a.x - b.x) < 4) {
            const topY = Math.min(a.y, b.y);
            const botY = Math.max(a.y, b.y);
            const sideX = a.x - a.r - 8;
            ctx.save();
            ctx.strokeStyle = LINK_BRACKET;
            ctx.globalAlpha = dimmed ? 0.2 : incident ? 0.95 : 0.7;
            ctx.lineWidth = 1.4 / Math.sqrt(scale);
            ctx.beginPath();
            ctx.moveTo(sideX + 5, topY);
            ctx.lineTo(sideX, topY);
            ctx.lineTo(sideX, botY);
            ctx.lineTo(sideX + 5, botY);
            ctx.stroke();
            ctx.restore();
            continue;
          }
          // Ego scene teammate connector
          ctx.save();
          ctx.strokeStyle = LINK_BRACKET;
          ctx.globalAlpha = dimmed ? 0.18 : 0.58;
          ctx.lineWidth = 1.3 / Math.sqrt(scale);
          ctx.setLineDash([4 / scale, 4 / scale]);
          ctx.beginPath();
          ctx.moveTo(a.x, a.y);
          ctx.lineTo(b.x, b.y);
          ctx.stroke();
          ctx.restore();
          continue;
        }

        if (e.kind === "racedFor") {
          // Subtle vertical lane spine connecting constructor logo to drivers
          ctx.save();
          ctx.strokeStyle = incident ? LINK_RACED_HI : LINK_RACED;
          ctx.globalAlpha = dimmed ? 0.15 : 1;
          ctx.lineWidth = (incident ? 2 : 1.1) / Math.sqrt(scale);
          ctx.beginPath();
          ctx.moveTo(a.x, a.y);
          ctx.lineTo(b.x, b.y);
          ctx.stroke();
          ctx.restore();
          continue;
        }

        if (e.kind === "path") {
          // Section 8 Q3 triptych connecting edge with crisp inline label
          ctx.save();
          ctx.strokeStyle = LINK_PATH;
          ctx.globalAlpha = dimmed ? 0.25 : 0.92;
          ctx.lineWidth = 2.2 / Math.sqrt(scale);
          ctx.beginPath();
          ctx.moveTo(a.x, a.y);
          ctx.lineTo(b.x, b.y);
          ctx.stroke();
          if (e.label) {
            const mx = (a.x + b.x) / 2;
            const my = (a.y + b.y) / 2 - 14 / scale;
            ctx.fillStyle = INK_LIGHT;
            ctx.font = `600 ${12.5 / scale}px "Barlow", system-ui, sans-serif`;
            ctx.textAlign = "center";
            ctx.textBaseline = "bottom";
            ctx.fillText(e.label, mx, my);
          }
          ctx.restore();
          continue;
        }

        if (e.kind === "podiumAt") {
          ctx.save();
          ctx.strokeStyle = LINK_PODIUM;
          ctx.globalAlpha = dimmed ? 0.12 : incident ? 0.9 : 0.45;
          ctx.lineWidth = (incident ? 1.8 : 1) / Math.sqrt(scale);
          ctx.beginPath();
          ctx.moveTo(a.x, a.y);
          ctx.lineTo(b.x, b.y);
          ctx.stroke();
          ctx.restore();
        }
      }

      // Draw curved dashed changedFrom arrows with arrowheads (ghost -> changed driver, zero portrait intersections)
      for (const arrow of arrows) {
        const incident =
          activeFocusId !== null && (arrow.sourceId === activeFocusId || arrow.targetId === activeFocusId);
        const dimmed = activeFocusId !== null && !incident;
        const color = incident ? LINK_CHANGED_HI : LINK_CHANGED;

        ctx.save();
        ctx.strokeStyle = color;
        ctx.globalAlpha = dimmed ? 0.16 : ease < 1 ? 0.92 * ghostAlpha : 0.82;
        ctx.lineWidth = (incident ? 2.2 : 1.65) / Math.sqrt(scale);
        ctx.setLineDash([6 / scale, 4 / scale]);
        strokeBezier(ctx, arrow.points);

        ctx.setLineDash([]);
        const tip = evalBezier(arrow.points, 1);
        const tan = evalBezierTangent(arrow.points, 1);
        drawArrowhead(ctx, tip, tan, 8.5 / Math.sqrt(scale), color);
        ctx.restore();
      }
      ctx.restore();

      // 3. Disappearing nodes fading out during season tween
      if (ease < 1 && animRef.current.exiting.length > 0) {
        const fadeOut = 1 - ease;
        for (const ex of animRef.current.exiting) {
          const { sx, sy } = toScreen(ex.x, ex.y);
          const effD = ex.diameter * scale;
          ctx.save();
          ctx.globalAlpha = fadeOut * 0.7;
          const spr = sharedSprites.getSprite(toSpriteSpec(ex), effD, dpr, now, reducedMotion);
          const drawSize = effD + spr.padCss * 2;
          ctx.drawImage(spr.surface, sx - drawSize / 2, sy - drawSize / 2, drawSize, drawSize);
          ctx.restore();
        }
      }

      // 4. Active nodes (rendered via pre-baked circular/logo offscreen sprites; zero per-frame clip())
      let anyCrossfade = false;
      for (const n of renderNodes) {
        const { sx, sy } = toScreen(n.x, n.y);
        const effD = n.diameter * scale;
        const lod = spriteLod(effD);
        const dimmed = isDimmed(n.id);
        const isSelected = activeSelectId === n.id;
        const isFocused = hoveredRef.current === n.id || kbdFocusRef.current === n.id || externalHighlightRef.current === n.id;

        ctx.save();
        ctx.globalAlpha = (dimmed ? 0.25 : 1) * n.alpha;

        if (lod === "dot" || n.compactDot) {
          const color =
            n.nodeKind === "circuit"
              ? CIRCUIT_BLUE
              : constructorAccentColor(n.teamId ?? n.rawId, n.teamName ?? n.label, n.year);
          ctx.beginPath();
          ctx.arc(sx, sy, Math.max(3.5, effD / 2), 0, Math.PI * 2);
          ctx.fillStyle = color;
          ctx.fill();
        } else {
          const spr = sharedSprites.getSprite(toSpriteSpec(n), effD, dpr, now, reducedMotion);
          const drawSize = effD + spr.padCss * 2;
          const dx = sx - drawSize / 2;
          const dy = sy - drawSize / 2;

          if (spr.fallbackSurface && spr.fadeAlpha < 1) {
            ctx.drawImage(spr.fallbackSurface, dx, dy, drawSize, drawSize);
            ctx.save();
            ctx.globalAlpha *= spr.fadeAlpha;
            ctx.drawImage(spr.surface, dx, dy, drawSize, drawSize);
            ctx.restore();
            anyCrossfade = true;
          } else {
            ctx.drawImage(spr.surface, dx, dy, drawSize, drawSize);
          }

          // Race wins count ring for Q1 and Q4 (numeral inside 1 px ring, never rays)
          if ((n.winCount ?? 0) > 0 && effD >= 24) {
            drawWinBadge(ctx, sx, sy, effD / 2, n.winCount!);
          }
        }

        // Crisp 2 px keyboard/selection focus ring (Section 3: one focus ring style, flat, no glow)
        if (isSelected || isFocused) {
          ctx.globalAlpha = 1;
          ctx.strokeStyle = INK_LIGHT;
          ctx.lineWidth = 2;
          const ringR = effD / 2 + (n.changed ? 7 : 4);
          if (n.nodeKind === "driver") {
            ctx.beginPath();
            ctx.arc(sx, sy, ringR, 0, Math.PI * 2);
            ctx.stroke();
          } else {
            ctx.strokeRect(sx - ringR, sy - ringR, ringR * 2, ringR * 2);
          }
        }
        ctx.restore();
      }

      // 5. Collision-tested crisp labels (cached during tween frames for rock-solid 60 fps)
      const viewKey = `${view.tx.toFixed(1)}:${view.ty.toFixed(1)}:${view.scale.toFixed(4)}:${activeFocusId ?? ""}`;
      if (ease >= 1 && viewKey !== cachedLabelViewKey) {
        const measureWidth = (text: string, sizePx: number) => {
          ctx.font = `600 ${sizePx}px "Barlow Condensed", "Arial Narrow", sans-serif`;
          return ctx.measureText(text).width;
        };
        cachedPlaced = placeLabels(nodes, view, w, h, layout.lanePitch, activeFocusId, measureWidth).placed;
        cachedLabelViewKey = viewKey;
      }
      const placed = cachedPlaced;
      const finalById = new Map(nodes.map((n) => [n.id, n]));

      for (const lbl of placed) {
        const node = renderById.get(lbl.nodeId);
        if (!node) continue;
        const finalNode = finalById.get(lbl.nodeId) ?? node;
        const effD = node.diameter * scale;
        const lod = spriteLod(effD);
        if (lod === "dot" && lbl.nodeId !== activeFocusId) continue;
        if (lod === "image-min-labels" && node.nodeKind === "driver" && !node.changed && lbl.nodeId !== activeFocusId) {
          continue;
        }

        // Shift cached label with the node's live tween position during 450 ms transitions
        const dxScreen = (node.x - finalNode.x) * scale;
        const dyScreen = (node.y - finalNode.y) * scale;
        const drawX = lbl.x + dxScreen;
        const drawY = lbl.y + dyScreen;

        const dimmed = isDimmed(lbl.nodeId);
        const lineH = 13;
        const startY = drawY - ((lbl.lines.length - 1) * lineH) / 2;

        ctx.save();
        ctx.globalAlpha = (dimmed ? 0.25 : 1) * node.alpha;
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";

        lbl.lines.forEach((line, idx) => {
          const family =
            line.tone === "steel" && /\d/.test(line.text)
              ? `"JetBrains Mono", "Barlow Condensed", monospace`
              : `"Barlow Condensed", "Arial Narrow", sans-serif`;
          ctx.font = `${line.weight} ${line.size}px ${family}`;
          ctx.fillStyle =
            line.tone === "changed"
              ? INK_CHANGED
              : line.tone === "ghost"
                ? INK_GHOST
                : line.tone === "steel"
                  ? INK_STEEL
                  : INK_LIGHT;
          ctx.fillText(line.text, drawX, startY + idx * lineH);
        });
        ctx.restore();
      }

      ctx.restore();

      if (ease >= 1) {
        const nextSnap = new Map<string, PositionedNode>();
        for (const n of nodes) nextSnap.set(n.id, n);
        prevSnapshotRef.current = { sceneId: scene.id, nodes: nextSnap };
      }

      if (ease < 1 || anyCrossfade) {
        animRef.current.raf = requestAnimationFrame(draw);
      } else {
        animRef.current.raf = 0;
      }
    };

    redrawRef.current = draw;

    const unsubSprites = sharedSprites.onUpdate(() => {
      if (!disposed) draw();
    });

    // Wait up to 400 ms for visible scene images before first reveal, then draw (Section 5.3)
    const specs = nodes.filter((n) => !n.compactDot).map(toSpriteSpec);
    // Draw immediately with monograms so canvas is never blank, then refresh as soon as preloaded images resolve
    draw();
    void sharedSprites.preloadScene(specs).then(() => {
      if (!disposed) draw();
    });

    // Pointer interaction (pan, wheel zoom, click select, hover tooltip)
    const screenToWorld = (sx: number, sy: number) => ({
      wx: (sx - viewRef.current.tx) / viewRef.current.scale,
      wy: (sy - viewRef.current.ty) / viewRef.current.scale,
    });

    const hitTest = (sx: number, sy: number): PositionedNode | null => {
      const { wx, wy } = screenToWorld(sx, sy);
      const pad = 6 / viewRef.current.scale;
      let best: PositionedNode | null = null;
      let bestDist = Infinity;
      for (const n of nodes) {
        const dist = Math.hypot(n.x - wx, n.y - wy);
        if (dist <= n.r + pad && dist < bestDist) {
          best = n;
          bestDist = dist;
        }
      }
      return best;
    };

    const localCoords = (ev: PointerEvent | WheelEvent | MouseEvent) => {
      const r = canvas.getBoundingClientRect();
      return { sx: ev.clientX - r.left, sy: ev.clientY - r.top };
    };

    const onPointerDown = (ev: PointerEvent) => {
      if (ev.button !== 0) return;
      canvas.setPointerCapture(ev.pointerId);
      const { sx, sy } = localCoords(ev);
      dragRef.current = {
        mode: "pan",
        startX: sx,
        startY: sy,
        origTx: viewRef.current.tx,
        origTy: viewRef.current.ty,
        moved: false,
      };
    };

    const onPointerMove = (ev: PointerEvent) => {
      const { sx, sy } = localCoords(ev);
      const drag = dragRef.current;
      if (drag.mode === "pan") {
        const dx = sx - drag.startX;
        const dy = sy - drag.startY;
        if (Math.abs(dx) > 4 || Math.abs(dy) > 4) drag.moved = true;
        if (drag.moved) {
          viewRef.current = { ...viewRef.current, tx: drag.origTx + dx, ty: drag.origTy + dy };
          draw();
        }
        return;
      }

      const hit = hitTest(sx, sy);
      const nextId = hit ? hit.id : null;
      if (nextId !== hoveredRef.current) {
        hoveredRef.current = nextId;
        setHoverInfo(hit ? { node: hit, x: sx, y: sy } : null);
        onHoverNodeRef.current?.(nextId);
        canvas.style.cursor = hit ? "pointer" : "grab";
        draw();
      } else if (hit) {
        setHoverInfo({ node: hit, x: sx, y: sy });
      }
    };

    const onPointerUp = (ev: PointerEvent) => {
      const drag = dragRef.current;
      dragRef.current = { mode: "none" };
      if (canvas.hasPointerCapture(ev.pointerId)) canvas.releasePointerCapture(ev.pointerId);
      if (drag.mode === "pan" && !drag.moved) {
        const { sx, sy } = localCoords(ev);
        const hit = hitTest(sx, sy);
        if (hit) {
          kbdFocusRef.current = hit.id;
          setKbdFocusId(hit.id);
          onSelectRef.current(hit);
        } else {
          kbdFocusRef.current = null;
          setKbdFocusId(null);
          onSelectRef.current(null);
        }
      }
    };

    const onDoubleClick = (ev: MouseEvent) => {
      const { sx, sy } = localCoords(ev);
      const hit = hitTest(sx, sy);
      if (hit && !hit.isGhost) onFocusNodeRef.current(hit);
    };

    const onWheel = (ev: WheelEvent) => {
      ev.preventDefault();
      const { sx, sy } = localCoords(ev);
      const factor = ev.deltaY < 0 ? 1.14 : 0.88;
      const prev = viewRef.current.scale;
      const next = Math.max(0.45, Math.min(2.8, prev * factor));
      viewRef.current = {
        tx: sx - ((sx - viewRef.current.tx) / prev) * next,
        ty: sy - ((sy - viewRef.current.ty) / prev) * next,
        scale: next,
      };
      setZoomPct(Math.round(next * 100));
      draw();
    };

    const onPointerLeave = () => {
      if (hoveredRef.current !== null) {
        hoveredRef.current = null;
        setHoverInfo(null);
        onHoverNodeRef.current?.(null);
        draw();
      }
    };

    canvas.addEventListener("pointerdown", onPointerDown);
    canvas.addEventListener("pointermove", onPointerMove);
    canvas.addEventListener("pointerup", onPointerUp);
    canvas.addEventListener("pointerleave", onPointerLeave);
    canvas.addEventListener("dblclick", onDoubleClick);
    canvas.addEventListener("wheel", onWheel, { passive: false });

    return () => {
      disposed = true;
      unsubSprites();
      if (animRef.current.raf) cancelAnimationFrame(animRef.current.raf);
      canvas.removeEventListener("pointerdown", onPointerDown);
      canvas.removeEventListener("pointermove", onPointerMove);
      canvas.removeEventListener("pointerup", onPointerUp);
      canvas.removeEventListener("pointerleave", onPointerLeave);
      canvas.removeEventListener("dblclick", onDoubleClick);
      canvas.removeEventListener("wheel", onWheel);
    };
  }, [scene, layout, boxSize, viewMode]);

  // Redraw immediately on selection, external highlight, or keyboard focus change (never resets fit!)
  useEffect(() => {
    redrawRef.current();
  }, [selectedId, externalHighlightId, kbdFocusId]);

  const zoomBy = (factor: number) => {
    const { w, h } = boxSize;
    if (w < 100) return;
    const prev = viewRef.current.scale;
    const next = Math.max(0.45, Math.min(2.8, prev * factor));
    viewRef.current = {
      tx: w / 2 - ((w / 2 - viewRef.current.tx) / prev) * next,
      ty: h / 2 - ((h / 2 - viewRef.current.ty) / prev) * next,
      scale: next,
    };
    setZoomPct(Math.round(next * 100));
    redrawRef.current();
  };

  const resetFit = () => {
    const { w, h } = boxSize;
    if (w < 100) return;
    const v = fitLayoutToBox(layoutRef.current.nodes, w, h, { top: 24, right: 24, bottom: 24, left: 24 });
    viewRef.current = v;
    setFitScaleState(v.scale);
    setZoomPct(Math.round(v.scale * 100));
    redrawRef.current();
  };

  const onCanvasKeyDown = (ev: React.KeyboardEvent<HTMLCanvasElement>) => {
    if (ev.key === "?") {
      ev.preventDefault();
      setShowKeyMap((v) => !v);
      return;
    }
    const dirMap: Record<string, "up" | "down" | "left" | "right"> = {
      ArrowUp: "up",
      ArrowDown: "down",
      ArrowLeft: "left",
      ArrowRight: "right",
    };
    const dir = dirMap[ev.key];
    if (dir) {
      ev.preventDefault();
      const nextId = findNearestInDirection(
        layoutRef.current.nodes,
        kbdFocusRef.current ?? selectedId,
        dir,
        viewRef.current,
      );
      kbdFocusRef.current = nextId;
      setKbdFocusId(nextId);
      const found = layoutRef.current.nodes.find((n) => n.id === nextId) ?? null;
      if (found) {
        const sx = found.x * viewRef.current.scale + viewRef.current.tx;
        const sy = found.y * viewRef.current.scale + viewRef.current.ty;
        setHoverInfo({ node: found, x: sx, y: sy });
      }
      onHoverNodeRef.current?.(nextId);
      return;
    }
    if (ev.key === "Enter" || ev.key === " ") {
      ev.preventDefault();
      const active = layoutRef.current.nodes.find((n) => n.id === (kbdFocusRef.current ?? selectedId));
      if (active) onSelectRef.current(active);
      return;
    }
    if (ev.key === "Escape") {
      ev.preventDefault();
      setShowKeyMap(false);
      kbdFocusRef.current = null;
      setKbdFocusId(null);
      setHoverInfo(null);
      onHoverNodeRef.current?.(null);
      onSelectRef.current(null);
    }
  };

  // Keep tooltip anchored beside the hovered node inside the canvas box
  const tooltipPos = useMemo(() => {
    if (!hoverInfo || boxSize.w < 100) return null;
    const tipW = 264;
    const tipH = 78;
    const left = hoverInfo.x + 28 + tipW < boxSize.w ? hoverInfo.x + 24 : Math.max(8, hoverInfo.x - tipW - 24);
    const top = Math.max(8, Math.min(boxSize.h - tipH - 8, hoverInfo.y - tipH / 2));
    return { left, top };
  }, [hoverInfo, boxSize]);

  return (
    <div className={`ms2-graph-shell flex flex-col border-t border-b border-line bg-paper ${className}`}>
      {/* Canvas toolbar: >= 40px controls, true minus glyph, key map toggle, View as table */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line px-3 py-2">
        <div className="min-w-0">
          <p className="truncate font-display text-[1.08rem] font-bold text-ink">{scene.title}</p>
          <p className="truncate text-[0.82rem] text-steel">{scene.subtitle}</p>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {viewMode === "canvas" && (
            <>
              <button
                type="button"
                onClick={() => zoomBy(1.18)}
                aria-label="Zoom in graph"
                className="ms2-btn-control min-h-10 min-w-10 text-[1rem] font-semibold"
              >
                +
              </button>
              <button
                type="button"
                onClick={() => zoomBy(0.84)}
                aria-label="Zoom out graph"
                className="ms2-btn-control min-h-10 min-w-10 text-[1rem] font-semibold"
              >
                {"\u2212"}
              </button>
              <button
                type="button"
                onClick={resetFit}
                aria-label="Fit graph to view"
                className="ms2-btn-control min-h-10 px-3 text-[0.82rem] font-semibold"
              >
                Fit ({zoomPct}%)
              </button>
              <button
                type="button"
                aria-pressed={showKeyMap}
                onClick={() => setShowKeyMap((v) => !v)}
                aria-label="Toggle keyboard shortcuts"
                className="ms2-btn-control min-h-10 min-w-10 text-[0.86rem] font-semibold"
              >
                ?
              </button>
            </>
          )}
          <button
            type="button"
            aria-pressed={viewMode === "table"}
            onClick={() => setViewMode((m) => (m === "canvas" ? "table" : "canvas"))}
            className="ms2-btn-control min-h-10 px-3 text-[0.82rem] font-semibold"
          >
            {viewMode === "canvas" ? "View as table" : "View as graph"}
          </button>
        </div>
      </div>

      {viewMode === "canvas" ? (
        <div
          ref={wrapRef}
          className="relative w-full flex-1 select-none"
          style={{ height: `${minHeight}px`, minHeight: `${minHeight}px` }}
        >
          <canvas
            ref={canvasRef}
            tabIndex={0}
            role="application"
            data-scene={scene.id}
            data-fit-scale={fitScaleState.toFixed(4)}
            data-layout-hash={layout.hash}
            onKeyDown={onCanvasKeyDown}
            aria-label={`${scene.title}. ${scene.nodes.length} nodes and ${scene.edges.length} relationships. Use arrow keys to step between nodes, Enter to select, Escape to clear, question mark for shortcuts.`}
            className="block h-full w-full touch-none focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-ink"
          />

          {/* Flat 1 px ruled tooltip beside the hovered node (Section 9.1: 56 px portrait/logo, name, one line) */}
          {hoverInfo && tooltipPos && (
            <div
              className="pointer-events-none absolute z-10 flex w-[264px] items-center gap-3 border border-control bg-paper px-3 py-2"
              style={{ left: `${tooltipPos.left}px`, top: `${tooltipPos.top}px` }}
            >
              <TooltipMedia node={hoverInfo.node} />
              <div className="min-w-0">
                <p className="truncate font-display text-[1rem] font-bold leading-tight text-ink">
                  {hoverInfo.node.label}
                </p>
                <p className="mt-0.5 text-[0.8rem] leading-snug text-steel">{hoverInfo.node.tooltipLine}</p>
              </div>
            </div>
          )}

          {/* Keyboard map text list toggled by "?" (Section 9.1) */}
          {showKeyMap && (
            <div className="absolute right-3 bottom-3 z-20 max-w-[18rem] border border-control bg-paper p-3 text-[0.82rem] text-steel">
              <div className="flex items-center justify-between gap-2 border-b border-line pb-1.5">
                <span className="font-semibold text-ink">Keyboard controls</span>
                <button
                  type="button"
                  onClick={() => setShowKeyMap(false)}
                  className="min-h-10 min-w-10 text-right text-[0.8rem] font-semibold text-steel hover:text-ink"
                >
                  Close
                </button>
              </div>
              <dl className="mt-2 space-y-1">
                <div className="flex justify-between gap-3">
                  <dt className="ms2-mono text-ink">Arrows</dt>
                  <dd>Move to nearest node</dd>
                </div>
                <div className="flex justify-between gap-3">
                  <dt className="ms2-mono text-ink">Enter</dt>
                  <dd>Select focused node</dd>
                </div>
                <div className="flex justify-between gap-3">
                  <dt className="ms2-mono text-ink">Escape</dt>
                  <dd>Clear selection</dd>
                </div>
                <div className="flex justify-between gap-3">
                  <dt className="ms2-mono text-ink">?</dt>
                  <dd>Show or hide this list</dd>
                </div>
              </dl>
            </div>
          )}
        </div>
      ) : (
        <div tabIndex={0} aria-label={`${scene.title} table`} className="relative max-h-[540px] overflow-auto px-3 py-3">
          <table className="w-full min-w-[460px] border-collapse text-left text-[0.86rem]">
            <caption className="sr-only">{scene.title}: nodes and connections</caption>
            <thead>
              <tr className="border-b border-line2 text-steel">
                <th className="px-2.5 py-2 font-semibold">Entity</th>
                <th className="px-2.5 py-2 font-semibold">Role</th>
                <th className="px-2.5 py-2 font-semibold">Context</th>
                <th className="px-2.5 py-2 text-right font-semibold">Links</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {scene.nodes.map((n) => (
                <tr key={n.id} className={selectedId === n.id ? "bg-panel2" : ""}>
                  <td className="px-2.5 py-2">
                    <button
                      type="button"
                      onClick={() => onSelectRef.current(n)}
                      className="min-h-10 text-left font-semibold text-ink underline-offset-2 hover:underline"
                    >
                      {n.label}
                    </button>
                  </td>
                  <td className="px-2.5 py-2 text-steel">
                    {n.isGhost ? `Previous team (${n.year})` : n.kind}
                  </td>
                  <td className="px-2.5 py-2 text-steel">{n.tooltipLine}</td>
                  <td className="figure px-2.5 py-2 text-right text-ink">{n.degree}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {/* Dynamic sprite-matched legend (Section 9.5: only items present in current scene) */}
      <div className="flex flex-wrap items-center justify-between gap-x-5 gap-y-2 border-t border-line px-3 py-2.5 text-[0.8rem] text-steel">
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5">
          {legendFlags.hasDrivers && (
            <span className="inline-flex items-center gap-1.5">
              <span
                className="inline-block h-3.5 w-3.5 rounded-full border-2 border-ink bg-panel2"
                aria-hidden="true"
              />
              Driver portrait (team-color ring)
            </span>
          )}
          {legendFlags.hasChanged && (
            <span className="inline-flex items-center gap-1.5">
              <span
                className="inline-block h-3.5 w-3.5 rounded-full border-2 border-signal bg-panel2"
                aria-hidden="true"
              />
              Changed primary team
            </span>
          )}
          {legendFlags.hasConstructors && (
            <span className="inline-flex items-center gap-1.5">
              <span
                className="inline-block h-3.5 w-3.5 border border-control bg-panel2"
                style={{ borderTopWidth: "2px", borderTopColor: "var(--ms2-constructor)" }}
                aria-hidden="true"
              />
              Constructor logo plate
            </span>
          )}
          {legendFlags.hasGhosts && (
            <span className="inline-flex items-center gap-1.5">
              <span
                className="inline-block h-3.5 w-3.5 border border-dashed border-steel opacity-65"
                aria-hidden="true"
              />
              Previous-season team (ghost)
            </span>
          )}
          {legendFlags.hasChanged && (
            <span className="inline-flex items-center gap-1.5">
              <span className="inline-block w-5 border-t-2 border-dashed border-signal" aria-hidden="true" />
              Moved from previous team
            </span>
          )}
          {legendFlags.hasTeammates && (
            <span className="inline-flex items-center gap-1.5">
              <span
                className="inline-block h-3 w-1.5 border-y border-l"
                style={{ borderColor: "var(--ms2-teammate)" }}
                aria-hidden="true"
              />
              Primary teammates
            </span>
          )}
          {legendFlags.hasWinsBadge && (
            <span className="inline-flex items-center gap-1.5">
              <span
                className="inline-flex h-4 w-4 items-center justify-center rounded-full border text-[0.75rem] font-bold text-ink"
                style={{ borderColor: "var(--ms2-constructor)" }}
                aria-hidden="true"
              >
                W
              </span>
              Race wins count
            </span>
          )}
          {legendFlags.hasMetric && scene.metric && (
            <span className="inline-flex items-center gap-1.5">
              <span className="ms2-mono text-[0.75rem] text-ink" aria-hidden="true">
                123
              </span>
              {scene.metric.name} numeral
            </span>
          )}
          {legendFlags.hasCircuits && (
            <span className="inline-flex items-center gap-1.5">
              <span
                className="inline-block h-3.5 w-3.5 border"
                style={{ borderColor: "var(--ms2-circuit)" }}
                aria-hidden="true"
              />
              Circuit plate
            </span>
          )}
          {legendFlags.hasPath && (
            <span className="inline-flex items-center gap-1.5">
              <span className="inline-block w-5 border-t-2 border-ink" aria-hidden="true" />
              Head-to-head race count
            </span>
          )}
        </div>
        <span className="text-[0.76rem] text-mute">Drag to pan, scroll to zoom, click to inspect, ? for keys</span>
      </div>
    </div>
  );
}
