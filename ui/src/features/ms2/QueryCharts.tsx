import { useState } from "react";
import { share, type ChangedRow, type HeadToHeadRow, type MonacoRow, type QuestionBlock, type ReliabilityRow, type StandingRow } from "../../lib/knowledgeGraph.ts";
import { entityNodeId, findConstructorByName, findDriverByName, type Ms2Data } from "./data.ts";

export interface QueryChartsProps {
  data: Ms2Data;
  question: QuestionBlock;
  highlightedId: string | null;
  selectedId: string | null;
  onHoverId: (id: string | null) => void;
  onSelectId: (id: string | null) => void;
  showAllMonaco?: boolean;
  onToggleShowAllMonaco?: () => void;
}

const fmtPts = (v: number): string => (Number.isInteger(v) ? String(v) : v.toFixed(1));

export function QueryCharts({
  data,
  question,
  highlightedId,
  selectedId,
  onHoverId,
  onSelectId,
  showAllMonaco: controlledShowAll,
  onToggleShowAllMonaco,
}: QueryChartsProps) {
  const [localShowAll, setLocalShowAll] = useState(false);
  const showAllMonaco = controlledShowAll ?? localShowAll;
  const toggleShowAllMonaco = () => {
    if (onToggleShowAllMonaco) onToggleShowAllMonaco();
    else setLocalShowAll((v) => !v);
  };

  if (question.number === 1) {
    const rows = question.rows as unknown as StandingRow[];
    const maxPts = Math.max(1, ...rows.map((r) => r.Points));
    return (
      <div>
        <div className="mb-2 flex items-baseline justify-between gap-2 text-[0.82rem] text-steel">
          <span>All {rows.length} classified 2021 drivers, sorted by Grand Prix points</span>
          <span>Gold ticks = race wins</span>
        </div>
        <div
          role="table"
          aria-label="Query 1 result: 2021 standings with Driver, Points, and Wins"
          className="border-t border-line2"
        >
          <div
            role="row"
            className="grid grid-cols-[minmax(6.5rem,1.2fr)_minmax(3.5rem,1fr)_3.2rem_2.4rem] sm:grid-cols-[minmax(8.5rem,1.2fr)_minmax(7rem,1.5fr)_4.2rem_3.2rem] items-center gap-2 border-b border-line2 py-2 text-[0.8rem] font-semibold text-steel"
          >
            <span role="columnheader">Driver</span>
            <span role="columnheader">Points bar and win ticks (0 to {maxPts})</span>
            <span role="columnheader" className="text-right">Points</span>
            <span role="columnheader" className="text-right">Wins</span>
          </div>
          {rows.map((r, idx) => {
            const drv = findDriverByName(data, r.Driver);
            const nodeId = drv ? entityNodeId("Driver", drv.id) : null;
            const active = nodeId !== null && (nodeId === highlightedId || nodeId === selectedId);
            const barPct = (r.Points / maxPts) * 100;
            return (
              <div
                key={r.Driver}
                role="row"
                onMouseEnter={() => onHoverId(nodeId)}
                onMouseLeave={() => onHoverId(null)}
                onClick={() => nodeId && onSelectId(nodeId)}
                className={`grid min-h-10 cursor-pointer grid-cols-[minmax(6.5rem,1.2fr)_minmax(3.5rem,1fr)_3.2rem_2.4rem] sm:grid-cols-[minmax(8.5rem,1.2fr)_minmax(7rem,1.5fr)_4.2rem_3.2rem] items-center gap-2 border-b border-line py-1.5 text-[0.86rem] transition-colors ${
                  active ? "bg-panel2" : "hover:bg-panel/60"
                }`}
              >
                <span role="cell" className="flex min-w-0 items-baseline gap-2">
                  <span className="figure w-5 shrink-0 text-[0.78rem] text-mute">{idx + 1}</span>
                  <span className={`truncate font-semibold ${active ? "text-ink underline decoration-signal underline-offset-2" : "text-ink"}`}>
                    {r.Driver}
                  </span>
                </span>
                <span role="cell" className="block" aria-hidden="true">
                  <svg viewBox="0 0 200 18" className="h-[18px] w-full overflow-visible">
                    <line x1="0" y1="9" x2="200" y2="9" stroke="var(--color-line)" strokeWidth="1" />
                    <rect
                      x="0"
                      y="5"
                      width={Math.max(r.Points > 0 ? 2 : 0, (barPct / 100) * 196)}
                      height="8"
                      fill={idx === 0 || active ? "var(--color-signal)" : "var(--color-steel)"}
                    />
                    {r.Wins > 0 &&
                      Array.from({ length: r.Wins }, (_, wIdx) => (
                        <line
                          key={wIdx}
                          x1={Math.min(198, wIdx * 7 + 3)}
                          y1="2"
                          x2={Math.min(198, wIdx * 7 + 3)}
                          y2="16"
                          stroke="var(--ms2-constructor)"
                          strokeWidth="2"
                        />
                      ))}
                  </svg>
                </span>
                <span role="cell" className="figure text-right font-semibold text-ink">
                  {fmtPts(r.Points)}
                </span>
                <span role="cell" className="figure text-right text-steel">
                  {r.Wins}
                </span>
              </div>
            );
          })}
        </div>
      </div>
    );
  }

  if (question.number === 2) {
    const rows = question.rows as unknown as ReliabilityRow[];
    return (
      <div>
        <div className="mb-2 flex items-baseline justify-between gap-2 text-[0.82rem] text-steel">
          <span>All {rows.length} constructors with at least 100 entries (2014 to 2021)</span>
          <span>Axis: 0.00 to 1.00 reliability</span>
        </div>
        <div
          role="table"
          aria-label="Query 2 result: constructor classification reliability 2014 to 2021"
          className="border-t border-line2"
        >
          <div
            role="row"
            className="grid grid-cols-[minmax(5.2rem,1.1fr)_minmax(3rem,1.2fr)_3rem_3.5rem_3.2rem] sm:grid-cols-[minmax(7.5rem,1.1fr)_minmax(7rem,1.4fr)_4.2rem_4.8rem_4.8rem] items-center gap-2 border-b border-line2 py-2 text-[0.8rem] font-semibold text-steel"
          >
            <span role="columnheader">Constructor</span>
            <span role="columnheader">Reliability (0 to 1)</span>
            <span role="columnheader" className="text-right">Entries</span>
            <span role="columnheader" className="text-right">Classified</span>
            <span role="columnheader" className="text-right">Reliability</span>
          </div>
          {rows.map((r) => {
            const cons = findConstructorByName(data, r.Constructor);
            const nodeId = cons ? entityNodeId("Constructor", cons.id) : null;
            const active = nodeId !== null && (nodeId === highlightedId || nodeId === selectedId);
            const xPos = Math.max(2, Math.min(196, r.Reliability * 196));
            return (
              <div
                key={r.Constructor}
                role="row"
                onMouseEnter={() => onHoverId(nodeId)}
                onMouseLeave={() => onHoverId(null)}
                onClick={() => nodeId && onSelectId(nodeId)}
                className={`grid min-h-10 cursor-pointer grid-cols-[minmax(5.2rem,1.1fr)_minmax(3rem,1.2fr)_3rem_3.5rem_3.2rem] sm:grid-cols-[minmax(7.5rem,1.1fr)_minmax(7rem,1.4fr)_4.2rem_4.8rem_4.8rem] items-center gap-2 border-b border-line py-1.5 text-[0.86rem] transition-colors ${
                  active ? "bg-panel2" : "hover:bg-panel/60"
                }`}
              >
                <span role="cell" className={`truncate font-semibold ${active ? "text-ink underline decoration-signal underline-offset-2" : "text-ink"}`}>
                  {r.Constructor}
                </span>
                <span role="cell" className="block" aria-hidden="true">
                  <svg viewBox="0 0 200 18" className="h-[18px] w-full overflow-visible">
                    {[0, 0.25, 0.5, 0.75, 1].map((tick) => (
                      <line key={tick} x1={tick * 196} y1="2" x2={tick * 196} y2="16" stroke="var(--color-line)" strokeWidth="1" />
                    ))}
                    <line x1="0" y1="9" x2={xPos} y2="9" stroke={active ? "var(--color-signal)" : "var(--ms2-constructor)"} strokeWidth="3" />
                    <circle cx={xPos} cy="9" r="4.2" fill={active ? "var(--color-signal)" : "var(--ms2-constructor)"} />
                  </svg>
                </span>
                <span role="cell" className="figure text-right text-steel">{r.Entries}</span>
                <span role="cell" className="figure text-right text-steel">{r.Classified}</span>
                <span role="cell" className="figure text-right font-semibold text-ink">{share(r.Reliability)}</span>
              </div>
            );
          })}
        </div>
        <div className="mt-1.5 grid grid-cols-[minmax(5.2rem,1.1fr)_minmax(3rem,1.2fr)_3rem_3.5rem_3.2rem] sm:grid-cols-[minmax(7.5rem,1.1fr)_minmax(7rem,1.4fr)_4.2rem_4.8rem_4.8rem] gap-2 text-[0.75rem] text-mute" aria-hidden="true">
          <span />
          <span className="figure flex justify-between">
            <span>0.00</span>
            <span>0.50</span>
            <span>1.00</span>
          </span>
          <span />
          <span />
          <span />
        </div>
      </div>
    );
  }

  if (question.number === 3) {
    const rows = question.rows as unknown as HeadToHeadRow[];
    const row = rows[0];
    if (!row) return null;
    const hamPct = (row.Hamilton_Ahead / row.Shared_Races) * 100;
    const botPct = (row.Bottas_Ahead / row.Shared_Races) * 100;
    return (
      <div className="border-t border-b border-line py-4">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <button
            type="button"
            onMouseEnter={() => onHoverId("Constructor:131")}
            onMouseLeave={() => onHoverId(null)}
            onClick={() => onSelectId("Constructor:131")}
            className="min-h-10 font-display text-[1.35rem] font-bold text-ink underline-offset-2 hover:underline"
          >
            {row.Constructor}
          </button>
          <p className="figure text-[0.94rem] font-semibold text-steel">{row.Shared_Races} shared races</p>
        </div>

        {/* Driver names anchored cleanly at both ends of the split bar */}
        <div className="mt-3 flex items-baseline justify-between text-[0.88rem] font-semibold">
          <button
            type="button"
            onMouseEnter={() => onHoverId("Driver:1")}
            onMouseLeave={() => onHoverId(null)}
            onClick={() => onSelectId("Driver:1")}
            className="min-h-10 text-ink underline-offset-2 hover:underline"
          >
            Lewis Hamilton ({row.Hamilton_Ahead})
          </button>
          <button
            type="button"
            onMouseEnter={() => onHoverId("Driver:822")}
            onMouseLeave={() => onHoverId(null)}
            onClick={() => onSelectId("Driver:822")}
            className="min-h-10 text-steel underline-offset-2 hover:text-ink hover:underline"
          >
            Valtteri Bottas ({row.Bottas_Ahead})
          </button>
        </div>

        <svg
          viewBox="0 0 400 28"
          role="img"
          aria-label={`Mercedes head-to-head split bar: Lewis Hamilton ahead ${row.Hamilton_Ahead} times (${hamPct.toFixed(0)} percent), Valtteri Bottas ahead ${row.Bottas_Ahead} times (${botPct.toFixed(0)} percent) across ${row.Shared_Races} shared races.`}
          className="mt-1 h-7 w-full"
        >
          <rect x="0" y="2" width={(hamPct / 100) * 400} height="24" fill="var(--color-signal)" />
          <rect x={(hamPct / 100) * 400 + 2} y="2" width={Math.max(0, (botPct / 100) * 400 - 2)} height="24" fill="var(--color-steel)" fillOpacity="0.55" />
          <text x="10" y="18" fill="var(--color-ink)" fontSize="13" fontWeight="700">
            {hamPct.toFixed(0)}%
          </text>
          <text x="390" y="18" textAnchor="end" fill="var(--color-ink)" fontSize="13" fontWeight="700">
            {botPct.toFixed(0)}%
          </text>
        </svg>

        {/* Exact brief columns preserved */}
        <dl className="mt-4 grid grid-cols-2 gap-3 border-t border-line pt-3 text-[0.84rem] sm:grid-cols-4">
          <div>
            <dt className="ms2-mono text-[0.78rem] text-mute">Constructor</dt>
            <dd className="mt-0.5 font-semibold text-ink">{row.Constructor}</dd>
          </div>
          <div>
            <dt className="ms2-mono text-[0.78rem] text-mute">Shared_Races</dt>
            <dd className="figure mt-0.5 font-semibold text-ink">{row.Shared_Races}</dd>
          </div>
          <div>
            <dt className="ms2-mono text-[0.78rem] text-mute">Hamilton_Ahead</dt>
            <dd className="figure mt-0.5 font-semibold text-ink">{row.Hamilton_Ahead}</dd>
          </div>
          <div>
            <dt className="ms2-mono text-[0.78rem] text-mute">Bottas_Ahead</dt>
            <dd className="figure mt-0.5 font-semibold text-ink">{row.Bottas_Ahead}</dd>
          </div>
        </dl>
      </div>
    );
  }

  if (question.number === 4) {
    const rows = question.rows as unknown as MonacoRow[];
    const COLLAPSED_ROWS = 15;
    const visible = showAllMonaco ? rows : rows.slice(0, COLLAPSED_ROWS);
    const maxStarts = Math.max(1, ...rows.map((r) => r.Starts));
    const xOfAvg = (avg: number) => 6 + ((Math.max(1, Math.min(20, avg)) - 1) / 19) * 188;

    return (
      <div>
        <div className="mb-2 flex flex-wrap items-baseline justify-between gap-2 text-[0.82rem] text-steel">
          <span>
            Showing {visible.length} of {rows.length} drivers (5+ Monaco starts before 2020)
          </span>
          <span>Strip x-axis: Avg_Finish (P1 left to P20 right), dot size = Starts</span>
        </div>
        <div
          role="table"
          aria-label="Query 4 result: Circuit de Monaco pre-2020 average finish strip plot"
          className="border-t border-line2"
        >
          <div
            role="row"
            className="grid grid-cols-[minmax(6rem,1.2fr)_minmax(3.2rem,1.2fr)_2.8rem_3.6rem_2.4rem] sm:grid-cols-[minmax(8.5rem,1.2fr)_minmax(7rem,1.4fr)_3.6rem_4.8rem_3rem] items-center gap-2 border-b border-line2 py-2 text-[0.8rem] font-semibold text-steel"
          >
            <span role="columnheader">Driver</span>
            <span role="columnheader">Avg_Finish (P1 to P20)</span>
            <span role="columnheader" className="text-right">Starts</span>
            <span role="columnheader" className="text-right">Avg_Finish</span>
            <span role="columnheader" className="text-right">Wins</span>
          </div>
          {visible.map((r, idx) => {
            const drv = findDriverByName(data, r.Driver);
            const nodeId = drv ? entityNodeId("Driver", drv.id) : null;
            const active = nodeId !== null && (nodeId === highlightedId || nodeId === selectedId);
            const cx = xOfAvg(r.Avg_Finish);
            const radius = 3.2 + (r.Starts / maxStarts) * 4.5;
            return (
              <div
                key={r.Driver}
                role="row"
                onMouseEnter={() => onHoverId(nodeId)}
                onMouseLeave={() => onHoverId(null)}
                onClick={() => nodeId && onSelectId(nodeId)}
                className={`grid min-h-10 cursor-pointer grid-cols-[minmax(6rem,1.2fr)_minmax(3.2rem,1.2fr)_2.8rem_3.6rem_2.4rem] sm:grid-cols-[minmax(8.5rem,1.2fr)_minmax(7rem,1.4fr)_3.6rem_4.8rem_3rem] items-center gap-2 border-b border-line py-1.5 text-[0.86rem] transition-colors ${
                  active ? "bg-panel2" : "hover:bg-panel/60"
                }`}
              >
                <span role="cell" className="flex min-w-0 items-baseline gap-2">
                  <span className="figure w-6 shrink-0 text-[0.78rem] text-mute">{idx + 1}</span>
                  <span className={`truncate font-semibold ${active ? "text-ink underline decoration-signal underline-offset-2" : "text-ink"}`}>
                    {r.Driver}
                  </span>
                </span>
                <span role="cell" className="block" aria-hidden="true">
                  <svg viewBox="0 0 200 18" className="h-[18px] w-full overflow-visible">
                    {[1, 5, 10, 15, 20].map((pos) => (
                      <line key={pos} x1={xOfAvg(pos)} y1="3" x2={xOfAvg(pos)} y2="15" stroke="var(--color-line)" strokeWidth="1" />
                    ))}
                    <line x1="6" y1="9" x2="194" y2="9" stroke="var(--color-line)" strokeWidth="1" />
                    <circle
                      cx={cx}
                      cy="9"
                      r={radius}
                      fill={active ? "var(--color-signal)" : r.Wins > 0 ? "var(--ms2-circuit)" : "var(--color-steel)"}
                    />
                  </svg>
                </span>
                <span role="cell" className="figure text-right text-steel">{r.Starts}</span>
                <span role="cell" className="figure text-right font-semibold text-ink">{r.Avg_Finish.toFixed(2)}</span>
                <span role="cell" className="figure text-right text-steel">{r.Wins}</span>
              </div>
            );
          })}
        </div>

        <div className="mt-3 flex flex-wrap items-center justify-between gap-3">
          <button
            type="button"
            onClick={toggleShowAllMonaco}
            className="ms2-btn-control min-h-10 px-4 text-[0.86rem] font-semibold"
          >
            {showAllMonaco ? `Show top ${COLLAPSED_ROWS}` : `Show all ${rows.length} drivers`}
          </button>
          {question.sharedDrives && question.sharedDrives.length > 0 && (
            <p className="text-[0.82rem] text-steel">
              Shared-drive count check: {question.sharedDrives.length} cases (1955 to 1957) where one driver held two Result rows in one Monaco race.
            </p>
          )}
        </div>
      </div>
    );
  }

  // Query 5: 2020 to 2021 constructor changes slope diagram + brief Drivers column
  const summary = (question.rows as unknown as ChangedRow[])[0];
  const moves = question.moves ?? [];
  const leftTeams = [...new Set(moves.map((m) => m.from))];
  const rightTeams = [...new Set(moves.map((m) => m.to))];
  const rowHeight = 48;
  const svgH = Math.max(leftTeams.length, rightTeams.length) * rowHeight + 48;
  const yOf = (list: string[], team: string) => {
    const idx = list.indexOf(team);
    const step = (svgH - 64) / Math.max(1, list.length - 1);
    return list.length === 1 ? svgH / 2 : 42 + idx * step;
  };

  return (
    <div className="border-t border-line2 pt-4">
      <div className="flex flex-wrap items-baseline justify-between gap-2 pb-3">
        <p className="text-[0.9rem] text-steel">
          <span className="ms2-mono text-[0.82rem] text-mute">Drivers_Changed:</span>{" "}
          <strong className="figure font-display text-[1.5rem] text-ink">{summary?.Drivers_Changed ?? moves.length}</strong>
        </p>
        <span className="text-[0.82rem] text-steel">Left: 2020 primary constructor. Right: 2021 primary constructor.</span>
      </div>

      {/* Hand-built SVG slope diagram */}
      <svg
        viewBox={`0 0 560 ${svgH}`}
        role="img"
        aria-label={`Slope diagram of the ${moves.length} drivers who changed primary constructor between 2020 and 2021`}
        className="h-auto w-full border-t border-b border-line py-2"
      >
        <text x="12" y="18" fill="var(--color-mute)" fontSize="12" fontWeight="600">
          2020 constructor
        </text>
        <text x="548" y="18" textAnchor="end" fill="var(--color-mute)" fontSize="12" fontWeight="600">
          2021 constructor
        </text>

        {moves.map((m, idx) => {
          const drv = findDriverByName(data, m.driver);
          const nodeId = drv ? entityNodeId("Driver", drv.id) : null;
          const active = nodeId !== null && (nodeId === highlightedId || nodeId === selectedId);
          const y1 = yOf(leftTeams, m.from);
          const y2 = yOf(rightTeams, m.to);
          const labelT = 0.36 + (idx % 2) * 0.24;
          const lx = 152 + (408 - 152) * labelT;
          const ly = y1 + (y2 - y1) * labelT - 8;
          return (
            <g
              key={m.driver}
              onMouseEnter={() => onHoverId(nodeId)}
              onMouseLeave={() => onHoverId(null)}
              onClick={() => nodeId && onSelectId(nodeId)}
              className="cursor-pointer"
            >
              <line
                x1="152"
                y1={y1}
                x2="408"
                y2={y2}
                stroke={active ? "var(--color-signal)" : "var(--color-steel)"}
                strokeWidth={active ? 2.6 : 1.5}
                strokeOpacity={highlightedId && !active ? 0.28 : 0.92}
              />
              <circle cx="152" cy={y1} r="4" fill="var(--ms2-constructor)" />
              <circle cx="408" cy={y2} r="4" fill="var(--color-signal)" />
              <rect x={lx - m.driver.length * 3.4 - 4} y={ly - 9} width={m.driver.length * 6.8 + 8} height="16" fill="var(--color-paper)" fillOpacity="0.92" />
              <text
                x={lx}
                y={ly + 3}
                textAnchor="middle"
                fill={active ? "var(--color-ink)" : "var(--color-steel)"}
                fontSize="12"
                fontWeight={active ? "700" : "600"}
              >
                {m.driver}
              </text>
            </g>
          );
        })}

        {leftTeams.map((team) => (
          <text key={`l-${team}`} x="142" y={yOf(leftTeams, team) + 4} textAnchor="end" fill="var(--color-ink)" fontSize="13" fontWeight="600">
            {team}
          </text>
        ))}
        {rightTeams.map((team) => (
          <text key={`r-${team}`} x="418" y={yOf(rightTeams, team) + 4} textAnchor="start" fill="var(--color-ink)" fontSize="13" fontWeight="600">
            {team}
          </text>
        ))}
      </svg>

      {/* Brief's Drivers column preserved below */}
      <div className="mt-3">
        <p className="ms2-mono text-[0.8rem] text-mute">Drivers</p>
        <ul className="mt-1.5 divide-y divide-line border-t border-line">
          {moves.map((m) => {
            const drv = findDriverByName(data, m.driver);
            const nodeId = drv ? entityNodeId("Driver", drv.id) : null;
            const active = nodeId !== null && (nodeId === highlightedId || nodeId === selectedId);
            return (
              <li key={m.driver}>
                <button
                  type="button"
                  onMouseEnter={() => onHoverId(nodeId)}
                  onMouseLeave={() => onHoverId(null)}
                  onClick={() => nodeId && onSelectId(nodeId)}
                  className={`flex min-h-10 w-full items-baseline justify-between gap-3 py-1.5 text-left text-[0.88rem] transition-colors ${
                    active ? "bg-panel2 px-2 text-ink" : "hover:bg-panel/60"
                  }`}
                >
                  <span className="font-semibold text-ink">{m.driver}</span>
                  <span className="text-[0.84rem] text-steel">
                    {m.from} to <strong className="text-ink">{m.to}</strong>
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      </div>
    </div>
  );
}
