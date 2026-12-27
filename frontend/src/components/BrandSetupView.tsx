import React, { useEffect, useState } from 'react';
import {
  Check,
  Code2,
  Copy,
  Plus,
  RefreshCw,
  Save,
  Trash2,
  Upload,
} from 'lucide-react';
import {
  BUCKET_LABELS,
  BrandCreate,
  BrandProfile,
  PlatformReviewSnapshot,
  ProductInput,
  PromptBucket,
  PromptItem,
  ReviewPlatform,
} from '../types';

interface BrandSetupViewProps {
  brand: BrandProfile;
  onSave: (brandId: string, payload: BrandCreate) => Promise<void>;
  onRegeneratePrompts: (brandId: string) => Promise<void>;
  onImportJson: (payload: Record<string, unknown>) => Promise<void>;
  onDeleteBrand: (brandId: string) => Promise<void>;
  canDelete: boolean;
}

const DEFAULT_REVIEW_PLATFORMS: PlatformReviewSnapshot[] = [
  { platform: 'g2', rating: null, review_count: 0, profile_url: '', top_pros: [], top_cons: [], source: 'manual' },
  { platform: 'capterra', rating: null, review_count: 0, profile_url: '', top_pros: [], top_cons: [], source: 'manual' },
  { platform: 'trustpilot', rating: null, review_count: 0, profile_url: '', top_pros: [], top_cons: [], source: 'manual' },
];

const REVIEW_PLATFORM_NAMES: Record<ReviewPlatform, string> = {
  g2: 'G2',
  capterra: 'Capterra',
  trustpilot: 'Trustpilot',
};

function mergeReviewPlatforms(existing?: PlatformReviewSnapshot[]): PlatformReviewSnapshot[] {
  const byPlat = new Map<ReviewPlatform, PlatformReviewSnapshot>();
  (existing || []).forEach((p) => byPlat.set(p.platform, p));
  return DEFAULT_REVIEW_PLATFORMS.map((def) => byPlat.get(def.platform) || { ...def });
}

const SAMPLE_PLATFORM_JSON = JSON.stringify(
  {
    external_id: 'platform_brand_01',
    brand: {
      name: 'Acme Growth',
      aliases: ['Acme'],
      domain: 'acmegrowth.io',
      category: 'B2B GTM Campaign Planning',
      icp: 'Mid-market B2B SaaS marketing teams',
      competitors: ['HubSpot', '6sense', 'Clari'],
    },
    products: [
      {
        id: 'prod_campaign_bowtie',
        name: 'Bowtie Campaign Planner',
        summary: 'Bottom-up GTM forecasting and funnel planning workspace',
        problems_solved: ['bottom-up revenue forecasting'],
        key_features: ['bowtie funnel model', 'bottom-up forecast', 'CRM sync'],
        use_cases: ['SaaS annual GTM planning'],
        target_buyers: ['VP Marketing', 'RevOps Lead'],
        pricing_model: 'Freemium + Team tier',
      },
    ],
    seed_keywords: ['GTM planning software', 'bowtie revenue model'],
    reviews: {
      platforms: [
        {
          platform: 'g2',
          rating: 4.6,
          review_count: 148,
          profile_url: 'https://www.g2.com/products/acme-growth/reviews',
          top_pros: ['Fast bowtie setup', 'Clear ROI dashboards'],
          top_cons: ['Fewer legacy ERP integrations'],
          source: 'manual',
        },
        {
          platform: 'capterra',
          rating: 4.5,
          review_count: 82,
          profile_url: 'https://www.capterra.com/p/acme-growth/reviews/',
          top_pros: ['Responsive onboarding'],
          top_cons: ['Custom report exports limited'],
          source: 'manual',
        },
        {
          platform: 'trustpilot',
          rating: 4.4,
          review_count: 54,
          profile_url: 'https://www.trustpilot.com/review/acmegrowth.io',
          top_pros: ['Transparent pricing'],
          top_cons: ['Steep learning curve at first'],
          source: 'manual',
        },
      ],
    },
  },
  null,
  2
);

function parseList(raw: string): string[] {
  return raw
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
}

export const BrandSetupView: React.FC<BrandSetupViewProps> = ({
  brand,
  onSave,
  onRegeneratePrompts,
  onImportJson,
  onDeleteBrand,
  canDelete,
}) => {
  const [name, setName] = useState(brand.name);
  const [aliases, setAliases] = useState(brand.aliases.join(', '));
  const [domain, setDomain] = useState(brand.domain);
  const [category, setCategory] = useState(brand.category);
  const [icp, setIcp] = useState(brand.icp);
  const [positioning, setPositioning] = useState(brand.positioning);
  const [region, setRegion] = useState(brand.region);
  const [competitors, setCompetitors] = useState(brand.competitors.join(', '));
  const [seedKeywords, setSeedKeywords] = useState(brand.seed_keywords.join(', '));
  const [products, setProducts] = useState<ProductInput[]>(brand.products);
  const [prompts, setPrompts] = useState<PromptItem[]>(brand.prompts);
  const [reviewPlatforms, setReviewPlatforms] = useState<PlatformReviewSnapshot[]>(
    mergeReviewPlatforms(brand.reviews?.platforms)
  );

  const [newPromptText, setNewPromptText] = useState('');
  const [newPromptBucket, setNewPromptBucket] = useState<PromptBucket>('category_discovery');
  const [newPromptProductId, setNewPromptProductId] = useState('');

  const [saving, setSaving] = useState(false);
  const [savedNotice, setSavedNotice] = useState(false);
  const [regenerating, setRegenerating] = useState(false);

  const [showImport, setShowImport] = useState(false);
  const [importText, setImportText] = useState(SAMPLE_PLATFORM_JSON);
  const [importError, setImportError] = useState('');
  const [copiedSchema, setCopiedSchema] = useState(false);

  useEffect(() => {
    setName(brand.name);
    setAliases(brand.aliases.join(', '));
    setDomain(brand.domain);
    setCategory(brand.category);
    setIcp(brand.icp);
    setPositioning(brand.positioning);
    setRegion(brand.region);
    setCompetitors(brand.competitors.join(', '));
    setSeedKeywords(brand.seed_keywords.join(', '));
    setProducts(brand.products);
    setPrompts(brand.prompts);
    setReviewPlatforms(mergeReviewPlatforms(brand.reviews?.platforms));
  }, [brand]);

  const updateReviewPlatform = (plat: ReviewPlatform, patch: Partial<PlatformReviewSnapshot>) => {
    setReviewPlatforms((prev) =>
      prev.map((item) => (item.platform === plat ? { ...item, ...patch, source: 'manual' } : item))
    );
  };

  const buildPayload = (): BrandCreate => ({
    external_id: brand.external_id,
    name: name.trim() || brand.name,
    aliases: parseList(aliases),
    domain: domain.trim(),
    category: category.trim(),
    icp: icp.trim(),
    positioning: positioning.trim(),
    region: region.trim() || 'Global',
    competitors: parseList(competitors),
    seed_keywords: parseList(seedKeywords),
    products,
    prompts,
    reviews: {
      platforms: reviewPlatforms,
      competitor_benchmarks: brand.reviews?.competitor_benchmarks || [],
      weighted_avg_rating: brand.reviews?.weighted_avg_rating ?? null,
      total_reviews: brand.reviews?.total_reviews ?? 0,
    },
  });

  const handleSave = async () => {
    setSaving(true);
    try {
      await onSave(brand.id, buildPayload());
      setSavedNotice(true);
      setTimeout(() => setSavedNotice(false), 2200);
    } finally {
      setSaving(false);
    }
  };

  const handleAddProduct = () => {
    setProducts([
      ...products,
      {
        id: `prod_${Date.now().toString(36)}`,
        name: 'New Product',
        summary: '',
        problems_solved: [],
        key_features: [],
        use_cases: [],
        target_buyers: [],
        pricing_model: '',
        differentiators: [],
      },
    ]);
  };

  const updateProduct = (idx: number, patch: Partial<ProductInput>) => {
    setProducts(products.map((p, i) => (i === idx ? { ...p, ...patch } : p)));
  };

  const removeProduct = (idx: number) => {
    setProducts(products.filter((_, i) => i !== idx));
  };

  const handleAddPrompt = () => {
    if (!newPromptText.trim()) return;
    const prod = products.find((p) => p.id === newPromptProductId);
    setPrompts([
      ...prompts,
      {
        id: `prm_custom_${Date.now().toString(36)}`,
        text: newPromptText.trim(),
        bucket: newPromptBucket,
        product_id: prod ? prod.id : null,
        product_name: prod ? prod.name : null,
        enabled: true,
      },
    ]);
    setNewPromptText('');
  };

  const handleImportSubmit = async () => {
    setImportError('');
    try {
      const parsed = JSON.parse(importText);
      await onImportJson(parsed);
      setShowImport(false);
    } catch (err) {
      setImportError(err instanceof Error ? err.message : 'Invalid JSON payload');
    }
  };

  return (
    <div className="space-y-6">
      {/* Header Actions */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-base font-semibold text-ink">Brand, Products &amp; Prompt Matrix</h2>
          <p className="text-xs text-subtle">
            Configure your brand and product catalog manually, or import JSON directly from your platform.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            id="toggle-json-import-btn"
            type="button"
            onClick={() => setShowImport(!showImport)}
            className="inline-flex items-center gap-1.5 rounded-lg border border-hairline bg-white px-3 py-2 text-xs font-medium text-ink hover:bg-slate-50"
          >
            <Upload className="h-3.5 w-3.5" />
            Platform JSON Import
          </button>

          <button
            id="save-brand-btn"
            type="button"
            onClick={handleSave}
            disabled={saving}
            className="inline-flex items-center gap-1.5 rounded-lg bg-ink px-4 py-2 text-xs font-medium text-white hover:bg-slate-800 disabled:opacity-50"
          >
            {savedNotice ? <Check className="h-3.5 w-3.5" /> : <Save className="h-3.5 w-3.5" />}
            {saving ? 'Saving...' : savedNotice ? 'Saved' : 'Save Changes'}
          </button>
        </div>
      </div>

      {/* Platform JSON Import Panel */}
      {showImport && (
        <div className="rounded-xl border border-slate-300 bg-white p-5 shadow-card">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Code2 className="h-4 w-4 text-ink" />
              <h3 className="text-sm font-semibold text-ink">
                Import Brand &amp; Products via Platform JSON
              </h3>
            </div>
            <button
              type="button"
              onClick={() => {
                navigator.clipboard.writeText(SAMPLE_PLATFORM_JSON);
                setCopiedSchema(true);
                setTimeout(() => setCopiedSchema(false), 1800);
              }}
              className="inline-flex items-center gap-1 text-xs font-medium text-subtle hover:text-ink"
            >
              {copiedSchema ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
              {copiedSchema ? 'Copied Schema' : 'Copy Sample Schema'}
            </button>
          </div>
          <p className="mt-1 text-xs text-subtle">
            Paste JSON from your platform (same contract as <code className="font-mono">POST /api/brands/import</code>). Matching <code className="font-mono">external_id</code> updates in place.
          </p>
          <textarea
            id="platform-json-textarea"
            rows={10}
            value={importText}
            onChange={(e) => setImportText(e.target.value)}
            className="mt-3 w-full rounded-lg border border-hairline bg-[#FAFBFD] p-3 font-mono text-xs text-ink focus:border-slate-400 focus:outline-none"
          />
          {importError && <p className="mt-2 text-xs text-rose-700">{importError}</p>}
          <div className="mt-3 flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setShowImport(false)}
              className="rounded-lg border border-hairline px-3 py-1.5 text-xs font-medium text-muted hover:bg-slate-50"
            >
              Cancel
            </button>
            <button
              id="submit-json-import-btn"
              type="button"
              onClick={handleImportSubmit}
              className="rounded-lg bg-ink px-4 py-1.5 text-xs font-medium text-white hover:bg-slate-800"
            >
              Import Brand Profile
            </button>
          </div>
        </div>
      )}

      {/* Brand Identity Card */}
      <section className="rounded-xl border border-hairline bg-white p-5 shadow-card">
        <div className="flex items-center justify-between">
          <h3 className="text-sm font-semibold text-ink">1. Brand Profile</h3>
          {canDelete && (
            <button
              type="button"
              onClick={() => onDeleteBrand(brand.id)}
              className="inline-flex items-center gap-1 text-xs font-medium text-rose-600 hover:text-rose-800"
            >
              <Trash2 className="h-3.5 w-3.5" />
              Delete Brand
            </button>
          )}
        </div>

        <div className="mt-4 grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          <label className="block">
            <span className="text-xs font-medium text-muted">Brand Name</span>
            <input
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              className="mt-1 w-full rounded-lg border border-hairline px-3 py-2 text-sm text-ink focus:border-slate-400 focus:outline-none"
            />
          </label>
          <label className="block">
            <span className="text-xs font-medium text-muted">Domain</span>
            <input
              type="text"
              value={domain}
              onChange={(e) => setDomain(e.target.value)}
              placeholder="example.com"
              className="mt-1 w-full rounded-lg border border-hairline px-3 py-2 text-sm font-mono text-ink focus:border-slate-400 focus:outline-none"
            />
          </label>
          <label className="block">
            <span className="text-xs font-medium text-muted">Aliases (comma-separated)</span>
            <input
              type="text"
              value={aliases}
              onChange={(e) => setAliases(e.target.value)}
              placeholder="Brand HQ, Brand.io"
              className="mt-1 w-full rounded-lg border border-hairline px-3 py-2 text-sm text-ink focus:border-slate-400 focus:outline-none"
            />
          </label>
          <label className="block">
            <span className="text-xs font-medium text-muted">Primary Category</span>
            <input
              type="text"
              value={category}
              onChange={(e) => setCategory(e.target.value)}
              placeholder="B2B GTM & Revenue Planning"
              className="mt-1 w-full rounded-lg border border-hairline px-3 py-2 text-sm text-ink focus:border-slate-400 focus:outline-none"
            />
          </label>
          <label className="block">
            <span className="text-xs font-medium text-muted">Target Audience / ICP</span>
            <input
              type="text"
              value={icp}
              onChange={(e) => setIcp(e.target.value)}
              placeholder="Mid-market SaaS RevOps teams"
              className="mt-1 w-full rounded-lg border border-hairline px-3 py-2 text-sm text-ink focus:border-slate-400 focus:outline-none"
            />
          </label>
          <label className="block">
            <span className="text-xs font-medium text-muted">Target Region</span>
            <input
              type="text"
              value={region}
              onChange={(e) => setRegion(e.target.value)}
              placeholder="Global, UK, US"
              className="mt-1 w-full rounded-lg border border-hairline px-3 py-2 text-sm text-ink focus:border-slate-400 focus:outline-none"
            />
          </label>
          <label className="block md:col-span-2 lg:col-span-3">
            <span className="text-xs font-medium text-muted">Competitors to Benchmark (comma-separated)</span>
            <input
              type="text"
              value={competitors}
              onChange={(e) => setCompetitors(e.target.value)}
              placeholder="HubSpot, 6sense, Clari, ZoomInfo"
              className="mt-1 w-full rounded-lg border border-hairline px-3 py-2 text-sm text-ink focus:border-slate-400 focus:outline-none"
            />
          </label>
          <label className="block md:col-span-2 lg:col-span-3">
            <span className="text-xs font-medium text-muted">Seed Keywords / Topics (comma-separated)</span>
            <input
              type="text"
              value={seedKeywords}
              onChange={(e) => setSeedKeywords(e.target.value)}
              placeholder="B2B GTM campaign planner, bowtie revenue forecasting"
              className="mt-1 w-full rounded-lg border border-hairline px-3 py-2 text-sm text-ink focus:border-slate-400 focus:outline-none"
            />
          </label>
          <label className="block md:col-span-2 lg:col-span-3">
            <span className="text-xs font-medium text-muted">Brand Positioning / Pitch</span>
            <textarea
              rows={2}
              value={positioning}
              onChange={(e) => setPositioning(e.target.value)}
              className="mt-1 w-full rounded-lg border border-hairline px-3 py-2 text-sm text-ink focus:border-slate-400 focus:outline-none"
            />
          </label>
        </div>
      </section>

      {/* Products Catalog */}
      <section className="rounded-xl border border-hairline bg-white p-5 shadow-card">
        <div className="flex items-center justify-between">
          <div>
            <h3 className="text-sm font-semibold text-ink">2. Products &amp; Solutions ({products.length})</h3>
            <p className="text-xs text-subtle">
              Each product generates dedicated feature prompts and powers Product Feature Recall scoring.
            </p>
          </div>
          <button
            id="add-product-btn"
            type="button"
            onClick={handleAddProduct}
            className="inline-flex items-center gap-1 rounded-lg border border-hairline bg-white px-3 py-1.5 text-xs font-medium text-ink hover:bg-slate-50"
          >
            <Plus className="h-3.5 w-3.5" />
            Add Product
          </button>
        </div>

        <div className="mt-4 space-y-4">
          {products.map((prod, idx) => (
            <div key={prod.id || idx} className="rounded-xl border border-hairline bg-[#FAFBFD] p-4">
              <div className="flex items-center justify-between gap-2">
                <span className="font-mono text-xs font-semibold text-subtle">
                  PRODUCT #{idx + 1}
                </span>
                <button
                  type="button"
                  onClick={() => removeProduct(idx)}
                  className="text-xs text-rose-600 hover:text-rose-800 inline-flex items-center gap-1"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  Remove
                </button>
              </div>
              <div className="mt-3 grid grid-cols-1 md:grid-cols-2 gap-3">
                <label className="block">
                  <span className="text-xs font-medium text-muted">Product Name</span>
                  <input
                    type="text"
                    value={prod.name}
                    onChange={(e) => updateProduct(idx, { name: e.target.value })}
                    className="mt-1 w-full rounded-lg border border-hairline bg-white px-3 py-1.5 text-sm text-ink focus:border-slate-400 focus:outline-none"
                  />
                </label>
                <label className="block">
                  <span className="text-xs font-medium text-muted">Pricing Model</span>
                  <input
                    type="text"
                    value={prod.pricing_model}
                    onChange={(e) => updateProduct(idx, { pricing_model: e.target.value })}
                    placeholder="Freemium + Pro tier"
                    className="mt-1 w-full rounded-lg border border-hairline bg-white px-3 py-1.5 text-sm text-ink focus:border-slate-400 focus:outline-none"
                  />
                </label>
                <label className="block md:col-span-2">
                  <span className="text-xs font-medium text-muted">One-Line Summary</span>
                  <input
                    type="text"
                    value={prod.summary}
                    onChange={(e) => updateProduct(idx, { summary: e.target.value })}
                    className="mt-1 w-full rounded-lg border border-hairline bg-white px-3 py-1.5 text-sm text-ink focus:border-slate-400 focus:outline-none"
                  />
                </label>
                <label className="block">
                  <span className="text-xs font-medium text-muted">Key Features (comma-separated)</span>
                  <input
                    type="text"
                    value={prod.key_features.join(', ')}
                    onChange={(e) => updateProduct(idx, { key_features: parseList(e.target.value) })}
                    className="mt-1 w-full rounded-lg border border-hairline bg-white px-3 py-1.5 text-sm text-ink focus:border-slate-400 focus:outline-none"
                  />
                </label>
                <label className="block">
                  <span className="text-xs font-medium text-muted">Problems Solved (comma-separated)</span>
                  <input
                    type="text"
                    value={prod.problems_solved.join(', ')}
                    onChange={(e) =>
                      updateProduct(idx, { problems_solved: parseList(e.target.value) })
                    }
                    className="mt-1 w-full rounded-lg border border-hairline bg-white px-3 py-1.5 text-sm text-ink focus:border-slate-400 focus:outline-none"
                  />
                </label>
                <label className="block">
                  <span className="text-xs font-medium text-muted">Use Cases (comma-separated)</span>
                  <input
                    type="text"
                    value={prod.use_cases.join(', ')}
                    onChange={(e) => updateProduct(idx, { use_cases: parseList(e.target.value) })}
                    className="mt-1 w-full rounded-lg border border-hairline bg-white px-3 py-1.5 text-sm text-ink focus:border-slate-400 focus:outline-none"
                  />
                </label>
                <label className="block">
                  <span className="text-xs font-medium text-muted">Target Buyers (comma-separated)</span>
                  <input
                    type="text"
                    value={prod.target_buyers.join(', ')}
                    onChange={(e) =>
                      updateProduct(idx, { target_buyers: parseList(e.target.value) })
                    }
                    className="mt-1 w-full rounded-lg border border-hairline bg-white px-3 py-1.5 text-sm text-ink focus:border-slate-400 focus:outline-none"
                  />
                </label>
              </div>
            </div>
          ))}
        </div>
      </section>

      {/* Prompt Matrix Editor */}
      <section className="rounded-xl border border-hairline bg-white p-5 shadow-card">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-semibold text-ink">
              3. Tracked Buyer Prompts ({prompts.filter((p) => p.enabled).length} active)
            </h3>
            <p className="text-xs text-subtle">
              Auto-generated across Discovery, Product Features, Comparisons, and Direct Audit. Edit or add your own.
            </p>
          </div>
          <button
            id="regenerate-prompts-btn"
            type="button"
            disabled={regenerating}
            onClick={async () => {
              setRegenerating(true);
              try {
                await onSave(brand.id, buildPayload());
                await onRegeneratePrompts(brand.id);
              } finally {
                setRegenerating(false);
              }
            }}
            className="inline-flex items-center gap-1.5 rounded-lg border border-hairline bg-white px-3 py-1.5 text-xs font-medium text-ink hover:bg-slate-50 disabled:opacity-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${regenerating ? 'animate-spin' : ''}`} />
            Regenerate from Brand &amp; Products
          </button>
        </div>

        {/* Add Custom Prompt */}
        <div className="mt-4 flex flex-col sm:flex-row gap-2">
          <input
            id="custom-prompt-input"
            type="text"
            value={newPromptText}
            onChange={(e) => setNewPromptText(e.target.value)}
            placeholder="Add a custom buyer question to track across all 5 AI agents..."
            className="flex-1 rounded-lg border border-hairline px-3 py-2 text-sm text-ink focus:border-slate-400 focus:outline-none"
          />
          <select
            value={newPromptBucket}
            onChange={(e) => setNewPromptBucket(e.target.value as PromptBucket)}
            className="rounded-lg border border-hairline bg-white px-3 py-2 text-xs text-ink"
          >
            <option value="category_discovery">Category Discovery</option>
            <option value="product_feature">Product &amp; Feature</option>
            <option value="comparison">Head-to-Head</option>
            <option value="brand_audit">Direct Audit</option>
          </select>
          <select
            value={newPromptProductId}
            onChange={(e) => setNewPromptProductId(e.target.value)}
            className="rounded-lg border border-hairline bg-white px-3 py-2 text-xs text-ink"
          >
            <option value="">Overall Brand</option>
            {products.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
          <button
            type="button"
            onClick={handleAddPrompt}
            className="rounded-lg bg-ink px-3.5 py-2 text-xs font-medium text-white hover:bg-slate-800"
          >
            Add
          </button>
        </div>

        <div className="mt-4 divide-y divide-hairline rounded-lg border border-hairline">
          {prompts.map((prm, idx) => (
            <div key={prm.id} className="flex items-start justify-between gap-3 px-3.5 py-2.5">
              <label className="flex items-start gap-2.5 flex-1 cursor-pointer">
                <input
                  type="checkbox"
                  checked={prm.enabled}
                  onChange={(e) =>
                    setPrompts(
                      prompts.map((item, i) =>
                        i === idx ? { ...item, enabled: e.target.checked } : item
                      )
                    )
                  }
                  className="mt-1 rounded border-slate-300"
                />
                <div className="min-w-0">
                  <div className={`text-sm ${prm.enabled ? 'text-ink' : 'text-subtle line-through'}`}>
                    {prm.text}
                  </div>
                  <div className="mt-0.5 flex flex-wrap gap-2 text-[11px] text-subtle">
                    <span>{BUCKET_LABELS[prm.bucket]}</span>
                    {prm.product_name && <span>· {prm.product_name}</span>}
                  </div>
                </div>
              </label>
              <button
                type="button"
                onClick={() => setPrompts(prompts.filter((_, i) => i !== idx))}
                className="p-1 text-subtle hover:text-rose-600"
                aria-label="Remove prompt"
              >
                <Trash2 className="h-3.5 w-3.5" />
              </button>
            </div>
          ))}
        </div>
      </section>

      {/* Review Profiles Editor (G2, Capterra, Trustpilot) */}
      <section className="rounded-xl border border-hairline bg-white p-5 shadow-card">
        <div>
          <h3 className="text-sm font-semibold text-ink">
            4. Third-Party Review Profiles (G2 · Capterra · Trustpilot)
          </h3>
          <p className="text-xs text-subtle">
            Maintain your public review ratings, review counts, and themes manually, import them via
            Platform JSON, or refresh automatically via the Sync Reviews button on the overview.
          </p>
        </div>

        <div className="mt-4 grid grid-cols-1 lg:grid-cols-3 gap-4">
          {reviewPlatforms.map((rp) => (
            <div key={rp.platform} className="rounded-xl border border-hairline bg-[#FAFBFD] p-4 space-y-3">
              <div className="font-semibold text-sm text-ink">
                {REVIEW_PLATFORM_NAMES[rp.platform]}
              </div>
              <div className="grid grid-cols-2 gap-2.5">
                <label className="block">
                  <span className="text-[11px] font-medium text-muted">Rating (0–5)</span>
                  <input
                    type="number"
                    min={0}
                    max={5}
                    step={0.1}
                    value={rp.rating ?? ''}
                    onChange={(e) =>
                      updateReviewPlatform(rp.platform, {
                        rating: e.target.value === '' ? null : Number(e.target.value),
                      })
                    }
                    placeholder="4.6"
                    className="mt-1 w-full rounded-lg border border-hairline bg-white px-2.5 py-1.5 font-mono text-xs text-ink focus:border-slate-400 focus:outline-none"
                  />
                </label>
                <label className="block">
                  <span className="text-[11px] font-medium text-muted">Reviews</span>
                  <input
                    type="number"
                    min={0}
                    step={1}
                    value={rp.review_count}
                    onChange={(e) =>
                      updateReviewPlatform(rp.platform, {
                        review_count: Math.max(0, Number(e.target.value) || 0),
                      })
                    }
                    className="mt-1 w-full rounded-lg border border-hairline bg-white px-2.5 py-1.5 font-mono text-xs text-ink focus:border-slate-400 focus:outline-none"
                  />
                </label>
              </div>
              <label className="block">
                <span className="text-[11px] font-medium text-muted">Profile URL</span>
                <input
                  type="url"
                  value={rp.profile_url}
                  onChange={(e) =>
                    updateReviewPlatform(rp.platform, { profile_url: e.target.value })
                  }
                  placeholder="https://..."
                  className="mt-1 w-full rounded-lg border border-hairline bg-white px-2.5 py-1.5 font-mono text-xs text-ink focus:border-slate-400 focus:outline-none"
                />
              </label>
              <label className="block">
                <span className="text-[11px] font-medium text-muted">Top Pros (comma-separated)</span>
                <input
                  type="text"
                  value={rp.top_pros.join(', ')}
                  onChange={(e) =>
                    updateReviewPlatform(rp.platform, { top_pros: parseList(e.target.value) })
                  }
                  className="mt-1 w-full rounded-lg border border-hairline bg-white px-2.5 py-1.5 text-xs text-ink focus:border-slate-400 focus:outline-none"
                />
              </label>
              <label className="block">
                <span className="text-[11px] font-medium text-muted">Top Cons (comma-separated)</span>
                <input
                  type="text"
                  value={rp.top_cons.join(', ')}
                  onChange={(e) =>
                    updateReviewPlatform(rp.platform, { top_cons: parseList(e.target.value) })
                  }
                  className="mt-1 w-full rounded-lg border border-hairline bg-white px-2.5 py-1.5 text-xs text-ink focus:border-slate-400 focus:outline-none"
                />
              </label>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
};
