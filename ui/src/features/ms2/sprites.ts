import {
  blendOverDark,
  circuitCountryCode,
  constructorAccentColor,
  constructorLogoAsset,
  constructorShortCode,
  driverInitials,
  driverPortraitAsset,
  ringStyleForTeam,
} from "./assets.ts";

export const MAX_SPRITES = 300;
export const CROSSFADE_MS = 150;
export const FIRST_PAINT_WAIT_MS = 400;

export type SpriteLod = "dot" | "image-min-labels" | "image-full-labels";

/** Section 5.3 LOD thresholds based on effective node diameter in CSS pixels. */
export function spriteLod(effectiveDiameterPx: number): SpriteLod {
  if (effectiveDiameterPx < 14) return "dot";
  if (effectiveDiameterPx < 28) return "image-min-labels";
  return "image-full-labels";
}

export type SpriteSurface = HTMLCanvasElement | OffscreenCanvas;

export interface DriverSpriteSpec {
  kind: "driver";
  id: string;
  driverId: number;
  firstName: string;
  lastName: string;
  teamId: number;
  teamName: string;
  year: number;
  changed?: boolean;
}

export interface ConstructorSpriteSpec {
  kind: "constructor" | "ghost";
  id: string;
  constructorId: number;
  name: string;
  year: number;
}

export interface CircuitSpriteSpec {
  kind: "circuit";
  id: string;
  circuitId: number;
  name: string;
  country: string;
}

export type SpriteSpec = DriverSpriteSpec | ConstructorSpriteSpec | CircuitSpriteSpec;

/** Bounded LRU cache (hard cap 300 sprites per Section 5.3). */
export class LruCache<K, V> {
  private readonly map = new Map<K, V>();
  readonly maxSize: number;

  constructor(maxSize = MAX_SPRITES) {
    this.maxSize = Math.max(1, maxSize);
  }

  get size(): number {
    return this.map.size;
  }

  get(key: K): V | undefined {
    const val = this.map.get(key);
    if (val === undefined) return undefined;
    this.map.delete(key);
    this.map.set(key, val);
    return val;
  }

  set(key: K, value: V): void {
    if (this.map.has(key)) this.map.delete(key);
    this.map.set(key, value);
    while (this.map.size > this.maxSize) {
      const oldest = this.map.keys().next().value;
      if (oldest === undefined) break;
      this.map.delete(oldest);
    }
  }

  has(key: K): boolean {
    return this.map.has(key);
  }

  clear(): void {
    this.map.clear();
  }
}

interface ImageEntry {
  status: "loading" | "ready" | "failed";
  bitmap: ImageBitmap | HTMLImageElement | null;
  loadedAt: number;
  promise?: Promise<void>;
}

const DARK_BG = "#0b0c10";
const PLATE_BG = "#141821";
const PLATE_STROKE = "#464f5e";
const GHOST_STROKE = "#868f9e";
const LIGHT_INK = "#f2f2f0";
const CHANGED_RED = "#e10600";
const CIRCUIT_BLUE = "#58a6ff";

function createSurface(pxW: number, pxH: number): SpriteSurface {
  if (typeof OffscreenCanvas !== "undefined") {
    return new OffscreenCanvas(pxW, pxH);
  }
  const c = document.createElement("canvas");
  c.width = pxW;
  c.height = pxH;
  return c;
}

function get2d(surface: SpriteSurface): CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D | null {
  return surface.getContext("2d") as CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D | null;
}

/** Hand-drawn bent-arrow badge for drivers who changed primary constructor (Section 4.1, no icon fonts). */
function drawChangedBadge(
  ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D,
  cx: number,
  cy: number,
  r: number,
): void {
  const bx = cx + r * 0.72;
  const by = cy - r * 0.72;
  const br = Math.max(6.5, r * 0.28);

  ctx.save();
  ctx.beginPath();
  ctx.arc(bx, by, br + 1.2, 0, Math.PI * 2);
  ctx.fillStyle = DARK_BG;
  ctx.fill();

  ctx.beginPath();
  ctx.arc(bx, by, br, 0, Math.PI * 2);
  ctx.fillStyle = CHANGED_RED;
  ctx.fill();

  // Bent arrow pointing bottom-left to top-right
  const s = br * 0.48;
  ctx.strokeStyle = LIGHT_INK;
  ctx.lineWidth = Math.max(1.3, br * 0.2);
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  ctx.beginPath();
  ctx.moveTo(bx - s * 0.85, by + s * 0.65);
  ctx.lineTo(bx - s * 0.85, by - s * 0.15);
  ctx.lineTo(bx + s * 0.7, by - s * 0.15);
  ctx.stroke();

  // Arrowhead
  ctx.beginPath();
  ctx.moveTo(bx + s * 0.25, by - s * 0.68);
  ctx.lineTo(bx + s * 0.82, by - s * 0.15);
  ctx.lineTo(bx + s * 0.25, by + s * 0.38);
  ctx.stroke();
  ctx.restore();
}

/** Render a circular-cropped driver portrait or flat monogram fallback onto an offscreen sprite. */
export function buildDriverSprite(
  spec: DriverSpriteSpec,
  diameterCss: number,
  dpr: number,
  photo: ImageBitmap | HTMLImageElement | null,
  focus: readonly [number, number] = [0.5, 0.2],
): { surface: SpriteSurface; padCss: number } {
  // Extra padding accommodates the outer changed ring and corner badge without clipping
  const padCss = spec.changed ? Math.ceil(diameterCss * 0.22) : 4;
  const boxCss = diameterCss + padCss * 2;
  const surface = createSurface(Math.ceil(boxCss * dpr), Math.ceil(boxCss * dpr));
  const ctx = get2d(surface);
  if (!ctx) return { surface, padCss };

  ctx.scale(dpr, dpr);
  const cx = boxCss / 2;
  const cy = boxCss / 2;
  const r = diameterCss / 2;
  const teamHex = constructorAccentColor(spec.teamId, spec.teamName, spec.year);
  const { ringColor, accentDotColor } = ringStyleForTeam(teamHex);

  // Outer changed-constructor ring (Section 4.1)
  if (spec.changed) {
    ctx.beginPath();
    ctx.arc(cx, cy, r + 4, 0, Math.PI * 2);
    ctx.strokeStyle = CHANGED_RED;
    ctx.lineWidth = 2.6;
    ctx.stroke();
  }

  // Interior fill (either face photo cropped once inside this offscreen sprite, or flat 25% team-tinted monogram)
  ctx.save();
  ctx.beginPath();
  ctx.arc(cx, cy, r - 1, 0, Math.PI * 2);
  ctx.clip();

  if (photo) {
    ctx.fillStyle = DARK_BG;
    ctx.fillRect(cx - r, cy - r, diameterCss, diameterCss);
    const iw = "naturalWidth" in photo ? photo.naturalWidth || photo.width : photo.width;
    const ih = "naturalHeight" in photo ? photo.naturalHeight || photo.height : photo.height;
    if (iw > 0 && ih > 0) {
      // Face-focused square crop: match shorter edge and bias vertically toward focus[1]
      const crop = Math.min(iw, ih);
      const sx = Math.max(0, Math.min(iw - crop, iw * focus[0] - crop * 0.5));
      const sy = Math.max(0, Math.min(ih - crop, ih * focus[1] - crop * 0.36));
      ctx.drawImage(photo, sx, sy, crop, crop, cx - r, cy - r, diameterCss, diameterCss);
    }
  } else {
    ctx.fillStyle = blendOverDark(teamHex, 0.25);
    ctx.fillRect(cx - r, cy - r, diameterCss, diameterCss);
    const initials = driverInitials(spec.firstName, spec.lastName);
    const fontPx = Math.max(11, Math.round(diameterCss * 0.42));
    ctx.fillStyle = LIGHT_INK;
    ctx.font = `700 ${fontPx}px "Barlow Condensed", "Arial Narrow", sans-serif`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(initials, cx, cy + 1);
  }
  ctx.restore();

  // 2 px constructor color ring (or neutral light ring when contrast < 3:1)
  ctx.beginPath();
  ctx.arc(cx, cy, r - 1, 0, Math.PI * 2);
  ctx.strokeStyle = ringColor;
  ctx.lineWidth = 2;
  ctx.stroke();

  // 4 px team color dot at lower right when contrast fallback ring was used
  if (accentDotColor) {
    const dx = cx + r * 0.68;
    const dy = cy + r * 0.68;
    ctx.beginPath();
    ctx.arc(dx, dy, 3.2, 0, Math.PI * 2);
    ctx.fillStyle = DARK_BG;
    ctx.fill();
    ctx.beginPath();
    ctx.arc(dx, dy, 2.2, 0, Math.PI * 2);
    ctx.fillStyle = accentDotColor;
    ctx.fill();
  }

  if (spec.changed) {
    drawChangedBadge(ctx, cx, cy, r);
  }

  return { surface, padCss };
}

/** Render a constructor logo (or 3-letter code fallback) onto a flat dark plate or ghost outline (Sections 4.2, 4.3). */
export function buildConstructorSprite(
  spec: ConstructorSpriteSpec,
  diameterCss: number,
  dpr: number,
  logoImg: ImageBitmap | HTMLImageElement | null,
): { surface: SpriteSurface; padCss: number } {
  const padCss = 4;
  const boxCss = diameterCss + padCss * 2;
  const surface = createSurface(Math.ceil(boxCss * dpr), Math.ceil(boxCss * dpr));
  const ctx = get2d(surface);
  if (!ctx) return { surface, padCss };

  ctx.scale(dpr, dpr);
  const cx = boxCss / 2;
  const cy = boxCss / 2;
  const s = diameterCss;
  const x0 = cx - s / 2;
  const y0 = cy - s / 2;
  const isGhost = spec.kind === "ghost";
  const teamHex = constructorAccentColor(spec.constructorId, spec.name, spec.year);
  const { ringColor } = ringStyleForTeam(teamHex);

  if (isGhost) {
    // Section 4.3: no plate fill, dashed 1 px outline, 55% opacity mark
    ctx.save();
    ctx.setLineDash([4, 3]);
    ctx.strokeStyle = GHOST_STROKE;
    ctx.lineWidth = 1.25;
    ctx.strokeRect(x0 + 0.5, y0 + 0.5, s - 1, s - 1);
    ctx.restore();
  } else {
    // Section 4.2: flat dark neutral square plate with 1 px rule + thin top team stripe
    ctx.fillStyle = PLATE_BG;
    ctx.fillRect(x0, y0, s, s);
    ctx.strokeStyle = PLATE_STROKE;
    ctx.lineWidth = 1;
    ctx.strokeRect(x0 + 0.5, y0 + 0.5, s - 1, s - 1);
    ctx.fillStyle = ringColor;
    ctx.fillRect(x0 + 1, y0 + 1, s - 2, 2.5);
  }

  if (logoImg) {
    const iw = "naturalWidth" in logoImg ? logoImg.naturalWidth || logoImg.width : logoImg.width;
    const ih = "naturalHeight" in logoImg ? logoImg.naturalHeight || logoImg.height : logoImg.height;
    if (iw > 0 && ih > 0) {
      const inset = s * 0.17;
      const availW = s - inset * 2;
      const availH = s - inset * 2 - (isGhost ? 0 : 2);
      const scale = Math.min(availW / iw, availH / ih);
      const dw = Math.max(4, iw * scale);
      const dh = Math.max(4, ih * scale);

      // Tint monochrome mark to crisp light ink on an isolated scratch surface (matches TeamBadge.tsx)
      const scratch = createSurface(Math.ceil(dw * dpr), Math.ceil(dh * dpr));
      const sctx = get2d(scratch);
      if (sctx) {
        sctx.scale(dpr, dpr);
        sctx.drawImage(logoImg, 0, 0, dw, dh);
        sctx.globalCompositeOperation = "source-in";
        sctx.fillStyle = LIGHT_INK;
        sctx.fillRect(0, 0, dw, dh);
        ctx.save();
        ctx.globalAlpha = isGhost ? 0.55 : 0.96;
        ctx.drawImage(scratch, cx - dw / 2, cy - dh / 2 + (isGhost ? 0 : 1), dw, dh);
        ctx.restore();
      }
    }
  } else {
    const code = constructorShortCode(spec.constructorId, spec.name);
    const fontPx = Math.max(11, Math.round(s * 0.36));
    ctx.save();
    ctx.globalAlpha = isGhost ? 0.55 : 0.96;
    ctx.fillStyle = LIGHT_INK;
    ctx.font = `700 ${fontPx}px "Barlow Condensed", "Arial Narrow", sans-serif`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(code, cx, cy + (isGhost ? 0.5 : 1.5));
    ctx.restore();
  }

  return { surface, padCss };
}

/** Render a flat square circuit plate with three-letter country code (Section 4.5, Q4 only). */
export function buildCircuitSprite(
  spec: CircuitSpriteSpec,
  diameterCss: number,
  dpr: number,
): { surface: SpriteSurface; padCss: number } {
  const padCss = 4;
  const boxCss = diameterCss + padCss * 2;
  const surface = createSurface(Math.ceil(boxCss * dpr), Math.ceil(boxCss * dpr));
  const ctx = get2d(surface);
  if (!ctx) return { surface, padCss };

  ctx.scale(dpr, dpr);
  const cx = boxCss / 2;
  const cy = boxCss / 2;
  const s = diameterCss;
  const x0 = cx - s / 2;
  const y0 = cy - s / 2;

  ctx.fillStyle = PLATE_BG;
  ctx.fillRect(x0, y0, s, s);
  ctx.strokeStyle = CIRCUIT_BLUE;
  ctx.lineWidth = 1.5;
  ctx.strokeRect(x0 + 0.75, y0 + 0.75, s - 1.5, s - 1.5);

  const code = circuitCountryCode(spec.country);
  ctx.fillStyle = LIGHT_INK;
  ctx.font = `700 ${Math.max(12, Math.round(s * 0.36))}px "Barlow Condensed", "Arial Narrow", sans-serif`;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(code, cx, cy + 1);

  return { surface, padCss };
}

export interface SpriteLookupResult {
  surface: SpriteSurface;
  fallbackSurface: SpriteSurface | null;
  padCss: number;
  /** 0 to 1 cross-fade alpha for the real image over its monogram placeholder (150 ms). */
  fadeAlpha: number;
  animating: boolean;
  usedFallback: boolean;
}

/**
 * Manages decoding images with createImageBitmap, baking circular/logo sprites at 1x and DPR,
 * keeping a strict 300-sprite LRU cache, and supporting forced failure IDs for tests.
 */
export class SpriteManager {
  readonly cache = new LruCache<string, { surface: SpriteSurface; padCss: number }>(MAX_SPRITES);
  private readonly images = new Map<string, ImageEntry>();
  private readonly forcedFailures = new Set<string>();
  private readonly listeners = new Set<() => void>();

  constructor(forceFailIds?: Iterable<string>) {
    if (forceFailIds) {
      for (const id of forceFailIds) this.forcedFailures.add(id);
    }
  }

  setForcedFailures(ids: Iterable<string>): void {
    this.forcedFailures.clear();
    for (const id of ids) this.forcedFailures.add(id);
    this.cache.clear();
  }

  isForcedFail(nodeId: string): boolean {
    if (this.forcedFailures.has(nodeId)) return true;
    if (typeof window !== "undefined") {
      const globalList = (window as unknown as { __MS2_FORCE_FAIL_IDS__?: string[] }).__MS2_FORCE_FAIL_IDS__;
      if (Array.isArray(globalList) && globalList.includes(nodeId)) return true;
    }
    return false;
  }

  onUpdate(fn: () => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  private emit(): void {
    for (const fn of this.listeners) fn();
  }

  private assetUrlFor(spec: SpriteSpec): { key: string; url: string; focus?: readonly [number, number] } | null {
    if (this.isForcedFail(spec.id)) return null;
    if (spec.kind === "driver") {
      const a = driverPortraitAsset(spec.driverId);
      return a ? { key: `p:${a.ref}`, url: a.url, focus: a.focus } : null;
    }
    if (spec.kind === "constructor" || spec.kind === "ghost") {
      const a = constructorLogoAsset(spec.constructorId, spec.name);
      return a ? { key: `l:${a.ref}`, url: a.url } : null;
    }
    return null;
  }

  private ensureImage(key: string, url: string): ImageEntry {
    const existing = this.images.get(key);
    if (existing) return existing;

    const entry: ImageEntry = { status: "loading", bitmap: null, loadedAt: 0 };
    const promise = (async () => {
      try {
        if (typeof fetch !== "undefined" && typeof createImageBitmap !== "undefined" && !url.endsWith(".svg")) {
          const res = await fetch(url);
          if (!res.ok) throw new Error(`HTTP ${res.status}`);
          const blob = await res.blob();
          entry.bitmap = await createImageBitmap(blob);
          entry.status = "ready";
          entry.loadedAt = performance.now();
          this.emit();
          return;
        }
        // Fallback path (also handles SVG logos cleanly across all Chrome versions)
        if (typeof Image !== "undefined") {
          const img = await new Promise<HTMLImageElement>((resolve, reject) => {
            const el = new Image();
            el.decoding = "async";
            el.onload = () => resolve(el);
            el.onerror = () => reject(new Error(`Failed to load ${url}`));
            el.src = url;
          });
          entry.bitmap = img;
          entry.status = "ready";
          entry.loadedAt = performance.now();
          this.emit();
          return;
        }
        entry.status = "failed";
      } catch {
        entry.status = "failed";
        this.emit();
      }
    })();
    entry.promise = promise;
    this.images.set(key, entry);
    return entry;
  }

  /**
   * Kick off loading all images needed for the visible scene and wait up to maxWaitMs (400 ms)
   * before first paint reveal (Section 5.3).
   */
  async preloadScene(specs: readonly SpriteSpec[], maxWaitMs = FIRST_PAINT_WAIT_MS): Promise<void> {
    const pending: Promise<void>[] = [];
    for (const s of specs) {
      const info = this.assetUrlFor(s);
      if (!info) continue;
      const entry = this.ensureImage(info.key, info.url);
      if (entry.status === "loading" && entry.promise) {
        pending.push(entry.promise);
      }
    }
    if (pending.length === 0) return;
    await Promise.race([
      Promise.allSettled(pending),
      new Promise<void>((resolve) => setTimeout(resolve, maxWaitMs)),
    ]);
  }

  /**
   * Look up (or lazily bake into the 300-entry LRU cache) the sprite for a node at both 1x and current dpr.
   * Never runs clip() on the main canvas per frame; draws via drawImage().
   */
  getSprite(
    spec: SpriteSpec,
    diameterCss: number,
    dpr: number,
    nowMs: number,
    reducedMotion: boolean,
  ): SpriteLookupResult {
    const qDpr = dpr > 1.05 ? Math.min(2, Math.round(dpr * 2) / 2) : 1;
    const qSize = Math.max(16, Math.round(diameterCss));
    const asset = this.assetUrlFor(spec);

    if (spec.kind === "circuit") {
      const key = `cir:${spec.circuitId}:${qSize}:${qDpr}`;
      let hit = this.cache.get(key);
      if (!hit) {
        hit = buildCircuitSprite(spec, qSize, qDpr);
        this.cache.set(key, hit);
      }
      return {
        surface: hit.surface,
        fallbackSurface: null,
        padCss: hit.padCss,
        fadeAlpha: 1,
        animating: false,
        usedFallback: false,
      };
    }

    const fallbackKey =
      spec.kind === "driver"
        ? `df:${spec.driverId}:${spec.teamId}:${spec.changed ? 1 : 0}:${qSize}:${qDpr}`
        : `cf:${spec.kind}:${spec.constructorId}:${qSize}:${qDpr}`;

    let fallback = this.cache.get(fallbackKey);
    if (!fallback) {
      fallback =
        spec.kind === "driver"
          ? buildDriverSprite(spec, qSize, qDpr, null)
          : buildConstructorSprite(spec, qSize, qDpr, null);
      this.cache.set(fallbackKey, fallback);
    }

    if (!asset) {
      return {
        surface: fallback.surface,
        fallbackSurface: null,
        padCss: fallback.padCss,
        fadeAlpha: 1,
        animating: false,
        usedFallback: true,
      };
    }

    const entry = this.ensureImage(asset.key, asset.url);
    if (entry.status !== "ready" || !entry.bitmap) {
      return {
        surface: fallback.surface,
        fallbackSurface: null,
        padCss: fallback.padCss,
        fadeAlpha: 1,
        animating: false,
        usedFallback: true,
      };
    }

    const imgKey =
      spec.kind === "driver"
        ? `di:${spec.driverId}:${spec.teamId}:${spec.changed ? 1 : 0}:${qSize}:${qDpr}`
        : `ci:${spec.kind}:${spec.constructorId}:${qSize}:${qDpr}`;

    let imgSprite = this.cache.get(imgKey);
    if (!imgSprite) {
      imgSprite =
        spec.kind === "driver"
          ? buildDriverSprite(spec, qSize, qDpr, entry.bitmap, asset.focus)
          : buildConstructorSprite(spec, qSize, qDpr, entry.bitmap);
      this.cache.set(imgKey, imgSprite);
      // Warm 1x backing sprite alongside DPR sprite when DPR > 1 (Section 5.3)
      if (qDpr > 1) {
        const key1x = imgKey.replace(`:${qDpr}`, ":1");
        if (!this.cache.has(key1x)) {
          const s1x =
            spec.kind === "driver"
              ? buildDriverSprite(spec, qSize, 1, entry.bitmap, asset.focus)
              : buildConstructorSprite(spec, qSize, 1, entry.bitmap);
          this.cache.set(key1x, s1x);
        }
      }
    }

    const elapsed = Math.max(0, nowMs - entry.loadedAt);
    const fadeAlpha = reducedMotion || CROSSFADE_MS <= 0 ? 1 : Math.min(1, elapsed / CROSSFADE_MS);

    return {
      surface: imgSprite.surface,
      fallbackSurface: fadeAlpha < 1 ? fallback.surface : null,
      padCss: imgSprite.padCss,
      fadeAlpha,
      animating: fadeAlpha < 1,
      usedFallback: false,
    };
  }
}
