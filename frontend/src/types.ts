export type EngineId = 'openai' | 'perplexity' | 'gemini' | 'claude' | 'grok';
export type PromptBucket =
  | 'category_discovery'
  | 'product_feature'
  | 'comparison'
  | 'brand_audit';
export type ScanMode = 'demo' | 'live';
export type RecommendationTier =
  | 'primary_pick'
  | 'recommended'
  | 'mentioned'
  | 'caveat'
  | 'absent';
export type CitationCategory =
  | 'owned'
  | 'review_site'
  | 'community'
  | 'editorial'
  | 'competitor'
  | 'other';
export type ReviewPlatform = 'g2' | 'capterra' | 'trustpilot';
export type ReviewSource = 'manual' | 'outscraper' | 'apify' | 'ai_search' | 'demo';

export interface PlatformReviewSnapshot {
  platform: ReviewPlatform;
  rating: number | null;
  review_count: number;
  profile_url: string;
  top_pros: string[];
  top_cons: string[];
  source: ReviewSource;
  updated_at?: string | null;
}

export interface CompetitorReviewBenchmark {
  name: string;
  is_own_brand: boolean;
  g2_rating: number | null;
  g2_reviews: number;
  capterra_rating: number | null;
  capterra_reviews: number;
  trustpilot_rating: number | null;
  trustpilot_reviews: number;
  weighted_avg_rating: number | null;
  total_reviews: number;
}

export interface ReviewReputation {
  platforms: PlatformReviewSnapshot[];
  competitor_benchmarks: CompetitorReviewBenchmark[];
  weighted_avg_rating: number | null;
  total_reviews: number;
}

export interface EngineInfo {
  id: EngineId;
  label: string;
  env_key: string;
  default_model: string;
  configured: boolean;
}

export interface HealthResponse {
  status: string;
  password_protected: boolean;
  openrouter_configured?: boolean;
  engines: EngineInfo[];
}

export interface ProductInput {
  id: string;
  name: string;
  summary: string;
  problems_solved: string[];
  key_features: string[];
  use_cases: string[];
  target_buyers: string[];
  pricing_model: string;
  differentiators: string[];
}

export interface PromptItem {
  id: string;
  text: string;
  bucket: PromptBucket;
  product_id?: string | null;
  product_name?: string | null;
  keyword?: string | null;
  enabled: boolean;
}

export interface BrandCreate {
  external_id?: string | null;
  name: string;
  aliases: string[];
  domain: string;
  category: string;
  icp: string;
  positioning: string;
  region: string;
  competitors: string[];
  products: ProductInput[];
  seed_keywords: string[];
  prompts: PromptItem[];
  reviews?: ReviewReputation | null;
}

export interface BrandProfile extends BrandCreate {
  id: string;
  created_at: string;
  updated_at: string;
}

export interface Citation {
  url: string;
  title: string;
  domain: string;
  category: CitationCategory;
}

export interface CellResult {
  prompt_id: string;
  prompt_text: string;
  bucket: PromptBucket;
  product_id?: string | null;
  product_name?: string | null;
  engine: EngineId;
  model_used: string;
  status: 'ok' | 'error' | 'skipped';
  error?: string | null;
  response_text: string;
  citations: Citation[];
  brand_mentioned: boolean;
  product_mentioned: boolean;
  rank_position?: number | null;
  prominence_score: number;
  sentiment_score: number;
  recommendation_tier: RecommendationTier;
  competitors_mentioned: string[];
  owned_domain_cited: boolean;
  features_matched: string[];
  features_missed: string[];
  inaccuracies: string[];
  latency_ms: number;
  sample_count: number;
}

export interface EngineSummary {
  engine: EngineId;
  label: string;
  prompts_run: number;
  visibility_rate: number;
  avg_rank?: number | null;
  top3_rate: number;
  prominence_score: number;
  share_of_voice: number;
  citation_rate: number;
  owned_citation_rate: number;
  avg_sentiment: number;
  feature_coverage_rate: number;
}

export interface ProductSummary {
  product_id: string;
  product_name: string;
  prompts_evaluated: number;
  visibility_rate: number;
  avg_rank?: number | null;
  prominence_score: number;
  feature_coverage_rate: number;
  features_recognized: Record<string, number>;
  features_missed: Record<string, number>;
  inaccuracy_flags: Array<{ engine: string; prompt: string; issue: string }>;
  engine_visibility: Record<string, number>;
}

export interface CompetitorShare {
  name: string;
  is_own_brand: boolean;
  mentions: number;
  share_of_voice: number;
  top3_mentions: number;
}

export interface CitationSourceSummary {
  domain: string;
  category: CitationCategory;
  count: number;
  engines: string[];
}

export interface ScanSummary {
  overall_score: number;
  visibility_rate: number;
  share_of_voice: number;
  avg_rank?: number | null;
  top3_rate: number;
  citation_rate: number;
  owned_citation_rate: number;
  avg_sentiment: number;
  feature_coverage_rate: number;
  inaccuracy_count: number;
  total_cells: number;
  engine_summaries: EngineSummary[];
  product_summaries: ProductSummary[];
  competitor_shares: CompetitorShare[];
  top_sources: CitationSourceSummary[];
}

export interface ScanRecord {
  id: string;
  brand_id: string;
  brand_name: string;
  mode: ScanMode;
  engines: EngineId[];
  samples_per_prompt: number;
  created_at: string;
  summary: ScanSummary;
  results: CellResult[];
}

export interface ScanListItem {
  id: string;
  brand_id: string;
  brand_name: string;
  mode: ScanMode;
  engines: EngineId[];
  samples_per_prompt: number;
  created_at: string;
  summary: ScanSummary;
}

export interface BotRuleStatus {
  bot: string;
  provider: string;
  status: 'allowed' | 'disallowed' | 'unspecified';
  detail: string;
}

export interface BotAuditResult {
  domain: string;
  checked_at: string;
  robots_txt_found: boolean;
  llms_txt_found: boolean;
  llms_txt_preview: string;
  json_ld_types: string[];
  bot_rules: BotRuleStatus[];
  readiness_score: number;
  recommendations: string[];
}

export const ALL_ENGINES: EngineId[] = ['openai', 'perplexity', 'gemini', 'claude', 'grok'];

export const ENGINE_LABELS: Record<EngineId, string> = {
  openai: 'OpenAI',
  perplexity: 'Perplexity',
  gemini: 'Gemini',
  claude: 'Claude',
  grok: 'Grok',
};

export const BUCKET_LABELS: Record<PromptBucket, string> = {
  category_discovery: 'Category Discovery',
  product_feature: 'Product & Feature',
  comparison: 'Head-to-Head',
  brand_audit: 'Direct Audit',
};
