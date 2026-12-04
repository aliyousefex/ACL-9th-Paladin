/**
 * FIFA-style racing minimap / radar anchored in the bottom-left corner of the 3D stage.
 *
 * Pre-renders the full circuit outline, DRS zones, sector split ticks, pit-lane bypass,
 * and start/finish line ONCE onto a detached offscreen HiDPI canvas (converted once to
 * a cached bitmap image) so the track layer costs zero redraw time per frame and leaves
 * the Three.js WebGL canvas as the single <canvas> element inside the stage.
 *
 * Car markers and rotating radar transforms update imperatively via DOM refs at 10 Hz
 * with zero React re-renders.
 */
import { useEffect, useRef, useState } from "react";
import { circuit, type Track } from "./track.ts";
import {
  buildMinimapTrackGeometry,
  projectTrackPoint,
  trackPixelScale,
  type MinimapMode,
  type MinimapSize,
  type MinimapSnapshot,
} from "./minimapMath.ts";

export interface MinimapApi {
  draw(snap: MinimapSnapshot): void;
  setTrack(track: Track): void;
}

interface MinimapProps {
  api: React.MutableRefObject<MinimapApi | null>;
  mode: MinimapMode;
  size: MinimapSize;
  /** Lift above fullscreen corner HUD, replay bar, or mobile touch controls so nothing overlaps. */
  bottomClass: string;
}

const SIZE_PX: Record<MinimapSize, { w: number; h: number; cls: string }> = {
  compact: { w: 152, h: 118, cls: "h-[5.4rem] w-[7.0rem] sm:h-[7.2rem] sm:w-[9.3rem]" },
  large: { w: 204, h: 158, cls: "h-[7.1rem] w-[9.2rem] sm:h-[9.6rem] sm:w-[12.4rem]" },
};

const PAD = 14;
const MAX_MARKERS = 24;
const RADAR_ZOOM = 2.15;

/** Render the static circuit geometry ONCE onto a detached offscreen HiDPI canvas and return a cached image URL. */
function renderTrackImageUrl(track: Track, width: number, height: number, dpr: number): string {
  const geo = buildMinimapTrackGeometry(track);
  const off = document.createElement("canvas");
  off.width = Math.round(width * dpr);
  off.height = Math.round(height * dpr);
  const g = off.getContext("2d")!;
  g.scale(dpr, dpr);
  g.lineCap = "round";
  g.lineJoin = "round";

  const pt = (x: number, z: number) => projectTrackPoint(x, z, geo.bounds, width, height, PAD);

  // 1. Circuit outer dark casing + clean slate asphalt loop
  g.beginPath();
  geo.outline.forEach(([x, z], idx) => {
    const [px, py] = pt(x, z);
    if (idx === 0) g.moveTo(px, py);
    else g.lineTo(px, py);
  });
  g.closePath();
  g.strokeStyle = "rgba(8, 10, 14, 0.92)";
  g.lineWidth = 7.2;
  g.stroke();

  g.strokeStyle = "rgba(182, 190, 204, 0.78)";
  g.lineWidth = 3.4;
  g.stroke();

  // 2. DRS zone ribbons drawn cleanly on top of the track straights in broadcast green
  for (const seg of geo.drsSegments) {
    if (seg.length < 2) continue;
    g.beginPath();
    seg.forEach(([x, z], idx) => {
      const [px, py] = pt(x, z);
      if (idx === 0) g.moveTo(px, py);
      else g.lineTo(px, py);
    });
    g.strokeStyle = "#3ddc84";
    g.lineWidth = 3.6;
    g.stroke();
  }

  // 3. Pit lane bypass (dashed amber arc clearly offset beside the main straight)
  if (geo.pitLane.length > 1) {
    g.save();
    g.beginPath();
    geo.pitLane.forEach(([x, z], idx) => {
      const [px, py] = pt(x, z);
      if (idx === 0) g.moveTo(px, py);
      else g.lineTo(px, py);
    });
    g.strokeStyle = "#f0b323";
    g.lineWidth = 2.0;
    g.setLineDash([3.5, 2.5]);
    g.stroke();
    g.restore();
  }

  // 4. Sector 1 / 2 split ticks
  const sectorColours = ["#e10600", "#f0b323", "#4da3ff"];
  for (const sec of geo.sectors) {
    const [cx, cy] = pt(sec.x, sec.z);
    const len = Math.hypot(sec.rx, sec.rz) || 1;
    const tx = (sec.rx / len) * 5.2;
    const ty = (sec.rz / len) * 5.2;
    g.beginPath();
    g.moveTo(cx - tx, cy - ty);
    g.lineTo(cx + tx, cy + ty);
    g.strokeStyle = sectorColours[sec.index] ?? "#4da3ff";
    g.lineWidth = 2.0;
    g.stroke();
  }

  // 5. Start / Finish line bar
  {
    const sf = geo.startFinish;
    const [cx, cy] = pt(sf.x, sf.z);
    const len = Math.hypot(sf.rx, sf.rz) || 1;
    const tx = (sf.rx / len) * 6.5;
    const ty = (sf.rz / len) * 6.5;
    g.beginPath();
    g.moveTo(cx - tx, cy - ty);
    g.lineTo(cx + tx, cy + ty);
    g.strokeStyle = "#ffffff";
    g.lineWidth = 2.8;
    g.stroke();
  }

  return off.toDataURL("image/png");
}

const MARKER_SLOTS = Array.from({ length: MAX_MARKERS }, (_, i) => i);

export function Minimap({ api, mode, size, bottomClass }: MinimapProps) {
  const [trackUrl, setTrackUrl] = useState("");
  const [trackVersion, setTrackVersion] = useState(0);
  const trackRef = useRef<Track>(circuit());
  const imgRef = useRef<HTMLImageElement>(null);
  const worldLayerRef = useRef<SVGGElement>(null);
  const radarRingsRef = useRef<SVGGElement>(null);
  const playerFixedRef = useRef<SVGGElement>(null);
  const playerPitRingRef = useRef<SVGCircleElement>(null);
  const playerRadarRef = useRef<SVGGElement>(null);
  const playerRadarPitRef = useRef<SVGCircleElement>(null);
  const markerGroups = useRef<(SVGGElement | null)[]>([]);
  const markerDots = useRef<(SVGCircleElement | null)[]>([]);
  const markerRings = useRef<(SVGCircleElement | null)[]>([]);
  const markerLabels = useRef<(SVGTextElement | null)[]>([]);
  const lastSnap = useRef<MinimapSnapshot | null>(null);
  const modeRef = useRef<MinimapMode>(mode);
  const sizeRef = useRef<MinimapSize>(size);
  modeRef.current = mode;
  sizeRef.current = size;

  const paint = (snap: MinimapSnapshot) => {
    const spec = SIZE_PX[sizeRef.current];
    const w = spec.w;
    const h = spec.h;
    const geo = buildMinimapTrackGeometry(trackRef.current);
    const pt = (x: number, z: number) => projectTrackPoint(x, z, geo.bounds, w, h, PAD);
    const [ppx, ppy] = pt(snap.playerX, snap.playerZ);
    const isRadar = modeRef.current === "radar";

    // Transform the cached track image & opponent SVG group once for radar vs fixed mode
    if (isRadar) {
      const cx = w * 0.5;
      const cy = h * 0.56;
      const deg = ((-snap.playerHeading - Math.PI * 0.5) * 180) / Math.PI;
      if (imgRef.current) {
        imgRef.current.style.transformOrigin = "0 0";
        imgRef.current.style.transform = `translate(${cx.toFixed(1)}px, ${cy.toFixed(1)}px) rotate(${deg.toFixed(2)}deg) scale(${RADAR_ZOOM}) translate(${(-ppx).toFixed(1)}px, ${(-ppy).toFixed(1)}px)`;
      }
      if (worldLayerRef.current) {
        worldLayerRef.current.setAttribute(
          "transform",
          `translate(${cx.toFixed(1)} ${cy.toFixed(1)}) rotate(${deg.toFixed(2)}) scale(${RADAR_ZOOM}) translate(${(-ppx).toFixed(1)} ${(-ppy).toFixed(1)})`,
        );
      }
      if (radarRingsRef.current) {
        const pxPerM = trackPixelScale(geo.bounds, w, h, PAD) * RADAR_ZOOM;
        radarRingsRef.current.style.display = "";
        const c0 = radarRingsRef.current.children[0] as SVGCircleElement | undefined;
        const c1 = radarRingsRef.current.children[1] as SVGCircleElement | undefined;
        if (c0) {
          c0.setAttribute("cx", cx.toFixed(1));
          c0.setAttribute("cy", cy.toFixed(1));
          c0.setAttribute("r", Math.max(14, 55 * pxPerM).toFixed(1));
        }
        if (c1) {
          c1.setAttribute("cx", cx.toFixed(1));
          c1.setAttribute("cy", cy.toFixed(1));
          c1.setAttribute("r", Math.max(26, 120 * pxPerM).toFixed(1));
        }
      }
      if (playerFixedRef.current) playerFixedRef.current.style.display = "none";
      if (playerRadarRef.current) {
        playerRadarRef.current.style.display = "";
        playerRadarRef.current.setAttribute("transform", `translate(${cx.toFixed(1)} ${cy.toFixed(1)})`);
      }
      if (playerRadarPitRef.current) {
        playerRadarPitRef.current.style.display = snap.playerInPit ? "" : "none";
      }
    } else {
      if (imgRef.current) {
        imgRef.current.style.transformOrigin = "0 0";
        imgRef.current.style.transform = "none";
      }
      if (worldLayerRef.current) {
        worldLayerRef.current.removeAttribute("transform");
      }
      if (radarRingsRef.current) radarRingsRef.current.style.display = "none";
      if (playerRadarRef.current) playerRadarRef.current.style.display = "none";
      if (playerFixedRef.current) {
        const deg = ((snap.playerHeading + Math.PI * 0.5) * 180) / Math.PI;
        playerFixedRef.current.style.display = "";
        playerFixedRef.current.setAttribute("transform", `translate(${ppx.toFixed(1)} ${ppy.toFixed(1)}) rotate(${deg.toFixed(1)})`);
      }
      if (playerPitRingRef.current) {
        playerPitRingRef.current.style.display = snap.playerInPit ? "" : "none";
      }
    }

    // Update pre-allocated opponent markers in place (zero allocations, zero React state churn)
    let labeled = 0;
    const count = Math.min(MAX_MARKERS, snap.cars.length);
    for (let i = 0; i < MAX_MARKERS; i++) {
      const grp = markerGroups.current[i];
      if (!grp) continue;
      if (i >= count) {
        grp.style.display = "none";
        continue;
      }
      const c = snap.cars[i];
      const [ox, oy] = pt(c.x, c.z);
      grp.style.display = "";
      grp.setAttribute("transform", `translate(${ox.toFixed(1)} ${oy.toFixed(1)})`);

      const dot = markerDots.current[i];
      const ring = markerRings.current[i];
      const lbl = markerLabels.current[i];

      if (c.virtual) {
        if (dot) {
          dot.setAttribute("r", isRadar ? "1.4" : "2.1");
          dot.setAttribute("fill", "rgba(182, 190, 204, 0.42)");
          dot.setAttribute("stroke", "none");
        }
        if (ring) ring.style.display = "none";
        if (lbl) lbl.style.display = "none";
        continue;
      }

      if (dot) {
        dot.setAttribute("r", isRadar ? "2.1" : c.nearby ? "3.4" : "2.9");
        dot.setAttribute("fill", c.colour);
        dot.setAttribute("stroke", "#0b0d12");
        dot.setAttribute("stroke-width", isRadar ? "0.7" : "1.1");
      }

      if (ring) {
        if (c.inPit) {
          ring.style.display = "";
          ring.setAttribute("r", isRadar ? "3.3" : "5.1");
          ring.setAttribute("stroke", "#f0b323");
          ring.setAttribute("stroke-width", isRadar ? "0.9" : "1.3");
        } else if (c.lapping) {
          ring.style.display = "";
          ring.setAttribute("r", isRadar ? "3.5" : "5.3");
          ring.setAttribute("stroke", "#4da3ff");
          ring.setAttribute("stroke-width", isRadar ? "0.9" : "1.3");
        } else if (c.nearby) {
          ring.style.display = "";
          ring.setAttribute("r", isRadar ? "3.3" : "4.9");
          ring.setAttribute("stroke", "rgba(255, 255, 255, 0.55)");
          ring.setAttribute("stroke-width", isRadar ? "0.75" : "1.0");
        } else {
          ring.style.display = "none";
        }
      }

      if (lbl) {
        if (!isRadar && c.nearby && labeled < 2 && sizeRef.current === "large") {
          labeled++;
          lbl.style.display = "";
          lbl.textContent = `P${c.position}`;
        } else {
          lbl.style.display = "none";
        }
      }
    }
  };

  // Rebuild cached offscreen track bitmap only when size or active circuit changes
  useEffect(() => {
    const spec = SIZE_PX[size];
    const dpr = Math.min(typeof window === "undefined" ? 1 : window.devicePixelRatio || 1, 2);
    setTrackUrl(renderTrackImageUrl(trackRef.current, spec.w, spec.h, dpr));
  }, [size, trackVersion]);

  useEffect(() => {
    if (lastSnap.current) paint(lastSnap.current);
  }, [size, mode, trackUrl]);

  useEffect(() => {
    api.current = {
      draw(snap) {
        lastSnap.current = snap;
        paint(snap);
      },
      setTrack(next) {
        trackRef.current = next;
        setTrackVersion((v) => v + 1);
      },
    };
    return () => {
      api.current = null;
    };
  }, [api]);

  const spec = SIZE_PX[size];
  return (
    <div
      data-racing-minimap
      data-mode={mode}
      data-size={size}
      aria-hidden
      className={`pointer-events-none absolute left-2.5 z-10 border border-line2 bg-tower/85 p-1 sm:left-3 ${bottomClass}`}
    >
      <div className={`relative overflow-hidden ${spec.cls}`}>
        {trackUrl && (
          <img
            ref={imgRef}
            src={trackUrl}
            alt=""
            className="absolute inset-0 block h-full w-full will-change-transform"
          />
        )}
        <svg viewBox={`0 0 ${spec.w} ${spec.h}`} className="absolute inset-0 block h-full w-full">
          <g ref={radarRingsRef} style={{ display: "none" }}>
            <circle cx={spec.w * 0.5} cy={spec.h * 0.56} r={22} fill="none" stroke="rgba(182,190,204,0.16)" strokeWidth={1} />
            <circle cx={spec.w * 0.5} cy={spec.h * 0.56} r={44} fill="none" stroke="rgba(182,190,204,0.12)" strokeWidth={1} />
          </g>
          <g ref={worldLayerRef}>
            {MARKER_SLOTS.map((i) => (
              <g key={i} ref={(el) => { markerGroups.current[i] = el; }} style={{ display: "none" }}>
                <circle ref={(el) => { markerRings.current[i] = el; }} r={5} fill="none" style={{ display: "none" }} />
                <circle ref={(el) => { markerDots.current[i] = el; }} r={3} />
                <text
                  ref={(el) => { markerLabels.current[i] = el; }}
                  x={6}
                  y={4}
                  fill="#e8eaed"
                  fontSize={12}
                  fontWeight={700}
                  style={{ display: "none" }}
                />
              </g>
            ))}
          </g>
          <g ref={playerFixedRef} style={{ display: "none" }}>
            <circle ref={playerPitRingRef} r={7.2} fill="none" stroke="#f0b323" strokeWidth={1.4} style={{ display: "none" }} />
            <path d="M 0 -6.2 L 4.4 4.4 L 0 2.2 L -4.4 4.4 Z" fill="#e10600" stroke="#ffffff" strokeWidth={1.3} strokeLinejoin="round" />
          </g>
          <g ref={playerRadarRef} style={{ display: "none" }}>
            <circle ref={playerRadarPitRef} r={8.0} fill="none" stroke="#f0b323" strokeWidth={1.5} style={{ display: "none" }} />
            <path d="M 0 -6.5 L 4.6 4.8 L 0 2.4 L -4.6 4.8 Z" fill="#e10600" stroke="#ffffff" strokeWidth={1.4} strokeLinejoin="round" />
          </g>
        </svg>
      </div>
      <div className="flex items-center justify-between px-1 pt-0.5 text-[0.75rem] leading-none text-steel">
        <span>{mode === "radar" ? "Radar" : "Track"}</span>
        <span className="inline-flex items-center gap-1.5 text-mute">
          <span className="inline-block h-1.5 w-2.5 bg-[#3ddc84]" />
          <span>DRS</span>
        </span>
      </div>
    </div>
  );
}
