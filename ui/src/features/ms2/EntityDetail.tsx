import type { NodeSpec, Scene } from "./scenes.ts";

interface EntityDetailProps {
  scene: Scene;
  selectedNode: NodeSpec | null;
  onSelectId: (id: string | null) => void;
  onFocusNode: (node: NodeSpec) => void;
}

const fmtPts = (v: number): string => (Number.isInteger(v) ? String(v) : v.toFixed(1));

/**
 * Attached entity detail panel (fixes G8, G9, G10).
 * Always visible beside the graph on wide screens and directly below it on narrow screens.
 * When nothing is selected, displays a short, scene-relevant spotlight list rather than an arbitrary degree list.
 */
export function EntityDetail({ scene, selectedNode, onSelectId, onFocusNode }: EntityDetailProps) {
  if (!selectedNode) {
    const items = scene.spotlightItems ?? [];
    const heading = scene.spotlightTitle ?? "In this view";
    return (
      <div className="flex h-full flex-col border-t border-b border-line bg-paper p-4">
        <h3 className="font-display text-[1.2rem] font-bold text-ink">Selected entity</h3>
        <p className="mt-1 text-[0.88rem] leading-snug text-steel">
          Select a node on the graph, or pick an entry below, to inspect its properties and connections.
        </p>
        {items.length > 0 && (
          <div className="mt-4 border-t border-line pt-3">
            <p className="text-[0.84rem] font-semibold text-ink">{heading}</p>
            <ul className="mt-2 divide-y divide-line">
              {items.map((item) => (
                <li key={item.id}>
                  <button
                    type="button"
                    onClick={() => onSelectId(item.id)}
                    className="flex min-h-10 w-full items-baseline justify-between gap-2 py-2 text-left text-[0.86rem] transition-colors hover:text-ink"
                  >
                    <span className="truncate font-semibold text-ink">{item.label}</span>
                    <span className="figure shrink-0 text-[0.8rem] text-steel">{item.note}</span>
                  </button>
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>
    );
  }

  const byId = new Map(scene.nodes.map((n) => [n.id, n]));
  const incident = scene.edges
    .filter((e) => e.source === selectedNode.id || e.target === selectedNode.id)
    .sort((a, b) => {
      const rank = (k: string) => (k === "changedFrom" ? 3 : k === "racedFor" ? 2 : k === "path" ? 2 : 1);
      return rank(b.kind) - rank(a.kind) || b.weight - a.weight;
    });

  const neoKey =
    selectedNode.kind === "Driver"
      ? "driverId"
      : selectedNode.kind === "Constructor"
        ? "constructorId"
        : "circuitId";

  return (
    <div className="flex h-full flex-col border-t border-b border-line bg-paper p-4">
      <div className="border-b border-line pb-3">
        <div className="flex items-baseline justify-between gap-2">
          <h3 className="font-display text-[1.35rem] font-bold leading-tight text-ink">{selectedNode.label}</h3>
          <button
            type="button"
            onClick={() => onSelectId(null)}
            className="min-h-10 px-2 text-[0.82rem] font-semibold text-steel underline-offset-2 hover:text-ink hover:underline"
          >
            Clear
          </button>
        </div>
        <p className="mt-1 flex flex-wrap items-center gap-x-2 text-[0.86rem] text-steel">
          <span>{selectedNode.kind}</span>
          <span className="ms2-mono text-[0.8rem] text-mute">
            {neoKey}={selectedNode.rawId}
          </span>
          {selectedNode.nationality && <span>{selectedNode.nationality}</span>}
          {selectedNode.years && <span>{selectedNode.years}</span>}
        </p>

        {selectedNode.metrics.starts !== undefined && (
          <dl className="mt-3 grid grid-cols-4 border-t border-b border-line py-2 text-center">
            <div>
              <dt className="text-[0.75rem] text-mute">Starts</dt>
              <dd className="figure font-semibold text-ink">{selectedNode.metrics.starts}</dd>
            </div>
            <div>
              <dt className="text-[0.75rem] text-mute">Wins</dt>
              <dd className="figure font-semibold text-ink">{selectedNode.metrics.wins ?? 0}</dd>
            </div>
            <div>
              <dt className="text-[0.75rem] text-mute">Podiums</dt>
              <dd className="figure font-semibold text-ink">{selectedNode.metrics.podiums ?? 0}</dd>
            </div>
            <div>
              <dt className="text-[0.75rem] text-mute">Points</dt>
              <dd className="figure font-semibold text-ink">{fmtPts(selectedNode.metrics.points ?? 0)}</dd>
            </div>
          </dl>
        )}

        {selectedNode.metrics.entries !== undefined && (
          <dl className="mt-3 grid grid-cols-3 border-t border-b border-line py-2 text-center">
            <div>
              <dt className="text-[0.75rem] text-mute">Entries</dt>
              <dd className="figure font-semibold text-ink">{selectedNode.metrics.entries}</dd>
            </div>
            <div>
              <dt className="text-[0.75rem] text-mute">Classified</dt>
              <dd className="figure font-semibold text-ink">{selectedNode.metrics.classified ?? 0}</dd>
            </div>
            <div>
              <dt className="text-[0.75rem] text-mute">Reliability</dt>
              <dd className="figure font-semibold text-ink">{(selectedNode.metrics.reliability ?? 0).toFixed(3)}</dd>
            </div>
          </dl>
        )}

        <button
          type="button"
          onClick={() => onFocusNode(selectedNode)}
          className="ms2-btn-primary mt-3 min-h-10 w-full px-3 text-[0.86rem] font-semibold"
        >
          Focus 1-hop neighborhood
        </button>
      </div>

      <div className="mt-3 flex-1 overflow-y-auto">
        <p className="text-[0.84rem] font-semibold text-ink">Connections in view ({incident.length})</p>
        {incident.length === 0 ? (
          <p className="mt-2 text-[0.84rem] text-mute">No visible links under the active filters.</p>
        ) : (
          <ul className="mt-2 divide-y divide-line">
            {incident.map((e) => {
              const otherId = e.source === selectedNode.id ? e.target : e.source;
              const other = byId.get(otherId);
              if (!other) return null;
              const edgeLabel =
                e.kind === "changedFrom"
                  ? "PREVIOUS TEAM"
                  : e.kind === "racedFor"
                    ? "RACED FOR"
                    : e.kind === "teammate"
                      ? "TEAMMATE"
                      : e.kind === "podiumAt"
                        ? "PODIUM AT"
                        : "SHARED PATH";
              return (
                <li key={e.id} className="py-2">
                  <button
                    type="button"
                    onClick={() => onSelectId(other.id)}
                    className="min-h-10 w-full text-left transition-colors hover:text-ink"
                  >
                    <span className="flex items-baseline justify-between gap-2">
                      <span className="font-semibold text-ink">{other.label}</span>
                      <span className="ms2-mono shrink-0 text-[0.75rem] text-mute">{edgeLabel}</span>
                    </span>
                    <span className="mt-0.5 block text-[0.82rem] leading-snug text-steel">{e.detail}</span>
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </div>
  );
}
