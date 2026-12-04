import { useEffect, useRef, useState } from "react";

export interface SeasonScrubberProps {
  seasons: number[];
  year: number;
  changeCount: number;
  onChangeYear: (year: number) => void;
}

const FOCUS_START = 2014;
const FOCUS_END = 2021;
const STEP_MS = 1400;

/**
 * Stop-aligned season timeline scrubber (Section 9.2, fixes GR8).
 * Thin 2 px track with neutral light fill, thumb geometrically centered over each year tick
 * (within 1 px across all 8 stops in 2014 to 2021), Left/Right/Home/End keys, pointer drag,
 * and Play/Pause at 1.4 s per season (disabled when prefers-reduced-motion is active).
 */
export function SeasonScrubber({ seasons, year, changeCount, onChangeYear }: SeasonScrubberProps) {
  const [fullRange, setFullRange] = useState(false);
  const [playing, setPlaying] = useState(false);
  const [reducedMotion, setReducedMotion] = useState(false);
  const railRef = useRef<HTMLDivElement>(null);
  const draggingRef = useRef(false);

  useEffect(() => {
    if (typeof window === "undefined" || !window.matchMedia) return;
    const mq = window.matchMedia("(prefers-reduced-motion: reduce)");
    const sync = () => {
      setReducedMotion(mq.matches);
      if (mq.matches) setPlaying(false);
    };
    sync();
    mq.addEventListener?.("change", sync);
    return () => mq.removeEventListener?.("change", sync);
  }, []);

  const visibleSeasons = fullRange
    ? seasons
    : seasons.filter((y) => y >= FOCUS_START && y <= FOCUS_END);

  const count = visibleSeasons.length;
  const minYear = visibleSeasons[0] ?? FOCUS_START;
  const maxYear = visibleSeasons[count - 1] ?? FOCUS_END;
  const currentIdx = Math.max(0, visibleSeasons.indexOf(year));
  const maxIdx = Math.max(1, count - 1);
  const ratio = count > 1 ? currentIdx / maxIdx : 0;

  useEffect(() => {
    if (!playing || reducedMotion) return;
    if (currentIdx >= count - 1) {
      setPlaying(false);
      return;
    }
    const id = window.setTimeout(() => {
      const next = visibleSeasons[currentIdx + 1];
      if (next !== undefined) onChangeYear(next);
      else setPlaying(false);
    }, STEP_MS);
    return () => window.clearTimeout(id);
  }, [playing, reducedMotion, currentIdx, count, visibleSeasons, onChangeYear]);

  const toggleRange = () => {
    setPlaying(false);
    const nextFull = !fullRange;
    setFullRange(nextFull);
    if (!nextFull && (year < FOCUS_START || year > FOCUS_END)) {
      onChangeYear(FOCUS_END);
    }
  };

  const togglePlay = () => {
    if (reducedMotion) return;
    if (playing) {
      setPlaying(false);
      return;
    }
    if (currentIdx >= count - 1) {
      onChangeYear(visibleSeasons[0]!);
    }
    setPlaying(true);
  };

  const selectIndex = (idx: number) => {
    const clamped = Math.max(0, Math.min(count - 1, idx));
    const next = visibleSeasons[clamped];
    if (next !== undefined && next !== year) {
      setPlaying(false);
      onChangeYear(next);
    }
  };

  const indexFromClientX = (clientX: number): number => {
    const rail = railRef.current;
    if (!rail || count <= 1) return 0;
    const rect = rail.getBoundingClientRect();
    const t = Math.max(0, Math.min(1, (clientX - rect.left) / Math.max(1, rect.width)));
    return Math.round(t * maxIdx);
  };

  const onRailPointerDown = (ev: React.PointerEvent<HTMLDivElement>) => {
    ev.currentTarget.setPointerCapture(ev.pointerId);
    draggingRef.current = true;
    selectIndex(indexFromClientX(ev.clientX));
  };

  const onRailPointerMove = (ev: React.PointerEvent<HTMLDivElement>) => {
    if (!draggingRef.current) return;
    selectIndex(indexFromClientX(ev.clientX));
  };

  const onRailPointerUp = (ev: React.PointerEvent<HTMLDivElement>) => {
    draggingRef.current = false;
    if (ev.currentTarget.hasPointerCapture(ev.pointerId)) {
      ev.currentTarget.releasePointerCapture(ev.pointerId);
    }
  };

  const onSliderKeyDown = (ev: React.KeyboardEvent<HTMLDivElement>) => {
    if (ev.key === "ArrowRight" || ev.key === "ArrowUp") {
      ev.preventDefault();
      selectIndex(currentIdx + 1);
    } else if (ev.key === "ArrowLeft" || ev.key === "ArrowDown") {
      ev.preventDefault();
      selectIndex(currentIdx - 1);
    } else if (ev.key === "Home") {
      ev.preventDefault();
      selectIndex(0);
    } else if (ev.key === "End") {
      ev.preventDefault();
      selectIndex(count - 1);
    }
  };

  const prevYear = year > (seasons[0] ?? 1950) ? year - 1 : null;
  const changeWord = changeCount === 1 ? "driver changed" : "drivers changed";
  // In focus mode (8 stops in an 8-col grid), inset the track by half a column (6.25%) so
  // stop i sits at exact center (i + 0.5) / 8 of tick column i!
  const insetPct = !fullRange && count > 0 ? 50 / count : 0;

  return (
    <div className="border-b border-line py-3" role="region" aria-label="Season transition timeline">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-3">
          <button
            type="button"
            onClick={togglePlay}
            disabled={reducedMotion}
            aria-pressed={playing}
            title={reducedMotion ? "Playback is paused when reduced motion is active" : undefined}
            className="ms2-btn-control min-h-10 min-w-24 px-3.5 text-[0.84rem] font-semibold disabled:cursor-not-allowed disabled:opacity-45"
          >
            {playing ? "Pause" : "Play"}
          </button>
          <div>
            <p className="font-display text-[1.12rem] font-bold leading-tight text-ink">
              {prevYear ? `${prevYear} to ${year}` : `${year}`}
            </p>
            <p className="text-[0.82rem] text-steel">
              {prevYear ? `${changeCount} ${changeWord} primary constructor` : "Opening championship season"}
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={toggleRange}
          aria-pressed={fullRange}
          className="ms2-btn-control min-h-10 px-3 text-[0.82rem] font-semibold"
        >
          {fullRange ? "Focus 2014 to 2021" : `All seasons (${seasons[0]} to ${seasons[seasons.length - 1]})`}
        </button>
      </div>

      {/* Custom stop-aligned 2 px neutral track with centered thumb (fixes GR8) */}
      <div className="relative mt-3 h-10 select-none">
        <div
          ref={railRef}
          role="slider"
          tabIndex={0}
          aria-label={`Select Formula 1 season (${minYear} to ${maxYear})`}
          aria-valuemin={minYear}
          aria-valuemax={maxYear}
          aria-valuenow={year}
          aria-valuetext={
            prevYear ? `${prevYear} to ${year}, ${changeCount} ${changeWord} primary constructor` : String(year)
          }
          onKeyDown={onSliderKeyDown}
          onPointerDown={onRailPointerDown}
          onPointerMove={onRailPointerMove}
          onPointerUp={onRailPointerUp}
          className="relative flex h-10 cursor-pointer items-center touch-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink"
          style={
            !fullRange
              ? { marginLeft: `${insetPct}%`, marginRight: `${insetPct}%` }
              : { marginLeft: "10px", marginRight: "10px" }
          }
        >
          {/* Base 2 px rail */}
          <span className="block h-[2px] w-full bg-line2" aria-hidden="true" />
          {/* Neutral light filled progress segment (never heavy red) */}
          <span
            className="pointer-events-none absolute top-1/2 left-0 h-[2px] -translate-y-1/2 bg-ink"
            style={{ width: `${ratio * 100}%` }}
            aria-hidden="true"
          />
          {/* Equally spaced stop dots in focus mode */}
          {!fullRange &&
            visibleSeasons.map((y, idx) => {
              const leftPct = count > 1 ? (idx / maxIdx) * 100 : 0;
              const isPastOrCurrent = idx <= currentIdx;
              return (
                <span
                  key={y}
                  aria-hidden="true"
                  className={`pointer-events-none absolute top-1/2 h-2 w-2 -translate-x-1/2 -translate-y-1/2 rounded-full ${
                    isPastOrCurrent ? "bg-ink" : "bg-control"
                  }`}
                  style={{ left: `${leftPct}%` }}
                />
              );
            })}
          {/* Filled circular thumb centered cleanly on the active stop */}
          <span
            data-scrubber-thumb="true"
            aria-hidden="true"
            className="pointer-events-none absolute top-1/2 h-4 w-4 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-paper bg-ink"
            style={{ left: `${ratio * 100}%` }}
          />
        </div>
      </div>

      {/* Aligned year stop labels (always 8 columns in 2014 to 2021 so thumb centers match tick centers within 1 px) */}
      {!fullRange ? (
        <div className="grid grid-cols-8" role="group" aria-label="Season ticks">
          {visibleSeasons.map((y) => {
            const active = y === year;
            return (
              <button
                key={y}
                type="button"
                data-scrubber-tick={String(y)}
                aria-pressed={active}
                onClick={() => {
                  setPlaying(false);
                  onChangeYear(y);
                }}
                className={`figure flex min-h-10 items-center justify-center text-[0.82rem] transition-colors ${
                  active ? "font-bold text-ink" : "font-normal text-steel hover:text-ink"
                }`}
              >
                <span>{y}</span>
                {active && <span className="sr-only"> (selected)</span>}
              </button>
            );
          })}
        </div>
      ) : (
        <div className="mt-1 flex flex-wrap items-center justify-between gap-1 text-[0.8rem] text-steel">
          {[1950, 1960, 1970, 1980, 1990, 2000, 2010, 2020, 2024]
            .filter((y) => seasons.includes(y))
            .map((y) => (
              <button
                key={y}
                type="button"
                onClick={() => {
                  setPlaying(false);
                  onChangeYear(y);
                }}
                className={`figure min-h-10 min-w-10 px-1.5 transition-colors hover:text-ink ${
                  year === y ? "font-bold text-ink underline decoration-ink underline-offset-4" : "text-steel"
                }`}
              >
                {y}
              </button>
            ))}
        </div>
      )}
    </div>
  );
}
