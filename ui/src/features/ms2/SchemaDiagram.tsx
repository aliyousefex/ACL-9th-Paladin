import { useState } from "react";
import {
  DIAGRAM,
  POSITIONS,
  edgeBetween,
  propertiesByType,
  type Milestone2File,
  type SchemaNode,
} from "../../lib/knowledgeGraph.ts";

export interface SchemaDiagramProps {
  ms2: Milestone2File;
}

const fmt = (n: number): string => n.toLocaleString("en-GB");

function notchedRectPoints(x: number, y: number, w: number, h: number, notch = 13): string {
  return [
    `${x},${y}`,
    `${x + w - notch},${y}`,
    `${x + w},${y + notch}`,
    `${x + w},${y + h}`,
    `${x},${y + h}`,
  ].join(" ");
}

export function SchemaDiagram({ ms2 }: SchemaDiagramProps) {
  const [selectedLabel, setSelectedLabel] = useState<string>("Result");
  const [hoveredLabel, setHoveredLabel] = useState<string | null>(null);

  const activeLabel = hoveredLabel ?? selectedLabel;
  const activeNode: SchemaNode = ms2.schema.find((s) => s.label === activeLabel) ?? ms2.schema[0];
  const edges = ms2.relationships.map((r) => edgeBetween(r));
  const incidentRels = ms2.relationships.filter((r) => r.from === activeNode.label || r.to === activeNode.label);
  const ex = ms2.workedExample;

  return (
    <section id="ms2-schema" className="ms2-section scroll-mt-24">
      <div className="max-w-[72ch]">
        <h2 className="ms2-h2">The idea in one picture: entities vs facts</h2>
        <p className="mt-2 text-[1rem] leading-relaxed text-steel">
          Six entity labels hold stable records (Driver, Constructor, Circuit, Season, Status, Race). Three fact labels hold per-race events (Result, Qualifying, PitStop) so every stint, grid slot, and pit stop stays attached to its own race without overwriting history.
        </p>
      </div>

      {/* Always-visible two-item shape and fill legend */}
      <div className="mt-5 flex flex-wrap items-center gap-6 text-[0.86rem] text-steel">
        <span className="inline-flex items-center gap-2">
          <svg width="24" height="16" viewBox="0 0 24 16" aria-hidden="true">
            <rect x="1" y="1" width="22" height="14" fill="var(--ms2-entity-fill)" stroke="var(--ms2-entity-stroke)" strokeWidth="1.5" />
          </svg>
          <span>
            <strong className="text-ink">Entity</strong> (solid filled rectangle, 6 labels)
          </span>
        </span>
        <span className="inline-flex items-center gap-2">
          <svg width="24" height="16" viewBox="0 0 24 16" aria-hidden="true">
            <polygon points="1,1 17,1 23,7 23,15 1,15" fill="var(--color-paper)" stroke="var(--ms2-constructor)" strokeWidth="1.8" />
          </svg>
          <span>
            <strong className="text-ink">Fact</strong> (outlined notched rectangle, 3 labels)
          </span>
        </span>
      </div>

      <div className="mt-4 grid grid-cols-[minmax(0,1fr)] items-start gap-8 lg:grid-cols-12">
        {/* Planar SVG diagram on md+, accessible button grid on narrow phones */}
        <div className="min-w-0 border-t border-b border-line py-4 lg:col-span-8">
          <div className="hidden md:block">
            <svg
              viewBox={`0 0 ${DIAGRAM.width} ${DIAGRAM.height}`}
              className="h-auto w-full select-none"
              role="group"
              aria-label="Milestone 2 Neo4j schema diagram: six entity labels and three fact labels linked by eleven relationships"
            >
              <defs>
                <marker id="ms2-sch-arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto">
                  <path d="M0,1 L9,5 L0,9 z" fill="var(--color-steel)" />
                </marker>
                <marker id="ms2-sch-arrow-hi" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto">
                  <path d="M0,1 L9,5 L0,9 z" fill="var(--color-signal)" />
                </marker>
              </defs>

              {edges.map((e) => {
                const incident = e.from === activeNode.label || e.to === activeNode.label;
                return (
                  <g key={`${e.from}-${e.type}-${e.to}`} opacity={incident ? 1 : 0.42}>
                    <line
                      x1={e.start.x}
                      y1={e.start.y}
                      x2={e.end.x}
                      y2={e.end.y}
                      stroke={incident ? "var(--color-signal)" : "var(--color-steel)"}
                      strokeWidth={incident ? 2.2 : 1.25}
                      markerEnd={incident ? "url(#ms2-sch-arrow-hi)" : "url(#ms2-sch-arrow)"}
                    />
                    {incident && (
                      <line
                        x1={e.start.x}
                        y1={e.start.y}
                        x2={e.end.x}
                        y2={e.end.y}
                        stroke="var(--color-ink)"
                        strokeWidth={2}
                        strokeDasharray="6 14"
                        className="ms2-schema-flow"
                        pointerEvents="none"
                      />
                    )}
                    <rect
                      x={e.middle.x - e.type.length * 3.8 - 6}
                      y={e.middle.y - 10}
                      width={e.type.length * 7.6 + 12}
                      height={20}
                      fill="var(--color-paper)"
                    />
                    <text
                      x={e.middle.x}
                      y={e.middle.y + 4}
                      textAnchor="middle"
                      fontSize={12}
                      className="ms2-mono"
                      fill={incident ? "var(--color-ink)" : "var(--color-steel)"}
                    >
                      {e.type}
                    </text>
                  </g>
                );
              })}

              {ms2.schema.map((node) => {
                const pos = POSITIONS[node.label];
                if (!pos) return null;
                const x = pos.x - DIAGRAM.nodeWidth / 2;
                const y = pos.y - DIAGRAM.nodeHeight / 2;
                const active = node.label === activeNode.label;
                const isFact = node.kind === "fact";

                return (
                  <g
                    key={node.label}
                    role="button"
                    tabIndex={0}
                    aria-label={`${node.label}, ${node.kind}, ${fmt(node.count)} nodes, unique key ${node.key}`}
                    onMouseEnter={() => setHoveredLabel(node.label)}
                    onMouseLeave={() => setHoveredLabel(null)}
                    onFocus={() => setHoveredLabel(node.label)}
                    onBlur={() => setHoveredLabel(null)}
                    onClick={() => setSelectedLabel(node.label)}
                    onKeyDown={(ev) => {
                      if (ev.key === "Enter" || ev.key === " ") {
                        ev.preventDefault();
                        setSelectedLabel(node.label);
                      }
                    }}
                    className="cursor-pointer outline-none"
                  >
                    {isFact ? (
                      <polygon
                        points={notchedRectPoints(x, y, DIAGRAM.nodeWidth, DIAGRAM.nodeHeight, 13)}
                        fill="var(--color-paper)"
                        stroke={active ? "var(--color-signal)" : "var(--ms2-constructor)"}
                        strokeWidth={active ? 2.6 : 1.9}
                      />
                    ) : (
                      <rect
                        x={x}
                        y={y}
                        width={DIAGRAM.nodeWidth}
                        height={DIAGRAM.nodeHeight}
                        fill={active ? "var(--ms2-entity-fill-active)" : "var(--ms2-entity-fill)"}
                        stroke={active ? "var(--color-signal)" : "var(--ms2-entity-stroke)"}
                        strokeWidth={active ? 2.6 : 1.4}
                      />
                    )}
                    <text
                      x={pos.x}
                      y={pos.y - 4}
                      textAnchor="middle"
                      fontSize={15}
                      fontWeight={700}
                      fill="var(--color-ink)"
                    >
                      {node.label}
                    </text>
                    <text
                      x={pos.x}
                      y={pos.y + 16}
                      textAnchor="middle"
                      fontSize={12}
                      fill={active ? "var(--color-ink)" : "var(--color-steel)"}
                    >
                      {fmt(node.count)} nodes
                    </text>
                  </g>
                );
              })}
            </svg>
          </div>

          {/* Mobile selector list */}
          <div className="grid grid-cols-2 gap-2 md:hidden" role="group" aria-label="Schema node labels">
            {ms2.schema.map((node) => {
              const active = node.label === activeNode.label;
              return (
                <button
                  key={node.label}
                  type="button"
                  aria-pressed={active}
                  onClick={() => setSelectedLabel(node.label)}
                  className={`flex min-h-11 flex-col items-start justify-center border px-3 py-2 text-left transition-colors ${
                    active
                      ? "border-signal bg-panel2 text-ink"
                      : node.kind === "fact"
                        ? "border-gold/70 bg-paper text-steel"
                        : "border-line2 bg-panel text-steel"
                  }`}
                >
                  <span className="font-semibold text-ink">:{node.label}</span>
                  <span className="figure text-[0.78rem] text-steel">
                    {fmt(node.count)} · {node.kind}
                  </span>
                </button>
              );
            })}
          </div>

          <p className="mt-3 text-[0.84rem] text-steel">
            Arrows run from the fact or race node to the entity it references.
          </p>
        </div>

        {/* Adjacent schema property inspector */}
        <aside aria-label="Selected schema label details" className="min-w-0 border-t border-b border-line py-4 lg:col-span-4">
          <div className="flex items-baseline justify-between gap-2 border-b border-line pb-3">
            <div>
              <h3 className="ms2-h3">:{activeNode.label}</h3>
              <p className="text-[0.86rem] text-steel">
                {activeNode.kind === "fact" ? "Fact node" : "Entity node"} · Unique key{" "}
                <code className="ms2-mono text-ink">{activeNode.key}</code>
              </p>
            </div>
            <span className="figure font-display text-[1.5rem] font-bold text-ink">{fmt(activeNode.count)}</span>
          </div>

          <div className="mt-4 space-y-3">
            {propertiesByType(activeNode).map((grp) => (
              <div key={grp.type}>
                <p className="text-[0.8rem] font-semibold text-mute">{grp.type}</p>
                <p className="ms2-mono mt-1 text-[0.84rem] leading-relaxed text-ink">
                  {grp.names.join(", ")}
                </p>
              </div>
            ))}
          </div>

          <div className="mt-5 border-t border-line pt-3">
            <p className="text-[0.84rem] font-semibold text-ink">Incident relationships ({incidentRels.length})</p>
            <ul className="mt-2 divide-y divide-line text-[0.84rem]">
              {incidentRels.map((r) => (
                <li key={`${r.from}-${r.type}-${r.to}`} className="flex items-baseline justify-between gap-2 py-1.5">
                  <span className="ms2-mono text-[0.8rem] text-steel">
                    :{r.from} -&gt; :{r.type} -&gt; :{r.to}
                  </span>
                  <span className="figure shrink-0 text-ink">{fmt(r.count)}</span>
                </li>
              ))}
            </ul>
          </div>
        </aside>
      </div>

      {/* Worked real-data example pulled directly from milestone2.json (Section 5.6) */}
      {ex && (
        <div className="mt-6 border-t border-b border-line py-4">
          <p className="text-[0.88rem] font-semibold text-ink">
            One real Result node and its four outgoing links (from milestone2.json)
          </p>
          <div className="mt-3 grid gap-4 md:grid-cols-5">
            <div className="border-l-2 border-gold pl-3">
              <p className="ms2-mono text-[0.78rem] text-mute">:Result (fact)</p>
              <p className="mt-0.5 font-semibold text-ink">resultId = {ex.result.resultId}</p>
              <p className="figure text-[0.84rem] text-steel">
                Grid {ex.result.grid}, finish P{ex.result.positionOrder}, {ex.result.points} pts
              </p>
            </div>
            <div className="border-l border-line2 pl-3">
              <p className="ms2-mono text-[0.78rem] text-mute">FOR_RACE -&gt; :Race</p>
              <p className="mt-0.5 font-semibold text-ink">
                {ex.race.year} {ex.race.name}
              </p>
              <p className="ms2-mono text-[0.78rem] text-steel">
                raceId = {ex.race.raceId}, {ex.race.date}
              </p>
            </div>
            <div className="border-l border-line2 pl-3">
              <p className="ms2-mono text-[0.78rem] text-mute">BY_DRIVER -&gt; :Driver</p>
              <p className="mt-0.5 font-semibold text-ink">{ex.driver.name}</p>
              <p className="ms2-mono text-[0.78rem] text-steel">driverId = {ex.driver.driverId}</p>
            </div>
            <div className="border-l border-line2 pl-3">
              <p className="ms2-mono text-[0.78rem] text-mute">FOR_CONSTRUCTOR -&gt; :Constructor</p>
              <p className="mt-0.5 font-semibold text-ink">{ex.constructor.name}</p>
              <p className="ms2-mono text-[0.78rem] text-steel">constructorId = {ex.constructor.constructorId}</p>
            </div>
            <div className="border-l border-line2 pl-3">
              <p className="ms2-mono text-[0.78rem] text-mute">HAS_STATUS -&gt; :Status</p>
              <p className="mt-0.5 font-semibold text-ink">{ex.status.status}</p>
              <p className="ms2-mono text-[0.78rem] text-steel">statusId = {ex.status.statusId}</p>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
