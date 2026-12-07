#!/usr/bin/env node
/**
 * Stamps a fresh cache-busting ?v=YYYYMMDDHHMM query parameter onto data JS tags
 * across all HTML files, bumps the PWA service worker cache version in sw.js,
 * and writes data/sync-manifest.json as the single source of truth for live freshness checks.
 */
const fs = require('fs');
const path = require('path');
const store = require('./lib/screener-store');

const ROOT = path.join(__dirname, '..');

const now = new Date();
const ist = new Date(now.getTime() + 5.5 * 3600 * 1000);
const stamp = [
  ist.getUTCFullYear(),
  String(ist.getUTCMonth() + 1).padStart(2, '0'),
  String(ist.getUTCDate()).padStart(2, '0'),
  String(ist.getUTCHours()).padStart(2, '0'),
  String(ist.getUTCMinutes()).padStart(2, '0')
].join('');

const htmlFiles = fs
  .readdirSync(ROOT)
  .filter((name) => name.toLowerCase().endsWith('.html'))
  .sort();

let updatedFiles = 0;
for (const rel of htmlFiles) {
  const full = path.join(ROOT, rel);
  const orig = fs.readFileSync(full, 'utf8');
  const next = orig.replace(
    /(src="js\/(?:screener-index|ipo-data|market-pulse-data|stock-search|data-manifest|mutual-funds)\.js)(?:\?v=[^"]*)?(")/g,
    `$1?v=${stamp}$2`
  );
  if (next !== orig) {
    fs.writeFileSync(full, next, 'utf8');
    updatedFiles++;
  }
}

// Bump Service Worker cache version so old HTML shells are evicted immediately
const swPath = path.join(ROOT, 'sw.js');
if (fs.existsSync(swPath)) {
  const swOrig = fs.readFileSync(swPath, 'utf8');
  const swNext = swOrig.replace(
    /const CACHE_NAME = "stocks360-pwa-[^"]*";/,
    `const CACHE_NAME = "stocks360-pwa-${stamp}";`
  );
  if (swNext !== swOrig) {
    fs.writeFileSync(swPath, swNext, 'utf8');
  }
}

// Write data/sync-manifest.json from the committed js/screener-index.js dataset
const dataset = store.loadScreenerDataset(store.INDEX_FILE_PATH);
const stocks = Array.isArray(dataset?.stocks) ? dataset.stocks : [];
const counts = {};
for (const s of stocks) {
  const lbl = s && s.lastUpdated ? String(s.lastUpdated) : '';
  if (lbl) counts[lbl] = (counts[lbl] || 0) + 1;
}
const topLabel =
  Object.entries(counts).sort((a, b) => b[1] - a[1])[0]?.[0] || '';
const dateMatch = topLabel.match(/\((\d{2}-[A-Za-z]{3}-\d{4})\)/);

const r2PublicBaseUrl = (process.env.R2_PUBLIC_BASE_URL || '').trim().replace(/\/+$/, '');

const manifest = {
  schemaVersion: 1,
  stamp,
  generatedAt: now.toISOString(),
  tradingDate: dateMatch ? dateMatch[1] : null,
  lastUpdatedLabel: topLabel,
  totalStocks: stocks.length,
  ...(r2PublicBaseUrl ? { r2PublicBaseUrl } : {})
};

const manifestPath = path.join(ROOT, 'data', 'sync-manifest.json');
fs.mkdirSync(path.dirname(manifestPath), { recursive: true });
fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2) + '\n', 'utf8');

console.log(
  `Stamped ?v=${stamp} across ${updatedFiles} HTML files, bumped sw.js, and wrote data/sync-manifest.json (${manifest.lastUpdatedLabel}, ${manifest.totalStocks} stocks).`
);
