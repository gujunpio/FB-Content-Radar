# Group Trend Radar

Internal tool for monitoring public Facebook Groups, ranking trending posts on a 16:9 TV wall and interactive web app, and drafting original Vietnamese content via OpenRouter.

## Implementation Status

- **Phase 0 (Feasibility)**: Completed — MV3 Chrome extension (`assist` mode), Vietnamese/English DOM parser, fixture suite, and live group testing (`docs/phase-0-report.md`).
- **Phase 1 (Backend & Ingest)**: Completed — Cloudflare Workers (Hono), D1 schema & migrations, R2 bounded image ingestion, configurable Hot Score ranking, idempotent `/api/ingest`, and hourly Cron (`docs/phase-1-usage.md`).
- **Phase 2 (Web UI & TV Wall)**: Completed — React 19 + Vite 6 + Tailwind v4 SPA (`/`, `/groups`, `/settings`, `/login`), PBKDF2 + `HttpOnly` session auth with RBAC & rate limiting, and 16:9 no-scroll dark TV wall (`/tv`).
- **Phase 3 (Auto Collector)**: Completed — MV3 `chrome.alarms`-driven Auto collector with pacing, session breaks, stop rules + desktop notifications, `maxPostAgeDays` cutoff, configurable/unlimited daily cap, and upload retry queue (`docs/windows-setup.md`).
- **Phase 4 (AI Generation & Security)**: Completed — AES-256-GCM encrypted OpenRouter API key storage, server-side multimodal Vietnamese content generation with Zod validation + 1 repair retry, anti-prompt-injection framing, daily usage limits, and token/cost logging.

## Repository Layout

- `packages/shared/` — Strict TypeScript + Zod 4 schemas, FNV-1a 64-bit text hashing, and Hot Score formula.
- `apps/extension/` — Manifest V3 Chrome extension (`selectors.ts`, `vi.ts`, `parser/`, `collector/`, `content/`, `background/`, `popup/`, `fixtures/`).
- `apps/worker/` — Cloudflare Worker (Hono) + D1 migrations (`0001`–`0003`) + R2 image proxy + hourly Cron + OpenRouter server-side client.
- `apps/web/` — React 19 + Vite 6 + Tailwind v4 SPA (`Explore`, `Groups`, `Settings`, `TV Wall`, `Login`), served as Workers Static Assets.
- `docs/` — `runbook.md`, `windows-setup.md`, `phase-0-report.md`, `phase-1-usage.md`, `seed-groups.csv`.

## Scripts

```powershell
corepack pnpm install
corepack pnpm db:migrate        # Apply local D1 migrations (0001-0003)
corepack pnpm build             # Build shared, web SPA, extension dist/, and worker check
corepack pnpm typecheck         # Strict TypeScript check across all workspaces
corepack pnpm test              # Run Vitest suites across shared, extension, web, and worker
corepack pnpm dev               # Local Cloudflare Worker dev server (wrangler dev)
corepack pnpm dev:web           # Local Vite dev server for web UI
corepack pnpm dev:ext           # Watch build for Chrome extension
corepack pnpm db:migrate:remote # Apply remote D1 migrations
corepack pnpm deploy            # Build and deploy Worker + Static Assets to *.workers.dev
```
