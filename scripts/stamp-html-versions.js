#!/usr/bin/env node
/**
 * Stamps a fresh cache-busting ?v=YYYYMMDDHHMM query parameter onto data JS tags
 * (screener-index.js, ipo-data.js, market-pulse-data.js, stock-search.js) across HTML files
 * so Cloudflare/browser caches always serve the latest daily synced datasets.
 */
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const HTML_FILES = [
  'index.html',
  'screener.html',
  'market-snapshot.html',
  'ipo.html',
  'ask.html',
  'newsletter.html'
];

const now = new Date();
const ist = new Date(now.getTime() + 5.5 * 3600 * 1000);
const stamp = [
  ist.getUTCFullYear(),
  String(ist.getUTCMonth() + 1).padStart(2, '0'),
  String(ist.getUTCDate()).padStart(2, '0'),
  String(ist.getUTCHours()).padStart(2, '0'),
  String(ist.getUTCMinutes()).padStart(2, '0')
].join('');

let updatedFiles = 0;
for (const rel of HTML_FILES) {
  const full = path.join(ROOT, rel);
  if (!fs.existsSync(full)) continue;
  const orig = fs.readFileSync(full, 'utf8');
  const next = orig.replace(
    /(src="js\/(?:screener-index|ipo-data|market-pulse-data|stock-search)\.js)\?v=[^"]*(")/g,
    `$1?v=${stamp}$2`
  );
  if (next !== orig) {
    fs.writeFileSync(full, next, 'utf8');
    updatedFiles++;
  }
}
console.log(`Stamped ?v=${stamp} across ${updatedFiles} HTML files.`);
