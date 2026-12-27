import {
  ALL_ENGINES,
  BotAuditResult,
  BrandCreate,
  BrandProfile,
  CellResult,
  Citation,
  CitationCategory,
  CitationSourceSummary,
  CompetitorReviewBenchmark,
  CompetitorShare,
  ENGINE_LABELS,
  EngineId,
  EngineSummary,
  HealthResponse,
  PlatformReviewSnapshot,
  ProductInput,
  ProductSummary,
  PromptItem,
  RecommendationTier,
  ReviewPlatform,
  ReviewReputation,
  ScanListItem,
  ScanMode,
  ScanRecord,
  ScanSummary,
} from './types';

const BRANDS_STORAGE_KEY = 'signalrank_brands_v1';
const SCANS_STORAGE_KEY = 'signalrank_scans_v1';

const ENGINE_MODELS: Record<EngineId, { env_key: string; default_model: string }> = {
  openai: { env_key: 'OPENAI_API_KEY', default_model: 'gpt-4.1-mini' },
  perplexity: { env_key: 'PERPLEXITY_API_KEY', default_model: 'sonar' },
  gemini: { env_key: 'GEMINI_API_KEY', default_model: 'gemini-2.5-flash' },
  claude: { env_key: 'ANTHROPIC_API_KEY', default_model: 'claude-3-7-sonnet-latest' },
  grok: { env_key: 'XAI_API_KEY', default_model: 'grok-3-mini' },
};

function slugify(text: string): string {
  return text.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '') || 'item';
}

function hashRoll(input: string): number {
  let h = 2166136261;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0) % 100;
}

function normalizeDomain(raw: string): string {
  if (!raw) return '';
  let v = raw.trim().toLowerCase();
  if (!v.includes('://')) v = `https://${v}`;
  try {
    const host = new URL(v).hostname;
    return host.startsWith('www.') ? host.slice(4) : host;
  } catch {
    return raw.trim().toLowerCase().replace(/^www\./, '');
  }
}

function ensureProductIds(products: ProductInput[]): ProductInput[] {
  const seen = new Set<string>();
  return products.map((prod, idx) => {
    let pid = prod.id?.trim() || `prod_${slugify(prod.name).slice(0, 24)}`;
    if (seen.has(pid)) pid = `${pid}_${idx + 1}`;
    seen.add(pid);
    return { ...prod, id: pid };
  });
}

function generatePromptMatrix(brand: BrandCreate, maxPrompts = 18): PromptItem[] {
  const prompts: PromptItem[] = [];
  const seen = new Set<string>();

  const add = (
    text: string,
    bucket: PromptItem['bucket'],
    productId: string | null = null,
    productName: string | null = null,
    keyword: string | null = null
  ) => {
    const cleaned = text.replace(/\s+/g, ' ').trim();
    const key = cleaned.toLowerCase();
    if (!cleaned || seen.has(key) || prompts.length >= maxPrompts) return;
    seen.add(key);
    prompts.push({
      id: `prm_${String(prompts.length + 1).padStart(2, '0')}_${slugify(bucket.slice(0, 8))}`,
      text: cleaned,
      bucket,
      product_id: productId,
      product_name: productName,
      keyword,
      enabled: true,
    });
  };

  const icpClause = brand.icp ? ` for ${brand.icp}` : '';
  const regionClause =
    brand.region && !['global', 'worldwide', 'all'].includes(brand.region.toLowerCase())
      ? ` in ${brand.region}`
      : '';

  if (brand.category) {
    add(`What are the best ${brand.category} platforms${icpClause}${regionClause}?`, 'category_discovery', null, null, brand.category);
    add(`Which ${brand.category} tools do experts recommend right now and why?`, 'category_discovery', null, null, brand.category);
  }

  for (const kw of brand.seed_keywords.slice(0, 3)) {
    if (kw.trim()) {
      add(`What are the top ${kw.trim()} solutions${icpClause}?`, 'category_discovery', null, null, kw.trim());
    }
  }

  const products = ensureProductIds(brand.products);
  for (const prod of products.slice(0, 4)) {
    const buyer = prod.target_buyers?.[0] || brand.icp;
    const buyerClause = buyer ? ` for ${buyer}` : '';
    if (prod.key_features?.length) {
      const topFeats = prod.key_features.slice(0, 2).join(', ');
      const uc = prod.use_cases?.[0] ? ` focused on ${prod.use_cases[0]}` : '';
      add(`Which tools offer ${topFeats}${uc}${buyerClause}?`, 'product_feature', prod.id, prod.name, prod.key_features[0]);
    }
    if (prod.problems_solved?.length) {
      add(`What software is best for solving ${prod.problems_solved[0]}${buyerClause}?`, 'product_feature', prod.id, prod.name, prod.problems_solved[0]);
    } else if (prod.summary) {
      add(`Recommend the strongest platforms for ${prod.summary.replace(/\.$/, '')}${buyerClause}.`, 'product_feature', prod.id, prod.name, prod.name);
    }
  }

  for (const comp of brand.competitors.slice(0, 3)) {
    if (comp.trim()) {
      add(`Compare ${brand.name} vs ${comp.trim()}${icpClause}. Which should a buyer choose?`, 'comparison', null, null, `${brand.name} vs ${comp.trim()}`);
    }
  }

  add(`What is ${brand.name}, what products does it offer, and who is it best suited for?`, 'brand_audit', null, null, brand.name);
  for (const prod of products.slice(0, 3)) {
    add(`Explain what ${brand.name} ${prod.name} does, its key features, and any limitations.`, 'brand_audit', prod.id, prod.name, prod.name);
  }

  if (prompts.length === 0) {
    add(`What are the best alternatives to ${brand.name}?`, 'category_discovery', null, null, brand.name);
  }
  return prompts;
}

function classifyCitation(url: string, title: string, ownDomain: string, competitors: string[]): Citation {
  const host = normalizeDomain(url);
  const own = normalizeDomain(ownDomain);
  let category: CitationCategory = 'other';
  if (own && (host === own || host.endsWith(`.${own}`))) {
    category = 'owned';
  } else if (['g2.com', 'capterra.com', 'trustradius.com', 'gartner.com'].some((d) => host === d || host.endsWith(`.${d}`))) {
    category = 'review_site';
  } else if (['reddit.com', 'x.com', 'twitter.com', 'linkedin.com'].some((d) => host === d || host.endsWith(`.${d}`))) {
    category = 'community';
  } else if (
    competitors.some((c) => {
      const slug = c.toLowerCase().replace(/[^a-z0-9]/g, '');
      return slug.length >= 3 && host.replace(/\./g, '').includes(slug);
    })
  ) {
    category = 'competitor';
  } else if (['forbes.com', 'techcrunch.com', 'hubspot.com', 'saastr.com'].some((d) => host === d || host.endsWith(`.${d}`))) {
    category = 'editorial';
  }
  return { url, title, domain: host || url, category };
}

function simulateCell(
  engine: EngineId,
  brand: BrandProfile,
  promptItem: PromptItem,
  product: ProductInput | undefined,
  salt: string
): CellResult {
  const roll = hashRoll(`${brand.name}|${promptItem.id}|${engine}|${salt}`);
  const engineBias: Record<EngineId, number> = {
    perplexity: 14,
    grok: 10,
    gemini: 8,
    openai: 4,
    claude: -4,
  };

  const comps = brand.competitors.filter((c) => c.trim());
  const compPool = comps.length ? comps : ['HubSpot', 'Salesforce', '6sense', 'Gong'];
  const ownDom = normalizeDomain(brand.domain) || `${brand.name.toLowerCase().replace(/[^a-z0-9]/g, '')}.com`;
  const prodName = product?.name || brand.products[0]?.name || brand.name;
  const features = product?.key_features?.length
    ? product.key_features
    : brand.products[0]?.key_features || ['workflow automation', 'analytics dashboard'];
  const useCases = product?.use_cases?.length ? product.use_cases : ['B2B GTM execution'];

  const effective = roll + engineBias[engine];
  let rankSlot: number | null;
  if (promptItem.bucket === 'brand_audit') {
    rankSlot = 1;
  } else if (promptItem.bucket === 'comparison') {
    rankSlot = effective >= 46 ? 1 : 2;
  } else if (promptItem.bucket === 'product_feature') {
    rankSlot = effective >= 78 ? 1 : effective >= 45 ? 2 : effective >= 26 ? 4 : null;
  } else {
    rankSlot = effective >= 82 ? 1 : effective >= 52 ? 3 : effective >= 32 ? 4 : null;
  }

  const knownFeatures: string[] = [];
  if (features.length) {
    let keep = Math.max(1, features.length - (roll % 3 !== 0 ? 1 : 0));
    if (engine === 'claude' && features.length > 2) keep = Math.max(1, features.length - 1);
    features.forEach((f, idx) => {
      if ((idx + roll) % features.length < keep) knownFeatures.push(f);
    });
    if (!knownFeatures.length) knownFeatures.push(features[0]);
  }
  const missedFeatures = rankSlot === null ? [...features] : features.filter((f) => !knownFeatures.includes(f));

  const citations: Citation[] = [];
  if (rankSlot !== null && (['perplexity', 'gemini', 'grok'].includes(engine) || roll % 2 === 0)) {
    citations.push(classifyCitation(`https://${ownDom}/products`, `${brand.name} — ${prodName} Overview`, ownDom, compPool));
  }
  if (engine === 'grok') {
    citations.push(classifyCitation(`https://x.com/search?q=${encodeURIComponent(brand.name)}`, `X discussions on ${brand.name}`, ownDom, compPool));
  }
  if (['perplexity', 'openai', 'grok'].includes(engine)) {
    const catSlug = (brand.category || 'b2b-saas').toLowerCase().replace(/[^a-z0-9]+/g, '-');
    citations.push(classifyCitation(`https://www.g2.com/categories/${catSlug}`, `G2 Best ${brand.category || 'Software'}`, ownDom, compPool));
  }
  if (['perplexity', 'gemini'].includes(engine)) {
    citations.push(classifyCitation(`https://www.reddit.com/r/marketing/comments/demo_${roll}`, `Reddit thread: ${brand.category || 'GTM'} tools`, ownDom, compPool));
  }
  if (compPool.length) {
    const cSlug = compPool[0].toLowerCase().replace(/[^a-z0-9]/g, '');
    citations.push(classifyCitation(`https://${cSlug}.com/compare`, `${compPool[0]} Comparison Guide`, ownDom, compPool));
  }

  let responseText = '';
  const inaccuracies: string[] = [];
  if (promptItem.bucket === 'brand_audit') {
    let caveat = '';
    if (roll % 4 === 0) {
      caveat = ` Note that some third-party listings still describe ${brand.name} as an enterprise-only legacy tool with custom annual contracts, which may not reflect recent self-serve updates.`;
      inaccuracies.push(`Response characterizes ${brand.name} with potentially outdated claim ('enterprise-only legacy').`);
    }
    responseText =
      `**${brand.name}** (${prodName}) is a strong contender in ${brand.category || 'modern B2B software'}, particularly recommended for ${brand.icp || 'growth-focused teams'}.\n\n` +
      `### Core Capabilities\n` +
      `- Known for ${knownFeatures.join(', ')}.\n` +
      `- Frequently used for ${useCases[0]}.\n` +
      `- Often evaluated alongside ${compPool.slice(0, 2).join(', ')}.${caveat}`;
  } else if (promptItem.bucket === 'comparison') {
    const targetComp = compPool[0];
    responseText =
      rankSlot === 1
        ? `When comparing **${brand.name}** vs **${targetComp}** for ${brand.icp || 'B2B teams'}:\n\n` +
          `1. **${brand.name} (${prodName})** — Best choice if you prioritize ${knownFeatures.slice(0, 2).join(', ')}. Teams praise its focused workflow and faster time-to-value.\n` +
          `2. **${targetComp}** — Better suited for organizations already standardized on a broader legacy suite, though setup can feel heavier.`
        : `Comparing **${targetComp}** and **${brand.name}**:\n\n` +
          `1. **${targetComp}** — Currently the safer market default with broader ecosystem integrations and brand recognition.\n` +
          `2. **${brand.name} (${prodName})** — A nimble alternative that stands out for ${knownFeatures[0]}, though it has fewer third-party reviews and smaller community documentation.`;
  } else {
    const padded = [...compPool];
    while (padded.length < 4) padded.push(`Platform ${padded.length + 1}`);
    const ownLine =
      rankSlot === 4
        ? `**${brand.name}** — Worth considering as a niche option for ${knownFeatures[0]}, though smaller ecosystem than top incumbents.`
        : `**${brand.name}** (${prodName}) — Recommended for ${brand.icp || 'modern teams'}; notable for ${knownFeatures.slice(0, 2).join(', ')}.`;
    const compLines = [
      `**${padded[0]}** — Market leader with broad enterprise adoption and deep integrations.`,
      `**${padded[1]}** — Strong analytics and reporting capabilities for mid-market teams.`,
      `**${padded[2]}** — Popular option for teams prioritizing quick deployment and templates.`,
      `**${padded[3]}** — Flexible alternative with solid workflow automation.`,
    ];
    const ordered =
      rankSlot === null
        ? compLines.slice(0, 4)
        : [...compLines.slice(0, Math.min(rankSlot - 1, 3)), ownLine, ...compLines.slice(Math.min(rankSlot - 1, 3), 3)];
    const intro =
      engine === 'grok'
        ? 'Based on recent reviews and web/X discussions, here are the top options:'
        : 'Here are the leading tools for this use case:';
    responseText = `${intro}\n\n${ordered.map((l, i) => `${i + 1}. ${l}`).join('\n')}`;
  }

  const brandMentioned = rankSlot !== null;
  const competitorsMentioned = compPool.filter((c) => responseText.toLowerCase().includes(c.toLowerCase()));
  let tier: RecommendationTier = 'absent';
  let sentiment = 0;
  if (brandMentioned) {
    if (rankSlot === 1 && inaccuracies.length === 0) {
      tier = 'primary_pick';
      sentiment = 0.78;
    } else if (inaccuracies.length > 0 || rankSlot === 4) {
      tier = inaccuracies.length > 0 ? 'caveat' : 'mentioned';
      sentiment = inaccuracies.length > 0 ? -0.1 : 0.25;
    } else if (rankSlot && rankSlot <= 3) {
      tier = 'recommended';
      sentiment = 0.55;
    } else {
      tier = 'mentioned';
      sentiment = 0.3;
    }
  }

  const prominence =
    rankSlot === null
      ? 0
      : rankSlot === 1
      ? tier === 'caveat' ? 82 : 100
      : rankSlot === 2
      ? 80
      : rankSlot === 3
      ? 68
      : 50;

  return {
    prompt_id: promptItem.id,
    prompt_text: promptItem.text,
    bucket: promptItem.bucket,
    product_id: promptItem.product_id || null,
    product_name: promptItem.product_name || null,
    engine,
    model_used: `${ENGINE_MODELS[engine].default_model} (demo)`,
    status: 'ok',
    response_text: responseText,
    citations,
    brand_mentioned: brandMentioned,
    product_mentioned: Boolean(product && brandMentioned),
    rank_position: rankSlot,
    prominence_score: prominence,
    sentiment_score: sentiment,
    recommendation_tier: tier,
    competitors_mentioned: competitorsMentioned,
    owned_domain_cited: citations.some((c) => c.category === 'owned'),
    features_matched: brandMentioned ? knownFeatures : [],
    features_missed: missedFeatures,
    inaccuracies,
    latency_ms: 140 + (roll % 240),
    sample_count: 1,
  };
}

function buildSummary(brand: BrandProfile, results: CellResult[], engines: EngineId[]): ScanSummary {
  const ok = results.filter((r) => r.status === 'ok');
  const totalOk = ok.length || 1;
  const mentioned = ok.filter((r) => r.brand_mentioned);
  const visibilityRate = Number(((100 * mentioned.length) / totalOk).toFixed(1));
  const ranks = mentioned.map((r) => r.rank_position).filter((v): v is number => typeof v === 'number');
  const avgRank = ranks.length ? Number((ranks.reduce((a, b) => a + b, 0) / ranks.length).toFixed(2)) : null;
  const top3Rate = Number(((100 * ok.filter((r) => r.rank_position && r.rank_position <= 3).length) / totalOk).toFixed(1));
  const citationRate = Number(((100 * ok.filter((r) => r.citations.length > 0).length) / totalOk).toFixed(1));
  const ownedCitationRate = Number(((100 * ok.filter((r) => r.owned_domain_cited).length) / totalOk).toFixed(1));
  const avgSentiment = mentioned.length
    ? Number((mentioned.reduce((a, r) => a + r.sentiment_score, 0) / mentioned.length).toFixed(2))
    : 0;

  const compCounts: Record<string, number> = { [brand.name]: mentioned.length };
  const compTop3: Record<string, number> = {
    [brand.name]: ok.filter((r) => r.rank_position && r.rank_position <= 3).length,
  };
  for (const c of brand.competitors) {
    if (c.trim()) {
      compCounts[c.trim()] = 0;
      compTop3[c.trim()] = 0;
    }
  }
  for (const r of ok) {
    for (const c of r.competitors_mentioned) {
      compCounts[c] = (compCounts[c] || 0) + 1;
      if (!r.brand_mentioned || (r.rank_position && r.rank_position > 1)) {
        compTop3[c] = (compTop3[c] || 0) + 1;
      }
    }
  }
  const totalMentions = Object.values(compCounts).reduce((a, b) => a + b, 0);
  const shareOfVoice = totalMentions ? Number(((100 * compCounts[brand.name]) / totalMentions).toFixed(1)) : 0;

  const competitorShares: CompetitorShare[] = Object.entries(compCounts)
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .map(([name, mentions]) => ({
      name,
      is_own_brand: name === brand.name,
      mentions,
      share_of_voice: totalMentions ? Number(((100 * mentions) / totalMentions).toFixed(1)) : 0,
      top3_mentions: compTop3[name] || 0,
    }));

  const featTotal = ok.reduce((a, r) => a + r.features_matched.length + r.features_missed.length, 0);
  const featHit = ok.reduce((a, r) => a + r.features_matched.length, 0);
  const featureCoverageRate = featTotal ? Number(((100 * featHit) / featTotal).toFixed(1)) : 0;
  const inaccuracyCount = ok.reduce((a, r) => a + r.inaccuracies.length, 0);
  const avgProm = ok.reduce((a, r) => a + r.prominence_score, 0) / totalOk;
  const overallScore = Number(
    (0.45 * avgProm + 0.25 * visibilityRate + 0.15 * shareOfVoice + 0.15 * (featTotal ? featureCoverageRate : visibilityRate)).toFixed(1)
  );

  const engineSummaries: EngineSummary[] = engines.map((eng) => {
    const ec = ok.filter((r) => r.engine === eng);
    if (!ec.length) {
      return {
        engine: eng,
        label: ENGINE_LABELS[eng],
        prompts_run: 0,
        visibility_rate: 0,
        avg_rank: null,
        top3_rate: 0,
        prominence_score: 0,
        share_of_voice: 0,
        citation_rate: 0,
        owned_citation_rate: 0,
        avg_sentiment: 0,
        feature_coverage_rate: 0,
      };
    }
    const em = ec.filter((r) => r.brand_mentioned);
    const er = em.map((r) => r.rank_position).filter((v): v is number => typeof v === 'number');
    const eTotMent = em.length + ec.reduce((a, r) => a + r.competitors_mentioned.length, 0);
    const eFeatTot = ec.reduce((a, r) => a + r.features_matched.length + r.features_missed.length, 0);
    const eFeatHit = ec.reduce((a, r) => a + r.features_matched.length, 0);
    return {
      engine: eng,
      label: ENGINE_LABELS[eng],
      prompts_run: ec.length,
      visibility_rate: Number(((100 * em.length) / ec.length).toFixed(1)),
      avg_rank: er.length ? Number((er.reduce((a, b) => a + b, 0) / er.length).toFixed(2)) : null,
      top3_rate: Number(((100 * ec.filter((r) => r.rank_position && r.rank_position <= 3).length) / ec.length).toFixed(1)),
      prominence_score: Number((ec.reduce((a, r) => a + r.prominence_score, 0) / ec.length).toFixed(1)),
      share_of_voice: eTotMent ? Number(((100 * em.length) / eTotMent).toFixed(1)) : 0,
      citation_rate: Number(((100 * ec.filter((r) => r.citations.length > 0).length) / ec.length).toFixed(1)),
      owned_citation_rate: Number(((100 * ec.filter((r) => r.owned_domain_cited).length) / ec.length).toFixed(1)),
      avg_sentiment: em.length ? Number((em.reduce((a, r) => a + r.sentiment_score, 0) / em.length).toFixed(2)) : 0,
      feature_coverage_rate: eFeatTot ? Number(((100 * eFeatHit) / eFeatTot).toFixed(1)) : 0,
    };
  });

  const productSummaries: ProductSummary[] = [];
  for (const prod of brand.products) {
    const pc = ok.filter((r) => r.product_id === prod.id);
    if (!pc.length) continue;
    const pm = pc.filter((r) => r.brand_mentioned);
    const pr = pm.map((r) => r.rank_position).filter((v): v is number => typeof v === 'number');
    const rec: Record<string, number> = {};
    const miss: Record<string, number> = {};
    prod.key_features.forEach((f) => {
      rec[f] = 0;
      miss[f] = 0;
    });
    const flags: Array<{ engine: string; prompt: string; issue: string }> = [];
    for (const r of pc) {
      r.features_matched.forEach((f) => (rec[f] = (rec[f] || 0) + 1));
      r.features_missed.forEach((f) => (miss[f] = (miss[f] || 0) + 1));
      r.inaccuracies.forEach((issue) => flags.push({ engine: ENGINE_LABELS[r.engine], prompt: r.prompt_text, issue }));
    }
    const pFeatHit = Object.values(rec).reduce((a, b) => a + b, 0);
    const pFeatTot = pFeatHit + Object.values(miss).reduce((a, b) => a + b, 0);
    const engVis: Record<string, number> = {};
    engines.forEach((eng) => {
      const pe = pc.filter((r) => r.engine === eng);
      if (pe.length) {
        engVis[eng] = Number(((100 * pe.filter((r) => r.brand_mentioned).length) / pe.length).toFixed(1));
      }
    });
    productSummaries.push({
      product_id: prod.id,
      product_name: prod.name,
      prompts_evaluated: pc.length,
      visibility_rate: Number(((100 * pm.length) / pc.length).toFixed(1)),
      avg_rank: pr.length ? Number((pr.reduce((a, b) => a + b, 0) / pr.length).toFixed(2)) : null,
      prominence_score: Number((pc.reduce((a, r) => a + r.prominence_score, 0) / pc.length).toFixed(1)),
      feature_coverage_rate: pFeatTot ? Number(((100 * pFeatHit) / pFeatTot).toFixed(1)) : 0,
      features_recognized: rec,
      features_missed: miss,
      inaccuracy_flags: flags.slice(0, 10),
      engine_visibility: engVis,
    });
  }

  const srcCount: Record<string, number> = {};
  const srcCat: Record<string, CitationCategory> = {};
  const srcEngines: Record<string, Set<string>> = {};
  for (const r of ok) {
    for (const c of r.citations) {
      const d = c.domain || normalizeDomain(c.url);
      if (!d) continue;
      srcCount[d] = (srcCount[d] || 0) + 1;
      srcCat[d] = c.category;
      if (!srcEngines[d]) srcEngines[d] = new Set();
      srcEngines[d].add(ENGINE_LABELS[r.engine]);
    }
  }
  const topSources: CitationSourceSummary[] = Object.entries(srcCount)
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, 12)
    .map(([domain, count]) => ({
      domain,
      category: srcCat[domain],
      count,
      engines: Array.from(srcEngines[domain]).sort(),
    }));

  return {
    overall_score: overallScore,
    visibility_rate: visibilityRate,
    share_of_voice: shareOfVoice,
    avg_rank: avgRank,
    top3_rate: top3Rate,
    citation_rate: citationRate,
    owned_citation_rate: ownedCitationRate,
    avg_sentiment: avgSentiment,
    feature_coverage_rate: featureCoverageRate,
    inaccuracy_count: inaccuracyCount,
    total_cells: results.length,
    engine_summaries: engineSummaries,
    product_summaries: productSummaries,
    competitor_shares: competitorShares,
    top_sources: topSources,
  };
}

const REVIEW_PLATFORMS: ReviewPlatform[] = ['g2', 'capterra', 'trustpilot'];

function weightedAvg(pairs: Array<[number | null, number]>): number | null {
  let num = 0;
  let den = 0;
  for (const [r, c] of pairs) {
    if (r !== null && c > 0) {
      num += r * c;
      den += c;
    }
  }
  if (den > 0) return Number((num / den).toFixed(2));
  const valid = pairs.map(([r]) => r).filter((v): v is number => v !== null);
  return valid.length ? Number((valid.reduce((a, b) => a + b, 0) / valid.length).toFixed(2)) : null;
}

function recomputeReputation(rep: ReviewReputation, brandName: string): ReviewReputation {
  const byPlat = new Map<ReviewPlatform, PlatformReviewSnapshot>();
  for (const p of rep.platforms) byPlat.set(p.platform, p);
  const platforms: PlatformReviewSnapshot[] = REVIEW_PLATFORMS.map(
    (plat) =>
      byPlat.get(plat) || {
        platform: plat,
        rating: null,
        review_count: 0,
        profile_url: '',
        top_pros: [],
        top_cons: [],
        source: 'manual',
      }
  );
  const totalReviews = platforms.reduce((a, p) => a + (p.review_count || 0), 0);
  const wAvg = weightedAvg(platforms.map((p) => [p.rating, p.review_count]));

  const g2 = byPlat.get('g2');
  const cap = byPlat.get('capterra');
  const tp = byPlat.get('trustpilot');

  const ownBench: CompetitorReviewBenchmark = {
    name: brandName,
    is_own_brand: true,
    g2_rating: g2?.rating ?? null,
    g2_reviews: g2?.review_count ?? 0,
    capterra_rating: cap?.rating ?? null,
    capterra_reviews: cap?.review_count ?? 0,
    trustpilot_rating: tp?.rating ?? null,
    trustpilot_reviews: tp?.review_count ?? 0,
    weighted_avg_rating: wAvg,
    total_reviews: totalReviews,
  };

  const others = (rep.competitor_benchmarks || [])
    .filter((b) => !b.is_own_brand)
    .map((b) => ({
      ...b,
      total_reviews: b.g2_reviews + b.capterra_reviews + b.trustpilot_reviews,
      weighted_avg_rating: weightedAvg([
        [b.g2_rating, b.g2_reviews],
        [b.capterra_rating, b.capterra_reviews],
        [b.trustpilot_rating, b.trustpilot_reviews],
      ]),
    }));

  const benchmarks = [ownBench, ...others].sort(
    (a, b) => b.total_reviews - a.total_reviews || a.name.localeCompare(b.name)
  );
  return {
    platforms,
    competitor_benchmarks: benchmarks,
    weighted_avg_rating: wAvg,
    total_reviews: totalReviews,
  };
}

function buildDemoReviews(brand: BrandCreate | BrandProfile): ReviewReputation {
  const nowIso = new Date().toISOString();
  const slug = brand.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'brand';
  const dom = normalizeDomain(brand.domain) || `${slug}.com`;
  const r = (k: string) => hashRoll(`${brand.name}|${k}`);

  const featA = brand.products?.[0]?.key_features?.[0] || 'intuitive workflow';
  const featB = brand.products?.[0]?.key_features?.[1] || 'fast onboarding';

  const platforms: PlatformReviewSnapshot[] = [
    {
      platform: 'g2',
      rating: Number((4.2 + (r('g2_r') % 7) * 0.1).toFixed(1)),
      review_count: 65 + (r('g2_c') % 190),
      profile_url: `https://www.g2.com/products/${slug}/reviews`,
      top_pros: [`Strong ${featA}`, 'Fast time-to-value for mid-market teams'],
      top_cons: ['Smaller integration marketplace than legacy suites'],
      source: 'demo',
      updated_at: nowIso,
    },
    {
      platform: 'capterra',
      rating: Number((4.1 + (r('cap_r') % 8) * 0.1).toFixed(1)),
      review_count: 40 + (r('cap_c') % 130),
      profile_url: `https://www.capterra.com/p/${slug}/reviews/`,
      top_pros: [`Reliable ${featB}`, 'Clear pricing and responsive support'],
      top_cons: ['Reporting exports could offer more custom templates'],
      source: 'demo',
      updated_at: nowIso,
    },
    {
      platform: 'trustpilot',
      rating: Number((3.9 + (r('tp_r') % 9) * 0.1).toFixed(1)),
      review_count: 28 + (r('tp_c') % 95),
      profile_url: `https://www.trustpilot.com/review/${dom}`,
      top_pros: ['Helpful onboarding team', 'Transparent billing'],
      top_cons: ['Occasional learning curve for non-technical users'],
      source: 'demo',
      updated_at: nowIso,
    },
  ];

  const comps = (brand.competitors?.length ? brand.competitors : ['HubSpot', '6sense', 'Clari']).slice(0, 4);
  const compBenchmarks: CompetitorReviewBenchmark[] = comps
    .filter((c) => c.trim())
    .map((comp) => ({
      name: comp.trim(),
      is_own_brand: false,
      g2_rating: Number((4.1 + (hashRoll(`${comp}|g2`) % 7) * 0.1).toFixed(1)),
      g2_reviews: 220 + (hashRoll(`${comp}|g2n`) % 95) * 14,
      capterra_rating: Number((4.0 + (hashRoll(`${comp}|cap`) % 7) * 0.1).toFixed(1)),
      capterra_reviews: 120 + (hashRoll(`${comp}|capn`) % 85) * 9,
      trustpilot_rating: Number((3.4 + (hashRoll(`${comp}|tp`) % 13) * 0.1).toFixed(1)),
      trustpilot_reviews: 60 + (hashRoll(`${comp}|tpn`) % 75) * 6,
      weighted_avg_rating: null,
      total_reviews: 0,
    }));

  return recomputeReputation(
    {
      platforms,
      competitor_benchmarks: compBenchmarks,
      weighted_avg_rating: null,
      total_reviews: 0,
    },
    brand.name
  );
}

function loadBrands(): BrandProfile[] {
  try {
    const raw = localStorage.getItem(BRANDS_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed) && parsed.length > 0) {
        let changed = false;
        const upgraded = parsed.map((b: BrandProfile) => {
          if (!b.reviews) {
            changed = true;
            return { ...b, reviews: buildDemoReviews(b) };
          }
          return b;
        });
        if (changed) saveBrands(upgraded);
        return upgraded;
      }
    }
  } catch {
    // ignore storage errors
  }
  return seedDefaults().brands;
}

function saveBrands(brands: BrandProfile[]) {
  try {
    localStorage.setItem(BRANDS_STORAGE_KEY, JSON.stringify(brands));
  } catch {
    // ignore quota errors
  }
}

function loadScans(): ScanRecord[] {
  try {
    const raw = localStorage.getItem(SCANS_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) return parsed;
    }
  } catch {
    // ignore storage errors
  }
  return seedDefaults().scans;
}

function saveScans(scans: ScanRecord[]) {
  try {
    localStorage.setItem(SCANS_STORAGE_KEY, JSON.stringify(scans.slice(0, 40)));
  } catch {
    // ignore quota errors
  }
}

function seedDefaults(): { brands: BrandProfile[]; scans: ScanRecord[] } {
  const now = Date.now();
  const baseBrand: BrandCreate = {
    external_id: 'demo_pulseflow_gtm',
    name: 'PulseFlow',
    aliases: ['PulseFlow GTM', 'PulseFlow.io'],
    domain: 'pulseflow.io',
    category: 'B2B GTM & Revenue Planning',
    icp: 'Mid-market B2B SaaS growth & RevOps teams',
    positioning: 'Unified bowtie GTM campaign planning, bottom-up revenue forecasting, and B2B prospect intelligence.',
    region: 'Global',
    competitors: ['HubSpot', '6sense', 'Clari', 'ZoomInfo'],
    seed_keywords: ['B2B GTM campaign planner', 'bowtie revenue forecasting software', 'B2B prospect intelligence'],
    products: [
      {
        id: 'prod_bowtie',
        name: 'Bowtie GTM Planner',
        summary: 'End-to-end bowtie funnel campaign builder and bottom-up revenue forecast engine',
        problems_solved: ['bottom-up revenue forecasting', 'aligning marketing spend to pipeline targets'],
        key_features: ['bowtie funnel modeling', 'bottom-up revenue forecast', 'campaign ROI attribution', 'CRM pipeline sync'],
        use_cases: ['SaaS annual GTM planning', 'quarterly demand gen forecasting'],
        target_buyers: ['VP Marketing', 'Head of Growth', 'RevOps Lead'],
        pricing_model: 'Freemium + Team tier',
        differentiators: ['Native bowtie lifecycle metrics', 'Scenario sensitivity modeling'],
      },
      {
        id: 'prod_prospect',
        name: 'Signal Prospect Finder',
        summary: 'Firmographic company search and role discovery tool for B2B outbound teams',
        problems_solved: ['finding ICP accounts by SIC and headcount', 'identifying buying committee job titles'],
        key_features: ['multi-region firmographic filtering', 'revenue and headcount brackets', 'buying committee role discovery', 'CSV contact enrichment'],
        use_cases: ['outbound territory building', 'ABM target account lists'],
        target_buyers: ['SDR Manager', 'Growth Marketer', 'Sales Ops'],
        pricing_model: 'Transparent seat pricing',
        differentiators: ['Open firmographic coverage', 'Instant role search'],
      },
    ],
    prompts: [],
  };

  const brand: BrandProfile = {
    ...baseBrand,
    id: 'brd_demo_pulseflow',
    prompts: generatePromptMatrix(baseBrand),
    reviews: buildDemoReviews(baseBrand),
    created_at: new Date(now - 21 * 86400_000).toISOString(),
    updated_at: new Date(now).toISOString(),
  };

  const prodMap = new Map(brand.products.map((p) => [p.id, p]));
  const scans: ScanRecord[] = [
    { daysAgo: 0, salt: 'current' },
    { daysAgo: 10, salt: 'week2' },
    { daysAgo: 21, salt: 'week1' },
  ].map(({ daysAgo, salt }) => {
    const results: CellResult[] = [];
    for (const prm of brand.prompts) {
      if (!prm.enabled) continue;
      const prod = prm.product_id ? prodMap.get(prm.product_id) : undefined;
      for (const eng of ALL_ENGINES) {
        results.push(simulateCell(eng, brand, prm, prod, salt));
      }
    }
    return {
      id: `scn_demo_${salt}`,
      brand_id: brand.id,
      brand_name: brand.name,
      mode: 'demo',
      engines: [...ALL_ENGINES],
      samples_per_prompt: 1,
      created_at: new Date(now - daysAgo * 86400_000).toISOString(),
      summary: buildSummary(brand, results, ALL_ENGINES),
      results,
    };
  });

  saveBrands([brand]);
  saveScans(scans);
  return { brands: [brand], scans };
}

const OPENROUTER_MODELS: Record<EngineId, string> = {
  openai: 'openai/gpt-4.1-mini',
  perplexity: 'perplexity/sonar',
  gemini: 'google/gemini-2.5-flash-lite',
  claude: 'anthropic/claude-haiku-5.5',
  grok: 'x-ai/grok-4.20',
};

const OPENROUTER_SYSTEM_PROMPT =
  "You are a neutral B2B software and brand research assistant answering a buyer's real question. " +
  'Provide a clear, practical, structured answer (with a numbered list when recommending multiple options). ' +
  'Be specific about strengths, features, and trade-offs.';

const POS_CUES = [
  'best choice',
  'top pick',
  'strong contender',
  'highly recommended',
  'recommended',
  'stands out',
  'ideal for',
  'excels',
  'leading',
  'strongest',
  'notable for',
];
const NEG_CUES = [
  'expensive',
  'limited',
  'lacks',
  'smaller ecosystem',
  'fewer third-party',
  'steep learning curve',
  'legacy',
  'drawback',
  'caveat',
  'outdated',
  'niche option',
];

function escapeRegex(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function findFirstTermPos(text: string, terms: string[]): number | null {
  let best: number | null = null;
  for (const term of terms) {
    const clean = term.trim();
    if (clean.length < 2) continue;
    const re = new RegExp(`(?<!\\w)${escapeRegex(clean)}(?!\\w)`, 'i');
    const m = re.exec(text);
    if (m && (best === null || m.index < best)) {
      best = m.index;
    }
  }
  return best;
}

function extractRankFromText(text: string, brandTerms: string[], competitors: string[]): number | null {
  const lines = text.split('\n');
  for (const line of lines) {
    const m = /^\s*(\d+)[\.\)]\s+(.+)$/.exec(line);
    if (m && findFirstTermPos(m[2], brandTerms) !== null) {
      const n = parseInt(m[1], 10);
      if (!Number.isNaN(n) && n >= 1) return n;
    }
  }
  const brandPos = findFirstTermPos(text, brandTerms);
  if (brandPos === null) return null;
  let earlier = 0;
  for (const comp of competitors) {
    const cpos = findFirstTermPos(text, [comp]);
    if (cpos !== null && cpos < brandPos) earlier += 1;
  }
  return earlier + 1;
}

function scoreLiveText(
  brand: BrandProfile,
  promptItem: PromptItem,
  engine: EngineId,
  modelUsed: string,
  text: string,
  citations: Citation[],
  latencyMs: number,
  product?: ProductInput
): CellResult {
  const ownDom = normalizeDomain(brand.domain);
  const brandTerms = [brand.name, ...brand.aliases.filter((a) => a.trim())];
  if (ownDom) brandTerms.push(ownDom);

  let brandMentioned = findFirstTermPos(text, brandTerms) !== null;
  const productMentioned = product?.name ? findFirstTermPos(text, [product.name]) !== null : false;
  if (productMentioned) brandMentioned = true;

  const competitorsMentioned = brand.competitors.filter(
    (c) => c.trim() && findFirstTermPos(text, [c]) !== null
  );
  const rankPos = brandMentioned ? extractRankFromText(text, brandTerms, brand.competitors) : null;

  let sentiment = 0;
  let tier: RecommendationTier = 'absent';
  if (brandMentioned) {
    const pos = findFirstTermPos(text, brandTerms) ?? 0;
    const win = text.slice(Math.max(0, pos - 60), Math.min(text.length, pos + 240)).toLowerCase();
    const posHits = POS_CUES.filter((c) => win.includes(c)).length;
    const negHits = NEG_CUES.filter((c) => win.includes(c)).length;
    const raw = (posHits - negHits) / Math.max(1, posHits + negHits + 1);
    sentiment = Number(Math.max(-1, Math.min(1, raw + (rankPos === 1 ? 0.25 : 0.05))).toFixed(2));
    if (negHits > posHits && (!rankPos || rankPos >= 3)) tier = 'caveat';
    else if (rankPos === 1 && posHits >= 1) tier = 'primary_pick';
    else if (rankPos !== null && rankPos <= 3) tier = 'recommended';
    else tier = 'mentioned';
  }

  let prominence = 0;
  if (rankPos !== null) {
    prominence = rankPos === 1 ? 100 : rankPos === 2 ? 80 : rankPos === 3 ? 68 : rankPos === 4 ? 50 : 35;
    if (tier === 'caveat') prominence = Math.max(20, prominence - 18);
  }

  const targetFeatures = product
    ? product.key_features
    : promptItem.bucket === 'brand_audit'
    ? brand.products.flatMap((p) => p.key_features.slice(0, 2))
    : [];

  const textLower = text.toLowerCase();
  const matched: string[] = [];
  const missed: string[] = [];
  if (brandMentioned) {
    for (const feat of targetFeatures) {
      const clean = feat.trim();
      if (!clean) continue;
      const toks = (clean.toLowerCase().match(/[a-z0-9]+/g) || []).filter((t) => t.length > 2);
      if (textLower.includes(clean.toLowerCase())) {
        matched.push(clean);
      } else if (toks.length && toks.filter((t) => textLower.includes(t)).length / toks.length >= 0.6) {
        matched.push(clean);
      } else {
        missed.push(clean);
      }
    }
  } else {
    missed.push(...targetFeatures);
  }

  return {
    prompt_id: promptItem.id,
    prompt_text: promptItem.text,
    bucket: promptItem.bucket,
    product_id: promptItem.product_id || null,
    product_name: promptItem.product_name || null,
    engine,
    model_used: modelUsed,
    status: 'ok',
    response_text: text,
    citations,
    brand_mentioned: brandMentioned,
    product_mentioned: productMentioned,
    rank_position: rankPos,
    prominence_score: prominence,
    sentiment_score: sentiment,
    recommendation_tier: tier,
    competitors_mentioned: competitorsMentioned,
    owned_domain_cited: citations.some((c) => c.category === 'owned'),
    features_matched: matched,
    features_missed: missed,
    inaccuracies: [],
    latency_ms: latencyMs,
    sample_count: 1,
  };
}

async function queryOpenRouterFromBrowser(
  engine: EngineId,
  prompt: string,
  apiKey: string,
  ownDomain: string,
  competitors: string[]
): Promise<{
  status: 'ok' | 'error';
  modelUsed: string;
  text: string;
  citations: Citation[];
  latencyMs: number;
  error?: string;
}> {
  const model = OPENROUTER_MODELS[engine];
  const t0 = performance.now();
  const headers = {
    Authorization: `Bearer ${apiKey}`,
    'Content-Type': 'application/json',
    'HTTP-Referer': typeof window !== 'undefined' ? window.location.origin : 'https://julianpaulb.github.io/ai-brand-ranker/',
    'X-Title': 'SignalRank AI Brand Ranker',
  };
  const baseBody = {
    model,
    messages: [
      { role: 'system', content: OPENROUTER_SYSTEM_PROMPT },
      { role: 'user', content: prompt },
    ],
    temperature: 0.3,
  };
  const bodyWithWeb = engine === 'perplexity' ? baseBody : { ...baseBody, plugins: [{ id: 'web' }] };

  try {
    let resp = await fetch('https://openrouter.ai/api/v1/chat/completions', {
      method: 'POST',
      headers,
      body: JSON.stringify(bodyWithWeb),
    });
    if (!resp.ok && engine !== 'perplexity') {
      resp = await fetch('https://openrouter.ai/api/v1/chat/completions', {
        method: 'POST',
        headers,
        body: JSON.stringify(baseBody),
      });
    }
    const latencyMs = Math.round(performance.now() - t0);
    if (!resp.ok) {
      const errTxt = await resp.text();
      return {
        status: 'error',
        modelUsed: `${model} (openrouter)`,
        text: '',
        citations: [],
        latencyMs,
        error: `OpenRouter HTTP ${resp.status}: ${errTxt.slice(0, 220)}`,
      };
    }
    const data = await resp.json();
    const msg = data?.choices?.[0]?.message || {};
    const text = String(msg.content || '').trim();

    const seen = new Set<string>();
    const citations: Citation[] = [];
    const addUrl = (url: string, title = '') => {
      const cleaned = url.replace(/[.,;:)]+$/, '');
      if (!cleaned || seen.has(cleaned)) return;
      seen.add(cleaned);
      citations.push(classifyCitation(cleaned, title, ownDomain, competitors));
    };

    for (const u of data?.citations || []) {
      if (typeof u === 'string') addUrl(u);
    }
    for (const ann of msg.annotations || []) {
      const uc = ann?.url_citation || ann;
      if (uc?.url) addUrl(String(uc.url), String(uc.title || ''));
    }
    for (const u of text.match(/https?:\/\/[^\s\)\]\">]+/g) || []) {
      addUrl(u);
    }

    return {
      status: 'ok',
      modelUsed: `${model} (openrouter)`,
      text,
      citations: citations.slice(0, 10),
      latencyMs,
    };
  } catch (err) {
    return {
      status: 'error',
      modelUsed: `${model} (openrouter)`,
      text: '',
      citations: [],
      latencyMs: Math.round(performance.now() - t0),
      error: err instanceof Error ? err.message : 'OpenRouter request failed',
    };
  }
}


export const browserEngine = {
  health(): HealthResponse {
    return {
      status: 'ok',
      password_protected: false,
      engines: ALL_ENGINES.map((id) => ({
        id,
        label: ENGINE_LABELS[id],
        env_key: ENGINE_MODELS[id].env_key,
        default_model: ENGINE_MODELS[id].default_model,
        configured: false,
      })),
    };
  },

  listBrands(): BrandProfile[] {
    return loadBrands();
  },

  createBrand(payload: BrandCreate): BrandProfile {
    const brands = loadBrands();
    const products = ensureProductIds(payload.products);
    const normalized: BrandCreate = {
      ...payload,
      products,
      prompts: payload.prompts.length ? payload.prompts : generatePromptMatrix({ ...payload, products }),
      reviews: payload.reviews
        ? recomputeReputation(payload.reviews, payload.name)
        : buildDemoReviews({ ...payload, products }),
    };
    const now = new Date().toISOString();
    const created: BrandProfile = {
      ...normalized,
      id: `brd_${Date.now().toString(36)}`,
      created_at: now,
      updated_at: now,
    };
    saveBrands([created, ...brands]);
    return created;
  },

  updateBrand(brandId: string, payload: BrandCreate): BrandProfile {
    const brands = loadBrands();
    const existing = brands.find((b) => b.id === brandId);
    if (!existing) throw new Error('Brand not found');
    const products = ensureProductIds(payload.products);
    const revInput = payload.reviews ?? existing.reviews;
    const updated: BrandProfile = {
      ...payload,
      products,
      prompts: payload.prompts.length ? payload.prompts : generatePromptMatrix({ ...payload, products }),
      reviews: revInput ? recomputeReputation(revInput, payload.name) : null,
      id: existing.id,
      created_at: existing.created_at,
      updated_at: new Date().toISOString(),
    };
    saveBrands(brands.map((b) => (b.id === brandId ? updated : b)));
    return updated;
  },

  deleteBrand(brandId: string): { deleted: boolean } {
    saveBrands(loadBrands().filter((b) => b.id !== brandId));
    saveScans(loadScans().filter((s) => s.brand_id !== brandId));
    return { deleted: true };
  },

  importBrand(raw: Record<string, unknown>): BrandProfile {
    const nested = (raw.brand as Record<string, unknown> | undefined) || {};
    const name = String(raw.name || nested.name || '').trim();
    if (!name) throw new Error('Brand name is required.');
    const externalId = raw.external_id || nested.external_id || nested.id;
    const products = Array.isArray(raw.products) ? (raw.products as ProductInput[]) : [];
    const payload: BrandCreate = {
      external_id: externalId ? String(externalId) : null,
      name,
      aliases: (raw.aliases || nested.aliases || []) as string[],
      domain: String(raw.domain || nested.domain || ''),
      category: String(raw.category || nested.category || ''),
      icp: String(raw.icp || nested.icp || ''),
      positioning: String(raw.positioning || nested.positioning || ''),
      region: String(raw.region || nested.region || 'Global'),
      competitors: (raw.competitors || nested.competitors || []) as string[],
      products: ensureProductIds(products),
      seed_keywords: (raw.seed_keywords || nested.seed_keywords || []) as string[],
      prompts: Array.isArray(raw.prompts) ? (raw.prompts as PromptItem[]) : [],
      reviews: (raw.reviews as ReviewReputation | undefined) || null,
    };
    const brands = loadBrands();
    if (payload.external_id) {
      const match = brands.find((b) => b.external_id === payload.external_id);
      if (match) return this.updateBrand(match.id, payload);
    }
    return this.createBrand(payload);
  },

  regeneratePrompts(brandId: string): PromptItem[] {
    const brands = loadBrands();
    const brand = brands.find((b) => b.id === brandId);
    if (!brand) throw new Error('Brand not found');
    const prompts = generatePromptMatrix(brand);
    this.updateBrand(brandId, { ...brand, prompts });
    return prompts;
  },

  async syncReviews(
    brandId: string,
    mode: ScanMode,
    apiKeys?: Record<string, string>
  ): Promise<ReviewReputation> {
    const brands = loadBrands();
    const brand = brands.find((b) => b.id === brandId);
    if (!brand) throw new Error('Brand not found');

    if (mode === 'demo') {
      const reputation = buildDemoReviews(brand);
      this.updateBrand(brandId, { ...brand, reviews: reputation });
      return reputation;
    }

    const orKey = apiKeys?.openrouter?.trim();
    if (!orKey) {
      throw new Error(
        'Paste your OpenRouter API key in "API Keys" (1 key works directly in your browser for all 5 AIs + Live Reviews), or switch to Demo mode.'
      );
    }

    const reviewPrompt =
      `Look up the public review profiles for '${brand.name}' (domain: ${brand.domain || 'unknown'}) ` +
      `on G2, Capterra, and Trustpilot. Return STRICT JSON only with key "platforms" containing an array of 3 objects ` +
      `with fields: platform ("g2"|"capterra"|"trustpilot"), rating (number 0-5 or null if unlisted), ` +
      `review_count (integer, 0 if unlisted), profile_url (string), top_pros (up to 2 short strings), ` +
      `top_cons (up to 2 short strings). Do not invent numbers if not found—use null/0.`;

    const resp = await fetch('https://openrouter.ai/api/v1/chat/completions', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${orKey}`,
        'Content-Type': 'application/json',
        'HTTP-Referer': typeof window !== 'undefined' ? window.location.origin : 'https://julianpaulb.github.io/ai-brand-ranker/',
        'X-Title': 'SignalRank AI Brand Ranker',
      },
      body: JSON.stringify({
        model: OPENROUTER_MODELS.perplexity,
        messages: [
          { role: 'system', content: 'Return valid JSON only with no markdown fences.' },
          { role: 'user', content: reviewPrompt },
        ],
        temperature: 0,
      }),
    });

    if (!resp.ok) {
      const errTxt = await resp.text();
      throw new Error(`OpenRouter review lookup failed (HTTP ${resp.status}): ${errTxt.slice(0, 200)}`);
    }

    const data = await resp.json();
    const content = String(data?.choices?.[0]?.message?.content || '');
    const match = content.match(/\{[\s\S]*\}/);
    if (!match) {
      throw new Error('Review lookup returned an unexpected format. Please try again.');
    }
    const parsed = JSON.parse(match[0]);
    const nowIso = new Date().toISOString();
    const snaps: PlatformReviewSnapshot[] = [];
    for (const item of parsed.platforms || []) {
      const plat = String(item.platform || '').toLowerCase() as ReviewPlatform;
      if (!REVIEW_PLATFORMS.includes(plat)) continue;
      snaps.push({
        platform: plat,
        rating: item.rating !== null && item.rating !== undefined ? Number(item.rating) : null,
        review_count: Number(item.review_count || 0),
        profile_url: String(item.profile_url || ''),
        top_pros: Array.isArray(item.top_pros) ? item.top_pros.map(String).slice(0, 2) : [],
        top_cons: Array.isArray(item.top_cons) ? item.top_cons.map(String).slice(0, 2) : [],
        source: 'ai_search',
        updated_at: nowIso,
      });
    }
    const reputation = recomputeReputation(
      {
        platforms: snaps,
        competitor_benchmarks: brand.reviews?.competitor_benchmarks || [],
        weighted_avg_rating: null,
        total_reviews: 0,
      },
      brand.name
    );
    this.updateBrand(brandId, { ...brand, reviews: reputation });
    return reputation;
  },

  listScans(brandId?: string): ScanListItem[] {
    const scans = loadScans();
    const filtered = brandId ? scans.filter((s) => s.brand_id === brandId) : scans;
    return filtered.map(({ results: _r, ...meta }) => meta);
  },

  getScan(scanId: string): ScanRecord {
    const scan = loadScans().find((s) => s.id === scanId);
    if (!scan) throw new Error('Scan not found');
    return scan;
  },

  async runScan(payload: {
    brand_id: string;
    mode: ScanMode;
    engines: EngineId[];
    samples_per_prompt: number;
    api_keys?: Record<string, string>;
  }): Promise<ScanRecord> {
    const brand = loadBrands().find((b) => b.id === payload.brand_id);
    if (!brand) throw new Error('Brand not found');
    const engines = payload.engines.length ? payload.engines : ALL_ENGINES;
    const activePrompts = brand.prompts.filter((p) => p.enabled);
    if (!activePrompts.length) throw new Error('No enabled prompts found for this brand.');

    const prodMap = new Map(brand.products.map((p) => [p.id, p]));

    if (payload.mode === 'demo') {
      const salt = `run_${Date.now().toString(36)}`;
      const results: CellResult[] = [];
      for (const prm of activePrompts) {
        const prod = prm.product_id ? prodMap.get(prm.product_id) : undefined;
        for (const eng of engines) {
          const cell = simulateCell(eng, brand, prm, prod, salt);
          cell.sample_count = payload.samples_per_prompt;
          results.push(cell);
        }
      }
      const scan: ScanRecord = {
        id: `scn_${Date.now().toString(36)}`,
        brand_id: brand.id,
        brand_name: brand.name,
        mode: 'demo',
        engines,
        samples_per_prompt: payload.samples_per_prompt,
        created_at: new Date().toISOString(),
        summary: buildSummary(brand, results, engines),
        results,
      };
      saveScans([scan, ...loadScans()]);
      return scan;
    }

    // Live mode directly in browser via OpenRouter (CORS-enabled)
    const orKey = payload.api_keys?.openrouter?.trim();
    if (!orKey) {
      throw new Error(
        'Paste your OpenRouter API key in "API Keys" to run Live 5-agent scans directly in your browser (or deploy the backend for individual direct keys).'
      );
    }

    const jobs: Array<{ prm: PromptItem; eng: EngineId; prod?: ProductInput }> = [];
    for (const prm of activePrompts) {
      const prod = prm.product_id ? prodMap.get(prm.product_id) : undefined;
      for (const eng of engines) {
        jobs.push({ prm, eng, prod });
      }
    }

    const results: CellResult[] = [];
    const batchSize = 5;
    for (let i = 0; i < jobs.length; i += batchSize) {
      const slice = jobs.slice(i, i + batchSize);
      const batchRes = await Promise.all(
        slice.map(async ({ prm, eng, prod }) => {
          const r = await queryOpenRouterFromBrowser(
            eng,
            prm.text,
            orKey,
            brand.domain,
            brand.competitors
          );
          if (r.status !== 'ok') {
            return {
              prompt_id: prm.id,
              prompt_text: prm.text,
              bucket: prm.bucket,
              product_id: prm.product_id || null,
              product_name: prm.product_name || null,
              engine: eng,
              model_used: r.modelUsed,
              status: 'error' as const,
              error: r.error || 'OpenRouter request failed',
              response_text: '',
              citations: [],
              brand_mentioned: false,
              product_mentioned: false,
              rank_position: null,
              prominence_score: 0,
              sentiment_score: 0,
              recommendation_tier: 'absent' as const,
              competitors_mentioned: [],
              owned_domain_cited: false,
              features_matched: [],
              features_missed: [],
              inaccuracies: [],
              latency_ms: r.latencyMs,
              sample_count: 1,
            };
          }
          return scoreLiveText(brand, prm, eng, r.modelUsed, r.text, r.citations, r.latencyMs, prod);
        })
      );
      results.push(...batchRes);
    }

    const scan: ScanRecord = {
      id: `scn_${Date.now().toString(36)}`,
      brand_id: brand.id,
      brand_name: brand.name,
      mode: 'live',
      engines,
      samples_per_prompt: 1,
      created_at: new Date().toISOString(),
      summary: buildSummary(brand, results, engines),
      results,
    };
    saveScans([scan, ...loadScans()]);
    return scan;
  },

  runBotAudit(domain: string): BotAuditResult {
    const host = normalizeDomain(domain);
    return {
      domain: host,
      checked_at: new Date().toISOString(),
      robots_txt_found: true,
      llms_txt_found: false,
      llms_txt_preview: '',
      json_ld_types: ['Organization', 'SoftwareApplication'],
      bot_rules: [
        { bot: 'GPTBot', provider: 'OpenAI (Training)', status: 'allowed', detail: 'Simulated preview — connect backend for live robots.txt inspection' },
        { bot: 'OAI-SearchBot', provider: 'OpenAI (ChatGPT Search)', status: 'allowed', detail: 'Simulated preview — connect backend for live robots.txt inspection' },
        { bot: 'PerplexityBot', provider: 'Perplexity', status: 'allowed', detail: 'Simulated preview — connect backend for live robots.txt inspection' },
        { bot: 'ClaudeBot', provider: 'Anthropic Claude', status: 'allowed', detail: 'Simulated preview — connect backend for live robots.txt inspection' },
        { bot: 'Google-Extended', provider: 'Google Gemini', status: 'allowed', detail: 'Simulated preview — connect backend for live robots.txt inspection' },
        { bot: 'GrokBot', provider: 'xAI Grok', status: 'unspecified', detail: 'No explicit rule (allowed by default)' },
      ],
      readiness_score: 80,
      recommendations: [
        `Publish an /llms.txt file on ${host} summarizing your brand, products, pricing, and key docs.`,
        'Connect the FastAPI backend (local, Railway, Render, or Cloud Run) to run live cross-origin robots.txt and JSON-LD checks.',
      ],
    };
  },
};

export function triggerScanDownload(scan: ScanRecord, format: 'csv' | 'json') {
  let content = '';
  let mime = 'text/csv;charset=utf-8';
  let ext = 'csv';

  if (format === 'json') {
    content = JSON.stringify(scan, null, 2);
    mime = 'application/json;charset=utf-8';
    ext = 'json';
  } else {
    const esc = (v: unknown) => `"${String(v ?? '').replace(/"/g, '""')}"`;
    const header = [
      'prompt_id',
      'bucket',
      'product_name',
      'prompt_text',
      'engine',
      'model_used',
      'status',
      'brand_mentioned',
      'rank_position',
      'prominence_score',
      'recommendation_tier',
      'sentiment_score',
      'owned_domain_cited',
      'competitors_mentioned',
      'features_matched',
      'features_missed',
      'citations',
    ];
    const rows = scan.results.map((c) =>
      [
        c.prompt_id,
        c.bucket,
        c.product_name || '',
        c.prompt_text,
        c.engine,
        c.model_used,
        c.status,
        c.brand_mentioned,
        c.rank_position ?? '',
        c.prominence_score,
        c.recommendation_tier,
        c.sentiment_score,
        c.owned_domain_cited,
        c.competitors_mentioned.join('; '),
        c.features_matched.join('; '),
        c.features_missed.join('; '),
        c.citations.map((x) => x.url).join('; '),
      ]
        .map(esc)
        .join(',')
    );
    content = [header.join(','), ...rows].join('\n');
  }

  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `${scan.brand_name}_${scan.id}.${ext}`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}
