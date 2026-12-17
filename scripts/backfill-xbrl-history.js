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

async function collectAnnualXbrlUrls(symbol, maxYears, targetFy) {
  const byFy = new Map(); // fyKey -> { url, isConsolidated }

  if (!targetFy) {
    // 1. Recent Integrated Filings (2025-2026+)
    const corp = await httpGetJson(`https://www.nseindia.com/api/top-corp-info?symbol=${encodeURIComponent(symbol)}&market=equities`);
    const finRows = (corp && corp.financial_results && Array.isArray(corp.financial_results.data)) ? corp.financial_results.data : [];
    for (const r of finRows) {
      if (!r || !isValidXbrlUrl(r.xbrl_attachment)) continue;
      if (!/Mar/i.test(String(r.to_date || ""))) continue;
      const fk = toFyKey(r.to_date);
      if (!fk) continue;
      const isCons = /consolidat/i.test(String(r.consolidated || "")) && !/non-consolidat/i.test(String(r.consolidated || ""));
      if (!byFy.has(fk) || (isCons && !byFy.get(fk).isConsolidated)) {
        byFy.set(fk, { url: r.xbrl_attachment.trim(), isConsolidated: isCons });
      }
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
      if (!byFy.has(fk) || (isCons && !byFy.get(fk).isConsolidated)) {
        byFy.set(fk, { url: r.xbrl.trim(), isConsolidated: isCons });
      }
    }
  }

  return Array.from(byFy.entries())
    .sort((a, b) => b[0].localeCompare(a[0]))
    .slice(0, maxYears)
    .map(([, v]) => v.url);
}

function mergeXbrlIntoProfile(profile, xbrlData) {
  if (!xbrlData) return false;
  let changed = false;

  if (xbrlData.balanceSheetRow) {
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

  if (xbrlData.cashFlowRow) {
    if (!Array.isArray(profile.cashFlows)) profile.cashFlows = [];
    const idx = profile.cashFlows.findIndex((r) => r && r.year === xbrlData.cashFlowRow.year);
    if (idx >= 0) profile.cashFlows[idx] = { ...profile.cashFlows[idx], ...xbrlData.cashFlowRow };
    else profile.cashFlows.push(xbrlData.cashFlowRow);
    profile.cashFlows.sort((a, b) => periodSortKey(a.year) - periodSortKey(b.year));
    if (profile.cashFlows.length > 8) profile.cashFlows = profile.cashFlows.slice(-8);
    changed = true;
  }

  if (xbrlData.annualPnlRow) {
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

  return changed;
}

async function main() {
  const args = process.argv.slice(2);
  const symArg = args.find((a) => a.startsWith("--symbols="));
  const shardArg = args.find((a) => a.startsWith("--shard="));
  const limitArg = args.find((a) => a.startsWith("--limit="));
  const yearsArg = args.find((a) => a.startsWith("--years="));
  const targetFyArg = args.find((a) => a.startsWith("--target-fy="));

  const targetSymbols = symArg ? new Set(symArg.split("=")[1].split(",").map((s) => s.trim().toUpperCase()).filter(Boolean)) : null;
  const targetShard = shardArg ? shardArg.split("=")[1].trim().toUpperCase() : null;
  const limit = limitArg ? Math.max(1, parseInt(limitArg.split("=")[1], 10)) : Infinity;
  const maxYears = yearsArg ? Math.max(1, Math.min(8, parseInt(yearsArg.split("=")[1], 10))) : 5;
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
      if (targetFy) {
        if (!targetSymbols) {
          if (detailedCount === 0) continue;
          if (profile.xbrl5yCheckedAt) continue;
          if (targetFyLabel && annList.some((r) => r && r.year === targetFyLabel && r.xbrlDetailed)) continue;
        }
      } else if (!targetSymbols && (profile.xbrlBackfilledAt || detailedCount >= Math.min(4, maxYears))) {
        continue;
      }

      processed++;
      const urls = await collectAnnualXbrlUrls(sym, targetFy ? 1 : maxYears, targetFy);
      let symChanged = false;
      for (const u of urls) {
        const xml = await httpGet(u, 25000);
        const parsed = parseNseXbrlXml(xml);
        if (mergeXbrlIntoProfile(profile, parsed)) {
          symChanged = true;
        }
      }

      if (!targetSymbols) {
        if (targetFy) profile.xbrl5yCheckedAt = new Date().toISOString().slice(0, 10);
        else profile.xbrlBackfilledAt = new Date().toISOString().slice(0, 10);
        shardDirty = true;
      }

      if (symChanged) {
        shardDirty = true;
        updated++;
        const yearsList = (profile.annualPnl || []).map((r) => r.year).join(", ");
        console.log(`[${updated}] ${sym}: backfilled XBRL (${yearsList})`);
      } else {
        console.log(`[skip] ${sym}: no annual XBRL URLs found`);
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
