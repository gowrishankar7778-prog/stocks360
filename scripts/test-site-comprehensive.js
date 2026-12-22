/**
 * Stocks 360 - Comprehensive Test Suite
 * Covers:
 *   1. Data Sanctity
 *   2. Regression Checks
 *   3. UI & Asset Integrity
 *   4. Accessibility (WCAG / Screen-Reader)
 *   5. Live Functional & API Health (--live flag)
 *
 * Usage:
 *   node scripts/test-site-comprehensive.js
 *   node scripts/test-site-comprehensive.js --live
 */
const fs = require("fs");
const path = require("path");
const { execFileSync } = require("child_process");

const ROOT = path.resolve(__dirname, "..");
const RUN_LIVE = process.argv.includes("--live");
const WORKER_BASE = "https://stocks360-quotes.stocks360-app.workers.dev";
const SITE_BASE = "https://stocks360.web.app";

const results = [];
function record(category, name, ok, detail = "") {
  results.push({ category, name, ok: Boolean(ok), detail: String(detail || "") });
  const badge = ok ? "PASS" : "FAIL";
  console.log(`[${badge}] [${category}] ${name}${detail ? " — " + detail : ""}`);
}

function readRel(relPath) {
  const full = path.join(ROOT, relPath);
  if (!fs.existsSync(full)) return null;
  return fs.readFileSync(full, "utf8");
}

function checkDataSanctity() {
  // 1. BSE code-map.json
  const codeMapRaw = readRel("data/bse/code-map.json");
  if (!codeMapRaw) {
    record("Data", "BSE code-map.json exists", false, "Missing data/bse/code-map.json");
  } else {
    try {
      const codeMap = JSON.parse(codeMapRaw);
      const count = Object.keys(codeMap).length;
      const hasSamples = codeMap["544224"] === "AFCOM" && codeMap["532540"] === "TCS";
      record("Data", "BSE code-map.json integrity", count >= 5000 && hasSamples, `${count} codes (544224->${codeMap["544224"]}, 532540->${codeMap["532540"]})`);
    } catch (e) {
      record("Data", "BSE code-map.json parse", false, e.message);
    }
  }

  // 2. Profiles, Screener, Super Investors, Mutual Funds via audit-site-data.js
  const auditPath = path.join(ROOT, "scripts", "audit-site-data.js");
  if (!fs.existsSync(auditPath)) {
    record("Data", "audit-site-data.js present", false, "Missing scripts/audit-site-data.js");
  } else {
    try {
      const out = execFileSync(process.execPath, [auditPath], { cwd: ROOT, encoding: "utf8", maxBuffer: 10 * 1024 * 1024 });
      const audit = JSON.parse(out);
      record(
        "Data",
        "Profiles data sanctity",
        audit.profiles.totalCompanies >= 2900 &&
          audit.profiles.quarterlyOutOfOrderCount === 0 &&
          audit.profiles.nanOrUndefinedStringsCount === 0,
        `${audit.profiles.totalCompanies} companies, ${audit.profiles.quarterlyWithDetailedRows} detailed XBRLs, 0 out-of-order, 0 NaN`
      );
      record(
        "Data",
        "Screener data sanctity",
        audit.screener.totalScreenerStocks >= 6000 &&
          audit.screener.nonFiniteCount === 0 &&
          audit.screener.missingCounts.cmp === 0,
        `${audit.screener.totalScreenerStocks} stocks, 0 non-finite, 0 missing CMP`
      );
      record(
        "Data",
        "Super Investors & Mutual Funds sanctity",
        audit.superInvestors.missingActiveVal === 0 && audit.mutualFunds.missingNav === 0,
        `${audit.superInvestors.totalInvestors} investors, ${audit.mutualFunds.totalMutualFunds} MFs`
      );
    } catch (e) {
      record("Data", "audit-site-data.js execution", false, e.message);
    }
  }

  // 3. IPO Tracker JSON + DEBT exclusion check
  const ipoRaw = readRel("data/market/ipo-tracker.json");
  if (!ipoRaw) {
    record("Data", "ipo-tracker.json exists", false, "Missing data/market/ipo-tracker.json");
  } else {
    try {
      const ipo = JSON.parse(ipoRaw);
      record("Data", "ipo-tracker.json structure", Array.isArray(ipo.openIpos) && Array.isArray(ipo.upcomingIpos) && Array.isArray(ipo.pastIpos), `open=${ipo.openIpos.length}, upcoming=${ipo.upcomingIpos.length}, past=${ipo.pastIpos.length}`);
    } catch (e) {
      record("Data", "ipo-tracker.json parse", false, e.message);
    }
  }
}

function checkRegressions() {
  // 1. Alt/Ctrl/Meta modifier guard in all 5 tab-bar files
  const tabFiles = [
    "js/stock-search.js",
    "js/mutual-funds.js",
    "js/profile.js",
    "js/screener.js",
    "js/us-stocks.js"
  ];
  for (const f of tabFiles) {
    const txt = readRel(f) || "";
    const hasGuard = /if\s*\(\s*e\.altKey\s*\|\|\s*e\.ctrlKey\s*\|\|\s*e\.metaKey\s*\)\s*return\s*;/.test(txt);
    record("Regression", `Alt+ArrowLeft modifier guard in ${f}`, hasGuard);
  }

  // 2. ?summary=1 deep-link auto-expand in Deals & IPO
  const dealsJs = readRel("js/deals.js") || "";
  const ipoJs = readRel("js/ipo-tracker.js") || "";
  record("Regression", "Deals ?summary=1 auto-expand & focus", dealsJs.includes('p.get("summary") === "1"') && dealsJs.includes("deals-ai-summary-card"));
  record("Regression", "IPO ?summary=1 auto-expand & focus", ipoJs.includes('p.get("summary") === "1"') && ipoJs.includes("ipo-ai-summary-card"));
  record("Regression", "IPO DEBT/NCD/Bond filter & date promotion", ipoJs.includes("isEquityIpoRow") && ipoJs.includes("getTodayIstUtcMs"));

  // 3. Dedicated ai-summary.html + js/ai-summary.js
  record("Regression", "Dedicated ai-summary.html & js/ai-summary.js present", Boolean(readRel("ai-summary.html") && readRel("js/ai-summary.js")));

  // 4. Firestore rules lock subscription fields
  const rules = readRel("firestore.rules") || "";
  record(
    "Regression",
    "firestore.rules locks subscription/plan/isPro",
    rules.includes("hasAny(['subscription', 'plan', 'isPro'])") && rules.includes("allow delete: if false")
  );

  // 5. Worker safeguards
  const worker = readRel("scripts/cloudflare-quote-worker.js") || "";
  record(
    "Regression",
    "Worker: 24/7 filing KV queue, v27 market-pulse & fallback guard",
    worker.includes("wl:filing:queue") &&
      worker.includes("market:ai-mood:v27:") &&
      worker.includes("kvSlot.aiProvider !== 'fallback-template'") &&
      worker.includes("cacheTtlByStatus")
  );

  // 6. JS syntax checks across key scripts
  const jsFiles = [
    "js/stock-search.js",
    "js/ipo-tracker.js",
    "js/deals.js",
    "js/ai-summary.js",
    "js/auth.js",
    "js/profile.js",
    "js/mutual-funds.js",
    "js/screener.js",
    "js/us-stocks.js"
  ];
  for (const jf of jsFiles) {
    try {
      execFileSync(process.execPath, ["-c", path.join(ROOT, jf)], { stdio: "pipe" });
      record("Regression", `JS syntax check: ${jf}`, true);
    } catch (e) {
      record("Regression", `JS syntax check: ${jf}`, false, e.message);
    }
  }
}

function checkUiAndAccessibility() {
  const compliancePages = ["pricing.html", "terms.html", "privacy.html", "refund.html", "contact.html"];
  for (const cp of compliancePages) {
    record("UI", `Compliance page exists: ${cp}`, fs.existsSync(path.join(ROOT, cp)));
  }

  const publicHtml = fs
    .readdirSync(ROOT)
    .filter((f) => f.endsWith(".html") && !f.startsWith("admin-") && f !== "preview.html" && f !== "login.html");

  for (const file of publicHtml) {
    const html = readRel(file) || "";

    // Accessibility checks
    const hasLang = /<html[^>]+lang=["']en["']/i.test(html);
    const hasSkip = /class=["'][^"']*skip-link[^"']*["']/i.test(html);
    const hasH1 = /<h1[\s>]/i.test(html);
    const hasMain = /<main[\s>]/i.test(html);
    const hasHeader = /<header[\s>]/i.test(html);
    const hasFooter = /<footer[\s>]/i.test(html);
    const hasA11yScript = /js\/accessibility\.js/i.test(html);
    const missingA11y = [
      !hasLang && "lang=en",
      !hasSkip && "skip-link",
      !hasH1 && "<h1>",
      !hasMain && "<main>",
      !hasHeader && "<header>",
      !hasFooter && "<footer>",
      !hasA11yScript && "accessibility.js"
    ].filter(Boolean);
    record("Accessibility", `${file} WCAG landmarks & a11y`, missingA11y.length === 0, missingA11y.length ? `Missing: ${missingA11y.join(", ")}` : "OK");

    // Local <script src> and <link href> asset checks
    const refs = [];
    const attrRx = /(?:src|href)=["']([^"'#?]+)(?:\?[^"']*)?["']/gi;
    let m;
    while ((m = attrRx.exec(html)) !== null) {
      const ref = m[1].trim();
      if (!ref || /^https?:\/\//i.test(ref) || /^mailto:/i.test(ref) || /^tel:/i.test(ref) || /^javascript:/i.test(ref)) continue;
      refs.push(ref);
    }
    const broken = refs.filter((r) => !fs.existsSync(path.join(ROOT, r)));
    record("UI", `${file} local asset/link references`, broken.length === 0, broken.length ? `Broken: ${broken.join(", ")}` : `${refs.length} refs OK`);
  }

  // Collapsible AI toggles accessibility attributes
  const dealsJs = readRel("js/deals.js") || "";
  const ipoJs = readRel("js/ipo-tracker.js") || "";
  record("Accessibility", "Deals AI toggle aria-expanded & aria-controls", dealsJs.includes('id="btn-deals-ai-toggle" aria-expanded="false" aria-controls="deals-ai-body"'));
  record("Accessibility", "IPO AI toggle aria-expanded & aria-controls", ipoJs.includes('id="btn-ipo-ai-toggle" aria-expanded="false" aria-controls="ipo-ai-body"'));
}

async function checkLive() {
  const sitePages = ["index.html", "ipo.html", "deals.html", "ai-summary.html", "market-mood.html", "pricing.html", "profile.html"];
  for (const p of sitePages) {
    try {
      const r = await fetch(`${SITE_BASE}/${p}`);
      record("Live-UI", `${SITE_BASE}/${p}`, r.status === 200, `HTTP ${r.status}`);
    } catch (e) {
      record("Live-UI", `${SITE_BASE}/${p}`, false, e.message);
    }
  }

  const getChecks = [
    ["Quote NSE (RELIANCE)", `${WORKER_BASE}/quote?symbol=RELIANCE&exchange=NSE`, (j) => j && typeof j.cmp === "number"],
    ["Quote BSE (544224)", `${WORKER_BASE}/quote?symbol=544224&exchange=BSE&bseCode=544224`, (j) => j && typeof j.cmp === "number"],
    ["Quote BSE (532540)", `${WORKER_BASE}/quote?symbol=532540&exchange=BSE&bseCode=532540`, (j) => j && typeof j.cmp === "number"],
    ["Market AI Pulse (not fallback)", `${WORKER_BASE}/api/market-ai-pulse`, (j) => j && j.aiProvider && j.aiProvider !== "fallback-template" && j.analysis],
    ["IPO Live", `${WORKER_BASE}/api/ipo-live`, (j) => j && Array.isArray(j.items)],
    ["Watchlist Filings Scan", `${WORKER_BASE}/api/watchlist-filings-scan`, (j) => j && j.ok === true && j.feeds && j.feeds.nseEquities.status === 200 && j.feeds.bse.status === 200],
    ["Filing Summary (ABB cached)", `${WORKER_BASE}/api/filing-summary?uid=nse:106892297`, (j) => j && j.symbol === "ABB" && j.headline && Array.isArray(j.bullets)]
  ];

  for (const [name, url, validator] of getChecks) {
    try {
      const r = await fetch(url);
      const j = await r.json().catch(() => null);
      const ok = r.status === 200 && validator(j);
      record("Live-API", name, ok, `HTTP ${r.status}`);
    } catch (e) {
      record("Live-API", name, false, e.message);
    }
  }

  try {
    const r = await fetch(`${WORKER_BASE}/api/watchlist-filings-dispatch`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ windowMins: 20, dryRun: true })
    });
    const j = await r.json().catch(() => null);
    record("Live-API", "Watchlist Filings Dispatch (dryRun)", r.status === 200 && j && j.ok === true, `HTTP ${r.status}`);
  } catch (e) {
    record("Live-API", "Watchlist Filings Dispatch (dryRun)", false, e.message);
  }
}

async function main() {
  console.log("=== Stocks 360 Comprehensive Test Suite ===");
  checkDataSanctity();
  checkRegressions();
  checkUiAndAccessibility();
  if (RUN_LIVE) {
    await checkLive();
  } else {
    console.log("[INFO] Skipping live network checks (pass --live to run live Firebase + Worker checks).");
  }

  const total = results.length;
  const passed = results.filter((r) => r.ok).length;
  const failed = results.filter((r) => !r.ok);
  console.log(`\n=== SUMMARY: ${passed}/${total} PASSED, ${failed.length} FAILED ===`);
  if (failed.length > 0) {
    failed.forEach((f) => console.log(`  x [${f.category}] ${f.name}: ${f.detail}`));
    process.exit(1);
  }
}

main().catch((err) => {
  console.error("Test suite error:", err);
  process.exit(1);
});
