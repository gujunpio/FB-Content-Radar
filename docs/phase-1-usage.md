# Phase 1 Free-Plan Usage Measurement & Capacity Report

Measured on: 2026-12-30 (local Cloudflare Workers runtime via `@cloudflare/vitest-plugin` + Miniflare D1/R2, against official Cloudflare Free Plan limits verified on 2026-12-30).

## 1. Verified Cloudflare Free Plan Quotas

| Resource | Cloudflare Free Plan Limit | Notes |
|---|---|---|
| Workers requests | 100,000 / day | Inbound requests |
| Workers CPU time | 10 ms / HTTP request & 10 ms / Cron | Network/D1/R2 wait time does NOT count as CPU |
| Workers subrequests | 50 / request | Outgoing `fetch()` calls |
| Workers memory | 128 MB / isolate | Enforced streaming 2 MB image cap |
| Cron Triggers | 5 / account | App uses 1 hourly cron (`0 * * * *`) |
| D1 rows read | 5,000,000 / day | Enforced since 2026-09-01 |
| D1 rows written | 100,000 / day | Enforced since 2026-09-01 |
| D1 storage | 5 GB total | — |
| R2 storage | 10 GB-month / month | Egress is free |
| R2 Class A ops (writes) | 1,000,000 / month | — |
| R2 Class B ops (reads) | 10,000,000 / month | — |

## 2. Measured Operations (Workers Runtime Integration Tests)

| Operation | D1 Rows Read | D1 Rows Written | Outgoing Subrequests | R2 Bytes | Wall Time |
|---|---:|---:|---:|---:|---:|
| `POST /api/ingest` (10 new posts, 5 valid images + 2 rejected) | 5 | 135 | 6 | 340 B (test PNG) | 267 ms |
| `POST /api/ingest` (exact idempotent resend of same 10-post batch) | 34 | **0** | 0* | **0 B** | 20 ms |
| Hourly Cron (3 groups, 12 rescored posts, 1 expired post + 1 R2 delete) | 81 | 30 | 0 | -68 B | 20 ms |

*\*0 subrequests for already-stored images; only previously-failed image URLs are retried if missing from `post_images`.*

## 3. Projected Daily/Monthly Load (Target Scale: 40 groups/day × 20 posts/group = 800 posts/day)

| Metric | Projected Usage | Free Plan Limit | Status |
|---|---|---|---|
| Workers requests / day | ~500–800 | 100,000 | Safe (< 1%) |
| Subrequests / ingest batch | ≤ 20 (10 posts × 2 images) | 50 | Safe (40%) |
| D1 rows written / day | ~35,000–59,000 | 100,000 | Fits Free (monitor above 40 groups/day) |
| D1 rows read / day | ~100,000–250,000 | 5,000,000 | Safe (< 5%) |
| R2 storage (30-day retention) | ~3–6 GB (at ~150 KB/image avg) | 10 GB-month | Fits Free (watch if posts average 2 full-size images) |
| R2 Class A / B ops / month | ~40k writes / ~150k reads | 1M / 10M | Safe (< 5%) |
| Workers CPU time (10 ms Free cap) | Not measurable accurately in local Miniflare | 10 ms | **Must verify on deployed `*.workers.dev`** (hourly cron rescore & 20-image ingest are the main triggers for Workers Paid \$5/mo) |

## 4. Recommendation

- **Start on Cloudflare Free Plan.** All D1, R2, subrequest, and request volume budgets fit comfortably at the Phase 3 Week 1 cap (10 groups/day) and up to 40 groups/day.
- **When to upgrade to Workers Paid (\$5/month):** If production Workers Logs show hourly cron CPU approaching 10 ms (when active 14-day posts exceed ~1,500–2,000) or if scaling beyond 40 groups/day pushes D1 writes toward 100k/day.
