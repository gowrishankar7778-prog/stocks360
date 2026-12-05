#!/usr/bin/env node
/**
 * One-time / on-demand backfill for rolling 20-day NSE Delivery % & Volume metrics.
 * Uses the exact last 20 trading dates from nse-ohlcv-history.json.gz,
 * fetches official NSE sec_bhavdata_full_DDMMYYYY.csv, writes
 * data/market/nse-delivery-history.json.gz, and hydrates js/screener-index.js.
 */

const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const { execFile } = require('child_process');
const { loadScreenerDataset, writeScreenerIndex, writeScreenerDataIfPresent } = require('./lib/screener-store');
const {
  parseNseDeliveryCsv,
  applyRollingDeliveryMetrics,
  applyRollingVolumeMetrics,
  fetchBuffer
} = require('./update-nse-stocks');

const HISTORY_FILE = path.join(__dirname, '..', 'data', 'market', 'nse-ohlcv-history.json.gz');
const DELIVERY_HISTORY_FILE = path.join(__dirname, '..', 'data', 'market', 'nse-delivery-history.json.gz');
const MAX_DELIVERY_DAYS = 20;

function fetchCsvTextFast(url) {
  return new Promise((resolve) => {
    const bin = process.platform === 'win32' ? 'curl.exe' : 'curl';
    execFile(
      bin,
      [
        '-sS',
        '-L',
        '--max-time', '15',
        '-A', 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
        '-e', 'https://www.nseindia.com/',
        url
      ],
      { encoding: 'utf8', maxBuffer: 20 * 1024 * 1024 },
      async (err, stdout) => {
        if (!err && stdout && stdout.length > 500 && !stdout.includes('<html')) {
          return resolve(stdout);
        }
        const fb = await fetchBuffer(url);
        if (fb.status === 200 && fb.buffer && fb.buffer.length > 500) {
          return resolve(fb.buffer.toString('utf8'));
        }
        resolve('');
      }
    );
  });
}

async function backfillDeliveryHistory() {
  let historyMap = {};
  if (fs.existsSync(HISTORY_FILE)) {
    historyMap = JSON.parse(zlib.gunzipSync(fs.readFileSync(HISTORY_FILE)).toString('utf8'));
  }

  const refBars = historyMap.TCS || historyMap.RELIANCE || historyMap.INFY || [];
  const targetDates = refBars.slice(-MAX_DELIVERY_DAYS).map((b) => b[0]).filter(Boolean);
  if (targetDates.length === 0) {
    throw new Error('No reference trading dates found in nse-ohlcv-history.json.gz');
  }

  const delivHistoryMap = {};
  if (fs.existsSync(DELIVERY_HISTORY_FILE)) {
    try {
      Object.assign(delivHistoryMap, JSON.parse(zlib.gunzipSync(fs.readFileSync(DELIVERY_HISTORY_FILE)).toString('utf8')));
    } catch (_) {}
  }

  let loadedCount = 0;
  for (let i = 0; i < targetDates.length; i += 4) {
    const batch = targetDates.slice(i, i + 4);
    await Promise.all(
      batch.map(async (isoDate) => {
        const [yyyy, mm, dd] = isoDate.split('-');
        const url = `https://nsearchives.nseindia.com/products/content/sec_bhavdata_full_${dd}${mm}${yyyy}.csv`;
        let csvText = await fetchCsvTextFast(url);
        let map = csvText ? parseNseDeliveryCsv(csvText) : null;
        if (!map) {
          csvText = await fetchCsvTextFast(url);
          map = csvText ? parseNseDeliveryCsv(csvText) : null;
        }
        if (map) {
          loadedCount++;
          for (const [sym, info] of map.entries()) {
            if (!Array.isArray(delivHistoryMap[sym])) delivHistoryMap[sym] = [];
            const arr = delivHistoryMap[sym];
            const idx = arr.findIndex((r) => r && r[0] === isoDate);
            if (idx >= 0) {
              arr[idx] = [isoDate, info.deliveryPct];
            } else {
              arr.push([isoDate, info.deliveryPct]);
            }
          }
          console.log(`✓ [${loadedCount}/${targetDates.length}] Loaded NSE delivery CSV for ${isoDate} (${map.size} symbols)`);
        } else {
          console.warn(`! Skipped ${isoDate} (unavailable)`);
        }
      })
    );
  }

  for (const sym of Object.keys(delivHistoryMap)) {
    delivHistoryMap[sym] = delivHistoryMap[sym]
      .sort((a, b) => String(a[0]).localeCompare(String(b[0])))
      .slice(-MAX_DELIVERY_DAYS);
  }

  fs.mkdirSync(path.dirname(DELIVERY_HISTORY_FILE), { recursive: true });
  fs.writeFileSync(DELIVERY_HISTORY_FILE, zlib.gzipSync(JSON.stringify(delivHistoryMap)));
  const gzSizeKb = (fs.statSync(DELIVERY_HISTORY_FILE).size / 1024).toFixed(1);
  console.log(`✓ Saved ${DELIVERY_HISTORY_FILE} (${Object.keys(delivHistoryMap).length} symbols, ${gzSizeKb} KB)`);

  const { stocks, defsContent, resolvedLabel, eodSyncTag } = loadScreenerDataset(path.join(__dirname, '..', 'js', 'screener-index.js'));
  let updated = 0;
  for (const s of stocks) {
    const sym = String(s.symbol || '').toUpperCase();
    const dArr = delivHistoryMap[sym];
    const vArr = historyMap[sym];
    if (Array.isArray(dArr) && dArr.length > 0) {
      applyRollingDeliveryMetrics(s, dArr);
      updated++;
    }
    if (Array.isArray(vArr) && vArr.length > 0) {
      applyRollingVolumeMetrics(s, vArr);
    }
  }

  writeScreenerDataIfPresent(stocks, defsContent, 'Hydrated rolling 20-day Delivery & Volume metrics.', resolvedLabel || 'Official EOD');
  const bytes = writeScreenerIndex(stocks, defsContent, resolvedLabel || 'Official EOD', eodSyncTag || '');
  console.log(`✓ Hydrated ${updated} NSE stocks in js/screener-index.js (${(bytes / 1024).toFixed(1)} KB)`);
}

backfillDeliveryHistory().catch((err) => {
  console.error('Backfill failed:', err.message);
  process.exit(1);
});
