# SignalRank — AI Brand & Product Visibility Tracker

**Live Browser Preview (GitHub Pages):** https://julianpaulb.github.io/ai-brand-ranker/

A standalone, platform-ready web application for measuring how often, how prominently, and how accurately your **brand** and individual **products** rank across the five major AI agents:

- **OpenAI** (Responses API with Web Search)
- **Perplexity** (Sonar API with native citations)
- **Google Gemini** (Gemini API with Google Search grounding)
- **Anthropic Claude** (Messages API with Web Search)
- **xAI Grok** (Grok API with live Web + X/Twitter search)
- **OpenRouter (Recommended 1-Key Option):** Paste a single `OPENROUTER_API_KEY` (either in `.env`/Render or directly inside the **API Keys** modal on GitHub Pages) to run **all 5 AI agents + live G2/Capterra/Trustpilot web-search lookups** through one unified key.

Built to work standalone out of the box (with zero-config SQLite + a realistic **Demo Mode** that requires no API keys) and plug cleanly into an external GTM/marketing platform via REST API (`POST /api/brands/import`, `POST /api/scans`, `GET /api/scans/{id}/summary`, and `?embed=true` view mode).

---

## Key Metrics Tracked

1. **AI Visibility Score (0–100):** Composite benchmark across prominence, mention rate, Share of Voice, and product feature recall.
2. **Mention Rate & Top-3 Rate:** How often your brand appears across buyer discovery, feature, and comparison prompts.
3. **AI Share of Voice (SoV):** Your mentions relative to your tracked competitors across the same prompt set.
4. **Average Rank & Prominence:** Extracts 1st / Top-3 / Listed positions across AI recommendations.
5. **Citation Rate & Source Mix:** Tracks whether agents cite your **owned domain** vs. review sites (G2, Capterra), communities (Reddit, X), editorial guides, or competitors.
6. **Product Feature Recall & Accuracy Flags:** Compares what each AI agent claims your product does against your ground-truth product catalog to uncover feature blind spots and outdated framing.
7. **Review Reputation (G2 · Capterra · Trustpilot):** Tracks star ratings, review volume, top pros/cons, and competitor review benchmarks alongside AI visibility (via manual/JSON input, Demo mode, Outscraper, or search-grounded AI lookup).
8. **AI Crawler & Bot Readiness:** Live domain checker for `robots.txt` (`GPTBot`, `OAI-SearchBot`, `PerplexityBot`, `ClaudeBot`, `Google-Extended`, `GrokBot`), `/llms.txt`, and JSON-LD schema.

---

## Quick Start (Local Development)

### 1. Backend (FastAPI)

```bash
cp .env.example .env
pip install -r requirements.txt
uvicorn backend.main:app --reload --port 8000
```

SQLite (`./ai_brand_ranker.db`) initializes automatically on first boot with a realistic sample brand and historical trend scans. Add any subset of API keys in `.env` (or paste session-only keys via the **API Keys** button in the UI) to run **Live** scans.

### 2. Frontend (React + Vite)

```bash
cd frontend
npm install
npm run dev
```

Open `http://localhost:5173` (Vite proxies `/api/*` directly to `http://127.0.0.1:8000`).

---

## Platform Integration Contract

Integrate with your existing platform in three calls—no UI changes required:

### 1. Push Brand & Products (`POST /api/brands/import`)

Idempotent upsert keyed by `external_id`:

```bash
curl -X POST http://localhost:8000/api/brands/import \
  -H "Content-Type: application/json" \
  -d '{
    "external_id": "platform_brand_01",
    "brand": {
      "name": "Acme Growth",
      "aliases": ["Acme"],
      "domain": "acmegrowth.io",
      "category": "B2B GTM Campaign Planning",
      "icp": "Mid-market B2B SaaS marketing teams",
      "competitors": ["HubSpot", "6sense", "Clari"]
    },
    "products": [
      {
        "id": "prod_bowtie",
        "name": "Bowtie Campaign Planner",
        "summary": "Bottom-up GTM forecasting and funnel planning workspace",
        "problems_solved": ["bottom-up revenue forecasting"],
        "key_features": ["bowtie funnel model", "bottom-up forecast", "CRM sync"],
        "use_cases": ["SaaS annual GTM planning"],
        "target_buyers": ["VP Marketing", "RevOps Lead"],
        "pricing_model": "Freemium + Team tier"
      }
    ],
    "seed_keywords": ["GTM planning software", "bowtie revenue model"]
  }'
```

### 2. Trigger a 5-Agent Scan (`POST /api/scans`)

```bash
curl -X POST http://localhost:8000/api/scans \
  -H "Content-Type: application/json" \
  -d '{
    "brand_id": "<returned_brand_id>",
    "mode": "live",
    "engines": ["openai", "perplexity", "gemini", "claude", "grok"],
    "samples_per_prompt": 1
  }'
```

### 3. Fetch Compact Summary (`GET /api/scans/{scan_id}/summary`)

Returns headline metrics, per-engine scores, per-product feature recall, competitor SoV, and top cited domains.

### Embed Mode

Append `?embed=true` to hide the top navigation chrome when embedding the Visibility Map inside another web platform via iframe.

---

## Deployment

See **[DEPLOY.md](./DEPLOY.md)** for single-service Docker deployment to **Google Cloud Run**, **Railway**, or **Render**.
