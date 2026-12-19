'use strict';

const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.resolve(__dirname, '..');
const PROFILES_DIR = path.join(ROOT, 'data', 'profiles');
const SCREENER_JS = path.join(ROOT, 'js', 'screener-index.js');
const SUPER_JSON = path.join(ROOT, 'data', 'superstar-portfolios.json');

function parseNum(v) {
  if (typeof v === 'number') return Number.isFinite(v) ? v : NaN;
  if (v === null || v === undefined) return NaN;
  const s = String(v).replace(/[₹,%Cr,\s]/g, '').trim();
  if (!s || s === '--' || s === 'N/A') return NaN;
  const n = Number(s);
  return Number.isFinite(n) ? n : NaN;
}

function parsePeriodYm(str) {
  const m = String(str || '').trim().match(/^([A-Za-z]{3})\s+(\d{2,4})$/);
  if (!m) return null;
  const months = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12 };
  const mo = months[m[1].toLowerCase()];
  if (!mo) return null;
  let yr = Number(m[2]);
  if (yr < 100) yr += 2000;
  return yr * 12 + mo;
}

function auditProfiles() {
  const files = fs.readdirSync(PROFILES_DIR).filter((f) => f.endsWith('.json')).sort();
  const stats = {
    totalCompanies: 0,
    missingQuarterly: 0,
    quarterlyUnder4: 0,
    quarterlyWithSkippedQuarters: [],
    quarterlyOutOfOrder: [],
    quarterlyMissingDetailedRows: 0,
    quarterlyWithDetailedRows: 0,
    missingAnnualPnl: 0,
    annualUnder3: 0,
    annualWithXbrlDetailed: 0,
    missingBalanceSheet: 0,
    missingCashFlow: 0,
    extremeDebtorDays: [],
    extremeOpm: [],
    nanOrUndefinedStrings: []
  };

  for (const file of files) {
    const data = JSON.parse(fs.readFileSync(path.join(PROFILES_DIR, file), 'utf8'));
    for (const [sym, p] of Object.entries(data)) {
      stats.totalCompanies++;
      const rawJson = JSON.stringify(p);
      if (/\bNaN\b|"undefined"/i.test(rawJson)) {
        stats.nanOrUndefinedStrings.push(sym);
      }

      // 1. Quarterly Results
      const qr = Array.isArray(p.quarterlyResults) ? p.quarterlyResults : [];
      if (qr.length === 0) {
        stats.missingQuarterly++;
      } else {
        if (qr.length < 4) stats.quarterlyUnder4++;
        const hasDetail = qr.some((q) => q && (q.otherIncome !== undefined || q.pbt !== undefined || q.depreciation !== undefined));
        if (hasDetail) stats.quarterlyWithDetailedRows++;
        else stats.quarterlyMissingDetailedRows++;

        let prevYm = null;
        let hasGap = false;
        let outOfOrder = false;
        for (const q of qr) {
          const ym = parsePeriodYm(q && q.period);
          if (ym !== null && prevYm !== null) {
            const diff = ym - prevYm;
            if (diff <= 0) outOfOrder = true;
            else if (diff > 3) hasGap = true;
          }
          if (ym !== null) prevYm = ym;
        }
        if (hasGap) stats.quarterlyWithSkippedQuarters.push(sym);
        if (outOfOrder) stats.quarterlyOutOfOrder.push(sym);
      }

      // 2. Annual P&L
      const ann = Array.isArray(p.annualPnl) ? p.annualPnl : [];
      const annReal = ann.filter((a) => a && a.year !== 'TTM');
      if (annReal.length === 0) {
        stats.missingAnnualPnl++;
      } else {
        if (annReal.length < 3) stats.annualUnder3++;
        if (annReal.some((a) => a.xbrlDetailed)) stats.annualWithXbrlDetailed++;
        const lastAnn = annReal[annReal.length - 1];
        const opm = parseNum(lastAnn && lastAnn.opm);
        if (Number.isFinite(opm) && (opm > 100 || opm < -100)) {
          stats.extremeOpm.push({ sym, year: lastAnn.year, opm });
        }
      }

      // 3. Balance Sheet & Cash Flow
      const bs = Array.isArray(p.balanceSheet) ? p.balanceSheet : [];
      const cf = Array.isArray(p.cashFlows) ? p.cashFlows : [];
      if (bs.length === 0) stats.missingBalanceSheet++;
      if (cf.length === 0) stats.missingCashFlow++;

      if (bs.length > 0 && annReal.length > 0) {
        const lastBs = bs[bs.length - 1];
        const lastAnn = annReal[annReal.length - 1];
        const rec = parseNum(lastBs && lastBs.receivables);
        const sales = parseNum(lastAnn && lastAnn.sales);
        if (Number.isFinite(rec) && Number.isFinite(sales) && sales > 0) {
          const dd = Math.round((rec / sales) * 365);
          if (dd > 500) stats.extremeDebtorDays.push({ sym, debtorDays: dd, rec, sales });
        }
      }
    }
  }
  return stats;
}

function auditScreener() {
  const code = fs.readFileSync(SCREENER_JS, 'utf8');
  const ctx = {};
  vm.runInNewContext(code + '\nthis.__DATASET = typeof STOCKS_SCREENER_DATASET !== "undefined" ? STOCKS_SCREENER_DATASET : [];', ctx);
  const rows = Array.isArray(ctx.__DATASET) ? ctx.__DATASET : [];
  const fields = ['marketCapCr', 'cmp', 'pe', 'roePct', 'rocePct', 'ttmSalesCr', 'ttmPatCr', 'ttmEps', 'promoterPct', 'debtorDays', 'salesCagr3y', 'salesCagr5y', 'qvtOverall'];
  const missingCounts = {};
  fields.forEach((f) => { missingCounts[f] = 0; });
  let nonFiniteCount = 0;

  for (const r of rows) {
    for (const f of fields) {
      const v = r[f];
      if (v === null || v === undefined || v === '') missingCounts[f]++;
      else if (typeof v === 'number' && !Number.isFinite(v)) nonFiniteCount++;
    }
  }
  return { totalScreenerStocks: rows.length, nonFiniteCount, missingCounts };
}

function auditSuperInvestors() {
  const d = JSON.parse(fs.readFileSync(SUPER_JSON, 'utf8'));
  let totalHoldings = 0;
  let activeHoldings = 0;
  let missingActiveVal = 0;
  for (const inv of (d.investors || [])) {
    for (const h of (inv.holdings || [])) {
      totalHoldings++;
      if (h.activeInLatest) {
        activeHoldings++;
        if (h.estValueCr === null || h.estValueCr === undefined) missingActiveVal++;
      }
    }
  }
  return {
    totalInvestors: (d.investors || []).length,
    latestFilingQuarter: d.latestFilingQuarter,
    totalHoldings,
    activeHoldings,
    missingActiveVal
  };
}

function auditMutualFunds() {
  const mfPath = path.join(ROOT, 'data', 'mutual-funds', 'top-mutual-funds.json');
  if (!fs.existsSync(mfPath)) return { error: 'missing top-mutual-funds.json' };
  const d = JSON.parse(fs.readFileSync(mfPath, 'utf8'));
  const funds = Array.isArray(d) ? d : (Array.isArray(d.funds) ? d.funds : (Array.isArray(d.schemes) ? d.schemes : []));
  let missingNav = 0;
  for (const f of funds) {
    if (!f || (f.nav === undefined && f.latestNav === undefined)) missingNav++;
  }
  return { totalMutualFunds: funds.length, missingNav };
}

function auditUsStocks() {
  const usDir = path.join(ROOT, 'data', 'us');
  if (!fs.existsSync(usDir)) return { error: 'missing data/us' };
  const files = fs.readdirSync(usDir).filter((f) => f.endsWith('.json'));
  return { usFiles: files };
}

const report = {
  profiles: auditProfiles(),
  screener: auditScreener(),
  superInvestors: auditSuperInvestors(),
  mutualFunds: auditMutualFunds(),
  usStocks: auditUsStocks()
};

console.log(JSON.stringify({
  profiles: {
    ...report.profiles,
    quarterlyWithSkippedQuartersCount: report.profiles.quarterlyWithSkippedQuarters.length,
    quarterlyWithSkippedQuartersSample: report.profiles.quarterlyWithSkippedQuarters.slice(0, 15),
    quarterlyOutOfOrderCount: report.profiles.quarterlyOutOfOrder.length,
    quarterlyOutOfOrderSample: report.profiles.quarterlyOutOfOrder.slice(0, 10),
    extremeDebtorDaysCount: report.profiles.extremeDebtorDays.length,
    extremeDebtorDaysSample: report.profiles.extremeDebtorDays.slice(0, 10),
    extremeOpmCount: report.profiles.extremeOpm.length,
    extremeOpmSample: report.profiles.extremeOpm.slice(0, 10),
    nanOrUndefinedStringsCount: report.profiles.nanOrUndefinedStrings.length,
    nanOrUndefinedStringsSample: report.profiles.nanOrUndefinedStrings.slice(0, 10),
    quarterlyWithSkippedQuarters: undefined,
    quarterlyOutOfOrder: undefined,
    extremeDebtorDays: undefined,
    extremeOpm: undefined,
    nanOrUndefinedStrings: undefined
  },
  screener: report.screener,
  superInvestors: report.superInvestors,
  mutualFunds: report.mutualFunds,
  usStocks: report.usStocks
}, null, 2));
