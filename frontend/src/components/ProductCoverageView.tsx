import React, { useState } from 'react';
import { AlertTriangle, CheckCircle2, Layers, XCircle } from 'lucide-react';
import { ALL_ENGINES, BrandProfile, ENGINE_LABELS, ScanRecord } from '../types';

interface ProductCoverageViewProps {
  brand: BrandProfile;
  scan: ScanRecord | null;
}

export const ProductCoverageView: React.FC<ProductCoverageViewProps> = ({ brand, scan }) => {
  const summaries = scan?.summary.product_summaries || [];
  const [selectedId, setSelectedId] = useState<string>(summaries[0]?.product_id || brand.products[0]?.id || '');

  const activeSummary =
    summaries.find((p) => p.product_id === selectedId) || summaries[0] || null;
  const activeProduct =
    brand.products.find((p) => p.id === (activeSummary?.product_id || selectedId)) ||
    brand.products[0] ||
    null;

  if (!brand.products.length) {
    return (
      <div className="rounded-xl border border-hairline bg-white p-10 text-center shadow-card">
        <Layers className="mx-auto h-7 w-7 text-subtle" />
        <h2 className="mt-3 text-base font-semibold text-ink">No products configured yet</h2>
        <p className="mt-1 text-sm text-muted">
          Add your products and their key features in Brand &amp; Products Setup to measure product-level
          AI ranking and feature recall.
        </p>
      </div>
    );
  }

  if (!scan || !activeSummary) {
    return (
      <div className="rounded-xl border border-hairline bg-white p-10 text-center shadow-card">
        <h2 className="text-base font-semibold text-ink">Run a scan to inspect product coverage</h2>
        <p className="mt-1 text-sm text-muted">
          Product-level visibility and feature recall appear here after your first scan completes.
        </p>
      </div>
    );
  }

  const featureRows = (activeProduct?.key_features || Object.keys(activeSummary.features_recognized)).map(
    (feat) => {
      const hits = activeSummary.features_recognized[feat] || 0;
      const misses = activeSummary.features_missed[feat] || 0;
      const total = hits + misses;
      const pct = total > 0 ? Math.round((hits / total) * 100) : 0;
      return { feat, hits, misses, total, pct };
    }
  );

  return (
    <div className="space-y-6">
      {/* Product Switcher */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-base font-semibold text-ink">Product &amp; Feature Intelligence</h2>
          <p className="text-xs text-subtle">
            Compare what AI agents actually know about each product against your ground-truth product specs.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          {summaries.map((ps) => {
            const active = ps.product_id === activeSummary.product_id;
            return (
              <button
                key={ps.product_id}
                type="button"
                onClick={() => setSelectedId(ps.product_id)}
                className={`rounded-lg border px-3.5 py-2 text-xs font-medium transition-colors ${
                  active
                    ? 'border-ink bg-ink text-white'
                    : 'border-hairline bg-white text-muted hover:text-ink hover:bg-slate-50'
                }`}
              >
                {ps.product_name}
                <span className={`ml-2 font-mono ${active ? 'text-slate-300' : 'text-subtle'}`}>
                  {ps.visibility_rate.toFixed(0)}%
                </span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Product Overview Card */}
      <div className="rounded-xl border border-hairline bg-white p-5 shadow-card">
        <div className="flex flex-col md:flex-row md:items-start md:justify-between gap-4 border-b border-hairline pb-4">
          <div className="max-w-2xl">
            <h3 className="text-base font-semibold text-ink">{activeSummary.product_name}</h3>
            {activeProduct?.summary && (
              <p className="mt-1 text-sm text-muted">{activeProduct.summary}</p>
            )}
            {activeProduct?.target_buyers?.length ? (
              <div className="mt-2.5 flex flex-wrap gap-1.5">
                {activeProduct.target_buyers.map((b) => (
                  <span
                    key={b}
                    className="rounded-md bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-muted"
                  >
                    Buyer: {b}
                  </span>
                ))}
                {activeProduct.pricing_model && (
                  <span className="rounded-md bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-muted">
                    Pricing: {activeProduct.pricing_model}
                  </span>
                )}
              </div>
            ) : null}
          </div>

          <div className="grid grid-cols-3 gap-3 shrink-0">
            <div className="rounded-lg border border-hairline bg-[#FAFBFD] px-3.5 py-2.5">
              <div className="text-[11px] text-subtle">Product Visibility</div>
              <div className="mt-1 font-mono text-lg font-semibold text-ink tabular-nums">
                {activeSummary.visibility_rate.toFixed(0)}%
              </div>
            </div>
            <div className="rounded-lg border border-hairline bg-[#FAFBFD] px-3.5 py-2.5">
              <div className="text-[11px] text-subtle">Avg Rank</div>
              <div className="mt-1 font-mono text-lg font-semibold text-ink tabular-nums">
                {activeSummary.avg_rank ? `#${activeSummary.avg_rank.toFixed(1)}` : '—'}
              </div>
            </div>
            <div className="rounded-lg border border-hairline bg-[#FAFBFD] px-3.5 py-2.5">
              <div className="text-[11px] text-subtle">Feature Recall</div>
              <div className="mt-1 font-mono text-lg font-semibold text-ink tabular-nums">
                {activeSummary.feature_coverage_rate.toFixed(0)}%
              </div>
            </div>
          </div>
        </div>

        {/* Per-Engine Visibility for This Product */}
        <div className="mt-4">
          <div className="text-xs font-semibold uppercase tracking-wider text-subtle">
            Product Visibility by AI Agent
          </div>
          <div className="mt-3 grid grid-cols-2 sm:grid-cols-5 gap-3">
            {ALL_ENGINES.map((eng) => {
              const pct = activeSummary.engine_visibility[eng];
              const hasVal = typeof pct === 'number';
              return (
                <div key={eng} className="rounded-lg border border-hairline bg-[#FAFBFD] p-3">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-medium text-ink">{ENGINE_LABELS[eng]}</span>
                    <span className="font-mono font-semibold text-ink tabular-nums">
                      {hasVal ? `${pct.toFixed(0)}%` : '—'}
                    </span>
                  </div>
                  <div className="mt-2 h-1.5 w-full rounded-full bg-slate-200 overflow-hidden">
                    <div
                      className="h-full rounded-full bg-sky-600"
                      style={{ width: `${hasVal ? Math.min(100, pct) : 0}%` }}
                    />
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </div>

      {/* Feature Recall + Inaccuracy Flags */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
        <div className="lg:col-span-2 rounded-xl border border-hairline bg-white p-5 shadow-card">
          <h3 className="text-sm font-semibold text-ink">Ground-Truth Feature Recognition</h3>
          <p className="text-xs text-subtle">
            How reliably AI agents associate your product with each capability you want to be known for
          </p>

          <div className="mt-4 space-y-3.5">
            {featureRows.map((row) => (
              <div key={row.feat} className="rounded-lg border border-hairline p-3.5">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    {row.pct >= 60 ? (
                      <CheckCircle2 className="h-4 w-4 text-emerald-600 shrink-0" />
                    ) : (
                      <XCircle className="h-4 w-4 text-amber-600 shrink-0" />
                    )}
                    <span className="text-sm font-medium text-ink">{row.feat}</span>
                  </div>
                  <span className="font-mono text-xs font-semibold text-ink tabular-nums">
                    {row.pct}% ({row.hits}/{row.total} answers)
                  </span>
                </div>
                <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-slate-100">
                  <div
                    className={`h-full rounded-full ${
                      row.pct >= 65
                        ? 'bg-emerald-600'
                        : row.pct >= 35
                        ? 'bg-amber-500'
                        : 'bg-rose-500'
                    }`}
                    style={{ width: `${row.pct}%` }}
                  />
                </div>
              </div>
            ))}
          </div>
        </div>

        <div className="rounded-xl border border-hairline bg-white p-5 shadow-card">
          <h3 className="flex items-center gap-1.5 text-sm font-semibold text-ink">
            <AlertTriangle className="h-4 w-4 text-amber-600" />
            Accuracy &amp; Framing Alerts
          </h3>
          <p className="mt-0.5 text-xs text-subtle">
            Outdated positioning, pricing mismatches, or missing context spotted across agents
          </p>

          {activeSummary.inaccuracy_flags.length === 0 ? (
            <div className="mt-5 rounded-lg border border-emerald-200 bg-emerald-50/70 p-4 text-xs text-emerald-900">
              No factual inaccuracies flagged for {activeSummary.product_name} in this scan.
            </div>
          ) : (
            <div className="mt-4 space-y-3">
              {activeSummary.inaccuracy_flags.map((flag, idx) => (
                <div
                  key={idx}
                  className="rounded-lg border border-rose-200 bg-rose-50/60 p-3.5 text-xs"
                >
                  <div className="font-semibold text-rose-900">{flag.engine}</div>
                  <p className="mt-1 text-rose-800 leading-relaxed">{flag.issue}</p>
                  <div className="mt-2 text-[11px] text-rose-700/80 truncate">
                    Prompt: {flag.prompt}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
