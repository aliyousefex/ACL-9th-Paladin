import { useEffect, useState } from "react";

export interface SeasonScrubberProps {
  seasons: number[];
  year: number;
  changeCount: number;
  onChangeYear: (year: number) => void;
}

const FOCUS_START = 2014;
const FOCUS_END = 2021;
const STEP_MS = 1200;

/**
 * Horizontal season timeline scrubber (Section 5.4).
 * Defaults to 2014 to 2021 (aligned with Q2 and Q5), with one control to expand
 * to the full 1950 to 2024 export range. Supports drag, click, Left/Right, Home/End,
 * and Play/Pause at 1.2 s per season.
 */
export function SeasonScrubber({ seasons, year, changeCount, onChangeYear }: SeasonScrubberProps) {
  const [fullRange, setFullRange] = useState(false);
  const [playing, setPlaying] = useState(false);

  const visibleSeasons = fullRange
    ? seasons
    : seasons.filter((y) => y >= FOCUS_START && y <= FOCUS_END);

  const minYear = visibleSeasons[0] ?? FOCUS_START;
  const maxYear = visibleSeasons[visibleSeasons.length - 1] ?? FOCUS_END;
  const currentIdx = Math.max(0, visibleSeasons.indexOf(year));

  useEffect(() => {
    if (!playing) return;
    if (currentIdx >= visibleSeasons.length - 1) {
      setPlaying(false);
      return;
    }
    const id = window.setTimeout(() => {
      const next = visibleSeasons[currentIdx + 1];
      if (next !== undefined) onChangeYear(next);
      else setPlaying(false);
    }, STEP_MS);
    return () => window.clearTimeout(id);
  }, [playing, currentIdx, visibleSeasons, onChangeYear]);

  const toggleRange = () => {
    setPlaying(false);
    const nextFull = !fullRange;
    setFullRange(nextFull);
    if (!nextFull && (year < FOCUS_START || year > FOCUS_END)) {
      onChangeYear(FOCUS_END);
    }
  };

  const togglePlay = () => {
    if (playing) {
      setPlaying(false);
      return;
    }
    if (currentIdx >= visibleSeasons.length - 1) {
      onChangeYear(visibleSeasons[0]);
    }
    setPlaying(true);
  };

  const onRangeKeyDown = (ev: React.KeyboardEvent<HTMLInputElement>) => {
    if (ev.key === "Home") {
      ev.preventDefault();
      setPlaying(false);
      onChangeYear(minYear);
    } else if (ev.key === "End") {
      ev.preventDefault();
      setPlaying(false);
      onChangeYear(maxYear);
    }
  };

  const prevYear = year > seasons[0] ? year - 1 : null;
  const changeWord = changeCount === 1 ? "driver changed" : "drivers changed";

  return (
    <div className="border-b border-line py-3" role="region" aria-label="Season transition timeline">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-3">
          <button
            type="button"
            onClick={togglePlay}
            aria-pressed={playing}
            className="ms2-btn-control min-h-10 min-w-24 px-3.5 text-[0.84rem] font-semibold"
          >
            {playing ? "Pause" : "Play"}
          </button>
          <div>
            <p className="font-display text-[1.15rem] font-bold leading-tight text-ink">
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

      {/* Range slider for smooth dragging and Left/Right/Home/End keyboard scrubbing */}
      <div className="mt-3">
        <label htmlFor="ms2-season-range" className="sr-only">
          Select Formula 1 season ({minYear} to {maxYear})
        </label>
        <input
          id="ms2-season-range"
          type="range"
          min={0}
          max={Math.max(0, visibleSeasons.length - 1)}
          step={1}
          value={currentIdx}
          onKeyDown={onRangeKeyDown}
          onChange={(e) => {
            setPlaying(false);
            const next = visibleSeasons[Number(e.target.value)];
            if (next !== undefined) onChangeYear(next);
          }}
          aria-valuetext={prevYear ? `${prevYear} to ${year}, ${changeCount} ${changeWord} primary constructor` : String(year)}
          className="ms2-scrubber-range w-full cursor-pointer"
        />
      </div>

      {/* Explicit tick buttons in focus mode (8 years), or decade markers in full archive mode */}
      {!fullRange ? (
        <div className="mt-1 grid grid-cols-4 gap-1 sm:grid-cols-8" role="group" aria-label="Season ticks">
          {visibleSeasons.map((y) => {
            const active = y === year;
            return (
              <button
                key={y}
                type="button"
                aria-pressed={active}
                onClick={() => {
                  setPlaying(false);
                  onChangeYear(y);
                }}
                className={`figure flex min-h-10 flex-col items-center justify-center border-t-2 px-1 text-[0.84rem] transition-colors ${
                  active
                    ? "border-signal font-bold text-ink"
                    : "border-line text-steel hover:border-steel hover:text-ink"
                }`}
              >
                <span>{y}</span>
                {active && <span className="sr-only"> (selected)</span>}
              </button>
            );
          })}
        </div>
      ) : (
        <div className="mt-1 flex flex-wrap items-center justify-between gap-2 text-[0.8rem] text-steel">
          {[1950, 1960, 1970, 1980, 1990, 2000, 2010, 2021, 2024].map((dec) => (
            <button
              key={dec}
              type="button"
              onClick={() => {
                setPlaying(false);
                onChangeYear(dec);
              }}
              className={`figure min-h-10 px-2 transition-colors ${
                dec === year ? "font-bold text-ink underline decoration-signal decoration-2 underline-offset-4" : "text-steel hover:text-ink"
              }`}
            >
              {dec}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
