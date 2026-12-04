import { useMemo, useState } from "react";
import type { QuestionBlock } from "../../lib/knowledgeGraph.ts";
import { Ms2GraphCanvas } from "./Ms2GraphCanvas.tsx";
import { QueryCharts } from "./QueryCharts.tsx";
import { tokenizeCypher } from "./cypher.ts";
import type { EntityKind, Ms2Data } from "./data.ts";
import { buildQueryScene } from "./scenes.ts";

export interface QuerySectionProps {
  data: Ms2Data;
  onFocusEntity: (kind: EntityKind, rawId: number, label: string) => void;
}

const TAB_LABELS: Record<number, string> = {
  1: "Q1: 2021 standings",
  2: "Q2: Reliability",
  3: "Q3: Hamilton vs Bottas",
  4: "Q4: Monaco pre-2020",
  5: "Q5: Team changes",
};

export function QuerySection({ data, onFocusEntity }: QuerySectionProps) {
  const [activeNum, setActiveNum] = useState<1 | 2 | 3 | 4 | 5>(1);
  const [copiedNum, setCopiedNum] = useState<number | null>(null);
  const [hoverEntityId, setHoverEntityId] = useState<string | null>(null);
  const [selectedEntityId, setSelectedEntityId] = useState<string | null>(null);
  const [showAllQ4, setShowAllQ4] = useState(false);

  const questions = data.ms2.questions;
  const activeQuestion: QuestionBlock = questions.find((q) => q.number === activeNum) ?? questions[0];

  const queryScene = useMemo(
    () => buildQueryScene(data, activeNum, { showAllQ4 }),
    [data, activeNum, showAllQ4],
  );
  const tokens = useMemo(() => tokenizeCypher(activeQuestion.cypher), [activeQuestion.cypher]);

  const copyQuery = async () => {
    try {
      await navigator.clipboard.writeText(activeQuestion.cypher);
      setCopiedNum(activeQuestion.number);
      window.setTimeout(() => setCopiedNum((prev) => (prev === activeQuestion.number ? null : prev)), 2000);
    } catch {
      setCopiedNum(null);
    }
  };

  const selectTab = (num: 1 | 2 | 3 | 4 | 5) => {
    setActiveNum(num);
    setHoverEntityId(null);
    setSelectedEntityId(null);
  };

  const onTabKeyDown = (ev: React.KeyboardEvent, idx: number) => {
    if (ev.key === "ArrowRight") {
      ev.preventDefault();
      const next = ((idx + 1) % 5) + 1;
      selectTab(next as 1 | 2 | 3 | 4 | 5);
    } else if (ev.key === "ArrowLeft") {
      ev.preventDefault();
      const prev = ((idx + 4) % 5) + 1;
      selectTab(prev as 1 | 2 | 3 | 4 | 5);
    }
  };

  return (
    <section id="ms2-queries" className="ms2-section scroll-mt-24">
      <div className="max-w-[72ch]">
        <h2 className="ms2-h2">Five questions, answered by the graph</h2>
        <p className="mt-2 text-[1rem] leading-relaxed text-steel">
          Each tab runs against the exact Cypher submitted in the brief and pairs the returned columns with the matching graph slice on the right. Hover any row or bar to light up its node, or click a node to mark its row.
        </p>
      </div>

      {/* Text tabs with underline indicator (no pills, no outlined boxes) */}
      <div
        role="tablist"
        aria-label="Milestone 2 Cypher queries"
        className="mt-6 flex flex-wrap gap-x-6 gap-y-1 border-b border-line"
      >
        {questions.map((q, idx) => {
          const active = q.number === activeNum;
          return (
            <button
              key={q.number}
              id={`ms2-qtab-${q.number}`}
              type="button"
              role="tab"
              aria-selected={active}
              aria-controls={`ms2-qpanel-${q.number}`}
              onKeyDown={(ev) => onTabKeyDown(ev, idx)}
              onClick={() => selectTab(q.number as 1 | 2 | 3 | 4 | 5)}
              className={`min-h-11 border-b-2 px-1 py-2 text-left text-[0.94rem] font-semibold transition-colors ${
                active
                  ? "border-signal text-ink"
                  : "border-transparent text-steel hover:border-line2 hover:text-ink"
              }`}
            >
              {TAB_LABELS[q.number] ?? `Query ${q.number}`}
            </button>
          );
        })}
      </div>

      {/* Responsive two-column layout: on narrow screens (<800px / md) graph sits inline above results; on lg+ sticky right */}
      <div
        id={`ms2-qpanel-${activeQuestion.number}`}
        role="tabpanel"
        aria-labelledby={`ms2-qtab-${activeQuestion.number}`}
        className="mt-6 grid grid-cols-[minmax(0,1fr)] items-start gap-8 lg:grid-cols-12"
      >
        {/* Sticky graph column: first in DOM on mobile (<md) via order so it sits above results below 800px, right column on lg+ */}
        <div className="order-1 min-w-0 lg:sticky lg:top-24 lg:order-2 lg:col-span-6">
          <Ms2GraphCanvas
            scene={queryScene}
            selectedId={selectedEntityId}
            externalHighlightId={hoverEntityId}
            onSelect={(node) => setSelectedEntityId(node?.id ?? null)}
            onHoverNode={(id) => setHoverEntityId(id)}
            onFocusNode={(node) => onFocusEntity(node.kind, node.rawId, node.label)}
            minHeight={560}
          />
        </div>

        {/* Left column: query heading, Cypher, and result visualization */}
        <div className="order-2 min-w-0 space-y-6 lg:order-1 lg:col-span-6">
          <div>
            <h3 className="ms2-h3">{activeQuestion.title}</h3>
            <p className="mt-1.5 max-w-[68ch] text-[0.98rem] leading-relaxed text-steel">{activeQuestion.question}</p>
            {activeQuestion.note && (
              <p className="mt-2 max-w-[68ch] border-l-2 border-line2 pl-3 text-[0.88rem] leading-relaxed text-mute">
                {activeQuestion.note}
              </p>
            )}
          </div>

          {/* Monospace tokenized Cypher block */}
          <div className="border-t border-b border-line py-3">
            <div className="mb-2 flex items-center justify-between gap-3">
              <span className="ms2-mono text-[0.8rem] text-mute">Cypher (Query {activeQuestion.number})</span>
              <button
                type="button"
                onClick={copyQuery}
                className="ms2-btn-control min-h-10 px-3 text-[0.82rem] font-semibold"
              >
                {copiedNum === activeQuestion.number ? "Copied" : "Copy Cypher"}
              </button>
            </div>
            <pre
              tabIndex={0}
              aria-label={`Query ${activeQuestion.number} Cypher source`}
              className="ms2-code-block overflow-x-auto py-2"
            >
              <code>
                {tokens.map((tok, i) => (
                  <span key={i} className={`ms2-tok-${tok.kind}`}>
                    {tok.text}
                  </span>
                ))}
              </code>
            </pre>
          </div>

          {/* Custom hand-built result visualization linked two-way to the sticky graph */}
          <QueryCharts
            data={data}
            question={activeQuestion}
            highlightedId={hoverEntityId}
            selectedId={selectedEntityId}
            onHoverId={setHoverEntityId}
            onSelectId={setSelectedEntityId}
            showAllMonaco={showAllQ4}
            onToggleShowAllMonaco={() => setShowAllQ4((v) => !v)}
          />
        </div>
      </div>
    </section>
  );
}
