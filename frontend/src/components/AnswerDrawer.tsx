import React from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ExternalLink,
  Globe,
  MessageSquare,
  X,
  XCircle,
} from 'lucide-react';
import { BUCKET_LABELS, CellResult, CitationCategory, ENGINE_LABELS } from '../types';

interface AnswerDrawerProps {
  cell: CellResult | null;
  brandName: string;
  onClose: () => void;
}

const CITATION_BADGE: Record<CitationCategory, { label: string; cls: string }> = {
  owned: { label: 'Owned', cls: 'bg-emerald-50 text-emerald-800 border-emerald-200' },
  review_site: { label: 'Review Site', cls: 'bg-sky-50 text-sky-800 border-sky-200' },
  community: { label: 'Community / X', cls: 'bg-amber-50 text-amber-800 border-amber-200' },
  editorial: { label: 'Editorial', cls: 'bg-slate-100 text-slate-700 border-slate-200' },
  competitor: { label: 'Competitor', cls: 'bg-rose-50 text-rose-800 border-rose-200' },
  other: { label: 'Web', cls: 'bg-slate-50 text-slate-600 border-slate-200' },
};

const TIER_LABEL: Record<CellResult['recommendation_tier'], { text: string; cls: string }> = {
  primary_pick: { text: 'Primary Pick', cls: 'bg-emerald-100 text-emerald-900' },
  recommended: { text: 'Recommended', cls: 'bg-sky-100 text-sky-900' },
  mentioned: { text: 'Mentioned', cls: 'bg-amber-100 text-amber-900' },
  caveat: { text: 'Mentioned w/ Caveat', cls: 'bg-rose-100 text-rose-900' },
  absent: { text: 'Not Mentioned', cls: 'bg-slate-100 text-slate-600' },
};

export const AnswerDrawer: React.FC<AnswerDrawerProps> = ({ cell, brandName, onClose }) => {
  if (!cell) return null;

  const tier = TIER_LABEL[cell.recommendation_tier];

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end bg-slate-900/25 backdrop-blur-[1px]"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label="AI Answer Inspector"
    >
      <div
        className="flex h-full w-full max-w-2xl flex-col bg-white shadow-drawer border-l border-hairline"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-start justify-between gap-4 border-b border-hairline px-6 py-4">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2 text-xs text-subtle">
              <span className="font-semibold text-ink">{ENGINE_LABELS[cell.engine]}</span>
              <span>·</span>
              <span className="font-mono">{cell.model_used || cell.engine}</span>
              <span>·</span>
              <span>{BUCKET_LABELS[cell.bucket]}</span>
              {cell.product_name && (
                <>
                  <span>·</span>
                  <span className="font-medium text-ink">{cell.product_name}</span>
                </>
              )}
            </div>
            <h2 className="mt-1.5 text-base font-semibold text-ink leading-snug">
              {cell.prompt_text}
            </h2>
          </div>
          <button
            id="close-answer-drawer"
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-subtle hover:bg-slate-100 hover:text-ink transition-colors"
            aria-label="Close inspector"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto px-6 py-5 space-y-6">
          {cell.status !== 'ok' ? (
            <div className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">
              <div className="font-semibold">
                {cell.status === 'skipped' ? 'Engine Skipped (No API Key)' : 'Engine Request Error'}
              </div>
              <p className="mt-1 text-amber-800">{cell.error || 'No response returned.'}</p>
            </div>
          ) : (
            <>
              {/* Metrics Strip */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                <div className="rounded-xl border border-hairline bg-[#FAFBFD] p-3">
                  <div className="text-[11px] font-medium uppercase tracking-wider text-subtle">
                    Rank
                  </div>
                  <div className="mt-1 font-mono text-xl font-semibold text-ink tabular-nums">
                    {cell.rank_position ? `#${cell.rank_position}` : '—'}
                  </div>
                </div>
                <div className="rounded-xl border border-hairline bg-[#FAFBFD] p-3">
                  <div className="text-[11px] font-medium uppercase tracking-wider text-subtle">
                    Prominence
                  </div>
                  <div className="mt-1 font-mono text-xl font-semibold text-ink tabular-nums">
                    {cell.prominence_score.toFixed(0)}
                    <span className="text-xs font-normal text-subtle">/100</span>
                  </div>
                </div>
                <div className="rounded-xl border border-hairline bg-[#FAFBFD] p-3">
                  <div className="text-[11px] font-medium uppercase tracking-wider text-subtle">
                    Sentiment
                  </div>
                  <div className="mt-1 font-mono text-xl font-semibold text-ink tabular-nums">
                    {cell.sentiment_score >= 0 ? `+${cell.sentiment_score.toFixed(2)}` : cell.sentiment_score.toFixed(2)}
                  </div>
                </div>
                <div className="rounded-xl border border-hairline bg-[#FAFBFD] p-3">
                  <div className="text-[11px] font-medium uppercase tracking-wider text-subtle">
                    Framing
                  </div>
                  <div className="mt-1.5">
                    <span className={`inline-flex rounded-md px-2 py-0.5 text-xs font-medium ${tier.cls}`}>
                      {tier.text}
                    </span>
                  </div>
                </div>
              </div>

              {/* Inaccuracy Alerts */}
              {cell.inaccuracies.length > 0 && (
                <div className="rounded-xl border border-rose-200 bg-rose-50/80 p-4">
                  <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-rose-800">
                    <AlertTriangle className="h-4 w-4" />
                    Accuracy / Outdated Framing Flag
                  </div>
                  <ul className="mt-2 space-y-1 text-sm text-rose-900 list-disc pl-5">
                    {cell.inaccuracies.map((item, i) => (
                      <li key={i}>{item}</li>
                    ))}
                  </ul>
                </div>
              )}

              {/* Feature Recall */}
              {(cell.features_matched.length > 0 || cell.features_missed.length > 0) && (
                <div className="rounded-xl border border-hairline p-4">
                  <h3 className="text-xs font-semibold uppercase tracking-wider text-subtle">
                    Product Feature Recall ({cell.features_matched.length}/
                    {cell.features_matched.length + cell.features_missed.length})
                  </h3>
                  <div className="mt-3 flex flex-wrap gap-2">
                    {cell.features_matched.map((feat) => (
                      <span
                        key={feat}
                        className="inline-flex items-center gap-1.5 rounded-md border border-emerald-200 bg-emerald-50 px-2.5 py-1 text-xs font-medium text-emerald-900"
                      >
                        <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600" />
                        {feat}
                      </span>
                    ))}
                    {cell.features_missed.map((feat) => (
                      <span
                        key={feat}
                        className="inline-flex items-center gap-1.5 rounded-md border border-slate-200 bg-slate-50 px-2.5 py-1 text-xs font-medium text-slate-500"
                      >
                        <XCircle className="h-3.5 w-3.5 text-slate-400" />
                        {feat}
                      </span>
                    ))}
                  </div>
                </div>
              )}

              {/* Competitor Co-mentions */}
              {cell.competitors_mentioned.length > 0 && (
                <div>
                  <h3 className="text-xs font-semibold uppercase tracking-wider text-subtle">
                    Competitors Mentioned Alongside {brandName}
                  </h3>
                  <div className="mt-2 flex flex-wrap gap-1.5">
                    {cell.competitors_mentioned.map((comp) => (
                      <span
                        key={comp}
                        className="rounded-md border border-hairline bg-slate-50 px-2.5 py-1 text-xs font-medium text-muted"
                      >
                        {comp}
                      </span>
                    ))}
                  </div>
                </div>
              )}

              {/* Raw AI Response */}
              <div>
                <div className="flex items-center justify-between">
                  <h3 className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-subtle">
                    <MessageSquare className="h-3.5 w-3.5" />
                    Agent Response
                  </h3>
                  <span className="font-mono text-[11px] text-subtle">
                    {cell.latency_ms}ms · {cell.sample_count}x sample
                  </span>
                </div>
                <div className="mt-2 rounded-xl border border-hairline bg-[#FAFBFD] p-4 text-sm leading-relaxed text-ink space-y-2">
                  {cell.response_text.split('\n').map((line, lineIdx) => {
                    if (!line.trim()) return <div key={lineIdx} className="h-1" />;
                    const isHeading = line.startsWith('### ');
                    const content = isHeading ? line.slice(4) : line;
                    const parts = content.split(/(\*\*[^*]+\*\*)/g);
                    const rendered = parts.map((part, pIdx) =>
                      part.startsWith('**') && part.endsWith('**') ? (
                        <strong key={pIdx} className="font-semibold text-ink">
                          {part.slice(2, -2)}
                        </strong>
                      ) : (
                        <React.Fragment key={pIdx}>{part}</React.Fragment>
                      )
                    );
                    return isHeading ? (
                      <h4 key={lineIdx} className="pt-1 text-xs font-semibold uppercase tracking-wider text-muted">
                        {rendered}
                      </h4>
                    ) : (
                      <p key={lineIdx}>{rendered}</p>
                    );
                  })}
                </div>
              </div>

              {/* Citations */}
              <div>
                <h3 className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-subtle">
                  <Globe className="h-3.5 w-3.5" />
                  Cited Sources ({cell.citations.length})
                </h3>
                {cell.citations.length === 0 ? (
                  <p className="mt-2 text-sm text-subtle">
                    No external URLs were cited in this response.
                  </p>
                ) : (
                  <ul className="mt-2 divide-y divide-hairline rounded-xl border border-hairline bg-white">
                    {cell.citations.map((cit, idx) => {
                      const badge = CITATION_BADGE[cit.category];
                      return (
                        <li key={idx} className="flex items-center justify-between gap-3 px-4 py-2.5">
                          <div className="min-w-0">
                            <a
                              href={cit.url}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex items-center gap-1.5 text-sm font-medium text-ink hover:text-sky-700 truncate max-w-md"
                            >
                              <span className="truncate">{cit.title || cit.domain}</span>
                              <ExternalLink className="h-3.5 w-3.5 shrink-0 text-subtle" />
                            </a>
                            <div className="font-mono text-[11px] text-subtle truncate">
                              {cit.domain}
                            </div>
                          </div>
                          <span
                            className={`shrink-0 rounded-md border px-2 py-0.5 text-[11px] font-medium ${badge.cls}`}
                          >
                            {badge.label}
                          </span>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
};
