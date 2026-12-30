# Group Trend Radar — Operations Runbook (Phases 0–4)

## 1. Prerequisites & Workspace Commands

- Node.js 22+ (tested on Node 24)
- `pnpm` via `corepack pnpm` (`pnpm@12.31.0`)

```powershell
corepack pnpm install
corepack pnpm build
corepack pnpm typecheck
corepack pnpm test
```

Root scripts:
- `corepack pnpm dev` — Starts local Cloudflare Worker dev server (`wrangler dev`).
- `corepack pnpm dev:web` — Starts Vite dev server for `apps/web` (proxies `/api/*` to Worker).
- `corepack pnpm dev:ext` — Watch build for the Chrome extension.
- `corepack pnpm db:migrate` — Applies local D1 migrations (`0001_initial_schema.sql`, `0002_auth_sessions.sql`, `0003_ai_settings_seed.sql`).
- `corepack pnpm db:migrate:remote` — Applies remote D1 migrations.
- `corepack pnpm deploy` — Builds the workspace and deploys Worker + Static Assets to `*.workers.dev`.

---

## 2. Backend & Database Setup (Cloudflare Workers + D1 + R2)

### Local Development
1. Copy `apps/worker/.dev.vars.example` to `apps/worker/.dev.vars` (gitignored) and set random values for:
   - `ADMIN_BOOTSTRAP_TOKEN` (used once to create the first admin account on `/login` or call bootstrap APIs)
   - `ENCRYPTION_KEY` (32+ random bytes used to encrypt/decrypt the OpenRouter API key in D1 with AES-256-GCM)
2. Apply local D1 migrations:
   ```powershell
   corepack pnpm db:migrate
   ```
3. Build the web app and start the Worker locally:
   ```powershell
   corepack pnpm build
   corepack pnpm dev
   ```
4. Open `http://127.0.0.1:8787/` in your browser, create the first Admin account using `ADMIN_BOOTSTRAP_TOKEN`, then open **Cài đặt** (`/settings`) to:
   - Issue an **Ingest Token** (`gtr_ing_...`) for the Chrome extension.
   - Issue a **TV Token** (`gtr_tv_...`) for the 16:9 TV Wall (`/tv?token=...`).
   - Save your **OpenRouter API Key** (write-only, encrypted server-side with AES-GCM via `ENCRYPTION_KEY`), select a default model (seeded as `google/gemini-3.1-flash-lite`, configurable or loaded live from OpenRouter), and configure Audience, Brand Voice, and Daily AI Limit.
5. Open **Nhóm** (`/groups`) and click **Import CSV** to import `docs/seed-groups.csv` (or paste your group list).

### Remote Cloudflare Provisioning (`*.workers.dev`)
1. Authenticate with Cloudflare (`npx wrangler login`).
2. Create the D1 database and R2 bucket:
   ```powershell
   corepack pnpm --filter @group-trend-radar/worker exec wrangler d1 create group-trend-radar-db
   corepack pnpm --filter @group-trend-radar/worker exec wrangler r2 bucket create group-trend-radar-images
   ```
3. Put the returned `database_id` into `apps/worker/wrangler.jsonc`.
4. Set production secrets (never commit secrets):
   ```powershell
   corepack pnpm --filter @group-trend-radar/worker exec wrangler secret put ADMIN_BOOTSTRAP_TOKEN
   corepack pnpm --filter @group-trend-radar/worker exec wrangler secret put ENCRYPTION_KEY
   ```
5. Apply remote migrations and deploy:
   ```powershell
   corepack pnpm db:migrate:remote
   corepack pnpm deploy
   ```

---

## 3. Chrome Extension Collector (Windows PC — Assist & Auto Modes)

1. Extension build output lives at `apps/extension/dist/`.
2. Open `chrome://extensions` in a dedicated Chrome profile, enable **Developer mode**, click **Load unpacked**, and select `apps/extension/dist`.
3. Configure **Worker Base URL** and **Ingest Token** in the extension popup.
4. Recommended collector settings:
   - **Active Hours**: `08:00–22:00` (`Asia/Ho_Chi_Minh`)
   - **Daily Cap**: default `10` groups/day in week 1; set `0` for unlimited (up to `10000`) when needed.
   - **Max Post Age (`maxPostAgeDays`)**: default `14` days (`1–30`), stopping each group scroll once posts are older than the configured window.
   - **Auto Safety**: concurrency = 1 tab, 30–60 min break every 5 groups, immediate permanent stop on CAPTCHA/checkpoint/login prompt/3 empty groups with desktop notification and manual resume required.
5. See `docs/windows-setup.md` for Windows PC sleep/power & Chrome setup, and `docs/phase-0-report.md` for Phase 0 feasibility findings.

---

## 4. Phase 4 AI Content Generation (OpenRouter)

- Manual trigger only: click **Tạo nội dung tương tự (AI)** inside a post's detail drawer on `/`.
- Server-side only: the Worker decrypts the OpenRouter key from `settings('openrouter_api_key_enc')` using `ENCRYPTION_KEY`, attaches up to 2 R2 images (base64 data URLs), wraps scraped post text in `<untrusted_post_content>...</untrusted_post_content>` to resist prompt injection, validates JSON output with Zod (1 automatic repair retry if malformed), and logs `tokens_in`, `tokens_out`, and `cost_usd` to `generations`.
- Daily limit is enforced per `Asia/Ho_Chi_Minh` calendar day (HTTP `429` when reached).
- `GET /api/settings` NEVER returns the plaintext or encrypted OpenRouter key (only `openrouterKeyConfigured: boolean`).

---

## 5. Safety & Hard Limits

- No credentials, cookies, or Facebook session tokens are read, stored, or transmitted.
- Passwords use PBKDF2-SHA256 (100,000 iterations + 16-byte random salt); sessions use `HttpOnly SameSite=Lax` cookies; login rate limiting blocks brute-force attempts (10 failures/15 min -> HTTP `429`).
- API tokens are stored in D1 strictly as SHA-256 hashes and verified with `crypto.subtle.timingSafeEqual`.
- Image ingestion only accepts `https://*.fbcdn.net`, enforces a streaming 2 MB size cap, and copies at most 2 images per post into R2.
- TV Wall (`/tv`) hides `authorName` (`null`), caps each group to 3 posts in Top 20, collapses reposts, and supports offline fallback + burn-in protection.
- Hourly cron (`0 * * * *`) refreshes 30-day group medians, decays `hot_score`, and deletes unpinned posts + R2 images older than 30 days.
