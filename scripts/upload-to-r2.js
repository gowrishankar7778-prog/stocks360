#!/usr/bin/env node
/**
 * Uploads daily generated market datasets (sync-manifest.json, screener-index.js,
 * market-pulse, daily-radar, superstar-portfolios, profiles, bse, news) to Cloudflare R2
 * using zero-dependency AWS SigV4 signed PUT requests.
 *
 * Required GitHub Secrets to enable:
 *   R2_ACCOUNT_ID, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY, R2_BUCKET
 * Optional:
 *   R2_PUBLIC_BASE_URL (e.g. https://data.stocks360.in)
 *
 * If secrets are not set, logs a notice and exits 0 cleanly.
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const ROOT = path.join(__dirname, '..');

const SINGLE_FILES = [
  'data/sync-manifest.json',
  'js/screener-index.js',
  'js/market-pulse-data.js',
  'js/ipo-data.js',
  'data/market-pulse.json',
  'data/daily-radar.json',
  'data/superstar-portfolios.json',
  'data/market/ipo-tracker.json',
  'data/market/bulk-block-deals.json',
  'data/market/insider-trading.json'
];

const SYNC_DIRS = ['data/profiles', 'data/bse', 'data/news', 'data/concalls'];

function hmac(key, data) {
  return crypto.createHmac('sha256', key).update(data, 'utf8').digest();
}

function sha256Hex(buf) {
  return crypto.createHash('sha256').update(buf).digest('hex');
}

function getContentType(relPath) {
  if (relPath.endsWith('.json')) return 'application/json; charset=utf-8';
  if (relPath.endsWith('.js')) return 'application/javascript; charset=utf-8';
  return 'application/octet-stream';
}

function getCacheControl(relPath) {
  if (relPath === 'data/sync-manifest.json') {
    return 'no-cache, no-store, must-revalidate';
  }
  return 'public, max-age=60, must-revalidate';
}

function signR2Put({ accountId, accessKeyId, secretAccessKey, bucket, key, body, contentType, cacheControl }) {
  const host = `${accountId}.r2.cloudflarestorage.com`;
  const endpoint = `https://${host}/${bucket}/${key}`;
  const now = new Date();
  const amzDate = now.toISOString().replace(/[:-]|\.\d{3}/g, '');
  const dateStamp = amzDate.slice(0, 8);
  const payloadHash = sha256Hex(body);

  const canonicalHeaders =
    `cache-control:${cacheControl}\n` +
    `content-type:${contentType}\n` +
    `host:${host}\n` +
    `x-amz-content-sha256:${payloadHash}\n` +
    `x-amz-date:${amzDate}\n`;
  const signedHeaders = 'cache-control;content-type;host;x-amz-content-sha256;x-amz-date';

  const canonicalRequest = [
    'PUT',
    `/${bucket}/${key}`,
    '',
    canonicalHeaders,
    signedHeaders,
    payloadHash
  ].join('\n');

  const credentialScope = `${dateStamp}/auto/s3/aws4_request`;
  const stringToSign = [
    'AWS4-HMAC-SHA256',
    amzDate,
    credentialScope,
    sha256Hex(Buffer.from(canonicalRequest, 'utf8'))
  ].join('\n');

  const kDate = hmac(Buffer.from('AWS4' + secretAccessKey, 'utf8'), dateStamp);
  const kRegion = hmac(kDate, 'auto');
  const kService = hmac(kRegion, 's3');
  const kSigning = hmac(kService, 'aws4_request');
  const signature = crypto.createHmac('sha256', kSigning).update(stringToSign, 'utf8').digest('hex');

  const authorization =
    `AWS4-HMAC-SHA256 Credential=${accessKeyId}/${credentialScope}, ` +
    `SignedHeaders=${signedHeaders}, Signature=${signature}`;

  return {
    url: endpoint,
    headers: {
      Authorization: authorization,
      'Cache-Control': cacheControl,
      'Content-Type': contentType,
      'x-amz-content-sha256': payloadHash,
      'x-amz-date': amzDate
    }
  };
}

function collectFiles() {
  const list = [];
  for (const rel of SINGLE_FILES) {
    const full = path.join(ROOT, rel);
    if (fs.existsSync(full) && fs.statSync(full).isFile()) {
      list.push(rel);
    }
  }
  for (const dirRel of SYNC_DIRS) {
    const dirFull = path.join(ROOT, dirRel);
    if (!fs.existsSync(dirFull)) continue;
    for (const name of fs.readdirSync(dirFull)) {
      if (!name.endsWith('.json')) continue;
      list.push(`${dirRel}/${name}`);
    }
  }
  return list;
}

async function main() {
  const accountId = (process.env.R2_ACCOUNT_ID || '').trim();
  const accessKeyId = (process.env.R2_ACCESS_KEY_ID || '').trim();
  const secretAccessKey = (process.env.R2_SECRET_ACCESS_KEY || '').trim();
  const bucket = (process.env.R2_BUCKET || '').trim();

  if (!accountId || !accessKeyId || !secretAccessKey || !bucket) {
    console.log(
      'Notice: R2_ACCOUNT_ID / R2_ACCESS_KEY_ID / R2_SECRET_ACCESS_KEY / R2_BUCKET not set; skipping R2 data sync.'
    );
    return;
  }

  const files = collectFiles();
  console.log(`Uploading ${files.length} dataset files to Cloudflare R2 bucket "${bucket}"...`);

  const concurrency = 20;
  let index = 0;
  let uploaded = 0;
  const failures = [];

  async function worker() {
    while (index < files.length) {
      const relPath = files[index++];
      const fullPath = path.join(ROOT, relPath);
      const body = fs.readFileSync(fullPath);
      const { url, headers } = signR2Put({
        accountId,
        accessKeyId,
        secretAccessKey,
        bucket,
        key: relPath,
        body,
        contentType: getContentType(relPath),
        cacheControl: getCacheControl(relPath)
      });

      const res = await fetch(url, { method: 'PUT', headers, body });
      if (!res.ok) {
        const text = await res.text().catch(() => '');
        failures.push(`${relPath}: HTTP ${res.status} ${text.slice(0, 120)}`);
      } else {
        uploaded++;
      }
    }
  }

  await Promise.all(Array.from({ length: concurrency }, () => worker()));

  if (failures.length > 0) {
    console.error(`R2 upload failed for ${failures.length} files:\n` + failures.slice(0, 10).join('\n'));
    process.exit(1);
  }
  console.log(`✓ Uploaded ${uploaded} dataset files to Cloudflare R2.`);
}

main().catch((err) => {
  console.error('R2 upload error:', err && err.message ? err.message : err);
  process.exit(1);
});
