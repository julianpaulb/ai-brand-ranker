import React, { useMemo, useState } from 'react';
import { Download, Filter, Search } from 'lucide-react';
import {
  ALL_ENGINES,
  BUCKET_LABELS,
  BrandProfile,
  CellResult,
  ENGINE_LABELS,
  EngineId,
  PromptBucket,
  ScanRecord,
} from '../types';
import { api } from '../api';
import { ReviewReputationPanel } from './ReviewReputationPanel';

interface VisibilityMapViewProps {
  brand: BrandProfile;
  scan: ScanRecord | null;
  onSelectCell: (cell: CellResult) => void;
  onRunScan: () => void;
  scanning: boolean;
  syncingReviews: boolean;
  onSyncReviews: () => void;
  onEditReviews: () => void;
}

function getCellStyle(cell?: CellResult): { label: string; sub?: string; cls: string } {
  if (!cell) {
    return { label: '—', cls: 'bg-slate-50 text-slate-400 border-slate-200/70' };
  }
  if (cell.status === 'skipped') {
    return { label: 'No Key', cls: 'bg-slate-50 text-slate-400 border-dashed border-slate-300' };
  }
  if (cell.status === 'error') {
    return { label: 'Error', cls: 'bg-rose-50 text-rose-700 border-rose-200' };
  }
  if (!cell.brand_mentioned) {
    return { label: 'Miss', cls: 'bg-slate-100/90 text-slate-500 border-slate-200/80' };
  }
  if (cell.recommendation_tier === 'caveat') {
    return {
      label: cell.rank_position ? `#${cell.rank_position}` : 'Hit',
      sub: 'Caveat',
      cls: 'bg-rose-50 text-rose-800 border-rose-200',
    };
  }
  if (cell.rank_position === 1) {
    return {
      label: '#1',
      sub: cell.owned_domain_cited ? 'Cited' : 'Pick',
      cls: 'bg-emerald-100 text-emerald-900 border-emerald-300 font-semibold',
    };
  }
  if (cell.rank_position && cell.rank_position <= 3) {
    return {
      label: `#${cell.rank_position}`,
      sub: cell.owned_domain_cited ? 'Cited' : 'Top 3',
      cls: 'bg-sky-100 text-sky-900 border-sky-200 font-semibold',
    };
  }
  return {
    label: cell.rank_position ? `#${cell.rank_position}` : 'Hit',
    sub: 'Listed',
    cls: 'bg-amber-100 text-amber-900 border-amber-200 font-medium',
  };
}

export const VisibilityMapView: React.FC<VisibilityMapViewProps> = ({
  brand,
  scan,
  onSelectCell,
  onRunScan,
  scanning,
  syncingReviews,
  onSyncReviews,
  onEditReviews,
}) => {
  const [bucketFilter, setBucketFilter] = useState<string>('all');
  const [productFilter, setProductFilter] = useState<string>('all');
  const [searchQuery, setSearchQuery] = useState<string>('');

  const engines: EngineId[] = scan?.engines?.length ? scan.engines : ALL_ENGINES;

  // Group cells by prompt_id for matrix rows
  const matrixRows = useMemo(() => {
    if (!scan) return [];
    const byPrompt = new Map<
      string,
      {
        prompt_id: string;
        prompt_text: string;
        bucket: PromptBucket;
        product_id?: string | null;
        product_name?: string | null;
        cells: Partial<Record<EngineId, CellResult>>;
      }
    >();

    for (const cell of scan.results) {
      let row = byPrompt.get(cell.prompt_id);
      if (!row) {
        row = {
          prompt_id: cell.prompt_id,
          prompt_text: cell.prompt_text,
          bucket: cell.bucket,
          product_id: cell.product_id,
          product_name: cell.product_name,
          cells: {},
        };
        byPrompt.set(cell.prompt_id, row);
      }
      row.cells[cell.engine] = cell;
    }

    return Array.from(byPrompt.values()).filter((row) => {
      if (bucketFilter !== 'all' && row.bucket !== bucketFilter) return false;
      if (productFilter !== 'all' && (row.product_id || '__brand__') !== productFilter) return false;
      if (
        searchQuery.trim() &&
        !row.prompt_text.toLowerCase().includes(searchQuery.trim().toLowerCase()) &&
        !(row.product_name || '').toLowerCase().includes(searchQuery.trim().toLowerCase())
      ) {
        return false;
      }
      return true;
    });
  }, [scan, bucketFilter, productFilter, searchQuery]);

  if (!scan) {
    return (
      <div className="rounded-2xl border border-hairline bg-white p-12 text-center shadow-card">
        <h2 className="text-lg font-semibold text-ink">No visibility scan yet for {brand.name}</h2>
        <p className="mx-auto mt-2 max-w-md text-sm text-muted">
          Run your first 5-agent scan across OpenAI, Perplexity, Gemini, Claude, and Grok to map how
          your brand and products rank.
        </p>
        <button
          id="empty-run-scan-btn"
          type="button"
          onClick={onRunScan}
          disabled={scanning}
          className="mt-6 inline-flex items-center gap-2 rounded-lg bg-ink px-4 py-2.5 text-sm font-medium text-white hover:bg-slate-800 disabled:opacity-50"
        >
          {scanning ? 'Running Scan...' : 'Run First Visibility Scan'}
        </button>
      </div>
    );
  }

  const s = scan.summary;

  return (
    <div className="space-y-6">
      {/* Top KPI Strip */}
      <section aria-label="Headline AI Visibility Metrics" className="grid grid-cols-2 lg:grid-cols-5 gap-3.5">
        <div className="rounded-xl border border-hairline bg-white p-4 shadow-card">
          <div className="text-xs font-medium text-subtle">AI Visibility Score</div>
          <div className="mt-2 flex items-baseline gap-1.5">
            <span className="font-mono text-2xl font-semibold text-ink tabular-nums">
              {s.overall_score.toFixed(1)}
            </span>
            <span className="text-xs text-subtle">/ 100</span>
          </div>
          <div className="mt-1.5 text-[11px] text-subtle">Composite rank, SoV &amp; recall</div>
        </div>

        <div className="rounded-xl border border-hairline bg-white p-4 shadow-card">
          <div className="text-xs font-medium text-subtle">Mention Rate</div>
          <div className="mt-2 flex items-baseline gap-1.5">
            <span className="font-mono text-2xl font-semibold text-ink tabular-nums">
              {s.visibility_rate.toFixed(1)}%
            </span>
          </div>
          <div className="mt-1.5 text-[11px] text-subtle">
            Top-3 rate: <span className="font-mono font-medium text-ink">{s.top3_rate.toFixed(0)}%</span>
          </div>
        </div>

        <div className="rounded-xl border border-hairline bg-white p-4 shadow-card">
          <div className="text-xs font-medium text-subtle">AI Share of Voice</div>
          <div className="mt-2 flex items-baseline gap-1.5">
            <span className="font-mono text-2xl font-semibold text-ink tabular-nums">
              {s.share_of_voice.toFixed(1)}%
            </span>
          </div>
          <div className="mt-1.5 text-[11px] text-subtle">
            vs. {brand.competitors.length} tracked competitors
          </div>
        </div>

        <div className="rounded-xl border border-hairline bg-white p-4 shadow-card">
          <div className="text-xs font-medium text-subtle">Average Rank</div>
          <div className="mt-2 flex items-baseline gap-1.5">
            <span className="font-mono text-2xl font-semibold text-ink tabular-nums">
              {s.avg_rank ? `#${s.avg_rank.toFixed(1)}` : '—'}
            </span>
          </div>
          <div className="mt-1.5 text-[11px] text-subtle">
            Sentiment:{' '}
            <span className="font-mono font-medium text-ink">
              {s.avg_sentiment >= 0 ? `+${s.avg_sentiment.toFixed(2)}` : s.avg_sentiment.toFixed(2)}
            </span>
          </div>
        </div>

        <div className="rounded-xl border border-hairline bg-white p-4 shadow-card col-span-2 lg:col-span-1">
          <div className="text-xs font-medium text-subtle">Owned Citation Rate</div>
          <div className="mt-2 flex items-baseline gap-1.5">
            <span className="font-mono text-2xl font-semibold text-ink tabular-nums">
              {s.owned_citation_rate.toFixed(1)}%
            </span>
          </div>
          <div className="mt-1.5 text-[11px] text-subtle">
            Feature recall:{' '}
            <span className="font-mono font-medium text-ink">{s.feature_coverage_rate.toFixed(0)}%</span>
          </div>
        </div>
      </section>

      {/* 5-Engine Scoreboard */}
      <section aria-label="Per-Agent Breakdown" className="rounded-xl border border-hairline bg-white p-5 shadow-card">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-sm font-semibold text-ink">Performance by AI Agent</h2>
            <p className="text-xs text-subtle">
              Side-by-side brand visibility, average position, and owned domain citations
            </p>
          </div>
          <div className="flex items-center gap-2 text-xs text-subtle">
            <span className="rounded-md bg-slate-100 px-2 py-1 font-mono">
              {scan.mode === 'demo' ? 'Demo Simulation' : 'Live API Scan'}
            </span>
            <button
              type="button"
              onClick={() => api.downloadExport(scan.id, 'csv')}
              className="inline-flex items-center gap-1 rounded-md border border-hairline px-2.5 py-1 font-medium text-muted hover:bg-slate-50 hover:text-ink"
            >
              <Download className="h-3.5 w-3.5" />
              CSV
            </button>
          </div>
        </div>

        <div className="mt-4 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
          {s.engine_summaries.map((es) => (
            <div
              key={es.engine}
              className="rounded-lg border border-hairline bg-[#FAFBFD] p-3.5 flex flex-col justify-between"
            >
              <div className="flex items-center justify-between">
                <span className="text-sm font-semibold text-ink">{es.label}</span>
                <span className="font-mono text-xs font-semibold text-ink tabular-nums">
                  {es.avg_rank ? `#${es.avg_rank.toFixed(1)}` : '—'}
                </span>
              </div>
              <div className="mt-3">
                <div className="flex justify-between text-xs">
                  <span className="text-subtle">Visibility</span>
                  <span className="font-mono font-medium text-ink tabular-nums">
                    {es.visibility_rate.toFixed(0)}%
                  </span>
                </div>
                <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-slate-200">
                  <div
                    className="h-full rounded-full bg-emerald-600 transition-all"
                    style={{ width: `${Math.min(100, es.visibility_rate)}%` }}
                  />
                </div>
              </div>
              <div className="mt-3 flex items-center justify-between text-[11px] text-subtle">
                <span>SoV {es.share_of_voice.toFixed(0)}%</span>
                <span>Cited {es.owned_citation_rate.toFixed(0)}%</span>
              </div>
            </div>
          ))}
        </div>
      </section>

      {/* Main Visibility Map Heatmap */}
      <section aria-label="Prompt x Agent Visibility Map" className="rounded-xl border border-hairline bg-white shadow-card overflow-hidden">
        <div className="border-b border-hairline px-5 py-4 flex flex-col md:flex-row md:items-center md:justify-between gap-3">
          <div>
            <h2 className="text-sm font-semibold text-ink">Visibility Map — Prompts × AI Agents</h2>
            <p className="text-xs text-subtle">
              Click any cell to read the full AI answer, extracted feature coverage, and cited URLs.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="relative">
              <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-subtle" />
              <input
                id="map-search-input"
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Filter prompts..."
                className="w-44 rounded-lg border border-hairline bg-white pl-8 pr-3 py-1.5 text-xs text-ink placeholder:text-subtle focus:border-slate-400 focus:outline-none"
              />
            </div>

            <div className="inline-flex items-center gap-1.5 rounded-lg border border-hairline bg-white px-2.5 py-1.5 text-xs">
              <Filter className="h-3.5 w-3.5 text-subtle" />
              <select
                id="bucket-filter-select"
                value={bucketFilter}
                onChange={(e) => setBucketFilter(e.target.value)}
                className="bg-transparent text-xs text-ink focus:outline-none"
                aria-label="Filter by prompt intent"
              >
                <option value="all">All Intents</option>
                <option value="category_discovery">Category Discovery</option>
                <option value="product_feature">Product &amp; Feature</option>
                <option value="comparison">Head-to-Head</option>
                <option value="brand_audit">Direct Audit</option>
              </select>
            </div>

            <select
              id="product-filter-select"
              value={productFilter}
              onChange={(e) => setProductFilter(e.target.value)}
              className="rounded-lg border border-hairline bg-white px-2.5 py-1.5 text-xs text-ink focus:outline-none"
              aria-label="Filter by product"
            >
              <option value="all">All Products &amp; Brand</option>
              <option value="__brand__">Overall Brand Only</option>
              {brand.products.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          </div>
        </div>

        {/* Legend */}
        <div className="border-b border-hairline bg-[#FAFBFD] px-5 py-2 flex flex-wrap items-center gap-4 text-[11px] text-subtle">
          <span className="font-medium text-muted">Rank Legend:</span>
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-sm bg-emerald-200 border border-emerald-400" />
            #1 Pick
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-sm bg-sky-100 border border-sky-300" />
            Top 3
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-sm bg-amber-100 border border-amber-300" />
            Mentioned (#4+)
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-sm bg-rose-100 border border-rose-300" />
            Caveat / Flag
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-sm bg-slate-100 border border-slate-300" />
            Not Mentioned
          </span>
        </div>

        {/* Matrix Table */}
        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-left">
            <thead>
              <tr className="border-b border-hairline bg-white text-[11px] font-semibold uppercase tracking-wider text-subtle">
                <th className="py-3 pl-5 pr-4 min-w-[300px]">Buyer Prompt / Query</th>
                <th className="py-3 px-3 whitespace-nowrap">Scope</th>
                {engines.map((eng) => (
                  <th key={eng} className="py-3 px-2.5 text-center w-24">
                    {ENGINE_LABELS[eng]}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-hairline text-sm">
              {matrixRows.length === 0 ? (
                <tr>
                  <td colSpan={2 + engines.length} className="py-10 text-center text-sm text-subtle">
                    No prompts match the current filters.
                  </td>
                </tr>
              ) : (
                matrixRows.map((row) => (
                  <tr key={row.prompt_id} className="hover:bg-[#FAFBFD] transition-colors">
                    <td className="py-3 pl-5 pr-4">
                      <div className="font-medium text-ink leading-snug">{row.prompt_text}</div>
                      <div className="mt-1 text-[11px] text-subtle">
                        {BUCKET_LABELS[row.bucket]}
                      </div>
                    </td>
                    <td className="py-3 px-3 whitespace-nowrap">
                      <span className="inline-flex rounded-md border border-hairline bg-slate-50 px-2 py-0.5 text-[11px] font-medium text-muted">
                        {row.product_name || 'Overall Brand'}
                      </span>
                    </td>
                    {engines.map((eng) => {
                      const cell = row.cells[eng];
                      const style = getCellStyle(cell);
                      return (
                        <td key={eng} className="py-2.5 px-2 text-center">
                          <button
                            type="button"
                            onClick={() => cell && onSelectCell(cell)}
                            disabled={!cell}
                            className={`w-full rounded-lg border px-2 py-1.5 text-center transition-transform hover:scale-[1.03] active:scale-[0.99] disabled:cursor-default ${style.cls}`}
                          >
                            <div className="font-mono text-xs leading-none tabular-nums">
                              {style.label}
                            </div>
                            {style.sub && (
                              <div className="mt-0.5 text-[10px] opacity-80 leading-none">
                                {style.sub}
                              </div>
                            )}
                          </button>
                        </td>
                      );
                    })}
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>

      {/* Review Reputation Overview (G2, Capterra, Trustpilot) */}
      <ReviewReputationPanel
        brand={brand}
        reviews={brand.reviews}
        syncing={syncingReviews}
        onSyncReviews={onSyncReviews}
        onEditReviews={onEditReviews}
      />

      {/* Bottom Split: Competitor Share of Voice + Top Cited Domains */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        <section className="rounded-xl border border-hairline bg-white p-5 shadow-card">
          <h2 className="text-sm font-semibold text-ink">Competitor Share of Voice</h2>
          <p className="text-xs text-subtle">
            Share of total brand recommendations across all evaluated prompts and agents
          </p>
          <div className="mt-4 space-y-3">
            {s.competitor_shares.map((item) => (
              <div key={item.name}>
                <div className="flex items-center justify-between text-xs">
                  <span className={item.is_own_brand ? 'font-semibold text-ink' : 'text-muted'}>
                    {item.name}
                    {item.is_own_brand && (
                      <span className="ml-1.5 rounded bg-emerald-100 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-900">
                        You
                      </span>
                    )}
                  </span>
                  <span className="font-mono text-ink tabular-nums">
                    {item.share_of_voice.toFixed(1)}%{' '}
                    <span className="text-subtle">({item.mentions} mentions)</span>
                  </span>
                </div>
                <div className="mt-1.5 h-2 w-full overflow-hidden rounded-full bg-slate-100">
                  <div
                    className={`h-full rounded-full ${
                      item.is_own_brand ? 'bg-emerald-600' : 'bg-slate-400'
                    }`}
                    style={{ width: `${Math.min(100, item.share_of_voice)}%` }}
                  />
                </div>
              </div>
            ))}
          </div>
        </section>

        <section className="rounded-xl border border-hairline bg-white p-5 shadow-card">
          <h2 className="text-sm font-semibold text-ink">Top Cited Sources</h2>
          <p className="text-xs text-subtle">
            Domains AI agents rely on when answering questions in your category
          </p>
          {s.top_sources.length === 0 ? (
            <p className="mt-6 text-sm text-subtle">No external citations recorded in this scan.</p>
          ) : (
            <div className="mt-4 divide-y divide-hairline">
              {s.top_sources.slice(0, 7).map((src) => (
                <div key={src.domain} className="flex items-center justify-between py-2.5 gap-3">
                  <div className="min-w-0">
                    <div className="font-mono text-xs font-medium text-ink truncate">
                      {src.domain}
                    </div>
                    <div className="text-[11px] text-subtle truncate">
                      Cited by {src.engines.join(', ')}
                    </div>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <span className="rounded border border-hairline bg-slate-50 px-2 py-0.5 text-[10px] font-medium capitalize text-muted">
                      {src.category.replace('_', ' ')}
                    </span>
                    <span className="font-mono text-xs font-semibold text-ink tabular-nums w-8 text-right">
                      {src.count}×
                    </span>
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>
      </div>
    </div>
  );
};
