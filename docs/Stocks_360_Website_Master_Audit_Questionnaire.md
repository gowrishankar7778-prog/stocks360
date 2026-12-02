# Stocks 360 — Website Master Audit Questionnaire (Beginner to Advanced)

Every new feature, redesign, or bug fix on **Stocks 360** (`stocks360.web.app`, Cloudflare Workers, and GitHub EOD workflows) must pass all 8 Pillars below before release.

---

## Pillar 1: Copy, Tone & Anti-Noisy-Text Hygiene *(Basic)*
1. Is every heading, subtitle, button, and placeholder free of AI-flavored buzzwords (*curated, seamless, unlock, empower, comprehensive, explore, discover, deep dive, demystified*)?
2. Are redundant item counts removed from headers and subtitles (for example, no `(146 indices)` or `across 2,340 listed equities`)?
3. Are financial labels and headings written in crisp, direct institutional English without internal/technical jargon (e.g., no `"Segments"` or `"• Session"` in headings—use `Market Overview`, `NSE IPO Filings`, `Daily Price Band Hits`)?
4. Do all EOD dates use strict **`DD-MM-YYYY`** format (`Closing Market Snapshot as on DD-MM-YYYY`, `NSE Provisional Cash Activity as on DD-MM-YYYY`), and all intraday delayed headings use **`as of <time> IST`**?
5. Do all disclaimers accurately and cleanly state that content is strictly educational and Stocks 360 is not a SEBI-registered adviser?

## Pillar 2: Navigation, Layout & Visual Consistency *(Basic)*
1. Does `<nav id="main-navigation">` match the exact canonical order across all 12 public HTML pages (`Home`, `Market Snapshot`, `IPO Tracker`, `Bulk & Block Deals`, `Mutual Funds`, `Screener`, `Learn Modules`, `News`, `About Us`, `Contact Us`)?
2. Does the active page carry `class="active" aria-current="page"` without breaking `#home-nav-link` on `index.html`?
3. Do all tables, strips, and cards fit cleanly on both desktop and mobile (`375px` width) without horizontal page overflow or stacked-strip clutter?

## Pillar 3: Accessibility & Screen-Reader Flow *(Intermediate)*
1. Does every page have a working **Skip to main content** link and a clean heading hierarchy (one primary `<h1>`)?
2. Do all interactive triggers (tabs, quick pills, accordions, details drawers) expose accurate `aria-expanded`, `aria-controls`, and `aria-live="polite"` updates?
3. Does pressing `Escape` close active modals, drawers, and segments—and restore keyboard focus to the exact button/link that opened them?
4. Can every core flow (Search, Market Snapshot segments, Mutual Funds pills, Screener tabs) be completed using only a keyboard (`Tab`, `Enter`, `Arrow` keys, `Esc`)?

## Pillar 4: Interactive State & Zero-Regression UX *(Intermediate)*
1. When clicking a Quick Pill or search result (such as Mutual Funds pills or Company Search), does the selection box hide/collapse cleanly and jump focus directly to the chosen view?
2. Does clicking **"Go Back"** (or browser Back) cleanly restore the previous search/pills view and URL state?
3. Whenever a cached `localStorage` payload structure changes (e.g., adding `USD/INR` to Strip 2), is the `CACHE_KEY` version bumped so returning users do not see stale data?
4. Whenever any `.js` or `.css` file is updated, is its `<script src="...?v=...">` / `<link href="...?v=...">` cache-buster bumped in the HTML so browsers immediately load the latest version?

## Pillar 5: Market Hours, 15-Minute Delay & EOD Rollover *(Intermediate → Advanced)*
1. Do all live-strip and snapshot timers follow exact **IST (`Asia/Kolkata`)** weekday schedules (`09:15–15:45 IST` for Indian Equities/Indices/Snapshot; `09:00–23:55 IST` for Commodities & FX)?
2. Does Market Snapshot hold the **`15:45 IST`** 15-minute delayed snapshot cleanly after market close until `isEodSyncedForToday()` confirms today's EOD workflow has landed?
3. Does `#page-heading` and `document.title` dynamically display **`Market Snapshot at <time> IST`** during the live/hold window and switch to **`Closing Market Snapshot`** once EOD arrives?
4. Are EOD-only segments (`FII & DII`, `Advance / Decline Ratio`, `Put-Call Ratio & Open Interest`) clearly separated at the end of Market Snapshot?

## Pillar 6: API Efficiency, Edge Caching & Free-Tier Quotas *(Advanced)*
1. Do multi-row tables use the batch **`/quotes`** endpoint (`<= 25` symbols per call) with automatic fallback to `/quote`, rather than firing dozens of uncached per-row requests?
2. Are all `/quote` and `/quotes` responses keyed by 15-minute `slot` in Cloudflare Edge Cache (`max-age=900` intraday, `max-age=3600` for `slot`-pinned responses)?
3. Does every Worker route stay well within Cloudflare Free Tier limits (`100,000` req/day, `50` subrequests/invocation, `10 ms` CPU)?
4. Are heavy media assets (course `.mp4` videos, `.pdf` files) kept out of Firebase Hosting's `10 GB/month` bandwidth cap?
5. Are all API keys (`GEMINI_API_KEY`, Cloudflare tokens) kept strictly in Worker/environment secrets and never exposed in client-side JS?

## Pillar 7: Automation, Git Sync & Dual-Host Parity *(Advanced)*
1. Do all modified `.js` and Worker `.js` files pass `node --check` and `esbuild --format=esm` syntax validation before committing?
2. Are changes committed and pushed to **GitHub (`origin/main`)** so **Render** and **GitHub Actions** stay in sync with **Firebase Hosting (`stocks360.web.app`)**?
3. Are EOD GitHub Actions workflows resilient against concurrent pushes and clean on `git pull --rebase`?

## Pillar 8: Post-Deploy Live Smoke Verification *(Release Gate)*
1. After deploying to Cloudflare Workers, does a live `GET /quotes` / `GET /quote` request return `200 OK` with expected JSON fields and `delayedMinutes: 15`?
2. After deploying to Firebase Hosting, do updated pages load cleanly on `https://stocks360.web.app` with zero console errors or broken scripts?
