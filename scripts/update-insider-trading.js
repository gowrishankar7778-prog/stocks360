/**
 * Stocks 360 - Automated Official NSE SEBI PIT Insider Trading Synchronizer (PIT V2.0)
 * Scheduled every weekday inside daily-deals-sync.yml alongside Bulk & Block Deals.
 *
 * Sources (100% Official NSE SEBI PIT V2.0 API + XBRL Archives, Cost: Rs 0):
 * - https://www.nseindia.com/api/corporates-pit-gg?index=equities&from_date=DD-MM-YYYY&to_date=DD-MM-YYYY
 * - https://nsearchives.nseindia.in/corporate/xbrl/IT_*.xml
 */

const fs = require('fs');
const path = require('path');
const os = require('os');
const https = require('https');
const { execFileSync } = require('child_process');

const ROOT = path.join(__dirname, '..');
const OUT_DIR = path.join(ROOT, 'data', 'market');
const OUT_FILE = path.join(OUT_DIR, 'insider-trading.json');

const MONTHS_IDX = {
  JAN: 0, FEB: 1, MAR: 2, APR: 3, MAY: 4, JUN: 5,
  JUL: 6, AUG: 7, SEP: 8, OCT: 9, NOV: 10, DEC: 11
};
const MONTH_ABBR = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];

function formatDdMmYyyy(dt) {
  const dd = String(dt.getUTCDate()).padStart(2, '0');
  const mm = String(dt.getUTCMonth() + 1).padStart(2, '0');
  const yyyy = dt.getUTCFullYear();
  return `${dd}-${mm}-${yyyy}`;
}

function parseNseDateToUpper(str) {
  const s = String(str || '').trim();
  const m = s.match(/(\d{1,2})-([A-Za-z]{3})-(\d{4})/);
  if (m) {
    const dd = m[1].padStart(2, '0');
    const mon = m[2].toUpperCase();
    if (MONTHS_IDX[mon] !== undefined) return `${dd}-${mon}-${m[3]}`;
  }
  const iso = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (iso) {
    const mon = MONTH_ABBR[Number(iso[2]) - 1];
    if (mon) return `${iso[3]}-${mon}-${iso[1]}`;
  }
  return '';
}

function parseNseDateMs(dateStr) {
  const m = String(dateStr || '').trim().match(/^(\d{1,2})-([A-Za-z]{3})-(\d{4})$/);
  if (!m) return 0;
  const mon = MONTHS_IDX[m[2].toUpperCase()];
  if (mon === undefined) return 0;
  return Date.UTC(Number(m[3]), mon, Number(m[1]));
}

function parseNum(val) {
  const cleaned = String(val == null ? '' : val).replace(/,/g, '').trim();
  if (!cleaned || cleaned === '-') return 0;
  const n = Number(cleaned);
  return Number.isFinite(n) ? n : 0;
}

function decodeXmlEntities(str) {
  return String(str || '')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, code) => String.fromCharCode(Number(code)));
}

function createNseCookieJar() {
  const cookieJar = path.join(os.tmpdir(), `nse-pit-cookies-${process.pid}-${Date.now()}.txt`);
  const curlBin = process.platform === 'win32' ? 'curl.exe' : 'curl';
  const ua = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
  try {
    execFileSync(
      curlBin,
      [
        '-sL',
        '--max-time', '20',
        '-c', cookieJar,
        '-H', `User-Agent: ${ua}`,
        '-H', 'Accept: text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
        '-H', 'Accept-Language: en-US,en;q=0.9',
        'https://www.nseindia.com/companies-listing/corporate-filings-insider-trading'
      ],
      { stdio: 'ignore' }
    );
  } catch (_) {}
  return { cookieJar, curlBin, ua };
}

function fetchPitIndexWithCurl(fromDdMmYyyy, toDdMmYyyy) {
  const { cookieJar, curlBin, ua } = createNseCookieJar();
  const url = `https://www.nseindia.com/api/corporates-pit-gg?index=equities&from_date=${encodeURIComponent(fromDdMmYyyy)}&to_date=${encodeURIComponent(toDdMmYyyy)}`;
  try {
    const stdout = execFileSync(
      curlBin,
      [
        '-sL',
        '--max-time', '25',
        '-b', cookieJar,
        '-c', cookieJar,
        '-H', `User-Agent: ${ua}`,
        '-H', 'Accept: application/json, text/plain, */*',
        '-H', 'Accept-Language: en-US,en;q=0.9',
        '-H', 'Referer: https://www.nseindia.com/companies-listing/corporate-filings-insider-trading',
        url
      ],
      { encoding: 'utf8', maxBuffer: 25 * 1024 * 1024 }
    );
    const parsed = JSON.parse(stdout);
    return Array.isArray(parsed && parsed.data) ? parsed.data : [];
  } finally {
    try { fs.unlinkSync(cookieJar); } catch (_) {}
  }
}

function fetchTextHttps(url, redirectsLeft = 3) {
  return new Promise((resolve) => {
    if (!url || redirectsLeft <= 0) return resolve('');
    const req = https.get(
      url,
      {
        headers: {
          'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
          'Accept': 'application/xml,text/xml,*/*',
          'Referer': 'https://www.nseindia.com/'
        },
        timeout: 15000
      },
      (res) => {
        if ([301, 302, 307, 308].includes(res.statusCode) && res.headers.location) {
          const nextUrl = res.headers.location.startsWith('http')
            ? res.headers.location
            : new URL(res.headers.location, url).href;
          res.resume();
          return resolve(fetchTextHttps(nextUrl, redirectsLeft - 1));
        }
        if (res.statusCode < 200 || res.statusCode >= 300) {
          res.resume();
          return resolve('');
        }
        let body = '';
        res.on('data', (chunk) => { body += chunk; });
        res.on('end', () => resolve(body));
      }
    );
    req.on('error', () => resolve(''));
    req.on('timeout', () => { req.destroy(); resolve(''); });
  });
}

function parsePitXbrlRows(xmlText, metaRow) {
  if (!xmlText || !xmlText.includes('<')) return [];

  const globalFields = {};
  const byCtx = new Map();
  const tagRegex = /<(?:[a-zA-Z0-9_-]+:)?([A-Za-z0-9_]+)\b[^>]*\bcontextRef="([^"]+)"[^>]*>([\s\S]*?)<\/(?:[a-zA-Z0-9_-]+:)?\1>/g;

  let m;
  while ((m = tagRegex.exec(xmlText)) !== null) {
    const tag = m[1];
    const ctx = m[2];
    const val = decodeXmlEntities(m[3].replace(/<[^>]+>/g, '')).trim();
    if (ctx === 'MainI') {
      globalFields[tag] = val;
    } else {
      if (!byCtx.has(ctx)) byCtx.set(ctx, {});
      byCtx.get(ctx)[tag] = val;
    }
  }

  const symbol = String((metaRow && metaRow.symbol) || globalFields.Symbol || '').trim().toUpperCase();
  const companyName = String((metaRow && metaRow.companyName) || globalFields.NameOfTheCompany || symbol).trim();
  const date = parseNseDateToUpper(metaRow && metaRow.broadcastDateTime)
    || parseNseDateToUpper(globalFields.DateOfFiling);

  if (!symbol || !date) return [];

  const out = [];
  for (const ctxObj of byCtx.values()) {
    const clientName = String(ctxObj.NameOfThePerson || '').trim();
    if (!clientName) continue;

    const txType = String(ctxObj.SecuritiesAcquiredOrDisposedTransactionType || '').trim().toUpperCase();
    let side = '';
    if (txType === 'BUY' || txType.includes('ACQUISITION')) side = 'BUY';
    else if (txType === 'SELL' || txType.includes('DISPOSAL')) side = 'SELL';
    else continue;

    const quantity = Math.round(parseNum(ctxObj.SecuritiesAcquiredOrDisposedNumberOfSecurity));
    const valueRupees = parseNum(ctxObj.SecuritiesAcquiredOrDisposedValueOfSecurity);
    if (quantity <= 0) continue;

    const valueCr = valueRupees > 0 ? Number((valueRupees / 10000000).toFixed(2)) : 0;
    const price = valueRupees > 0 ? Number((valueRupees / quantity).toFixed(2)) : 0;

    // XBRL pure shareholding ratio (e.g. 0.1731 -> 17.31%)
    const rawPct = parseNum(ctxObj.SecuritiesHeldPostAcquistionOrDisposalPercentageOfShareholding);
    const postPct = rawPct > 0 ? Number((rawPct <= 1 ? rawPct * 100 : rawPct).toFixed(2)) : 0;

    const category = String(ctxObj.CategoryOfPerson || '').trim() || 'Insider';
    const mode = String(ctxObj.ModeOfAcquisitionOrDisposal || '').trim() || '-';

    out.push({
      date,
      symbol,
      companyName: companyName || symbol,
      clientName,
      category,
      mode,
      dealType: category && mode && mode !== '-' ? `${category} • ${mode}` : (category || 'SEBI PIT'),
      side,
      quantity,
      price,
      valueCr,
      postPct: Number.isFinite(postPct) ? postPct : null
    });
  }

  return out;
}

function tradeKey(d) {
  return `${d.date}|${d.symbol}|${String(d.clientName || '').toUpperCase()}|${d.side}|${d.quantity}|${d.valueCr}`;
}

async function main() {
  if (!fs.existsSync(OUT_DIR)) {
    fs.mkdirSync(OUT_DIR, { recursive: true });
  }

  const daysArg = process.argv.find((a) => a.startsWith('--days='));
  const lookbackDays = daysArg ? Math.max(1, Math.min(90, Number(daysArg.split('=')[1]) || 14)) : 14;

  const istNow = new Date(Date.now() + 5.5 * 3600 * 1000);
  const istFrom = new Date(istNow.getTime() - lookbackDays * 86400000);
  const fromStr = formatDdMmYyyy(istFrom);
  const toStr = formatDdMmYyyy(istNow);

  const filings = fetchPitIndexWithCurl(fromStr, toStr);
  console.log(`✓ Fetched ${filings.length} NSE SEBI PIT V2.0 filings (${fromStr} to ${toStr})`);

  const freshRows = [];
  const CHUNK = 16;
  const xmlFilings = filings.filter((f) => f && f.xmlFileName);

  for (let i = 0; i < xmlFilings.length; i += CHUNK) {
    const batch = xmlFilings.slice(i, i + CHUNK);
    const results = await Promise.all(
      batch.map((f) => fetchTextHttps(f.xmlFileName).then((xml) => ({ f, xml })))
    );
    for (const { f, xml } of results) {
      const parsed = parsePitXbrlRows(xml, f);
      for (const row of parsed) {
        freshRows.push(row);
      }
    }
  }
  console.log(`✓ Extracted ${freshRows.length} Buy/Sell insider disclosures from ${xmlFilings.length} XBRL XML filings`);

  let existingRows = [];
  if (fs.existsSync(OUT_FILE)) {
    try {
      const prev = JSON.parse(fs.readFileSync(OUT_FILE, 'utf8'));
      if (Array.isArray(prev.deals)) existingRows = prev.deals;
    } catch (_) {}
  }

  if (freshRows.length === 0 && existingRows.length === 0) {
    console.warn('Warning: No insider trading disclosures found. Skipping write.');
    return;
  }

  const deduped = new Map();
  for (const row of existingRows) {
    if (row && row.symbol && row.date) deduped.set(tradeKey(row), row);
  }
  for (const row of freshRows) {
    deduped.set(tradeKey(row), row);
  }

  const merged = Array.from(deduped.values()).sort((a, b) => {
    const da = parseNseDateMs(a.date);
    const db = parseNseDateMs(b.date);
    if (db !== da) return db - da;
    return (b.valueCr || 0) - (a.valueCr || 0);
  });

  const availableDates = Array.from(new Set(merged.map((d) => d.date))).sort((a, b) => parseNseDateMs(b) - parseNseDateMs(a));
  const latestTradeDate = availableDates[0] || '';

  const payload = {
    updatedAt: new Date().toISOString(),
    source: 'Official NSE SEBI PIT V2.0 Insider Trading Disclosures (XBRL)',
    latestTradeDate,
    availableDates,
    totalDeals: merged.length,
    deals: merged
  };

  fs.writeFileSync(OUT_FILE, JSON.stringify(payload, null, 2), 'utf8');
  console.log(`✓ Saved ${merged.length} Insider Trading disclosures across ${availableDates.length} dates (Latest: ${latestTradeDate})`);
}

main().catch((err) => {
  console.error('Insider Trading sync error:', err.message);
  process.exit(1);
});
