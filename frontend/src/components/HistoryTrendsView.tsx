import React, { useState } from 'react';
import {
  CheckCircle2,
  Download,
  ExternalLink,
  RefreshCw,
  ShieldCheck,
  XCircle,
} from 'lucide-react';
import { api } from '../api';
import { BotAuditResult, BrandProfile, ScanListItem } from '../types';

interface HistoryTrendsViewProps {
  brand: BrandProfile;
  scans: ScanListItem[];
  activeScanId?: string;
  onSelectScan: (scanId: string) => void;
}

function formatDate(iso: string): string {
  try {
    return new Date(iso).toLocaleDateString('en-GB', {
      day: '2-digit',
      month: 'short',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return iso;
  }
}

export const HistoryTrendsView: React.FC<HistoryTrendsViewProps> = ({
  brand,
  scans,
  activeScanId,
  onSelectScan,
}) => {
  const [auditDomain, setAuditDomain] = useState(brand.domain || '');
  const [auditing, setAuditing] = useState(false);
  const [auditResult, setAuditResult] = useState<BotAuditResult | null>(null);
  const [auditError, setAuditError] = useState('');

  const chronological = [...scans].reverse();

  const handleRunBotAudit = async () => {
    if (!auditDomain.trim()) return;
    setAuditing(true);
    setAuditError('');
    try {
      const res = await api.runBotAudit(auditDomain.trim(), brand.id);
      setAuditResult(res);
    } catch (err) {
      setAuditError(err instanceof Error ? err.message : 'Bot audit failed');
    } finally {
      setAuditing(false);
    }
  };

  // Build inline SVG trend chart coordinates
  const chartW = 680;
  const chartH = 210;
  const padX = 42;
  const padY = 20;
  const innerW = chartW - padX * 2;
  const innerH = chartH - padY * 2;

  const pointFor = (idx: number, val: number) => {
    const x =
      chronological.length <= 1
        ? padX + innerW / 2
        : padX + (idx / (chronological.length - 1)) * innerW;
    const clamped = Math.max(0, Math.min(100, val));
    const y = padY + innerH - (clamped / 100) * innerH;
    return { x, y };
  };

  const buildPolyline = (getter: (s: ScanListItem) => number) =>
    chronological
      .map((item, idx) => {
        const pt = pointFor(idx, getter(item));
        return `${pt.x},${pt.y}`;
      })
      .join(' ');

  return (
    <div className="space-y-6">
      {/* Trend Chart */}
      <section className="rounded-xl border border-hairline bg-white p-5 shadow-card">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-sm font-semibold text-ink">AI Visibility Trend Over Time</h2>
            <p className="text-xs text-subtle">
              Track how Overall Score, Mention Rate, and Share of Voice evolve across scans
            </p>
          </div>
          <div className="flex items-center gap-4 text-xs text-muted">
            <span className="inline-flex items-center gap-1.5">
              <span className="h-2 w-2 rounded-full bg-ink" />
              Overall Score
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="h-2 w-2 rounded-full bg-emerald-600" />
              Visibility %
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="h-2 w-2 rounded-full bg-sky-600" />
              Share of Voice %
            </span>
          </div>
        </div>

        {chronological.length === 0 ? (
          <p className="mt-6 text-sm text-subtle">Run at least one scan to populate trend history.</p>
        ) : (
          <div className="mt-4 overflow-x-auto">
            <svg
              viewBox={`0 0 ${chartW} ${chartH}`}
              className="w-full max-w-4xl h-auto"
              role="img"
              aria-label="Visibility trends line chart"
            >
              {[0, 25, 50, 75, 100].map((tick) => {
                const y = padY + innerH - (tick / 100) * innerH;
                return (
                  <g key={tick}>
                    <line
                      x1={padX}
                      y1={y}
                      x2={chartW - padX}
                      y2={y}
                      stroke="#E4E7EC"
                      strokeDasharray={tick === 0 ? undefined : '3 3'}
                    />
                    <text
                      x={padX - 8}
                      y={y + 4}
                      textAnchor="end"
                      className="fill-[#667085] text-[10px] font-mono"
                    >
                      {tick}
                    </text>
                  </g>
                );
              })}

              {chronological.length > 1 && (
                <>
                  <polyline
                    fill="none"
                    stroke="#059669"
                    strokeWidth="2"
                    points={buildPolyline((s) => s.summary.visibility_rate)}
                  />
                  <polyline
                    fill="none"
                    stroke="#0284C7"
                    strokeWidth="2"
                    points={buildPolyline((s) => s.summary.share_of_voice)}
                  />
                  <polyline
                    fill="none"
                    stroke="#101828"
                    strokeWidth="2.5"
                    points={buildPolyline((s) => s.summary.overall_score)}
                  />
                </>
              )}

              {chronological.map((item, idx) => {
                const pOverall = pointFor(idx, item.summary.overall_score);
                const pVis = pointFor(idx, item.summary.visibility_rate);
                const pSov = pointFor(idx, item.summary.share_of_voice);
                return (
                  <g key={item.id}>
                    <circle cx={pVis.x} cy={pVis.y} r="3.5" fill="#059669" />
                    <circle cx={pSov.x} cy={pSov.y} r="3.5" fill="#0284C7" />
                    <circle cx={pOverall.x} cy={pOverall.y} r="4.5" fill="#101828" />
                    <text
                      x={pOverall.x}
                      y={chartH - 3}
                      textAnchor="middle"
                      className="fill-[#667085] text-[10px] font-mono"
                    >
                      {new Date(item.created_at).toLocaleDateString('en-GB', {
                        day: '2-digit',
                        month: 'short',
                      })}
                    </text>
                  </g>
                );
              })}
            </svg>
          </div>
        )}
      </section>

      {/* Historical Scans Table */}
      <section className="rounded-xl border border-hairline bg-white shadow-card overflow-hidden">
        <div className="border-b border-hairline px-5 py-4">
          <h2 className="text-sm font-semibold text-ink">Saved Scan Snapshots ({scans.length})</h2>
          <p className="text-xs text-subtle">
            Select any snapshot to inspect its full Visibility Map or export raw data
          </p>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-sm">
            <thead>
              <tr className="border-b border-hairline bg-[#FAFBFD] text-[11px] font-semibold uppercase tracking-wider text-subtle">
                <th className="py-3 pl-5 pr-3">Timestamp</th>
                <th className="py-3 px-3">Mode</th>
                <th className="py-3 px-3 text-right">Overall</th>
                <th className="py-3 px-3 text-right">Visibility</th>
                <th className="py-3 px-3 text-right">Share of Voice</th>
                <th className="py-3 px-3 text-right">Avg Rank</th>
                <th className="py-3 px-3 text-right">Feature Recall</th>
                <th className="py-3 pl-3 pr-5 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-hairline">
              {scans.map((sc) => {
                const isActive = sc.id === activeScanId;
                return (
                  <tr
                    key={sc.id}
                    className={isActive ? 'bg-slate-50/90' : 'hover:bg-[#FAFBFD]'}
                  >
                    <td className="py-3 pl-5 pr-3 font-mono text-xs text-ink">
                      {formatDate(sc.created_at)}
                      {isActive && (
                        <span className="ml-2 rounded bg-ink px-1.5 py-0.5 text-[10px] font-sans text-white">
                          Viewing
                        </span>
                      )}
                    </td>
                    <td className="py-3 px-3 text-xs capitalize text-muted">{sc.mode}</td>
                    <td className="py-3 px-3 text-right font-mono font-semibold text-ink tabular-nums">
                      {sc.summary.overall_score.toFixed(1)}
                    </td>
                    <td className="py-3 px-3 text-right font-mono text-ink tabular-nums">
                      {sc.summary.visibility_rate.toFixed(1)}%
                    </td>
                    <td className="py-3 px-3 text-right font-mono text-ink tabular-nums">
                      {sc.summary.share_of_voice.toFixed(1)}%
                    </td>
                    <td className="py-3 px-3 text-right font-mono text-ink tabular-nums">
                      {sc.summary.avg_rank ? `#${sc.summary.avg_rank.toFixed(1)}` : '—'}
                    </td>
                    <td className="py-3 px-3 text-right font-mono text-ink tabular-nums">
                      {sc.summary.feature_coverage_rate.toFixed(0)}%
                    </td>
                    <td className="py-3 pl-3 pr-5 text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => onSelectScan(sc.id)}
                          className="rounded-md border border-hairline bg-white px-2.5 py-1 text-xs font-medium text-ink hover:bg-slate-50"
                        >
                          Inspect
                        </button>
                        <button
                          type="button"
                          onClick={() => api.downloadExport(sc.id, 'csv')}
                          className="inline-flex items-center gap-1 rounded-md border border-hairline bg-white px-2 py-1 text-xs text-muted hover:text-ink"
                          title="Export CSV"
                        >
                          <Download className="h-3.5 w-3.5" />
                          CSV
                        </button>
                        <button
                          type="button"
                          onClick={() => api.downloadExport(sc.id, 'json')}
                          className="inline-flex items-center gap-1 rounded-md border border-hairline bg-white px-2 py-1 text-xs text-muted hover:text-ink"
                          title="Export JSON"
                        >
                          <ExternalLink className="h-3.5 w-3.5" />
                          JSON
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>

      {/* AI Bot Readiness Audit */}
      <section className="rounded-xl border border-hairline bg-white p-5 shadow-card">
        <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-3">
          <div>
            <h2 className="flex items-center gap-2 text-sm font-semibold text-ink">
              <ShieldCheck className="h-4 w-4 text-emerald-700" />
              AI Crawler &amp; Bot Readiness Check
            </h2>
            <p className="text-xs text-subtle">
              Inspect live <code className="font-mono">robots.txt</code> rules for GPTBot,
              PerplexityBot, ClaudeBot, Google-Extended, and GrokBot, plus{' '}
              <code className="font-mono">/llms.txt</code> and JSON-LD schema.
            </p>
          </div>

          <div className="flex items-center gap-2">
            <input
              id="bot-audit-domain-input"
              type="text"
              value={auditDomain}
              onChange={(e) => setAuditDomain(e.target.value)}
              placeholder="yourdomain.com"
              className="w-52 rounded-lg border border-hairline px-3 py-1.5 font-mono text-xs text-ink focus:border-slate-400 focus:outline-none"
            />
            <button
              id="run-bot-audit-btn"
              type="button"
              onClick={handleRunBotAudit}
              disabled={auditing || !auditDomain.trim()}
              className="inline-flex items-center gap-1.5 rounded-lg bg-ink px-3.5 py-1.5 text-xs font-medium text-white hover:bg-slate-800 disabled:opacity-50"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${auditing ? 'animate-spin' : ''}`} />
              {auditing ? 'Checking...' : 'Check Domain'}
            </button>
          </div>
        </div>

        {auditError && <p className="mt-3 text-xs text-rose-700">{auditError}</p>}

        {auditResult && (
          <div className="mt-5 space-y-4 border-t border-hairline pt-4">
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              <div className="rounded-lg border border-hairline bg-[#FAFBFD] p-3">
                <div className="text-[11px] text-subtle">Readiness Score</div>
                <div className="mt-1 font-mono text-xl font-semibold text-ink">
                  {auditResult.readiness_score}/100
                </div>
              </div>
              <div className="rounded-lg border border-hairline bg-[#FAFBFD] p-3">
                <div className="text-[11px] text-subtle">robots.txt</div>
                <div className="mt-1 text-sm font-semibold text-ink">
                  {auditResult.robots_txt_found ? 'Detected' : 'Not Found'}
                </div>
              </div>
              <div className="rounded-lg border border-hairline bg-[#FAFBFD] p-3">
                <div className="text-[11px] text-subtle">llms.txt</div>
                <div className="mt-1 text-sm font-semibold text-ink">
                  {auditResult.llms_txt_found ? 'Published' : 'Missing'}
                </div>
              </div>
              <div className="rounded-lg border border-hairline bg-[#FAFBFD] p-3">
                <div className="text-[11px] text-subtle">JSON-LD Schema</div>
                <div className="mt-1 text-xs font-mono text-ink truncate">
                  {auditResult.json_ld_types.length
                    ? auditResult.json_ld_types.join(', ')
                    : 'None detected'}
                </div>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
              {auditResult.bot_rules.map((rule) => (
                <div
                  key={rule.bot}
                  className="flex items-start gap-2.5 rounded-lg border border-hairline p-3"
                >
                  {rule.status === 'disallowed' ? (
                    <XCircle className="h-4 w-4 text-rose-600 shrink-0 mt-0.5" />
                  ) : (
                    <CheckCircle2 className="h-4 w-4 text-emerald-600 shrink-0 mt-0.5" />
                  )}
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <span className="font-mono text-xs font-semibold text-ink">{rule.bot}</span>
                      <span className="text-[11px] text-subtle">{rule.provider}</span>
                    </div>
                    <div className="mt-0.5 text-[11px] text-muted">{rule.detail}</div>
                  </div>
                </div>
              ))}
            </div>

            <div className="rounded-lg border border-hairline bg-[#FAFBFD] p-3.5">
              <div className="text-xs font-semibold text-ink">Recommendations</div>
              <ul className="mt-1.5 list-disc pl-5 space-y-1 text-xs text-muted">
                {auditResult.recommendations.map((rec, i) => (
                  <li key={i}>{rec}</li>
                ))}
              </ul>
            </div>
          </div>
        )}
      </section>
    </div>
  );
};
