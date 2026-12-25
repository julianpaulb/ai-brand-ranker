from __future__ import annotations

import json
import re
from datetime import datetime, timezone
from typing import Dict, List

import httpx

from backend.models import BotAuditResult, BotRuleStatus
from backend.providers import normalize_domain

AI_BOTS = [
    ("GPTBot", "OpenAI (Training)"),
    ("OAI-SearchBot", "OpenAI (ChatGPT Search)"),
    ("PerplexityBot", "Perplexity"),
    ("ClaudeBot", "Anthropic Claude"),
    ("Google-Extended", "Google Gemini"),
    ("GrokBot", "xAI Grok"),
]


def _parse_robots_for_bots(robots_txt: str) -> List[BotRuleStatus]:
    """Parse robots.txt user-agent sections for major AI crawlers."""
    sections: Dict[str, List[str]] = {}
    current_agents: List[str] = []

    for raw_line in robots_txt.splitlines():
        line = raw_line.split("#", 1)[0].strip()
        if not line or ":" not in line:
            continue
        key, val = [part.strip() for part in line.split(":", 1)]
        low_key = key.lower()
        if low_key == "user-agent":
            if current_agents and sections.get(current_agents[-1]) is not None:
                # Starting a new block if rules were already seen
                if any(sections.get(a) for a in current_agents):
                    current_agents = []
            agent = val.lower()
            current_agents.append(agent)
            sections.setdefault(agent, [])
        elif low_key in {"allow", "disallow"} and current_agents:
            for agent in current_agents:
                sections.setdefault(agent, []).append(f"{low_key}:{val}")

    wildcard_rules = sections.get("*", [])
    results: List[BotRuleStatus] = []

    for bot_name, provider in AI_BOTS:
        rules = sections.get(bot_name.lower())
        used_wildcard = False
        if rules is None:
            rules = wildcard_rules
            used_wildcard = True

        disallowed_root = any(r == "disallow:/" for r in rules)
        allowed_root = any(r == "allow:/" for r in rules)

        if disallowed_root and not allowed_root:
            status = "disallowed"
            detail = "Blocked via User-agent: *" if used_wildcard else f"Explicitly blocked for {bot_name}"
        elif rules and not used_wildcard:
            status = "allowed"
            detail = f"Explicitly permitted ({', '.join(rules[:2])})"
        elif used_wildcard and rules:
            status = "allowed"
            detail = "Permitted under default User-agent: * rules"
        else:
            status = "unspecified"
            detail = "No explicit rule (allowed by default)"

        results.append(
            BotRuleStatus(
                bot=bot_name,
                provider=provider,
                status=status,  # type: ignore[arg-type]
                detail=detail,
            )
        )
    return results


async def run_bot_audit(raw_domain: str) -> BotAuditResult:
    domain = normalize_domain(raw_domain)
    now_iso = datetime.now(timezone.utc).isoformat()
    base_url = f"https://{domain}"

    robots_found = False
    robots_text = ""
    llms_found = False
    llms_preview = ""
    json_ld_types: List[str] = []

    headers = {"User-Agent": "AIBrandRankerAudit/1.0 (+https://github.com/julianpaulb/ai-brand-ranker)"}

    async with httpx.AsyncClient(timeout=12.0, follow_redirects=True, headers=headers) as client:
        # 1. robots.txt
        try:
            r = await client.get(f"{base_url}/robots.txt")
            if r.status_code == 200 and "text" in r.headers.get("content-type", "text").lower():
                robots_found = True
                robots_text = r.text[:20000]
        except Exception:
            pass

        # 2. llms.txt
        try:
            r = await client.get(f"{base_url}/llms.txt")
            if r.status_code == 200 and len(r.text.strip()) > 10 and "<html" not in r.text[:200].lower():
                llms_found = True
                llms_preview = r.text.strip()[:500]
        except Exception:
            pass

        # 3. Homepage JSON-LD schema
        try:
            r = await client.get(base_url)
            if r.status_code == 200:
                scripts = re.findall(
                    r'<script[^>]+type=["\']application/ld\+json["\'][^>]*>(.*?)</script>',
                    r.text,
                    flags=re.IGNORECASE | re.DOTALL,
                )
                found_types = set()
                for block in scripts[:10]:
                    try:
                        parsed = json.loads(block.strip())
                        items = parsed if isinstance(parsed, list) else [parsed]
                        for item in items:
                            if isinstance(item, dict):
                                t = item.get("@type")
                                if isinstance(t, str):
                                    found_types.add(t)
                                elif isinstance(t, list):
                                    found_types.update(str(x) for x in t)
                                for node in item.get("@graph", []) or []:
                                    if isinstance(node, dict) and node.get("@type"):
                                        nt = node["@type"]
                                        if isinstance(nt, str):
                                            found_types.add(nt)
                    except Exception:
                        continue
                json_ld_types = sorted(found_types)
        except Exception:
            pass

    bot_rules = _parse_robots_for_bots(robots_text) if robots_found else [
        BotRuleStatus(bot=b, provider=p, status="unspecified", detail="No robots.txt found (crawlers allowed by default)")
        for b, p in AI_BOTS
    ]

    allowed_bots = sum(1 for b in bot_rules if b.status != "disallowed")
    score = int(round((allowed_bots / len(AI_BOTS)) * 55))
    if llms_found:
        score += 20
    if any(t in {"Organization", "Product", "SoftwareApplication", "FAQPage"} for t in json_ld_types):
        score += 25
    elif json_ld_types:
        score += 12

    recommendations: List[str] = []
    blocked = [b.bot for b in bot_rules if b.status == "disallowed"]
    if blocked:
        recommendations.append(
            f"Unblock AI search crawlers ({', '.join(blocked)}) in robots.txt if you want live citations."
        )
    if not llms_found:
        recommendations.append(
            f"Publish an /llms.txt file on {domain} summarizing your brand, products, pricing, and key documentation URLs."
        )
    if not any(t in {"Organization", "Product", "SoftwareApplication"} for t in json_ld_types):
        recommendations.append(
            "Add JSON-LD structured data (Organization, Product/SoftwareApplication, FAQPage) to your homepage and product pages."
        )
    if not recommendations:
        recommendations.append("Strong technical AI crawler readiness — focus on third-party citations (G2, Reddit, X, editorial reviews).")

    return BotAuditResult(
        domain=domain,
        checked_at=now_iso,
        robots_txt_found=robots_found,
        llms_txt_found=llms_found,
        llms_txt_preview=llms_preview,
        json_ld_types=json_ld_types,
        bot_rules=bot_rules,
        readiness_score=min(100, score),
        recommendations=recommendations,
    )
