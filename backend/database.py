from __future__ import annotations

import json
import os
import sqlite3
import uuid
from contextlib import contextmanager
from datetime import datetime, timedelta, timezone
from typing import Iterator, List, Optional, Tuple

from backend.models import (
    ALL_ENGINES,
    BrandCreate,
    BrandProfile,
    ProductInput,
    ScanListItem,
    ScanRecord,
)
from backend.prompt_engine import ensure_product_ids, generate_prompt_matrix
from backend.providers import run_demo_provider
from backend.reviews import build_demo_reviews, recompute_reputation_totals
from backend.scorer import build_scan_summary, score_response_deterministic

DATABASE_URL = os.getenv("DATABASE_URL", "").strip()
SQLITE_PATH = os.getenv("SQLITE_PATH", "./ai_brand_ranker.db").strip() or "./ai_brand_ranker.db"
IS_POSTGRES = DATABASE_URL.startswith("postgres://") or DATABASE_URL.startswith("postgresql://")


@contextmanager
def get_conn() -> Iterator[Tuple[object, str]]:
    """Yield (connection, placeholder) supporting zero-config SQLite or cloud PostgreSQL."""
    if IS_POSTGRES:
        import psycopg2  # type: ignore

        conn = psycopg2.connect(DATABASE_URL)
        try:
            yield conn, "%s"
            conn.commit()
        finally:
            conn.close()
    else:
        conn = sqlite3.connect(SQLITE_PATH)
        conn.row_factory = sqlite3.Row
        try:
            yield conn, "?"
            conn.commit()
        finally:
            conn.close()


def init_db() -> None:
    with get_conn() as (conn, _):
        cur = conn.cursor()  # type: ignore[attr-defined]
        cur.execute(
            """
            CREATE TABLE IF NOT EXISTS brands (
                id TEXT PRIMARY KEY,
                external_id TEXT UNIQUE,
                name TEXT NOT NULL,
                payload_json TEXT NOT NULL,
                created_at TEXT NOT NULL,
                updated_at TEXT NOT NULL
            )
            """
        )
        cur.execute(
            """
            CREATE TABLE IF NOT EXISTS scans (
                id TEXT PRIMARY KEY,
                brand_id TEXT NOT NULL,
                brand_name TEXT NOT NULL,
                mode TEXT NOT NULL,
                engines_json TEXT NOT NULL,
                samples_per_prompt INTEGER NOT NULL DEFAULT 1,
                summary_json TEXT NOT NULL,
                results_json TEXT NOT NULL,
                created_at TEXT NOT NULL
            )
            """
        )
        cur.execute(
            "CREATE INDEX IF NOT EXISTS idx_scans_brand_created ON scans (brand_id, created_at DESC)"
        )
    seed_demo_data_if_empty()


def _now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


def _normalize_brand_create(data: BrandCreate) -> BrandCreate:
    products = ensure_product_ids(data.products)
    normalized = data.model_copy(update={"products": products})
    if not normalized.prompts:
        normalized = normalized.model_copy(update={"prompts": generate_prompt_matrix(normalized)})
    if normalized.reviews is not None:
        normalized = normalized.model_copy(
            update={"reviews": recompute_reputation_totals(normalized.reviews, normalized.name)}
        )
    return normalized


def list_brands() -> List[BrandProfile]:
    with get_conn() as (conn, _):
        cur = conn.cursor()  # type: ignore[attr-defined]
        cur.execute("SELECT payload_json FROM brands ORDER BY updated_at DESC")
        rows = cur.fetchall()
    return [BrandProfile.model_validate_json(row[0]) for row in rows]


def get_brand(brand_id: str) -> Optional[BrandProfile]:
    with get_conn() as (conn, ph):
        cur = conn.cursor()  # type: ignore[attr-defined]
        cur.execute(f"SELECT payload_json FROM brands WHERE id = {ph}", (brand_id,))
        row = cur.fetchone()
    return BrandProfile.model_validate_json(row[0]) if row else None


def get_brand_by_external_id(external_id: str) -> Optional[BrandProfile]:
    with get_conn() as (conn, ph):
        cur = conn.cursor()  # type: ignore[attr-defined]
        cur.execute(f"SELECT payload_json FROM brands WHERE external_id = {ph}", (external_id,))
        row = cur.fetchone()
    return BrandProfile.model_validate_json(row[0]) if row else None


def create_brand(data: BrandCreate) -> BrandProfile:
    normalized = _normalize_brand_create(data)
    now = _now_iso()
    profile = BrandProfile(
        id=f"brd_{uuid.uuid4().hex[:10]}",
        created_at=now,
        updated_at=now,
        **normalized.model_dump(),
    )
    with get_conn() as (conn, ph):
        cur = conn.cursor()  # type: ignore[attr-defined]
        cur.execute(
            f"""
            INSERT INTO brands (id, external_id, name, payload_json, created_at, updated_at)
            VALUES ({ph}, {ph}, {ph}, {ph}, {ph}, {ph})
            """,
            (
                profile.id,
                profile.external_id,
                profile.name,
                profile.model_dump_json(),
                profile.created_at,
                profile.updated_at,
            ),
        )
    return profile


def update_brand(brand_id: str, data: BrandCreate) -> Optional[BrandProfile]:
    existing = get_brand(brand_id)
    if not existing:
        return None
    normalized = _normalize_brand_create(data)
    profile = BrandProfile(
        id=existing.id,
        created_at=existing.created_at,
        updated_at=_now_iso(),
        **normalized.model_dump(),
    )
    with get_conn() as (conn, ph):
        cur = conn.cursor()  # type: ignore[attr-defined]
        cur.execute(
            f"""
            UPDATE brands
            SET external_id = {ph}, name = {ph}, payload_json = {ph}, updated_at = {ph}
            WHERE id = {ph}
            """,
            (
                profile.external_id,
                profile.name,
                profile.model_dump_json(),
                profile.updated_at,
                brand_id,
            ),
        )
    return profile


def delete_brand(brand_id: str) -> bool:
    with get_conn() as (conn, ph):
        cur = conn.cursor()  # type: ignore[attr-defined]
        cur.execute(f"DELETE FROM scans WHERE brand_id = {ph}", (brand_id,))
        cur.execute(f"DELETE FROM brands WHERE id = {ph}", (brand_id,))
        return cur.rowcount > 0


def save_scan(scan: ScanRecord) -> ScanRecord:
    with get_conn() as (conn, ph):
        cur = conn.cursor()  # type: ignore[attr-defined]
        cur.execute(
            f"""
            INSERT INTO scans (
                id, brand_id, brand_name, mode, engines_json,
                samples_per_prompt, summary_json, results_json, created_at
            )
            VALUES ({ph}, {ph}, {ph}, {ph}, {ph}, {ph}, {ph}, {ph}, {ph})
            """,
            (
                scan.id,
                scan.brand_id,
                scan.brand_name,
                scan.mode,
                json.dumps(scan.engines),
                scan.samples_per_prompt,
                scan.summary.model_dump_json(),
                json.dumps([r.model_dump() for r in scan.results]),
                scan.created_at,
            ),
        )
    return scan


def list_scans(brand_id: Optional[str] = None, limit: int = 30) -> List[ScanListItem]:
    with get_conn() as (conn, ph):
        cur = conn.cursor()  # type: ignore[attr-defined]
        if brand_id:
            cur.execute(
                f"""
                SELECT id, brand_id, brand_name, mode, engines_json, samples_per_prompt, summary_json, created_at
                FROM scans WHERE brand_id = {ph}
                ORDER BY created_at DESC LIMIT {ph}
                """,
                (brand_id, limit),
            )
        else:
            cur.execute(
                f"""
                SELECT id, brand_id, brand_name, mode, engines_json, samples_per_prompt, summary_json, created_at
                FROM scans
                ORDER BY created_at DESC LIMIT {ph}
                """,
                (limit,),
            )
        rows = cur.fetchall()
    return [
        ScanListItem(
            id=r[0],
            brand_id=r[1],
            brand_name=r[2],
            mode=r[3],
            engines=json.loads(r[4]),
            samples_per_prompt=r[5],
            summary=json.loads(r[6]),
            created_at=r[7],
        )
        for r in rows
    ]


def get_scan(scan_id: str) -> Optional[ScanRecord]:
    with get_conn() as (conn, ph):
        cur = conn.cursor()  # type: ignore[attr-defined]
        cur.execute(
            f"""
            SELECT id, brand_id, brand_name, mode, engines_json, samples_per_prompt,
                   summary_json, results_json, created_at
            FROM scans WHERE id = {ph}
            """,
            (scan_id,),
        )
        r = cur.fetchone()
    if not r:
        return None
    return ScanRecord(
        id=r[0],
        brand_id=r[1],
        brand_name=r[2],
        mode=r[3],
        engines=json.loads(r[4]),
        samples_per_prompt=r[5],
        summary=json.loads(r[6]),
        results=json.loads(r[7]),
        created_at=r[8],
    )


def seed_demo_data_if_empty() -> None:
    """Seed one realistic example brand + 3 historical trend scans on first boot."""
    if list_brands():
        return

    sample_brand = create_brand(
        BrandCreate(
            external_id="demo_pulseflow_gtm",
            name="PulseFlow",
            aliases=["PulseFlow GTM", "PulseFlow.io"],
            domain="pulseflow.io",
            category="B2B GTM & Revenue Planning",
            icp="Mid-market B2B SaaS growth & RevOps teams",
            positioning="Unified bowtie GTM campaign planning, bottom-up revenue forecasting, and B2B prospect intelligence.",
            region="Global",
            competitors=["HubSpot", "6sense", "Clari", "ZoomInfo"],
            seed_keywords=[
                "B2B GTM campaign planner",
                "bowtie revenue forecasting software",
                "B2B prospect intelligence",
            ],
            products=[
                ProductInput(
                    id="prod_bowtie",
                    name="Bowtie GTM Planner",
                    summary="End-to-end bowtie funnel campaign builder and bottom-up revenue forecast engine",
                    problems_solved=[
                        "bottom-up revenue forecasting",
                        "aligning marketing spend to pipeline targets",
                    ],
                    key_features=[
                        "bowtie funnel modeling",
                        "bottom-up revenue forecast",
                        "campaign ROI attribution",
                        "CRM pipeline sync",
                    ],
                    use_cases=["SaaS annual GTM planning", "quarterly demand gen forecasting"],
                    target_buyers=["VP Marketing", "Head of Growth", "RevOps Lead"],
                    pricing_model="Freemium + Team tier",
                    differentiators=["Native bowtie lifecycle metrics", "Scenario sensitivity modeling"],
                ),
                ProductInput(
                    id="prod_prospect",
                    name="Signal Prospect Finder",
                    summary="Firmographic company search and role discovery tool for B2B outbound teams",
                    problems_solved=[
                        "finding ICP accounts by SIC and headcount",
                        "identifying buying committee job titles",
                    ],
                    key_features=[
                        "multi-region firmographic filtering",
                        "revenue and headcount brackets",
                        "buying committee role discovery",
                        "CSV contact enrichment",
                    ],
                    use_cases=["outbound territory building", "ABM target account lists"],
                    target_buyers=["SDR Manager", "Growth Marketer", "Sales Ops"],
                    pricing_model="Transparent seat pricing",
                    differentiators=["Open firmographic coverage", "Instant role search"],
                ),
            ],
        )
    )

    # Seed realistic G2 / Capterra / Trustpilot review footprint for PulseFlow
    demo_reviews = build_demo_reviews(sample_brand)
    updated_sample = update_brand(
        sample_brand.id,
        BrandCreate(
            external_id=sample_brand.external_id,
            name=sample_brand.name,
            aliases=sample_brand.aliases,
            domain=sample_brand.domain,
            category=sample_brand.category,
            icp=sample_brand.icp,
            positioning=sample_brand.positioning,
            region=sample_brand.region,
            competitors=sample_brand.competitors,
            seed_keywords=sample_brand.seed_keywords,
            products=sample_brand.products,
            prompts=sample_brand.prompts,
            reviews=demo_reviews,
        ),
    )
    if updated_sample:
        sample_brand = updated_sample

    # Seed 3 snapshots over the past 3 weeks so History & Trends renders immediately
    prod_map = {p.id: p for p in sample_brand.products}
    now = datetime.now(timezone.utc)
    for days_ago, salt in [(21, "week1"), (10, "week2"), (0, "current")]:
        cells = []
        for prm in sample_brand.prompts:
            if not prm.enabled:
                continue
            prod = prod_map.get(prm.product_id) if prm.product_id else None
            for eng in ALL_ENGINES:
                resp = run_demo_provider(eng, sample_brand, prm, product=prod, seed_salt=salt)
                cells.append(score_response_deterministic(sample_brand, prm, resp, product=prod))
        summary = build_scan_summary(sample_brand, cells, list(ALL_ENGINES))
        save_scan(
            ScanRecord(
                id=f"scn_{uuid.uuid4().hex[:10]}",
                brand_id=sample_brand.id,
                brand_name=sample_brand.name,
                mode="demo",
                engines=list(ALL_ENGINES),
                samples_per_prompt=1,
                created_at=(now - timedelta(days=days_ago)).isoformat(),
                summary=summary,
                results=cells,
            )
        )
