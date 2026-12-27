import React from 'react';
import { ExternalLink, RefreshCw, Star } from 'lucide-react';
import {
  BrandProfile,
  PlatformReviewSnapshot,
  ReviewPlatform,
  ReviewReputation,
} from '../types';

interface ReviewReputationPanelProps {
  brand: BrandProfile;
  reviews?: ReviewReputation | null;
  syncing: boolean;
  onSyncReviews: () => void;
  onEditReviews: () => void;
}

const PLATFORM_META: Record<ReviewPlatform, { name: string; badgeCls: string }> = {
  g2: { name: 'G2', badgeCls: 'bg-rose-50 text-rose-800 border-rose-200' },
  capterra: { name: 'Capterra', badgeCls: 'bg-sky-50 text-sky-800 border-sky-200' },
  trustpilot: { name: 'Trustpilot', badgeCls: 'bg-emerald-50 text-emerald-800 border-emerald-200' },
};

const SOURCE_LABEL: Record<PlatformReviewSnapshot['source'], string> = {
  demo: 'Demo snapshot',
  manual: 'Manual / JSON',
  outscraper: 'Outscraper',
  apify: 'Apify',
  ai_search: 'Web Search',
};

function renderStars(rating: number | null) {
  if (rating === null || rating === undefined) return <span className="text-xs text-subtle">Unlisted</span>;
  const filled = Math.round(rating);
  return (
    <div className="flex items-center gap-0.5" aria-label={`${rating} out of 5 stars`}>
      {[1, 2, 3, 4, 5].map((i) => (
        <Star
          key={i}
          className={`h-3.5 w-3.5 ${
            i <= filled ? 'fill-amber-400 text-amber-400' : 'text-slate-200'
          }`}
        />
      ))}
    </div>
  );
}

export const ReviewReputationPanel: React.FC<ReviewReputationPanelProps> = ({
  brand,
  reviews,
  syncing,
  onSyncReviews,
  onEditReviews,
}) => {
  const platforms = reviews?.platforms || [];
  const benchmarks = reviews?.competitor_benchmarks || [];

  return (
    <section
      aria-label="Third-Party Review Reputation (G2, Capterra, Trustpilot)"
      className="rounded-xl border border-hairline bg-white p-5 shadow-card"
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="flex flex-wrap items-center gap-2.5">
            <h2 className="text-sm font-semibold text-ink">
              Review Reputation — G2, Capterra &amp; Trustpilot
            </h2>
            {reviews && reviews.total_reviews > 0 && (
              <span className="rounded-md bg-slate-100 px-2 py-0.5 font-mono text-[11px] font-semibold text-ink tabular-nums">
                {reviews.weighted_avg_rating?.toFixed(2) ?? '—'} ★ ·{' '}
                {reviews.total_reviews.toLocaleString()} total reviews
              </span>
            )}
          </div>
          <p className="mt-0.5 text-xs text-subtle">
            Public review volume and themes AI agents frequently cite when recommending {brand.name} vs. competitors
          </p>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={onEditReviews}
            className="rounded-lg border border-hairline bg-white px-2.5 py-1.5 text-xs font-medium text-muted hover:bg-slate-50 hover:text-ink"
          >
            Edit Profiles
          </button>
          <button
            id="sync-reviews-btn"
            type="button"
            onClick={onSyncReviews}
            disabled={syncing}
            className="inline-flex items-center gap-1.5 rounded-lg border border-hairline bg-[#FAFBFD] px-3 py-1.5 text-xs font-medium text-ink hover:bg-slate-100 disabled:opacity-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${syncing ? 'animate-spin' : ''}`} />
            {syncing ? 'Syncing...' : 'Sync Reviews'}
          </button>
        </div>
      </div>

      {!reviews || platforms.length === 0 ? (
        <div className="mt-4 rounded-lg border border-dashed border-slate-300 bg-[#FAFBFD] p-6 text-center">
          <p className="text-xs text-muted">
            No G2, Capterra, or Trustpilot review snapshot saved for {brand.name} yet.
          </p>
          <button
            type="button"
            onClick={onSyncReviews}
            disabled={syncing}
            className="mt-3 rounded-lg bg-ink px-3.5 py-1.5 text-xs font-medium text-white hover:bg-slate-800"
          >
            Load Review Snapshot
          </button>
        </div>
      ) : (
        <div className="mt-4 space-y-5">
          {/* 3 Platform Cards */}
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3.5">
            {platforms.map((snap) => {
              const meta = PLATFORM_META[snap.platform];
              return (
                <div
                  key={snap.platform}
                  className="rounded-xl border border-hairline bg-[#FAFBFD] p-4 flex flex-col justify-between"
                >
                  <div>
                    <div className="flex items-center justify-between gap-2">
                      <span
                        className={`inline-flex rounded-md border px-2 py-0.5 text-[11px] font-semibold ${meta.badgeCls}`}
                      >
                        {meta.name}
                      </span>
                      <div className="flex items-center gap-2">
                        <span className="text-[10px] text-subtle">
                          {SOURCE_LABEL[snap.source]}
                        </span>
                        {snap.profile_url && (
                          <a
                            href={snap.profile_url}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="text-subtle hover:text-ink"
                            title={`Open ${meta.name} profile`}
                          >
                            <ExternalLink className="h-3.5 w-3.5" />
                          </a>
                        )}
                      </div>
                    </div>

                    <div className="mt-3 flex items-baseline justify-between gap-2">
                      <div className="flex items-baseline gap-1.5">
                        <span className="font-mono text-2xl font-semibold text-ink tabular-nums">
                          {snap.rating !== null ? snap.rating.toFixed(1) : '—'}
                        </span>
                        <span className="text-xs text-subtle">/ 5</span>
                      </div>
                      <div className="text-right">
                        {renderStars(snap.rating)}
                        <div className="mt-0.5 font-mono text-[11px] text-subtle tabular-nums">
                          {snap.review_count.toLocaleString()} reviews
                        </div>
                      </div>
                    </div>

                    {/* Pros & Cons */}
                    {(snap.top_pros.length > 0 || snap.top_cons.length > 0) && (
                      <div className="mt-3.5 space-y-1.5 border-t border-hairline pt-3 text-xs">
                        {snap.top_pros.slice(0, 2).map((pro, idx) => (
                          <div key={`p-${idx}`} className="flex items-start gap-2 text-muted">
                            <span className="mt-1.5 h-1.5 w-1.5 rounded-full bg-emerald-600 shrink-0" />
                            <span>{pro}</span>
                          </div>
                        ))}
                        {snap.top_cons.slice(0, 1).map((con, idx) => (
                          <div key={`c-${idx}`} className="flex items-start gap-2 text-muted">
                            <span className="mt-1.5 h-1.5 w-1.5 rounded-full bg-amber-500 shrink-0" />
                            <span>{con}</span>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              );
            })}
          </div>

          {/* Competitor Review Benchmark Table */}
          {benchmarks.length > 1 && (
            <div className="overflow-x-auto rounded-lg border border-hairline">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="border-b border-hairline bg-[#FAFBFD] text-[10px] font-semibold uppercase tracking-wider text-subtle">
                    <th className="py-2.5 pl-4 pr-3">Review Footprint Benchmark</th>
                    <th className="py-2.5 px-3 text-right">G2</th>
                    <th className="py-2.5 px-3 text-right">Capterra</th>
                    <th className="py-2.5 px-3 text-right">Trustpilot</th>
                    <th className="py-2.5 px-3 text-right">Weighted Avg</th>
                    <th className="py-2.5 pl-3 pr-4 text-right">Total Reviews</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-hairline">
                  {benchmarks.map((row) => (
                    <tr
                      key={row.name}
                      className={row.is_own_brand ? 'bg-emerald-50/40 font-medium' : 'bg-white'}
                    >
                      <td className="py-2.5 pl-4 pr-3 text-ink">
                        {row.name}
                        {row.is_own_brand && (
                          <span className="ml-1.5 rounded bg-emerald-100 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-900">
                            You
                          </span>
                        )}
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums text-muted">
                        {row.g2_rating ? `${row.g2_rating.toFixed(1)}★ (${row.g2_reviews})` : '—'}
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums text-muted">
                        {row.capterra_rating
                          ? `${row.capterra_rating.toFixed(1)}★ (${row.capterra_reviews})`
                          : '—'}
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums text-muted">
                        {row.trustpilot_rating
                          ? `${row.trustpilot_rating.toFixed(1)}★ (${row.trustpilot_reviews})`
                          : '—'}
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono font-semibold text-ink tabular-nums">
                        {row.weighted_avg_rating ? `${row.weighted_avg_rating.toFixed(2)}★` : '—'}
                      </td>
                      <td className="py-2.5 pl-3 pr-4 text-right font-mono font-semibold text-ink tabular-nums">
                        {row.total_reviews.toLocaleString()}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}
    </section>
  );
};
