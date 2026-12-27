from __future__ import annotations

from typing import Dict, List, Literal, Optional
from pydantic import BaseModel, Field

EngineId = Literal["openai", "perplexity", "gemini", "claude", "grok"]
PromptBucket = Literal["category_discovery", "product_feature", "comparison", "brand_audit"]
ScanMode = Literal["demo", "live"]
RecommendationTier = Literal[
    "primary_pick",
    "recommended",
    "mentioned",
    "caveat",
    "absent",
]
CitationCategory = Literal["owned", "review_site", "community", "editorial", "competitor", "other"]
ReviewPlatform = Literal["g2", "capterra", "trustpilot"]
ReviewSource = Literal["manual", "outscraper", "apify", "ai_search", "demo"]


ALL_ENGINES: List[EngineId] = ["openai", "perplexity", "gemini", "claude", "grok"]


class PlatformReviewSnapshot(BaseModel):
    platform: ReviewPlatform
    rating: Optional[float] = Field(default=None, ge=0.0, le=5.0)
    review_count: int = Field(default=0, ge=0)
    profile_url: str = ""
    top_pros: List[str] = Field(default_factory=list)
    top_cons: List[str] = Field(default_factory=list)
    source: ReviewSource = "manual"
    updated_at: Optional[str] = None


class CompetitorReviewBenchmark(BaseModel):
    name: str
    is_own_brand: bool = False
    g2_rating: Optional[float] = None
    g2_reviews: int = 0
    capterra_rating: Optional[float] = None
    capterra_reviews: int = 0
    trustpilot_rating: Optional[float] = None
    trustpilot_reviews: int = 0
    weighted_avg_rating: Optional[float] = None
    total_reviews: int = 0


class ReviewReputation(BaseModel):
    platforms: List[PlatformReviewSnapshot] = Field(default_factory=list)
    competitor_benchmarks: List[CompetitorReviewBenchmark] = Field(default_factory=list)
    weighted_avg_rating: Optional[float] = None
    total_reviews: int = 0


class ReviewSyncRequest(BaseModel):
    mode: ScanMode = "demo"
    api_keys: Optional[Dict[str, str]] = None


class ProductInput(BaseModel):
    id: str = Field(default="", description="Stable product identifier (auto-generated if omitted)")
    name: str = Field(..., min_length=1)
    summary: str = ""
    problems_solved: List[str] = Field(default_factory=list)
    key_features: List[str] = Field(default_factory=list)
    use_cases: List[str] = Field(default_factory=list)
    target_buyers: List[str] = Field(default_factory=list)
    pricing_model: str = ""
    differentiators: List[str] = Field(default_factory=list)


class PromptItem(BaseModel):
    id: str = ""
    text: str = Field(..., min_length=3)
    bucket: PromptBucket = "category_discovery"
    product_id: Optional[str] = None
    product_name: Optional[str] = None
    keyword: Optional[str] = None
    enabled: bool = True


class BrandCreate(BaseModel):
    external_id: Optional[str] = Field(
        default=None,
        description="Optional ID from an external platform (e.g. growthmarketingapp) for idempotent import/sync",
    )
    name: str = Field(..., min_length=1)
    aliases: List[str] = Field(default_factory=list)
    domain: str = ""
    category: str = ""
    icp: str = ""
    positioning: str = ""
    region: str = "Global"
    competitors: List[str] = Field(default_factory=list)
    products: List[ProductInput] = Field(default_factory=list)
    seed_keywords: List[str] = Field(default_factory=list)
    prompts: List[PromptItem] = Field(default_factory=list)
    reviews: Optional[ReviewReputation] = None


class BrandProfile(BrandCreate):
    id: str
    created_at: str
    updated_at: str


class PlatformImportPayload(BaseModel):
    """Flexible platform-ready import payload supporting either flat fields or nested brand/products."""

    external_id: Optional[str] = None
    brand: Optional[Dict] = None
    name: Optional[str] = None
    aliases: List[str] = Field(default_factory=list)
    domain: str = ""
    category: str = ""
    icp: str = ""
    positioning: str = ""
    region: str = "Global"
    competitors: List[str] = Field(default_factory=list)
    products: List[ProductInput] = Field(default_factory=list)
    seed_keywords: List[str] = Field(default_factory=list)
    prompts: List[PromptItem] = Field(default_factory=list)
    reviews: Optional[ReviewReputation] = None
    auto_generate_prompts: bool = True


class Citation(BaseModel):
    url: str
    title: str = ""
    domain: str = ""
    category: CitationCategory = "other"


class CellResult(BaseModel):
    prompt_id: str
    prompt_text: str
    bucket: PromptBucket
    product_id: Optional[str] = None
    product_name: Optional[str] = None
    engine: EngineId
    model_used: str = ""
    status: Literal["ok", "error", "skipped"] = "ok"
    error: Optional[str] = None
    response_text: str = ""
    citations: List[Citation] = Field(default_factory=list)
    # Extracted metrics
    brand_mentioned: bool = False
    product_mentioned: bool = False
    rank_position: Optional[int] = None  # 1-based rank among recommended brands
    prominence_score: float = 0.0  # 0-100
    sentiment_score: float = 0.0  # -1.0 to +1.0
    recommendation_tier: RecommendationTier = "absent"
    competitors_mentioned: List[str] = Field(default_factory=list)
    owned_domain_cited: bool = False
    features_matched: List[str] = Field(default_factory=list)
    features_missed: List[str] = Field(default_factory=list)
    inaccuracies: List[str] = Field(default_factory=list)
    latency_ms: int = 0
    sample_count: int = 1


class EngineSummary(BaseModel):
    engine: EngineId
    label: str
    prompts_run: int = 0
    visibility_rate: float = 0.0
    avg_rank: Optional[float] = None
    top3_rate: float = 0.0
    prominence_score: float = 0.0
    share_of_voice: float = 0.0
    citation_rate: float = 0.0
    owned_citation_rate: float = 0.0
    avg_sentiment: float = 0.0
    feature_coverage_rate: float = 0.0


class ProductSummary(BaseModel):
    product_id: str
    product_name: str
    prompts_evaluated: int = 0
    visibility_rate: float = 0.0
    avg_rank: Optional[float] = None
    prominence_score: float = 0.0
    feature_coverage_rate: float = 0.0
    features_recognized: Dict[str, int] = Field(default_factory=dict)
    features_missed: Dict[str, int] = Field(default_factory=dict)
    inaccuracy_flags: List[Dict[str, str]] = Field(default_factory=list)
    engine_visibility: Dict[str, float] = Field(default_factory=dict)


class CompetitorShare(BaseModel):
    name: str
    is_own_brand: bool = False
    mentions: int = 0
    share_of_voice: float = 0.0
    top3_mentions: int = 0


class CitationSourceSummary(BaseModel):
    domain: str
    category: CitationCategory
    count: int
    engines: List[str] = Field(default_factory=list)


class ScanSummary(BaseModel):
    overall_score: float = 0.0
    visibility_rate: float = 0.0
    share_of_voice: float = 0.0
    avg_rank: Optional[float] = None
    top3_rate: float = 0.0
    citation_rate: float = 0.0
    owned_citation_rate: float = 0.0
    avg_sentiment: float = 0.0
    feature_coverage_rate: float = 0.0
    inaccuracy_count: int = 0
    total_cells: int = 0
    engine_summaries: List[EngineSummary] = Field(default_factory=list)
    product_summaries: List[ProductSummary] = Field(default_factory=list)
    competitor_shares: List[CompetitorShare] = Field(default_factory=list)
    top_sources: List[CitationSourceSummary] = Field(default_factory=list)


class ScanRecord(BaseModel):
    id: str
    brand_id: str
    brand_name: str
    mode: ScanMode
    engines: List[EngineId]
    samples_per_prompt: int = 1
    created_at: str
    summary: ScanSummary
    results: List[CellResult] = Field(default_factory=list)


class ScanListItem(BaseModel):
    id: str
    brand_id: str
    brand_name: str
    mode: ScanMode
    engines: List[EngineId]
    samples_per_prompt: int = 1
    created_at: str
    summary: ScanSummary


class ScanCreateRequest(BaseModel):
    brand_id: str
    mode: ScanMode = "demo"
    engines: List[EngineId] = Field(default_factory=lambda: list(ALL_ENGINES))
    samples_per_prompt: int = Field(default=1, ge=1, le=3)
    product_ids: Optional[List[str]] = None
    use_llm_judge: bool = False
    api_keys: Optional[Dict[str, str]] = Field(
        default=None,
        description="Optional per-request BYOK keys (never persisted to disk)",
    )


class BotRuleStatus(BaseModel):
    bot: str
    provider: str
    status: Literal["allowed", "disallowed", "unspecified"]
    detail: str = ""


class BotAuditRequest(BaseModel):
    domain: str = Field(..., min_length=3)
    brand_id: Optional[str] = None


class BotAuditResult(BaseModel):
    domain: str
    checked_at: str
    robots_txt_found: bool = False
    llms_txt_found: bool = False
    llms_txt_preview: str = ""
    json_ld_types: List[str] = Field(default_factory=list)
    bot_rules: List[BotRuleStatus] = Field(default_factory=list)
    readiness_score: int = 0
    recommendations: List[str] = Field(default_factory=list)
