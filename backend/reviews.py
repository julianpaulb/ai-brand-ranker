from __future__ import annotations

import hashlib
import json
import os
import re
from datetime import datetime, timezone
from typing import Dict, List, Optional

import httpx

from backend.models import (
    BrandProfile,
    CompetitorReviewBenchmark,
    PlatformReviewSnapshot,
    ReviewPlatform,
    ReviewReputation,
)
from backend.providers import normalize_domain

REVIEW_PLATFORMS: List[ReviewPlatform] = ["g2", "capterra", "trustpilot"]


def _weighted_avg(pairs: List[tuple[Optional[float], int]]) -> Optional[float]:
    num = 0.0
    den = 0
    for rating, count in pairs:
        if rating is not None and count > 0:
            num += rating * count
            den += count
    if den > 0:
        return round(num / den, 2)
    vals = [r for r, _ in pairs if r is not None]
    return round(sum(vals) / len(vals), 2) if vals else None


def recompute_reputation_totals(rep: ReviewReputation, brand_name: str) -> ReviewReputation:
    by_plat = {p.platform: p for p in rep.platforms}
    ordered_platforms = [
        by_plat.get(
            p,
            PlatformReviewSnapshot(platform=p, rating=None, review_count=0, source="manual"),
        )
        for p in REVIEW_PLATFORMS
    ]
    total_reviews = sum(p.review_count for p in ordered_platforms)
    weighted = _weighted_avg([(p.rating, p.review_count) for p in ordered_platforms])

    g2 = by_plat.get("g2")
    cap = by_plat.get("capterra")
    tp = by_plat.get("trustpilot")

    own_bench = CompetitorReviewBenchmark(
        name=brand_name,
        is_own_brand=True,
        g2_rating=g2.rating if g2 else None,
        g2_reviews=g2.review_count if g2 else 0,
        capterra_rating=cap.rating if cap else None,
        capterra_reviews=cap.review_count if cap else 0,
        trustpilot_rating=tp.rating if tp else None,
        trustpilot_reviews=tp.review_count if tp else 0,
        weighted_avg_rating=weighted,
        total_reviews=total_reviews,
    )

    others = [c for c in rep.competitor_benchmarks if not c.is_own_brand]
    for item in others:
        item.total_reviews = item.g2_reviews + item.capterra_reviews + item.trustpilot_reviews
        item.weighted_avg_rating = _weighted_avg(
            [
                (item.g2_rating, item.g2_reviews),
                (item.capterra_rating, item.capterra_reviews),
                (item.trustpilot_rating, item.trustpilot_reviews),
            ]
        )

    benchmarks = sorted([own_bench] + others, key=lambda x: (-x.total_reviews, x.name))
    return ReviewReputation(
        platforms=ordered_platforms,
        competitor_benchmarks=benchmarks,
        weighted_avg_rating=weighted,
        total_reviews=total_reviews,
    )


def build_demo_reviews(brand: BrandProfile) -> ReviewReputation:
    """Deterministic realistic G2, Capterra, and Trustpilot review overview for demo/standalone mode."""
    now_iso = datetime.now(timezone.utc).isoformat()
    slug = re.sub(r"[^a-z0-9]+", "-", brand.name.lower()).strip("-") or "brand"
    dom = normalize_domain(brand.domain) or f"{slug}.com"

    def roll(key: str) -> int:
        return int(hashlib.sha256(f"{brand.name}|{key}".encode()).hexdigest()[:8], 16)

    g2_rating = round(4.2 + (roll("g2_r") % 7) * 0.1, 1)
    g2_cnt = 65 + (roll("g2_c") % 190)
    cap_rating = round(4.1 + (roll("cap_r") % 8) * 0.1, 1)
    cap_cnt = 40 + (roll("cap_c") % 130)
    tp_rating = round(3.9 + (roll("tp_r") % 9) * 0.1, 1)
    tp_cnt = 28 + (roll("tp_c") % 95)

    feat_a = (
        brand.products[0].key_features[0]
        if brand.products and brand.products[0].key_features
        else "intuitive workflow"
    )
    feat_b = (
        brand.products[0].key_features[1]
        if brand.products and len(brand.products[0].key_features) > 1
        else "fast onboarding"
    )

    platforms = [
        PlatformReviewSnapshot(
            platform="g2",
            rating=g2_rating,
            review_count=g2_cnt,
            profile_url=f"https://www.g2.com/products/{slug}/reviews",
            top_pros=[f"Strong {feat_a}", "Fast time-to-value for mid-market teams"],
            top_cons=["Smaller integration marketplace than legacy suites"],
            source="demo",
            updated_at=now_iso,
        ),
        PlatformReviewSnapshot(
            platform="capterra",
            rating=cap_rating,
            review_count=cap_cnt,
            profile_url=f"https://www.capterra.com/p/{slug}/reviews/",
            top_pros=[f"Reliable {feat_b}", "Clear pricing and responsive support"],
            top_cons=["Reporting exports could offer more custom templates"],
            source="demo",
            updated_at=now_iso,
        ),
        PlatformReviewSnapshot(
            platform="trustpilot",
            rating=tp_rating,
            review_count=tp_cnt,
            profile_url=f"https://www.trustpilot.com/review/{dom}",
            top_pros=["Helpful onboarding team", "Transparent billing"],
            top_cons=["Occasional learning curve for non-technical users"],
            source="demo",
            updated_at=now_iso,
        ),
    ]

    comp_benchmarks: List[CompetitorReviewBenchmark] = []
    for comp in (brand.competitors or ["HubSpot", "6sense", "Clari"])[:4]:
        if not comp.strip():
            continue
        cr = lambda k: int(hashlib.sha256(f"{comp}|{k}".encode()).hexdigest()[:8], 16)
        comp_benchmarks.append(
            CompetitorReviewBenchmark(
                name=comp.strip(),
                is_own_brand=False,
                g2_rating=round(4.1 + (cr("g2") % 7) * 0.1, 1),
                g2_reviews=220 + (cr("g2n") % 1400),
                capterra_rating=round(4.0 + (cr("cap") % 7) * 0.1, 1),
                capterra_reviews=120 + (cr("capn") % 850),
                trustpilot_rating=round(3.3 + (cr("tp") % 14) * 0.1, 1),
                trustpilot_reviews=60 + (cr("tpn") % 450),
            )
        )

    rep = ReviewReputation(platforms=platforms, competitor_benchmarks=comp_benchmarks)
    return recompute_reputation_totals(rep, brand.name)


async def _fetch_outscraper_trustpilot(domain: str, api_key: str) -> Optional[PlatformReviewSnapshot]:
    """Fetch live Trustpilot aggregate via Outscraper when OUTSCRAPER_API_KEY is configured."""
    try:
        async with httpx.AsyncClient(timeout=25.0) as client:
            r = await client.get(
                "https://api.app.outscraper.com/trustpilot/reviews",
                headers={"X-API-KEY": api_key},
                params={"query": domain, "limit": 5, "async": "false"},
            )
            if r.status_code != 200:
                return None
            payload = r.json()
            rows = (payload.get("data") or [[]])[0]
            if not rows:
                return None
            ratings = [float(x.get("review_rating")) for x in rows if x.get("review_rating") is not None]
            avg = round(sum(ratings) / len(ratings), 1) if ratings else None
            return PlatformReviewSnapshot(
                platform="trustpilot",
                rating=avg,
                review_count=len(rows),
                profile_url=f"https://www.trustpilot.com/review/{domain}",
                top_pros=[str(x.get("review_title", "")).strip() for x in rows if (x.get("review_rating") or 0) >= 4 and x.get("review_title")][:2],
                top_cons=[str(x.get("review_title", "")).strip() for x in rows if (x.get("review_rating") or 5) <= 3 and x.get("review_title")][:2],
                source="outscraper",
                updated_at=datetime.now(timezone.utc).isoformat(),
            )
    except Exception:
        return None


async def _fetch_via_ai_search(
    brand: BrandProfile, runtime_keys: Optional[Dict[str, str]] = None
) -> Optional[ReviewReputation]:
    """
    Use OpenRouter (perplexity/sonar), Perplexity Sonar, or OpenAI Web Search (if configured)
    to extract a live snapshot of G2, Capterra, and Trustpilot ratings, review counts, pros, and cons.
    """
    or_key = (runtime_keys or {}).get("openrouter") or os.getenv("OPENROUTER_API_KEY", "").strip()
    pplx_key = (runtime_keys or {}).get("perplexity") or os.getenv("PERPLEXITY_API_KEY", "").strip()
    openai_key = (runtime_keys or {}).get("openai") or os.getenv("OPENAI_API_KEY", "").strip()
    if not or_key and not pplx_key and not openai_key:
        return None

    prompt = (
        f"Look up the public review profiles for '{brand.name}' (domain: {brand.domain or 'unknown'}) "
        f"on G2, Capterra, and Trustpilot. Return STRICT JSON only with key 'platforms' containing an array of 3 objects "
        f"with fields: platform ('g2'|'capterra'|'trustpilot'), rating (float 0-5 or null if unlisted), "
        f"review_count (integer, 0 if unlisted), profile_url (string), top_pros (up to 2 short strings), "
        f"top_cons (up to 2 short strings). Do not invent numbers if not found—use null/0."
    )

    raw_text = ""
    try:
        async with httpx.AsyncClient(timeout=40.0) as client:
            if pplx_key:
                resp = await client.post(
                    "https://api.perplexity.ai/chat/completions",
                    headers={"Authorization": f"Bearer {pplx_key}", "Content-Type": "application/json"},
                    json={
                        "model": os.getenv("PERPLEXITY_MODEL", "sonar"),
                        "messages": [
                            {"role": "system", "content": "Return valid JSON only with no markdown fences."},
                            {"role": "user", "content": prompt},
                        ],
                        "temperature": 0.0,
                    },
                )
                if resp.status_code == 200:
                    raw_text = resp.json()["choices"][0]["message"]["content"]
            elif or_key:
                resp = await client.post(
                    "https://openrouter.ai/api/v1/chat/completions",
                    headers={
                        "Authorization": f"Bearer {or_key}",
                        "Content-Type": "application/json",
                        "HTTP-Referer": "https://julianpaulb.github.io/ai-brand-ranker/",
                        "X-Title": "SignalRank AI Brand Ranker",
                    },
                    json={
                        "model": os.getenv("OPENROUTER_PERPLEXITY_MODEL", "perplexity/sonar"),
                        "messages": [
                            {"role": "system", "content": "Return valid JSON only with no markdown fences."},
                            {"role": "user", "content": prompt},
                        ],
                        "temperature": 0.0,
                    },
                )
                if resp.status_code == 200:
                    raw_text = resp.json()["choices"][0]["message"]["content"]
            elif openai_key:
                resp = await client.post(
                    "https://api.openai.com/v1/responses",
                    headers={"Authorization": f"Bearer {openai_key}", "Content-Type": "application/json"},
                    json={
                        "model": os.getenv("OPENAI_MODEL", "gpt-4.1-mini"),
                        "input": prompt,
                        "tools": [{"type": "web_search_preview"}],
                    },
                )
                if resp.status_code == 200:
                    data = resp.json()
                    raw_text = data.get("output_text", "")
    except Exception:
        return None

    if not raw_text:
        return None

    match = re.search(r"\{.*\}", raw_text, flags=re.DOTALL)
    if not match:
        return None
    try:
        parsed = json.loads(match.group(0))
        now_iso = datetime.now(timezone.utc).isoformat()
        snaps: List[PlatformReviewSnapshot] = []
        for item in parsed.get("platforms", []):
            plat = str(item.get("platform", "")).lower()
            if plat not in REVIEW_PLATFORMS:
                continue
            snaps.append(
                PlatformReviewSnapshot(
                    platform=plat,  # type: ignore[arg-type]
                    rating=float(item["rating"]) if item.get("rating") is not None else None,
                    review_count=int(item.get("review_count") or 0),
                    profile_url=str(item.get("profile_url") or ""),
                    top_pros=[str(x) for x in (item.get("top_pros") or [])][:2],
                    top_cons=[str(x) for x in (item.get("top_cons") or [])][:2],
                    source="ai_search",
                    updated_at=now_iso,
                )
            )
        if not snaps:
            return None
        existing_comps = brand.reviews.competitor_benchmarks if brand.reviews else []
        rep = ReviewReputation(platforms=snaps, competitor_benchmarks=existing_comps)
        return recompute_reputation_totals(rep, brand.name)
    except Exception:
        return None


async def sync_brand_reviews(
    brand: BrandProfile,
    mode: str = "demo",
    runtime_keys: Optional[Dict[str, str]] = None,
) -> ReviewReputation:
    """
    Sync G2, Capterra, and Trustpilot review snapshots.
    - Demo mode: deterministic realistic brand + competitor benchmarks.
    - Live mode: tries Outscraper (if OUTSCRAPER_API_KEY is set) and/or search-grounded AI extraction
      (OpenRouter / Perplexity / OpenAI Web Search), preserving any manually entered fields.
    """
    if mode == "demo":
        return build_demo_reviews(brand)

    outscraper_key = (runtime_keys or {}).get("outscraper") or os.getenv("OUTSCRAPER_API_KEY", "").strip()
    ai_rep = await _fetch_via_ai_search(brand, runtime_keys=runtime_keys)

    if outscraper_key and brand.domain:
        tp_snap = await _fetch_outscraper_trustpilot(normalize_domain(brand.domain), outscraper_key)
        if tp_snap:
            base = ai_rep or brand.reviews or build_demo_reviews(brand)
            merged = [tp_snap if p.platform == "trustpilot" else p for p in base.platforms]
            return recompute_reputation_totals(
                ReviewReputation(platforms=merged, competitor_benchmarks=base.competitor_benchmarks),
                brand.name,
            )

    if ai_rep:
        return ai_rep

    raise ValueError(
        "No live review connector configured. Add OPENROUTER_API_KEY (recommended — 1 key for everything), OUTSCRAPER_API_KEY, PERPLEXITY_API_KEY, or OPENAI_API_KEY, or switch to Demo mode."
    )
