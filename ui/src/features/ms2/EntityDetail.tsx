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
import type { NodeSpec, Scene } from "./scenes.ts";

interface EntityDetailProps {
  scene: Scene;
  selectedNode: NodeSpec | null;
  onSelectId: (id: string | null) => void;
  onFocusNode: (node: NodeSpec) => void;
}

const fmtPts = (v: number): string => (Number.isInteger(v) ? String(v) : v.toFixed(1));

function isForcedFail(id: string): boolean {
  if (typeof window === "undefined") return false;
  const list = (window as unknown as { __MS2_FORCE_FAIL_IDS__?: string[] }).__MS2_FORCE_FAIL_IDS__;
  return Array.isArray(list) && list.includes(id);
}

/** 96 px flat portrait, team logo, or monogram/code fallback for the detail panel (Section 9.3). */
function DetailMedia({ node }: { node: NodeSpec }) {
  const fail = isForcedFail(node.id);
  const teamHex = constructorAccentColor(node.teamId ?? node.rawId, node.teamName ?? node.label, node.year);
  const { ringColor } = ringStyleForTeam(teamHex);

  if (node.nodeKind === "driver") {
    const asset = driverPortraitAsset(node.rawId);
    if (asset && !fail) {
      return (
        <div
          className="relative h-24 w-24 shrink-0 overflow-hidden rounded-full bg-paper"
          style={{ border: `2px solid ${ringColor}` }}
        >
          <img
            src={asset.url}
            alt={node.label}
            width={96}
            height={96}
            className="h-full w-full object-cover"
            style={{ objectPosition: `${Math.round(asset.focus[0] * 100)}% ${Math.round(asset.focus[1] * 100)}%` }}
          />
        </div>
      );
    }
    const initials = driverInitials(node.firstName ?? "", node.lastName ?? node.label);
    return (
      <div
        aria-hidden="true"
        className="flex h-24 w-24 shrink-0 items-center justify-center rounded-full font-display text-[2.2rem] font-bold text-ink"
        style={{ background: blendOverDark(teamHex, 0.25), border: `2px solid ${ringColor}` }}
      >
        {initials}
      </div>
    );
  }

  if (node.nodeKind === "constructor" || node.nodeKind === "ghost") {
    const asset = constructorLogoAsset(node.rawId, node.label);
    const borderStyle = node.isGhost ? "1px dashed var(--color-steel)" : "1px solid var(--color-control)";
    return (
      <div
        className="relative flex h-24 w-24 shrink-0 items-center justify-center p-3"
        style={{
          background: node.isGhost ? "transparent" : "var(--color-panel)",
          border: borderStyle,
          borderTop: node.isGhost ? borderStyle : `3px solid ${ringColor}`,
        }}
      >
        {asset && !fail ? (
          <img
            src={asset.url}
            alt={node.label}
            className="max-h-full max-w-full object-contain"
            style={{ filter: "brightness(0) invert(1)", opacity: node.isGhost ? 0.55 : 0.96 }}
          />
        ) : (
          <span
            className="font-display text-[1.9rem] font-bold text-ink"
            style={{ opacity: node.isGhost ? 0.6 : 1 }}
          >
            {constructorShortCode(node.rawId, node.label)}
          </span>
        )}
      </div>
    );
  }

  return (
    <div
      className="flex h-24 w-24 shrink-0 items-center justify-center border bg-panel font-display text-[1.9rem] font-bold text-ink"
      style={{ borderColor: "var(--ms2-circuit)" }}
    >
      {circuitCountryCode(node.country ?? node.nationality)}
    </div>
  );
}

/**
 * Attached entity detail panel (Section 9.3, fixes GR7).
 * Placed beside the canvas at >= 1100 px and directly under it below 1100 px.
 * Text wraps cleanly (never clipped) and stays clear of BackToTop.
 */
export function EntityDetail({ scene, selectedNode, onSelectId, onFocusNode }: EntityDetailProps) {
  if (!selectedNode) {
    const items = scene.spotlightItems ?? [];
    const heading = scene.spotlightTitle ?? "In this view";
    return (
      <aside
        aria-label="Selected entity"
        className="flex h-full flex-col border-t border-b border-line bg-paper p-4"
      >
        <h3 className="font-display text-[1.2rem] font-bold text-ink">Selected entity</h3>
        <p className="mt-1 text-[0.88rem] leading-snug text-steel">
          Select any portrait or team logo on the graph, or choose an entry below, to inspect its properties and connections.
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
                    className="flex min-h-10 w-full flex-col gap-0.5 py-2 text-left text-[0.86rem] transition-colors hover:text-ink"
                  >
                    <span className="font-semibold text-ink">{item.label}</span>
                    <span className="text-[0.8rem] leading-snug text-steel">{item.note}</span>
                  </button>
                </li>
              ))}
            </ul>
          </div>
        )}
      </aside>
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
    <aside
      aria-label="Selected entity"
      className="flex h-full flex-col border-t border-b border-line bg-paper p-4"
    >
      <div className="border-b border-line pb-3">
        <div className="flex items-start justify-between gap-2">
          <div className="flex min-w-0 items-center gap-3.5">
            <DetailMedia node={selectedNode} />
            <div className="min-w-0">
              <h3 className="font-display text-[1.35rem] font-bold leading-tight text-ink">
                {selectedNode.label}
              </h3>
              <p className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[0.84rem] text-steel">
                <span>{selectedNode.isGhost ? `Previous team (${selectedNode.year})` : selectedNode.kind}</span>
                <span className="ms2-mono text-[0.8rem] text-mute">
                  {neoKey}={selectedNode.rawId}
                </span>
              </p>
              <p className="mt-0.5 text-[0.82rem] text-steel">
                {[selectedNode.nationality, selectedNode.years].filter(Boolean).join(" · ")}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => onSelectId(null)}
            className="min-h-10 shrink-0 px-2 text-[0.82rem] font-semibold text-steel underline-offset-2 hover:text-ink hover:underline"
          >
            Clear
          </button>
        </div>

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
                  ? "Previous team"
                  : e.kind === "racedFor"
                    ? "Raced for"
                    : e.kind === "teammate"
                      ? "Teammate"
                      : e.kind === "podiumAt"
                        ? "Circuit podium"
                        : "Head to head";
              return (
                <li key={e.id} className="py-2">
                  <button
                    type="button"
                    onClick={() => onSelectId(other.id)}
                    className="min-h-10 w-full text-left transition-colors hover:text-ink"
                  >
                    <span className="flex flex-wrap items-baseline justify-between gap-x-2 gap-y-0.5">
                      <span className="font-semibold text-ink">{other.label}</span>
                      <span className="text-[0.78rem] font-semibold text-mute">{edgeLabel}</span>
                    </span>
                    <span className="mt-0.5 block text-[0.82rem] leading-snug text-steel">{e.detail}</span>
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </aside>
  );
}
