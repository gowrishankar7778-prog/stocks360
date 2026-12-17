#!/usr/bin/env node
"use strict";

/**
 * Hydrates derived technicals & fundamentals from data/profiles/*.json
 * into js/screener-index.js using scripts/lib/screener-store.js.
 */

const fs = require("fs");
const path = require("path");
const store = require("./lib/screener-store");

function parseNum(val) {
  if (typeof val === "number") return Number.isFinite(val) ? val : null;
  if (typeof val !== "string") return null;
  const cleaned = val.replace(/[₹,%]/g, "").replace(/,/g, "").trim();
  if (!cleaned || cleaned === "--" || cleaned === "-") return null;
  const n = Number(cleaned);
  return Number.isFinite(n) ? n : null;
}

function getLastValid(arr) {
  if (!Array.isArray(arr)) return null;
  for (let i = arr.length - 1; i >= 0; i--) {
    if (typeof arr[i] === "number" && Number.isFinite(arr[i])) return arr[i];
  }
  return null;
}

function main() {
  const { stocks, defsContent } = store.loadScreenerDataset(store.INDEX_FILE_PATH);
  const profDir = path.join(__dirname, "..", "data", "profiles");
  const profCache = new Map();

  for (const f of fs.readdirSync(profDir).filter((x) => x.endsWith(".json"))) {
    const data = JSON.parse(fs.readFileSync(path.join(profDir, f), "utf8"));
    for (const [sym, p] of Object.entries(data)) {
      profCache.set(sym.toUpperCase(), p);
    }
  }

  let hydrated = 0;
  for (const s of stocks) {
    const p = profCache.get(String(s.symbol).toUpperCase());
    if (!p) continue;

    // 1. Technicals from profile.technicals
    const tech = p.technicals;
    if (tech) {
      const ma = tech.movingAverages || {};
      const ind = tech.indicators || {};
      if (ma["20"]) {
        if (typeof ma["20"].sma === "number") s.sma20 = ma["20"].sma;
        if (typeof ma["20"].ema === "number") s.ema20 = ma["20"].ema;
      }
      if (ma["50"] && typeof ma["50"].ema === "number") s.ema50 = ma["50"].ema;
      if (ma["200"] && typeof ma["200"].ema === "number") s.ema200 = ma["200"].ema;
      if (ind.macd && typeof ind.macd.histogram === "number") s.macdHist = ind.macd.histogram;
      if (typeof ind.adx14 === "number") s.adx14 = ind.adx14;
      if (ind.bollinger && typeof ind.bollinger.posPct === "number") s.bbPct = ind.bollinger.posPct;
      if (typeof ind.atrPct === "number") s.atrPct = ind.atrPct;
      if (ind.stochastic && typeof ind.stochastic.k === "number") s.stochK = ind.stochastic.k;
      if (typeof ind.roc14 === "number") s.roc14 = ind.roc14;
      if (typeof tech.maBullCount === "number") s.maBullCount = tech.maBullCount;
      if (typeof tech.overallRating === "string" && tech.overallRating) s.techRating = tech.overallRating;
    }

    // 2. Fundamentals from annualPnl, quarterlyResults, cashFlows, shareholding
    if (s.cmp > 0 && s.bookValue > 0) {
      s.pb = Number((s.cmp / s.bookValue).toFixed(2));
    }
    if (typeof s.ttmPatCr === "number" && typeof s.ttmSalesCr === "number" && s.ttmSalesCr > 0) {
      s.npmPct = Number(((s.ttmPatCr / s.ttmSalesCr) * 100).toFixed(2));
    }

    const annual = Array.isArray(p.annualPnl) ? p.annualPnl : [];
    const ttmRow = annual.find((r) => String(r && r.year).toUpperCase() === "TTM") || annual[annual.length - 1];
    if (ttmRow) {
      const opm = parseNum(ttmRow.opm);
      if (opm !== null) s.opmPct = Number(opm.toFixed(2));
    }

    const qr = Array.isArray(p.quarterlyResults) ? p.quarterlyResults : [];
    if (qr.length >= 5) {
      const curr = qr[qr.length - 1];
      const prevYoy = qr[qr.length - 5];
      if (s.opmPct === undefined && curr) {
        const qOpm = parseNum(curr.opm);
        if (qOpm !== null) s.opmPct = Number(qOpm.toFixed(2));
      }
      const cSales = parseNum(curr && curr.sales);
      const pSales = parseNum(prevYoy && prevYoy.sales);
      if (cSales !== null && pSales !== null && pSales > 0) {
        s.salesGrowthPct = Number((((cSales - pSales) / Math.abs(pSales)) * 100).toFixed(2));
      }
      const cPat = parseNum(curr && curr.netProfit);
      const pPat = parseNum(prevYoy && prevYoy.netProfit);
      if (cPat !== null && pPat !== null && pPat > 0) {
        s.profitGrowthPct = Number((((cPat - pPat) / Math.abs(pPat)) * 100).toFixed(2));
      }
    }

    const cf = Array.isArray(p.cashFlows) ? p.cashFlows : [];
    for (let i = cf.length - 1; i >= 0; i--) {
      const cfo = parseNum(cf[i] && cf[i].cfo);
      if (cfo !== null) {
        s.ocfCr = Number(cfo.toFixed(2));
        break;
      }
    }

    for (let i = cf.length - 1; i >= 0; i--) {
      const fcf = parseNum(cf[i] && cf[i].freeCashFlow);
      if (fcf !== null) {
        s.freeCashFlowCr = Number(fcf.toFixed(2));
        break;
      }
    }

    // Hydrate capital efficiency & working capital ratios from latest aligned annual statements
    const bsList = Array.isArray(p.balanceSheet) ? p.balanceSheet : [];
    const annualNonTtm = annual.filter((r) => r && r.year && !/^ttm$/i.test(String(r.year).trim()));
    const latestAnnual = annualNonTtm[annualNonTtm.length - 1] || null;
    const latestBs = bsList[bsList.length - 1] || null;
    let bsCurRow = null;
    for (let i = bsList.length - 1; i >= 0; i--) {
      const r = bsList[i];
      if (r && r.currentAssets !== undefined && r.currentLiabilities !== undefined) {
        bsCurRow = r;
        break;
      }
    }
    if (bsCurRow) {
      const curA = parseNum(bsCurRow.currentAssets);
      const curL = parseNum(bsCurRow.currentLiabilities);
      if (curA !== null && curL !== null && curL > 0) {
        s.currentRatio = Number((curA / curL).toFixed(2));
      }
    }
    let bsCashRow = null;
    for (let i = bsList.length - 1; i >= 0; i--) {
      if (bsList[i] && bsList[i].cashAndBank !== undefined) {
        bsCashRow = bsList[i];
        break;
      }
    }
    if (latestAnnual) {
      const opProf = parseNum(latestAnnual.operatingProfit);
      const depVal = parseNum(latestAnnual.depreciation) || 0;
      const intVal = parseNum(latestAnnual.interest);
      if (opProf !== null && intVal !== null && intVal > 0) {
        s.interestCoverage = Number(((opProf - depVal) / intVal).toFixed(2));
      }
      if (latestAnnual.xbrlDetailed && opProf !== null && opProf > 0) {
        const debtVal = parseNum((bsCashRow || latestBs) && (bsCashRow || latestBs).borrowings) || 0;
        const cashVal = parseNum(bsCashRow && bsCashRow.cashAndBank) || 0;
        s.debtToEbitda = Number((debtVal / opProf).toFixed(2));
        if (typeof s.marketCapCr === "number" && s.marketCapCr > 0) {
          const ev = s.marketCapCr + debtVal - cashVal;
          s.evToEbitda = Number((ev / opProf).toFixed(2));
        }
      }
    }
    const parseFyYear = (lbl) => {
      const m = String(lbl || "").trim().match(/(\d{2})$/);
      return m ? 2000 + parseInt(m[1], 10) : null;
    };
    const computeExactCagr = (yearsGap, field) => {
      if (annualNonTtm.length < 2) return;
      const endAnn = annualNonTtm[annualNonTtm.length - 1];
      const endYr = parseFyYear(endAnn && endAnn.year);
      if (!endYr) return null;
      const targetStartYr = endYr - yearsGap;
      const baseAnn = annualNonTtm.find((r) => parseFyYear(r && r.year) === targetStartYr);
      if (!baseAnn) return null;
      const v0 = parseNum(baseAnn[field]);
      const v1 = parseNum(endAnn[field]);
      if (v0 !== null && v0 > 0 && v1 !== null && v1 > 0) {
        return Number((((Math.pow(v1 / v0, 1 / yearsGap)) - 1) * 100).toFixed(2));
      }
      return null;
    };
    const s3 = computeExactCagr(3, "sales");
    if (typeof s3 === "number") s.salesCagr3y = s3;
    const p3 = computeExactCagr(3, "netProfit");
    if (typeof p3 === "number") s.profitCagr3y = p3;
    const s5 = computeExactCagr(5, "sales");
    if (typeof s5 === "number") s.salesCagr5y = s5;
    const p5 = computeExactCagr(5, "netProfit");
    if (typeof p5 === "number") s.profitCagr5y = p5;
    if (latestAnnual && latestBs) {
      const aSales = parseNum(latestAnnual.sales);
      const aExp = parseNum(latestAnnual.expenses);
      const aPat = parseNum(latestAnnual.netProfit);
      const bTotalAssets = parseNum(latestBs.totalAssets);
      const bFixedAssets = parseNum(latestBs.fixedAssets);
      const bRec = parseNum(latestBs.receivables);
      const bInv = parseNum(latestBs.inventory);
      const bPay = parseNum(latestBs.payables);

      if (aSales !== null && aSales > 0 && bTotalAssets !== null && bTotalAssets > 0) {
        s.assetTurnover = Number((aSales / bTotalAssets).toFixed(2));
      }
      if (aSales !== null && aSales > 0 && bFixedAssets !== null && bFixedAssets > 0) {
        s.fixedAssetTurnover = Number((aSales / bFixedAssets).toFixed(2));
      }
      if (typeof s.ocfCr === "number" && aPat !== null && aPat > 0) {
        s.cfoToPat = Number((s.ocfCr / aPat).toFixed(2));
      }
      const dDays = bRec !== null && aSales !== null && aSales > 0 ? Math.round((bRec / aSales) * 365) : null;
      const iDays = bInv !== null && aExp !== null && aExp > 0 ? Math.round((bInv / aExp) * 365) : null;
      const pDays = bPay !== null && aExp !== null && aExp > 0 ? Math.round((bPay / aExp) * 365) : null;
      if (dDays !== null) s.debtorDays = dDays;
      if (iDays !== null) s.inventoryDays = iDays;
      if (pDays !== null) s.payableDays = pDays;
      if (dDays !== null && pDays !== null) {
        s.cashConversionCycle = dDays + (iDays !== null ? iDays : 0) - pDays;
      }
    }

    const shpSeries = p.shareholding && p.shareholding.series;
    if (shpSeries) {
      const fii = getLastValid(shpSeries.fii);
      const dii = getLastValid(shpSeries.dii);
      if (fii !== null) s.fiiPct = Number(fii.toFixed(2));
      if (dii !== null) s.diiPct = Number(dii.toFixed(2));
      const prom = Array.isArray(shpSeries.promoters) ? shpSeries.promoters : [];
      if (prom.length >= 2 && typeof prom[prom.length - 1] === "number" && typeof prom[prom.length - 2] === "number") {
        s.promoterChangeQoq = Number((prom[prom.length - 1] - prom[prom.length - 2]).toFixed(2));
      }
    }

    hydrated++;
  }

  let lastUpdatedLabel = (stocks[0] && stocks[0].lastUpdated) || "Latest EOD";
  try {
    const head = fs.readFileSync(store.INDEX_FILE_PATH, "utf8").slice(0, 600);
    const syncMatch = head.match(/bhav=(\d{4}-\d{2}-\d{2})/);
    if (syncMatch) {
      const dt = new Date(syncMatch[1] + "T00:00:00Z");
      if (!isNaN(dt.getTime())) {
        const formatted = dt.toLocaleDateString("en-IN", { timeZone: "UTC", day: "2-digit", month: "short", year: "numeric" });
        lastUpdatedLabel = `Last Trading Day (${formatted})`;
        for (const s of stocks) {
          s.lastUpdated = lastUpdatedLabel;
        }
      }
    }
  } catch (_) {}
  const nextDefs = `const SCREENER_METRIC_DEFINITIONS = ${JSON.stringify(store.SCREENER_METRIC_DEFINITIONS, null, 2)};`;
  store.writeScreenerIndex(stocks, nextDefs, lastUpdatedLabel);
  console.log(`Hydrated ${hydrated} stocks. TCS sample:`, {
    pb: stocks[0].pb,
    opmPct: stocks[0].opmPct,
    npmPct: stocks[0].npmPct,
    salesGrowthPct: stocks[0].salesGrowthPct,
    profitGrowthPct: stocks[0].profitGrowthPct,
    ocfCr: stocks[0].ocfCr,
    fiiPct: stocks[0].fiiPct,
    diiPct: stocks[0].diiPct,
    promoterChangeQoq: stocks[0].promoterChangeQoq
  });
}

main();
