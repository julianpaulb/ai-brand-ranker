from __future__ import annotations

import json
import os
import re
from collections import defaultdict
from typing import Dict, List, Optional, Tuple

import httpx

from backend.models import (
    ALL_ENGINES,
    BrandProfile,
    CellResult,
    CitationSourceSummary,
    CompetitorShare,
    EngineId,
    EngineSummary,
    ProductInput,
    ProductSummary,
    PromptItem,
    RecommendationTier,
    ScanSummary,
)
from backend.providers import ENGINE_META, ProviderResponse, normalize_domain

POSITIVE_SIGNALS = [
    "best choice",
    "top pick",
    "strong contender",
    "highly recommended",
    "recommended",
    "stands out",
    "ideal for",
    "excels",
    "praise",
    "leading",
    "strongest",
    "notable for",
]
NEGATIVE_SIGNALS = [
    "expensive",
    "limited",
    "lacks",
    "smaller ecosystem",
    "fewer third-party",
    "steep learning curve",
    "legacy",
    "drawback",
    "caveat",
    "outdated",
    "harder to",
    "niche option",
]
INACCURACY_CUES = [
    "enterprise-only legacy",
    "no longer maintained",
    "discontinued",
    "only supports",
]


def _term_pattern(term: str) -> re.Pattern:
    escaped = re.escape(term.strip())
    return re.compile(rf"(?<!\w){escaped}(?!\w)", re.IGNORECASE)


def _find_first_pos(text: str, terms: List[str]) -> Optional[int]:
    best: Optional[int] = None
    for term in terms:
        if not term or len(term.strip()) < 2:
            continue
        match = _term_pattern(term).search(text)
        if match:
            if best is None or match.start() < best:
                best = match.start()
    return best


def _extract_rank_position(
    text: str, brand_terms: List[str], competitor_names: List[str]
) -> Optional[int]:
    """Extract 1-based rank from numbered lists first, falling back to brand mention order."""
    # Check numbered list items (e.g. "1. **Brand** — ..." or "2) Brand:")
    list_items = re.findall(r"(?m)^\s*(\d+)[\.\)]\s+(.+)$", text)
    if list_items:
        for num_str, line in list_items:
            if _find_first_pos(line, brand_terms) is not None:
                try:
                    return max(1, int(num_str))
                except ValueError:
                    pass

    # Fallback: order of first appearance among own brand + mentioned competitors
    brand_pos = _find_first_pos(text, brand_terms)
    if brand_pos is None:
        return None
    earlier_competitors = 0
    for comp in competitor_names:
        cpos = _find_first_pos(text, [comp])
        if cpos is not None and cpos < brand_pos:
            earlier_competitors += 1
    return earlier_competitors + 1


def _prominence_from_rank(rank: Optional[int], tier: RecommendationTier) -> float:
    if rank is None:
        return 0.0
    if rank == 1:
        base = 100.0
    elif rank == 2:
        base = 80.0
    elif rank == 3:
        base = 68.0
    elif rank == 4:
        base = 50.0
    else:
        base = 35.0
    if tier == "caveat":
        base = max(20.0, base - 18.0)
    return round(base, 1)


def _extract_local_window(text: str, brand_terms: List[str], radius: int = 240) -> str:
    pos = _find_first_pos(text, brand_terms)
    if pos is None:
        return ""
    start = max(0, pos - 60)
    end = min(len(text), pos + radius)
    return text[start:end].lower()


def _match_features(text: str, features: List[str]) -> Tuple[List[str], List[str]]:
    if not features:
        return [], []
    text_lower = text.lower()
    matched: List[str] = []
    missed: List[str] = []
    for feat in features:
        clean = feat.strip()
        if not clean:
            continue
        tokens = [t for t in re.findall(r"[a-z0-9]+", clean.lower()) if len(t) > 2]
        if clean.lower() in text_lower:
            matched.append(clean)
        elif tokens:
            hits = sum(1 for tok in tokens if tok in text_lower)
            if hits / len(tokens) >= 0.6:
                matched.append(clean)
            else:
                missed.append(clean)
        else:
            missed.append(clean)
    return matched, missed


def score_response_deterministic(
    brand: BrandProfile,
    prompt_item: PromptItem,
    provider_resp: ProviderResponse,
    product: Optional[ProductInput] = None,
) -> CellResult:
    text = provider_resp.text or ""
    if provider_resp.status != "ok":
        return CellResult(
            prompt_id=prompt_item.id,
            prompt_text=prompt_item.text,
            bucket=prompt_item.bucket,
            product_id=prompt_item.product_id,
            product_name=prompt_item.product_name,
            engine=provider_resp.engine,
            model_used=provider_resp.model_used,
            status=provider_resp.status,  # type: ignore[arg-type]
            error=provider_resp.error,
            latency_ms=provider_resp.latency_ms,
        )

    brand_terms = [brand.name] + [a for a in brand.aliases if a.strip()]
    if brand.domain:
        dom = normalize_domain(brand.domain)
        if dom:
            brand_terms.append(dom)

    brand_mentioned = _find_first_pos(text, brand_terms) is not None
    product_mentioned = False
    if product and product.name:
        product_mentioned = _find_first_pos(text, [product.name]) is not None
        if product_mentioned:
            brand_mentioned = True

    competitors_mentioned = [
        comp for comp in brand.competitors if comp.strip() and _find_first_pos(text, [comp]) is not None
    ]

    rank_pos = _extract_rank_position(text, brand_terms, brand.competitors) if brand_mentioned else None

    # Sentiment & recommendation tier
    window = _extract_local_window(text, brand_terms) if brand_mentioned else ""
    pos_hits = sum(1 for cue in POSITIVE_SIGNALS if cue in window)
    neg_hits = sum(1 for cue in NEGATIVE_SIGNALS if cue in window)

    if not brand_mentioned:
        sentiment = 0.0
        tier: RecommendationTier = "absent"
    else:
        raw_sent = (pos_hits - neg_hits) / max(1, pos_hits + neg_hits + 1)
        sentiment = round(max(-1.0, min(1.0, raw_sent + (0.25 if rank_pos == 1 else 0.05))), 2)
        if neg_hits > pos_hits and (rank_pos is None or rank_pos >= 3):
            tier = "caveat"
        elif rank_pos == 1 and pos_hits >= 1:
            tier = "primary_pick"
        elif rank_pos is not None and rank_pos <= 3:
            tier = "recommended"
        else:
            tier = "mentioned"

    prominence = _prominence_from_rank(rank_pos, tier)
    owned_cited = any(c.category == "owned" for c in provider_resp.citations)

    # Product feature recall & inaccuracy flags
    target_features: List[str] = []
    if product:
        target_features = product.key_features
    elif prompt_item.bucket == "brand_audit" and brand.products:
        for p in brand.products:
            target_features.extend(p.key_features[:2])

    matched_feats, missed_feats = _match_features(text, target_features) if brand_mentioned else ([], list(target_features))

    inaccuracies: List[str] = []
    text_lower = text.lower()
    if brand_mentioned:
        for cue in INACCURACY_CUES:
            if cue in text_lower:
                inaccuracies.append(f"Response characterizes {brand.name} with potentially outdated claim ('{cue}').")
        if product and product.pricing_model and "free" in product.pricing_model.lower() and "enterprise-only" in text_lower:
            inaccuracies.append(
                f"Pricing mismatch: ground truth lists '{product.pricing_model}', but response suggests enterprise-only."
            )

    return CellResult(
        prompt_id=prompt_item.id,
        prompt_text=prompt_item.text,
        bucket=prompt_item.bucket,
        product_id=prompt_item.product_id,
        product_name=prompt_item.product_name,
        engine=provider_resp.engine,
        model_used=provider_resp.model_used,
        status="ok",
        response_text=text,
        citations=provider_resp.citations,
        brand_mentioned=brand_mentioned,
        product_mentioned=product_mentioned,
        rank_position=rank_pos,
        prominence_score=prominence,
        sentiment_score=sentiment,
        recommendation_tier=tier,
        competitors_mentioned=competitors_mentioned,
        owned_domain_cited=owned_cited,
        features_matched=matched_feats,
        features_missed=missed_feats,
        inaccuracies=inaccuracies,
        latency_ms=provider_resp.latency_ms,
    )


async def enrich_with_llm_judge(
    cell: CellResult,
    brand: BrandProfile,
    product: Optional[ProductInput],
    runtime_keys: Optional[Dict[str, str]] = None,
) -> CellResult:
    """Optional structured LLM-as-a-Judge refinement when an OpenAI or Gemini key is present."""
    if cell.status != "ok" or not cell.brand_mentioned:
        return cell

    openai_key = (runtime_keys or {}).get("openai") or os.getenv("OPENAI_API_KEY", "").strip()
    if not openai_key:
        return cell

    features = product.key_features if product else []
    judge_prompt = (
        "Analyze the AI answer below about a brand/product against ground truth. "
        "Return strict JSON with keys: sentiment_score (float -1 to 1), "
        "recommendation_tier (one of primary_pick, recommended, mentioned, caveat, absent), "
        "features_matched (array of strings from ground_truth_features mentioned accurately), "
        "inaccuracies (array of brief factual mismatches vs ground truth).\n\n"
        f"Brand: {brand.name}\n"
        f"Product: {product.name if product else 'Overall Brand'}\n"
        f"Ground truth summary: {product.summary if product else brand.positioning}\n"
        f"Ground truth features: {json.dumps(features)}\n"
        f"Ground truth pricing: {product.pricing_model if product else 'N/A'}\n\n"
        f"AI Answer:\n{cell.response_text[:2500]}"
    )

    try:
        async with httpx.AsyncClient(timeout=25.0) as client:
            resp = await client.post(
                "https://api.openai.com/v1/chat/completions",
                headers={"Authorization": f"Bearer {openai_key}", "Content-Type": "application/json"},
                json={
                    "model": os.getenv("OPENAI_MODEL", "gpt-4.1-mini"),
                    "response_format": {"type": "json_object"},
                    "temperature": 0.0,
                    "messages": [{"role": "user", "content": judge_prompt}],
                },
            )
            if resp.status_code != 200:
                return cell
            parsed = json.loads(resp.json()["choices"][0]["message"]["content"])
            tier = parsed.get("recommendation_tier", cell.recommendation_tier)
            if tier not in {"primary_pick", "recommended", "mentioned", "caveat", "absent"}:
                tier = cell.recommendation_tier
            sent = float(parsed.get("sentiment_score", cell.sentiment_score))
            matched = [f for f in parsed.get("features_matched", cell.features_matched) if f in features] if features else cell.features_matched
            missed = [f for f in features if f not in matched] if features else cell.features_missed
            inacc = [str(x) for x in parsed.get("inaccuracies", []) if str(x).strip()]
            return cell.model_copy(
                update={
                    "sentiment_score": round(max(-1.0, min(1.0, sent)), 2),
                    "recommendation_tier": tier,
                    "prominence_score": _prominence_from_rank(cell.rank_position, tier),
                    "features_matched": matched,
                    "features_missed": missed,
                    "inaccuracies": inacc or cell.inaccuracies,
                }
            )
    except Exception:
        return cell


def build_scan_summary(
    brand: BrandProfile,
    results: List[CellResult],
    engines_requested: List[EngineId],
) -> ScanSummary:
    ok_cells = [r for r in results if r.status == "ok"]
    if not ok_cells:
        return ScanSummary(
            total_cells=len(results),
            engine_summaries=[
                EngineSummary(engine=e, label=ENGINE_META[e]["label"]) for e in engines_requested
            ],
        )

    total_ok = len(ok_cells)
    mentioned_cells = [r for r in ok_cells if r.brand_mentioned]
    visibility_rate = round(100.0 * len(mentioned_cells) / total_ok, 1)

    ranks = [r.rank_position for r in mentioned_cells if r.rank_position is not None]
    avg_rank = round(sum(ranks) / len(ranks), 2) if ranks else None
    top3_rate = round(100.0 * sum(1 for r in ok_cells if r.rank_position is not None and r.rank_position <= 3) / total_ok, 1)

    citation_rate = round(100.0 * sum(1 for r in ok_cells if len(r.citations) > 0) / total_ok, 1)
    owned_citation_rate = round(100.0 * sum(1 for r in ok_cells if r.owned_domain_cited) / total_ok, 1)
    avg_sentiment = round(
        sum(r.sentiment_score for r in mentioned_cells) / len(mentioned_cells), 2
    ) if mentioned_cells else 0.0

    # Share of voice across brand + competitors
    comp_counts: Dict[str, int] = {brand.name: len(mentioned_cells)}
    comp_top3: Dict[str, int] = {
        brand.name: sum(1 for r in ok_cells if r.rank_position is not None and r.rank_position <= 3)
    }
    for comp in brand.competitors:
        if comp.strip():
            comp_counts[comp.strip()] = 0
            comp_top3[comp.strip()] = 0
    for r in ok_cells:
        for comp in r.competitors_mentioned:
            comp_counts[comp] = comp_counts.get(comp, 0) + 1
            if not r.brand_mentioned or (r.rank_position and r.rank_position > 1):
                comp_top3[comp] = comp_top3.get(comp, 0) + 1

    total_entity_mentions = sum(comp_counts.values())
    share_of_voice = (
        round(100.0 * comp_counts[brand.name] / total_entity_mentions, 1)
        if total_entity_mentions > 0
        else 0.0
    )

    competitor_shares = [
        CompetitorShare(
            name=name,
            is_own_brand=(name == brand.name),
            mentions=count,
            share_of_voice=round(100.0 * count / total_entity_mentions, 1) if total_entity_mentions else 0.0,
            top3_mentions=comp_top3.get(name, 0),
        )
        for name, count in sorted(comp_counts.items(), key=lambda kv: (-kv[1], kv[0]))
    ]

    # Feature coverage across cells with feature targets
    feat_total = sum(len(r.features_matched) + len(r.features_missed) for r in ok_cells)
    feat_hit = sum(len(r.features_matched) for r in ok_cells)
    feature_coverage_rate = round(100.0 * feat_hit / feat_total, 1) if feat_total > 0 else 0.0
    inaccuracy_count = sum(len(r.inaccuracies) for r in ok_cells)

    # Composite Overall Score (0-100)
    avg_prominence = sum(r.prominence_score for r in ok_cells) / total_ok
    overall_score = round(
        0.45 * avg_prominence
        + 0.25 * visibility_rate
        + 0.15 * share_of_voice
        + 0.15 * (feature_coverage_rate if feat_total > 0 else visibility_rate),
        1,
    )

    # Per-engine summaries
    engine_summaries: List[EngineSummary] = []
    for eng in engines_requested:
        ecells = [r for r in ok_cells if r.engine == eng]
        if not ecells:
            engine_summaries.append(EngineSummary(engine=eng, label=ENGINE_META[eng]["label"]))
            continue
        ement = [r for r in ecells if r.brand_mentioned]
        eranks = [r.rank_position for r in ement if r.rank_position is not None]
        e_total_mentions = len(ement) + sum(len(r.competitors_mentioned) for r in ecells)
        e_feat_total = sum(len(r.features_matched) + len(r.features_missed) for r in ecells)
        e_feat_hit = sum(len(r.features_matched) for r in ecells)
        engine_summaries.append(
            EngineSummary(
                engine=eng,
                label=ENGINE_META[eng]["label"],
                prompts_run=len(ecells),
                visibility_rate=round(100.0 * len(ement) / len(ecells), 1),
                avg_rank=round(sum(eranks) / len(eranks), 2) if eranks else None,
                top3_rate=round(
                    100.0 * sum(1 for r in ecells if r.rank_position is not None and r.rank_position <= 3) / len(ecells),
                    1,
                ),
                prominence_score=round(sum(r.prominence_score for r in ecells) / len(ecells), 1),
                share_of_voice=round(100.0 * len(ement) / e_total_mentions, 1) if e_total_mentions else 0.0,
                citation_rate=round(100.0 * sum(1 for r in ecells if r.citations) / len(ecells), 1),
                owned_citation_rate=round(100.0 * sum(1 for r in ecells if r.owned_domain_cited) / len(ecells), 1),
                avg_sentiment=round(sum(r.sentiment_score for r in ement) / len(ement), 2) if ement else 0.0,
                feature_coverage_rate=round(100.0 * e_feat_hit / e_feat_total, 1) if e_feat_total else 0.0,
            )
        )

    # Per-product summaries
    product_summaries: List[ProductSummary] = []
    for prod in brand.products:
        pcells = [r for r in ok_cells if r.product_id == prod.id]
        if not pcells:
            continue
        pment = [r for r in pcells if r.brand_mentioned]
        pranks = [r.rank_position for r in pment if r.rank_position is not None]
        rec_counts: Dict[str, int] = {f: 0 for f in prod.key_features}
        miss_counts: Dict[str, int] = {f: 0 for f in prod.key_features}
        flags: List[Dict[str, str]] = []
        for r in pcells:
            for f in r.features_matched:
                rec_counts[f] = rec_counts.get(f, 0) + 1
            for f in r.features_missed:
                miss_counts[f] = miss_counts.get(f, 0) + 1
            for inc in r.inaccuracies:
                flags.append({"engine": ENGINE_META[r.engine]["label"], "prompt": r.prompt_text, "issue": inc})
        p_feat_total = sum(rec_counts.values()) + sum(miss_counts.values())
        p_feat_hit = sum(rec_counts.values())
        eng_vis: Dict[str, float] = {}
        for eng in engines_requested:
            pe = [r for r in pcells if r.engine == eng]
            if pe:
                eng_vis[eng] = round(100.0 * sum(1 for r in pe if r.brand_mentioned) / len(pe), 1)
        product_summaries.append(
            ProductSummary(
                product_id=prod.id,
                product_name=prod.name,
                prompts_evaluated=len(pcells),
                visibility_rate=round(100.0 * len(pment) / len(pcells), 1),
                avg_rank=round(sum(pranks) / len(pranks), 2) if pranks else None,
                prominence_score=round(sum(r.prominence_score for r in pcells) / len(pcells), 1),
                feature_coverage_rate=round(100.0 * p_feat_hit / p_feat_total, 1) if p_feat_total else 0.0,
                features_recognized=rec_counts,
                features_missed=miss_counts,
                inaccuracy_flags=flags[:10],
                engine_visibility=eng_vis,
            )
        )

    # Top cited domains
    source_counts: Dict[str, int] = defaultdict(int)
    source_cat: Dict[str, str] = {}
    source_engines: Dict[str, set] = defaultdict(set)
    for r in ok_cells:
        for cit in r.citations:
            dom = cit.domain or normalize_domain(cit.url)
            if not dom:
                continue
            source_counts[dom] += 1
            source_cat[dom] = cit.category
            source_engines[dom].add(ENGINE_META[r.engine]["label"])

    top_sources = [
        CitationSourceSummary(
            domain=dom,
            category=source_cat[dom],  # type: ignore[arg-type]
            count=cnt,
            engines=sorted(source_engines[dom]),
        )
        for dom, cnt in sorted(source_counts.items(), key=lambda kv: (-kv[1], kv[0]))[:12]
    ]

    return ScanSummary(
        overall_score=overall_score,
        visibility_rate=visibility_rate,
        share_of_voice=share_of_voice,
        avg_rank=avg_rank,
        top3_rate=top3_rate,
        citation_rate=citation_rate,
        owned_citation_rate=owned_citation_rate,
        avg_sentiment=avg_sentiment,
        feature_coverage_rate=feature_coverage_rate,
        inaccuracy_count=inaccuracy_count,
        total_cells=len(results),
        engine_summaries=engine_summaries,
        product_summaries=product_summaries,
        competitor_shares=competitor_shares,
        top_sources=top_sources,
    )
