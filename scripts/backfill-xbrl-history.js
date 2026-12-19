#!/usr/bin/env node
"use strict";

/**
 * Phase 2: 3-to-5 Year Historical NSE Ind-AS XBRL Backfill
 * --------------------------------------------------------
 * Fetches historical Annual XBRL XML filings from:
 *  1) https://www.nseindia.com/api/top-corp-info?symbol=<SYM>&market=equities (2025-2026 Integrated Filings)
 *  2) https://www.nseindia.com/api/corporates-financial-results?index=equities&symbol=<SYM>&period=Annual (2019-2024)
 *
 * Uses parseNseXbrlXml() from ./update-company-fundamentals.js to populate up to 5-6 FY years
 * of full P&L, Balance Sheet, and Cash Flow data in data/profiles/*.json.
 *
 * Usage:
 *   node scripts/backfill-xbrl-history.js --symbols=TCS,INFY
 *   node scripts/backfill-xbrl-history.js --shard=T --limit=50
 *   node scripts/backfill-xbrl-history.js --all --years=5
 */

const fs = require("fs");
const path = require("path");
const https = require("https");
const os = require("os");
const { execFile } = require("child_process");
const { parseNseXbrlXml } = require("./update-company-fundamentals");

const ROOT_DIR = path.join(__dirname, "..");
const PROFILES_DIR = path.join(ROOT_DIR, "data", "profiles");

const NSE_HEADERS = {
  "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36",
  "Accept": "application/json, text/plain, */*",
  "Accept-Language": "en-US,en;q=0.9",
  "Referer": "https://www.nseindia.com/"
};

let nseCookies = "";
const CURL_COOKIE_JAR = path.join(os.tmpdir(), `nse_xbrl_${process.pid}.ck`);
let curlWarmed = false;

function curlExec(args, timeoutMs = 22000) {
  return new Promise((resolve) => {
    const bin = process.platform === "win32" ? "curl.exe" : "curl";
    execFile(bin, args, { maxBuffer: 25 * 1024 * 1024, timeout: timeoutMs }, (err, stdout) => {
      resolve(err ? "" : (stdout || ""));
    });
  });
}

async function curlGet(url, timeoutMs = 22000) {
  if (!curlWarmed && url.includes("nseindia.com")) {
    curlWarmed = true;
    await curlExec([
      "-s", "-L", "--compressed", "-c", CURL_COOKIE_JAR,
      "-A", NSE_HEADERS["User-Agent"],
      "https://www.nseindia.com/"
    ], 15000);
  }
  return curlExec([
    "-s", "-L", "--compressed", "-b", CURL_COOKIE_JAR, "-c", CURL_COOKIE_JAR,
    "-A", NSE_HEADERS["User-Agent"],
    "-e", "https://www.nseindia.com/",
    url
  ], timeoutMs);
}

function httpGetRaw(url, timeoutMs = 20000, hops = 0) {
  return new Promise((resolve) => {
    let settled = false;
    const done = (val) => {
      if (!settled) {
        settled = true;
        clearTimeout(hardTimer);
        resolve(val);
      }
    };
    const hardTimer = setTimeout(() => done(""), timeoutMs + 2000);
    const req = https.get(url, {
      headers: {
        ...NSE_HEADERS,
        ...(nseCookies ? { Cookie: nseCookies } : {})
      },
      timeout: timeoutMs
    }, (res) => {
      if (res.headers["set-cookie"]) {
        const map = new Map();
        nseCookies.split("; ").filter(Boolean).forEach((c) => map.set(c.split("=")[0], c));
        res.headers["set-cookie"].map((c) => c.split(";")[0]).forEach((c) => map.set(c.split("=")[0], c));
        nseCookies = Array.from(map.values()).join("; ");
      }
      if ([301, 302, 307, 308].includes(res.statusCode) && res.headers.location && hops < 4) {
        res.resume();
        clearTimeout(hardTimer);
        settled = true;
        return resolve(httpGetRaw(new URL(res.headers.location, url).toString(), timeoutMs, hops + 1));
      }
      let body = "";
      res.on("data", (c) => { body += c; });
      res.on("end", () => done(res.statusCode >= 200 && res.statusCode < 300 ? body : ""));
      res.on("error", () => done(""));
    });
    req.on("error", () => done(""));
    req.on("timeout", () => { req.destroy(); done(""); });
  });
}

async function httpGet(url, timeoutMs = 20000) {
  const txt = await httpGetRaw(url, timeoutMs, 0);
  if (txt) return txt;
  return curlGet(url, timeoutMs);
}

async function httpGetJson(url) {
  const txt = await httpGetRaw(url, 18000, 0);
  if (txt) {
    try { return JSON.parse(txt); } catch (_) {}
  }
  const cTxt = await curlGet(url, 20000);
  if (cTxt) {
    try { return JSON.parse(cTxt); } catch (_) {}
  }
  return null;
}

function periodSortKey(label) {
  const m = String(label || "").trim().match(/^([A-Za-z]{3})\s+(\d{2})$/);
  if (!m) return 0;
  const monMap = { Jan: 1, Feb: 2, Mar: 3, Apr: 4, May: 5, Jun: 6, Jul: 7, Aug: 8, Sep: 9, Oct: 10, Nov: 11, Dec: 12 };
  const mon = m[1].charAt(0).toUpperCase() + m[1].slice(1).toLowerCase();
  return (2000 + parseInt(m[2], 10)) * 100 + (monMap[mon] || 0);
}

function toFyKey(dateStr) {
  const s = String(dateStr || "").trim();
  const m = s.match(/(\d{1,2})[-\s]([A-Za-z]{3})[-\s](\d{4})/) || s.match(/(\d{4})-(\d{2})-(\d{2})/);
  if (!m) return "";
  if (m[1].length === 4) return `${m[1]}-${m[2]}`;
  const monMap = { JAN: "01", FEB: "02", MAR: "03", APR: "04", MAY: "05", JUN: "06", JUL: "07", AUG: "08", SEP: "09", OCT: "10", NOV: "11", DEC: "12" };
  return `${m[3]}-${monMap[m[2].toUpperCase()] || "03"}`;
}

function isValidXbrlUrl(u) {
  return typeof u === "string" && /^https:\/\/nsearchives\.nseindia\.(?:com|in)\/.+\.xml$/i.test(u.trim());
}

async function collectAnnualXbrlUrls(symbol, maxYears, targetFy, debugLog = false) {
  const byFy = new Map(); // fyKey -> [{ url, isConsolidated }]
  const addCandidate = (fk, url, isCons) => {
    if (!byFy.has(fk)) byFy.set(fk, []);
    const arr = byFy.get(fk);
    if (!arr.some((x) => x.url === url)) arr.push({ url, isConsolidated: isCons });
  };

  if (!targetFy || targetFy === "2026-03" || targetFy === "2025-03") {
    // 0. NSE Integrated Filing Results (covers 2025-2026+ Integrated XBRLs)
    const intResp = await httpGetJson(`https://www.nseindia.com/api/integrated-filing-results?index=equities&symbol=${encodeURIComponent(symbol)}`);
    const intRows = Array.isArray(intResp) ? intResp : (intResp && Array.isArray(intResp.data) ? intResp.data : []);
    if (debugLog) console.log(`[debug] ${symbol} integrated-filing-results count=${intRows.length}`, JSON.stringify(intRows.slice(0, 2)));
    for (const r of intRows) {
      if (!r) continue;
      const rawUrl = r.xbrl || r.xbrl_attachment || r.xbrlFile || "";
      if (!isValidXbrlUrl(rawUrl)) continue;
      const dtStr = String(r.toDate || r.to_date || r.qe_Date || r.periodEnd || "");
      if (!/Mar|20\d{2}-03/i.test(dtStr)) continue;
      const fk = toFyKey(dtStr);
      if (!fk) continue;
      if (targetFy && fk !== targetFy) continue;
      const consStr = String(r.consolidated || r.nature || r.resultType || r.type || "");
      const isCons = /consolidat/i.test(consStr) && !/non-consolidat/i.test(consStr);
      addCandidate(fk, rawUrl.trim(), isCons);
    }
  }

  if (!targetFy || targetFy === "2026-03") {
    // 1. Recent Integrated Filings (2025-2026+)
    const corp = await httpGetJson(`https://www.nseindia.com/api/top-corp-info?symbol=${encodeURIComponent(symbol)}&market=equities`);
    const finRows = (corp && corp.financial_results && Array.isArray(corp.financial_results.data)) ? corp.financial_results.data : [];
    if (debugLog) console.log(`[debug] ${symbol} top-corp-info finRows count=${finRows.length}`, JSON.stringify(finRows.slice(0, 2)));
    for (const r of finRows) {
      if (!r || !isValidXbrlUrl(r.xbrl_attachment)) continue;
      if (!/Mar/i.test(String(r.to_date || ""))) continue;
      const fk = toFyKey(r.to_date);
      if (!fk) continue;
      if (targetFy && fk !== targetFy) continue;
      const isCons = /consolidat/i.test(String(r.consolidated || "")) && !/non-consolidat/i.test(String(r.consolidated || ""));
      addCandidate(fk, r.xbrl_attachment.trim(), isCons);
    }
  }

  // 2. Multi-Year Annual Filings (2019-2024)
  let annRows = await httpGetJson(`https://www.nseindia.com/api/corporates-financial-results?index=equities&symbol=${encodeURIComponent(symbol)}&period=Annual`);
  if (!Array.isArray(annRows)) {
    await httpGet("https://www.nseindia.com/companies-listing/corporate-filings-financial-results", 15000);
    annRows = await httpGetJson(`https://www.nseindia.com/api/corporates-financial-results?index=equities&symbol=${encodeURIComponent(symbol)}&period=Annual`);
  }
  if (Array.isArray(annRows)) {
    for (const r of annRows) {
      if (!r || !isValidXbrlUrl(r.xbrl)) continue;
      const fk = toFyKey(r.toDate);
      if (!fk) continue;
      if (targetFy && fk !== targetFy) continue;
      const isCons = /^Consolidated$/i.test(String(r.consolidated || "").trim());
      addCandidate(fk, r.xbrl.trim(), isCons);
    }
  }

  const out = [];
  for (const [, arr] of Array.from(byFy.entries()).sort((a, b) => b[0].localeCompare(a[0])).slice(0, maxYears)) {
    const consOnly = arr.filter((x) => x.isConsolidated);
    const chosen = consOnly.length > 0 ? consOnly : arr;
    chosen.forEach((x) => out.push(x.url));
  }
  return out;
}

async function collectQuarterlyXbrlUrls(symbol, maxQuarters, only2025Gap = false) {
  const byQ = new Map(); // periodKey (YYYY-MM) -> { url, isConsolidated }
  const is2025Key = (fk) => fk === "2025-03" || fk === "2025-06" || fk === "2025-09";

  // 1. NSE Integrated Filing Results (covers 2025+ Integrated XBRLs including Mar/Jun/Sep 2025)
  const intUrl = only2025Gap
    ? `https://www.nseindia.com/api/integrated-filing-results?index=equities&symbol=${encodeURIComponent(symbol)}&from_date=01-01-2025&to_date=31-12-2025`
    : `https://www.nseindia.com/api/integrated-filing-results?index=equities&symbol=${encodeURIComponent(symbol)}`;
  const intResp = await httpGetJson(intUrl);
  const intRows = Array.isArray(intResp) ? intResp : (intResp && Array.isArray(intResp.data) ? intResp.data : []);
  for (const r of intRows) {
    if (!r) continue;
    if (/Governance/i.test(String(r.type || ""))) continue;
    const rawUrl = r.xbrl || r.xbrl_attachment || r.xbrlFile || "";
    if (!isValidXbrlUrl(rawUrl) || /GOVERNANCE/i.test(rawUrl)) continue;
    const fk = toFyKey(r.toDate || r.to_date || r.qe_Date || r.periodEnd);
    if (!fk) continue;
    if (only2025Gap && !is2025Key(fk)) continue;
    const consStr = String(r.consolidated || r.nature || r.resultType || "");
    const isCons = /consolidat/i.test(consStr) && !/non-consolidat/i.test(consStr);
    if (!byQ.has(fk) || (isCons && !byQ.get(fk).isConsolidated)) {
      byQ.set(fk, { url: rawUrl.trim(), isConsolidated: isCons });
    }
  }

  // 2. Recent Integrated Filings via top-corp-info
  const corp = await httpGetJson(`https://www.nseindia.com/api/top-corp-info?symbol=${encodeURIComponent(symbol)}&market=equities`);
  const finRows = (corp && corp.financial_results && Array.isArray(corp.financial_results.data)) ? corp.financial_results.data : [];
  for (const r of finRows) {
    if (!r || !isValidXbrlUrl(r.xbrl_attachment)) continue;
    const fk = toFyKey(r.to_date);
    if (!fk) continue;
    if (only2025Gap && !is2025Key(fk)) continue;
    const isCons = /consolidat/i.test(String(r.consolidated || "")) && !/non-consolidat/i.test(String(r.consolidated || ""));
    if (!byQ.has(fk) || (isCons && !byQ.get(fk).isConsolidated)) {
      byQ.set(fk, { url: r.xbrl_attachment.trim(), isConsolidated: isCons });
    }
  }

  if (!only2025Gap) {
    // 3. Legacy Quarterly Filings (2019-2024)
    let qRows = await httpGetJson(`https://www.nseindia.com/api/corporates-financial-results?index=equities&symbol=${encodeURIComponent(symbol)}&period=Quarterly`);
    if (!Array.isArray(qRows)) {
      await httpGet("https://www.nseindia.com/companies-listing/corporate-filings-financial-results", 15000);
      qRows = await httpGetJson(`https://www.nseindia.com/api/corporates-financial-results?index=equities&symbol=${encodeURIComponent(symbol)}&period=Quarterly`);
    }
    if (Array.isArray(qRows)) {
      for (const r of qRows) {
        if (!r || !isValidXbrlUrl(r.xbrl)) continue;
        const fk = toFyKey(r.toDate);
        if (!fk) continue;
        const isCons = /^Consolidated$/i.test(String(r.consolidated || "").trim());
        if (!byQ.has(fk) || (isCons && !byQ.get(fk).isConsolidated)) {
          byQ.set(fk, { url: r.xbrl.trim(), isConsolidated: isCons });
        }
      }
    }
  }

  // 4. Annual XBRLs also contain Q4 (OneD) for March quarter-end (fills missing Mar 25 Q4)
  if (!only2025Gap || !byQ.has("2025-03")) {
    const annRows = await httpGetJson(`https://www.nseindia.com/api/corporates-financial-results?index=equities&symbol=${encodeURIComponent(symbol)}&period=Annual`);
    if (Array.isArray(annRows)) {
      for (const r of annRows) {
        if (!r || !isValidXbrlUrl(r.xbrl)) continue;
        const fk = toFyKey(r.toDate);
        if (!fk) continue;
        if (only2025Gap && fk !== "2025-03") continue;
        const isCons = /^Consolidated$/i.test(String(r.consolidated || "").trim());
        if (!byQ.has(fk) || (isCons && !byQ.get(fk).isConsolidated)) {
          byQ.set(fk, { url: r.xbrl.trim(), isConsolidated: isCons });
        }
      }
    }
  }

  return Array.from(byQ.entries())
    .sort((a, b) => b[0].localeCompare(a[0]))
    .slice(0, maxQuarters)
    .map(([, v]) => v.url);
}

function scaleMoneyRowBy100(row, skipKeys) {
  if (!row || typeof row !== "object") return;
  for (const k of Object.keys(row)) {
    if (skipKeys.has(k)) continue;
    const raw = row[k];
    if (typeof raw !== "string") continue;
    const num = Number(raw.replace(/,/g, ""));
    if (Number.isFinite(num)) {
      row[k] = Math.round(num * 100).toLocaleString("en-IN");
    }
  }
}

function applyScaleSanityCheck(profile, xbrlData) {
  if (!xbrlData) return;
  const pNum = (v) => Number(String(v || "").replace(/[₹,%Cr,\s]/g, ""));
  const refAnnual = (Array.isArray(profile.annualPnl) ? profile.annualPnl : [])
    .filter((r) => r && r.year !== "TTM" && pNum(r.sales) > 200);
  const refQ = (Array.isArray(profile.quarterlyResults) ? profile.quarterlyResults : [])
    .filter((r) => r && pNum(r.sales) > 50);

  let needs100x = false;
  if (xbrlData.annualPnlRow && refAnnual.length > 0) {
    const curS = pNum(xbrlData.annualPnlRow.sales);
    const medRef = refAnnual.map((r) => pNum(r.sales)).sort((a, b) => a - b)[Math.floor(refAnnual.length / 2)];
    if (curS > 0 && medRef / curS > 40 && medRef / curS < 250) {
      needs100x = true;
    }
  } else if (xbrlData.quarterlyPnlRow && refQ.length > 0) {
    const curS = pNum(xbrlData.quarterlyPnlRow.sales);
    const medRef = refQ.map((r) => pNum(r.sales)).sort((a, b) => a - b)[Math.floor(refQ.length / 2)];
    if (curS > 0 && medRef / curS > 40 && medRef / curS < 250) {
      needs100x = true;
    }
  }

  if (needs100x) {
    const pnlSkip = new Set(["year", "period", "opm", "taxPct", "eps", "xbrlDetailed"]);
    const bsSkip = new Set(["year"]);
    const cfSkip = new Set(["year"]);
    scaleMoneyRowBy100(xbrlData.annualPnlRow, pnlSkip);
    scaleMoneyRowBy100(xbrlData.quarterlyPnlRow, pnlSkip);
    scaleMoneyRowBy100(xbrlData.balanceSheetRow, bsSkip);
    scaleMoneyRowBy100(xbrlData.priorBalanceSheetRow, bsSkip);
    scaleMoneyRowBy100(xbrlData.cashFlowRow, cfSkip);
  }
}

function applyEpsVerified100xFix(profile, xbrlData) {
  if (!xbrlData || !xbrlData.annualPnlRow) return;
  const pnl = xbrlData.annualPnlRow;
  const pNum = (v) => Number(String(v || "").replace(/[₹,%Cr,\s]/g, ""));
  const np = pNum(pnl.netProfit);
  const eps = pNum(pnl.eps);
  if (!(np > 0 && eps > 0)) return;

  const impliedSharesCr = np / eps;
  const bsList = Array.isArray(profile.balanceSheet) ? profile.balanceSheet : [];
  const bsSharesRef = bsList
    .map((b) => pNum(b && b.equityCapital))
    .filter((x) => Number.isFinite(x) && x > 0);
  // Check against known Balance Sheet equity scale (or prior year annualPnl netProfit/eps)
  const annRef = (Array.isArray(profile.annualPnl) ? profile.annualPnl : [])
    .filter((a) => a && a.year !== "TTM" && a.year !== pnl.year)
    .map((a) => {
      const anp = pNum(a.netProfit);
      const aeps = pNum(a.eps);
      return anp > 0 && aeps > 0 ? anp / aeps : NaN;
    })
    .filter((x) => Number.isFinite(x) && x > 0);

  const refShares = annRef.length > 0 ? annRef[annRef.length - 1] : (bsSharesRef.length > 0 ? bsSharesRef[bsSharesRef.length - 1] : NaN);
  if (!Number.isFinite(refShares) || refShares <= 0) return;

  const ratio = refShares / impliedSharesCr;
  if (ratio >= 75 && ratio <= 125) {
    const pnlSkip = new Set(["year", "period", "opm", "taxPct", "eps", "xbrlDetailed"]);
    scaleMoneyRowBy100(xbrlData.annualPnlRow, pnlSkip);
    scaleMoneyRowBy100(xbrlData.quarterlyPnlRow, pnlSkip);
    scaleMoneyRowBy100(xbrlData.balanceSheetRow, new Set(["year"]));
    scaleMoneyRowBy100(xbrlData.priorBalanceSheetRow, new Set(["year"]));
    scaleMoneyRowBy100(xbrlData.cashFlowRow, new Set(["year"]));
  }
}

function mergeXbrlIntoProfile(profile, xbrlData, options = {}) {
  if (!xbrlData) return false;
  if (!options.quarterlyOnly) applyEpsVerified100xFix(profile, xbrlData);
  let changed = false;

  if (xbrlData.balanceSheetRow && !options.quarterlyOnly) {
    if (!Array.isArray(profile.balanceSheet)) profile.balanceSheet = [];
    const upsertBs = (row) => {
      if (!row || !row.year) return;
      const idx = profile.balanceSheet.findIndex((r) => r && r.year === row.year);
      if (idx >= 0) profile.balanceSheet[idx] = { ...profile.balanceSheet[idx], ...row };
      else profile.balanceSheet.push(row);
    };
    upsertBs(xbrlData.balanceSheetRow);
    if (xbrlData.priorBalanceSheetRow) upsertBs(xbrlData.priorBalanceSheetRow);
    profile.balanceSheet.sort((a, b) => periodSortKey(a.year) - periodSortKey(b.year));
    if (profile.balanceSheet.length > 8) profile.balanceSheet = profile.balanceSheet.slice(-8);
    changed = true;
  }

  if (xbrlData.cashFlowRow && !options.quarterlyOnly) {
    if (!Array.isArray(profile.cashFlows)) profile.cashFlows = [];
    const idx = profile.cashFlows.findIndex((r) => r && r.year === xbrlData.cashFlowRow.year);
    if (idx >= 0) profile.cashFlows[idx] = { ...profile.cashFlows[idx], ...xbrlData.cashFlowRow };
    else profile.cashFlows.push(xbrlData.cashFlowRow);
    profile.cashFlows.sort((a, b) => periodSortKey(a.year) - periodSortKey(b.year));
    if (profile.cashFlows.length > 8) profile.cashFlows = profile.cashFlows.slice(-8);
    changed = true;
  }

  if (xbrlData.annualPnlRow && !options.quarterlyOnly) {
    if (!Array.isArray(profile.annualPnl)) profile.annualPnl = [];
    const ttmRow = profile.annualPnl.find((r) => r && r.year === "TTM") || null;
    const fyRows = profile.annualPnl.filter((r) => r && r.year && r.year !== "TTM");
    const idx = fyRows.findIndex((r) => r.year === xbrlData.annualPnlRow.year);
    if (idx >= 0) fyRows[idx] = xbrlData.annualPnlRow;
    else fyRows.push(xbrlData.annualPnlRow);
    fyRows.sort((a, b) => periodSortKey(a.year) - periodSortKey(b.year));
    const trimmed = fyRows.length > 8 ? fyRows.slice(-8) : fyRows;
    profile.annualPnl = ttmRow ? [...trimmed, ttmRow] : trimmed;
    changed = true;
  }

  if (xbrlData.quarterlyPnlRow && options.includeQuarterly) {
    if (!Array.isArray(profile.quarterlyResults)) profile.quarterlyResults = [];
    const qIdx = profile.quarterlyResults.findIndex((r) => r && r.period === xbrlData.quarterlyPnlRow.period);
    if (qIdx >= 0) profile.quarterlyResults[qIdx] = xbrlData.quarterlyPnlRow;
    else profile.quarterlyResults.push(xbrlData.quarterlyPnlRow);
    profile.quarterlyResults.sort((a, b) => periodSortKey(a.period) - periodSortKey(b.period));
    if (profile.quarterlyResults.length > 16) {
      profile.quarterlyResults = profile.quarterlyResults.slice(-16);
    }
    changed = true;
  }

  return changed;
}

async function main() {
  const args = process.argv.slice(2);
  const symArg = args.find((a) => a.startsWith("--symbols="));
  const shardArg = args.find((a) => a.startsWith("--shard="));
  const limitArg = args.find((a) => a.startsWith("--limit="));
  const yearsArg = args.find((a) => a.startsWith("--years="));
  const targetFyArg = args.find((a) => a.startsWith("--target-fy="));
  const isQuarterly = args.includes("--quarterly");
  const isGap2025 = args.includes("--gap-2025");
  const isFixMar26 = args.includes("--fix-mar26");
  const quartersArg = args.find((a) => a.startsWith("--quarters="));

  const targetSymbols = symArg ? new Set(symArg.split("=")[1].split(",").map((s) => s.trim().toUpperCase()).filter(Boolean)) : null;
  const targetShard = shardArg ? shardArg.split("=")[1].trim().toUpperCase() : null;
  const limit = limitArg ? Math.max(1, parseInt(limitArg.split("=")[1], 10)) : Infinity;
  const maxYears = yearsArg ? Math.max(1, Math.min(8, parseInt(yearsArg.split("=")[1], 10))) : 5;
  const maxQuarters = quartersArg ? Math.max(4, Math.min(20, parseInt(quartersArg.split("=")[1], 10))) : 16;
  const targetFy = targetFyArg ? targetFyArg.split("=")[1].trim() : "";
  const targetFyLabel = targetFy && /^\d{4}-03$/.test(targetFy) ? `Mar ${targetFy.slice(2, 4)}` : "";

  // Warm up NSE session cookies
  await httpGet("https://www.nseindia.com/", 15000);
  await httpGet("https://www.nseindia.com/companies-listing/corporate-filings-financial-results", 15000);

  let shardFiles = fs.readdirSync(PROFILES_DIR).filter((f) => f.endsWith(".json")).sort();
  if (targetShard) {
    shardFiles = shardFiles.filter((f) => f.toUpperCase() === `${targetShard}.JSON`);
  }

  let processed = 0;
  let updated = 0;

  for (const file of shardFiles) {
    if (processed >= limit) break;
    const filePath = path.join(PROFILES_DIR, file);
    const shard = JSON.parse(fs.readFileSync(filePath, "utf8"));
    let shardDirty = false;

    for (const [sym, profile] of Object.entries(shard)) {
      if (processed >= limit) break;
      if (targetSymbols && !targetSymbols.has(sym.toUpperCase())) continue;

      const annList = Array.isArray(profile.annualPnl) ? profile.annualPnl : [];
      const detailedCount = annList.filter((r) => r && r.xbrlDetailed).length;
      if (isFixMar26) {
        if (!targetSymbols) {
          if (profile.xbrlMar26ConsFixedAt) continue;
          const m25 = annList.find((r) => r && r.year === "Mar 25");
          const m26 = annList.find((r) => r && r.year === "Mar 26");
          const pNum = (v) => Number(String(v || "").replace(/[₹,%Cr,\s]/g, ""));
          const s25 = m25 ? pNum(m25.sales) : 0;
          const s26 = m26 ? pNum(m26.sales) : 0;
          if (!(s25 > 500 && s26 > 0 && s26 < s25 * 0.88 && m26 && m26.xbrlDetailed)) continue;
        }
      } else if (isGap2025) {
        if (!targetSymbols) {
          if (profile.xbrl2025V2CheckedAt) continue;
          const qSet = new Set((Array.isArray(profile.quarterlyResults) ? profile.quarterlyResults : []).map((q) => q && q.period));
          if (qSet.size === 0) continue;
          if (qSet.has("Mar 25") && qSet.has("Jun 25") && qSet.has("Sep 25")) continue;
        }
      } else if (isQuarterly) {
        if (!targetSymbols && profile.xbrlQuarterlyCheckedAt) continue;
      } else if (targetFy) {
        if (!targetSymbols) {
          if (detailedCount === 0) continue;
          if (profile.xbrl5yCheckedAt) continue;
          if (targetFyLabel && annList.some((r) => r && r.year === targetFyLabel && r.xbrlDetailed)) continue;
        }
      } else if (!targetSymbols && (profile.xbrlBackfilledAt || detailedCount >= Math.min(4, maxYears))) {
        continue;
      }

      processed++;
      const useQ = isQuarterly || isGap2025;
      const effectiveFy = isFixMar26 ? "2026-03" : targetFy;
      const urls = useQ
        ? await collectQuarterlyXbrlUrls(sym, maxQuarters, isGap2025)
        : await collectAnnualXbrlUrls(sym, effectiveFy ? 1 : maxYears, effectiveFy, Boolean(targetSymbols));
      let symChanged = false;
      const parsedList = [];
      for (const u of urls) {
        const xml = await httpGet(u, 25000);
        const parsed = parseNseXbrlXml(xml);
        if (parsed) parsedList.push(parsed);
      }
      // Prefer Consolidated XBRLs over Standalone when both exist for the same run
      parsedList.sort((a, b) => (a.isConsolidated ? 1 : 0) - (b.isConsolidated ? 1 : 0));
      for (const parsed of parsedList) {
        if (mergeXbrlIntoProfile(profile, parsed, { includeQuarterly: useQ, quarterlyOnly: useQ })) {
          symChanged = true;
        }
      }

      if (!targetSymbols) {
        if (isFixMar26) profile.xbrlMar26ConsFixedAt = new Date().toISOString().slice(0, 10);
        else if (isGap2025) profile.xbrl2025V2CheckedAt = new Date().toISOString().slice(0, 10);
        else if (isQuarterly) profile.xbrlQuarterlyCheckedAt = new Date().toISOString().slice(0, 10);
        else if (targetFy) profile.xbrl5yCheckedAt = new Date().toISOString().slice(0, 10);
        else profile.xbrlBackfilledAt = new Date().toISOString().slice(0, 10);
        shardDirty = true;
      }

      if (symChanged) {
        shardDirty = true;
        updated++;
        const listLabel = useQ
          ? (profile.quarterlyResults || []).map((r) => r.period).join(", ")
          : (profile.annualPnl || []).map((r) => r.year).join(", ");
        console.log(`[${updated}] ${sym}: backfilled ${useQ ? "Quarterly" : "Annual"} XBRL (${listLabel})`);
      } else {
        console.log(`[skip] ${sym}: no ${useQ ? "quarterly" : "annual"} XBRL URLs found`);
      }
      await new Promise((r) => setTimeout(r, 120));
    }

    if (shardDirty) {
      fs.writeFileSync(filePath, JSON.stringify(shard), "utf8");
    }
  }

  console.log(`\nDone. Inspected ${processed} symbols, updated ${updated} profiles.`);
}

main().catch((err) => {
  console.error("Backfill error:", err);
  process.exit(1);
});
