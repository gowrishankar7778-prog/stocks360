/**
 * Stocks 360 - NSE Concall Transcripts & Investor Presentations Synchronizer
 *
 * Pulls official NSE corporate announcements (Rs 0, zero paid APIs), filters specifically
 * for Earnings Call Transcripts and Investor Presentations, groups them into one clean row
 * per (symbol, quarter) up to 8 quarters, and writes sharded JSONs:
 *
 *   data/concalls/A.json, data/concalls/B.json, ... data/concalls/0-9.json
 *
 * Each shard maps SYMBOL -> [
 *   { quarter, sortKey, date, ts, transcriptUrl, presentationUrl, headline }
 * ] (newest quarter first).
 *
 * Usage:
 *   node scripts/update-concalls.js                 # last 5 days (daily CI run)
 *   CONCALL_DAYS=210 node scripts/update-concalls.js # backfill ~7 months (2-3 quarters)
 */

const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFile } = require('child_process');

const OUT_DIR = path.join(__dirname, '..', 'data', 'concalls');
const COOKIE_JAR = path.join(os.tmpdir(), 'stocks360_nse_concalls_cookies.txt');
const LOOKBACK_DAYS = Math.max(1, parseInt(process.env.CONCALL_DAYS || '5', 10) || 5);
const CHUNK_DAYS = 15;
const MAX_QUARTERS_PER_SYMBOL = 8;
const UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';

let cookieWarmed = false;

function runCurl(args) {
  const curlBin = process.platform === 'win32' ? 'curl.exe' : 'curl';
  return new Promise((resolve) => {
    execFile(curlBin, args, { encoding: 'utf8', maxBuffer: 25 * 1024 * 1024 }, (err, stdout) => {
      if (err || !stdout) return resolve('');
      resolve(stdout);
    });
  });
}

async function warmCookies() {
  if (cookieWarmed) return;
  await runCurl([
    '-sL', '--max-time', '15',
    '-c', COOKIE_JAR, '-b', COOKIE_JAR,
    '-A', UA,
    '-H', 'Accept: text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
    'https://www.nseindia.com/'
  ]);
  cookieWarmed = true;
}

async function fetchNseJson(url) {
  await warmCookies();
  for (let attempt = 1; attempt <= 3; attempt++) {
    const body = await runCurl([
      '-sL', '--max-time', '25',
      '-c', COOKIE_JAR, '-b', COOKIE_JAR,
      '-A', UA,
      '-H', 'Accept: application/json,text/plain,*/*',
      '-H', 'Accept-Language: en-US,en;q=0.9',
      '-H', 'Referer: https://www.nseindia.com/companies-listing/corporate-filings-announcements',
      url
    ]);
    const trimmed = String(body || '').trim();
    if (trimmed.startsWith('[') || trimmed.startsWith('{')) {
      try {
        const parsed = JSON.parse(trimmed);
        return Array.isArray(parsed) ? parsed : (parsed.data || []);
      } catch (_) {
        // retry
      }
    }
    await new Promise((r) => setTimeout(r, 2000 * attempt));
  }
  return null;
}

function fmtNseDate(d) {
  return `${String(d.getDate()).padStart(2, '0')}-${String(d.getMonth() + 1).padStart(2, '0')}-${d.getFullYear()}`;
}

function shardKey(symbol) {
  const c = String(symbol || '').charAt(0).toUpperCase();
  return /[A-Z]/.test(c) ? c : '0-9';
}

function cleanText(t) {
  return String(t || '').replace(/\s+/g, ' ').replace(/["']+$/g, '').trim();
}

function classifyFiling(desc, text, fileUrl) {
  const link = String(fileUrl || '').trim();
  if (!/^https:\/\//i.test(link)) return null;

  const combined = `${desc || ''} ${text || ''}`;
  // Skip pure future meeting schedule notices unless they explicitly say transcript/presentation
  const isTranscript =
    /transcript/i.test(combined) &&
    /call|earning|analyst|investor|concall|quarter|result|q[1-4]|audio|video/i.test(combined);
  const isPresentation =
    /(?:investor|earnings?|corporate|results?)\s+presentation/i.test(combined) &&
    !/intimation\s+of\s+(?:schedule|analyst|investor)/i.test(combined);

  if (!isTranscript && !isPresentation) return null;
  return {
    type: isTranscript ? 'transcript' : 'presentation',
    link
  };
}

function normalizeFy2(yearNum) {
  const y = Number(yearNum);
  if (!Number.isFinite(y)) return null;
  return y >= 2000 ? y % 100 : y;
}

function deriveQuarter(text, ts) {
  const s = String(text || '');

  // 1. Explicit Q1/Q2/Q3/Q4 FYxx or FY20xx-xx
  const qMatch = s.match(/\bQ([1-4])\s*(?:FY)?\s*['-]?\s*(20\d{2}|\d{2})(?:\s*[-/]\s*(20\d{2}|\d{2}))?\b/i);
  if (qMatch) {
    const q = Number(qMatch[1]);
    let fy = qMatch[3] ? normalizeFy2(qMatch[3]) : normalizeFy2(qMatch[2]);
    if (fy !== null) {
      return { quarter: `Q${q} FY${String(fy).padStart(2, '0')}`, sortKey: fy * 10 + q };
    }
  }

  // 2. Explicit quarter-end month ("ended September 30, 2026", "ended June 30, 2026", etc.)
  const endMatch = s.match(
    /(?:ended|ending)\s+(?:on\s+)?(?:\d{1,2}(?:st|nd|rd|th)?\s+)?(June|Jun|September|Sep|Sept|December|Dec|March|Mar)[a-z]*[\s,]*(?:\d{1,2}[\s,]*)?(20\d{2})/i
  );
  if (endMatch) {
    const mon = endMatch[1].toLowerCase().slice(0, 3);
    const yr2 = Number(endMatch[2]) % 100;
    if (mon === 'jun') return { quarter: `Q1 FY${String(yr2 + 1).padStart(2, '0')}`, sortKey: (yr2 + 1) * 10 + 1 };
    if (mon === 'sep') return { quarter: `Q2 FY${String(yr2 + 1).padStart(2, '0')}`, sortKey: (yr2 + 1) * 10 + 2 };
    if (mon === 'dec') return { quarter: `Q3 FY${String(yr2 + 1).padStart(2, '0')}`, sortKey: (yr2 + 1) * 10 + 3 };
    if (mon === 'mar') return { quarter: `Q4 FY${String(yr2).padStart(2, '0')}`, sortKey: yr2 * 10 + 4 };
  }

  // 3. Fallback from IST filing date (filings happen ~15-45 days after quarter end)
  const ist = new Date(ts + 5.5 * 3600 * 1000);
  const m = ist.getUTCMonth() + 1; // 1..12
  const y2 = ist.getUTCFullYear() % 100;
  if (m >= 4 && m <= 6) return { quarter: `Q4 FY${String(y2).padStart(2, '0')}`, sortKey: y2 * 10 + 4 };
  if (m >= 7 && m <= 9) return { quarter: `Q1 FY${String(y2 + 1).padStart(2, '0')}`, sortKey: (y2 + 1) * 10 + 1 };
  if (m >= 10 && m <= 12) return { quarter: `Q2 FY${String(y2 + 1).padStart(2, '0')}`, sortKey: (y2 + 1) * 10 + 2 };
  return { quarter: `Q3 FY${String(y2).padStart(2, '0')}`, sortKey: y2 * 10 + 3 };
}

function loadShard(key) {
  const p = path.join(OUT_DIR, `${key}.json`);
  if (!fs.existsSync(p)) return {};
  try {
    return JSON.parse(fs.readFileSync(p, 'utf8')) || {};
  } catch (_) {
    return {};
  }
}

async function main() {
  console.log(`Stocks 360: Syncing NSE concall transcripts & presentations (last ${LOOKBACK_DAYS} day(s))...`);

  const allRows = [];
  const end = new Date();
  let windowEnd = new Date(end);
  let remaining = LOOKBACK_DAYS;
  let failures = 0;

  while (remaining > 0) {
    const span = Math.min(CHUNK_DAYS, remaining);
    const windowStart = new Date(windowEnd);
    windowStart.setDate(windowStart.getDate() - (span - 1));
    const url = `https://www.nseindia.com/api/corporate-announcements?index=equities&from_date=${fmtNseDate(windowStart)}&to_date=${fmtNseDate(windowEnd)}`;
    const rows = await fetchNseJson(url);
    if (rows) {
      allRows.push(...rows);
      console.log(`  NSE ${fmtNseDate(windowStart)}..${fmtNseDate(windowEnd)}: ${rows.length} announcements`);
    } else {
      failures++;
      console.log(`  NSE ${fmtNseDate(windowStart)}..${fmtNseDate(windowEnd)}: FAILED`);
    }
    windowEnd = new Date(windowStart);
    windowEnd.setDate(windowEnd.getDate() - 1);
    remaining -= span;
    if (remaining > 0) await new Promise((r) => setTimeout(r, 350));
  }

  if (allRows.length === 0 && failures > 0) {
    console.log('Notice: NSE announcements feed unavailable right now. Leaving existing concall shards untouched.');
    return;
  }

  // Group filings by symbol -> quarter
  const incomingBySymbol = new Map();
  let matchedFilings = 0;

  for (const a of allRows) {
    const sym = String(a.symbol || '').trim().toUpperCase();
    if (!sym) continue;
    const classified = classifyFiling(a.desc, a.attchmntText, a.attchmntFile);
    if (!classified) continue;

    matchedFilings++;
    const sortDate = a.sort_date || '';
    const ts = Date.parse(sortDate.replace(' ', 'T') + '+05:30') || Date.now();
    const headline = cleanText(a.attchmntText) || cleanText(a.desc);
    const { quarter, sortKey } = deriveQuarter(headline, ts);
    const dateStr = new Date(ts).toLocaleDateString('en-IN', {
      timeZone: 'Asia/Kolkata',
      day: 'numeric',
      month: 'short',
      year: 'numeric'
    });

    if (!incomingBySymbol.has(sym)) incomingBySymbol.set(sym, new Map());
    const qMap = incomingBySymbol.get(sym);
    const existing = qMap.get(quarter) || {
      quarter,
      sortKey,
      ts,
      date: dateStr,
      transcriptUrl: '',
      presentationUrl: '',
      headline: headline.slice(0, 220)
    };

    if (classified.type === 'transcript') {
      if (!existing.transcriptUrl || ts >= existing.ts) {
        existing.transcriptUrl = classified.link;
        existing.ts = ts;
        existing.date = dateStr;
        existing.headline = headline.slice(0, 220);
      }
    } else if (classified.type === 'presentation') {
      if (!existing.presentationUrl || ts >= existing.ts) {
        existing.presentationUrl = classified.link;
        if (!existing.transcriptUrl) {
          existing.ts = ts;
          existing.date = dateStr;
          existing.headline = headline.slice(0, 220);
        }
      }
    }
    qMap.set(quarter, existing);
  }

  fs.mkdirSync(OUT_DIR, { recursive: true });

  // Merge into existing shards
  const shardGroups = new Map();
  for (const [sym, qMap] of incomingBySymbol.entries()) {
    const k = shardKey(sym);
    if (!shardGroups.has(k)) shardGroups.set(k, []);
    shardGroups.get(k).push([sym, qMap]);
  }

  let shardsWritten = 0;
  for (const [k, entries] of shardGroups.entries()) {
    const shard = loadShard(k);
    for (const [sym, qMap] of entries) {
      const mergedMap = new Map();
      const prevList = Array.isArray(shard[sym]) ? shard[sym] : [];
      for (const row of prevList) {
        if (row && row.quarter) mergedMap.set(row.quarter, row);
      }
      for (const [q, row] of qMap.entries()) {
        const prev = mergedMap.get(q);
        if (!prev) {
          mergedMap.set(q, row);
        } else {
          mergedMap.set(q, {
            quarter: q,
            sortKey: Math.max(prev.sortKey || 0, row.sortKey || 0),
            ts: Math.max(prev.ts || 0, row.ts || 0),
            date: row.ts >= (prev.ts || 0) ? row.date : prev.date,
            transcriptUrl: row.transcriptUrl || prev.transcriptUrl || '',
            presentationUrl: row.presentationUrl || prev.presentationUrl || '',
            headline: row.transcriptUrl ? row.headline : (prev.headline || row.headline)
          });
        }
      }
      const sorted = Array.from(mergedMap.values())
        .sort((a, b) => (b.sortKey - a.sortKey) || (b.ts - a.ts))
        .slice(0, MAX_QUARTERS_PER_SYMBOL);
      shard[sym] = sorted;
    }
    fs.writeFileSync(path.join(OUT_DIR, `${k}.json`), JSON.stringify(shard), 'utf8');
    shardsWritten++;
  }

  // Count total symbols across all shards
  let totalSymbols = 0;
  let totalTranscriptSymbols = 0;
  for (const fname of fs.readdirSync(OUT_DIR)) {
    if (!fname.endsWith('.json')) continue;
    const obj = JSON.parse(fs.readFileSync(path.join(OUT_DIR, fname), 'utf8'));
    for (const rows of Object.values(obj)) {
      if (!Array.isArray(rows) || rows.length === 0) continue;
      totalSymbols++;
      if (rows.some((r) => r.transcriptUrl)) totalTranscriptSymbols++;
    }
  }

  console.log(
    `✓ Concalls sync complete: ${matchedFilings} filings across ${incomingBySymbol.size} symbols in window (${shardsWritten} shards updated). Total tracked: ${totalSymbols} companies (${totalTranscriptSymbols} with transcripts).`
  );
}

main().catch((err) => {
  console.error('Concalls sync error:', err && err.message ? err.message : err);
  process.exit(1);
});
