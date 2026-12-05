/**
 * Stocks 360 - Daily 5-Pillar Quantitative Radar Generator
 * Reads official NSE/BSE screener dataset (js/screener-index.js) and Super Investors
 * disclosures (data/superstar-portfolios.json) to produce data/daily-radar.json.
 * Zero fabricated numbers; strictly educational rule-based screening.
 */

const fs = require("fs");
const path = require("path");
const vm = require("vm");

const ROOT_DIR = path.join(__dirname, "..");
const SCREENER_INDEX_PATH = path.join(ROOT_DIR, "js", "screener-index.js");
const INDEX_HTML_PATH = path.join(ROOT_DIR, "index.html");
const SUPER_INVESTORS_PATH = path.join(ROOT_DIR, "data", "superstar-portfolios.json");
const OUT_PATH = path.join(ROOT_DIR, "data", "daily-radar.json");

function getHeaderLastTradingLabel() {
  if (!fs.existsSync(INDEX_HTML_PATH)) return "Last Trading Day";
  try {
    const html = fs.readFileSync(INDEX_HTML_PATH, "utf8");
    const m = html.match(/id="eod-date-label"[^>]*>([^<]+)</i);
    return m && m[1] ? m[1].trim() : "Last Trading Day";
  } catch (_) {
    return "Last Trading Day";
  }
}

function loadScreenerDataset() {
  const code = fs.readFileSync(SCREENER_INDEX_PATH, "utf8");
  const sandbox = { window: {}, globalThis: {} };
  vm.runInNewContext(code, sandbox);
  return Array.isArray(sandbox.window.STOCKS_SCREENER_DATASET)
    ? sandbox.window.STOCKS_SCREENER_DATASET
    : [];
}

function loadSuperInvestorHoldersMap() {
  const map = new Map();
  if (!fs.existsSync(SUPER_INVESTORS_PATH)) return map;
  try {
    const data = JSON.parse(fs.readFileSync(SUPER_INVESTORS_PATH, "utf8"));
    for (const inv of (data && Array.isArray(data.investors) ? data.investors : [])) {
      for (const h of (inv && Array.isArray(inv.holdings) ? inv.holdings : [])) {
        if (!h || !h.activeInLatest || !h.symbol) continue;
        const sym = String(h.symbol).toUpperCase();
        if (!map.has(sym)) map.set(sym, []);
        map.get(sym).push(`${inv.name} (${h.latestStakePct}%)`);
      }
    }
  } catch (_) {}
  return map;
}

function isFinancial(s) {
  return /bank|finance|nbfc/i.test(`${s.sector || ""} ${s.industry || ""}`);
}

function passesFivePillars(s) {
  if (!s || s.exchanges === "BSE") return false;
  // Pillar 1: Liquidity & Size
  if (!(s.marketCapCr >= 1000 && s.cmp >= 50 && s.volAvg20d >= 25000)) return false;
  // QVT Thresholds
  if (!(s.qvtOverall >= 80 && s.qvtQuality >= 75 && s.qvtValue >= 65 && s.qvtTrend >= 70)) return false;
  // Pillar 2: Fundamental Quality
  if (!(s.roePct >= 15 && s.ttmPatCr > 0 && s.npmPct > 5)) return false;
  if (!isFinancial(s) && !(s.rocePct >= 15 && (s.debtToEquity === undefined || s.debtToEquity <= 1) && s.promoterPct >= 35)) {
    return false;
  }
  // Pillar 3: Valuation Discipline
  if (!(s.pe > 0 && s.pe <= 40)) return false;
  // Pillar 4: Trend & Momentum
  if (!(s.cmp > s.dma200 && s.cmp > s.dma50 && s.rsi14 >= 48 && s.rsi14 <= 68)) return false;
  if (typeof s.dayChangePct === "number" && s.dayChangePct > 10) return false;
  // Pillar 5: Delivery Conviction
  if (!(s.deliveryPct >= 45 && s.deliveryPct >= s.deliveryAvg20d)) return false;
  return true;
}

function buildRecord(s, superInvMap) {
  const sym = String(s.symbol).toUpperCase();
  const atrBandRs = typeof s.atrPct === "number" && s.atrPct > 0
    ? Number(((s.cmp * (s.atrPct * 1.5)) / 100).toFixed(2))
    : null;
  const dist52WHighPct = typeof s.high52 === "number" && s.high52 > 0
    ? Number((((s.high52 - s.cmp) / s.cmp) * 100).toFixed(1))
    : null;
  const superInvestors = superInvMap.get(sym) || [];

  const reasons = [
    `Quality ${s.qvtQuality}/100 (ROE ${s.roePct}%${!isFinancial(s) && typeof s.rocePct === "number" ? `, ROCE ${s.rocePct}%` : ""}, NPM ${s.npmPct}%)`,
    `Value ${s.qvtValue}/100 (TTM P/E ${s.pe}x)`,
    `Trend ${s.qvtTrend}/100 (Above 50-DMA Rs ${s.dma50} and 200-DMA Rs ${s.dma200}, RSI ${s.rsi14}${s.goldenCross ? ", Golden Cross" : ""})`,
    `Delivery ${s.deliveryPct}% vs 20D avg ${s.deliveryAvg20d}%`
  ];
  if (superInvestors.length > 0) {
    reasons.push(`Held by Super Investors: ${superInvestors.join(", ")}`);
  }

  return {
    symbol: sym,
    name: s.name || sym,
    sector: s.sector || "Indian Equity",
    industry: s.industry || "",
    marketCapCr: s.marketCapCr,
    cmp: s.cmp,
    dayChangePct: typeof s.dayChangePct === "number" ? s.dayChangePct : null,
    qvtOverall: s.qvtOverall,
    qvtQuality: s.qvtQuality,
    qvtValue: s.qvtValue,
    qvtTrend: s.qvtTrend,
    roePct: s.roePct,
    rocePct: typeof s.rocePct === "number" ? s.rocePct : null,
    npmPct: s.npmPct,
    pe: s.pe,
    pb: typeof s.pb === "number" ? s.pb : null,
    debtToEquity: typeof s.debtToEquity === "number" ? s.debtToEquity : null,
    promoterPct: typeof s.promoterPct === "number" ? s.promoterPct : null,
    rsi14: s.rsi14,
    deliveryPct: s.deliveryPct,
    deliveryAvg20d: s.deliveryAvg20d,
    sma20: typeof s.sma20 === "number" ? s.sma20 : null,
    dma50: s.dma50,
    dma200: s.dma200,
    goldenCross: Boolean(s.goldenCross),
    atrPct: typeof s.atrPct === "number" ? s.atrPct : null,
    atrBandRs,
    high52: typeof s.high52 === "number" ? s.high52 : null,
    dist52WHighPct,
    superInvestors,
    whyItPassed: reasons
  };
}

function main() {
  if (!fs.existsSync(SCREENER_INDEX_PATH)) {
    console.error("Missing js/screener-index.js");
    process.exit(1);
  }
  const dataset = loadScreenerDataset();
  const superInvMap = loadSuperInvestorHoldersMap();
  const lastTradingLabel = getHeaderLastTradingLabel();

  const passed = dataset
    .filter(passesFivePillars)
    .sort((a, b) => (b.qvtOverall - a.qvtOverall) || (b.marketCapCr - a.marketCapCr))
    .map((s) => buildRecord(s, superInvMap));

  const payload = {
    generatedAt: new Date().toISOString(),
    lastTradingLabel,
    totalScanned: dataset.length,
    passedCount: passed.length,
    rulesSummary: [
      "Liquidity & Size: NSE-listed, Market Cap >= Rs 1,000 Cr, CMP >= Rs 50, 20D Avg Vol >= 25,000",
      "Quality (QVT >= 75): ROE >= 15%, ROCE >= 15% (non-financials), NPM > 5%, Debt/Eq <= 1, Promoter >= 35%",
      "Valuation (QVT >= 65): 0 < TTM P/E <= 40",
      "Trend (QVT >= 70): Above 50-DMA & 200-DMA, 14D RSI 48-68, Single-day gain <= 10%",
      "Delivery Conviction: Delivery >= 45% and >= 20D Average Delivery %"
    ],
    stocks: passed
  };

  fs.writeFileSync(OUT_PATH, JSON.stringify(payload, null, 2), "utf8");
  console.log(`Generated ${OUT_PATH}: ${passed.length} stocks passed out of ${dataset.length} scanned (${lastTradingLabel})`);
}

main();
