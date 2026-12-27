# Deploying SignalRank (AI Brand Ranker)

This repository uses a single-service multi-stage `Dockerfile` that builds the React frontend and serves both the `/api/*` endpoints and static UI from FastAPI on `$PORT` (default `8000`).

## Environment Variables

| Variable | Required | Description |
| :--- | :---: | :--- |
| `PORT` | No | Listening port (default `8000`, auto-set by Cloud Run / Railway / Render) |
| `DATABASE_URL` | No | PostgreSQL connection string for persistent cloud storage (defaults to local SQLite if omitted) |
| `APP_PASSWORD` | No | Optional shared password sent via `X-App-Password` header |
| `OPENROUTER_API_KEY` | Recommended (Live) | Single unified key powering **all 5 AI agents + live G2/Capterra/Trustpilot review lookup** via [OpenRouter](https://openrouter.ai/keys) |
| `OPENAI_API_KEY` | Optional (Live) | Direct OpenAI API key (`OPENAI_MODEL` defaults to `gpt-4.1-mini`) |
| `PERPLEXITY_API_KEY` | Live mode | Perplexity Sonar API key (`PERPLEXITY_MODEL` defaults to `sonar`) |
| `GEMINI_API_KEY` | Live mode | Google Gemini API key (`GEMINI_MODEL` defaults to `gemini-2.5-flash`) |
| `ANTHROPIC_API_KEY` | Live mode | Anthropic Claude API key (`ANTHROPIC_MODEL` defaults to `claude-3-7-sonnet-latest`) |
| `XAI_API_KEY` | Live mode | xAI Grok API key (`XAI_MODEL` defaults to `grok-3-mini`) |

> **Tip:** Demo mode works with zero API keys configured, and Live mode runs whichever subset of keys you provide.

---

## Deploy to Railway

1. Connect the `julianpaulb/ai-brand-ranker` GitHub repository in Railway.
2. Railway automatically picks up `railway.json` and builds the multi-stage `Dockerfile`.
3. Optionally attach a Railway PostgreSQL plugin so `DATABASE_URL` persists scans across redeploys.
4. Add your desired AI provider keys under **Variables**.

## Deploy to Render

1. Create a new **Blueprint** or **Web Service** pointing to `julianpaulb/ai-brand-ranker`.
2. Render uses `render.yaml` and the root `Dockerfile`.
3. Set any desired API keys (and optional `DATABASE_URL`) in the Render dashboard.

## Deploy to Google Cloud Run

```bash
gcloud run deploy ai-brand-ranker \
  --source . \
  --region us-east1 \
  --allow-unauthenticated
```
