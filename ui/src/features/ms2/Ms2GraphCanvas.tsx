import { useEffect, useMemo, useRef, useState } from "react";
import {
  findNearestInDirection,
  fitLayoutToBox,
  layoutScene,
  placeLabels,
  type PositionedNode,
  type ViewTransform,
} from "./engine.ts";
import type { EntityKind } from "./data.ts";
import type { EdgeKind, NodeSpec, Scene } from "./scenes.ts";

export interface Ms2GraphCanvasProps {
  scene: Scene;
  selectedId: string | null;
  externalHighlightId?: string | null;
  onSelect: (node: NodeSpec | null) => void;
  onHoverNode?: (id: string | null) => void;
  onFocusNode: (node: NodeSpec) => void;
  minHeight?: number;
  className?: string;
}

const CANVAS_BG = "#0b0c10";
const GRID_DOT = "rgba(168, 177, 189, 0.08)";
const COLOR_DRIVER = "#dce2ea";
const COLOR_CONSTRUCTOR = "#e8b931";
const COLOR_CIRCUIT = "#58a6ff";
const COLOR_CHANGED = "#e10600";
const COLOR_TEAMMATE = "#6ee7b7";
const COLOR_PODIUM = "#60a5fa";
const COLOR_PATH = "#f0f1ef";
const COLOR_RACED = "rgba(197, 202, 209, 0.36)";
const COLOR_RACED_HI = "rgba(240, 241, 239, 0.92)";
const INK_LIGHT = "#f0f1ef";
const INK_SUB = "#bfc5ce";

function reliabilityColor(t: number): string {
  const c = Math.max(0, Math.min(1, t));
  // Blend muted slate-amber (#9e8645) -> bright gold (#f2c53d) -> crisp emerald-gold (#6ee7b7)
  if (c < 0.5) {
    const u = c * 2;
    const r = Math.round(160 + (232 - 160) * u);
    const g = Math.round(126 + (185 - 126) * u);
    const b = Math.round(74 + (49 - 74) * u);
    return `rgb(${r},${g},${b})`;
  }
  const u = (c - 0.5) * 2;
  const r = Math.round(232 + (110 - 232) * u);
  const g = Math.round(185 + (231 - 185) * u);
  const b = Math.round(49 + (183 - 49) * u);
  return `rgb(${r},${g},${b})`;
}

function drawNodeShape(ctx: CanvasRenderingContext2D, kind: EntityKind, x: number, y: number, r: number): void {
  ctx.beginPath();
  if (kind === "Driver") {
    ctx.arc(x, y, r, 0, Math.PI * 2);
  } else if (kind === "Constructor") {
    const s = r * 1.72;
    ctx.rect(x - s / 2, y - s / 2, s, s);
  } else {
    const d = r * 1.24;
    ctx.moveTo(x, y - d);
    ctx.lineTo(x + d, y);
    ctx.lineTo(x, y + d);
    ctx.lineTo(x - d, y);
    ctx.closePath();
  }
}

function edgeStyle(kind: EdgeKind, incident: boolean): { color: string; dash: number[]; width: number } {
  if (kind === "changedFrom") {
    return { color: incident ? "#ff5a4d" : "rgba(225, 6, 0, 0.78)", dash: [8, 4, 2, 4], width: incident ? 2.4 : 1.7 };
  }
  if (kind === "teammate") {
    return { color: incident ? "#a7f3d0" : "rgba(110, 231, 183, 0.55)", dash: [5, 4], width: incident ? 2.1 : 1.25 };
  }
  if (kind === "podiumAt") {
    return { color: incident ? "#93c5fd" : "rgba(96, 165, 250, 0.55)", dash: [2, 3], width: incident ? 2.0 : 1.2 };
  }
  if (kind === "path") {
    return { color: COLOR_PATH, dash: [], width: incident ? 3.2 : 2.6 };
  }
  return { color: incident ? COLOR_RACED_HI : COLOR_RACED, dash: [], width: incident ? 2.1 : 1.2 };
}

export function Ms2GraphCanvas({
  scene,
  selectedId,
  externalHighlightId = null,
  onSelect,
  onHoverNode,
  onFocusNode,
  minHeight = 480,
  className = "",
}: Ms2GraphCanvasProps) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const viewRef = useRef<ViewTransform>({ tx: 0, ty: 0, scale: 1 });
  const sizeRef = useRef({ w: 760, h: minHeight });
  const hoveredRef = useRef<string | null>(null);
  const kbdFocusRef = useRef<string | null>(null);
  const prevPositionsRef = useRef<Map<string, { x: number; y: number }>>(new Map());
  const animRef = useRef<{ start: number; duration: number; from: Map<string, { x: number; y: number }>; raf: number }>({
    start: 0,
    duration: 0,
    from: new Map(),
    raf: 0,
  });
  const dragRef = useRef<
    | { mode: "none" }
    | { mode: "pan"; startX: number; startY: number; origTx: number; origTy: number; moved: boolean }
    | { mode: "node"; node: PositionedNode; startX: number; startY: number; moved: boolean }
  >({ mode: "none" });
  const redrawRef = useRef<() => void>(() => {});

  const [hoveredNode, setHoveredNode] = useState<PositionedNode | null>(null);
  const [kbdFocusId, setKbdFocusId] = useState<string | null>(null);
  const [zoomPct, setZoomPct] = useState(100);
  const [viewMode, setViewMode] = useState<"canvas" | "table">("canvas");

  // Compute deterministic layout synchronously before paint (fixes G1)
  const positioned = useMemo(() => layoutScene(scene), [scene]);
  const positionedRef = useRef<PositionedNode[]>(positioned);
  positionedRef.current = positioned;

  // Present layers for dynamic legend (fixes G5)
  const presentKinds = useMemo(() => {
    const s = new Set<EntityKind>();
    for (const n of scene.nodes) s.add(n.kind);
    return s;
  }, [scene.nodes]);

  const presentEdges = useMemo(() => {
    const s = new Set<EdgeKind>();
    for (const e of scene.edges) s.add(e.kind);
    return s;
  }, [scene.edges]);

  const hasChangedDrivers = useMemo(() => scene.nodes.some((n) => n.changed), [scene.nodes]);

  useEffect(() => {
    if (viewMode !== "canvas") return;
    const canvas = canvasRef.current;
    const wrap = wrapRef.current;
    if (!canvas || !wrap) return;

    const nodes = positioned;
    const adj = new Map<string, Set<string>>();
    for (const e of scene.edges) {
      if (!adj.has(e.source)) adj.set(e.source, new Set());
      if (!adj.has(e.target)) adj.set(e.target, new Set());
      adj.get(e.source)!.add(e.target);
      adj.get(e.target)!.add(e.source);
    }

    const reducedMotion = typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;

    // Set up smooth 380ms eased position transition when nodes carry over between seasons
    if (animRef.current.raf) {
      cancelAnimationFrame(animRef.current.raf);
      animRef.current.raf = 0;
    }
    const prevMap = prevPositionsRef.current;
    const hasOverlap = !reducedMotion && prevMap.size > 0 && nodes.some((n) => prevMap.has(n.id));
    animRef.current = {
      start: performance.now(),
      duration: hasOverlap ? 380 : 0,
      from: new Map(prevMap),
      raf: 0,
    };

    const draw = () => {
      const ctx = canvas.getContext("2d");
      if (!ctx) return;
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const { w, h } = sizeRef.current;
      if (w <= 0 || h <= 0) return;

      const targetW = Math.round(w * dpr);
      const targetH = Math.round(h * dpr);
      if (canvas.width !== targetW || canvas.height !== targetH) {
        canvas.width = targetW;
        canvas.height = targetH;
      }

      // Compute eased interpolation progress
      let ease = 1;
      if (animRef.current.duration > 0) {
        const elapsed = performance.now() - animRef.current.start;
        const rawT = Math.max(0, Math.min(1, elapsed / animRef.current.duration));
        ease = 1 - Math.pow(1 - rawT, 3);
        if (rawT >= 1) animRef.current.duration = 0;
      }

      const renderNodes: PositionedNode[] =
        ease < 1
          ? nodes.map((n) => {
              const prev = animRef.current.from.get(n.id);
              if (!prev) return n;
              return { ...n, x: prev.x + (n.x - prev.x) * ease, y: prev.y + (n.y - prev.y) * ease };
            })
          : nodes;
      const renderById = new Map(renderNodes.map((n) => [n.id, n]));

      ctx.save();
      ctx.scale(dpr, dpr);
      ctx.fillStyle = CANVAS_BG;
      ctx.fillRect(0, 0, w, h);

      const view = viewRef.current;
      const { tx, ty, scale } = view;

      // Quiet coordinate dot grid
      const step = Math.max(26, 40 * scale);
      const offX = ((tx % step) + step) % step;
      const offY = ((ty % step) + step) % step;
      ctx.fillStyle = GRID_DOT;
      for (let gx = offX; gx < w; gx += step) {
        for (let gy = offY; gy < h; gy += step) {
          ctx.fillRect(gx, gy, 1, 1);
        }
      }

      const focusId = hoveredRef.current ?? kbdFocusRef.current ?? externalHighlightId ?? selectedId;
      const focusNeighbors = focusId ? adj.get(focusId) ?? new Set<string>() : null;

      // 1. Edges in world space
      ctx.save();
      ctx.translate(tx, ty);
      ctx.scale(scale, scale);

      for (const e of scene.edges) {
        const a = renderById.get(e.source);
        const b = renderById.get(e.target);
        if (!a || !b) continue;
        const incident = focusId !== null && (e.source === focusId || e.target === focusId);
        const dimmed = focusId !== null && !incident;
        const style = edgeStyle(e.kind, incident);

        ctx.beginPath();
        ctx.moveTo(a.x, a.y);
        ctx.lineTo(b.x, b.y);
        ctx.strokeStyle = style.color;
        ctx.globalAlpha = dimmed ? 0.12 : e.kind === "changedFrom" ? (ease < 1 ? 0.95 : 0.72) : 0.92;
        ctx.lineWidth = style.width / Math.sqrt(scale);
        ctx.setLineDash(style.dash.map((v) => v / scale));
        ctx.stroke();

        // Draw inline weight label on Q3 path edges
        if (e.kind === "path" && e.label && !dimmed) {
          const mx = (a.x + b.x) / 2;
          const my = (a.y + b.y) / 2 - 14 / scale;
          ctx.save();
          ctx.setLineDash([]);
          ctx.globalAlpha = 1;
          ctx.font = `600 ${12 / scale}px "Barlow", system-ui, sans-serif`;
          ctx.textAlign = "center";
          ctx.textBaseline = "middle";
          ctx.fillStyle = INK_SUB;
          ctx.fillText(e.label, mx, my);
          ctx.restore();
        }
      }
      ctx.setLineDash([]);
      ctx.globalAlpha = 1;

      // 2. Nodes in world space
      const ordered = [...renderNodes].sort((a, b) => {
        const rank = (n: PositionedNode) =>
          n.id === focusId ? 5 : n.id === selectedId ? 4 : n.changed ? 3 : n.kind !== "Driver" ? 2 : 1;
        return rank(a) - rank(b);
      });

      for (const n of ordered) {
        const isFocus = n.id === focusId;
        const isSelected = n.id === selectedId;
        const isNeighbor = focusNeighbors?.has(n.id) ?? false;
        const dimmed = focusId !== null && !isFocus && !isNeighbor;

        ctx.globalAlpha = dimmed ? 0.2 : 1;

        // Distinct fill per semantic channel (G3)
        let fill = COLOR_DRIVER;
        if (n.kind === "Constructor") {
          fill = scene.id === "q2" && n.scaleValue !== undefined ? reliabilityColor(n.scaleValue) : COLOR_CONSTRUCTOR;
        } else if (n.kind === "Circuit") {
          fill = COLOR_CIRCUIT;
        } else if (n.changed) {
          fill = COLOR_DRIVER;
        }

        drawNodeShape(ctx, n.kind, n.x, n.y, n.r);
        ctx.fillStyle = fill;
        ctx.fill();

        ctx.lineWidth = (isSelected || isFocus ? 2.4 : 1.25) / Math.sqrt(scale);
        ctx.strokeStyle = isSelected || isFocus ? "#ffffff" : CANVAS_BG;
        ctx.stroke();

        // Changed primary constructor channel: crisp outer signal-red ring (distinct from mint teammate dashes)
        if (n.changed) {
          drawNodeShape(ctx, n.kind, n.x, n.y, n.r + 3.4 / Math.sqrt(scale));
          ctx.lineWidth = 2.0 / Math.sqrt(scale);
          ctx.strokeStyle = COLOR_CHANGED;
          ctx.stroke();
        }

        // Q1 win tick marks around driver circle
        if (scene.id === "q1" && n.kind === "Driver" && (n.metrics.wins ?? 0) > 0) {
          const wins = n.metrics.wins ?? 0;
          const tickR0 = n.r + 2.2 / Math.sqrt(scale);
          const tickR1 = n.r + 5.8 / Math.sqrt(scale);
          ctx.strokeStyle = COLOR_CONSTRUCTOR;
          ctx.lineWidth = 1.6 / Math.sqrt(scale);
          for (let wIdx = 0; wIdx < wins; wIdx++) {
            const ang = -Math.PI / 2 + (wIdx / Math.max(wins, 10)) * Math.PI * 2;
            ctx.beginPath();
            ctx.moveTo(n.x + Math.cos(ang) * tickR0, n.y + Math.sin(ang) * tickR0);
            ctx.lineTo(n.x + Math.cos(ang) * tickR1, n.y + Math.sin(ang) * tickR1);
            ctx.stroke();
          }
        }

        // Selection or keyboard focus ring
        if (isSelected || n.id === kbdFocusRef.current) {
          drawNodeShape(ctx, n.kind, n.x, n.y, n.r + 6 / Math.sqrt(scale));
          ctx.lineWidth = 1.6 / Math.sqrt(scale);
          ctx.strokeStyle = INK_LIGHT;
          ctx.stroke();
        }
      }
      ctx.globalAlpha = 1;
      ctx.restore();

      // 3. Collision-free labels in screen space (fixes G2)
      ctx.font = '600 12px "Barlow", system-ui, sans-serif';
      ctx.textBaseline = "middle";
      const placed = placeLabels(renderNodes, view, w, h, focusId, focusNeighbors, (txt) => ctx.measureText(txt).width);

      for (const lbl of placed) {
        const node = renderById.get(lbl.id);
        if (!node) continue;
        const isFocus = lbl.id === focusId;
        const isSelected = lbl.id === selectedId;

        if (lbl.leaderFrom) {
          ctx.beginPath();
          ctx.moveTo(lbl.leaderFrom.x, lbl.leaderFrom.y);
          ctx.lineTo((lbl.box.x0 + lbl.box.x1) / 2, (lbl.box.y0 + lbl.box.y1) / 2);
          ctx.strokeStyle = "rgba(197, 202, 209, 0.38)";
          ctx.lineWidth = 1;
          ctx.stroke();
        }

        ctx.fillStyle = "rgba(10, 11, 14, 0.88)";
        ctx.fillRect(lbl.box.x0, lbl.box.y0, lbl.box.x1 - lbl.box.x0, lbl.box.y1 - lbl.box.y0);

        if (isFocus || isSelected || node.changed) {
          ctx.strokeStyle = node.changed ? COLOR_CHANGED : INK_LIGHT;
          ctx.lineWidth = 1;
          ctx.strokeRect(lbl.box.x0 + 0.5, lbl.box.y0 + 0.5, lbl.box.x1 - lbl.box.x0 - 1, lbl.box.y1 - lbl.box.y0 - 1);
        }

        ctx.textAlign = lbl.align;
        ctx.fillStyle = isFocus || isSelected ? INK_LIGHT : node.kind === "Constructor" ? COLOR_CONSTRUCTOR : node.kind === "Circuit" ? COLOR_CIRCUIT : INK_LIGHT;
        ctx.fillText(lbl.text, lbl.x, lbl.y);
      }

      ctx.restore();

      // Save final positions for next season transition
      if (ease >= 1) {
        const nextMap = new Map<string, { x: number; y: number }>();
        for (const n of nodes) nextMap.set(n.id, { x: n.x, y: n.y });
        prevPositionsRef.current = nextMap;
      } else {
        animRef.current.raf = requestAnimationFrame(draw);
      }
    };

    redrawRef.current = draw;

    const doFit = (w: number, h: number) => {
      sizeRef.current = { w, h };
      const v = fitLayoutToBox(nodes, w, h, { top: 44, right: 20, bottom: 26, left: 20 });
      viewRef.current = v;
      setZoomPct(Math.round(v.scale * 100));
      draw();
    };

    const rect = wrap.getBoundingClientRect();
    doFit(Math.max(280, Math.round(rect.width)), Math.max(minHeight, Math.round(rect.height)));

    const ro = new ResizeObserver((entries) => {
      for (const entry of entries) {
        const nextW = Math.max(280, Math.round(entry.contentRect.width));
        const nextH = Math.max(minHeight, Math.round(entry.contentRect.height));
        if (Math.abs(nextW - sizeRef.current.w) > 2 || Math.abs(nextH - sizeRef.current.h) > 2) {
          doFit(nextW, nextH);
        }
      }
    });
    ro.observe(wrap);

    const screenToWorld = (sx: number, sy: number) => ({
      wx: (sx - viewRef.current.tx) / viewRef.current.scale,
      wy: (sy - viewRef.current.ty) / viewRef.current.scale,
    });

    const hitTest = (sx: number, sy: number): PositionedNode | null => {
      const { wx, wy } = screenToWorld(sx, sy);
      const hitPad = 6 / viewRef.current.scale;
      let best: PositionedNode | null = null;
      let bestDist = Infinity;
      for (const n of nodes) {
        const dist = Math.hypot(n.x - wx, n.y - wy);
        if (dist <= n.r + hitPad && dist < bestDist) {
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
      const hit = hitTest(sx, sy);
      if (hit) {
        dragRef.current = { mode: "node", node: hit, startX: sx, startY: sy, moved: false };
      } else {
        dragRef.current = {
          mode: "pan",
          startX: sx,
          startY: sy,
          origTx: viewRef.current.tx,
          origTy: viewRef.current.ty,
          moved: false,
        };
      }
    };

    const onPointerMove = (ev: PointerEvent) => {
      const { sx, sy } = localCoords(ev);
      const drag = dragRef.current;
      if (drag.mode === "pan") {
        const dx = sx - drag.startX;
        const dy = sy - drag.startY;
        if (Math.abs(dx) > 3 || Math.abs(dy) > 3) drag.moved = true;
        viewRef.current.tx = drag.origTx + dx;
        viewRef.current.ty = drag.origTy + dy;
        draw();
        return;
      }
      if (drag.mode === "node") {
        const dx = sx - drag.startX;
        const dy = sy - drag.startY;
        if (Math.abs(dx) > 3 || Math.abs(dy) > 3) drag.moved = true;
        const { wx, wy } = screenToWorld(sx, sy);
        drag.node.x = wx;
        drag.node.y = wy;
        draw();
        return;
      }

      const hit = hitTest(sx, sy);
      const nextId = hit ? hit.id : null;
      if (nextId !== hoveredRef.current) {
        hoveredRef.current = nextId;
        setHoveredNode(hit);
        onHoverNode?.(nextId);
        canvas.style.cursor = hit ? "pointer" : "grab";
        draw();
      }
    };

    const onPointerUp = (ev: PointerEvent) => {
      const drag = dragRef.current;
      dragRef.current = { mode: "none" };
      if (canvas.hasPointerCapture(ev.pointerId)) canvas.releasePointerCapture(ev.pointerId);
      if (drag.mode === "node" && !drag.moved) {
        kbdFocusRef.current = drag.node.id;
        setKbdFocusId(drag.node.id);
        onSelect(drag.node);
      } else if (drag.mode === "pan" && !drag.moved) {
        const { sx, sy } = localCoords(ev);
        if (!hitTest(sx, sy)) {
          kbdFocusRef.current = null;
          setKbdFocusId(null);
          onSelect(null);
        }
      }
    };

    const onDoubleClick = (ev: MouseEvent) => {
      const { sx, sy } = localCoords(ev);
      const hit = hitTest(sx, sy);
      if (hit) onFocusNode(hit);
    };

    const onWheel = (ev: WheelEvent) => {
      ev.preventDefault();
      const { sx, sy } = localCoords(ev);
      const factor = ev.deltaY < 0 ? 1.14 : 0.88;
      const prev = viewRef.current.scale;
      const next = Math.max(0.45, Math.min(3.0, prev * factor));
      viewRef.current.tx = sx - ((sx - viewRef.current.tx) / prev) * next;
      viewRef.current.ty = sy - ((sy - viewRef.current.ty) / prev) * next;
      viewRef.current.scale = next;
      setZoomPct(Math.round(next * 100));
      draw();
    };

    const onPointerLeave = () => {
      if (hoveredRef.current !== null) {
        hoveredRef.current = null;
        setHoveredNode(null);
        onHoverNode?.(null);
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
      if (animRef.current.raf) cancelAnimationFrame(animRef.current.raf);
      ro.disconnect();
      canvas.removeEventListener("pointerdown", onPointerDown);
      canvas.removeEventListener("pointermove", onPointerMove);
      canvas.removeEventListener("pointerup", onPointerUp);
      canvas.removeEventListener("pointerleave", onPointerLeave);
      canvas.removeEventListener("dblclick", onDoubleClick);
      canvas.removeEventListener("wheel", onWheel);
    };
  }, [positioned, scene.edges, scene.id, viewMode, minHeight, onSelect, onFocusNode, onHoverNode]);

  // Redraw immediately when selection, external highlight, or keyboard focus changes
  useEffect(() => {
    redrawRef.current();
  }, [selectedId, externalHighlightId, kbdFocusId]);

  const zoomBy = (factor: number) => {
    const { w, h } = sizeRef.current;
    const prev = viewRef.current.scale;
    const next = Math.max(0.45, Math.min(3.0, prev * factor));
    viewRef.current.tx = w / 2 - ((w / 2 - viewRef.current.tx) / prev) * next;
    viewRef.current.ty = h / 2 - ((h / 2 - viewRef.current.ty) / prev) * next;
    viewRef.current.scale = next;
    setZoomPct(Math.round(next * 100));
    redrawRef.current();
  };

  const resetFit = () => {
    const { w, h } = sizeRef.current;
    const v = fitLayoutToBox(positionedRef.current, w, h, { top: 44, right: 20, bottom: 26, left: 20 });
    viewRef.current = v;
    setZoomPct(Math.round(v.scale * 100));
    redrawRef.current();
  };

  const onCanvasKeyDown = (ev: React.KeyboardEvent<HTMLCanvasElement>) => {
    const dirMap: Record<string, "up" | "down" | "left" | "right"> = {
      ArrowUp: "up",
      ArrowDown: "down",
      ArrowLeft: "left",
      ArrowRight: "right",
    };
    const dir = dirMap[ev.key];
    if (dir) {
      ev.preventDefault();
      const nextId = findNearestInDirection(positionedRef.current, kbdFocusRef.current ?? selectedId, dir, viewRef.current);
      kbdFocusRef.current = nextId;
      setKbdFocusId(nextId);
      const found = positionedRef.current.find((n) => n.id === nextId) ?? null;
      setHoveredNode(found);
      onHoverNode?.(nextId);
      return;
    }
    if (ev.key === "Enter" || ev.key === " ") {
      ev.preventDefault();
      const active = positionedRef.current.find((n) => n.id === (kbdFocusRef.current ?? selectedId));
      if (active) onSelect(active);
      return;
    }
    if (ev.key === "Escape") {
      ev.preventDefault();
      kbdFocusRef.current = null;
      setKbdFocusId(null);
      setHoveredNode(null);
      onHoverNode?.(null);
      onSelect(null);
    }
  };

  const activeCanvasNode = hoveredNode ?? (kbdFocusId ? positioned.find((n) => n.id === kbdFocusId) ?? null : null);

  return (
    <div className={`ms2-graph-shell flex flex-col border-t border-b border-line bg-paper ${className}`}>
      {/* Canvas toolbar: zoom controls (>= 40px targets, true minus glyph) + View as table toggle */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line px-3 py-2">
        <div className="min-w-0">
          <p className="truncate font-display text-[1.05rem] font-bold text-ink">{scene.title}</p>
          <p className="truncate text-[0.82rem] text-steel">{scene.subtitle}</p>
        </div>
        <div className="flex items-center gap-1.5">
          {viewMode === "canvas" && (
            <>
              <button
                type="button"
                onClick={() => zoomBy(1.22)}
                aria-label="Zoom in graph"
                className="ms2-btn-control min-h-10 min-w-10 px-2.5 font-mono text-[1rem] leading-none"
              >
                +
              </button>
              <button
                type="button"
                onClick={() => zoomBy(0.82)}
                aria-label="Zoom out graph"
                className="ms2-btn-control min-h-10 min-w-10 px-2.5 font-mono text-[1rem] leading-none"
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
        <div ref={wrapRef} className="relative w-full flex-1 select-none" style={{ minHeight: `${minHeight}px` }}>
          <canvas
            ref={canvasRef}
            tabIndex={0}
            role="application"
            onKeyDown={onCanvasKeyDown}
            aria-label={`${scene.title}. ${scene.nodes.length} nodes and ${scene.edges.length} relationships. Use arrow keys to move between nodes, Enter to select, Escape to clear.`}
            className="block h-full w-full touch-none focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-ink"
          />
          {activeCanvasNode && (
            <div className="pointer-events-none absolute top-2.5 left-2.5 z-10 max-w-[18rem] border border-line2 bg-paper/95 px-3 py-2 text-[0.82rem] text-ink">
              <p className="font-semibold text-ink">{activeCanvasNode.label}</p>
              <p className="text-steel">
                {activeCanvasNode.kind}
                {activeCanvasNode.nationality ? `, ${activeCanvasNode.nationality}` : ""}
                {activeCanvasNode.badge ? ` (${activeCanvasNode.badge})` : ""}
              </p>
            </div>
          )}
        </div>
      ) : (
        <div tabIndex={0} aria-label={`${scene.title} table`} className="relative max-h-[520px] overflow-auto px-3 py-3">
          <table className="w-full min-w-[460px] border-collapse text-left text-[0.86rem]">
            <caption className="sr-only">{scene.title}: nodes and connections</caption>
            <thead>
              <tr className="border-b border-line2 text-steel">
                <th className="px-2.5 py-2 font-semibold">Entity</th>
                <th className="px-2.5 py-2 font-semibold">Type</th>
                <th className="px-2.5 py-2 font-semibold">Note</th>
                <th className="px-2.5 py-2 text-right font-semibold">Links</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {scene.nodes.map((n) => (
                <tr key={n.id} className={selectedId === n.id ? "bg-panel2" : ""}>
                  <td className="px-2.5 py-2">
                    <button
                      type="button"
                      onClick={() => onSelect(n)}
                      className="min-h-10 text-left font-semibold text-ink underline-offset-2 hover:underline"
                    >
                      {n.label}
                    </button>
                  </td>
                  <td className="px-2.5 py-2 text-steel">{n.kind}</td>
                  <td className="px-2.5 py-2 text-steel">{n.badge ?? n.nationality}</td>
                  <td className="figure px-2.5 py-2 text-right text-ink">{n.degree}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {/* Dynamic legend: lists ONLY shapes and edge channels present in the active scene (fixes G3, G5) */}
      <div className="flex flex-wrap items-center justify-between gap-x-5 gap-y-2 border-t border-line px-3 py-2 text-[0.8rem] text-steel">
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5">
          {presentKinds.has("Driver") && (
            <span className="inline-flex items-center gap-1.5">
              <span className="inline-block h-2.5 w-2.5 rounded-full" style={{ background: COLOR_DRIVER }} aria-hidden />
              Driver
            </span>
          )}
          {hasChangedDrivers && (
            <span className="inline-flex items-center gap-1.5 text-ink">
              <span
                className="inline-block h-3 w-3 rounded-full border-2"
                style={{ borderColor: COLOR_CHANGED, background: COLOR_DRIVER }}
                aria-hidden
              />
              Changed constructor
            </span>
          )}
          {presentKinds.has("Constructor") && (
            <span className="inline-flex items-center gap-1.5">
              <span className="inline-block h-2.5 w-2.5" style={{ background: COLOR_CONSTRUCTOR }} aria-hidden />
              Constructor
            </span>
          )}
          {presentKinds.has("Circuit") && (
            <span className="inline-flex items-center gap-1.5">
              <span className="inline-block h-2.5 w-2.5 rotate-45" style={{ background: COLOR_CIRCUIT }} aria-hidden />
              Circuit
            </span>
          )}
          {presentEdges.has("racedFor") && (
            <span className="inline-flex items-center gap-1.5">
              <span className="inline-block h-0 w-4 border-t-2" style={{ borderColor: COLOR_RACED_HI }} aria-hidden />
              Raced for
            </span>
          )}
          {presentEdges.has("changedFrom") && (
            <span className="inline-flex items-center gap-1.5">
              <span className="inline-block h-0 w-4 border-t-2 border-dashed" style={{ borderColor: COLOR_CHANGED }} aria-hidden />
              Previous season team
            </span>
          )}
          {presentEdges.has("teammate") && (
            <span className="inline-flex items-center gap-1.5">
              <span className="inline-block h-0 w-4 border-t-2 border-dashed" style={{ borderColor: COLOR_TEAMMATE }} aria-hidden />
              Teammates
            </span>
          )}
          {presentEdges.has("podiumAt") && (
            <span className="inline-flex items-center gap-1.5">
              <span className="inline-block h-0 w-4 border-t-2 border-dotted" style={{ borderColor: COLOR_PODIUM }} aria-hidden />
              Podium or win at circuit
            </span>
          )}
          {presentEdges.has("path") && (
            <span className="inline-flex items-center gap-1.5">
              <span className="inline-block h-0 w-4 border-t-2" style={{ borderColor: COLOR_PATH }} aria-hidden />
              Shared constructor path
            </span>
          )}
        </div>
        <span className="text-mute">Drag to pan, scroll to zoom, click to inspect, arrow keys to step</span>
      </div>
    </div>
  );
}
