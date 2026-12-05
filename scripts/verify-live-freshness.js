#!/usr/bin/env node
/**
 * Live Post-Deploy Freshness Gate:
 * Polls live endpoints (stocks360.in and stocks360.web.app) after deployment
 * to verify they are serving the exact data/sync-manifest.json committed in this run.
 * Exits non-zero if any target endpoint remains stale after the timeout.
 */
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const MANIFEST_PATH = path.join(ROOT, 'data', 'sync-manifest.json');

const DEFAULT_TARGETS = [
  'https://stocks360.web.app/data/sync-manifest.json',
  'https://stocks360.in/data/sync-manifest.json'
];

function parseArgs(argv) {
  let timeoutSec = 240;
  let intervalSec = 15;
  let warnOnly = false;
  for (const arg of argv) {
    if (arg.startsWith('--timeout=')) timeoutSec = Math.max(5, Number(arg.split('=')[1]) || 240);
    if (arg.startsWith('--interval=')) intervalSec = Math.max(3, Number(arg.split('=')[1]) || 15);
    if (arg === '--warn-only') warnOnly = true;
  }
  return { timeoutSec, intervalSec, warnOnly };
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function fetchManifest(baseUrl) {
  const url = `${baseUrl}?t=${Date.now()}`;
  const res = await fetch(url, {
    headers: {
      'Cache-Control': 'no-cache, no-store',
      Pragma: 'no-cache',
      'User-Agent': 'Stocks360-Freshness-Gate/1.0'
    }
  });
  if (!res.ok) {
    return { ok: false, reason: `HTTP ${res.status}` };
  }
  const data = await res.json().catch(() => null);
  if (!data || typeof data !== 'object') {
    return { ok: false, reason: 'Invalid JSON response' };
  }
  return { ok: true, data };
}

async function main() {
  if (!fs.existsSync(MANIFEST_PATH)) {
    console.error('Missing local data/sync-manifest.json. Run scripts/stamp-html-versions.js first.');
    process.exit(1);
  }

  const expected = JSON.parse(fs.readFileSync(MANIFEST_PATH, 'utf8'));
  const { timeoutSec, intervalSec, warnOnly } = parseArgs(process.argv.slice(2));
  const deadline = Date.now() + timeoutSec * 1000;

  console.log(
    `Verifying live freshness for stamp=${expected.stamp} (${expected.lastUpdatedLabel}, ${expected.totalStocks} stocks)...`
  );

  let pending = [...DEFAULT_TARGETS];
  let lastErrors = {};

  while (pending.length > 0) {
    const nextPending = [];
    for (const target of pending) {
      try {
        const result = await fetchManifest(target);
        if (
          result.ok &&
          result.data.stamp === expected.stamp &&
          result.data.lastUpdatedLabel === expected.lastUpdatedLabel
        ) {
          console.log(`✓ Verified fresh live manifest at ${target} (stamp=${result.data.stamp})`);
        } else {
          const got = result.ok
            ? `stamp=${result.data.stamp}, label=${result.data.lastUpdatedLabel}`
            : result.reason;
          lastErrors[target] = `expected stamp=${expected.stamp}, got ${got}`;
          nextPending.push(target);
        }
      } catch (err) {
        lastErrors[target] = err && err.message ? err.message : String(err);
        nextPending.push(target);
      }
    }

    pending = nextPending;
    if (pending.length === 0) {
      console.log('✓ All live endpoints verified fresh!');
      return;
    }

    if (Date.now() >= deadline) break;
    console.log(
      `Waiting ${intervalSec}s for deploy/CDN propagation (${pending.length} pending)...`
    );
    await sleep(intervalSec * 1000);
  }

  console.error('✗ Live freshness verification timed out:');
  for (const target of pending) {
    console.error(`  - ${target}: ${lastErrors[target] || 'unknown error'}`);
  }
  if (!warnOnly) process.exit(1);
}

main().catch((err) => {
  console.error('Freshness gate error:', err && err.message ? err.message : err);
  process.exit(1);
});
