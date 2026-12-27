from __future__ import annotations

import hashlib
import os
import re
import time
from dataclasses import dataclass, field
from typing import Dict, List, Optional, Tuple
from urllib.parse import urlparse

import httpx

from backend.models import BrandProfile, Citation, CitationCategory, EngineId, ProductInput, PromptItem

ENGINE_META: Dict[EngineId, Dict[str, str]] = {
    "openai": {
        "label": "OpenAI",
        "env_key": "OPENAI_API_KEY",
        "model_env": "OPENAI_MODEL",
        "default_model": "gpt-4.1-mini",
        "openrouter_model_env": "OPENROUTER_OPENAI_MODEL",
        "openrouter_default_model": "openai/gpt-4.1-mini",
    },
    "perplexity": {
        "label": "Perplexity",
        "env_key": "PERPLEXITY_API_KEY",
        "model_env": "PERPLEXITY_MODEL",
        "default_model": "sonar",
        "openrouter_model_env": "OPENROUTER_PERPLEXITY_MODEL",
        "openrouter_default_model": "perplexity/sonar",
    },
    "gemini": {
        "label": "Gemini",
        "env_key": "GEMINI_API_KEY",
        "model_env": "GEMINI_MODEL",
        "default_model": "gemini-2.5-flash",
        "openrouter_model_env": "OPENROUTER_GEMINI_MODEL",
        "openrouter_default_model": "google/gemini-2.5-flash-lite",
    },
    "claude": {
        "label": "Claude",
        "env_key": "ANTHROPIC_API_KEY",
        "model_env": "ANTHROPIC_MODEL",
        "default_model": "claude-3-7-sonnet-latest",
        "openrouter_model_env": "OPENROUTER_CLAUDE_MODEL",
        "openrouter_default_model": "anthropic/claude-haiku-5.5",
    },
    "grok": {
        "label": "Grok",
        "env_key": "XAI_API_KEY",
        "model_env": "XAI_MODEL",
        "default_model": "grok-3-mini",
        "openrouter_model_env": "OPENROUTER_GROK_MODEL",
        "openrouter_default_model": "x-ai/grok-4.20",
    },
}

SYSTEM_PROMPT = (
    "You are a neutral B2B software and brand research assistant answering a buyer's real question. "
    "Provide a clear, practical, structured answer (with a numbered list when recommending multiple options). "
    "Be specific about strengths, features, and trade-offs."
)

REVIEW_DOMAINS = {"g2.com", "capterra.com", "trustradius.com", "gartner.com", "getapp.com", "softwareadvice.com"}
COMMUNITY_DOMAINS = {"reddit.com", "x.com", "twitter.com", "news.ycombinator.com", "linkedin.com", "quora.com"}
EDITORIAL_DOMAINS = {
    "forbes.com",
    "techcrunch.com",
    "zapier.com",
    "hubspot.com",
    "medium.com",
    "substack.com",
    "martech.org",
    "saastr.com",
}


@dataclass
class ProviderResponse:
    engine: EngineId
    model_used: str
    text: str
    citations: List[Citation] = field(default_factory=list)
    latency_ms: int = 0
    status: str = "ok"
    error: Optional[str] = None


def normalize_domain(raw: str) -> str:
    if not raw:
        return ""
    value = raw.strip().lower()
    if "://" not in value:
        value = f"https://{value}"
    host = urlparse(value).netloc or ""
    if host.startswith("www."):
        host = host[4:]
    return host.split(":")[0]


def classify_citation(url: str, own_domain: str, competitors: List[str]) -> Citation:
    host = normalize_domain(url)
    own = normalize_domain(own_domain)
    cat: CitationCategory = "other"
    if own and (host == own or host.endswith(f".{own}")):
        cat = "owned"
    elif any(host == d or host.endswith(f".{d}") for d in REVIEW_DOMAINS):
        cat = "review_site"
    elif any(host == d or host.endswith(f".{d}") for d in COMMUNITY_DOMAINS):
        cat = "community"
    elif any(
        re.sub(r"[^a-z0-9]", "", comp.lower()) in host.replace(".", "")
        for comp in competitors
        if len(comp.strip()) >= 3
    ):
        cat = "competitor"
    elif any(host == d or host.endswith(f".{d}") for d in EDITORIAL_DOMAINS) or "blog" in host:
        cat = "editorial"
    return Citation(url=url, domain=host or url, category=cat)


def extract_urls_from_text(text: str) -> List[str]:
    found = re.findall(r"https?://[^\s\)\]\">]+", text)
    deduped: List[str] = []
    seen = set()
    for url in found:
        cleaned = url.rstrip(".,;:)")
        if cleaned not in seen:
            seen.add(cleaned)
            deduped.append(cleaned)
    return deduped


def _resolve_openrouter_key(runtime_keys: Optional[Dict[str, str]] = None) -> str:
    if runtime_keys and runtime_keys.get("openrouter"):
        return runtime_keys["openrouter"].strip()
    return os.getenv("OPENROUTER_API_KEY", "").strip()


def is_openrouter_configured(runtime_keys: Optional[Dict[str, str]] = None) -> bool:
    return bool(_resolve_openrouter_key(runtime_keys))


def get_configured_providers(runtime_keys: Optional[Dict[str, str]] = None) -> Dict[EngineId, bool]:
    has_or = is_openrouter_configured(runtime_keys)
    status: Dict[EngineId, bool] = {}
    for eng, meta in ENGINE_META.items():
        key = (runtime_keys or {}).get(eng) or os.getenv(meta["env_key"], "")
        status[eng] = bool((key and key.strip()) or has_or)
    return status


def _resolve_key(engine: EngineId, runtime_keys: Optional[Dict[str, str]]) -> str:
    if runtime_keys and runtime_keys.get(engine):
        return runtime_keys[engine].strip()
    return os.getenv(ENGINE_META[engine]["env_key"], "").strip()


def _resolve_model(engine: EngineId) -> str:
    meta = ENGINE_META[engine]
    return os.getenv(meta["model_env"], meta["default_model"]).strip() or meta["default_model"]


def _resolve_openrouter_model(engine: EngineId) -> str:
    meta = ENGINE_META[engine]
    return (
        os.getenv(meta["openrouter_model_env"], meta["openrouter_default_model"]).strip()
        or meta["openrouter_default_model"]
    )


async def query_openrouter(
    engine: EngineId,
    prompt: str,
    api_key: str,
    own_domain: str,
    competitors: List[str],
) -> ProviderResponse:
    """Query any of the 5 AI engines through OpenRouter using one unified API key."""
    model = _resolve_openrouter_model(engine)
    t0 = time.perf_counter()
    headers = {
        "Authorization": f"Bearer {api_key}",
        "Content-Type": "application/json",
        "HTTP-Referer": "https://julianpaulb.github.io/ai-brand-ranker/",
        "X-Title": "SignalRank AI Brand Ranker",
    }
    base_payload: Dict = {
        "model": model,
        "messages": [
            {"role": "system", "content": SYSTEM_PROMPT},
            {"role": "user", "content": prompt},
        ],
        "temperature": 0.3,
    }
    payload_with_web = (
        base_payload
        if engine == "perplexity"
        else {**base_payload, "plugins": [{"id": "web"}]}
    )

    async with httpx.AsyncClient(timeout=50.0) as client:
        resp = await client.post(
            "https://openrouter.ai/api/v1/chat/completions",
            headers=headers,
            json=payload_with_web,
        )
        if resp.status_code != 200 and "plugins" in payload_with_web:
            resp = await client.post(
                "https://openrouter.ai/api/v1/chat/completions",
                headers=headers,
                json=base_payload,
            )
        if resp.status_code != 200:
            return ProviderResponse(
                engine=engine,
                model_used=f"{model} (openrouter)",
                text="",
                status="error",
                error=f"OpenRouter HTTP {resp.status_code}: {resp.text[:240]}",
                latency_ms=int((time.perf_counter() - t0) * 1000),
            )
        data = resp.json()
        choice = (data.get("choices") or [{}])[0]
        msg = choice.get("message") or {}
        full_text = str(msg.get("content") or "").strip()

        raw_urls: List[Tuple[str, str]] = []
        for u in data.get("citations", []) or []:
            if isinstance(u, str):
                raw_urls.append((u, ""))
        for ann in msg.get("annotations", []) or []:
            if isinstance(ann, dict):
                uc = ann.get("url_citation") or ann
                if isinstance(uc, dict) and uc.get("url"):
                    raw_urls.append((str(uc["url"]), str(uc.get("title") or "")))

        citations = _dedupe_citations(raw_urls, full_text, own_domain, competitors)
        return ProviderResponse(
            engine=engine,
            model_used=f"{model} (openrouter)",
            text=full_text,
            citations=citations,
            latency_ms=int((time.perf_counter() - t0) * 1000),
        )


async def query_openai(
    prompt: str, api_key: str, own_domain: str, competitors: List[str]
) -> ProviderResponse:
    model = _resolve_model("openai")
    t0 = time.perf_counter()
    headers = {"Authorization": f"Bearer {api_key}", "Content-Type": "application/json"}
    async with httpx.AsyncClient(timeout=45.0) as client:
        # Try Responses API with web_search_preview first (mirrors ChatGPT Search)
        try:
            resp = await client.post(
                "https://api.openai.com/v1/responses",
                headers=headers,
                json={
                    "model": model,
                    "instructions": SYSTEM_PROMPT,
                    "input": prompt,
                    "tools": [{"type": "web_search_preview"}],
                },
            )
            if resp.status_code == 200:
                data = resp.json()
                text_parts: List[str] = []
                urls: List[Tuple[str, str]] = []
                if data.get("output_text"):
                    text_parts.append(data["output_text"])
                for item in data.get("output", []):
                    if item.get("type") == "message":
                        for block in item.get("content", []):
                            if block.get("type") in {"output_text", "text"}:
                                if not text_parts and block.get("text"):
                                    text_parts.append(block["text"])
                                for ann in block.get("annotations", []):
                                    if ann.get("url"):
                                        urls.append((ann["url"], ann.get("title", "")))
                full_text = "\n".join(text_parts).strip()
                citations = _dedupe_citations(urls, full_text, own_domain, competitors)
                return ProviderResponse(
                    engine="openai",
                    model_used=model,
                    text=full_text,
                    citations=citations,
                    latency_ms=int((time.perf_counter() - t0) * 1000),
                )
        except Exception:
            pass

        # Fallback to Chat Completions API
        resp = await client.post(
            "https://api.openai.com/v1/chat/completions",
            headers=headers,
            json={
                "model": model,
                "messages": [
                    {"role": "system", "content": SYSTEM_PROMPT},
                    {"role": "user", "content": prompt},
                ],
                "temperature": 0.3,
            },
        )
        if resp.status_code != 200:
            return ProviderResponse(
                engine="openai",
                model_used=model,
                text="",
                status="error",
                error=f"OpenAI HTTP {resp.status_code}: {resp.text[:240]}",
                latency_ms=int((time.perf_counter() - t0) * 1000),
            )
        data = resp.json()
        full_text = data["choices"][0]["message"]["content"]
        citations = _dedupe_citations([], full_text, own_domain, competitors)
        return ProviderResponse(
            engine="openai",
            model_used=model,
            text=full_text,
            citations=citations,
            latency_ms=int((time.perf_counter() - t0) * 1000),
        )


async def query_perplexity(
    prompt: str, api_key: str, own_domain: str, competitors: List[str]
) -> ProviderResponse:
    model = _resolve_model("perplexity")
    t0 = time.perf_counter()
    async with httpx.AsyncClient(timeout=45.0) as client:
        resp = await client.post(
            "https://api.perplexity.ai/chat/completions",
            headers={"Authorization": f"Bearer {api_key}", "Content-Type": "application/json"},
            json={
                "model": model,
                "messages": [
                    {"role": "system", "content": SYSTEM_PROMPT},
                    {"role": "user", "content": prompt},
                ],
                "temperature": 0.2,
            },
        )
        if resp.status_code != 200:
            return ProviderResponse(
                engine="perplexity",
                model_used=model,
                text="",
                status="error",
                error=f"Perplexity HTTP {resp.status_code}: {resp.text[:240]}",
                latency_ms=int((time.perf_counter() - t0) * 1000),
            )
        data = resp.json()
        full_text = data["choices"][0]["message"]["content"]
        raw_urls = [(u, "") for u in data.get("citations", []) if isinstance(u, str)]
        for sr in data.get("search_results", []):
            if isinstance(sr, dict) and sr.get("url"):
                raw_urls.append((sr["url"], sr.get("title", "")))
        citations = _dedupe_citations(raw_urls, full_text, own_domain, competitors)
        return ProviderResponse(
            engine="perplexity",
            model_used=model,
            text=full_text,
            citations=citations,
            latency_ms=int((time.perf_counter() - t0) * 1000),
        )


async def query_gemini(
    prompt: str, api_key: str, own_domain: str, competitors: List[str]
) -> ProviderResponse:
    model = _resolve_model("gemini")
    t0 = time.perf_counter()
    url = f"https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent"
    payload = {
        "systemInstruction": {"parts": [{"text": SYSTEM_PROMPT}]},
        "contents": [{"role": "user", "parts": [{"text": prompt}]}],
        "tools": [{"google_search": {}}],
        "generationConfig": {"temperature": 0.3},
    }
    async with httpx.AsyncClient(timeout=45.0) as client:
        resp = await client.post(url, params={"key": api_key}, json=payload)
        if resp.status_code != 200:
            # Retry without google_search grounding in case the model/tier rejects the tool
            payload.pop("tools", None)
            resp = await client.post(url, params={"key": api_key}, json=payload)
        if resp.status_code != 200:
            return ProviderResponse(
                engine="gemini",
                model_used=model,
                text="",
                status="error",
                error=f"Gemini HTTP {resp.status_code}: {resp.text[:240]}",
                latency_ms=int((time.perf_counter() - t0) * 1000),
            )
        data = resp.json()
        cand = (data.get("candidates") or [{}])[0]
        parts = cand.get("content", {}).get("parts", [])
        full_text = "\n".join(p.get("text", "") for p in parts if p.get("text")).strip()
        raw_urls: List[Tuple[str, str]] = []
        grounding = cand.get("groundingMetadata", {})
        for chunk in grounding.get("groundingChunks", []):
            web = chunk.get("web", {})
            if web.get("uri"):
                raw_urls.append((web["uri"], web.get("title", "")))
        citations = _dedupe_citations(raw_urls, full_text, own_domain, competitors)
        return ProviderResponse(
            engine="gemini",
            model_used=model,
            text=full_text,
            citations=citations,
            latency_ms=int((time.perf_counter() - t0) * 1000),
        )


async def query_claude(
    prompt: str, api_key: str, own_domain: str, competitors: List[str]
) -> ProviderResponse:
    model = _resolve_model("claude")
    t0 = time.perf_counter()
    headers = {
        "x-api-key": api_key,
        "anthropic-version": "2023-06-01",
        "content-type": "application/json",
    }
    base_body = {
        "model": model,
        "max_tokens": 1024,
        "system": SYSTEM_PROMPT,
        "messages": [{"role": "user", "content": prompt}],
    }
    async with httpx.AsyncClient(timeout=45.0) as client:
        body_with_search = {
            **base_body,
            "tools": [{"type": "web_search_20250305", "name": "web_search", "max_uses": 3}],
        }
        resp = await client.post("https://api.anthropic.com/v1/messages", headers=headers, json=body_with_search)
        if resp.status_code != 200:
            resp = await client.post("https://api.anthropic.com/v1/messages", headers=headers, json=base_body)
        if resp.status_code != 200:
            return ProviderResponse(
                engine="claude",
                model_used=model,
                text="",
                status="error",
                error=f"Claude HTTP {resp.status_code}: {resp.text[:240]}",
                latency_ms=int((time.perf_counter() - t0) * 1000),
            )
        data = resp.json()
        text_parts: List[str] = []
        raw_urls: List[Tuple[str, str]] = []
        for block in data.get("content", []):
            if block.get("type") == "text":
                text_parts.append(block.get("text", ""))
                for cit in block.get("citations", []) or []:
                    if cit.get("url"):
                        raw_urls.append((cit["url"], cit.get("title", "")))
            elif block.get("type") == "web_search_tool_result":
                for entry in block.get("content", []) or []:
                    if isinstance(entry, dict) and entry.get("url"):
                        raw_urls.append((entry["url"], entry.get("title", "")))
        full_text = "\n".join(text_parts).strip()
        citations = _dedupe_citations(raw_urls, full_text, own_domain, competitors)
        return ProviderResponse(
            engine="claude",
            model_used=model,
            text=full_text,
            citations=citations,
            latency_ms=int((time.perf_counter() - t0) * 1000),
        )


async def query_grok(
    prompt: str, api_key: str, own_domain: str, competitors: List[str]
) -> ProviderResponse:
    """Query xAI Grok with live Web + X search enabled."""
    model = _resolve_model("grok")
    t0 = time.perf_counter()
    headers = {"Authorization": f"Bearer {api_key}", "Content-Type": "application/json"}
    payload_with_search = {
        "model": model,
        "messages": [
            {"role": "system", "content": SYSTEM_PROMPT},
            {"role": "user", "content": prompt},
        ],
        "temperature": 0.3,
        "search_parameters": {
            "mode": "on",
            "return_citations": True,
            "sources": [{"type": "web"}, {"type": "x"}],
        },
    }
    async with httpx.AsyncClient(timeout=45.0) as client:
        resp = await client.post("https://api.x.ai/v1/chat/completions", headers=headers, json=payload_with_search)
        if resp.status_code != 200:
            payload_fallback = {k: v for k, v in payload_with_search.items() if k != "search_parameters"}
            resp = await client.post("https://api.x.ai/v1/chat/completions", headers=headers, json=payload_fallback)
        if resp.status_code != 200:
            return ProviderResponse(
                engine="grok",
                model_used=model,
                text="",
                status="error",
                error=f"Grok HTTP {resp.status_code}: {resp.text[:240]}",
                latency_ms=int((time.perf_counter() - t0) * 1000),
            )
        data = resp.json()
        full_text = data["choices"][0]["message"]["content"]
        raw_urls = [(u, "") for u in data.get("citations", []) if isinstance(u, str)]
        citations = _dedupe_citations(raw_urls, full_text, own_domain, competitors)
        return ProviderResponse(
            engine="grok",
            model_used=model,
            text=full_text,
            citations=citations,
            latency_ms=int((time.perf_counter() - t0) * 1000),
        )


def _dedupe_citations(
    raw_urls: List[Tuple[str, str]],
    full_text: str,
    own_domain: str,
    competitors: List[str],
) -> List[Citation]:
    seen = set()
    citations: List[Citation] = []
    combined = list(raw_urls) + [(u, "") for u in extract_urls_from_text(full_text)]
    for url, title in combined:
        if not url or url in seen:
            continue
        seen.add(url)
        cit = classify_citation(url, own_domain, competitors)
        if title:
            cit.title = title
        citations.append(cit)
    return citations[:10]


async def run_live_provider(
    engine: EngineId,
    prompt: str,
    own_domain: str,
    competitors: List[str],
    runtime_keys: Optional[Dict[str, str]] = None,
) -> ProviderResponse:
    direct_key = _resolve_key(engine, runtime_keys)
    or_key = _resolve_openrouter_key(runtime_keys)

    if not direct_key and not or_key:
        env_name = ENGINE_META[engine]["env_key"]
        return ProviderResponse(
            engine=engine,
            model_used=_resolve_model(engine),
            text="",
            status="skipped",
            error=f"Missing OPENROUTER_API_KEY or {env_name}. Add a key in API Keys or .env to enable live {ENGINE_META[engine]['label']} queries.",
        )

    dispatch = {
        "openai": query_openai,
        "perplexity": query_perplexity,
        "gemini": query_gemini,
        "claude": query_claude,
        "grok": query_grok,
    }
    try:
        if direct_key:
            return await dispatch[engine](prompt, direct_key, own_domain, competitors)
        return await query_openrouter(engine, prompt, or_key, own_domain, competitors)
    except Exception as exc:
        return ProviderResponse(
            engine=engine,
            model_used=_resolve_openrouter_model(engine) if not direct_key else _resolve_model(engine),
            text="",
            status="error",
            error=str(exc),
        )


def run_demo_provider(
    engine: EngineId,
    brand: BrandProfile,
    prompt_item: PromptItem,
    product: Optional[ProductInput] = None,
    seed_salt: str = "",
) -> ProviderResponse:
    """
    Deterministic yet realistic simulated response across all 5 engines so the full
    Visibility Map, Product Coverage, Citations, and Trend views can be explored immediately
    without spending API credits.
    """
    digest = hashlib.sha256(
        f"{brand.name}|{prompt_item.id}|{engine}|{seed_salt}".encode("utf-8")
    ).hexdigest()
    roll = int(digest[:8], 16) % 100

    # Per-engine realistic visibility bias (Perplexity & Grok pick up newer brands faster via web/X;
    # Claude & OpenAI lean slightly more toward incumbents unless branded)
    engine_bias = {
        "perplexity": 14,
        "grok": 10,
        "gemini": 8,
        "openai": 4,
        "claude": -4,
    }[engine]

    bucket = prompt_item.bucket
    comps = [c for c in brand.competitors if c.strip()] or ["HubSpot", "Salesforce", "6sense", "Gong"]
    own_dom = normalize_domain(brand.domain) or f"{re.sub(r'[^a-z0-9]', '', brand.name.lower())}.com"
    prod_name = product.name if product else (brand.products[0].name if brand.products else brand.name)
    features = (product.key_features if product else []) or (
        brand.products[0].key_features if brand.products else ["workflow automation", "analytics dashboard"]
    )
    use_cases = (product.use_cases if product else []) or ["B2B GTM execution"]

    # Determine brand rank outcome for demo simulation
    effective = roll + engine_bias
    if bucket == "brand_audit":
        rank_slot = 1
    elif bucket == "comparison":
        rank_slot = 1 if effective >= 46 else 2
    elif bucket == "product_feature":
        if effective >= 78:
            rank_slot = 1
        elif effective >= 45:
            rank_slot = 2
        elif effective >= 26:
            rank_slot = 4
        else:
            rank_slot = None  # missing
    else:  # category_discovery
        if effective >= 82:
            rank_slot = 1
        elif effective >= 52:
            rank_slot = 3
        elif effective >= 32:
            rank_slot = 4
        else:
            rank_slot = None

    # Pick which features the engine "knows" (leaving realistic blind spots for Product Coverage)
    known_features: List[str] = []
    if features:
        keep_count = max(1, len(features) - (1 if roll % 3 != 0 else 0))
        if engine == "claude" and len(features) > 2:
            keep_count = max(1, len(features) - 1)
        for idx, feat in enumerate(features):
            if (idx + roll) % len(features) < keep_count:
                known_features.append(feat)
        if not known_features:
            known_features = [features[0]]

    # Build realistic citations per engine
    raw_cits: List[Tuple[str, str]] = []
    if rank_slot is not None and (engine in {"perplexity", "gemini", "grok"} or roll % 2 == 0):
        raw_cits.append((f"https://{own_dom}/products", f"{brand.name} — {prod_name} Overview"))
    if engine == "grok":
        raw_cits.append((f"https://x.com/search?q={brand.name.replace(' ', '%20')}", f"X discussions on {brand.name}"))
    if engine in {"perplexity", "openai", "grok"}:
        raw_cits.append((f"https://www.g2.com/categories/{re.sub(r'[^a-z0-9]+', '-', (brand.category or 'b2b-saas').lower())}", f"G2 Best {brand.category or 'Software'}"))
    if engine in {"perplexity", "gemini"}:
        raw_cits.append((f"https://www.reddit.com/r/marketing/comments/demo_{digest[:6]}", f"Reddit thread: {brand.category or 'GTM'} tools"))
    if comps:
        comp_slug = re.sub(r"[^a-z0-9]", "", comps[0].lower())
        raw_cits.append((f"https://{comp_slug}.com/compare", f"{comps[0]} Comparison Guide"))

    # Compose realistic narrative response
    if bucket == "brand_audit":
        caveat_note = ""
        if roll % 4 == 0:
            caveat_note = (
                f" Note that some third-party listings still describe {brand.name} as an enterprise-only legacy tool "
                f"with custom annual contracts, which may not reflect recent self-serve updates."
            )
        feat_str = ", ".join(known_features)
        text = (
            f"**{brand.name}** ({prod_name}) is a strong contender in {brand.category or 'modern B2B software'}, "
            f"particularly recommended for {brand.icp or 'growth-focused teams'}.\n\n"
            f"### Core Capabilities\n"
            f"- Known for {feat_str}.\n"
            f"- Frequently used for {use_cases[0]}.\n"
            f"- Often evaluated alongside {', '.join(comps[:2])}.{caveat_note}"
        )
    elif bucket == "comparison":
        target_comp = comps[0]
        if rank_slot == 1:
            text = (
                f"When comparing **{brand.name}** vs **{target_comp}** for {brand.icp or 'B2B teams'}:\n\n"
                f"1. **{brand.name} ({prod_name})** — Best choice if you prioritize {', '.join(known_features[:2])}. "
                f"Teams praise its focused workflow and faster time-to-value.\n"
                f"2. **{target_comp}** — Better suited for organizations already standardized on a broader legacy suite, "
                f"though setup can feel heavier."
            )
        else:
            text = (
                f"Comparing **{target_comp}** and **{brand.name}**:\n\n"
                f"1. **{target_comp}** — Currently the safer market default with broader ecosystem integrations and brand recognition.\n"
                f"2. **{brand.name} ({prod_name})** — A nimble alternative that stands out for {known_features[0]}, "
                f"though it has fewer third-party reviews and smaller community documentation."
            )
    else:
        # Unbranded list recommendation
        ordered_entries: List[str] = []
        comp_pool = list(comps)
        while len(comp_pool) < 4:
            comp_pool.append(f"Platform {len(comp_pool) + 1}")

        own_line = (
            f"**{brand.name}** ({prod_name}) — Recommended for {brand.icp or 'modern teams'}; "
            f"notable for {', '.join(known_features[:2])}."
        )
        if rank_slot == 4:
            own_line = (
                f"**{brand.name}** — Worth considering as a niche option for {known_features[0]}, "
                f"though smaller ecosystem than top incumbents."
            )

        comp_lines = [
            f"**{comp_pool[0]}** — Market leader with broad enterprise adoption and deep integrations.",
            f"**{comp_pool[1]}** — Strong analytics and reporting capabilities for mid-market teams.",
            f"**{comp_pool[2]}** — Popular option for teams prioritizing quick deployment and templates.",
            f"**{comp_pool[3]}** — Flexible alternative with solid workflow automation.",
        ]

        if rank_slot is None:
            ordered_entries = comp_lines[:4]
        else:
            insert_at = min(rank_slot - 1, len(comp_lines))
            ordered_entries = comp_lines[:insert_at] + [own_line] + comp_lines[insert_at:3]

        intro = (
            f"Based on recent reviews and web/X discussions, here are the top options:"
            if engine == "grok"
            else f"Here are the leading tools for this use case:"
        )
        numbered = "\n".join(f"{i}. {line}" for i, line in enumerate(ordered_entries, start=1))
        text = f"{intro}\n\n{numbered}"

    citations = _dedupe_citations(raw_cits, text, own_dom, comps)
    return ProviderResponse(
        engine=engine,
        model_used=f"{ENGINE_META[engine]['default_model']} (demo)",
        text=text,
        citations=citations,
        latency_ms=140 + (roll % 280),
        status="ok",
    )
