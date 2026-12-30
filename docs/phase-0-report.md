# Phase 0 Feasibility Report — Logged-Out Pass (10 Public Groups)

Date: 2026-12-30  
Mode tested: **Logged out** (no login, no cookies/credentials, no CAPTCHA bypass).

## 1. Per-Group Summary (First 10 Direct URLs)

| # | Group URL | Group Name (`h1`) | Public & Readable Logged-Out | Posts Inspected | Key DOM Observations |
|---|---|---|---|---|---|
| 1 | `facebook.com/groups/1104252506349687` | VIỆC LÀM BẮC NINH | Yes (close initial modal; hard modal at ~3000px scroll) | 5 | Mix of `[data-ad-preview="message"]` and `[role="story_message"] h3`; Video uses `[aria-label="Video player"]`; bare numeric reactions/comments (`53`, `70`) |
| 2 | `facebook.com/groups/1028598004344446/` | Việc làm tại Nam Sách | Yes | 4 | Permalinks use vanity slug `/groups/vieclamnamsach/posts/.../`; reshares carry inner post permalinks |
| 3 | `facebook.com/groups/553412327475038` | VIỆC LÀM KCN AN PHÁT - NAM SÁCH - HẢI DƯƠNG | Yes | 5 | Colored-background posts lack `data-ad-preview`; bare comment counts (`30`, `35`, `49`, `6`) |
| 4 | `facebook.com/groups/631834969836081` | Khu Công Nghiệp Phúc Điền 2 Mở rộng | Yes | 5 | Buy/sell `<h3>` posts inside `[role="story_message"]`; bare comment counts (`2`, `5`) |
| 5 | `facebook.com/groups/2457381621252720` | Hội Công Nhân Goertek | Yes | 5 | Reactions toolbar + sibling total (`103`, `224`) + bare comment/share buttons (`40` / `1`, `98` / `1`) |
| 6 | `facebook.com/groups/475557616755631` | VIỆC LÀM KCN PHỐ NỐI A - HƯNG YÊN | Yes (initial + delayed QR modal closed) | 3 | Colored/plain `[dir="auto"]` + buy/sell `<h3>`; bare comment count (`2`) |
| 7 | `facebook.com/groups/thanhmienquetacomback` | Thanh Miện Quê Ta(Comback) | Yes | 5 | Includes `/reel/.../` reshare and `/commerce/listing/...` attachment; bare `reactions=1` + `comments=1` |
| 8 | `facebook.com/groups/638372352105056` | Nhóm HR Hải Dương ( Chính thức) | Yes (initial + delayed QR modal closed) | 1 | High-engagement post: reactions `389`, bare comments `34`, bare shares `12` |
| 9 | `facebook.com/groups/585716533184208` | Thanh Miện Quê Ta | Yes (initial + delayed QR modal closed) | 3 | Comments button showed `"27 comments"` in `innerText` while accessible name was `"27"` |
| 10 | `facebook.com/groups/332002898177968` | Chợ Liêu Xá - Yên Mỹ - Hưng Yên | Yes | 5 | Bare comments/shares (`23` / `1`, `1`, `9`, `15`, `1`); dates like `"10 July"`, `"10 December at 17:41"` |

**Total real posts sampled across 10 groups:** 41 posts.  
**CAPTCHA / Checkpoint / Hard redirect encountered:** None on initial load across all 10 groups.  
**Important logged-out limitation:** Scrolling past ~3000px logged out triggers a second non-dismissible login modal (no Close button), capping logged-out visibility to ~3–5 posts per group. Full 20-post scanning requires logging in manually inside the dedicated collector Chrome profile.

## 2. Parser Refinements Applied From Real DOM Evidence

1. **Exclude trailing loading skeleton articles**: Facebook renders 2 placeholder `[role="article"]` elements containing `[role="status"]` (`Loading...`) at the bottom of `[role="feed"]`. These are now excluded in `postParser.ts` so `parseHealth` is not artificially dragged down.
2. **Support `[role="story_message"]` & `<h3>` buy/sell / colored-background posts**: ~40% of real posts in these Vietnamese local groups have no `[data-ad-preview="message"]`. Added `[role="story_message"]` to `SELECTORS.postMessageContainers` and prioritized `[role="profile_name"] h2` for author names so `<h3>` headlines are never misclassified as author names.
3. **Support bare numeric comment & share buttons**: In 9 of 10 groups, comments and shares render as `[role="button"]` with bare numbers (`40`, `1`) and no `"comments"`/`"shares"` label. Added a positional bare-counter fallback in `metrics.ts` that excludes reaction toolbar pills/totals and avoids matching lowercase time tokens (`2m`).
4. **Video detection without mounted `<video>` tag**: Added `[aria-label="Video player"]`, `[aria-label="Play Video"]`, and Vietnamese equivalents to `SELECTORS.video`, and filtered `static.xx.fbcdn.net` UI assets out of `imageUrls`.
5. **Saved full 29-group seed list**: Stored in `docs/seed-groups.csv` (16 direct `/groups/...` URLs + 13 `/share/g/...` redirect links that will need canonical resolution during logged-in testing or Phase 1 import).

## 3. Remaining Acceptance Items Before Phase 1

- **Logged-in pass (owner action)**: Load `apps/extension/dist` in the dedicated Chrome profile logged in manually to Facebook, browse the 10 groups, export JSON via the popup, and confirm `parseHealth >= 80%` per group.
- **20-post manual spot check (owner action)**: Verify 20 exported posts against live Facebook pages (permalink, text/images, reactions/comments/shares, UTC timestamp).
- **Share link resolution**: Confirm the 13 `/share/g/...` links in `docs/seed-groups.csv` resolve to public `/groups/<id>/` pages when opened in Chrome.
