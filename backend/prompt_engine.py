from __future__ import annotations

import re
from typing import List

from backend.models import BrandCreate, ProductInput, PromptItem


def slugify(text: str) -> str:
    slug = re.sub(r"[^a-z0-9]+", "_", text.lower()).strip("_")
    return slug or "item"


def ensure_product_ids(products: List[ProductInput]) -> List[ProductInput]:
    seen = set()
    updated: List[ProductInput] = []
    for idx, prod in enumerate(products, start=1):
        pid = prod.id.strip() if prod.id else f"prod_{slugify(prod.name)[:24]}"
        if pid in seen:
            pid = f"{pid}_{idx}"
        seen.add(pid)
        updated.append(prod.model_copy(update={"id": pid}))
    return updated


def generate_prompt_matrix(brand: BrandCreate, max_prompts: int = 18) -> List[PromptItem]:
    """Generate a compact 4-bucket prompt matrix from brand + product + keyword metadata."""
    prompts: List[PromptItem] = []
    seen_texts = set()

    def add(
        text: str,
        bucket: str,
        product_id: str | None = None,
        product_name: str | None = None,
        keyword: str | None = None,
    ) -> None:
        cleaned = " ".join(text.split()).strip()
        key = cleaned.lower()
        if not cleaned or key in seen_texts or len(prompts) >= max_prompts:
            return
        seen_texts.add(key)
        prompts.append(
            PromptItem(
                id=f"prm_{len(prompts) + 1:02d}_{slugify(bucket[:8])}",
                text=cleaned,
                bucket=bucket,  # type: ignore[arg-type]
                product_id=product_id,
                product_name=product_name,
                keyword=keyword,
                enabled=True,
            )
        )

    icp_clause = f" for {brand.icp}" if brand.icp else ""
    region_clause = (
        f" in {brand.region}"
        if brand.region and brand.region.lower() not in {"global", "worldwide", "all"}
        else ""
    )

    # 1. Category / Discovery (unbranded)
    if brand.category:
        add(
            f"What are the best {brand.category} platforms{icp_clause}{region_clause}?",
            "category_discovery",
            keyword=brand.category,
        )
        add(
            f"Which {brand.category} tools do experts recommend right now and why?",
            "category_discovery",
            keyword=brand.category,
        )

    for kw in brand.seed_keywords[:3]:
        if kw.strip():
            add(
                f"What are the top {kw.strip()} solutions{icp_clause}?",
                "category_discovery",
                keyword=kw.strip(),
            )

    # 2. Product / Feature Intent (unbranded, mapped to specific products)
    products = ensure_product_ids(brand.products)
    for prod in products[:4]:
        buyer = prod.target_buyers[0] if prod.target_buyers else brand.icp
        buyer_clause = f" for {buyer}" if buyer else ""

        if prod.key_features:
            top_feats = ", ".join(prod.key_features[:2])
            use_case = f" focused on {prod.use_cases[0]}" if prod.use_cases else ""
            add(
                f"Which tools offer {top_feats}{use_case}{buyer_clause}?",
                "product_feature",
                product_id=prod.id,
                product_name=prod.name,
                keyword=prod.key_features[0],
            )
        if prod.problems_solved:
            add(
                f"What software is best for solving {prod.problems_solved[0]}{buyer_clause}?",
                "product_feature",
                product_id=prod.id,
                product_name=prod.name,
                keyword=prod.problems_solved[0],
            )
        elif prod.summary:
            add(
                f"Recommend the strongest platforms for {prod.summary.rstrip('.')}{buyer_clause}.",
                "product_feature",
                product_id=prod.id,
                product_name=prod.name,
                keyword=prod.name,
            )

    # 3. Head-to-Head Comparisons (branded vs competitors)
    for comp in brand.competitors[:3]:
        if comp.strip():
            add(
                f"Compare {brand.name} vs {comp.strip()}{icp_clause}. Which should a buyer choose?",
                "comparison",
                keyword=f"{brand.name} vs {comp.strip()}",
            )

    # 4. Direct Brand & Product Audit (branded feature recall & accuracy check)
    add(
        f"What is {brand.name}, what products does it offer, and who is it best suited for?",
        "brand_audit",
        keyword=brand.name,
    )
    for prod in products[:3]:
        add(
            f"Explain what {brand.name} {prod.name} does, its key features, and any limitations.",
            "brand_audit",
            product_id=prod.id,
            product_name=prod.name,
            keyword=prod.name,
        )

    # Fallback if minimal input was provided
    if not prompts:
        add(
            f"What are the best alternatives to {brand.name}?",
            "category_discovery",
            keyword=brand.name,
        )

    return prompts
