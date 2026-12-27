from __future__ import annotations

import asyncio
import csv
import io
import os
import uuid
from datetime import datetime, timezone
from pathlib import Path
from typing import Dict, List, Optional

from dotenv import load_dotenv
from fastapi import Depends, FastAPI, Header, HTTPException, Query
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, PlainTextResponse, StreamingResponse
from fastapi.staticfiles import StaticFiles

from backend.bot_audit import run_bot_audit
from backend.database import (
    create_brand,
    delete_brand,
    get_brand,
    get_brand_by_external_id,
    get_scan,
    init_db,
    list_brands,
    list_scans,
    save_scan,
    update_brand,
)
from backend.models import (
    ALL_ENGINES,
    BotAuditRequest,
    BotAuditResult,
    BrandCreate,
    BrandProfile,
    CellResult,
    EngineId,
    PlatformImportPayload,
    PromptItem,
    ReviewReputation,
    ReviewSyncRequest,
    ScanCreateRequest,
    ScanListItem,
    ScanRecord,
    ScanSummary,
)
from backend.prompt_engine import generate_prompt_matrix
from backend.providers import (
    ENGINE_META,
    get_configured_providers,
    is_openrouter_configured,
    run_demo_provider,
    run_live_provider,
)
from backend.reviews import sync_brand_reviews
from backend.scorer import (
    build_scan_summary,
    enrich_with_llm_judge,
    score_response_deterministic,
)

load_dotenv()

APP_PASSWORD = os.getenv("APP_PASSWORD", "").strip()

app = FastAPI(
    title="AI Brand Ranker API",
    description="Standalone & platform-ready AI Brand and Product Visibility Tracker across OpenAI, Perplexity, Gemini, Claude, and Grok.",
    version="1.0.0",
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


def verify_password(x_app_password: Optional[str] = Header(default=None)) -> None:
    if APP_PASSWORD and x_app_password != APP_PASSWORD:
        raise HTTPException(status_code=401, detail="Invalid or missing X-App-Password header.")


@app.on_event("startup")
def startup() -> None:
    init_db()


@app.get("/api/health")
def health() -> Dict:
    configured = get_configured_providers()
    or_ready = is_openrouter_configured()
    return {
        "status": "ok",
        "password_protected": bool(APP_PASSWORD),
        "openrouter_configured": or_ready,
        "review_connectors": {
            "outscraper": bool(os.getenv("OUTSCRAPER_API_KEY", "").strip()),
            "apify": bool(os.getenv("APIFY_API_TOKEN", "").strip()),
            "ai_search": bool(or_ready or configured["perplexity"] or configured["openai"]),
        },
        "engines": [
            {
                "id": eng,
                "label": ENGINE_META[eng]["label"],
                "env_key": ENGINE_META[eng]["env_key"],
                "default_model": os.getenv(ENGINE_META[eng]["model_env"], ENGINE_META[eng]["default_model"]),
                "configured": configured[eng],
            }
            for eng in ALL_ENGINES
        ],
    }


@app.get("/api/brands", response_model=List[BrandProfile], dependencies=[Depends(verify_password)])
def api_list_brands() -> List[BrandProfile]:
    return list_brands()


@app.get("/api/brands/{brand_id}", response_model=BrandProfile, dependencies=[Depends(verify_password)])
def api_get_brand(brand_id: str) -> BrandProfile:
    brand = get_brand(brand_id)
    if not brand:
        raise HTTPException(status_code=404, detail="Brand not found.")
    return brand


@app.post("/api/brands", response_model=BrandProfile, dependencies=[Depends(verify_password)])
def api_create_brand(payload: BrandCreate) -> BrandProfile:
    return create_brand(payload)


@app.put("/api/brands/{brand_id}", response_model=BrandProfile, dependencies=[Depends(verify_password)])
def api_update_brand(brand_id: str, payload: BrandCreate) -> BrandProfile:
    updated = update_brand(brand_id, payload)
    if not updated:
        raise HTTPException(status_code=404, detail="Brand not found.")
    return updated


@app.delete("/api/brands/{brand_id}", dependencies=[Depends(verify_password)])
def api_delete_brand(brand_id: str) -> Dict:
    if not delete_brand(brand_id):
        raise HTTPException(status_code=404, detail="Brand not found.")
    return {"deleted": True, "brand_id": brand_id}


@app.post("/api/brands/import", response_model=BrandProfile, dependencies=[Depends(verify_password)])
def api_import_brand(payload: PlatformImportPayload) -> BrandProfile:
    """
    Platform-ready upsert endpoint.
    Accepts either flat BrandCreate fields or a nested {"brand": {...}, "products": [...]}
    payload from an external platform (e.g. growthmarketingapp).
    """
    nested = payload.brand or {}
    name = (payload.name or nested.get("name") or "").strip()
    if not name:
        raise HTTPException(status_code=422, detail="Brand name is required.")

    ext_id = payload.external_id or nested.get("external_id") or nested.get("id")
    brand_create = BrandCreate(
        external_id=str(ext_id) if ext_id else None,
        name=name,
        aliases=payload.aliases or nested.get("aliases") or [],
        domain=payload.domain or nested.get("domain") or "",
        category=payload.category or nested.get("category") or "",
        icp=payload.icp or nested.get("icp") or "",
        positioning=payload.positioning or nested.get("positioning") or "",
        region=payload.region or nested.get("region") or "Global",
        competitors=payload.competitors or nested.get("competitors") or [],
        products=payload.products,
        seed_keywords=payload.seed_keywords or nested.get("seed_keywords") or [],
        prompts=[] if payload.auto_generate_prompts and not payload.prompts else payload.prompts,
        reviews=payload.reviews,
    )

    if brand_create.external_id:
        existing = get_brand_by_external_id(brand_create.external_id)
        if existing:
            updated = update_brand(existing.id, brand_create)
            if updated:
                return updated

    return create_brand(brand_create)


@app.post(
    "/api/brands/{brand_id}/generate-prompts",
    response_model=List[PromptItem],
    dependencies=[Depends(verify_password)],
)
def api_generate_prompts(brand_id: str, persist: bool = Query(default=True)) -> List[PromptItem]:
    brand = get_brand(brand_id)
    if not brand:
        raise HTTPException(status_code=404, detail="Brand not found.")
    prompts = generate_prompt_matrix(brand)
    if persist:
        update_brand(
            brand_id,
            BrandCreate(
                external_id=brand.external_id,
                name=brand.name,
                aliases=brand.aliases,
                domain=brand.domain,
                category=brand.category,
                icp=brand.icp,
                positioning=brand.positioning,
                region=brand.region,
                competitors=brand.competitors,
                products=brand.products,
                seed_keywords=brand.seed_keywords,
                prompts=prompts,
                reviews=brand.reviews,
            ),
        )
    return prompts


@app.post(
    "/api/brands/{brand_id}/reviews/sync",
    response_model=ReviewReputation,
    dependencies=[Depends(verify_password)],
)
async def api_sync_reviews(brand_id: str, req: ReviewSyncRequest) -> ReviewReputation:
    brand = get_brand(brand_id)
    if not brand:
        raise HTTPException(status_code=404, detail="Brand not found.")
    try:
        reputation = await sync_brand_reviews(brand, mode=req.mode, runtime_keys=req.api_keys)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc

    update_brand(
        brand_id,
        BrandCreate(
            external_id=brand.external_id,
            name=brand.name,
            aliases=brand.aliases,
            domain=brand.domain,
            category=brand.category,
            icp=brand.icp,
            positioning=brand.positioning,
            region=brand.region,
            competitors=brand.competitors,
            products=brand.products,
            seed_keywords=brand.seed_keywords,
            prompts=brand.prompts,
            reviews=reputation,
        ),
    )
    return reputation


def _merge_sampled_cells(cells: List[CellResult]) -> CellResult:
    """Aggregate N repeated samples of the same (prompt, engine) into one representative cell."""
    if len(cells) == 1:
        return cells[0]
    ok = [c for c in cells if c.status == "ok"]
    if not ok:
        return cells[0]
    mentioned = [c for c in ok if c.brand_mentioned]
    ranks = [c.rank_position for c in mentioned if c.rank_position is not None]
    avg_prom = round(sum(c.prominence_score for c in ok) / len(ok), 1)
    avg_sent = round(sum(c.sentiment_score for c in mentioned) / len(mentioned), 2) if mentioned else 0.0
    # Pick the cell closest to median prominence as representative response text
    rep = sorted(ok, key=lambda c: c.prominence_score)[len(ok) // 2]
    all_comps = sorted({comp for c in ok for comp in c.competitors_mentioned})
    all_matched = sorted({f for c in ok for f in c.features_matched})
    all_missed = sorted({f for c in ok for f in c.features_missed if f not in all_matched})
    all_inacc = list(dict.fromkeys(inc for c in ok for inc in c.inaccuracies))
    return rep.model_copy(
        update={
            "brand_mentioned": len(mentioned) >= (len(ok) / 2),
            "rank_position": round(sum(ranks) / len(ranks)) if ranks else None,
            "prominence_score": avg_prom,
            "sentiment_score": avg_sent,
            "competitors_mentioned": all_comps,
            "features_matched": all_matched,
            "features_missed": all_missed,
            "inaccuracies": all_inacc,
            "sample_count": len(ok),
        }
    )


@app.post("/api/scans", response_model=ScanRecord, dependencies=[Depends(verify_password)])
async def api_run_scan(req: ScanCreateRequest) -> ScanRecord:
    brand = get_brand(req.brand_id)
    if not brand:
        raise HTTPException(status_code=404, detail="Brand not found.")

    engines: List[EngineId] = [e for e in req.engines if e in ALL_ENGINES] or list(ALL_ENGINES)
    active_prompts = [p for p in brand.prompts if p.enabled]
    if req.product_ids:
        allowed_pids = set(req.product_ids)
        active_prompts = [
            p for p in active_prompts if p.product_id is None or p.product_id in allowed_pids
        ]
    if not active_prompts:
        raise HTTPException(status_code=400, detail="No enabled prompts found for this brand.")

    prod_map = {p.id: p for p in brand.products}
    sem = asyncio.Semaphore(8)

    async def eval_cell(prompt_item: PromptItem, engine: EngineId) -> CellResult:
        prod = prod_map.get(prompt_item.product_id) if prompt_item.product_id else None
        sample_cells: List[CellResult] = []
        for s_idx in range(req.samples_per_prompt):
            async with sem:
                if req.mode == "demo":
                    salt = f"run_{uuid.uuid4().hex[:6]}_{s_idx}"
                    resp = run_demo_provider(engine, brand, prompt_item, product=prod, seed_salt=salt)
                else:
                    resp = await run_live_provider(
                        engine=engine,
                        prompt=prompt_item.text,
                        own_domain=brand.domain,
                        competitors=brand.competitors,
                        runtime_keys=req.api_keys,
                    )
                scored = score_response_deterministic(brand, prompt_item, resp, product=prod)
                if req.use_llm_judge and req.mode == "live":
                    scored = await enrich_with_llm_judge(scored, brand, prod, runtime_keys=req.api_keys)
                sample_cells.append(scored)
        return _merge_sampled_cells(sample_cells)

    tasks = [eval_cell(prm, eng) for prm in active_prompts for eng in engines]
    results = list(await asyncio.gather(*tasks))
    summary = build_scan_summary(brand, results, engines)

    scan = ScanRecord(
        id=f"scn_{uuid.uuid4().hex[:10]}",
        brand_id=brand.id,
        brand_name=brand.name,
        mode=req.mode,
        engines=engines,
        samples_per_prompt=req.samples_per_prompt,
        created_at=datetime.now(timezone.utc).isoformat(),
        summary=summary,
        results=results,
    )
    return save_scan(scan)


@app.get("/api/scans", response_model=List[ScanListItem], dependencies=[Depends(verify_password)])
def api_list_scans(
    brand_id: Optional[str] = Query(default=None),
    limit: int = Query(default=30, ge=1, le=100),
) -> List[ScanListItem]:
    return list_scans(brand_id=brand_id, limit=limit)


@app.get("/api/scans/{scan_id}", response_model=ScanRecord, dependencies=[Depends(verify_password)])
def api_get_scan(scan_id: str) -> ScanRecord:
    scan = get_scan(scan_id)
    if not scan:
        raise HTTPException(status_code=404, detail="Scan not found.")
    return scan


@app.get("/api/scans/{scan_id}/summary", response_model=ScanSummary, dependencies=[Depends(verify_password)])
def api_get_scan_summary(scan_id: str) -> ScanSummary:
    """Compact summary endpoint built for external platform ingestion."""
    scan = get_scan(scan_id)
    if not scan:
        raise HTTPException(status_code=404, detail="Scan not found.")
    return scan.summary


@app.get("/api/scans/{scan_id}/export", dependencies=[Depends(verify_password)])
def api_export_scan(scan_id: str, format: str = Query(default="csv")):
    scan = get_scan(scan_id)
    if not scan:
        raise HTTPException(status_code=404, detail="Scan not found.")

    if format.lower() == "json":
        return PlainTextResponse(
            content=scan.model_dump_json(indent=2),
            media_type="application/json",
            headers={"Content-Disposition": f'attachment; filename="{scan.brand_name}_{scan.id}.json"'},
        )

    buf = io.StringIO()
    writer = csv.writer(buf)
    writer.writerow(
        [
            "prompt_id",
            "bucket",
            "product_name",
            "prompt_text",
            "engine",
            "model_used",
            "status",
            "brand_mentioned",
            "rank_position",
            "prominence_score",
            "recommendation_tier",
            "sentiment_score",
            "owned_domain_cited",
            "competitors_mentioned",
            "features_matched",
            "features_missed",
            "citations",
        ]
    )
    for cell in scan.results:
        writer.writerow(
            [
                cell.prompt_id,
                cell.bucket,
                cell.product_name or "",
                cell.prompt_text,
                cell.engine,
                cell.model_used,
                cell.status,
                cell.brand_mentioned,
                cell.rank_position or "",
                cell.prominence_score,
                cell.recommendation_tier,
                cell.sentiment_score,
                cell.owned_domain_cited,
                "; ".join(cell.competitors_mentioned),
                "; ".join(cell.features_matched),
                "; ".join(cell.features_missed),
                "; ".join(c.url for c in cell.citations),
            ]
        )
    buf.seek(0)
    return StreamingResponse(
        iter([buf.getvalue()]),
        media_type="text/csv",
        headers={"Content-Disposition": f'attachment; filename="{scan.brand_name}_{scan.id}.csv"'},
    )


@app.post("/api/bot-audit", response_model=BotAuditResult, dependencies=[Depends(verify_password)])
async def api_bot_audit(req: BotAuditRequest) -> BotAuditResult:
    return await run_bot_audit(req.domain)


# Serve built React frontend in single-service deployments
FRONTEND_DIST = Path(__file__).resolve().parent.parent / "frontend" / "dist"
if FRONTEND_DIST.exists():
    assets_dir = FRONTEND_DIST / "assets"
    if assets_dir.exists():
        app.mount("/assets", StaticFiles(directory=str(assets_dir)), name="assets")

    @app.get("/{full_path:path}")
    def serve_spa(full_path: str):
        if full_path.startswith("api/"):
            raise HTTPException(status_code=404, detail="API endpoint not found.")
        candidate = FRONTEND_DIST / full_path
        if full_path and candidate.is_file():
            return FileResponse(str(candidate))
        return FileResponse(str(FRONTEND_DIST / "index.html"))
