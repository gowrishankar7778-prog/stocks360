/**
 * Stocks 360 - Cloudflare Worker
 * 1. 15-Minute Delayed Quote Proxy (/quote)
 * 2. Secure AI Screener Query Parser (/api/parse-screen)
 *
 * Free Tier: 100,000 requests/day at Rs 0/month.
 *
 * Deployment steps:
 * 1. Open https://dash.cloudflare.com -> Workers & Pages -> stocks360-quotes -> Edit code
 * 2. Paste this entire file into the Worker editor and click Deploy
 * 3. Store `GEMINI_API_KEY` under Settings -> Variables and Secrets -> Secrets
 */

const EDGE_CACHE_SECONDS = 900; // 15-minute delay cache

const ALLOWED_ORIGINS = new Set([
  'https://stocks360.in',
  'https://www.stocks360.in',
  'https://stocks360.web.app',
  'https://stocks360.firebaseapp.com'
]);

function isAllowedOrigin(origin) {
  if (!origin) return false;
  if (ALLOWED_ORIGINS.has(origin)) return true;
  return /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(origin);
}

function corsHeaders(request) {
  const origin = request && request.headers ? (request.headers.get('Origin') || '') : '';
  const allowOrigin = isAllowedOrigin(origin) ? origin : 'https://stocks360.in';
  return {
    'Access-Control-Allow-Origin': allowOrigin,
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization',
    'Vary': 'Origin'
  };
}

function buildTickerCandidates(rawSym, exchange, bseCode) {
  const candidates = [];
  const pushUnique = (ticker) => {
    if (ticker && !candidates.includes(ticker)) {
      candidates.push(ticker);
    }
  };

  if (rawSym.startsWith('^') || exchange === 'INDEX') {
    pushUnique(rawSym.startsWith('^') ? rawSym : `^${rawSym}`);
    return candidates;
  }

  if (rawSym.includes('=') || exchange === 'COMMODITY' || exchange === 'FX' || exchange === 'GLOBAL') {
    pushUnique(rawSym);
    return candidates;
  }

  if (exchange === 'US' || exchange === 'NASDAQ' || exchange === 'NYSE') {
    pushUnique(rawSym.replace(/\./g, '-'));
    return candidates;
  }

  if (exchange === 'BSE') {
    if (/[A-Z]/.test(rawSym)) {
      pushUnique(`${rawSym}.BO`);
      if (bseCode) pushUnique(`${bseCode}.BO`);
    } else {
      pushUnique(`${bseCode || rawSym}.BO`);
      if (rawSym) pushUnique(`${rawSym}.BO`);
    }
  } else {
    pushUnique(`${rawSym}.NS`);
  }

  return candidates;
}

function extractDayBarValue(result, meta, metaKey, quoteKey, cmp) {
  const metaVal = meta && meta[metaKey];
  if (typeof metaVal === 'number' && Number.isFinite(metaVal) && metaVal > 0) {
    return Number(metaVal.toFixed(2));
  }
  const arr = result && result.indicators && Array.isArray(result.indicators.quote) && result.indicators.quote[0]
    ? result.indicators.quote[0][quoteKey]
    : null;
  if (Array.isArray(arr)) {
    for (let i = arr.length - 1; i >= 0; i--) {
      if (typeof arr[i] === 'number' && Number.isFinite(arr[i]) && arr[i] > 0) {
        return Number(arr[i].toFixed(2));
      }
    }
  }
  return cmp;
}

function extractDayOpen(result, meta, cmp) {
  return extractDayBarValue(result, meta, 'regularMarketDayOpen', 'open', cmp);
}

function extractDayHigh(result, meta, cmp) {
  return extractDayBarValue(result, meta, 'regularMarketDayHigh', 'high', cmp);
}

function extractDayLow(result, meta, cmp) {
  return extractDayBarValue(result, meta, 'regularMarketDayLow', 'low', cmp);
}

async function tryFetchYahooChart(ticker) {
  const hosts = ['query1.finance.yahoo.com', 'query2.finance.yahoo.com'];
  let sawOkWithoutQuote = false;

  for (const host of hosts) {
    try {
      const url = `https://${host}/v8/finance/chart/${encodeURIComponent(ticker)}?interval=1d&range=5d`;
      const upstreamRes = await fetch(url, {
        headers: {
          'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
          'Accept': 'application/json'
        }
      });
      if (!upstreamRes || !upstreamRes.ok) {
        continue;
      }
      const data = await upstreamRes.json();
      const result = data && data.chart && Array.isArray(data.chart.result) ? data.chart.result[0] : null;
      const meta = result && result.meta ? result.meta : null;
      if (meta && typeof meta.regularMarketPrice === 'number' && Number.isFinite(meta.regularMarketPrice)) {
        return { ok: true, result, meta };
      }
      sawOkWithoutQuote = true;
    } catch (_) {
      // Fall through to secondary Yahoo Finance host
    }
  }

  return { ok: false, sawOkWithoutQuote };
}

async function extractPdfTextInWorker(bytes) {
  const latin = new TextDecoder('latin1').decode(bytes);
  const cmap = new Map();
  const textStreams = [];
  let pos = 0;
  let streamsChecked = 0;

  while (streamsChecked < 900) {
    const startIdx = latin.indexOf('stream', pos);
    if (startIdx === -1) break;
    let dataStart = startIdx + 6;
    if (latin[dataStart] === '\r' && latin[dataStart + 1] === '\n') dataStart += 2;
    else if (latin[dataStart] === '\n' || latin[dataStart] === '\r') dataStart += 1;

    const endIdx = latin.indexOf('endstream', dataStart);
    if (endIdx === -1) break;
    pos = endIdx + 9;
    streamsChecked++;

    let endTrim = endIdx;
    while (endTrim > dataStart && (bytes[endTrim - 1] === 10 || bytes[endTrim - 1] === 13)) {
      endTrim--;
    }
    const rawSlice = bytes.subarray(dataStart, endTrim);
    let textStream = '';
    try {
      const ds = new DecompressionStream('deflate');
      const writer = ds.writable.getWriter();
      const [outBuf] = await Promise.all([
        new Response(ds.readable).arrayBuffer(),
        writer.write(rawSlice).then(() => writer.close())
      ]);
      textStream = new TextDecoder('latin1').decode(outBuf);
    } catch (_) {
      textStream = latin.slice(dataStart, endTrim);
    }

    if (textStream.includes('beginbfchar') || textStream.includes('beginbfrange')) {
      for (const blk of textStream.matchAll(/beginbfchar([\s\S]*?)endbfchar/g)) {
        for (const m of blk[1].matchAll(/<([0-9A-Fa-f]+)>\s*<([0-9A-Fa-f]+)>/g)) {
          const k = m[1].toUpperCase();
          const v = parseInt(m[2], 16);
          if (!cmap.has(k) && v >= 32 && v <= 0xffff) {
            cmap.set(k, String.fromCharCode(v));
          }
        }
      }
      for (const blk of textStream.matchAll(/beginbfrange([\s\S]*?)endbfrange/g)) {
        for (const m of blk[1].matchAll(/<([0-9A-Fa-f]+)>\s*<([0-9A-Fa-f]+)>\s*<([0-9A-Fa-f]+)>/g)) {
          const s = parseInt(m[1], 16);
          const e = parseInt(m[2], 16);
          const d = parseInt(m[3], 16);
          const w = m[1].length;
          for (let i = s; i <= e && i - s < 512; i++) {
            const k = i.toString(16).toUpperCase().padStart(w, '0');
            if (!cmap.has(k)) {
              cmap.set(k, String.fromCharCode(d + (i - s)));
            }
          }
        }
      }
    }

    if (textStream.includes('BT') && (textStream.includes('Tj') || textStream.includes('TJ'))) {
      textStreams.push(textStream);
    }
  }

  const chunks = [];
  let totalLen = 0;
  for (const ts of textStreams) {
    let out = '';
    for (const bt of ts.matchAll(/\bBT\b([\s\S]*?)\bET\b/g)) {
      for (const m of bt[1].matchAll(/\((?:\\.|[^\\()])*\)|<([0-9A-Fa-f]+)>/g)) {
        if (m[0][0] === '(') {
          out += m[0]
            .slice(1, -1)
            .replace(/\\([()\\])/g, '$1')
            .replace(/\\n/g, ' ')
            .replace(/\\r/g, ' ');
        } else if (cmap.size > 0) {
          const h = m[1].toUpperCase();
          const step =
            h.length % 4 === 0 && cmap.has(h.slice(0, 4))
              ? 4
              : h.length % 2 === 0 && cmap.has(h.slice(0, 2))
                ? 2
                : 0;
          if (step) {
            for (let i = 0; i < h.length; i += step) {
              const ch = cmap.get(h.slice(i, i + step));
              if (ch) out += ch;
            }
          }
        }
      }
      out += ' ';
    }
    const joined = out
      .replace(/\uFB01/g, 'fi')
      .replace(/\uFB02/g, 'fl')
      .replace(/\s+/g, ' ')
      .trim();
    if (!joined) continue;
    const asciiCount = (joined.match(/[A-Za-z0-9.,;:'"!?()₹$%&/+\-\u2018\u2019\u201C\u201D\u2013\u2014 ]/g) || []).length;
    const wordMatches = joined.match(/\b[A-Za-z]{3,}\b/g) || [];
    if (joined.length > 20 && asciiCount / joined.length >= 0.85 && wordMatches.length >= 4) {
      chunks.push(joined);
      totalLen += joined.length;
      if (totalLen > 105000) break;
    }
  }

  return chunks.join(' ').replace(/\s+/g, ' ').trim();
}

function getIstYyyymmdd(ts = Date.now()) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit'
  }).formatToParts(new Date(ts));
  const get = (t) => (parts.find((p) => p.type === t) || {}).value || '';
  return `${get('year')}${get('month')}${get('day')}`;
}

function getIstDdMmYyyy(ts = Date.now()) {
  const ymd = getIstYyyymmdd(ts);
  return `${ymd.slice(6, 8)}-${ymd.slice(4, 6)}-${ymd.slice(0, 4)}`;
}

function parseFilingTimestampMs(rawStr) {
  const s = String(rawStr || '').trim();
  if (!s) return null;
  const monMap = {
    jan: 0, feb: 1, mar: 2, apr: 3, may: 4, jun: 5,
    jul: 6, aug: 7, sep: 8, oct: 9, nov: 10, dec: 11
  };
  // Format 1: "21-Dec-2026 11:19:30" (NSE an_dt & BSE RSS pubDate, both IST)
  const m1 = s.match(/^(\d{1,2})-([A-Za-z]{3})-(\d{4})\s+(\d{1,2}):(\d{2})(?::(\d{2}))?/);
  if (m1) {
    const mon = monMap[m1[2].toLowerCase()];
    if (mon !== undefined) {
      const utcMs = Date.UTC(Number(m1[3]), mon, Number(m1[1]), Number(m1[4]), Number(m1[5]), Number(m1[6] || 0));
      return utcMs - (330 * 60 * 1000);
    }
  }
  // Format 2: "2026-12-21T11:23:03.917" (BSE JSON NEWS_DT, IST)
  const m2 = s.match(/^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2}):(\d{2})/);
  if (m2) {
    const utcMs = Date.UTC(Number(m2[1]), Number(m2[2]) - 1, Number(m2[3]), Number(m2[4]), Number(m2[5]), Number(m2[6]));
    return utcMs - (330 * 60 * 1000);
  }
  return null;
}

async function fetchStockFundamentalContext({ symbol = '', bseCode = '', company = '', exchange = 'NSE' }) {
  const sym = String(symbol || '').trim().toUpperCase();
  const bCode = String(bseCode || '').trim();
  const comp = String(company || '').trim().toUpperCase();
  const out = {
    marketCapCr: null,
    ttmSalesCr: null,
    ttmPatCr: null,
    pe: null,
    sector: null,
    industry: null,
    source: null
  };

  try {
    if (sym) {
      const first = sym[0];
      const shard = /^[A-Z]$/.test(first) ? first : '0-9';
      const pRes = await fetch(`https://stocks360.web.app/data/profiles/${shard}.json`, {
        cf: { cacheTtl: 1800, cacheEverything: true }
      }).catch(() => null);
      if (pRes && pRes.ok) {
        const pJson = await pRes.json().catch(() => null);
        const prof = pJson && pJson[sym] ? pJson[sym] : null;
        if (prof) {
          const r = prof.ratios || {};
          out.marketCapCr = Number.isFinite(Number(r.marketCapCr)) ? Number(r.marketCapCr) : null;
          out.ttmSalesCr = Number.isFinite(Number(r.ttmSalesCr)) ? Number(r.ttmSalesCr) : null;
          out.ttmPatCr = Number.isFinite(Number(r.ttmPatCr)) ? Number(r.ttmPatCr) : null;
          out.pe = Number.isFinite(Number(r.pe)) ? Number(r.pe) : null;
          out.sector = prof.sector || null;
          out.industry = prof.industry || null;
          out.source = `profiles/${shard}.json`;
          return out;
        }
      }
    }

    if (bCode && comp) {
      const first = comp[0];
      const shard = /^[A-Z]$/.test(first) ? first : '0-9';
      const bRes = await fetch(`https://stocks360.web.app/data/bse/${shard}.json`, {
        cf: { cacheTtl: 1800, cacheEverything: true }
      }).catch(() => null);
      if (bRes && bRes.ok) {
        const bJson = await bRes.json().catch(() => null);
        const prof = bJson && (bJson[bCode] || Object.values(bJson).find((v) => v && String(v.bseCode || '') === bCode));
        if (prof) {
          const r = prof.ratios || {};
          out.marketCapCr = Number.isFinite(Number(r.marketCapCr)) ? Number(r.marketCapCr) : null;
          out.ttmSalesCr = Number.isFinite(Number(r.ttmSalesCr)) ? Number(r.ttmSalesCr) : null;
          out.ttmPatCr = Number.isFinite(Number(r.ttmPatCr)) ? Number(r.ttmPatCr) : null;
          out.pe = Number.isFinite(Number(r.pe)) ? Number(r.pe) : null;
          out.sector = prof.sector || null;
          out.industry = prof.industry || null;
          out.source = `bse/${shard}.json`;
          return out;
        }
      }
    }
  } catch (_) {}

  try {
    const q = await resolveQuotePayload(sym, exchange === 'BSE' ? 'BSE' : 'NSE', bCode);
    if (q && q.ok && q.payload && Number(q.payload.marketCap || 0) > 0) {
      out.marketCapCr = Math.round(Number(q.payload.marketCap) / 1e7);
      out.source = 'live_quote';
    }
  } catch (_) {}

  return out;
}

function classifyMaterialFiling({ title = '', body = '', category = '', subcat = '' }) {
  const t = String(title || '').trim();
  const b = String(body || '').trim();
  const c = String(category || '').trim();
  const s = String(subcat || '').trim();
  const combined = `${t} ${s} ${c} ${b}`.toLowerCase();

  const noiseRules = [
    { re: /trading window/i, reason: 'trading_window' },
    { re: /loss of share certificate|duplicate share certificate|issue of duplicate/i, reason: 'share_certificate' },
    { re: /regulation 74\s*\(5\)|demateriali[sz]ation|reconciliation of share capital/i, reason: 'routine_rta_demat' },
    { re: /newspaper\s+(?:publication|advertisement)|advertisement\s+in\s+newspaper/i, reason: 'newspaper_ad' },
    { re: /investor presentation|earnings call|conference call|schedule of analyst|institutional investor meet|audio recording|transcript/i, reason: 'analyst_meet_or_transcript' },
    { re: /compliance certificate|statement of investor complaints|regulation 13\s*\(3\)|regulation 27\s*\(2\)|corporate governance report|related party transaction/i, reason: 'routine_compliance' },
    { re: /intimation of board meeting|board meeting intimation/i, reason: 'bm_intimation_only' },
    { re: /postal ballot|e-voting|notice of (?:annual|extra-ordinary) general meeting|annual report/i, reason: 'agm_egm_ballot' },
    { re: /clarification.*spurt|movement in price|increase in volume/i, reason: 'price_volume_clarification' }
  ];
  for (const rule of noiseRules) {
    if (rule.re.test(combined)) {
      return { keep: false, category: 'IGNORED', reason: rule.reason };
    }
  }

  const materialRules = [
    {
      cat: 'ORDER_WIN',
      re: /receipt of order|awarding of order|bagged.*order|bags?\s+.*order|wins?\s+.*order|secures?\s+.*order|receives?\s+.*order|order\s+(?:worth|valued|of)\s+(?:rs|₹|inr|&#8377;)|work order|purchase order|contract awarded|letter of award|\bloa\b|new order|empanelment|award of contract/i
    },
    {
      cat: 'ACQUISITION_MA',
      re: /acquisition|acquire|merger|amalgamation|demerger|joint venture|\bjv\b|stake sale|divestment|slump sale|strategic investment|share purchase agreement|incorporation of.*subsidiary|partner(?:s|ed|ship|ing)?\s+(?:with|on)|memorandum of understanding|\bmou\b|strategic alliance/i
    },
    {
      cat: 'RESULTS_EARNINGS',
      re: /financial results|unaudited financial|audited financial|quarterly results/i
    },
    {
      cat: 'CAPEX_EXPANSION',
      re: /commercial production|commencement of|commissioning|capacity expansion|capacity addition|new plant|manufacturing facility|new facility|new hospital|greenfield|brownfield|usfda|\beir\b|anda approval|drug approval|patent granted|regulatory approval/i
    },
    {
      cat: 'FUNDRAISE_CORP_ACTION',
      re: /qualified institutions placement|\bqip\b|preferential issue|rights issue|fund\s*raising|allotment of (?:equity )?shares|allotment of warrants|bonus issue|stock split|sub-division|buyback|interim dividend|final dividend|declaration of dividend/i
    },
    {
      cat: 'LEADERSHIP_GOVERNANCE',
      re: /credit rating|crisil|icra|care ratings|india ratings|(?:resignation|appointment|cessation)\s+of\s+(?:managing director|md|ceo|cfo|chief executive|chief financial|whole-time director|statutory auditor)/i
    }
  ];

  for (const rule of materialRules) {
    if (rule.re.test(combined)) {
      return { keep: true, category: rule.cat, reason: 'matched_material_rule' };
    }
  }

  if (/outcome of board meeting/i.test(combined)) {
    if (/financial results|dividend|bonus|split|buyback|qip|preferential|rights|acquisition|merger/i.test(combined)) {
      return { keep: true, category: 'RESULTS_EARNINGS', reason: 'board_meeting_outcome' };
    }
  }

  return { keep: false, category: 'OTHER_NON_MATERIAL', reason: 'unmatched' };
}

async function fetchNormalizedExchangeFilings() {
  const ua = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
  const nseHeaders = {
    'User-Agent': ua,
    'Accept': 'application/json, text/plain, */*',
    'Accept-Language': 'en-US,en;q=0.9',
    'Referer': 'https://www.nseindia.com/'
  };
  const bseHeaders = {
    'User-Agent': ua,
    'Accept': 'application/json, text/plain, */*',
    'Referer': 'https://www.bseindia.com/'
  };

  const nowMs = Date.now();
  const istDate = getIstYyyymmdd(nowMs);
  const istDdMmYyyy = getIstDdMmYyyy(nowMs);
  const nseEqUrl = `https://www.nseindia.com/api/corporate-announcements?index=equities&from_date=${istDdMmYyyy}&to_date=${istDdMmYyyy}`;
  const nseSmeUrl = `https://www.nseindia.com/api/corporate-announcements?index=sme&from_date=${istDdMmYyyy}&to_date=${istDdMmYyyy}`;
  const bseUrl = `https://api.bseindia.com/BseIndiaAPI/api/AnnSubCategoryGetData/w?pageno=1&strCat=-1&strPrevDate=${istDate}&strToDate=${istDate}&strSearch=P&strType=C`;

  const safeFetchJson = async (targetUrl, hdrs) => {
    try {
      const res = await fetch(targetUrl, { headers: hdrs });
      const status = res.status;
      if (!res.ok) return { status, data: null };
      const data = await res.json().catch(() => null);
      return { status, data };
    } catch (_) {
      return { status: 0, data: null };
    }
  };

  const [nseEqRes, nseSmeRes, bseRes] = await Promise.all([
    safeFetchJson(nseEqUrl, nseHeaders),
    safeFetchJson(nseSmeUrl, nseHeaders),
    safeFetchJson(bseUrl, bseHeaders)
  ]);

  const items = [];
  const normalizeNseList = (arr, exchLabel) => {
    if (!Array.isArray(arr)) return 0;
    let count = 0;
    for (const row of arr) {
      if (!row || !row.symbol) continue;
      const sym = String(row.symbol).trim().toUpperCase();
      const title = String(row.desc || '').trim();
      const body = String(row.attchmntText || '').trim();
      const pdfUrl = String(row.attchmntFile || '').trim();
      const seqId = String(row.seq_id || `${sym}:${row.an_dt || ''}:${title}`).trim();
      const announcedAt = String(row.an_dt || '').trim();
      const announcedTs = parseFilingTimestampMs(announcedAt);
      const ageMinutes = announcedTs !== null ? Math.round(((nowMs - announcedTs) / 60000) * 10) / 10 : null;
      items.push({
        uid: `nse:${seqId}`,
        exchange: exchLabel,
        symbol: sym,
        bseCode: '',
        company: String(row.sm_name || sym).trim(),
        announcedAt,
        announcedTs,
        ageMinutes,
        title,
        body: body.slice(0, 300),
        pdfUrl,
        classification: classifyMaterialFiling({ title, body })
      });
      count++;
    }
    return count;
  };

  const nseEqCount = normalizeNseList(nseEqRes.data, 'NSE');
  const nseSmeCount = normalizeNseList(nseSmeRes.data, 'NSE_SME');

  let bseCount = 0;
  let bseFeedSource = 'json';
  let bseFeedStatus = bseRes.status;
  const bseTable = bseRes.data && Array.isArray(bseRes.data.Table) ? bseRes.data.Table : [];
  for (const row of bseTable) {
    if (!row || !row.SCRIP_CD) continue;
    const bseCode = String(row.SCRIP_CD).trim();
    const title = String(row.SUBCATNAME || row.CATEGORYNAME || '').trim();
    const body = String(row.HEADLINE || row.NEWSSUB || '').trim();
    const attName = String(row.ATTACHMENTNAME || '').trim();
    const pdfUrl = attName ? `https://www.bseindia.com/xml-data/corpfiling/AttachLive/${attName}` : '';
    const newsId = String(row.NEWSID || `${bseCode}:${row.NEWS_DT || ''}:${title}`).trim();
    const announcedAt = String(row.NEWS_DT || '').trim();
    const announcedTs = parseFilingTimestampMs(announcedAt);
    const ageMinutes = announcedTs !== null ? Math.round(((nowMs - announcedTs) / 60000) * 10) / 10 : null;
    items.push({
      uid: `bse:${newsId}`,
      exchange: 'BSE',
      symbol: '',
      bseCode,
      company: String(row.SLONGNAME || bseCode).trim(),
      announcedAt,
      announcedTs,
      ageMinutes,
      title,
      body: body.slice(0, 300),
      pdfUrl,
      classification: classifyMaterialFiling({
        title,
        body,
        category: row.CATEGORYNAME || '',
        subcat: row.SUBCATNAME || ''
      })
    });
    bseCount++;
  }

  if (bseCount === 0) {
    try {
      const rssRes = await fetch('https://www.bseindia.com/data/xml/announcements.xml', {
        headers: { 'User-Agent': ua, 'Accept': 'application/xml, text/xml, */*' }
      });
      bseFeedSource = 'xml_rss';
      bseFeedStatus = rssRes.status;
      if (rssRes.ok) {
        const xmlText = await rssRes.text();
        const itemMatches = xmlText.match(/<item>[\s\S]*?<\/item>/g) || [];
        const decodeXml = (str) => String(str || '').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').trim();
        const extractTag = (block, tag) => {
          const m = block.match(new RegExp(`<${tag}>([\\s\\S]*?)<\\/${tag}>`, 'i'));
          return m ? decodeXml(m[1]) : '';
        };
        for (const blk of itemMatches.slice(0, 60)) {
          const bseCode = extractTag(blk, 'scripcode');
          if (!bseCode) continue;
          const rawTitle = extractTag(blk, 'title');
          const company = rawTitle.replace(/\s*\(\d+\)\s*$/, '').trim() || bseCode;
          const pdfUrl = extractTag(blk, 'link');
          const body = extractTag(blk, 'description');
          const announcedAt = extractTag(blk, 'pubDate');
          const announcedTs = parseFilingTimestampMs(announcedAt);
          const ageMinutes = announcedTs !== null ? Math.round(((nowMs - announcedTs) / 60000) * 10) / 10 : null;
          const fileSlug = pdfUrl ? pdfUrl.split('/').pop() : `${bseCode}:${announcedAt}`;
          items.push({
            uid: `bse:${fileSlug}`,
            exchange: 'BSE',
            symbol: '',
            bseCode,
            company,
            announcedAt,
            announcedTs,
            ageMinutes,
            title: body.slice(0, 90),
            body: body.slice(0, 300),
            pdfUrl,
            classification: classifyMaterialFiling({ title: rawTitle, body })
          });
          bseCount++;
        }
      }
    } catch (_) {}
  }

  return {
    istDate,
    feeds: {
      nseEquities: { status: nseEqRes.status, count: nseEqCount },
      nseSme: { status: nseSmeRes.status, count: nseSmeCount },
      bse: { status: bseFeedStatus, source: bseFeedSource, count: bseCount }
    },
    items
  };
}

function buildCategoryFilingPrompt({ category, company, symbol, bseCode, exchange, title, announcedAt, body, context }) {
  const ctx = context || {};
  const baselineLines = [
    ctx.marketCapCr ? `Market Cap: ₹${Number(ctx.marketCapCr).toLocaleString('en-IN')} Cr` : null,
    ctx.ttmSalesCr ? `TTM Revenue: ₹${Number(ctx.ttmSalesCr).toLocaleString('en-IN')} Cr` : null,
    ctx.ttmPatCr ? `TTM PAT: ₹${Number(ctx.ttmPatCr).toLocaleString('en-IN')} Cr` : null,
    ctx.pe ? `P/E: ${ctx.pe}x` : null,
    ctx.sector ? `Sector: ${ctx.sector}${ctx.industry ? ` (${ctx.industry})` : ''}` : null
  ].filter(Boolean);

  const categoryInstructions = {
    ORDER_WIN:
      `CATEGORY FOCUS — ORDER WIN / CONTRACT AWARD:\n` +
      `• Extract exact Order Value (₹ Cr / USD / Million — convert or show exact stated currency + ₹ Cr), Domestic vs. International, Client/Awarding Entity (Govt/PSU/Private or 'Not disclosed'), Scope of Work, Execution Timeline, and whether it is a related-party transaction.\n` +
      `• MATERIALITY RATIO: If both Order Value (₹ Cr) and TTM Revenue are known, compute and state Order Value as % of TTM Revenue (and vs. Market Cap if meaningful).`,
    ACQUISITION_MA:
      `CATEGORY FOCUS — ACQUISITION / MERGER / JV / STAKE DISCLOSURE:\n` +
      `• Extract Target/Partner Name, Transaction Type (Acquisition, Merger, Demerger, JV, Strategic Partnership, Stake Sale, or Reg 29(2)/10(6) Takeover Disclosure), Deal Value (₹ Cr), Stake % acquired/sold (and pre vs. post shareholding %), Consideration Mode (Cash vs. Share Swap), Target's latest Revenue/PAT (if stated), Strategic Rationale, and Expected Completion Timeline.\n` +
      `• MATERIALITY RATIO: Compare Deal Value against Market Cap / TTM Revenue when disclosed.`,
    RESULTS_EARNINGS:
      `CATEGORY FOCUS — FINANCIAL RESULTS / EARNINGS CLARIFICATION:\n` +
      `• Extract Reporting Period & Scope (Standalone vs. Consolidated), Revenue, EBITDA & EBITDA Margin (%), Net Profit (PAT), and EPS — always paired with exact YoY % and QoQ % (or bps margin change) from the PDF.\n` +
      `• Highlight any one-off/exceptional items, segment drivers, or if this is an exchange clarification reply, state the exact question/clarification resolved.`,
    CAPEX_EXPANSION:
      `CATEGORY FOCUS — CAPEX / CAPACITY ADDITION / REGULATORY APPROVAL:\n` +
      `• Extract Project/Approval Type (New Plant, Capacity Addition, Commercial Production, USFDA EIR/ANDA, License/Patent), Location, Added Capacity (exact units/MTPA/MW/beds and % capacity expansion if stated), Capex Outlay (₹ Cr) & Funding Mix (internal accruals vs. debt), and Expected Commissioning/Launch Timeline.\n` +
      `• MATERIALITY RATIO: Compare Capex Outlay against Market Cap / TTM Revenue when disclosed.`,
    FUNDRAISE_CORP_ACTION:
      `CATEGORY FOCUS — FUNDRAISE / CORPORATE ACTION:\n` +
      `• Extract exact Action Type (QIP, Preferential Issue, Rights, Dividend ₹/share, Bonus ratio, Split ratio, Buyback size & price & route), Total Size (₹ Cr), Issue/Floor/Buyback Price (₹), Shares/Warrants issued & Equity Dilution (%), Allottees (Promoter vs. Institutional), Record/Ex-Date (if stated), and Use of Proceeds.`,
    LEADERSHIP_GOVERNANCE:
      `CATEGORY FOCUS — LEADERSHIP / AUDITOR / CREDIT RATING:\n` +
      `• Extract Event Type (CEO/MD/CFO/Auditor Appointment or Resignation, or Credit Rating Upgrade/Downgrade/Reaffirmation), Person/Agency & Designation, Effective Date, and the exact stated reason or rating agency rationale (liquidity, leverage, order book, prior vs. new rating & outlook).`
  };

  const catGuide = categoryInstructions[category] || categoryInstructions.ACQUISITION_MA;
  const displaySym = symbol || bseCode || company;

  return (
    `You are an institutional Indian equity research analyst at Stocks 360 AI. Analyze the attached official ${exchange} corporate filing PDF and exchange notice for ${company} (${displaySym}) filed on ${announcedAt}.\n\n` +
    `EXCHANGE NOTICE:\nTitle: ${title}\nText: ${body}\n\n` +
    `VERIFIED COMPANY BASELINE:\n${baselineLines.length ? baselineLines.join(' | ') : 'Baseline financials unavailable for this listing.'}\n\n` +
    `${catGuide}\n\n` +
    `STRICT ACCURACY RULES:\n` +
    `1. Report ONLY facts and numbers explicitly verified in the attached PDF, EXCHANGE NOTICE, or VERIFIED COMPANY BASELINE. Never invent figures, never mention GMP, and never give buy/sell/hold advice.\n` +
    `2. If a key detail (e.g., deal value, client name, or execution timeline) is not disclosed in the filing, state "Not disclosed in filing" instead of guessing.\n` +
    `3. Return ONLY valid JSON (no markdown fences, no extra commentary) with these exact keys:\n` +
    `{\n` +
    `  "headline": "1 crisp executive sentence capturing the core announcement, exact ₹ Cr / % figure, and baseline materiality",\n` +
    `  "impact": "High" | "Medium" | "Routine",\n` +
    `  "bullets": [\n` +
    `    "3 to 4 ultra-crisp, information-dense Telegram bullets (each <= 170 chars) packed with exact numbers, timelines, and Market Cap/TTM Revenue context"\n` +
    `  ],\n` +
    `  "fullSummary": "2 cohesive, insightful institutional-grade paragraphs detailing all verified figures, strategic/financial significance, and any undisclosed caveats."\n` +
    `}`
  );
}

async function summarizeMaterialFiling(filingItem, env, { force = false } = {}) {
  const uid = String(filingItem.uid || '').trim();
  const kvKey = `filing-ai:v1:${uid}`;
  if (!force && uid && env && env.TTS_AUDIO_KV) {
    const cached = await env.TTS_AUDIO_KV.get(kvKey, 'json').catch(() => null);
    if (cached && cached.headline && Array.isArray(cached.bullets) && cached.bullets.length > 0 && cached.fullSummary) {
      return { ...cached, cached: true };
    }
  }

  const sym = String(filingItem.symbol || '').trim().toUpperCase();
  const bseCode = String(filingItem.bseCode || '').trim();
  const exchange = String(filingItem.exchange || 'NSE').trim();
  const company = String(filingItem.company || sym || bseCode).trim();
  const category = String((filingItem.classification && filingItem.classification.category) || filingItem.category || 'ORDER_WIN').trim();
  const pdfUrl = String(filingItem.pdfUrl || '').trim();

  const context = filingItem.context || await fetchStockFundamentalContext({ symbol: sym, bseCode, company, exchange });
  const prompt = buildCategoryFilingPrompt({
    category,
    company,
    symbol: sym,
    bseCode,
    exchange,
    title: filingItem.title || '',
    announcedAt: filingItem.announcedAt || '',
    body: filingItem.body || '',
    context
  });

  let base64Pdf = '';
  let pdfBytesLen = 0;
  let pdfError = null;
  if (pdfUrl && /^https:\/\/(?:nsearchives\.nseindia\.(?:com|in)|www\.nseindia\.(?:com|in)|www\.bseindia\.com)\//i.test(pdfUrl)) {
    try {
      const pdfRes = await fetch(pdfUrl, {
        headers: {
          'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
          Referer: pdfUrl.includes('bseindia.com') ? 'https://www.bseindia.com/' : 'https://www.nseindia.com/',
          Accept: 'application/pdf,*/*'
        }
      });
      if (pdfRes.ok) {
        const pdfBuf = await pdfRes.arrayBuffer();
        pdfBytesLen = pdfBuf.byteLength;
        if (pdfBuf.byteLength > 0 && pdfBuf.byteLength <= 10 * 1024 * 1024) {
          const bytes = new Uint8Array(pdfBuf);
          let bin = '';
          const chunk = 0x8000;
          for (let i = 0; i < bytes.length; i += chunk) {
            bin += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
          }
          base64Pdf = btoa(bin);
        } else if (pdfBuf.byteLength > 10 * 1024 * 1024) {
          pdfError = 'pdf_exceeds_10mb';
        }
      } else {
        pdfError = `pdf_http_${pdfRes.status}`;
      }
    } catch (e) {
      pdfError = String((e && e.message) || e);
    }
  }

  const geminiKey = env && env.GEMINI_API_KEY ? env.GEMINI_API_KEY.trim() : '';
  if (!geminiKey) {
    throw new Error('GEMINI_API_KEY missing');
  }

  const parts = [{ text: prompt }];
  if (base64Pdf) {
    parts.push({ inline_data: { mime_type: 'application/pdf', data: base64Pdf } });
  }

  let parsedOut = null;
  let provider = '';
  let lastErr = '';
  for (const gModel of ['gemini-3.8-flash', 'gemini-3.5-flash-lite']) {
    try {
      const gUrl = `https://generativelanguage.googleapis.com/v1beta/models/${gModel}:generateContent?key=${encodeURIComponent(geminiKey)}`;
      const gRes = await fetch(gUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Referer: 'https://stocks360.in/' },
        body: JSON.stringify({
          contents: [{ role: 'user', parts }],
          generationConfig: {
            temperature: 0.1,
            maxOutputTokens: 3600,
            thinkingConfig: { thinkingLevel: 'HIGH' }
          }
        })
      });
      if (!gRes.ok) {
        lastErr = `${gModel}_http_${gRes.status}`;
        continue;
      }
      const gData = await gRes.json().catch(() => null);
      const rawText = gData?.candidates?.[0]?.content?.parts?.[0]?.text || '';
      const match = rawText.match(/\{[\s\S]*\}/);
      if (match) {
        const parsed = JSON.parse(match[0]);
        if (parsed && parsed.headline && Array.isArray(parsed.bullets) && parsed.bullets.length > 0 && parsed.fullSummary) {
          parsedOut = parsed;
          provider = gModel;
          break;
        }
      }
      lastErr = `${gModel}_invalid_json`;
    } catch (e) {
      lastErr = `${gModel}_${String((e && e.message) || e).slice(0, 80)}`;
    }
  }

  if (!parsedOut) {
    throw new Error(`Filing AI summary failed: ${lastErr || 'unknown'}`);
  }

  const stocks360Url = uid
    ? `https://stocks360.web.app/ai-summary.html?type=filing&uid=${encodeURIComponent(uid)}`
    : (sym
      ? `https://stocks360.web.app/index.html?symbol=${encodeURIComponent(sym)}`
      : `https://stocks360.web.app/index.html?symbol=${encodeURIComponent(bseCode)}&exchange=BSE`);

  const result = {
    uid,
    symbol: sym || bseCode,
    bseCode,
    exchange,
    company,
    category,
    announcedAt: filingItem.announcedAt || '',
    pdfUrl,
    pdfAttached: Boolean(base64Pdf),
    pdfBytesLen,
    pdfError,
    stocks360Url,
    context,
    provider,
    generatedAt: new Date().toISOString(),
    headline: String(parsedOut.headline).trim(),
    impact: String(parsedOut.impact || 'Medium').trim(),
    bullets: parsedOut.bullets.slice(0, 4).map((b) => String(b || '').replace(/\s+/g, ' ').trim()).filter(Boolean),
    fullSummary: String(parsedOut.fullSummary).trim()
  };

  if (uid && env && env.TTS_AUDIO_KV) {
    await env.TTS_AUDIO_KV.put(kvKey, JSON.stringify(result)).catch(() => {});
  }

  return { ...result, cached: false };
}

async function resolveAdminTelegramChatId(env) {
  if (!env || !env.TTS_AUDIO_KV) return null;
  let adminChatId = await env.TTS_AUDIO_KV.get('tg:admin:chat');
  if (!adminChatId) {
    const listed = await env.TTS_AUDIO_KV.list({ prefix: 'tg:user:', limit: 50 });
    for (const k of (listed && listed.keys ? listed.keys : [])) {
      const raw = await env.TTS_AUDIO_KV.get(k.name);
      if (!raw) continue;
      try {
        const info = JSON.parse(raw);
        if (info && String(info.email || '').toLowerCase() === ADMIN_EMAIL && info.chatId) {
          adminChatId = info.chatId;
          await env.TTS_AUDIO_KV.put('tg:admin:chat', String(adminChatId));
          break;
        }
      } catch (_) {}
    }
  }
  return adminChatId || null;
}

async function runWatchlistFilingAlerts(env, { windowMins = 20, forceSymbols = null, dryRun = false } = {}) {
  if (!env || !env.TTS_AUDIO_KV) return { ok: false, skipped: 'no_kv' };

  let trackedList = Array.isArray(forceSymbols) ? forceSymbols : null;
  if (!trackedList) {
    trackedList = await env.TTS_AUDIO_KV.get('wl:admin:symbols', 'json').catch(() => null);
  }
  const trackedSet = new Set(
    (Array.isArray(trackedList) ? trackedList : [])
      .map((s) => String(s || '').trim().toUpperCase())
      .filter(Boolean)
  );
  if (trackedSet.size === 0) {
    return { ok: true, skipped: 'empty_watchlist', matchedCount: 0, sentCount: 0 };
  }

  const scan = await fetchNormalizedExchangeFilings();
  const inWindow = scan.items.filter((x) => x.ageMinutes !== null && x.ageMinutes >= -5 && x.ageMinutes <= windowMins);
  const kept = inWindow.filter((x) => x.classification && x.classification.keep);
  const matched = kept.filter((x) => {
    const key = String(x.symbol || x.bseCode || '').trim().toUpperCase();
    return key && trackedSet.has(key);
  });

  // Merge newly matched items into persistent KV queue so peak-hour bursts (>4 filings) are never dropped
  const queueKey = 'wl:filing:queue';
  let pendingQueue = [];
  if (!dryRun && !forceSymbols) {
    const storedQueue = await env.TTS_AUDIO_KV.get(queueKey, 'json').catch(() => null);
    if (Array.isArray(storedQueue)) {
      const cutoffMs = Date.now() - 24 * 60 * 60 * 1000;
      pendingQueue = storedQueue.filter((q) => q && q.uid && (!q.queuedAt || q.queuedAt >= cutoffMs));
    }
    const existingUids = new Set(pendingQueue.map((q) => q.uid));
    for (const item of matched) {
      if (!existingUids.has(item.uid)) {
        pendingQueue.push({ ...item, queuedAt: Date.now() });
        existingUids.add(item.uid);
      }
    }
    pendingQueue = pendingQueue.slice(0, 40);
  } else {
    pendingQueue = matched;
  }

  if (pendingQueue.length === 0) {
    return { ok: true, feeds: scan.feeds, matchedCount: 0, queuedCount: 0, sentCount: 0 };
  }

  const adminChatId = await resolveAdminTelegramChatId(env);
  if (!adminChatId || !env.TELEGRAM_BOT_TOKEN) {
    if (!dryRun && !forceSymbols) {
      await env.TTS_AUDIO_KV.put(queueKey, JSON.stringify(pendingQueue), { expirationTtl: 86400 }).catch(() => {});
    }
    return { ok: false, skipped: 'no_admin_telegram', matchedCount: matched.length, queuedCount: pendingQueue.length, sentCount: 0 };
  }

  const catLabels = {
    ORDER_WIN: 'Order Win',
    ACQUISITION_MA: 'Acquisition / M&A',
    RESULTS_EARNINGS: 'Results / Earnings',
    CAPEX_EXPANSION: 'Capex / Expansion',
    FUNDRAISE_CORP_ACTION: 'Fundraise / Corp Action',
    LEADERSHIP_GOVERNANCE: 'Leadership / Rating'
  };

  let sentCount = 0;
  const dispatched = [];
  const batchSize = 4;
  const batch = pendingQueue.slice(0, batchSize);
  const remainingQueue = pendingQueue.slice(batchSize);

  for (let idx = 0; idx < batch.length; idx++) {
    const item = batch[idx];
    const sentKey = `tg:filing:sent:${item.uid}`;
    if (!dryRun) {
      const already = await env.TTS_AUDIO_KV.get(sentKey);
      if (already) {
        dispatched.push({ uid: item.uid, symbol: item.symbol || item.bseCode, status: 'already_sent' });
        continue;
      }
    }

    if (idx > 0 && !dryRun) {
      await new Promise((r) => setTimeout(r, 1500));
    }

    try {
      const summary = await summarizeMaterialFiling(item, env);
      const label = catLabels[summary.category] || summary.category;
      const bulletsText = (Array.isArray(summary.bullets) ? summary.bullets : [])
        .map((b) => `• ${String(b || '').replace(/^[•\-–]\s*/, '').trim()}`)
        .join('\n');

      const lines = [
        `Stocks 360 AI — ${label} (${summary.symbol})`,
        `\n${summary.company} | Impact: ${summary.impact}`,
        `\n${summary.headline}`,
        bulletsText ? `\nKey Points:\n${bulletsText}` : '',
        summary.pdfUrl ? `\nOfficial PDF:\n${summary.pdfUrl}` : '',
        `\nView on Stocks 360:\n${summary.stocks360Url}`
      ].filter(Boolean);

      if (dryRun) {
        dispatched.push({ uid: item.uid, symbol: summary.symbol, status: 'dry_run', preview: lines.join('\n') });
        continue;
      }

      const tgResp = await fetch(`https://api.telegram.org/bot${env.TELEGRAM_BOT_TOKEN.trim()}/sendMessage`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          chat_id: adminChatId,
          text: lines.join('\n'),
          disable_web_page_preview: true
        })
      });
      const tgData = await tgResp.json().catch(() => ({}));
      if (tgResp.ok && tgData && tgData.ok) {
        await env.TTS_AUDIO_KV.put(sentKey, new Date().toISOString(), { expirationTtl: 60 * 60 * 24 * 7 }).catch(() => {});
        sentCount++;
        dispatched.push({ uid: item.uid, symbol: summary.symbol, status: 'sent' });
      } else {
        remainingQueue.push(item);
        dispatched.push({ uid: item.uid, symbol: summary.symbol, status: `tg_error_${tgResp.status}` });
      }
    } catch (e) {
      remainingQueue.push(item);
      dispatched.push({ uid: item.uid, symbol: item.symbol || item.bseCode, status: `error:${String((e && e.message) || e).slice(0, 60)}` });
    }
  }

  if (!dryRun && !forceSymbols) {
    if (remainingQueue.length > 0) {
      await env.TTS_AUDIO_KV.put(queueKey, JSON.stringify(remainingQueue.slice(0, 40)), { expirationTtl: 86400 }).catch(() => {});
    } else {
      await env.TTS_AUDIO_KV.delete(queueKey).catch(() => {});
    }

    if (matched.length > 0) {
      try {
        const histKey = 'wl:filing:history';
        const existingHist = await env.TTS_AUDIO_KV.get(histKey, 'json').catch(() => null);
        const histArr = Array.isArray(existingHist) ? existingHist : [];
        const byUid = new Map();
        for (const h of histArr) {
          if (h && h.uid) byUid.set(h.uid, h);
        }
        const nowIso = new Date().toISOString();
        for (const item of matched) {
          if (!item || !item.uid) continue;
          const prev = byUid.get(item.uid) || {};
          byUid.set(item.uid, {
            uid: item.uid,
            symbol: String(item.symbol || prev.symbol || '').trim().toUpperCase(),
            bseCode: String(item.bseCode || prev.bseCode || '').trim(),
            company: String(item.company || prev.company || item.symbol || '').trim(),
            title: String(item.title || prev.title || '').trim(),
            category: String((item.classification && item.classification.category) || prev.category || '').trim(),
            exchange: String(item.exchange || prev.exchange || '').trim(),
            pdfUrl: String(item.pdfUrl || prev.pdfUrl || '').trim(),
            announcedAt: String(item.announcedAt || prev.announcedAt || nowIso).trim(),
            savedAt: prev.savedAt || nowIso
          });
        }
        const mergedHist = Array.from(byUid.values())
          .sort((a, b) => String(b.announcedAt || b.savedAt || '').localeCompare(String(a.announcedAt || a.savedAt || '')))
          .slice(0, 2000);
        await env.TTS_AUDIO_KV.put(histKey, JSON.stringify(mergedHist)).catch(() => {});
      } catch (_) {}
    }
  }

  return {
    ok: true,
    feeds: scan.feeds,
    matchedCount: matched.length,
    processedCount: batch.length,
    remainingQueuedCount: remainingQueue.length,
    sentCount,
    dispatched
  };
}

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    const headers = corsHeaders(request);
    const reqOrigin = request.headers.get('Origin') || '';

    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers });
    }

    // Block cross-site browser POSTs from unauthorized origins to AI/TTS endpoints
    const protectedPostRoutes = new Set(['/api/chat', '/api/parse-screen', '/api/concall-summary', '/api/tts', '/api/deals-summary', '/api/ipo-summary', '/api/ipo-deep-summary', '/api/telegram-link-token', '/api/telegram-disconnect', '/api/telegram-test']);
    if (request.method === 'POST' && protectedPostRoutes.has(url.pathname) && reqOrigin && !isAllowedOrigin(reqOrigin)) {
      return new Response(JSON.stringify({ error: 'Forbidden origin' }), {
        status: 403,
        headers: { ...headers, 'Content-Type': 'application/json' }
      });
    }

    // -------------------------------------------------------------
    // PUBLIC FIREBASE WEB CONFIG RELAY (for custom domains like stocks360.in)
    // -------------------------------------------------------------
    if (url.pathname === '/api/firebase-config') {
      try {
        const fbRes = await fetch('https://stocks360.web.app/__/firebase/init.json', {
          cf: { cacheTtl: 86400, cacheEverything: true }
        });
        if (!fbRes.ok) {
          return new Response(JSON.stringify({ error: 'Failed to load Firebase runtime config' }), {
            status: 502,
            headers: { ...headers, 'Content-Type': 'application/json' }
          });
        }
        const cfg = await fbRes.json();
        cfg.authDomain = 'auth.stocks360.in';
        return new Response(JSON.stringify(cfg), {
          status: 200,
          headers: {
            ...headers,
            'Content-Type': 'application/json',
            'Cache-Control': 'public, max-age=86400'
          }
        });
      } catch (err) {
        return new Response(JSON.stringify({ error: String((err && err.message) || err) }), {
          status: 502,
          headers: { ...headers, 'Content-Type': 'application/json' }
        });
      }
    }

    // -------------------------------------------------------------
    // TELEGRAM BOT INTEGRATION (Admin-only for testing)
    // -------------------------------------------------------------
    const ADMIN_EMAIL = 'gowrishankar7778@gmail.com';
    const TELEGRAM_BOT_USERNAME = 'stocks360alertsbot';

    async function verifyFirebaseUser(req) {
      const authHeader = req.headers.get('Authorization') || '';
      const match = authHeader.match(/^Bearer\s+(.+)$/i);
      if (!match) return null;
      const idToken = match[1].trim();
      if (!idToken) return null;

      try {
        const cfgResp = await fetch('https://stocks360.web.app/__/firebase/init.json');
        if (!cfgResp.ok) return null;
        const cfg = await cfgResp.json();
        if (!cfg || !cfg.apiKey) return null;

        const lookupResp = await fetch(
          `https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${encodeURIComponent(cfg.apiKey)}`,
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ idToken })
          }
        );
        if (!lookupResp.ok) return null;
        const lookupData = await lookupResp.json();
        const user = lookupData && Array.isArray(lookupData.users) ? lookupData.users[0] : null;
        if (!user || !user.localId) return null;
        return {
          uid: String(user.localId),
          email: String(user.email || '').toLowerCase()
        };
      } catch (_) {
        return null;
      }
    }

    async function sendTelegramMessage(botToken, chatId, text) {
      const resp = await fetch(`https://api.telegram.org/bot${botToken}/sendMessage`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          chat_id: chatId,
          text,
          disable_web_page_preview: true
        })
      });
      const data = await resp.json().catch(() => ({}));
      return { ok: resp.ok && Boolean(data && data.ok), data };
    }

    if (url.pathname === '/api/telegram-link-token' && request.method === 'POST') {
      const user = await verifyFirebaseUser(request);
      if (!user) {
        return new Response(JSON.stringify({ error: 'Authentication required' }), {
          status: 401,
          headers: { ...headers, 'Content-Type': 'application/json' }
        });
      }
      if (user.email !== ADMIN_EMAIL) {
        return new Response(JSON.stringify({ error: 'Telegram alerts are currently enabled for Admin testing only' }), {
          status: 403,
          headers: { ...headers, 'Content-Type': 'application/json' }
        });
      }
      const kv = env && env.TTS_AUDIO_KV;
      if (!kv) {
        return new Response(JSON.stringify({ error: 'KV storage is not configured' }), {
          status: 500,
          headers: { ...headers, 'Content-Type': 'application/json' }
        });
      }
      const botToken = env && env.TELEGRAM_BOT_TOKEN ? env.TELEGRAM_BOT_TOKEN.trim() : '';
      if (botToken) {
        const webhookUrl = `${url.origin}/api/telegram-webhook`;
        const registeredUrl = await kv.get('tg:webhook_url');
        if (registeredUrl !== webhookUrl) {
          try {
            const whResp = await fetch(`https://api.telegram.org/bot${botToken}/setWebhook`, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ url: webhookUrl, allowed_updates: ['message'] })
            });
            const whData = await whResp.json().catch(() => ({}));
            if (whResp.ok && whData && whData.ok) {
              await kv.put('tg:webhook_url', webhookUrl);
            }
          } catch (_) {}
        }
      }
      const bytes = new Uint8Array(8);
      crypto.getRandomValues(bytes);
      const token = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
      await kv.put(`tg:link:${token}`, JSON.stringify({ uid: user.uid, email: user.email, createdAt: Date.now() }), {
        expirationTtl: 600
      });
      return new Response(
        JSON.stringify({
          ok: true,
          token,
          deepLink: `https://t.me/${TELEGRAM_BOT_USERNAME}?start=${token}`,
          expiresInSeconds: 600
        }),
        { status: 200, headers: { ...headers, 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } }
      );
    }

    if (url.pathname === '/api/telegram-status' && request.method === 'GET') {
      const user = await verifyFirebaseUser(request);
      if (!user) {
        return new Response(JSON.stringify({ connected: false, error: 'Authentication required' }), {
          status: 200,
          headers: { ...headers, 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }
        });
      }
      if (user.email !== ADMIN_EMAIL) {
        return new Response(JSON.stringify({ connected: false, adminOnly: true }), {
          status: 200,
          headers: { ...headers, 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }
        });
      }
      const kv = env && env.TTS_AUDIO_KV;
      const raw = kv ? await kv.get(`tg:user:${user.uid}`) : null;
      if (!raw) {
        return new Response(JSON.stringify({ connected: false }), {
          status: 200,
          headers: { ...headers, 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }
        });
      }
      try {
        const info = JSON.parse(raw);
        return new Response(
          JSON.stringify({
            connected: true,
            username: info.username || null,
            firstName: info.firstName || null,
            connectedAt: info.connectedAt || null
          }),
          { status: 200, headers: { ...headers, 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } }
        );
      } catch (_) {
        return new Response(JSON.stringify({ connected: false }), {
          status: 200,
          headers: { ...headers, 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }
        });
      }
    }

    if (url.pathname === '/api/telegram-disconnect' && request.method === 'POST') {
      const user = await verifyFirebaseUser(request);
      if (!user) {
        return new Response(JSON.stringify({ error: 'Authentication required' }), {
          status: 401,
          headers: { ...headers, 'Content-Type': 'application/json' }
        });
      }
      if (user.email !== ADMIN_EMAIL) {
        return new Response(JSON.stringify({ error: 'Admin only' }), {
          status: 403,
          headers: { ...headers, 'Content-Type': 'application/json' }
        });
      }
      const kv = env && env.TTS_AUDIO_KV;
      if (kv) {
        const raw = await kv.get(`tg:user:${user.uid}`);
        if (raw) {
          try {
            const info = JSON.parse(raw);
            if (info && info.chatId) {
              await kv.delete(`tg:chat:${info.chatId}`);
            }
          } catch (_) {}
        }
        await kv.delete(`tg:user:${user.uid}`);
      }
      return new Response(JSON.stringify({ ok: true, connected: false }), {
        status: 200,
        headers: { ...headers, 'Content-Type': 'application/json' }
      });
    }

    if (url.pathname === '/api/telegram-test' && request.method === 'POST') {
      const user = await verifyFirebaseUser(request);
      if (!user) {
        return new Response(JSON.stringify({ error: 'Authentication required' }), {
          status: 401,
          headers: { ...headers, 'Content-Type': 'application/json' }
        });
      }
      if (user.email !== ADMIN_EMAIL) {
        return new Response(JSON.stringify({ error: 'Admin only' }), {
          status: 403,
          headers: { ...headers, 'Content-Type': 'application/json' }
        });
      }
      const botToken = env && env.TELEGRAM_BOT_TOKEN ? env.TELEGRAM_BOT_TOKEN.trim() : '';
      const kv = env && env.TTS_AUDIO_KV;
      if (!botToken || !kv) {
        return new Response(JSON.stringify({ error: 'Telegram bot is not configured' }), {
          status: 500,
          headers: { ...headers, 'Content-Type': 'application/json' }
        });
      }
      const raw = await kv.get(`tg:user:${user.uid}`);
      if (!raw) {
        return new Response(JSON.stringify({ error: 'Telegram is not connected yet' }), {
          status: 400,
          headers: { ...headers, 'Content-Type': 'application/json' }
        });
      }
      const info = JSON.parse(raw);
      const sent = await sendTelegramMessage(
        botToken,
        info.chatId,
        'Stocks 360 Test Alert: Your Telegram connection is active and ready for Market Outlook, Snapshot, IPO & Watchlist alerts.'
      );
      if (!sent.ok) {
        return new Response(JSON.stringify({ error: (sent.data && sent.data.description) || 'Failed to send Telegram message' }), {
          status: 502,
          headers: { ...headers, 'Content-Type': 'application/json' }
        });
      }
      return new Response(JSON.stringify({ ok: true }), {
        status: 200,
        headers: { ...headers, 'Content-Type': 'application/json' }
      });
    }

    if (url.pathname === '/api/telegram-webhook' && request.method === 'POST') {
      const botToken = env && env.TELEGRAM_BOT_TOKEN ? env.TELEGRAM_BOT_TOKEN.trim() : '';
      const kv = env && env.TTS_AUDIO_KV;
      if (!botToken || !kv) {
        return new Response('OK', { status: 200 });
      }
      let update = null;
      try {
        update = await request.json();
      } catch (_) {
        return new Response('OK', { status: 200 });
      }
      const msg = update && (update.message || update.edited_message);
      if (!msg || !msg.chat || !msg.chat.id) {
        return new Response('OK', { status: 200 });
      }
      const chatId = String(msg.chat.id);
      const text = String(msg.text || '').trim();
      const from = msg.from || {};

      if (text.startsWith('/start')) {
        const parts = text.split(/\s+/);
        const token = parts[1] ? parts[1].trim() : '';
        if (token && /^[a-f0-9]{16}$/i.test(token)) {
          const linkRaw = await kv.get(`tg:link:${token}`);
          if (!linkRaw) {
            await sendTelegramMessage(
              botToken,
              chatId,
              'This Stocks 360 link code has expired. Please go back to your Stocks 360 Profile page and click Connect Telegram again.'
            );
            return new Response('OK', { status: 200 });
          }
          const linkData = JSON.parse(linkRaw);
          await kv.delete(`tg:link:${token}`);
          const record = {
            uid: linkData.uid,
            email: linkData.email,
            chatId,
            username: from.username || null,
            firstName: from.first_name || null,
            connectedAt: new Date().toISOString()
          };
          await kv.put(`tg:user:${linkData.uid}`, JSON.stringify(record));
          await kv.put(`tg:chat:${chatId}`, JSON.stringify({ uid: linkData.uid, email: linkData.email }));
          if (String(linkData.email || '').toLowerCase() === ADMIN_EMAIL) {
            await kv.put('tg:admin:chat', String(chatId));
          }
          await sendTelegramMessage(
            botToken,
            chatId,
            `Connected! Your Stocks 360 account (${linkData.email}) is now linked to @${TELEGRAM_BOT_USERNAME}. Return to your Profile page to send a test alert or manage alerts.`
          );
          return new Response('OK', { status: 200 });
        }
        await sendTelegramMessage(
          botToken,
          chatId,
          'Welcome to Stocks 360 Alerts! To link your account, open your Profile page on stocks360.web.app and click "Connect Telegram".'
        );
        return new Response('OK', { status: 200 });
      }

      if (text === '/stop' || text === '/disconnect') {
        const chatRaw = await kv.get(`tg:chat:${chatId}`);
        if (chatRaw) {
          try {
            const chatInfo = JSON.parse(chatRaw);
            if (chatInfo && chatInfo.uid) {
              await kv.delete(`tg:user:${chatInfo.uid}`);
            }
          } catch (_) {}
          await kv.delete(`tg:chat:${chatId}`);
        }
        await sendTelegramMessage(
          botToken,
          chatId,
          'Disconnected. You will no longer receive Stocks 360 Telegram alerts. You can reconnect anytime from your Profile page.'
        );
        return new Response('OK', { status: 200 });
      }

      return new Response('OK', { status: 200 });
    }

    // -------------------------------------------------------------
    // RAZORPAY SUBSCRIPTION CHECKOUT, VERIFICATION & WEBHOOK
    // -------------------------------------------------------------
    async function hmacSha256Hex(secret, message) {
      const enc = new TextEncoder();
      const key = await crypto.subtle.importKey(
        'raw',
        enc.encode(secret),
        { name: 'HMAC', hash: 'SHA-256' },
        false,
        ['sign']
      );
      const sig = await crypto.subtle.sign('HMAC', key, enc.encode(message));
      return Array.from(new Uint8Array(sig), (b) => b.toString(16).padStart(2, '0')).join('');
    }

    function timingSafeEqualHex(a, b) {
      if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) return false;
      let diff = 0;
      for (let i = 0; i < a.length; i++) {
        diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
      }
      return diff === 0;
    }

    async function activateProInKv(kv, uid, email, details) {
      const nowMs = Date.now();
      const record = {
        uid,
        email: email || '',
        plan: 'pro',
        status: 'active',
        amountInr: 963,
        mode: details.mode || 'test',
        orderId: details.orderId || '',
        paymentId: details.paymentId || '',
        source: details.source || 'verify',
        activatedAt: new Date(nowMs).toISOString(),
        expiresAt: new Date(nowMs + 365 * 24 * 60 * 60 * 1000).toISOString()
      };
      await kv.put(`sub:user:${uid}`, JSON.stringify(record));
      return record;
    }

    if (url.pathname === '/api/subscription-status' && request.method === 'GET') {
      const user = await verifyFirebaseUser(request);
      if (!user) {
        return new Response(JSON.stringify({ active: false, error: 'Authentication required' }), {
          status: 401,
          headers: { ...headers, 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }
        });
      }
      const kv = env && env.TTS_AUDIO_KV;
      if (!kv) {
        return new Response(JSON.stringify({ active: false, error: 'KV not configured' }), {
          status: 500,
          headers: { ...headers, 'Content-Type': 'application/json' }
        });
      }
      const raw = await kv.get(`sub:user:${user.uid}`);
      let sub = null;
      try { sub = raw ? JSON.parse(raw) : null; } catch (_) {}
      const active = Boolean(sub && sub.status === 'active' && (!sub.expiresAt || Date.parse(sub.expiresAt) > Date.now()));
      return new Response(JSON.stringify({ active, subscription: sub }), {
        status: 200,
        headers: { ...headers, 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }
      });
    }

    if (url.pathname === '/api/razorpay-order' && request.method === 'POST') {
      const user = await verifyFirebaseUser(request);
      if (!user) {
        return new Response(JSON.stringify({ error: 'Authentication required' }), {
          status: 401,
          headers: { ...headers, 'Content-Type': 'application/json' }
        });
      }
      if (user.email !== ADMIN_EMAIL) {
        return new Response(JSON.stringify({ error: 'Razorpay checkout is currently in Admin Test Mode only' }), {
          status: 403,
          headers: { ...headers, 'Content-Type': 'application/json' }
        });
      }
      const keyId = env && env.RAZORPAY_KEY_ID ? env.RAZORPAY_KEY_ID.trim() : '';
      const keySecret = env && env.RAZORPAY_KEY_SECRET ? env.RAZORPAY_KEY_SECRET.trim() : '';
      if (!keyId || !keySecret) {
        return new Response(JSON.stringify({ error: 'Razorpay credentials not configured on Worker' }), {
          status: 500,
          headers: { ...headers, 'Content-Type': 'application/json' }
        });
      }
      try {
        const auth = btoa(`${keyId}:${keySecret}`);
        const receipt = `s360_${String(user.uid).slice(0, 12)}_${Date.now()}`.slice(0, 40);
        const rzpRes = await fetch('https://api.razorpay.com/v1/orders', {
          method: 'POST',
          headers: {
            Authorization: `Basic ${auth}`,
            'Content-Type': 'application/json'
          },
          body: JSON.stringify({
            amount: 96300,
            currency: 'INR',
            receipt,
            notes: { uid: user.uid, email: user.email || '', plan: 'pro_annual' }
          })
        });
        const rzpData = await rzpRes.json().catch(() => ({}));
        if (!rzpRes.ok || !rzpData.id) {
          return new Response(JSON.stringify({ error: rzpData?.error?.description || 'Failed to create Razorpay order' }), {
            status: 502,
            headers: { ...headers, 'Content-Type': 'application/json' }
          });
        }
        return new Response(JSON.stringify({
          ok: true,
          keyId,
          orderId: rzpData.id,
          amount: rzpData.amount,
          currency: rzpData.currency,
          mode: keyId.startsWith('rzp_live_') ? 'live' : 'test'
        }), {
          status: 200,
          headers: { ...headers, 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }
        });
      } catch (err) {
        return new Response(JSON.stringify({ error: String((err && err.message) || err) }), {
          status: 500,
          headers: { ...headers, 'Content-Type': 'application/json' }
        });
      }
    }

    if (url.pathname === '/api/razorpay-verify' && request.method === 'POST') {
      const user = await verifyFirebaseUser(request);
      if (!user) {
        return new Response(JSON.stringify({ error: 'Authentication required' }), {
          status: 401,
          headers: { ...headers, 'Content-Type': 'application/json' }
        });
      }
      if (user.email !== ADMIN_EMAIL) {
        return new Response(JSON.stringify({ error: 'Razorpay checkout is currently in Admin Test Mode only' }), {
          status: 403,
          headers: { ...headers, 'Content-Type': 'application/json' }
        });
      }
      const keyId = env && env.RAZORPAY_KEY_ID ? env.RAZORPAY_KEY_ID.trim() : '';
      const keySecret = env && env.RAZORPAY_KEY_SECRET ? env.RAZORPAY_KEY_SECRET.trim() : '';
      const kv = env && env.TTS_AUDIO_KV;
      if (!keySecret || !kv) {
        return new Response(JSON.stringify({ error: 'Worker Razorpay/KV configuration missing' }), {
          status: 500,
          headers: { ...headers, 'Content-Type': 'application/json' }
        });
      }
      const body = await request.json().catch(() => ({}));
      const orderId = String(body.razorpay_order_id || '').trim();
      const paymentId = String(body.razorpay_payment_id || '').trim();
      const signature = String(body.razorpay_signature || '').trim().toLowerCase();
      if (!orderId || !paymentId || !signature) {
        return new Response(JSON.stringify({ error: 'Missing Razorpay payment verification fields' }), {
          status: 400,
          headers: { ...headers, 'Content-Type': 'application/json' }
        });
      }
      const expected = await hmacSha256Hex(keySecret, `${orderId}|${paymentId}`);
      if (!timingSafeEqualHex(expected, signature)) {
        return new Response(JSON.stringify({ error: 'Invalid Razorpay payment signature' }), {
          status: 400,
          headers: { ...headers, 'Content-Type': 'application/json' }
        });
      }
      const record = await activateProInKv(kv, user.uid, user.email, {
        orderId,
        paymentId,
        mode: keyId.startsWith('rzp_live_') ? 'live' : 'test',
        source: 'checkout_verify'
      });
      return new Response(JSON.stringify({ ok: true, active: true, subscription: record }), {
        status: 200,
        headers: { ...headers, 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }
      });
    }

    if (url.pathname === '/api/razorpay-webhook' && request.method === 'POST') {
      const webhookSecret = env && env.RAZORPAY_WEBHOOK_SECRET ? env.RAZORPAY_WEBHOOK_SECRET.trim() : '';
      const kv = env && env.TTS_AUDIO_KV;
      if (!webhookSecret || !kv) {
        return new Response(JSON.stringify({ error: 'Webhook secret or KV not configured' }), {
          status: 500,
          headers: { ...headers, 'Content-Type': 'application/json' }
        });
      }
      const rawBody = await request.text();
      const sig = String(request.headers.get('X-Razorpay-Signature') || '').trim().toLowerCase();
      const expected = await hmacSha256Hex(webhookSecret, rawBody);
      if (!sig || !timingSafeEqualHex(expected, sig)) {
        return new Response(JSON.stringify({ error: 'Invalid webhook signature' }), {
          status: 401,
          headers: { ...headers, 'Content-Type': 'application/json' }
        });
      }
      const eventPayload = JSON.parse(rawBody || '{}');
      const evt = String(eventPayload.event || '');
      if (evt === 'payment.captured' || evt === 'order.paid') {
        const payEntity = eventPayload?.payload?.payment?.entity || {};
        const ordEntity = eventPayload?.payload?.order?.entity || {};
        const notes = payEntity.notes || ordEntity.notes || {};
        const uid = String(notes.uid || '').trim();
        const email = String(notes.email || payEntity.email || '').trim();
        if (uid) {
          const keyId = env && env.RAZORPAY_KEY_ID ? env.RAZORPAY_KEY_ID.trim() : '';
          await activateProInKv(kv, uid, email, {
            orderId: String(payEntity.order_id || ordEntity.id || ''),
            paymentId: String(payEntity.id || ''),
            mode: keyId.startsWith('rzp_live_') ? 'live' : 'test',
            source: `webhook_${evt}`
          });
        }
      }
      return new Response(JSON.stringify({ ok: true }), {
        status: 200,
        headers: { ...headers, 'Content-Type': 'application/json' }
      });
    }

    // -------------------------------------------------------------
    // SECURE CLOUD TEXT-TO-SPEECH PROXY (en-IN-Neural2 MP3)
    // -------------------------------------------------------------
    if (url.pathname === '/api/tts') {
      const apiKey = env && env.GOOGLE_TTS_API_KEY ? env.GOOGLE_TTS_API_KEY.trim() : null;
      const hasWorkersAi = Boolean(env && env.AI && typeof env.AI.run === 'function');
      if (!apiKey && !hasWorkersAi) {
        return new Response(JSON.stringify({ error: 'Neither GOOGLE_TTS_API_KEY nor Workers AI is configured' }), {
          status: 500,
          headers: { ...headers, 'Content-Type': 'application/json' }
        });
      }

      let rawText = '';
      let voiceName = 'en-IN-Wavenet-B';
      let speakingRate = 0.98;
      let preferCf = false;
      const validVoiceRe = /^en-IN-(?:Wavenet-[A-F]|Neural2-[A-D]|Standard-[A-F])$/;

      if (request.method === 'GET') {
        rawText = (url.searchParams.get('text') || '').trim();
        const qVoice = (url.searchParams.get('voice') || '').trim();
        if (validVoiceRe.test(qVoice)) voiceName = qVoice;
        if (qVoice === 'aura-2-en' || url.searchParams.get('provider') === 'cloudflare') preferCf = true;
        const qRate = parseFloat(url.searchParams.get('rate') || '0.98');
        if (Number.isFinite(qRate) && qRate >= 0.7 && qRate <= 1.3) speakingRate = qRate;
      } else if (request.method === 'POST') {
        try {
          const body = await request.json();
          rawText = String((body && body.text) || '').trim();
          const bVoice = String((body && body.voice) || '').trim();
          if (validVoiceRe.test(bVoice)) voiceName = bVoice;
          if (bVoice === 'aura-2-en' || (body && body.provider === 'cloudflare')) preferCf = true;
          const bRate = parseFloat((body && body.speakingRate) || '0.98');
          if (Number.isFinite(bRate) && bRate >= 0.7 && bRate <= 1.3) speakingRate = bRate;
        } catch (_) {
          return new Response(JSON.stringify({ error: 'Invalid JSON body' }), {
            status: 400,
            headers: { ...headers, 'Content-Type': 'application/json' }
          });
        }
      } else {
        return new Response(JSON.stringify({ error: 'GET or POST required' }), {
          status: 405,
          headers: { ...headers, 'Content-Type': 'application/json' }
        });
      }

      if (!rawText) {
        return new Response(JSON.stringify({ error: 'Missing text parameter' }), {
          status: 400,
          headers: { ...headers, 'Content-Type': 'application/json' }
        });
      }

      const text = rawText.slice(0, 4500);
      const cache = caches && caches.default ? caches.default : null;
      const cacheKeyUrl = new URL(url.origin + '/api/tts');
      cacheKeyUrl.searchParams.set('v', voiceName);
      cacheKeyUrl.searchParams.set('r', String(speakingRate));
      cacheKeyUrl.searchParams.set('t', text);
      const cacheKey = new Request(cacheKeyUrl.toString(), { method: 'GET' });

      if (cache) {
        const cached = await cache.match(cacheKey);
        if (cached) {
          const hitHeaders = new Headers(cached.headers);
          Object.entries(headers).forEach(([k, v]) => hitHeaders.set(k, v));
          hitHeaders.set('X-TTS-Cache', 'EDGE-HIT');
          return new Response(cached.body, { status: 200, headers: hitHeaders });
        }
      }

      const hashBuf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`${voiceName}|${speakingRate}|${text}`));
      const hashHex = Array.from(new Uint8Array(hashBuf)).map((b) => b.toString(16).padStart(2, '0')).join('');
      const kvKey = `tts:${voiceName}:${speakingRate}:${hashHex}`;

      if (env && env.TTS_AUDIO_KV) {
        try {
          const storedMp3 = await env.TTS_AUDIO_KV.get(kvKey, { type: 'arrayBuffer' });
          if (storedMp3 && storedMp3.byteLength > 0) {
            const kvHeaders = {
              ...headers,
              'Content-Type': 'audio/mpeg',
              'Cache-Control': 'public, max-age=31536000, immutable',
              'X-TTS-Cache': 'KV-HIT'
            };
            const kvRes = new Response(storedMp3, { status: 200, headers: kvHeaders });
            if (cache && ctx && typeof ctx.waitUntil === 'function') {
              ctx.waitUntil(cache.put(cacheKey, kvRes.clone()));
            }
            return kvRes;
          }
        } catch (_) {
          // Fall through to Google TTS on transient KV read error
        }
      }

      try {
        let bytes = null;
        let ttsProvider = 'google-tts';

        if (!preferCf && apiKey) {
          const ttsRes = await fetch(`https://texttospeech.googleapis.com/v1/text:synthesize?key=${encodeURIComponent(apiKey)}`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              input: { text },
              voice: { languageCode: 'en-IN', name: voiceName },
              audioConfig: { audioEncoding: 'MP3', speakingRate }
            })
          }).catch(() => null);

          if (ttsRes && ttsRes.ok) {
            const ttsJson = await ttsRes.json().catch(() => null);
            const b64 = ttsJson && ttsJson.audioContent ? ttsJson.audioContent : '';
            if (b64) {
              const binStr = atob(b64);
              bytes = new Uint8Array(binStr.length);
              for (let i = 0; i < binStr.length; i++) {
                bytes[i] = binStr.charCodeAt(i);
              }
            }
          }
        }

        // Fallback to Cloudflare Deepgram Aura-2 English neural voice when Google TTS is unavailable
        if (!bytes && hasWorkersAi) {
          const normalizedForAura = text
            .replace(/₹\s*/g, 'rupees ')
            .replace(/\bRs\.?\s*/gi, 'rupees ')
            .replace(/\bCr\b/g, 'crore')
            .slice(0, 1800);
          const aiAudio = await env.AI.run('@cf/deepgram/aura-2-en', {
            text: normalizedForAura,
            speaker: 'luna'
          });
          if (aiAudio) {
            if (aiAudio instanceof Uint8Array) {
              bytes = aiAudio;
            } else if (aiAudio instanceof ArrayBuffer) {
              bytes = new Uint8Array(aiAudio);
            } else if (typeof aiAudio.getReader === 'function' || typeof Response !== 'undefined') {
              const ab = await new Response(aiAudio).arrayBuffer();
              bytes = new Uint8Array(ab);
            }
            if (bytes && bytes.byteLength > 0) {
              ttsProvider = 'cloudflare-aura-2-en';
            }
          }
        }

        if (!bytes || bytes.byteLength === 0) {
          return new Response(JSON.stringify({ error: 'Unable to synthesize TTS audio' }), {
            status: 502,
            headers: { ...headers, 'Content-Type': 'application/json' }
          });
        }

        const audioHeaders = {
          ...headers,
          'Content-Type': 'audio/mpeg',
          'Cache-Control': 'public, max-age=31536000, immutable',
          'X-TTS-Cache': 'MISS',
          'X-TTS-Provider': ttsProvider
        };

        const audioRes = new Response(bytes, { status: 200, headers: audioHeaders });
        if (ctx && typeof ctx.waitUntil === 'function') {
          if (env && env.TTS_AUDIO_KV) {
            ctx.waitUntil(env.TTS_AUDIO_KV.put(kvKey, bytes.buffer));
          }
          if (cache) {
            ctx.waitUntil(cache.put(cacheKey, audioRes.clone()));
          }
        }
        return audioRes;
      } catch (err) {
        return new Response(JSON.stringify({ error: 'TTS proxy error', message: String(err && err.message ? err.message : err) }), {
          status: 502,
          headers: { ...headers, 'Content-Type': 'application/json' }
        });
      }
    }

    // -------------------------------------------------------------
    // CONCALL PDF AI SUMMARIZER (/api/concall-summary)
    // Cloudflare Workers AI primary + TTS_AUDIO_KV URL-hashed cache
    // + Gemini PDF inline_data fallback for scanned/custom-font PDFs
    // -------------------------------------------------------------
    if (url.pathname === '/api/concall-summary') {
      try {
        let payload = {};
        if (request.method === 'POST') {
          payload = await request.json().catch(() => ({}));
        } else {
          payload = {
            symbol: url.searchParams.get('symbol') || '',
            quarter: url.searchParams.get('quarter') || '',
            pdfUrl: url.searchParams.get('pdfUrl') || '',
            companyName: url.searchParams.get('companyName') || ''
          };
        }

        const symbol = String(payload.symbol || '').trim().toUpperCase();
        const quarter = String(payload.quarter || '').trim() || 'Latest';
        const pdfUrl = String(payload.pdfUrl || '').trim();
        const companyName = String(payload.companyName || symbol).trim();

        const allowedHosts = /^https:\/\/(?:nsearchives\.nseindia\.(?:com|in)|www\.nseindia\.(?:com|in)|www\.bseindia\.com)\//i;
        if (!symbol || !pdfUrl || !allowedHosts.test(pdfUrl)) {
          return new Response(JSON.stringify({ error: 'Valid symbol and official NSE/BSE pdfUrl are required' }), {
            status: 400,
            headers: { ...headers, 'Content-Type': 'application/json' }
          });
        }

        const hashBuf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(pdfUrl));
        const urlHash = Array.from(new Uint8Array(hashBuf))
          .map((b) => b.toString(16).padStart(2, '0'))
          .join('')
          .slice(0, 12);
        const kvKey = `concall:v6:${symbol}:${quarter.replace(/\s+/g, '')}:${urlHash}`;

        if (env && env.TTS_AUDIO_KV) {
          const cached = await env.TTS_AUDIO_KV.get(kvKey, 'json').catch(() => null);
          if (cached && cached.spokenScript) {
            return new Response(JSON.stringify({ ...cached, cached: true }), {
              status: 200,
              headers: { ...headers, 'Content-Type': 'application/json', 'X-Cache': 'HIT' }
            });
          }
        }

        const pdfRes = await fetch(pdfUrl, {
          headers: {
            'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
            Referer: 'https://www.nseindia.com/',
            Accept: 'application/pdf,*/*'
          }
        });

        if (!pdfRes.ok) {
          return new Response(JSON.stringify({ error: `Exchange PDF fetch failed (HTTP ${pdfRes.status})`, pdfUrl }), {
            status: 502,
            headers: { ...headers, 'Content-Type': 'application/json' }
          });
        }

        const pdfBuf = await pdfRes.arrayBuffer();
        if (pdfBuf.byteLength > 10 * 1024 * 1024) {
          return new Response(JSON.stringify({ error: 'PDF exceeds 10 MB Worker limit; please open the Official PDF directly.', pdfUrl }), {
            status: 413,
            headers: { ...headers, 'Content-Type': 'application/json' }
          });
        }

        const summaryPrompt =
          `Analyze this official ${quarter} earnings call / investor presentation PDF for ${companyName} (${symbol}) at true institutional equity-research standard so an investor gets the complete analytical picture without reading the full PDF. ` +
          `Be proportional to actual substance: if a topic is not discussed, keep it brief or omit padding—never invent numbers or guidance. ` +
          `Return ONLY compact valid JSON (no markdown fences, no extra text) with these exact keys:\n` +
          `{\n` +
          `  "headline": "1 sharp executive sentence capturing the quarter's core financial and operational takeaway",\n` +
          `  "sentiment": "Positive" | "Neutral" | "Cautious",\n` +
          `  "keyTakeaways": ["4 to 6 complete, high-signal bullets: always pair Revenue, EBITDA, EBITDA Margin, and PAT with exact YoY/QoQ % or bps changes (when present in the PDF), plus volume/segment growth, capex/utilization/net debt-cash shifts, and any one-off items"],\n` +
          `  "guidance": "2 to 3 cohesive sentences on management outlook, explicitly noting whether previous full-year revenue/margin guidance was raised, maintained, or trimmed (if stated), alongside capex and order book",\n` +
          `  "risks": ["2 to 3 complete 1-sentence factual bullets explaining the SPECIFIC headwinds, input costs, currency/region pressures, or capacity/regulatory risks discussed on the call—NEVER write short 2-4 word generic labels like 'Raw material pressure' (empty array if none stated)"],\n` +
          `  "qaHighlights": ["4 to 5 complete 1-2 sentence Q&A takeaways pairing the hardest analyst questions/concerns (margins, demand, pricing, capex, competition) with management's concrete reasoning and exact figures—NEVER write terse fragments like 'rPET mix: 25%'"]\n` +
          `}`;

        const buildConcallSpokenScript = (parsed) => {
          const parts = [
            `${companyName} ${quarter} concall summary.`,
            parsed.headline || '',
            Array.isArray(parsed.keyTakeaways) && parsed.keyTakeaways.length ? parsed.keyTakeaways.join('. ') : '',
            parsed.guidance ? `Management outlook: ${parsed.guidance}` : '',
            Array.isArray(parsed.risks) && parsed.risks.length ? `Key risks: ${parsed.risks.join('. ')}` : '',
            Array.isArray(parsed.qaHighlights) && parsed.qaHighlights.length
              ? `Key highlights: ${parsed.qaHighlights.join('. ')}`
              : ''
          ];
          return parts.filter(Boolean).join(' ').replace(/\s+/g, ' ').trim();
        };

        let summaryObj = null;
        let provider = '';
        let debugCf = '';
        let debugGemini = '';
        let extractedLen = 0;

        // Primary: Gemini 2.5 Flash reading full PDF in one pass (no chunking loss)
        const geminiKey = env && env.GEMINI_API_KEY ? env.GEMINI_API_KEY.trim() : null;
        if (geminiKey) {
          try {
            const bytes = new Uint8Array(pdfBuf);
            let bin = '';
            const chunk = 0x8000;
            for (let i = 0; i < bytes.length; i += chunk) {
              bin += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
            }
            const base64Pdf = btoa(bin);
            for (const gemBudget of [4400, 5200]) {
              const gemRes = await fetch(
                `https://generativelanguage.googleapis.com/v1beta/models/gemini-3.8-flash:generateContent?key=${encodeURIComponent(geminiKey)}`,
                {
                  method: 'POST',
                  headers: {
                    'Content-Type': 'application/json',
                    Referer: 'https://stocks360.in/'
                  },
                  body: JSON.stringify({
                    contents: [
                      {
                        role: 'user',
                        parts: [
                          { text: summaryPrompt },
                          { inline_data: { mime_type: 'application/pdf', data: base64Pdf } }
                        ]
                      }
                    ],
                    generationConfig: {
                      temperature: 0.12,
                      maxOutputTokens: gemBudget,
                      thinkingConfig: { thinkingLevel: 'HIGH' }
                    }
                  })
                }
              );
              if (gemRes.ok) {
                const gemJson = await gemRes.json().catch(() => null);
                const finishReason = gemJson?.candidates?.[0]?.finishReason || '';
                const rawText = gemJson?.candidates?.[0]?.content?.parts?.[0]?.text || '';
                const match = rawText.match(/\{[\s\S]*\}/);
                if (match) {
                  try {
                    const parsed = JSON.parse(match[0]);
                    if (parsed && Array.isArray(parsed.keyTakeaways) && parsed.keyTakeaways.length > 0) {
                      if (!parsed.spokenScript) parsed.spokenScript = buildConcallSpokenScript(parsed);
                      summaryObj = parsed;
                      provider = 'gemini-3.8-flash';
                      break;
                    }
                  } catch (_) {
                    debugGemini = `Gemini JSON parse failed (${finishReason})`;
                  }
                } else {
                  debugGemini = `Gemini returned no JSON (${finishReason})`;
                }
                if (finishReason !== 'MAX_TOKENS') break;
              } else {
                debugGemini = `Gemini HTTP ${gemRes.status}`;
                break;
              }
            }
          } catch (gErr) {
            debugGemini = String((gErr && gErr.message) || gErr);
          }
        }

        // Automatic fallback: Cloudflare Workers AI (Llama 3.3 70B / 3.1 8B) if Gemini unavailable
        if (!summaryObj && env && env.AI && typeof env.AI.run === 'function') {
          try {
            const extractedText = await extractPdfTextInWorker(new Uint8Array(pdfBuf));
            extractedLen = extractedText ? extractedText.length : 0;
            if (extractedLen >= 1800) {
              let sourceForSynthesis = extractedText;
              let usedTwoPass = false;
              if (extractedLen > 30000) {
                const chunkTarget = Math.min(34000, Math.ceil(extractedLen / 3));
                const textChunks = [];
                for (let offset = 0; offset < extractedLen && textChunks.length < 3; offset += chunkTarget) {
                  textChunks.push(extractedText.slice(offset, offset + chunkTarget));
                }
                try {
                  const chunkNotes = await Promise.all(
                    textChunks.map(async (chunkStr, idx) => {
                      const mapRes = await env.AI.run('@cf/meta/llama-3.1-8b-instruct-fast', {
                        messages: [
                          {
                            role: 'system',
                            content:
                              'You are a strict financial analyst extracting raw facts from one section of an earnings call / presentation. List ONLY verbatim numbers (revenue, EBITDA, PAT, margins, YoY/QoQ %, capex, order book), management guidance, risks/headwinds, and analyst Q&A points. Never invent figures. Be concise and factual.'
                          },
                          {
                            role: 'user',
                            content: `Extract all key financial numbers, outlook, risks, and Q&A points from Section ${idx + 1} of ${textChunks.length} for ${companyName} (${symbol}, ${quarter}):\n\n${chunkStr}`
                          }
                        ],
                        temperature: 0.05,
                        max_tokens: 1100
                      });
                      const txt = mapRes && (mapRes.response || mapRes.text);
                      return typeof txt === 'string' && txt.trim() ? `--- SECTION ${idx + 1} NOTES ---\n${txt.trim()}` : '';
                    })
                  );
                  const mergedNotes = chunkNotes.filter(Boolean).join('\n\n');
                  if (mergedNotes.length >= 600) {
                    sourceForSynthesis = mergedNotes.slice(0, 32000);
                    usedTwoPass = true;
                  }
                } catch (_) {}
              }
              const midStart = Math.max(10000, Math.floor(extractedLen / 2) - 4000);
              const clipped = usedTwoPass
                ? sourceForSynthesis
                : (extractedLen > 30000
                  ? `${extractedText.slice(0, 10000)}\n...\n${extractedText.slice(midStart, midStart + 8000)}\n...\n${extractedText.slice(-12000)}`
                  : extractedText.slice(0, 30000));
              const baseCfTokens = extractedLen < 8000 ? 1400 : (extractedLen <= 20000 ? 2000 : 2500);
              const aiModels = ['@cf/meta/llama-3.3-70b-instruct-fp8-fast', '@cf/meta/llama-3.1-8b-instruct-fast'];
              for (const modelId of aiModels) {
                for (const tokenBudget of [baseCfTokens, Math.min(3400, baseCfTokens + 800)]) {
                  try {
                    const aiRes = await env.AI.run(modelId, {
                      messages: [
                        {
                          role: 'system',
                          content:
                            'You are a strict institutional equity analyst. ONLY report numbers, percentages, and guidance that appear verbatim in SOURCE DOCUMENT TEXT. Never guess or invent financial figures from memory. Output only valid JSON.'
                        },
                        { role: 'user', content: `${summaryPrompt}\n\nSOURCE DOCUMENT TEXT:\n${clipped}` }
                      ],
                      temperature: 0.05,
                      max_tokens: tokenBudget
                    });
                    const rawVal = aiRes && (aiRes.response !== undefined ? aiRes.response : aiRes.text);
                    let parsed = rawVal && typeof rawVal === 'object' ? rawVal : null;
                    const rawText = typeof rawVal === 'string' ? rawVal.trim() : '';
                    if (!parsed && rawText) {
                      const match = rawText.match(/\{[\s\S]*\}/);
                      if (match) parsed = JSON.parse(match[0]);
                    }
                    if (parsed && Array.isArray(parsed.keyTakeaways) && parsed.keyTakeaways.length > 0) {
                      if (!parsed.spokenScript) {
                        parsed.spokenScript = buildConcallSpokenScript(parsed);
                      }
                      summaryObj = parsed;
                      provider = `cloudflare-workers-ai (${modelId.split('/').pop()}${usedTwoPass ? '+2pass' : ''})`;
                      break;
                    }
                  } catch (mErr) {
                    debugCf = `${modelId}: ${String((mErr && mErr.message) || mErr)}`;
                  }
                }
                if (summaryObj) break;
              }
            } else {
              debugCf = `Extracted text too short (${extractedLen})`;
            }
          } catch (cfErr) {
            debugCf = String((cfErr && cfErr.message) || cfErr);
          }
        }

        if (!summaryObj) {
          return new Response(
            JSON.stringify({
              error: 'Unable to extract/summarize this PDF automatically; please open the Official PDF link.',
              pdfUrl,
              debug: { extractedLen, debugCf, debugGemini }
            }),
            { status: 502, headers: { ...headers, 'Content-Type': 'application/json' } }
          );
        }

        const result = {
          symbol,
          quarter,
          pdfUrl,
          provider,
          generatedAt: new Date().toISOString(),
          ...summaryObj
        };

        if (env && env.TTS_AUDIO_KV) {
          await env.TTS_AUDIO_KV.put(kvKey, JSON.stringify(result), { expirationTtl: 60 * 60 * 24 * 180 }).catch(() => {});
        }

        return new Response(JSON.stringify({ ...result, cached: false }), {
          status: 200,
          headers: { ...headers, 'Content-Type': 'application/json', 'X-Cache': 'MISS' }
        });
      } catch (err) {
        return new Response(JSON.stringify({ error: String((err && err.message) || err) }), {
          status: 500,
          headers: { ...headers, 'Content-Type': 'application/json' }
        });
      }
    }

    // -------------------------------------------------------------
    // BULK, BLOCK DEALS & INSIDER TRADING AI SUMMARY (/api/deals-summary)
    // -------------------------------------------------------------
    if (url.pathname === '/api/deals-summary') {
      if (request.method !== 'POST') {
        return new Response(JSON.stringify({ error: 'Method not allowed' }), {
          status: 405,
          headers: { ...headers, 'Content-Type': 'application/json' }
        });
      }
      try {
        const reqBody = await request.json().catch(() => null);
        const signals = reqBody && reqBody.signals ? reqBody.signals : null;
        const dealDate = String((reqBody && reqBody.dealDate) || (signals && signals.dealDate) || '').trim();
        const insiderDate = String((reqBody && reqBody.insiderDate) || (signals && signals.insiderDate) || dealDate).trim();
        const forceRefresh = Boolean(reqBody && reqBody.force === true);

        if (!dealDate || !signals || typeof signals !== 'object') {
          return new Response(JSON.stringify({ error: 'Missing dealDate or signals payload' }), {
            status: 400,
            headers: { ...headers, 'Content-Type': 'application/json' }
          });
        }

        const kvKey = `deals-ai:v6:${dealDate}:${insiderDate}`;
        if (!forceRefresh && env && env.TTS_AUDIO_KV) {
          const cached = await env.TTS_AUDIO_KV.get(kvKey, 'json').catch(() => null);
          if (cached && cached.headline && cached.spokenScript) {
            return new Response(JSON.stringify({ ...cached, cached: true }), {
              status: 200,
              headers: { ...headers, 'Content-Type': 'application/json', 'X-Cache': 'HIT' }
            });
          }
        }

        const totals = signals.totals || {};
        const enrichDelivery = (arr, delivMap) =>
          (arr || []).slice(0, 6).map((item) => {
            const sym = item && item.symbol ? String(item.symbol).trim().toUpperCase() : '';
            const dInfo = sym && delivMap.get(sym);
            return dInfo ? { ...item, eodDeliveryPct: dInfo.deliveryPct, deliveryAvg5d: dInfo.deliveryAvg5d } : item;
          });

        // Enrich top accumulation/distribution symbols with EOD Delivery % from screener-index.js
        const delivMap = new Map();
        try {
          const targetSyms = Array.from(new Set(
            [...(signals.topAccumulation || []).slice(0, 6), ...(signals.topDistribution || []).slice(0, 6)]
              .map((x) => x && x.symbol ? String(x.symbol).trim().toUpperCase() : '')
              .filter(Boolean)
          ));
          if (targetSyms.length > 0) {
            const idxRes = await fetch('https://stocks360.in/js/screener-index.js', {
              cf: { cacheTtl: 3600, cacheEverything: true }
            }).catch(() => null);
            if (idxRes && idxRes.ok) {
              const idxText = await idxRes.text();
              targetSyms.forEach((sym) => {
                const pos = idxText.indexOf(`"symbol":"${sym}"`);
                if (pos !== -1) {
                  const slice = idxText.slice(pos, pos + 2200);
                  const dMatch = slice.match(/"deliveryPct":([0-9.]+)/);
                  const avgMatch = slice.match(/"deliveryAvg5d":([0-9.]+)/);
                  if (dMatch) {
                    delivMap.set(sym, {
                      deliveryPct: Number(dMatch[1]),
                      deliveryAvg5d: avgMatch ? Number(avgMatch[1]) : null
                    });
                  }
                }
              });
            }
          }
        } catch (_) {}

        const compactMetrics = {
          dealDate,
          insiderDate,
          totals,
          topAccumulation: enrichDelivery(signals.topAccumulation, delivMap),
          topDistribution: enrichDelivery(signals.topDistribution, delivMap),
          insiderBuys: (signals.insiderBuys || []).slice(0, 6),
          insiderSells: (signals.insiderSells || []).slice(0, 5),
          crossSignalOverlaps: (signals.crossSignalOverlaps || []).slice(0, 5),
          churnWatch: (signals.churnWatch || []).slice(0, 5)
        };

        // Step 1: Optional Google Search Grounding (Gemini) for verified news catalysts behind top symbols
        const candidateSymbolSet = new Set();
        [
          ...(signals.topAccumulation || []).slice(0, 3),
          ...(signals.topDistribution || []).slice(0, 3),
          ...(signals.insiderBuys || []).slice(0, 2),
          ...(signals.insiderSells || []).slice(0, 2)
        ].forEach((item) => {
          const sym = item && item.symbol ? String(item.symbol).trim().toUpperCase() : '';
          if (sym) candidateSymbolSet.add(sym);
        });
        const candidateSymbols = Array.from(candidateSymbolSet).slice(0, 8);
        let verifiedNewsBySymbol = {};
        let newsSearchQueries = [];

        if (env && env.GEMINI_API_KEY && candidateSymbols.length > 0) {
          try {
            const gUrl = `https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash-lite:generateContent?key=${encodeURIComponent(env.GEMINI_API_KEY.trim())}`;
            const newsPrompt =
              `Check verified Indian financial news and NSE corporate filings on or around ${dealDate} (and ${insiderDate}) for ONLY these NSE symbols: ${candidateSymbols.join(', ')}.\n` +
              `Return ONLY valid JSON (no markdown fences) in this exact format:\n` +
              `{"newsBySymbol": {"SYMBOL": "1 crisp factual sentence on the verified news/corporate catalyst behind the deal or stock move"}}\n` +
              `STRICT RULES:\n` +
              `1. Include a symbol ONLY if there is a strong, verified news/corporate/deal catalyst (such as PE/promoter stake sale, block deal/OFS/QIP, order win, earnings, M&A, regulatory/USFDA action, or brokerage action).\n` +
              `2. If there is NO verified news for a symbol, OMIT that symbol completely (never write "no news found", never mention technical moves, never guess).\n` +
              `3. NEVER include external website names, URLs, citation brackets, or investment advice.`;

            const gRes = await fetch(gUrl, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                contents: [{ role: 'user', parts: [{ text: newsPrompt }] }],
                tools: [{ google_search: {} }],
                generationConfig: {
                  temperature: 0.1,
                  maxOutputTokens: 1100,
                  thinkingConfig: { thinkingLevel: 'LOW' }
                }
              })
            });
            if (gRes.ok) {
              const gData = await gRes.json();
              const gParts = gData && gData.candidates && gData.candidates[0] && gData.candidates[0].content && gData.candidates[0].content.parts;
              const gTxt = Array.isArray(gParts)
                ? gParts.map((p) => (p && p.text ? p.text : '')).join('\n').replace(/\[(?:\d+(?:\s*,\s*\d+)*)\]/g, '').replace(/https?:\/\/\S+/gi, '').trim()
                : '';
              const jsonMatch = gTxt.match(/\{[\s\S]*\}/);
              if (jsonMatch) {
                const parsedNews = JSON.parse(jsonMatch[0]);
                if (parsedNews && parsedNews.newsBySymbol && typeof parsedNews.newsBySymbol === 'object') {
                  Object.entries(parsedNews.newsBySymbol).forEach(([sym, note]) => {
                    const cleanSym = String(sym || '').trim().toUpperCase();
                    const cleanNote = String(note || '').trim();
                    if (
                      candidateSymbolSet.has(cleanSym) &&
                      cleanNote.length >= 15 &&
                      !/no (?:verified )?(?:news|catalyst|announcement)|nothing (?:found|reported)/i.test(cleanNote)
                    ) {
                      verifiedNewsBySymbol[cleanSym] = cleanNote;
                    }
                  });
                }
              }
              const gQueries = gData && gData.candidates && gData.candidates[0] && gData.candidates[0].groundingMetadata && gData.candidates[0].groundingMetadata.webSearchQueries;
              if (Array.isArray(gQueries)) newsSearchQueries = gQueries.slice(0, 6);
            }
          } catch (_) {}
        }

        const hasVerifiedNews = Object.keys(verifiedNewsBySymbol).length > 0;
        const dealsStyleAngles = [
          'Lead with institutional vs. non-institutional positioning and marquee fund participation, varying sentence openings naturally across stocks.',
          'Lead with the magnitude of net capital deployment and price-level execution, varying sentence structure across each company.',
          'Lead with concentration of one-sided accumulation/distribution and multi-day persistence, avoiding repetitive verb templates like "witnessed" or "saw".'
        ];
        const dealsDaySeed = Array.from(String(dealDate || '')).reduce((a, ch) => a + ch.charCodeAt(0), 0);
        const dealsStyleHint = dealsStyleAngles[dealsDaySeed % dealsStyleAngles.length];
        const dealsPrompt =
          `Write an analytical, publication-grade summary of official NSE Bulk/Block Deals (${dealDate}) and SEBI PIT Insider Trading (${insiderDate}) activity using ONLY the VERIFIED FLOW METRICS${hasVerifiedNews ? ' and VERIFIED NEWS CATALYSTS' : ''} below. ` +
          `Each stock in topAccumulation/topDistribution has a bucket ("PURE_BUY" = only buying, "NET_BUY" = high net buying, "PURE_SELL" = only selling, "NET_SELL" = high net selling), exact ₹ Cr, avg price, buyers/sellers, and eodDeliveryPct (when available). ` +
          `Editorial style for today: ${dealsStyleHint} Write cohesive, readable analytical paragraphs (NOT bullet fragments) and vary your sentence openings naturally across stocks and days—never repeat identical boilerplate templates. ` +
          `${hasVerifiedNews ? 'If VERIFIED NEWS CATALYSTS has an entry for a stock, weave that verified reason briefly into the paragraph. If a stock has NO entry in VERIFIED NEWS CATALYSTS, do NOT mention anything about news—just show the deterministic figures (and eodDeliveryPct if present). ' : ''}` +
          `Never invent numbers, client names, news reasons, or recommendations. Return ONLY valid JSON (no markdown fences) with these exact keys:\n` +
          `{\n` +
          `  "headline": "1 crisp executive sentence summarizing the day's institutional & insider flow",\n` +
          `  "buyingAnalysis": "One cohesive 3-5 sentence analytical paragraph on Only Buying (PURE_BUY) and High Net Buying (NET_BUY) stocks with exact ₹ Cr, avg price, marquee fund/institutional buyers, any repeatBuyDays > 0, eodDeliveryPct if available, and verified news if any",\n` +
          `  "sellingAnalysis": "One cohesive 3-4 sentence analytical paragraph on Only Selling (PURE_SELL) and High Net Selling (NET_SELL) stocks with exact ₹ Cr, key sellers/absorbers, eodDeliveryPct if available, and verified news if any",\n` +
          `  "insiderAnalysis": "One cohesive 3-4 sentence analytical paragraph on open-market Promoter/Director buys and sells (note postPct shareholding % if present and non-market ESOP/transfer count if relevant)",\n` +
          `  "overlapsAndChurnAnalysis": "One cohesive 2-4 sentence analytical paragraph highlighting any Bulk+Insider crossSignalOverlaps and high-turnover prop-desk/same-day CHURN stocks (describe heavy two-way buying and selling turnover with minimal net change in plain language; never mention absorption ratio)"\n` +
          `}`;

        const joinDealsText = (val) => Array.isArray(val) ? val.join('. ') : String(val || '').trim();
        const buildDealsSpokenScript = (parsed) => {
          const buyTxt = joinDealsText(parsed.buyingAnalysis || parsed.buyingHighlights);
          const sellTxt = joinDealsText(parsed.sellingAnalysis || parsed.sellingHighlights);
          const insTxt = joinDealsText(parsed.insiderAnalysis || parsed.insiderHighlights);
          const ovTxt = joinDealsText(parsed.overlapsAndChurnAnalysis || parsed.overlapsAndChurn);
          const parts = [
            `NSE Bulk, Block Deals and Insider Trading summary for ${dealDate}.`,
            parsed.headline || '',
            buyTxt ? `Institutional buying analysis: ${buyTxt}` : '',
            sellTxt ? `Institutional selling analysis: ${sellTxt}` : '',
            insTxt ? `Insider trading analysis: ${insTxt}` : '',
            ovTxt ? `Overlaps and churn watch: ${ovTxt}` : ''
          ];
          return parts.filter(Boolean).join(' ').replace(/\s+/g, ' ').trim();
        };

        let summaryObj = null;
        let provider = '';
        let debugDeals = [];

        // Primary: Gemini with HIGH thinking for institutional Bulk/Block/Insider flow analysis
        if (env && env.GEMINI_API_KEY) {
          for (const gModel of ['gemini-3.8-flash', 'gemini-3.5-flash-lite']) {
            try {
              const gUrl = `https://generativelanguage.googleapis.com/v1beta/models/${gModel}:generateContent?key=${encodeURIComponent(env.GEMINI_API_KEY.trim())}`;
              const gRes = await fetch(gUrl, {
                method: 'POST',
                headers: {
                  'Content-Type': 'application/json',
                  Referer: 'https://stocks360.in/'
                },
                body: JSON.stringify({
                  systemInstruction: {
                    parts: [{ text: 'You are a strict Indian institutional equity flow analyst at Stocks 360 AI. Report ONLY verified figures and entity names from VERIFIED FLOW METRICS. Never give buy/sell/hold advice or price targets. Output ONLY valid JSON.' }]
                  },
                  contents: [{
                    role: 'user',
                    parts: [{
                      text: `${dealsPrompt}\n\nVERIFIED FLOW METRICS:\n${JSON.stringify(compactMetrics)}` +
                        (hasVerifiedNews ? `\n\nVERIFIED NEWS CATALYSTS:\n${JSON.stringify(verifiedNewsBySymbol)}` : '')
                    }]
                  }],
                  generationConfig: {
                    temperature: 0.2,
                    maxOutputTokens: 4500,
                    thinkingConfig: { thinkingLevel: gModel === 'gemini-3.8-flash' ? 'HIGH' : 'LOW' }
                  }
                })
              });
              if (gRes.ok) {
                const gData = await gRes.json();
                const finishReason = gData?.candidates?.[0]?.finishReason || '';
                const gTxt = (gData?.candidates?.[0]?.content?.parts || []).map((p) => p?.text || '').join('\n').trim();
                const match = gTxt.match(/\{[\s\S]*\}/);
                if (match) {
                  const parsed = JSON.parse(match[0]);
                  if (parsed && parsed.headline && (parsed.buyingAnalysis || Array.isArray(parsed.buyingHighlights))) {
                    parsed.spokenScript = parsed.spokenScript || buildDealsSpokenScript(parsed);
                    summaryObj = parsed;
                    provider = gModel;
                    break;
                  }
                  debugDeals.push(`${gModel}: invalid-shape (${finishReason}) keys=${Object.keys(parsed || {}).join(',')}`);
                } else {
                  debugDeals.push(`${gModel}: no-json (${finishReason})`);
                }
              } else {
                debugDeals.push(`${gModel}: HTTP ${gRes.status}`);
              }
            } catch (gErr) {
              debugDeals.push(`${gModel}: ${String((gErr && gErr.message) || gErr).slice(0, 120)}`);
            }
          }
        }

        // Fallback to Cloudflare Workers AI if Gemini is unavailable
        if (!summaryObj && env && env.AI && typeof env.AI.run === 'function') {
          const aiModels = ['@cf/meta/llama-3.3-70b-instruct-fp8-fast', '@cf/meta/llama-3.1-8b-instruct-fast'];
          for (const modelId of aiModels) {
            try {
              const aiRes = await env.AI.run(modelId, {
                messages: [
                  {
                    role: 'system',
                    content:
                      'You are a strict Indian institutional equity flow analyst at Stocks 360 AI. Report ONLY verified figures and entity names from VERIFIED FLOW METRICS. Never give buy/sell/hold advice or price targets. Output ONLY valid JSON.'
                  },
                  {
                    role: 'user',
                    content:
                      `${dealsPrompt}\n\nVERIFIED FLOW METRICS:\n${JSON.stringify(compactMetrics)}` +
                      (hasVerifiedNews ? `\n\nVERIFIED NEWS CATALYSTS:\n${JSON.stringify(verifiedNewsBySymbol)}` : '')
                  }
                ],
                temperature: 0.3,
                max_tokens: 2000
              });
              const rawVal = aiRes && (aiRes.response !== undefined ? aiRes.response : aiRes.text);
              let parsed = rawVal && typeof rawVal === 'object' ? rawVal : null;
              const rawText = typeof rawVal === 'string' ? rawVal.trim() : '';
              if (!parsed && rawText) {
                const match = rawText.match(/\{[\s\S]*\}/);
                if (match) parsed = JSON.parse(match[0]);
              }
              if (parsed && parsed.headline && (parsed.buyingAnalysis || Array.isArray(parsed.buyingHighlights))) {
                parsed.spokenScript = parsed.spokenScript || buildDealsSpokenScript(parsed);
                summaryObj = parsed;
                provider = `cloudflare-workers-ai (${modelId.split('/').pop()})`;
                break;
              }
              debugDeals.push(`${modelId}: invalid-shape`);
            } catch (cfErr) {
              debugDeals.push(`${modelId}: ${String((cfErr && cfErr.message) || cfErr).slice(0, 120)}`);
            }
          }
        }

        if (!summaryObj) {
          return new Response(JSON.stringify({ error: 'Unable to generate deals AI summary right now.', debug: debugDeals }), {
            status: 502,
            headers: { ...headers, 'Content-Type': 'application/json' }
          });
        }

        const result = {
          dealDate,
          insiderDate,
          totals,
          provider,
          newsGroundedCount: Object.keys(verifiedNewsBySymbol).length,
          newsSearchQueries,
          generatedAt: new Date().toISOString(),
          ...summaryObj
        };

        if (env && env.TTS_AUDIO_KV) {
          await env.TTS_AUDIO_KV.put(kvKey, JSON.stringify(result), { expirationTtl: 60 * 60 * 24 * 14 }).catch(() => {});
        }

        let telegramSent = false;
        let telegramSkippedReason = null;
        if (reqBody && reqBody.notifyTelegram === true && env && env.TELEGRAM_BOT_TOKEN && env.TTS_AUDIO_KV) {
          try {
            const sentKey = `tg:deals:sent:${dealDate}`;
            const alreadySent = await env.TTS_AUDIO_KV.get(sentKey);
            if (alreadySent) {
              telegramSkippedReason = 'already_sent';
            } else {
              let adminChatId = await env.TTS_AUDIO_KV.get('tg:admin:chat');
              if (!adminChatId) {
                const listed = await env.TTS_AUDIO_KV.list({ prefix: 'tg:user:', limit: 50 });
                for (const k of (listed && listed.keys ? listed.keys : [])) {
                  const raw = await env.TTS_AUDIO_KV.get(k.name);
                  if (!raw) continue;
                  try {
                    const info = JSON.parse(raw);
                    if (info && String(info.email || '').toLowerCase() === 'gowrishankar7778@gmail.com' && info.chatId) {
                      adminChatId = info.chatId;
                      await env.TTS_AUDIO_KV.put('tg:admin:chat', String(adminChatId));
                      break;
                    }
                  } catch (_) {}
                }
              }
              if (!adminChatId) {
                telegramSkippedReason = 'no_admin_chat';
              } else {
                const trimBullet = (prefix, val) => {
                  const rawStr = Array.isArray(val) ? val.join(' ') : String(val || '');
                  const clean = rawStr.replace(/\s+/g, ' ').trim();
                  if (!clean) return '';
                  const capped = clean.length > 175 ? clean.slice(0, 172).replace(/\s+\S*$/, '') + '...' : clean;
                  return `• ${prefix}: ${capped}`;
                };
                const bullets = [
                  trimBullet('Buying', summaryObj.buyingAnalysis || summaryObj.buyingHighlights),
                  trimBullet('Selling', summaryObj.sellingAnalysis || summaryObj.sellingHighlights),
                  trimBullet('Insiders', summaryObj.insiderAnalysis || summaryObj.insiderHighlights),
                  trimBullet('Overlaps & Churn', summaryObj.overlapsAndChurnAnalysis || summaryObj.overlapsAndChurn)
                ].filter(Boolean);

                const lines = [
                  `Stocks 360 AI — Daily Deals & Insider Summary (${dealDate})`,
                  summaryObj.headline ? `\n${String(summaryObj.headline).trim()}` : '',
                  bullets.length ? `\nKey Highlights:\n${bullets.join('\n')}` : '',
                  `\nRead full Bulk/Block Deals & Insider flow on Stocks 360:\nhttps://stocks360.web.app/deals.html?summary=1#deals-ai-summary-card`
                ].filter(Boolean);

                const tgResp = await fetch(`https://api.telegram.org/bot${env.TELEGRAM_BOT_TOKEN.trim()}/sendMessage`, {
                  method: 'POST',
                  headers: { 'Content-Type': 'application/json' },
                  body: JSON.stringify({
                    chat_id: adminChatId,
                    text: lines.join('\n'),
                    disable_web_page_preview: true
                  })
                });
                const tgData = await tgResp.json().catch(() => ({}));
                if (tgResp.ok && tgData && tgData.ok) {
                  await env.TTS_AUDIO_KV.put(sentKey, new Date().toISOString(), { expirationTtl: 60 * 60 * 24 * 7 }).catch(() => {});
                  telegramSent = true;
                } else {
                  telegramSkippedReason = `tg_error_${tgResp.status}`;
                }
              }
            }
          } catch (_) {
            telegramSkippedReason = 'exception';
          }
        }

        return new Response(JSON.stringify({ ...result, cached: false, telegramSent, telegramSkippedReason }), {
          status: 200,
          headers: { ...headers, 'Content-Type': 'application/json', 'X-Cache': 'MISS' }
        });
      } catch (err) {
        return new Response(JSON.stringify({ error: String((err && err.message) || err) }), {
          status: 500,
          headers: { ...headers, 'Content-Type': 'application/json' }
        });
      }
    }

    // Shared deterministic IPO math helper for /api/ipo-deep-summary and /api/ipo-summary
    function parseIpoBandPrices(txt) {
      const nums = String(txt || '').match(/\d+(?:\.\d+)?/g);
      if (!nums || nums.length === 0) return { lower: null, upper: null };
      const vals = nums.map(Number).filter((n) => Number.isFinite(n) && n > 0);
      if (vals.length === 0) return { lower: null, upper: null };
      return { lower: Math.min(...vals), upper: Math.max(...vals) };
    }

    function enrichIpoItemDeterministic(item) {
      if (!item || typeof item !== 'object') return item;
      const out = { ...item };
      const band = parseIpoBandPrices(out.issuePrice);
      const upper = Number(out.upperPrice) > 0 ? Number(out.upperPrice) : band.upper;
      if (upper && !out.upperPrice) out.upperPrice = upper;
      if (band.lower && !out.lowerPrice) out.lowerPrice = band.lower;
      if (!out.issueSizeCr && Number(out.issueShares) > 0 && upper > 0) {
        out.issueSizeCr = Number(((Number(out.issueShares) * upper) / 1e7).toFixed(2));
      }
      const structTxt = String(out.issueStructure || (out.research && out.research.issueStructure) || '');
      const parsePartCr = (segment) => {
        if (!segment) return null;
        const rsMil = segment.match(/Rs\.?\s*([\d,]+(?:\.\d+)?)\s*(million|mn|crore|cr|lakh|lakhs)/i);
        if (rsMil) {
          const val = Number(rsMil[1].replace(/,/g, ''));
          const unit = rsMil[2].toLowerCase();
          if (Number.isFinite(val) && val > 0) {
            if (unit.startsWith('mil') || unit === 'mn') return Number((val / 10).toFixed(2));
            if (unit.startsWith('lakh')) return Number((val / 100).toFixed(2));
            return Number(val.toFixed(2));
          }
        }
        const shMatch = segment.match(/([\d,]+)\s*(?:equity\s*)?shares/i);
        if (shMatch && upper > 0) {
          const shares = Number(shMatch[1].replace(/,/g, ''));
          if (Number.isFinite(shares) && shares > 0) {
            return Number(((shares * upper) / 1e7).toFixed(2));
          }
        }
        return null;
      };
      if (structTxt) {
        const freshSeg = (structTxt.match(/Fresh\s*issue[^;()]*?(?:\d[\d,.]*)\s*(?:million|mn|crore|cr|lakh|lakhs|(?:equity\s*)?shares)/i) || [])[0] || '';
        const ofsSeg = (structTxt.match(/Offer\s*for\s*sale[^;()]*?(?:\d[\d,.]*)\s*(?:million|mn|crore|cr|lakh|lakhs|(?:equity\s*)?shares)/i) || [])[0] || '';
        const anchorSeg = (structTxt.match(/Anchor[^;()]*?(?:\d[\d,.]*)\s*(?:million|mn|crore|cr|lakh|lakhs|(?:equity\s*)?shares)/i) || [])[0] || '';
        const freshCr = parsePartCr(freshSeg);
        const ofsCr = parsePartCr(ofsSeg);
        const anchorCr = parsePartCr(anchorSeg);
        if (freshCr !== null) out.freshIssueCr = freshCr;
        if (ofsCr !== null) out.ofsCr = ofsCr;
        if (anchorCr !== null) out.anchorCr = anchorCr;
        if (freshCr !== null || ofsCr !== null) {
          const gross = Number(((freshCr || 0) + (ofsCr || 0)).toFixed(2));
          if (gross > 0) {
            out.grossIssueSizeCr = gross;
            if (freshCr !== null) out.freshIssuePct = Number(((freshCr / gross) * 100).toFixed(1));
            if (ofsCr !== null) out.ofsPct = Number(((ofsCr / gross) * 100).toFixed(1));
            if (out.issueSizeCr && Math.abs(gross - out.issueSizeCr) > Math.max(5, gross * 0.08)) {
              out.issueSizeCr = gross;
              out.issueSizeNote = 'Gross issue size (Fresh + OFS, including anchor portion)';
            }
          }
        }
      }
      if (!out.lotSize && out.research && Number(out.research.lotSize) > 0) {
        out.lotSize = Number(out.research.lotSize);
      }
      if (!out.minInvestment && Number(out.lotSize) > 0 && upper > 0) {
        out.minInvestment = Math.round(Number(out.lotSize) * upper);
      }
      if (Number(out.sharesBid) > 0 && upper > 0) {
        out.totalBidAmountCr = Number(((Number(out.sharesBid) * upper) / 1e7).toFixed(2));
      }
      if (Number(out.totalSubscriptionTimes) > 0 && out.qibTimes === 0) out.qibTimes = null;
      if (Number(out.totalSubscriptionTimes) > 0 && out.niiTimes === 0) out.niiTimes = null;
      return out;
    }

    // -------------------------------------------------------------
    // DEDICATED PRE-OPEN DEEP IPO AI SUMMARY (/api/ipo-deep-summary)
    // -------------------------------------------------------------
    if (url.pathname === '/api/ipo-deep-summary') {
      if (request.method === 'GET') {
        const sym = String(url.searchParams.get('symbol') || '').trim().toUpperCase();
        if (!sym) {
          return new Response(JSON.stringify({ error: 'Missing symbol parameter' }), {
            status: 400,
            headers: { ...headers, 'Content-Type': 'application/json' }
          });
        }
        const kvKey = `ipo-deep:v2:${sym}`;
        const cached = env && env.TTS_AUDIO_KV
          ? await env.TTS_AUDIO_KV.get(kvKey, 'json').catch(() => null)
          : null;
        if (!cached) {
          return new Response(JSON.stringify({ error: 'Deep IPO summary not generated yet', symbol: sym }), {
            status: 404,
            headers: { ...headers, 'Content-Type': 'application/json' }
          });
        }
        return new Response(JSON.stringify({ ...cached, cached: true }), {
          status: 200,
          headers: { ...headers, 'Content-Type': 'application/json', 'X-Cache': 'HIT' }
        });
      }

      if (request.method !== 'POST') {
        return new Response(JSON.stringify({ error: 'Method not allowed' }), {
          status: 405,
          headers: { ...headers, 'Content-Type': 'application/json' }
        });
      }

      try {
        const reqBody = await request.json().catch(() => null);
        const ipo = reqBody && reqBody.ipo && typeof reqBody.ipo === 'object' ? reqBody.ipo : null;
        const sym = String((reqBody && reqBody.symbol) || (ipo && ipo.symbol) || '').trim().toUpperCase();
        const forceRefresh = Boolean(reqBody && reqBody.force === true);
        if (!sym || !ipo) {
          return new Response(JSON.stringify({ error: 'Missing symbol or ipo payload' }), {
            status: 400,
            headers: { ...headers, 'Content-Type': 'application/json' }
          });
        }

        const kvKey = `ipo-deep:v2:${sym}`;
        if (!forceRefresh && env && env.TTS_AUDIO_KV) {
          const cached = await env.TTS_AUDIO_KV.get(kvKey, 'json').catch(() => null);
          if (cached && cached.headline && cached.businessOverview) {
            return new Response(JSON.stringify({ ...cached, cached: true }), {
              status: 200,
              headers: { ...headers, 'Content-Type': 'application/json', 'X-Cache': 'HIT' }
            });
          }
        }

        if (!env || !env.GEMINI_API_KEY) {
          return new Response(JSON.stringify({ error: 'GEMINI_API_KEY is not configured' }), {
            status: 500,
            headers: { ...headers, 'Content-Type': 'application/json' }
          });
        }

        const enrichedIpo = enrichIpoItemDeterministic(ipo);
        const companyName = String(enrichedIpo.companyName || sym).trim();
        const deepPrompt =
          `Prepare an institutional-grade pre-open Deep IPO Research Summary for ${companyName} (${sym}).\n` +
          `Use the VERIFIED IPO FACTS below AND Google Search (NSE/SEBI RHP disclosures, Basis of Issue Price, financial media) for verified RHP financials, Objects of the Issue, promoter/anchor details, and listed peer valuation.\n` +
          `Return ONLY valid JSON (no markdown fences) with these exact keys:\n` +
          `{\n` +
          `  "headline": "1 crisp executive sentence summarizing the IPO, board, size, and core business",\n` +
          `  "businessOverview": "2-4 sentences on core products/services, customers, manufacturing/operations footprint, and industry positioning",\n` +
          `  "financialSnapshot": "2-4 sentences on verified RHP Revenue, EBITDA/OPM, PAT, ROE/ROCE, and debt profile across FY24-FY26 (state 'Not disclosed in verified sources' for any missing figure — never guess)",\n` +
          `  "issueDetails": "2-3 sentences on Fresh Issue vs OFS split (with % split if provided), Objects of the Issue / use of proceeds, lot size, minimum retail investment, lead managers, and anchor update if available",\n` +
          `  "peerValuation": "1-3 sentences on P/E at upper price band and comparison against listed Indian peers if verified",\n` +
          `  "strengths": ["3 to 4 concise factual strengths backed by RHP/business data"],\n` +
          `  "risks": ["3 to 4 concise factual key risks (e.g. client concentration, working capital, debt, regulatory, OFS overhang)"],\n` +
          `  "bullets": ["3 to 4 crisp one-line key takeaways suitable for a quick mobile alert"]\n` +
          `}\n` +
          `STRICT RULES:\n` +
          `1. NEVER mention Grey Market Premium (GMP), unofficial premiums, or listing price predictions.\n` +
          `2. NEVER give subscribe/avoid/apply investment advice.\n` +
          `3. NEVER invent numbers or copy website URLs/citations.\n` +
          `4. CRITICAL MATH RULE: Use the pre-computed ₹ Cr fields (issueSizeCr / grossIssueSizeCr, freshIssueCr, ofsCr, freshIssuePct, ofsPct, minInvestment) so Fresh + OFS reconciles cleanly with Total Issue Size.\n\n` +
          `VERIFIED IPO FACTS:\n${JSON.stringify(enrichedIpo)}`;

        let deepObj = null;
        let provider = '';
        let searchQueries = [];

        for (const gModel of ['gemini-3.5-flash-lite']) {
          try {
            const gUrl = `https://generativelanguage.googleapis.com/v1beta/models/${gModel}:generateContent?key=${encodeURIComponent(env.GEMINI_API_KEY.trim())}`;
            const gRes = await fetch(gUrl, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json', Referer: 'https://stocks360.in/' },
              body: JSON.stringify({
                systemInstruction: {
                  parts: [{ text: 'You are an institutional Indian primary-market equity research analyst at Stocks 360 AI. Report ONLY verified RHP and NSE/SEBI facts. Never mention GMP or give apply/avoid advice. Output ONLY valid JSON.' }]
                },
                contents: [{ role: 'user', parts: [{ text: deepPrompt }] }],
                tools: [{ google_search: {} }],
                generationConfig: {
                  temperature: 0.15,
                  maxOutputTokens: 4500,
                  thinkingConfig: { thinkingLevel: 'HIGH' }
                }
              })
            });
            if (gRes.ok) {
              const gData = await gRes.json();
              const gParts = gData?.candidates?.[0]?.content?.parts || [];
              const gTxt = gParts
                .map((p) => (p && p.text ? p.text : ''))
                .join('\n')
                .replace(/\[(?:\d+(?:\s*,\s*\d+)*)\]/g, '')
                .replace(/https?:\/\/\S+/gi, '')
                .trim();
              const match = gTxt.match(/\{[\s\S]*\}/);
              if (match) {
                const parsed = JSON.parse(match[0]);
                if (parsed && parsed.headline && parsed.businessOverview) {
                  deepObj = parsed;
                  provider = gModel;
                  const gQueries = gData?.candidates?.[0]?.groundingMetadata?.webSearchQueries;
                  if (Array.isArray(gQueries)) searchQueries = gQueries.slice(0, 8);
                  break;
                }
              }
            }
          } catch (_) {}
        }

        if (!deepObj) {
          return new Response(JSON.stringify({ error: 'Unable to generate Deep IPO summary right now.' }), {
            status: 502,
            headers: { ...headers, 'Content-Type': 'application/json' }
          });
        }

        const cleanJoin = (arr) =>
          (Array.isArray(arr) ? arr : [])
            .map((s) => String(s || '').trim().replace(/\.+$/, ''))
            .filter(Boolean)
            .join('. ');
        const spokenParts = [
          `Deep IPO research summary for ${companyName}.`,
          deepObj.headline || '',
          deepObj.businessOverview || '',
          deepObj.financialSnapshot || '',
          deepObj.issueDetails || '',
          deepObj.peerValuation || '',
          Array.isArray(deepObj.strengths) && deepObj.strengths.length ? `Key strengths: ${cleanJoin(deepObj.strengths)}.` : '',
          Array.isArray(deepObj.risks) && deepObj.risks.length ? `Key risks: ${cleanJoin(deepObj.risks)}.` : ''
        ];
        const spokenScript = spokenParts.filter(Boolean).join(' ').replace(/\s+/g, ' ').trim();

        const result = {
          symbol: sym,
          companyName,
          board: enrichedIpo.board || enrichedIpo.series || '',
          issueStartDate: enrichedIpo.issueStartDate || '',
          issueEndDate: enrichedIpo.issueEndDate || '',
          issuePrice: enrichedIpo.issuePrice || '',
          issueSizeCr: enrichedIpo.issueSizeCr || null,
          freshIssueCr: enrichedIpo.freshIssueCr ?? null,
          ofsCr: enrichedIpo.ofsCr ?? null,
          freshIssuePct: enrichedIpo.freshIssuePct ?? null,
          ofsPct: enrichedIpo.ofsPct ?? null,
          lotSize: enrichedIpo.lotSize || null,
          minInvestment: enrichedIpo.minInvestment || null,
          provider,
          searchQueries,
          generatedAt: new Date().toISOString(),
          ...deepObj,
          spokenScript
        };

        if (env && env.TTS_AUDIO_KV) {
          await env.TTS_AUDIO_KV.put(kvKey, JSON.stringify(result)).catch(() => {});
        }

        return new Response(JSON.stringify({ ...result, cached: false }), {
          status: 200,
          headers: { ...headers, 'Content-Type': 'application/json', 'X-Cache': 'MISS' }
        });
      } catch (err) {
        return new Response(JSON.stringify({ error: String((err && err.message) || err) }), {
          status: 500,
          headers: { ...headers, 'Content-Type': 'application/json' }
        });
      }
    }

    // -------------------------------------------------------------
    // MUTUAL FUND DEEP AI RESEARCH SUMMARY (/api/mf-deep-summary)
    // 1-day IST KV cache: repeat views on the same day are free;
    // next IST day triggers a fresh live Google Search Grounding run.
    // -------------------------------------------------------------
    if (url.pathname === '/api/mf-deep-summary') {
      const istDateKey = new Date(Date.now() + 19800000).toISOString().slice(0, 10);

      if (request.method === 'GET') {
        const code = String(url.searchParams.get('schemeCode') || '').trim();
        if (!code) {
          return new Response(JSON.stringify({ error: 'Missing schemeCode parameter' }), {
            status: 400,
            headers: { ...headers, 'Content-Type': 'application/json' }
          });
        }
        const kvKey = `mf-deep:v2:${code}:${istDateKey}`;
        const cached = env && env.TTS_AUDIO_KV
          ? await env.TTS_AUDIO_KV.get(kvKey, 'json').catch(() => null)
          : null;
        if (!cached) {
          return new Response(JSON.stringify({ error: 'MF summary not generated today', schemeCode: code, istDateKey }), {
            status: 404,
            headers: { ...headers, 'Content-Type': 'application/json' }
          });
        }
        return new Response(JSON.stringify({ ...cached, cached: true }), {
          status: 200,
          headers: { ...headers, 'Content-Type': 'application/json', 'X-Cache': 'HIT' }
        });
      }

      if (request.method !== 'POST') {
        return new Response(JSON.stringify({ error: 'Method not allowed' }), {
          status: 405,
          headers: { ...headers, 'Content-Type': 'application/json' }
        });
      }

      try {
        const reqBody = await request.json().catch(() => null);
        const schemeCode = String((reqBody && reqBody.schemeCode) || '').trim();
        const schemeName = String((reqBody && reqBody.schemeName) || '').trim();
        const fundHouse = String((reqBody && reqBody.fundHouse) || '').trim();
        const category = String((reqBody && reqBody.category) || '').trim();
        const planName = String((reqBody && reqBody.planName) || '').trim();
        const deterministicMetrics = (reqBody && reqBody.deterministicMetrics && typeof reqBody.deterministicMetrics === 'object')
          ? reqBody.deterministicMetrics
          : {};
        const forceRefresh = Boolean(reqBody && reqBody.force === true);

        if (!schemeCode || !schemeName) {
          return new Response(JSON.stringify({ error: 'Missing schemeCode or schemeName' }), {
            status: 400,
            headers: { ...headers, 'Content-Type': 'application/json' }
          });
        }

        const kvKey = `mf-deep:v2:${schemeCode}:${istDateKey}`;
        if (!forceRefresh && env && env.TTS_AUDIO_KV) {
          const cached = await env.TTS_AUDIO_KV.get(kvKey, 'json').catch(() => null);
          if (cached && cached.headline && cached.executiveSummary) {
            return new Response(JSON.stringify({ ...cached, cached: true }), {
              status: 200,
              headers: { ...headers, 'Content-Type': 'application/json', 'X-Cache': 'HIT' }
            });
          }
        }

        if (!env || !env.GEMINI_API_KEY) {
          return new Response(JSON.stringify({ error: 'GEMINI_API_KEY is not configured' }), {
            status: 500,
            headers: { ...headers, 'Content-Type': 'application/json' }
          });
        }

        const mfPrompt = `Research the Indian mutual fund "${schemeName}" (AMC: ${fundHouse || 'Unknown'}, Category: ${category || 'Mutual Fund'}, Plan: ${planName || 'Direct/Regular'}, AMFI Scheme Code: ${schemeCode}) using Google Search for the latest official public factsheet/disclosures as of ${istDateKey}.

VERIFIED DETERMINISTIC AMFI/MFAPI METRICS (QUOTE THESE EXACTLY — DO NOT ALTER OR CONTRADICT):
${JSON.stringify(deterministicMetrics, null, 2)}

Use Google Search ONLY to find verified public disclosures that AMFI daily NAV feeds lack:
- Current AUM (approx Rs Crores)
- Expense Ratio (Direct & Regular %)
- Exit Load
- Official Benchmark Index (e.g., NIFTY 500 TRI)
- Current Fund Manager(s)
- Investment Strategy / Philosophy
- Top 10 Stock/Instrument Holdings with exact/latest disclosed weights (if disclosed)
- Top 3-5 Sector Allocations with approximate weights (if disclosed)
- Recent fund updates, manager changes, or SEBI/AMC news (if any)

If any specific field cannot be verified from search results, set it to "Not verified" (or empty array) — NEVER guess or fabricate numbers. Do NOT give buy/sell/invest recommendations.

Return ONLY valid JSON with this exact shape:
{
  "headline": "Concise 1-sentence objective summary headline",
  "aum": "e.g. Rs 7,706 Cr (approx) or Not verified",
  "expenseRatioDirect": "e.g. 0.72% or Not verified",
  "expenseRatioRegular": "e.g. 1.85% or Not verified",
  "exitLoad": "e.g. 1% if redeemed within 15 days or Not verified",
  "benchmark": "e.g. NIFTY 500 TRI or Not verified",
  "fundManagers": "Manager name(s) or Not verified",
  "investmentStrategy": "2-3 sentence factual description of investment style and mandate",
  "topHoldings": [{ "name": "Stock / Instrument Name", "weight": "X.XX%" }],
  "topSectors": ["Sector A (~X.X%)", "Sector B (~X.X%)"],
  "executiveSummary": "2-3 sentence synthesis combining the fund mandate and verified AMFI returns/risk profile",
  "performanceAndRiskAnalysis": "2-3 sentence factual commentary referencing the verified deterministic CAGR, Sharpe, Sortino, Drawdown, Rolling Returns, and Category Rank",
  "strengths": ["Factual strength 1", "Factual strength 2"],
  "risksAndWatchouts": ["Factual risk 1", "Factual risk 2"],
  "suitability": "Objective description of typical time horizon and risk profile for this category",
  "recentUpdates": "Brief factual recent news/changes or 'No major recent changes found.'"
}`;

        let deepObj = null;
        let provider = '';
        let searchQueries = [];

        for (const gModel of ['gemini-3.5-flash-lite']) {
          try {
            const gUrl = `https://generativelanguage.googleapis.com/v1beta/models/${gModel}:generateContent?key=${encodeURIComponent(env.GEMINI_API_KEY.trim())}`;
            const gRes = await fetch(gUrl, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json', Referer: 'https://stocks360.in/' },
              body: JSON.stringify({
                systemInstruction: {
                  parts: [{ text: 'You are an institutional Indian mutual fund research analyst at Stocks 360 AI. Preserve verified AMFI deterministic metrics verbatim. Use Google Search only for AUM, expense ratio, exit load, benchmark, fund managers, top holdings, sector weights, and recent updates. Never fabricate numbers or give investment advice. Output ONLY valid JSON.' }]
                },
                contents: [{ role: 'user', parts: [{ text: mfPrompt }] }],
                tools: [{ google_search: {} }],
                generationConfig: {
                  temperature: 0.15,
                  maxOutputTokens: 3200
                }
              })
            });
            if (gRes.ok) {
              const gData = await gRes.json();
              const gParts = gData?.candidates?.[0]?.content?.parts || [];
              const gTxt = gParts
                .map((p) => (p && p.text ? p.text : ''))
                .join('\n')
                .replace(/\[(?:\d+(?:\s*,\s*\d+)*)\]/g, '')
                .replace(/https?:\/\/\S+/gi, '')
                .trim();
              const match = gTxt.match(/\{[\s\S]*\}/);
              if (match) {
                const parsed = JSON.parse(match[0]);
                if (parsed && parsed.headline && parsed.executiveSummary) {
                  deepObj = parsed;
                  provider = gModel;
                  const gQueries = gData?.candidates?.[0]?.groundingMetadata?.webSearchQueries;
                  if (Array.isArray(gQueries)) searchQueries = gQueries.slice(0, 8);
                  break;
                }
              }
            }
          } catch (_) {}
        }

        if (!deepObj) {
          return new Response(JSON.stringify({ error: 'Unable to generate Mutual Fund AI research summary right now.' }), {
            status: 502,
            headers: { ...headers, 'Content-Type': 'application/json' }
          });
        }

        const result = {
          schemeCode,
          schemeName,
          fundHouse,
          category,
          istDateKey,
          generatedAt: new Date().toISOString(),
          provider,
          searchQueries,
          ...deepObj
        };

        if (env && env.TTS_AUDIO_KV) {
          await env.TTS_AUDIO_KV.put(kvKey, JSON.stringify(result), { expirationTtl: 60 * 60 * 24 }).catch(() => {});
        }

        return new Response(JSON.stringify({ ...result, cached: false }), {
          status: 200,
          headers: { ...headers, 'Content-Type': 'application/json', 'X-Cache': 'MISS' }
        });
      } catch (err) {
        return new Response(JSON.stringify({ error: err && err.message ? err.message : 'MF AI summary error' }), {
          status: 500,
          headers: { ...headers, 'Content-Type': 'application/json' }
        });
      }
    }

    // -------------------------------------------------------------
    // MAINBOARD & SME IPO EOD AI SUMMARY (/api/ipo-summary)
    // -------------------------------------------------------------
    if (url.pathname === '/api/ipo-summary') {
      if (request.method !== 'POST') {
        return new Response(JSON.stringify({ error: 'Method not allowed' }), {
          status: 405,
          headers: { ...headers, 'Content-Type': 'application/json' }
        });
      }
      try {
        const reqBody = await request.json().catch(() => null);
        const signals = reqBody && reqBody.signals ? reqBody.signals : null;
        const eodDateKey = String((reqBody && reqBody.eodDateKey) || (signals && signals.eodDateKey) || '').trim();
        const forceRefresh = Boolean(reqBody && reqBody.force === true);

        if (!eodDateKey || !signals || typeof signals !== 'object') {
          return new Response(JSON.stringify({ error: 'Missing eodDateKey or signals payload' }), {
            status: 400,
            headers: { ...headers, 'Content-Type': 'application/json' }
          });
        }

        const kvKey = `ipo-ai:v4:${eodDateKey}`;
        const totals = signals.totals || {};
        const reqHasIpos = Number(totals.openCount || 0) > 0 || Number(totals.upcomingCount || 0) > 0 || Number(totals.recentListingCount || 0) > 0;
        if (!forceRefresh && env && env.TTS_AUDIO_KV) {
          const cached = await env.TTS_AUDIO_KV.get(kvKey, 'json').catch(() => null);
          const cachedTotals = (cached && cached.totals) || {};
          const cachedHasIpos = Number(cachedTotals.openCount || 0) > 0 || Number(cachedTotals.upcomingCount || 0) > 0 || Number(cachedTotals.recentListingCount || 0) > 0;
          if (cached && cached.headline && cached.spokenScript && (!reqHasIpos || cachedHasIpos)) {
            return new Response(JSON.stringify({ ...cached, cached: true }), {
              status: 200,
              headers: { ...headers, 'Content-Type': 'application/json', 'X-Cache': 'HIT' }
            });
          }
        }

        const enrichIpoItem = enrichIpoItemDeterministic;
        const enrichListingItem = (item) => {
          if (!item || typeof item !== 'object') return item;
          const out = { ...item };
          const issueP = Number(out.issuePrice);
          const listP = Number(out.listingPrice);
          const cmp = Number(out.cmp);
          if (out.listingGainPct == null && issueP > 0 && listP > 0) {
            out.listingGainPct = Number((((listP - issueP) / issueP) * 100).toFixed(2));
          }
          if (out.currentGainPct == null && issueP > 0 && cmp > 0) {
            out.currentGainPct = Number((((cmp - issueP) / issueP) * 100).toFixed(2));
          }
          return out;
        };

        const openEnriched = (signals.openIpos || []).slice(0, 8).map(enrichIpoItem);
        const upcomingEnriched = (signals.upcomingIpos || []).slice(0, 8).map(enrichIpoItem);
        const recentEnriched = (signals.recentListings || []).slice(0, 8).map(enrichListingItem);

        const compactMetrics = {
          eodDateKey,
          totals,
          openIpos: openEnriched,
          upcomingIpos: upcomingEnriched,
          recentListings: recentEnriched
        };

        // Step 1: Gemini Google Search Grounding for verified business/anchor/lot/OFS context on active & recent IPOs
        const candidateSymbolSet = new Set();
        const activePairs = [];
        [...openEnriched, ...upcomingEnriched, ...recentEnriched.slice(0, 4)].slice(0, 10).forEach((item) => {
          const sym = item && item.symbol ? String(item.symbol).trim().toUpperCase() : '';
          if (sym && !candidateSymbolSet.has(sym)) {
            candidateSymbolSet.add(sym);
            activePairs.push(`${sym} (${item.companyName || sym})`);
          }
        });
        let verifiedNewsBySymbol = {};
        let newsSearchQueries = [];

        if (env && env.GEMINI_API_KEY && activePairs.length > 0) {
          try {
            const gUrl = `https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash-lite:generateContent?key=${encodeURIComponent(env.GEMINI_API_KEY.trim())}`;
            const newsPrompt =
              `Check verified Indian financial news, NSE/BSE RHP disclosures, and anchor investor updates around ${eodDateKey} for ONLY these IPOs: ${activePairs.join('; ')}.\n` +
              `Return ONLY valid JSON (no markdown fences) in this exact format:\n` +
              `{"newsBySymbol": {"SYMBOL": "1 to 2 crisp factual sentences covering: (1) core business sector, (2) verified Fresh Issue vs Offer-for-Sale (OFS) split and lot size if known, (3) Objects of the Issue / use of proceeds if reported, and (4) any verified anchor investor or listing update"}}\n` +
              `STRICT RULES:\n` +
              `1. Include ONLY verified facts; omit any item not found in verified sources (never guess).\n` +
              `2. NEVER mention Grey Market Premium (GMP), unofficial market premiums, or listing price predictions.\n` +
              `3. If there is NO verified info for a symbol, OMIT it completely (never write "no news found").\n` +
              `4. NEVER include external website names, URLs, citation brackets, or apply/avoid advice.`;

            const gRes = await fetch(gUrl, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                contents: [{ role: 'user', parts: [{ text: newsPrompt }] }],
                tools: [{ google_search: {} }],
                generationConfig: {
                  temperature: 0.1,
                  maxOutputTokens: 1600,
                  thinkingConfig: { thinkingLevel: 'LOW' }
                }
              })
            });
            if (gRes.ok) {
              const gData = await gRes.json();
              const gParts = gData && gData.candidates && gData.candidates[0] && gData.candidates[0].content && gData.candidates[0].content.parts;
              const gTxt = Array.isArray(gParts)
                ? gParts.map((p) => (p && p.text ? p.text : '')).join('\n').replace(/\[(?:\d+(?:\s*,\s*\d+)*)\]/g, '').replace(/https?:\/\/\S+/gi, '').trim()
                : '';
              const jsonMatch = gTxt.match(/\{[\s\S]*\}/);
              if (jsonMatch) {
                const parsedNews = JSON.parse(jsonMatch[0]);
                if (parsedNews && parsedNews.newsBySymbol && typeof parsedNews.newsBySymbol === 'object') {
                  Object.entries(parsedNews.newsBySymbol).forEach(([sym, note]) => {
                    const cleanSym = String(sym || '').trim().toUpperCase();
                    const cleanNote = String(note || '').trim();
                    if (
                      candidateSymbolSet.has(cleanSym) &&
                      cleanNote.length >= 15 &&
                      !/grey market|\bGMP\b|no (?:verified )?(?:news|info)|nothing (?:found|reported)/i.test(cleanNote)
                    ) {
                      verifiedNewsBySymbol[cleanSym] = cleanNote;
                    }
                  });
                }
              }
              const gQueries = gData && gData.candidates && gData.candidates[0] && gData.candidates[0].groundingMetadata && gData.candidates[0].groundingMetadata.webSearchQueries;
              if (Array.isArray(gQueries)) newsSearchQueries = gQueries.slice(0, 6);
            }
          } catch (_) {}
        }

        const hasVerifiedNews = Object.keys(verifiedNewsBySymbol).length > 0;
        const ipoStyleAngles = [
          'Vary sentence openings across IPOs—mix business-first, demand-first (QIB/NII/Retail), and capital-deployment-first phrasing naturally.',
          'Contrast institutional QIB appetite against retail/NII participation and Fresh vs. OFS structure, using varied sentence structure for every issue.',
          'Lead with each company\'s sector positioning and use of proceeds before detailing issue size, lot/min investment, and subscription multiples—avoid repeating identical templates like "has launched its".'
        ];
        const ipoDaySeed = Number(String(eodDateKey || '').replace(/-/g, '')) || 0;
        const ipoStyleHint = ipoStyleAngles[ipoDaySeed % ipoStyleAngles.length];
        const ipoPrompt =
          `Write an analytical, publication-grade summary of today's official NSE Mainboard & SME IPO activity (${eodDateKey}) using ONLY the VERIFIED IPO METRICS${hasVerifiedNews ? ' and VERIFIED IPO CONTEXT' : ''} below. ` +
          `Editorial style for today: ${ipoStyleHint} Present each IPO as a cohesive, readable analytical paragraph (NOT terse bullet fragments) and vary your sentence openings across companies. ` +
          `CRITICAL MATH RULE: Use ONLY the pre-computed ₹ Cr fields (issueSizeCr / grossIssueSizeCr, freshIssueCr, ofsCr) — never copy raw share counts like "23,500,000" or "Rs. 2,558 million" verbatim. If VERIFIED IPO CONTEXT gives a Fresh Issue + OFS sum larger than issueSizeCr (because NSE's raw size excludes the anchor portion), ALWAYS use the reconciled Fresh + OFS sum as the total issue size so Fresh + OFS always adds up cleanly to the total issue size! ` +
          `Never mention Grey Market Premium (GMP), never invent numbers or Objects of the Issue, and never give apply/avoid advice. ` +
          `${hasVerifiedNews ? 'Weave the verified business overview, Objects of the Issue / use of proceeds (only when verified in VERIFIED IPO CONTEXT), and anchor investor details naturally into each IPO\'s paragraph. ' : ''}` +
          `Return ONLY valid JSON (no markdown fences) with these exact keys:\n` +
          `{\n` +
          `  "headline": "1 crisp executive sentence summarizing today's Open, Upcoming, and Recently Listed NSE IPO activity",\n` +
          `  "openAnalysis": ["One cohesive 3-4 sentence analytical paragraph per Open IPO covering: business profile, ₹ Cr issue size, price band, lot size & minimum investment (₹), Fresh Issue vs Offer-for-Sale (OFS) combination, verified use of proceeds if known, and Total/QIB/NII/Retail subscription demand"],\n` +
          `  "upcomingAnalysis": ["One cohesive 2-3 sentence analytical paragraph per Upcoming IPO covering: business profile, board (Mainboard/SME), issue dates, price band, ₹ Cr size, lot size & minimum investment if available, Fresh/OFS combination, and verified use of proceeds if known"],\n` +
          `  "listingOverview": "One cohesive paragraph summarizing recent Mainboard and SME listing performance from recentListings with exact listing dates, issue prices, current market prices, and post-listing gains/losses (%)"\n` +
          `}`;

        const joinSentences = (arr) =>
          (Array.isArray(arr) ? arr : [])
            .map((s) => String(s || '').trim().replace(/\.+$/, ''))
            .filter(Boolean)
            .join('. ');

        const buildIpoSpokenScript = (parsed) => {
          const openList = parsed.openAnalysis || parsed.openHighlights || [];
          const upList = parsed.upcomingAnalysis || parsed.upcomingHighlights || [];
          const listText = parsed.listingOverview
            ? String(parsed.listingOverview).trim()
            : joinSentences(parsed.listingScorecard);
          const parts = [
            `NSE Mainboard and SME IPO summary as on ${eodDateKey}.`,
            parsed.headline || '',
            openList.length ? `Open IPO analysis: ${joinSentences(openList)}.` : '',
            upList.length ? `Upcoming IPO pipeline: ${joinSentences(upList)}.` : '',
            listText ? `Recent listing performance: ${listText}` : ''
          ];
          return parts.filter(Boolean).join(' ').replace(/\s+/g, ' ').trim();
        };

        let summaryObj = null;
        let provider = '';
        // Prefer Gemini with HIGH thinking first for publication-grade IPO analysis
        if (env && env.GEMINI_API_KEY) {
          for (const gModel of ['gemini-3.8-flash', 'gemini-3.5-flash-lite']) {
            try {
              const gUrl = `https://generativelanguage.googleapis.com/v1beta/models/${gModel}:generateContent?key=${encodeURIComponent(env.GEMINI_API_KEY.trim())}`;
              const gRes = await fetch(gUrl, {
                method: 'POST',
                headers: {
                  'Content-Type': 'application/json',
                  Referer: 'https://stocks360.in/'
                },
                body: JSON.stringify({
                  systemInstruction: {
                    parts: [{ text: 'You are a strict Indian primary-market IPO analyst at Stocks 360 AI. Report ONLY verified figures from VERIFIED IPO METRICS and VERIFIED IPO CONTEXT. Never mention GMP, never invent figures, and never give apply/avoid advice. Output ONLY valid JSON.' }]
                  },
                  contents: [{
                    role: 'user',
                    parts: [{
                      text: `${ipoPrompt}\n\nVERIFIED IPO METRICS:\n${JSON.stringify(compactMetrics)}` +
                        (hasVerifiedNews ? `\n\nVERIFIED IPO CONTEXT:\n${JSON.stringify(verifiedNewsBySymbol)}` : '')
                    }]
                  }],
                  generationConfig: {
                    temperature: 0.2,
                    maxOutputTokens: 4500,
                    thinkingConfig: { thinkingLevel: gModel === 'gemini-3.8-flash' ? 'HIGH' : 'LOW' }
                  }
                })
              });
              if (gRes.ok) {
                const gData = await gRes.json();
                const gTxt = (gData?.candidates?.[0]?.content?.parts || []).map((p) => p?.text || '').join('\n').trim();
                const match = gTxt.match(/\{[\s\S]*\}/);
                if (match) {
                  const parsed = JSON.parse(match[0]);
                  if (parsed && parsed.headline && (Array.isArray(parsed.openAnalysis) || Array.isArray(parsed.openHighlights))) {
                    parsed.spokenScript = parsed.spokenScript || buildIpoSpokenScript(parsed);
                    summaryObj = parsed;
                    provider = gModel;
                    break;
                  }
                }
              }
            } catch (_) {}
          }
        }

        // Fallback to Cloudflare Workers AI if Gemini is unavailable
        if (!summaryObj && env && env.AI && typeof env.AI.run === 'function') {
          const aiModels = ['@cf/meta/llama-3.3-70b-instruct-fp8-fast', '@cf/meta/llama-3.1-8b-instruct-fast'];
          for (const modelId of aiModels) {
            try {
              const aiRes = await env.AI.run(modelId, {
                messages: [
                  {
                    role: 'system',
                    content:
                      'You are a strict Indian primary-market IPO analyst at Stocks 360 AI. Report ONLY verified figures from VERIFIED IPO METRICS. Never mention GMP or give apply/avoid advice. Output ONLY valid JSON.'
                  },
                  {
                    role: 'user',
                    content:
                      `${ipoPrompt}\n\nVERIFIED IPO METRICS:\n${JSON.stringify(compactMetrics)}` +
                      (hasVerifiedNews ? `\n\nVERIFIED IPO CONTEXT:\n${JSON.stringify(verifiedNewsBySymbol)}` : '')
                  }
                ],
                temperature: 0.3,
                max_tokens: 2400
              });
              const rawVal = aiRes && (aiRes.response !== undefined ? aiRes.response : aiRes.text);
              let parsed = rawVal && typeof rawVal === 'object' ? rawVal : null;
              const rawText = typeof rawVal === 'string' ? rawVal.trim() : '';
              if (!parsed && rawText) {
                const match = rawText.match(/\{[\s\S]*\}/);
                if (match) parsed = JSON.parse(match[0]);
              }
              if (parsed && parsed.headline && (Array.isArray(parsed.openAnalysis) || Array.isArray(parsed.openHighlights))) {
                parsed.spokenScript = parsed.spokenScript || buildIpoSpokenScript(parsed);
                summaryObj = parsed;
                provider = `cloudflare-workers-ai (${modelId.split('/').pop()})`;
                break;
              }
            } catch (_) {}
          }
        }

        if (!summaryObj) {
          return new Response(JSON.stringify({ error: 'Unable to generate IPO AI summary right now.' }), {
            status: 502,
            headers: { ...headers, 'Content-Type': 'application/json' }
          });
        }

        const result = {
          eodDateKey,
          totals,
          provider,
          newsGroundedCount: Object.keys(verifiedNewsBySymbol).length,
          newsSearchQueries,
          generatedAt: new Date().toISOString(),
          ...summaryObj
        };

        if (env && env.TTS_AUDIO_KV) {
          await env.TTS_AUDIO_KV.put(kvKey, JSON.stringify(result), { expirationTtl: 60 * 60 * 24 * 14 }).catch(() => {});
        }

        let telegramSent = false;
        let telegramSkippedReason = null;
        if (reqBody && reqBody.notifyTelegram === true && reqHasIpos && env && env.TELEGRAM_BOT_TOKEN && env.TTS_AUDIO_KV) {
          try {
            const sentKey = `tg:ipo:sent:${eodDateKey}`;
            const alreadySent = await env.TTS_AUDIO_KV.get(sentKey);
            if (alreadySent) {
              telegramSkippedReason = 'already_sent';
            } else {
              let adminChatId = await env.TTS_AUDIO_KV.get('tg:admin:chat');
              if (!adminChatId) {
                const listed = await env.TTS_AUDIO_KV.list({ prefix: 'tg:user:', limit: 50 });
                for (const k of (listed && listed.keys ? listed.keys : [])) {
                  const raw = await env.TTS_AUDIO_KV.get(k.name);
                  if (!raw) continue;
                  try {
                    const info = JSON.parse(raw);
                    if (info && String(info.email || '').toLowerCase() === 'gowrishankar7778@gmail.com' && info.chatId) {
                      adminChatId = info.chatId;
                      await env.TTS_AUDIO_KV.put('tg:admin:chat', String(adminChatId));
                      break;
                    }
                  } catch (_) {}
                }
              }
              if (!adminChatId) {
                telegramSkippedReason = 'no_admin_chat';
              } else {
                const openArr = Array.isArray(summaryObj.openAnalysis)
                  ? summaryObj.openAnalysis
                  : (Array.isArray(summaryObj.openHighlights) ? summaryObj.openHighlights : []);
                const upArr = Array.isArray(summaryObj.upcomingAnalysis)
                  ? summaryObj.upcomingAnalysis
                  : (Array.isArray(summaryObj.upcomingHighlights) ? summaryObj.upcomingHighlights : []);
                const listStr = summaryObj.listingOverview ? String(summaryObj.listingOverview).trim() : '';
                const rawBullets = [...openArr, ...upArr, ...(listStr ? [listStr] : [])]
                  .map((s) => String(s || '').replace(/\s+/g, ' ').trim())
                  .filter((s) => s.length >= 20);
                const keyPoints = rawBullets
                  .slice(0, 4)
                  .map((s) => `• ${s.length > 180 ? s.slice(0, 177).replace(/\s+\S*$/, '') + '...' : s}`)
                  .join('\n');

                const lines = [
                  `Stocks 360 AI — Daily IPO Summary (${eodDateKey})`,
                  summaryObj.headline ? `\n${String(summaryObj.headline).trim()}` : '',
                  `Open: ${Number(totals.openCount || 0)} | Upcoming: ${Number(totals.upcomingCount || 0)} | Recent Listings: ${Number(totals.recentListingCount || 0)}`,
                  keyPoints ? `\nKey Highlights:\n${keyPoints}` : '',
                  `\nRead full IPO analysis & Deep AI research on Stocks 360:\nhttps://stocks360.web.app/ipo.html?summary=1#ipo-ai-summary-card`
                ].filter(Boolean);

                const tgResp = await fetch(`https://api.telegram.org/bot${env.TELEGRAM_BOT_TOKEN.trim()}/sendMessage`, {
                  method: 'POST',
                  headers: { 'Content-Type': 'application/json' },
                  body: JSON.stringify({
                    chat_id: adminChatId,
                    text: lines.join('\n'),
                    disable_web_page_preview: true
                  })
                });
                const tgData = await tgResp.json().catch(() => ({}));
                if (tgResp.ok && tgData && tgData.ok) {
                  await env.TTS_AUDIO_KV.put(sentKey, new Date().toISOString(), { expirationTtl: 60 * 60 * 24 * 7 }).catch(() => {});
                  telegramSent = true;
                } else {
                  telegramSkippedReason = `tg_error_${tgResp.status}`;
                }
              }
            }
          } catch (_) {
            telegramSkippedReason = 'exception';
          }
        }

        return new Response(JSON.stringify({ ...result, cached: false, telegramSent, telegramSkippedReason }), {
          status: 200,
          headers: { ...headers, 'Content-Type': 'application/json', 'X-Cache': 'MISS' }
        });
      } catch (err) {
        return new Response(JSON.stringify({ error: String((err && err.message) || err) }), {
          status: 500,
          headers: { ...headers, 'Content-Type': 'application/json' }
        });
      }
    }

    // -------------------------------------------------------------
    // SECURE AI SCREENER QUERY PARSER (ZERO CLIENT-SIDE EXPOSURE)
    // -------------------------------------------------------------
    if (url.pathname === '/api/parse-screen') {
      if (request.method !== 'POST') {
        return new Response(JSON.stringify({ error: 'POST required' }), {
          status: 405,
          headers: { ...headers, 'Content-Type': 'application/json' }
        });
      }

      const apiKey = env && env.GEMINI_API_KEY ? env.GEMINI_API_KEY.trim() : null;
      if (!apiKey && !(env && env.AI)) {
        return new Response(JSON.stringify({ error: 'Neither Cloudflare AI nor GEMINI_API_KEY is configured' }), {
          status: 500,
          headers: { ...headers, 'Content-Type': 'application/json' }
        });
      }

      let reqBody;
      try {
        reqBody = await request.json();
      } catch (_) {
        return new Response(JSON.stringify({ error: 'Invalid JSON body' }), {
          status: 400,
          headers: { ...headers, 'Content-Type': 'application/json' }
        });
      }

      const userPrompt = String(reqBody.prompt || '').trim();
      if (!userPrompt) {
        return new Response(JSON.stringify({ error: 'Prompt is required' }), {
          status: 400,
          headers: { ...headers, 'Content-Type': 'application/json' }
        });
      }

      const systemInstruction =
        "You are Stocks 360 AI, an expert quantitative stock screener parser for Indian Equities (NSE/BSE). " +
        "Translate user plain-English screening words into strict JSON filter criteria matching our screener database fields. " +
        "Fields available: " +
        "- 'cmp' (Current Market Price in INR) " +
        "- 'marketCapCr' (Market Cap in INR Crores: Large Cap > 20000, Mid Cap 5000 to 20000, Small Cap < 5000) " +
        "- 'pe' (P/E Ratio) " +
        "- 'pb' (Price to Book Ratio) " +
        "- 'roePct' (Return on Equity %) " +
        "- 'rocePct' (Return on Capital Employed %) " +
        "- 'opmPct' (Operating Profit Margin %) " +
        "- 'npmPct' (Net Profit Margin %) " +
        "- 'salesGrowthPct' (YoY Quarterly Sales Growth %) " +
        "- 'profitGrowthPct' (YoY Quarterly Net Profit Growth %) " +
        "- 'ocfCr' (Operating Cash Flow in INR Crores) " +
        "- 'fiiPct' (FII / FPI Holding %) " +
        "- 'diiPct' (DII Holding %) " +
        "- 'promoterPct' (Promoter Holding %) " +
        "- 'promoterChangeQoq' (Promoter QoQ Stake Change %) " +
        "- 'debtToEquity' (Debt to Equity Ratio: Low Debt <= 0.5, Zero Debt <= 0.05) " +
        "- 'dma50' (50-Day Moving Average in INR) " +
        "- 'dma200' (200-Day Moving Average in INR) " +
        "- 'goldenCross' (Boolean: true if 50 DMA > 200 DMA) " +
        "- 'rsi14' (14-day Relative Strength Index: Oversold <= 35, Bullish 50 to 70, Overbought >= 75) " +
        "- 'volume' (Day's Trading Volume) " +
        "- 'volumeSurge' (Volume Surge Ratio vs 10D avg, e.g. >= 1.25) " +
        "- 'deliveryPct' (Demat Delivery Percentage, e.g. >= 50 for high accumulation) " +
        "- 'prevDeliveryPct', 'deliveryChangePct' (1-day change in Delivery %), 'volumeChangePct' (1-day % change in Volume) " +
        "- 'volAvg5d', 'volAvg10d', 'volAvg20d' (5D/10D/20D average volume) " +
        "- 'deliveryAvg5d', 'deliveryAvg10d', 'deliveryAvg20d' (5D/10D/20D average delivery %) " +
        "- 'sma20', 'ema20', 'ema50', 'ema200' (Moving Averages in INR) " +
        "- 'cmp_vs_dma50', 'cmp_vs_dma200', 'cmp_vs_ema20', 'cmp_vs_ema50', 'cmp_vs_ema200' (Operator '>' or '<', value: 0) " +
        "- 'ema50_vs_ema200' (Operator '>', value: 0 for Bullish EMA trend) " +
        "- 'macdHist' (MACD Histogram: > 0 for bullish crossover) " +
        "- 'adx14' (ADX Trend Strength: >= 25 for strong trend) " +
        "- 'maBullCount' (Number of Bullish MAs out of 16, e.g. >= 10) " +
        "- 'sector' (Exact sector string e.g. 'Information Technology', 'Financial Services', 'Automobile', 'Healthcare & Pharma', 'Capital Goods', 'Consumer Goods', 'Oil & Gas', 'Metals & Mining', 'Telecommunication') " +
        "CRITICAL OUTPUT FORMAT: Return ONLY valid JSON with keys: " +
        "'interpretation' (A clear 1-sentence explanation that explicitly states EVERY filter with its exact operator and numeric threshold, e.g. 'Companies with Market Cap < 1000 Cr, ROE > 15%, and ROCE > 15%.' Never replace numbers with vague words like 'high' or 'low'.) " +
        "'suggestedName' (A concise 3-5 word title for this screen), " +
        "'suggestedDescription' (A brief 1-sentence educational description), " +
        "'requestedColumns' (Array of relevant field names to display), " +
        "'queryText' (Optional string: ONLY include when the user asks for OR, parentheses, field-vs-field, or arithmetic math, e.g. \"(pe < 15 OR pb < 2) AND roePct > 15\" or \"pe * pb < 22.5 AND cmp > dma200\"), " +
        "'filters' (Array of filter objects: { field, operator, value, label }). " +
        "Valid operators: '>', '>=', '<', '<=', '=='.";

      // 1. Try Cloudflare Workers AI first (free 10,000 Neurons/day)
      let cfAiError = '';
      if (env && env.AI && typeof env.AI.run === 'function') {
        try {
          const aiRes = await env.AI.run('@cf/meta/llama-3.1-8b-instruct-fast', {
            messages: [
              { role: 'system', content: systemInstruction },
              { role: 'user', content: `USER SCREENER REQUEST: ${userPrompt}` }
            ],
            temperature: 0.1,
            max_tokens: 600
          });
          const rawAiText = String((aiRes && (aiRes.response || aiRes.text)) || '').trim();
          const jsonMatch = rawAiText.match(/\{[\s\S]*\}/);
          if (jsonMatch) {
            const parsed = JSON.parse(jsonMatch[0]);
            const hasFilters = parsed && Array.isArray(parsed.filters) && parsed.filters.length > 0;
            const hasQueryText = parsed && typeof parsed.queryText === 'string' && parsed.queryText.trim().length > 0;
            if (hasFilters || hasQueryText) {
              return new Response(JSON.stringify(parsed), {
                status: 200,
                headers: { ...headers, 'Content-Type': 'application/json', 'X-AI-Provider': 'cloudflare-workers-ai' }
              });
            }
          }
          cfAiError = 'Invalid JSON from Workers AI: ' + rawAiText.slice(0, 120);
        } catch (aiErr) {
          cfAiError = String((aiErr && aiErr.message) || aiErr);
        }
      }

      if (!apiKey) {
        return new Response(JSON.stringify({ error: 'Cloudflare AI unavailable and GEMINI_API_KEY is not configured' }), {
          status: 502,
          headers: { ...headers, 'Content-Type': 'application/json' }
        });
      }

      const geminiUrl = `https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash-lite:generateContent?key=${encodeURIComponent(apiKey)}`;
      const geminiPayload = {
        contents: [
          { role: 'user', parts: [{ text: `${systemInstruction}\n\nUSER SCREENER REQUEST: ${userPrompt}` }] }
        ],
        generationConfig: {
          temperature: 0.1,
          responseMimeType: 'application/json'
        }
      };

      try {
        const geminiRes = await fetch(geminiUrl, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(geminiPayload)
        });

        const geminiData = await geminiRes.json();
        if (geminiData.error) {
          // If 3.5-flash-lite returns error, attempt fallback to gemini-3.8-flash
          const fallbackUrl = `https://generativelanguage.googleapis.com/v1beta/models/gemini-3.8-flash:generateContent?key=${encodeURIComponent(apiKey)}`;
          const fallbackRes = await fetch(fallbackUrl, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(geminiPayload)
          });
          const fallbackData = await fallbackRes.json();
          if (fallbackData.error) {
            return new Response(JSON.stringify({ error: fallbackData.error.message, cfAiError }), {
              status: 502,
              headers: { ...headers, 'Content-Type': 'application/json' }
            });
          }
          const text = fallbackData.candidates?.[0]?.content?.parts?.[0]?.text;
          return new Response(text || JSON.stringify({ error: 'Empty AI response' }), {
            status: 200,
            headers: { ...headers, 'Content-Type': 'application/json' }
          });
        }

        const text = geminiData.candidates?.[0]?.content?.parts?.[0]?.text;
        return new Response(text || JSON.stringify({ error: 'Empty AI response' }), {
          status: 200,
          headers: { ...headers, 'Content-Type': 'application/json' }
        });
      } catch (err) {
        return new Response(JSON.stringify({ error: 'Failed to contact Gemini API', details: err.message }), {
          status: 502,
          headers: { ...headers, 'Content-Type': 'application/json' }
        });
      }
    }

    // -------------------------------------------------------------
    // SECURE CONVERSATIONAL AI CHAT PROXY (ZERO CLIENT-SIDE EXPOSURE)
    // -------------------------------------------------------------
    if (url.pathname === '/api/chat') {
      if (request.method !== 'POST') {
        return new Response(JSON.stringify({ error: 'POST required' }), {
          status: 405,
          headers: { ...headers, 'Content-Type': 'application/json' }
        });
      }

      const apiKey = env && env.GEMINI_API_KEY ? env.GEMINI_API_KEY.trim() : null;
      if (!apiKey && !(env && env.AI)) {
        return new Response(JSON.stringify({ error: 'Neither Cloudflare AI nor GEMINI_API_KEY is configured' }), {
          status: 500,
          headers: { ...headers, 'Content-Type': 'application/json' }
        });
      }

      let reqBody;
      try {
        reqBody = await request.json();
      } catch (_) {
        return new Response(JSON.stringify({ error: 'Invalid JSON body' }), {
          status: 400,
          headers: { ...headers, 'Content-Type': 'application/json' }
        });
      }

      const systemInstruction = String(reqBody.systemInstruction || 'You are Stocks 360 AI, an educational stock market assistant.').trim();
      const prompt = String(reqBody.prompt || '').trim();
      const contents = Array.isArray(reqBody.contents) && reqBody.contents.length > 0
        ? reqBody.contents
        : [{ role: 'user', parts: [{ text: prompt }] }];

      const temperature = typeof reqBody.temperature === 'number' ? reqBody.temperature : 0.55;
      const maxOutputTokens = typeof reqBody.maxOutputTokens === 'number' ? reqBody.maxOutputTokens : 850;

      const payloadWithSearch = {
        systemInstruction: { parts: [{ text: systemInstruction }] },
        contents: contents,
        tools: [{ google_search: {} }],
        generationConfig: {
          temperature: temperature,
          maxOutputTokens: maxOutputTokens
        }
      };

      const payloadNoSearch = {
        systemInstruction: { parts: [{ text: systemInstruction }] },
        contents: contents,
        generationConfig: {
          temperature: temperature,
          maxOutputTokens: maxOutputTokens
        }
      };

      // 1. Try Cloudflare Workers AI first (free 10,000 Neurons/day)
      if (env && env.AI && typeof env.AI.run === 'function') {
        try {
          const cfMessages = [];
          if (systemInstruction) {
            cfMessages.push({ role: 'system', content: String(systemInstruction) });
          }
          if (Array.isArray(contents) && contents.length > 0) {
            for (const c of contents) {
              const role = c && c.role === 'model' ? 'assistant' : 'user';
              const txt = Array.isArray(c && c.parts) ? c.parts.map((p) => (p && p.text) || '').join(' ').trim() : '';
              if (txt) cfMessages.push({ role, content: txt });
            }
          } else if (reqBody && reqBody.prompt) {
            cfMessages.push({ role: 'user', content: String(reqBody.prompt) });
          }
          if (cfMessages.length > 0) {
            const aiRes = await env.AI.run('@cf/meta/llama-3.1-8b-instruct-fast', {
              messages: cfMessages,
              temperature: Number.isFinite(Number(temperature)) ? Number(temperature) : 0.3,
              max_tokens: Number.isFinite(Number(maxOutputTokens)) ? Math.min(Number(maxOutputTokens), 1200) : 700
            });
            const cfText = String((aiRes && (aiRes.response || aiRes.text)) || '').trim();
            if (cfText) {
              return new Response(JSON.stringify({ text: cfText }), {
                status: 200,
                headers: { ...headers, 'Content-Type': 'application/json', 'X-AI-Provider': 'cloudflare-workers-ai' }
              });
            }
          }
        } catch (_) {
          // Fall through cleanly to Gemini API
        }
      }

      if (!apiKey) {
        return new Response(JSON.stringify({ error: 'Cloudflare AI unavailable and GEMINI_API_KEY is not configured' }), {
          status: 502,
          headers: { ...headers, 'Content-Type': 'application/json' }
        });
      }

      const geminiUrl = `https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash-lite:generateContent?key=${encodeURIComponent(apiKey)}`;

      try {
        // 1. Try with Google Search Grounding for live web & breaking news
        let geminiRes = await fetch(geminiUrl, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payloadWithSearch)
        });

        let geminiData = await geminiRes.json();

        // 2. If search tool is restricted (e.g. 429 quota on free-tier keys without billing), fallback to standard generation
        if (geminiData.error) {
          geminiRes = await fetch(geminiUrl, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(payloadNoSearch)
          });
          geminiData = await geminiRes.json();
        }

        // 3. If 3.5-flash-lite still has an issue, fallback to gemini-3.8-flash
        if (geminiData.error) {
          const fallbackUrl = `https://generativelanguage.googleapis.com/v1beta/models/gemini-3.8-flash:generateContent?key=${encodeURIComponent(apiKey)}`;
          const fallbackRes = await fetch(fallbackUrl, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(payloadNoSearch)
          });
          const fallbackData = await fallbackRes.json();
          if (fallbackData.error) {
            // 4. Final fallback to Cloudflare Workers AI
            if (env && env.AI && typeof env.AI.run === 'function') {
              try {
                const aiRes = await env.AI.run('@cf/meta/llama-3.1-8b-instruct-fast', {
                  messages: [
                    { role: 'system', content: 'You are Stocks 360 AI, a helpful Indian stock market educational assistant. Be concise and factual.' },
                    { role: 'user', content: String((reqBody && reqBody.prompt) || '') }
                  ],
                  max_tokens: 700
                });
                const cfText = String((aiRes && (aiRes.response || aiRes.text)) || '').trim();
                if (cfText) {
                  return new Response(JSON.stringify({ text: cfText }), {
                    status: 200,
                    headers: { ...headers, 'Content-Type': 'application/json', 'X-AI-Provider': 'cloudflare-workers-ai' }
                  });
                }
              } catch (_) {}
            }
            return new Response(JSON.stringify({ error: fallbackData.error.message }), {
              status: 502,
              headers: { ...headers, 'Content-Type': 'application/json' }
            });
          }
          const text = fallbackData.candidates?.[0]?.content?.parts?.map(p => p.text || '').join(' ').trim() || '';
          return new Response(JSON.stringify({ text }), {
            status: 200,
            headers: { ...headers, 'Content-Type': 'application/json' }
          });
        }

        const text = geminiData.candidates?.[0]?.content?.parts?.map(p => p.text || '').join(' ').trim() || '';
        return new Response(JSON.stringify({ text }), {
          status: 200,
          headers: { ...headers, 'Content-Type': 'application/json' }
        });
      } catch (err) {
        return new Response(JSON.stringify({ error: 'Failed to contact Gemini API', details: err.message }), {
          status: 502,
          headers: { ...headers, 'Content-Type': 'application/json' }
        });
      }
    }

async function tryFetchGiftNiftyQuote() {
  const parseNum = (v) => {
    if (typeof v === 'number' && Number.isFinite(v)) return v;
    const n = Number(String(v || '').replace(/,/g, '').trim());
    return Number.isFinite(n) ? n : null;
  };

  // 1. Primary: Moneycontrol live GIFT Nifty feed (updates continuously during NSE IX hours)
  try {
    const mcRes = await fetch('https://appfeeds.moneycontrol.com/jsonapi/market/indices&ind_id=in;gsx', {
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
        Accept: 'application/json'
      }
    });
    if (mcRes.ok) {
      const mcData = await mcRes.json();
      const idx = mcData && mcData.indices ? mcData.indices : null;
      const cmpRaw = idx ? parseNum(idx.lastprice) : null;
      if (cmpRaw && cmpRaw > 0) {
        const cmp = Number(cmpRaw.toFixed(2));
        const prevRaw = parseNum(idx.prevclose);
        const chgRaw = parseNum(idx.change);
        const prevClose = prevRaw && prevRaw > 0
          ? Number(prevRaw.toFixed(2))
          : (chgRaw !== null ? Number((cmp - chgRaw).toFixed(2)) : cmp);
        const openRaw = parseNum(idx.open);
        const highRaw = parseNum(idx.high);
        const lowRaw = parseNum(idx.low);
        const yrHighRaw = parseNum(idx.yearlyhigh);
        const yrLowRaw = parseNum(idx.yearlylow);
        const dayChange = Number((cmp - prevClose).toFixed(2));
        const pctRaw = parseNum(idx.percentchange);
        const dayChangePct = pctRaw !== null
          ? Number(pctRaw.toFixed(2))
          : (prevClose > 0 ? Number(((dayChange / prevClose) * 100).toFixed(2)) : 0);
        const epochSec = typeof idx.epoch_time === 'number' && idx.epoch_time > 0
          ? idx.epoch_time
          : Math.floor(Date.now() / 1000);

        return {
          ok: true,
          payload: {
            symbol: 'GIFTNIFTY',
            exchange: 'NSEIX',
            cmp,
            dayOpen: openRaw && openRaw > 0 ? Number(openRaw.toFixed(2)) : cmp,
            dayHigh: highRaw && highRaw > 0 ? Number(highRaw.toFixed(2)) : cmp,
            dayLow: lowRaw && lowRaw > 0 ? Number(lowRaw.toFixed(2)) : cmp,
            prevClose,
            high52: yrHighRaw && yrHighRaw > 0 ? Number(yrHighRaw.toFixed(2)) : null,
            low52: yrLowRaw && yrLowRaw > 0 ? Number(yrLowRaw.toFixed(2)) : null,
            dayChange,
            dayChangePct,
            isGain: dayChange >= 0,
            delayedMinutes: 15,
            marketTime: epochSec,
            timestamp: Date.now()
          }
        };
      }
    }
  } catch (_) {}

  // 2. Fallback: TradingView NSEIX contracts, selecting the freshest timestamp
  try {
    const res = await fetch('https://scanner.tradingview.com/global/scan', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36'
      },
      body: JSON.stringify({
        symbols: { tickers: ['NSEIX:NIFTYZ2026', 'NSEIX:NIFTYF2027', 'NSEIX:NIFTY1!'], query: { types: [] } },
        columns: ['close', 'change', 'change_abs', 'open', 'high', 'low', 'time']
      })
    });
    if (!res.ok) return { ok: false };
    const data = await res.json();
    const candidates = (data && Array.isArray(data.data) ? data.data : [])
      .filter((item) => item && Array.isArray(item.d) && typeof item.d[0] === 'number' && Number.isFinite(item.d[0]))
      .sort((a, b) => (Number(b.d[6]) || 0) - (Number(a.d[6]) || 0));
    const row = candidates[0] ? candidates[0].d : null;
    if (!row) return { ok: false };

    const cmp = Number(row[0].toFixed(2));
    const changeAbsRaw = typeof row[2] === 'number' && Number.isFinite(row[2]) ? row[2] : 0;
    const prevClose = Number((cmp - changeAbsRaw).toFixed(2));
    const dayOpen = typeof row[3] === 'number' && Number.isFinite(row[3]) && row[3] > 0 ? Number(row[3].toFixed(2)) : cmp;
    const dayHigh = typeof row[4] === 'number' && Number.isFinite(row[4]) && row[4] > 0 ? Number(row[4].toFixed(2)) : cmp;
    const dayLow = typeof row[5] === 'number' && Number.isFinite(row[5]) && row[5] > 0 ? Number(row[5].toFixed(2)) : cmp;
    const dayChange = Number((cmp - prevClose).toFixed(2));
    const dayChangePct = typeof row[1] === 'number' && Number.isFinite(row[1])
      ? Number(row[1].toFixed(2))
      : (prevClose > 0 ? Number(((dayChange / prevClose) * 100).toFixed(2)) : 0);
    const tvTime = typeof row[6] === 'number' && row[6] > 0 ? row[6] : Math.floor(Date.now() / 1000);

    return {
      ok: true,
      payload: {
        symbol: 'GIFTNIFTY',
        exchange: 'NSEIX',
        cmp,
        dayOpen,
        dayHigh,
        dayLow,
        prevClose,
        high52: null,
        low52: null,
        dayChange,
        dayChangePct,
        isGain: dayChange >= 0,
        delayedMinutes: 15,
        marketTime: tvTime,
        timestamp: Date.now()
      }
    };
  } catch (_) {
    return { ok: false };
  }
}

const TV_PRIMARY_QUOTES = {
  '^NSEI': { tv: 'NSE:NIFTY', ex: 'INDEX' },
  '^BSESN': { tv: 'BSE:SENSEX', ex: 'INDEX' },
  '^NSEBANK': { tv: 'NSE:BANKNIFTY', ex: 'INDEX' },
  '^INDIAVIX': { tv: 'NSE:INDIAVIX', ex: 'INDEX' },
  'INR=X': { tv: 'FX_IDC:USDINR', ex: 'FX' },
  'BZ=F': { tv: 'TVC:UKOIL', ex: 'COMMODITY' },
};

async function tryFetchTradingViewQuote(tvTicker, symbolOut, exchangeOut, scanType = 'global') {
  try {
    const res = await fetch(`https://scanner.tradingview.com/${scanType}/scan`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36'
      },
      body: JSON.stringify({
        symbols: { tickers: [tvTicker], query: { types: [] } },
        columns: ['close', 'change', 'change_abs', 'open', 'high', 'low', 'volume', 'price_52_week_high', 'price_52_week_low', 'time']
      })
    });
    if (!res.ok) return { ok: false };
    const data = await res.json();
    const row = data && Array.isArray(data.data) && data.data[0] && Array.isArray(data.data[0].d) ? data.data[0].d : null;
    if (!row || typeof row[0] !== 'number' || !Number.isFinite(row[0])) {
      return { ok: false };
    }
    const cmp = Number(row[0].toFixed(2));
    const changeAbsRaw = typeof row[2] === 'number' && Number.isFinite(row[2]) ? row[2] : 0;
    const prevClose = Number((cmp - changeAbsRaw).toFixed(2));
    const dayOpen = typeof row[3] === 'number' && Number.isFinite(row[3]) && row[3] > 0 ? Number(row[3].toFixed(2)) : cmp;
    const dayHigh = typeof row[4] === 'number' && Number.isFinite(row[4]) && row[4] > 0 ? Number(row[4].toFixed(2)) : cmp;
    const dayLow = typeof row[5] === 'number' && Number.isFinite(row[5]) && row[5] > 0 ? Number(row[5].toFixed(2)) : cmp;
    const volume = typeof row[6] === 'number' && Number.isFinite(row[6]) ? Math.round(row[6]) : 0;
    const high52 = typeof row[7] === 'number' && Number.isFinite(row[7]) ? Number(row[7].toFixed(2)) : null;
    const low52 = typeof row[8] === 'number' && Number.isFinite(row[8]) ? Number(row[8].toFixed(2)) : null;
    const tvTime = typeof row[9] === 'number' && row[9] > 0 ? row[9] : Math.floor(Date.now() / 1000);
    const dayChange = Number((cmp - prevClose).toFixed(2));
    const dayChangePct = typeof row[1] === 'number' && Number.isFinite(row[1])
      ? Number(row[1].toFixed(2))
      : (prevClose > 0 ? Number(((dayChange / prevClose) * 100).toFixed(2)) : 0);

    return {
      ok: true,
      payload: {
        symbol: symbolOut,
        exchange: exchangeOut,
        cmp,
        dayOpen,
        dayHigh,
        dayLow,
        prevClose,
        high52,
        low52,
        volume,
        dayChange,
        dayChangePct,
        isGain: dayChange >= 0,
        delayedMinutes: 15,
        marketTime: tvTime,
        timestamp: Date.now()
      }
    };
  } catch (_) {
    return { ok: false };
  }
}

async function tryFetchMcxCommodityQuote(rawSym) {
  const cleanSym = String(rawSym || '').toUpperCase().replace(/^MCX:/, '').trim();
  const ticker = cleanSym === 'GOLD1!' || cleanSym === 'GOLD'
    ? 'MCX:GOLD1!'
    : cleanSym === 'SILVER1!' || cleanSym === 'SILVER'
    ? 'MCX:SILVER1!'
    : `MCX:${cleanSym}`;
  return tryFetchTradingViewQuote(ticker, ticker.replace(/^MCX:/, ''), 'MCX', 'futures');
}

async function resolveQuotePayload(rawSym, exchange, bseCode) {
  if (rawSym === 'GIFTNIFTY' || rawSym === 'NSEIX:NIFTY1!') {
    const giftAttempt = await tryFetchGiftNiftyQuote();
    return giftAttempt.ok ? giftAttempt : { ok: false, saw404Equivalent: false };
  }
  if (exchange === 'MCX' || rawSym.startsWith('MCX:')) {
    const mcxAttempt = await tryFetchMcxCommodityQuote(rawSym);
    return mcxAttempt.ok ? mcxAttempt : { ok: false, saw404Equivalent: false };
  }
  const tickerCandidates = buildTickerCandidates(rawSym, exchange, bseCode);
  let matched = null;
  let saw404Equivalent = false;

  for (const ticker of tickerCandidates) {
    const attempt = await tryFetchYahooChart(ticker);
    if (attempt.ok) {
      matched = attempt;
      break;
    }
    if (attempt.sawOkWithoutQuote) {
      saw404Equivalent = true;
    }
  }

  const tvMapped = TV_PRIMARY_QUOTES[String(rawSym || '').toUpperCase()];
  if (tvMapped) {
    const matchedTime = matched && matched.payload && Number(matched.payload.marketTime || 0);
    const nowSec = Math.floor(Date.now() / 1000);
    // Only fall back to TradingView if Yahoo failed OR Yahoo's quote is older than 20 minutes
    if (!matched || (matchedTime > 0 && nowSec - matchedTime > 1200)) {
      const tvAttempt = await tryFetchTradingViewQuote(tvMapped.tv, rawSym, tvMapped.ex, 'global');
      if (tvAttempt.ok) {
        const tvTime = Number((tvAttempt.payload && tvAttempt.payload.marketTime) || 0);
        if (!matched || tvTime > matchedTime) {
          return tvAttempt;
        }
      }
    }
  }

  if (!matched && (exchange === 'BSE' || /^\d+$/.test(bseCode || rawSym))) {
    const numCode = /^\d+$/.test(bseCode) ? bseCode : (/^\d+$/.test(rawSym) ? rawSym : '');
    if (numCode) {
      try {
        const mapRes = await fetch('https://stocks360.web.app/data/bse/code-map.json?v=1', {
          cf: { cacheTtlByStatus: { '200-299': 86400, '400-599': 0 }, cacheEverything: true }
        }).catch(() => null);
        if (mapRes && mapRes.ok) {
          const codeMap = await mapRes.json().catch(() => null);
          const mappedSym = codeMap && codeMap[numCode] ? String(codeMap[numCode]).trim().toUpperCase() : '';
          if (mappedSym) {
            for (const fbTicker of [`${mappedSym}.BO`, `${mappedSym}.NS`]) {
              const attempt = await tryFetchYahooChart(fbTicker);
              if (attempt.ok) {
                matched = attempt;
                break;
              }
            }
          }
        }
      } catch (_) {}
    }
  }

  if (!matched) {
    return { ok: false, saw404Equivalent };
  }

  const { result, meta } = matched;
  const cmp = Number(meta.regularMarketPrice.toFixed(2));
  const dayOpen = extractDayOpen(result, meta, cmp);
  const dayHigh = extractDayHigh(result, meta, cmp);
  const dayLow = extractDayLow(result, meta, cmp);
  const rqCloses = ((result && result.indicators && result.indicators.quote && result.indicators.quote[0] && result.indicators.quote[0].close) || []).filter(v => typeof v === 'number' && Number.isFinite(v));
  const prevClose = Number((
    (typeof meta.regularMarketPreviousClose === 'number' && meta.regularMarketPreviousClose > 0 ? meta.regularMarketPreviousClose : null)
    || (rqCloses.length >= 2 ? rqCloses[rqCloses.length - 2] : null)
    || (typeof meta.previousClose === 'number' && meta.previousClose > 0 ? meta.previousClose : null)
    || meta.chartPreviousClose
    || cmp
  ).toFixed(2));
  const high52 = typeof meta.fiftyTwoWeekHigh === 'number' && Number.isFinite(meta.fiftyTwoWeekHigh)
    ? Number(meta.fiftyTwoWeekHigh.toFixed(2))
    : null;
  const low52 = typeof meta.fiftyTwoWeekLow === 'number' && Number.isFinite(meta.fiftyTwoWeekLow)
    ? Number(meta.fiftyTwoWeekLow.toFixed(2))
    : null;
  const dayChange = Number((cmp - prevClose).toFixed(2));
  const dayChangePct = prevClose > 0 ? Number(((dayChange / prevClose) * 100).toFixed(2)) : 0;

  return {
    ok: true,
    payload: {
      symbol: rawSym || bseCode,
      exchange,
      cmp,
      dayOpen,
      dayHigh,
      dayLow,
      prevClose,
      high52,
      low52,
      dayChange,
      dayChangePct,
      isGain: dayChange >= 0,
      delayedMinutes: 15,
      marketTime: meta.regularMarketTime || null,
      timestamp: Date.now()
    }
  };
}

    // -------------------------------------------------------------
    // 15-MINUTE DELAYED BATCH QUOTE PROXY (/quotes)
    // -------------------------------------------------------------
    if (url.pathname === '/quotes') {
      const rawList = (url.searchParams.get('symbols') || '').split(',').map(s => s.trim().toUpperCase()).filter(Boolean);
      const uniqueSyms = Array.from(new Set(rawList)).slice(0, 25);
      const exchange = (url.searchParams.get('exchange') || 'NSE').trim().toUpperCase();
      const slotParam = (url.searchParams.get('slot') || '').trim();

      if (uniqueSyms.length === 0) {
        return new Response(JSON.stringify({ error: 'Missing symbols parameter' }), {
          status: 400,
          headers: { ...headers, 'Content-Type': 'application/json' }
        });
      }

      const cacheKey = new Request(url.toString(), request);
      const cache = caches.default;
      const cachedResponse = await cache.match(cacheKey);
      if (cachedResponse) {
        return cachedResponse;
      }

      try {
        const quotes = {};
        await Promise.all(
          uniqueSyms.map(async (sym) => {
            const bseCode = exchange === 'BSE' && /^\d+$/.test(sym) ? sym : '';
            const res = await resolveQuotePayload(sym, exchange, bseCode);
            if (res.ok) {
              quotes[sym] = res.payload;
            }
          })
        );

        const ttl = slotParam ? 300 : EDGE_CACHE_SECONDS;
        const response = new Response(JSON.stringify({
          exchange,
          count: Object.keys(quotes).length,
          delayedMinutes: 15,
          timestamp: Date.now(),
          quotes
        }), {
          status: 200,
          headers: {
            ...headers,
            'Content-Type': 'application/json',
            'Cache-Control': `public, max-age=${ttl}`
          }
        });

        ctx.waitUntil(cache.put(cacheKey, response.clone()));
        return response;
      } catch (_) {
        return new Response(JSON.stringify({ error: 'Batch quote proxy error' }), {
          status: 500,
          headers: { ...headers, 'Content-Type': 'application/json' }
        });
      }
    }

    // -------------------------------------------------------------
    // US STOCKS: SEC EDGAR MASTER TICKER DIRECTORY (/api/us-tickers)
    // -------------------------------------------------------------
    if (url.pathname === '/api/us-tickers') {
      const cacheKey = new Request(url.toString(), request);
      const cache = caches.default;
      const cached = await cache.match(cacheKey);
      if (cached) return cached;

      try {
        const secRes = await fetch('https://www.sec.gov/files/company_tickers.json', {
          headers: {
            'User-Agent': 'Stocks360/1.0 (contact@stocks360.app)',
            'Accept': 'application/json'
          }
        });
        if (!secRes.ok) {
          return new Response(JSON.stringify({ error: 'SEC ticker directory unavailable' }), {
            status: 502,
            headers: { ...headers, 'Content-Type': 'application/json' }
          });
        }
        const rawObj = await secRes.json();
        const list = [];
        for (const k of Object.keys(rawObj)) {
          const item = rawObj[k];
          if (item && item.ticker && item.title) {
            list.push({
              s: String(item.ticker).toUpperCase(),
              n: String(item.title),
              c: String(item.cik_str).padStart(10, '0')
            });
          }
        }
        const response = new Response(JSON.stringify({ count: list.length, tickers: list }), {
          status: 200,
          headers: {
            ...headers,
            'Content-Type': 'application/json',
            'Cache-Control': 'public, max-age=86400'
          }
        });
        ctx.waitUntil(cache.put(cacheKey, response.clone()));
        return response;
      } catch (err) {
        return new Response(JSON.stringify({ error: 'US ticker fetch failed', details: err.message }), {
          status: 500,
          headers: { ...headers, 'Content-Type': 'application/json' }
        });
      }
    }

    // -------------------------------------------------------------
    // US STOCKS: FULL COMPANY PROFILE, METRICS, TECHNICALS & NEWS (/api/us-stock)
    // -------------------------------------------------------------
    if (url.pathname === '/api/us-stock') {
      const rawSym = (url.searchParams.get('symbol') || '').trim().toUpperCase();
      if (!rawSym) {
        return new Response(JSON.stringify({ error: 'Missing symbol parameter' }), {
          status: 400,
          headers: { ...headers, 'Content-Type': 'application/json' }
        });
      }

      const cacheKey = new Request(url.toString(), request);
      const cache = caches.default;
      const cached = await cache.match(cacheKey);
      if (cached) return cached;

      const token = env.FINNHUB_API_KEY || '';
      const yahooSym = rawSym.replace(/\./g, '-');
      const toDt = new Date();
      const fromDt = new Date(toDt.getTime() - 14 * 86400000);
      const toStr = toDt.toISOString().slice(0, 10);
      const fromStr = fromDt.toISOString().slice(0, 10);

      try {
        const yahooUrl = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(yahooSym)}?interval=1d&range=1y`;
        const reqs = [
          fetch(yahooUrl, {
            headers: {
              'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
              'Accept': 'application/json'
            }
          }).then(r => r.ok ? r.json() : null).catch(() => null)
        ];

        if (token) {
          reqs.push(
            fetch(`https://finnhub.io/api/v1/stock/profile2?symbol=${encodeURIComponent(rawSym)}&token=${encodeURIComponent(token)}`).then(r => r.ok ? r.json() : null).catch(() => null),
            fetch(`https://finnhub.io/api/v1/stock/metric?symbol=${encodeURIComponent(rawSym)}&metric=all&token=${encodeURIComponent(token)}`).then(r => r.ok ? r.json() : null).catch(() => null),
            fetch(`https://finnhub.io/api/v1/company-news?symbol=${encodeURIComponent(rawSym)}&from=${fromStr}&to=${toStr}&token=${encodeURIComponent(token)}`).then(r => r.ok ? r.json() : null).catch(() => null)
          );
        }

        const [yJson, profile, metricRes, newsRes] = await Promise.all(reqs);
        const result = yJson && yJson.chart && Array.isArray(yJson.chart.result) ? yJson.chart.result[0] : null;
        const meta = result && result.meta ? result.meta : null;

        if (!meta && (!profile || !profile.name)) {
          return new Response(JSON.stringify({ error: 'US symbol not found', symbol: rawSym }), {
            status: 404,
            headers: { ...headers, 'Content-Type': 'application/json' }
          });
        }

        const rawTimestamps = (result && Array.isArray(result.timestamp)) ? result.timestamp : [];
        const rawOpens = (result && result.indicators && result.indicators.quote && result.indicators.quote[0] && result.indicators.quote[0].open) || [];
        const rawCloses = (result && result.indicators && result.indicators.quote && result.indicators.quote[0] && result.indicators.quote[0].close) || [];
        const rawHighs = (result && result.indicators && result.indicators.quote && result.indicators.quote[0] && result.indicators.quote[0].high) || [];
        const rawLows = (result && result.indicators && result.indicators.quote && result.indicators.quote[0] && result.indicators.quote[0].low) || [];
        const rawVols = (result && result.indicators && result.indicators.quote && result.indicators.quote[0] && result.indicators.quote[0].volume) || [];
        const chartSeries = [];
        for (let i = 0; i < rawCloses.length; i++) {
          const c = rawCloses[i];
          const t = rawTimestamps[i];
          if (typeof c === 'number' && Number.isFinite(c) && typeof t === 'number') {
            chartSeries.push({ t, c: Number(c.toFixed(2)) });
          }
        }
        const closes = chartSeries.map(pt => pt.c);
        const cmp = meta && typeof meta.regularMarketPrice === 'number'
          ? Number(meta.regularMarketPrice.toFixed(2))
          : (closes.length ? Number(closes[closes.length - 1].toFixed(2)) : null);
        const prevClose = meta
          ? Number((
              (typeof meta.regularMarketPreviousClose === 'number' && meta.regularMarketPreviousClose > 0 ? meta.regularMarketPreviousClose : null)
              || (typeof meta.previousClose === 'number' && meta.previousClose > 0 ? meta.previousClose : null)
              || (closes.length >= 2 ? closes[closes.length - 2] : null)
              || cmp
              || 0
            ).toFixed(2))
          : (closes.length >= 2 ? Number(closes[closes.length - 2].toFixed(2)) : cmp);
        const dayChange = cmp != null && prevClose != null ? Number((cmp - prevClose).toFixed(2)) : 0;
        const dayChangePct = prevClose > 0 ? Number(((dayChange / prevClose) * 100).toFixed(2)) : 0;

        const pctBack = (daysBack) => {
          if (cmp == null || closes.length <= daysBack) return null;
          const base = closes[closes.length - 1 - daysBack];
          return base > 0 ? Number((((cmp - base) / base) * 100).toFixed(2)) : null;
        };
        const latestYear = chartSeries.length ? new Date(chartSeries[chartSeries.length - 1].t * 1000).getUTCFullYear() : null;
        const ytdPt = latestYear ? chartSeries.find(pt => new Date(pt.t * 1000).getUTCFullYear() === latestYear) : null;
        const returns = {
          ret1W: pctBack(5),
          ret1M: pctBack(21),
          ret3M: pctBack(63),
          ret6M: pctBack(126),
          retYTD: (cmp != null && ytdPt && ytdPt.c > 0) ? Number((((cmp - ytdPt.c) / ytdPt.c) * 100).toFixed(2)) : null,
          ret1Y: (cmp != null && closes.length >= 200 && closes[0] > 0) ? Number((((cmp - closes[0]) / closes[0]) * 100).toFixed(2)) : null
        };

        const sma = (arr, n) => arr.length >= n ? Number((arr.slice(-n).reduce((a, b) => a + b, 0) / n).toFixed(2)) : null;
        const ema = (arr, n) => {
          if (arr.length < n) return null;
          const k = 2 / (n + 1);
          let val = arr.slice(0, n).reduce((a, b) => a + b, 0) / n;
          for (let i = n; i < arr.length; i++) val = arr[i] * k + val * (1 - k);
          return Number(val.toFixed(2));
        };
        const calcRsi = (arr, n = 14) => {
          if (arr.length <= n) return null;
          let gains = 0, losses = 0;
          for (let i = 1; i <= n; i++) {
            const diff = arr[i] - arr[i - 1];
            if (diff >= 0) gains += diff; else losses -= diff;
          }
          let avgG = gains / n, avgL = losses / n;
          for (let i = n + 1; i < arr.length; i++) {
            const diff = arr[i] - arr[i - 1];
            avgG = (avgG * (n - 1) + (diff > 0 ? diff : 0)) / n;
            avgL = (avgL * (n - 1) + (diff < 0 ? -diff : 0)) / n;
          }
          if (avgL === 0) return 100;
          return Number((100 - 100 / (1 + avgG / avgL)).toFixed(2));
        };
        const emaSeries = (arr, n) => {
          if (arr.length < n) return [];
          const k = 2 / (n + 1);
          const out = new Array(arr.length).fill(null);
          let val = arr.slice(0, n).reduce((a, b) => a + b, 0) / n;
          out[n - 1] = val;
          for (let i = n; i < arr.length; i++) {
            val = arr[i] * k + val * (1 - k);
            out[i] = val;
          }
          return out;
        };
        const ema12Arr = emaSeries(closes, 12);
        const ema26Arr = emaSeries(closes, 26);
        let macdLine = null, macdSignal = null, macdHist = null;
        const macdRaw = [];
        for (let i = 0; i < closes.length; i++) {
          if (ema12Arr[i] != null && ema26Arr[i] != null) macdRaw.push(ema12Arr[i] - ema26Arr[i]);
        }
        if (macdRaw.length >= 9) {
          const sigArr = emaSeries(macdRaw, 9);
          const lastM = macdRaw[macdRaw.length - 1];
          const lastS = sigArr[sigArr.length - 1];
          macdLine = Number(lastM.toFixed(2));
          macdSignal = lastS != null ? Number(lastS.toFixed(2)) : null;
          macdHist = lastS != null ? Number((lastM - lastS).toFixed(2)) : null;
        } else if (macdRaw.length) {
          macdLine = Number(macdRaw[macdRaw.length - 1].toFixed(2));
        }
        const ema12 = ema(closes, 12);
        const ema26 = ema(closes, 26);
        const sma20 = sma(closes, 20);
        const sma50 = sma(closes, 50);
        const sma200 = sma(closes, 200);
        const ema20 = ema(closes, 20);
        const ema50 = ema(closes, 50);
        const ema200 = ema(closes, 200);
        const rsi14 = calcRsi(closes, 14);

        let bbUpper = null, bbLower = null;
        if (sma20 != null && closes.length >= 20) {
          const last20 = closes.slice(-20);
          const variance = last20.reduce((s, v) => s + Math.pow(v - sma20, 2), 0) / 20;
          const std20 = Math.sqrt(variance);
          bbUpper = Number((sma20 + 2 * std20).toFixed(2));
          bbLower = Number((sma20 - 2 * std20).toFixed(2));
        }

        let atr14 = null;
        const ohlcClean = [];
        for (let i = 0; i < rawCloses.length; i++) {
          if (typeof rawCloses[i] === 'number' && typeof rawHighs[i] === 'number' && typeof rawLows[i] === 'number') {
            ohlcClean.push({ c: rawCloses[i], h: rawHighs[i], l: rawLows[i] });
          }
        }
        if (ohlcClean.length >= 15) {
          const trs = [];
          for (let i = 1; i < ohlcClean.length; i++) {
            const cur = ohlcClean[i];
            const prevC = ohlcClean[i - 1].c;
            trs.push(Math.max(cur.h - cur.l, Math.abs(cur.h - prevC), Math.abs(cur.l - prevC)));
          }
          if (trs.length >= 14) {
            atr14 = Number((trs.slice(-14).reduce((a, b) => a + b, 0) / 14).toFixed(2));
          }
        }

        let pivotPoints = null;
        if (ohlcClean.length >= 2) {
          const bar = ohlcClean[ohlcClean.length - 2];
          const p = (bar.h + bar.l + bar.c) / 3;
          const rng = bar.h - bar.l;
          pivotPoints = {
            p: Number(p.toFixed(2)),
            r1: Number((2 * p - bar.l).toFixed(2)),
            r2: Number((p + rng).toFixed(2)),
            r3: Number((bar.h + 2 * (p - bar.l)).toFixed(2)),
            s1: Number((2 * p - bar.h).toFixed(2)),
            s2: Number((p - rng).toFixed(2)),
            s3: Number((bar.l - 2 * (bar.h - p)).toFixed(2))
          };
        }
        const validOpens = rawOpens.filter(v => typeof v === 'number' && Number.isFinite(v));
        const validHighs = rawHighs.filter(v => typeof v === 'number' && Number.isFinite(v));
        const validLows = rawLows.filter(v => typeof v === 'number' && Number.isFinite(v));
        const latestOpen = validOpens.length ? Number(validOpens[validOpens.length - 1].toFixed(2)) : null;
        const latestHigh = validHighs.length ? Number(validHighs[validHighs.length - 1].toFixed(2)) : null;
        const latestLow = validLows.length ? Number(validLows[validLows.length - 1].toFixed(2)) : null;
        const validVols = rawVols.filter(v => typeof v === 'number' && Number.isFinite(v));
        const latestVol = validVols.length ? validVols[validVols.length - 1] : null;
        const avgVol10 = validVols.length >= 10 ? Math.round(validVols.slice(-10).reduce((a, b) => a + b, 0) / 10) : null;

        const m = (metricRes && metricRes.metric) || {};
        const payload = {
          symbol: rawSym,
          name: (profile && profile.name) || (meta && (meta.longName || meta.shortName)) || rawSym,
          exchange: (profile && profile.exchange) || (meta && meta.fullExchangeName) || 'US',
          currency: 'USD',
          sector: (profile && profile.finnhubIndustry) || '',
          website: (profile && profile.weburl) || '',
          logo: (profile && profile.logo) || '',
          ipo: (profile && profile.ipo) || '',
          quote: {
            cmp,
            dayOpen: (meta && typeof meta.regularMarketDayOpen === 'number') ? Number(meta.regularMarketDayOpen.toFixed(2)) : (latestOpen != null ? latestOpen : cmp),
            dayHigh: (meta && typeof meta.regularMarketDayHigh === 'number') ? Number(meta.regularMarketDayHigh.toFixed(2)) : (latestHigh != null ? latestHigh : cmp),
            dayLow: (meta && typeof meta.regularMarketDayLow === 'number') ? Number(meta.regularMarketDayLow.toFixed(2)) : (latestLow != null ? latestLow : cmp),
            prevClose,
            high52: (meta && typeof meta.fiftyTwoWeekHigh === 'number') ? Number(meta.fiftyTwoWeekHigh.toFixed(2)) : (m['52WeekHigh'] || null),
            low52: (meta && typeof meta.fiftyTwoWeekLow === 'number') ? Number(meta.fiftyTwoWeekLow.toFixed(2)) : (m['52WeekLow'] || null),
            dayChange,
            dayChangePct,
            volume: latestVol,
            avgVol10,
            marketTime: meta ? meta.regularMarketTime || null : null
          },
          fundamentals: {
            marketCapM: (profile && profile.marketCapitalization) || m.marketCapitalization || null,
            peTTM: m.peTTM || m.peNormalizedAnnual || null,
            forwardPE: m.forwardPE || null,
            pbAnnual: m.pbAnnual || m.pbQuarterly || null,
            psTTM: m.psTTM || null,
            roeTTM: m.roeTTM || null,
            roaTTM: m.roaTTM || null,
            debtToEquity: m['totalDebt/totalEquityAnnual'] || m['totalDebt/totalEquityQuarterly'] || null,
            currentRatioQ: m.currentRatioQuarterly || m.currentRatioAnnual || null,
            dividendYieldPct: m.dividendYieldIndicatedAnnual || null,
            epsTTM: m.epsTTM || null,
            grossMarginTTM: m.grossMarginTTM || null,
            netMarginTTM: m.netProfitMarginTTM || null,
            operatingMarginTTM: m.operatingMarginTTM || null,
            beta: m.beta || null
          },
          returns,
          chart: chartSeries,
          technicals: {
            sma20, sma50, sma200,
            ema20, ema50, ema200,
            rsi14,
            macdLine,
            macdSignal,
            macdHist,
            bbUpper,
            bbLower,
            atr14,
            pivotPoints,
            goldenCross: (sma50 != null && sma200 != null) ? sma50 > sma200 : null
          },
          news: Array.isArray(newsRes) ? newsRes.slice(0, 10).map(n => ({
            headline: n.headline || '',
            source: n.source || '',
            url: n.url || '',
            datetime: n.datetime || 0,
            summary: n.summary || ''
          })) : [],
          timestamp: Date.now()
        };

        const response = new Response(JSON.stringify(payload), {
          status: 200,
          headers: {
            ...headers,
            'Content-Type': 'application/json',
            'Cache-Control': 'public, max-age=900'
          }
        });
        ctx.waitUntil(cache.put(cacheKey, response.clone()));
        return response;
      } catch (err) {
        return new Response(JSON.stringify({ error: 'US stock analysis error', details: err.message }), {
          status: 500,
          headers: { ...headers, 'Content-Type': 'application/json' }
        });
      }
    }

    // -------------------------------------------------------------
    // US STOCKS: SEC EDGAR 10-K / 10-Q FINANCIALS (/api/us-financials)
    // -------------------------------------------------------------
    if (url.pathname === '/api/us-financials') {
      let cik = (url.searchParams.get('cik') || '').replace(/\D/g, '');
      const rawSym = (url.searchParams.get('symbol') || '').trim().toUpperCase();
      if (!cik && !rawSym) {
        return new Response(JSON.stringify({ error: 'Missing cik or symbol' }), {
          status: 400,
          headers: { ...headers, 'Content-Type': 'application/json' }
        });
      }

      const cacheKey = new Request(url.toString(), request);
      const cache = caches.default;
      const cached = await cache.match(cacheKey);
      if (cached) return cached;

      try {
        if (!cik && rawSym) {
          const secTickersRes = await fetch('https://www.sec.gov/files/company_tickers.json', {
            headers: { 'User-Agent': 'Stocks360/1.0 (contact@stocks360.app)' }
          });
          if (secTickersRes.ok) {
            const obj = await secTickersRes.json();
            for (const k of Object.keys(obj)) {
              if (obj[k] && String(obj[k].ticker).toUpperCase() === rawSym) {
                cik = String(obj[k].cik_str);
                break;
              }
            }
          }
        }
        if (!cik) {
          return new Response(JSON.stringify({ symbol: rawSym, cik: '', currency: 'USD', standard: 'N/A', annual: {}, quarterly: {}, timestamp: Date.now() }), {
            status: 200,
            headers: { ...headers, 'Content-Type': 'application/json', 'Cache-Control': 'public, max-age=86400' }
          });
        }

        const cik10 = cik.padStart(10, '0');
        const factsRes = await fetch(`https://data.sec.gov/api/xbrl/companyfacts/CIK${cik10}.json`, {
          headers: {
            'User-Agent': 'Stocks360/1.0 (contact@stocks360.app)',
            'Accept': 'application/json'
          }
        });
        if (factsRes.status === 404) {
          const emptyRes = new Response(JSON.stringify({ symbol: rawSym, cik: cik10, currency: 'USD', standard: 'N/A', annual: {}, quarterly: {}, timestamp: Date.now() }), {
            status: 200,
            headers: { ...headers, 'Content-Type': 'application/json', 'Cache-Control': 'public, max-age=86400' }
          });
          ctx.waitUntil(cache.put(cacheKey, emptyRes.clone()));
          return emptyRes;
        }
        if (!factsRes.ok) {
          return new Response(JSON.stringify({ error: 'SEC XBRL facts unavailable' }), {
            status: 502,
            headers: { ...headers, 'Content-Type': 'application/json' }
          });
        }
        const factsJson = await factsRes.json();
        const factsRoot = (factsJson && factsJson.facts) || {};
        const usGaap = factsRoot['us-gaap'] || {};
        const ifrs = factsRoot['ifrs-full'] || {};
        const useIfrs = Object.keys(usGaap).length === 0 && Object.keys(ifrs).length > 0;
        const taxonomy = useIfrs ? ifrs : usGaap;
        const annForm = useIfrs ? '20-F' : '10-K';
        const qtrForm = useIfrs ? '6-K' : '10-Q';

        let detectedCurrency = 'USD';
        const pickSeries = (tags, preferUnit, formType, limit) => {
          const map = new Map();
          for (const tag of tags) {
            const unitsObj = taxonomy[tag] && taxonomy[tag].units;
            if (!unitsObj) continue;
            let unitKey = unitsObj[preferUnit] ? preferUnit : null;
            if (!unitKey) {
              const keys = Object.keys(unitsObj);
              unitKey = preferUnit === 'USD/shares'
                ? keys.find(k => k.endsWith('/shares'))
                : keys.find(k => k !== 'shares' && !k.includes('/'));
            }
            if (!unitKey || !Array.isArray(unitsObj[unitKey])) continue;
            if (preferUnit === 'USD' && unitKey) detectedCurrency = unitKey;

            for (const item of unitsObj[unitKey]) {
              if (item && item.form === formType && typeof item.val === 'number' && item.end) {
                if (formType === '10-Q') {
                  if (item.frame && !/Q\d$/.test(item.frame)) continue;
                  if (item.start) {
                    const qDays = (new Date(item.end) - new Date(item.start)) / 86400000;
                    if (qDays < 70 || qDays > 110) continue; // Standalone 3-month quarter only
                  }
                }
                if ((formType === '10-K' || formType === '20-F') && item.start) {
                  const days = (new Date(item.end) - new Date(item.start)) / 86400000;
                  if (days < 300) continue; // Ensure full-year duration
                }
                const key = item.end;
                if (!map.has(key)) map.set(key, { end: item.end, val: item.val, fy: item.fy || '', fp: item.fp || '' });
              }
            }
          }
          return Array.from(map.values()).sort((a, b) => b.end.localeCompare(a.end)).slice(0, limit);
        };

        const revTags = ['RevenueFromContractWithCustomerExcludingAssessedTax', 'Revenues', 'SalesRevenueNet', 'Revenue'];
        const gpTags = ['GrossProfit'];
        const opIncTags = ['OperatingIncomeLoss', 'ProfitLossFromOperatingActivities'];
        const niTags = ['NetIncomeLoss', 'ProfitLoss'];
        const epsTags = ['EarningsPerShareDiluted', 'EarningsPerShareBasic', 'DilutedEarningsLossPerShare', 'BasicEarningsLossPerShare'];
        const cashTags = ['CashAndCashEquivalentsAtCarryingValue', 'CashCashEquivalentsRestrictedCashAndRestrictedCashEquivalents', 'CashAndCashEquivalents'];
        const assetsTags = ['Assets'];
        const liabTags = ['Liabilities'];
        const debtTags = ['LongTermDebtNoncurrent', 'LongTermDebt', 'DebtCurrent', 'Borrowings'];
        const eqTags = ['StockholdersEquity', 'Equity'];
        const ocfTags = ['NetCashProvidedByUsedInOperatingActivities', 'CashFlowsFromUsedInOperatingActivities'];
        const capexTags = ['PaymentsToAcquirePropertyPlantAndEquipment', 'PurchaseOfPropertyPlantAndEquipmentClassifiedAsInvestingActivities'];

        const annOcf = pickSeries(ocfTags, 'USD', annForm, 5);
        const annCapex = pickSeries(capexTags, 'USD', annForm, 5);
        const capexByEnd = new Map(annCapex.map(it => [it.end, it.val]));
        const annFcf = annOcf
          .filter(it => capexByEnd.has(it.end))
          .map(it => ({ end: it.end, val: it.val - Math.abs(capexByEnd.get(it.end)), fy: it.fy, fp: it.fp }));

        const out = {
          symbol: rawSym,
          cik: cik10,
          currency: detectedCurrency,
          standard: useIfrs ? 'IFRS (20-F)' : 'US-GAAP',
          annual: {
            revenue: pickSeries(revTags, 'USD', annForm, 5),
            grossProfit: pickSeries(gpTags, 'USD', annForm, 5),
            operatingIncome: pickSeries(opIncTags, 'USD', annForm, 5),
            netIncome: pickSeries(niTags, 'USD', annForm, 5),
            eps: pickSeries(epsTags, 'USD/shares', annForm, 5),
            cash: pickSeries(cashTags, 'USD', annForm, 5),
            assets: pickSeries(assetsTags, 'USD', annForm, 5),
            liabilities: pickSeries(liabTags, 'USD', annForm, 5),
            debt: pickSeries(debtTags, 'USD', annForm, 5),
            equity: pickSeries(eqTags, 'USD', annForm, 5),
            operatingCashFlow: annOcf,
            capex: annCapex,
            freeCashFlow: annFcf
          },
          quarterly: {
            revenue: pickSeries(revTags, 'USD', qtrForm, 6),
            grossProfit: pickSeries(gpTags, 'USD', qtrForm, 6),
            operatingIncome: pickSeries(opIncTags, 'USD', qtrForm, 6),
            netIncome: pickSeries(niTags, 'USD', qtrForm, 6),
            eps: pickSeries(epsTags, 'USD/shares', qtrForm, 6)
          },
          timestamp: Date.now()
        };

        const response = new Response(JSON.stringify(out), {
          status: 200,
          headers: {
            ...headers,
            'Content-Type': 'application/json',
            'Cache-Control': 'public, max-age=86400'
          }
        });
        ctx.waitUntil(cache.put(cacheKey, response.clone()));
        return response;
      } catch (err) {
        return new Response(JSON.stringify({ error: 'SEC financials error', details: err.message }), {
          status: 500,
          headers: { ...headers, 'Content-Type': 'application/json' }
        });
      }
    }

    // -------------------------------------------------------------
    // US STOCKS: PEERS COMPARISON (/api/us-peers)
    // -------------------------------------------------------------
    if (url.pathname === '/api/us-peers') {
      const rawSym = (url.searchParams.get('symbol') || '').trim().toUpperCase();
      if (!rawSym) {
        return new Response(JSON.stringify({ error: 'Missing symbol parameter' }), {
          status: 400,
          headers: { ...headers, 'Content-Type': 'application/json' }
        });
      }

      const cacheKey = new Request(url.toString(), request);
      const cache = caches.default;
      const cached = await cache.match(cacheKey);
      if (cached) return cached;

      const token = env.FINNHUB_API_KEY || '';
      if (!token) {
        return new Response(JSON.stringify({ symbol: rawSym, peers: [] }), {
          status: 200,
          headers: { ...headers, 'Content-Type': 'application/json' }
        });
      }

      try {
        const pRes = await fetch(`https://finnhub.io/api/v1/stock/peers?symbol=${encodeURIComponent(rawSym)}&token=${encodeURIComponent(token)}`);
        const pArr = pRes.ok ? await pRes.json() : [];
        const peerSyms = Array.isArray(pArr)
          ? pArr
              .map(s => String(s || '').trim().toUpperCase())
              .filter(s => s && s !== rawSym && /^[A-Z0-9-]{1,6}$/.test(s))
              .slice(0, 8)
          : [];

        const quotes = await Promise.all(
          peerSyms.map(async (sym) => {
            const res = await resolveQuotePayload(sym, 'US', '');
            const q = res && res.ok ? res.payload : null;
            if (!q || typeof q.cmp !== 'number') return null;
            return {
              symbol: sym,
              cmp: q.cmp,
              dayChangePct: q.dayChangePct,
              high52: q.high52,
              low52: q.low52
            };
          })
        );

        const out = {
          symbol: rawSym,
          peers: quotes.filter(Boolean),
          timestamp: Date.now()
        };
        const response = new Response(JSON.stringify(out), {
          status: 200,
          headers: {
            ...headers,
            'Content-Type': 'application/json',
            'Cache-Control': 'public, max-age=900'
          }
        });
        ctx.waitUntil(cache.put(cacheKey, response.clone()));
        return response;
      } catch (err) {
        return new Response(JSON.stringify({ error: 'US peers error', details: err.message }), {
          status: 500,
          headers: { ...headers, 'Content-Type': 'application/json' }
        });
      }
    }

    // -------------------------------------------------------------
    // 15-MINUTE DELAYED QUOTE PROXY (/quote)
    // -------------------------------------------------------------
    if (url.pathname === '/api/range-history') {
      const rawSym = (url.searchParams.get('symbol') || '').trim().toUpperCase();
      const exchange = (url.searchParams.get('exchange') || 'NSE').trim().toUpperCase();
      const bseCode = (url.searchParams.get('bseCode') || '').trim();
      if (!rawSym) {
        return new Response(JSON.stringify({ error: 'Missing symbol parameter' }), {
          status: 400,
          headers: { ...headers, 'Content-Type': 'application/json' }
        });
      }

      const rangeKvKey = `range:${rawSym}:${exchange}:${bseCode || '-'}`;
      if (env && env.TTS_AUDIO_KV) {
        try {
          const kvCached = await env.TTS_AUDIO_KV.get(rangeKvKey, { type: 'text' });
          if (kvCached) {
            return new Response(kvCached, {
              status: 200,
              headers: {
                ...headers,
                'Content-Type': 'application/json',
                'Cache-Control': 'public, max-age=21600',
                'X-Range-Cache': 'KV-HIT'
              }
            });
          }
        } catch (_) {}
      }

      const candidates = buildTickerCandidates(rawSym, exchange, bseCode);
      if (exchange === 'NSE') {
        if (bseCode && !candidates.includes(`${bseCode}.BO`)) candidates.push(`${bseCode}.BO`);
        if (!candidates.includes(`${rawSym}.BO`)) candidates.push(`${rawSym}.BO`);
      }
      const hosts = ['query1.finance.yahoo.com', 'query2.finance.yahoo.com'];
      let bars = null;
      let resolvedTicker = '';

      for (const ticker of candidates) {
        for (const host of hosts) {
          try {
            const fetchChart = async (range, interval) => {
              const chartUrl = `https://${host}/v8/finance/chart/${encodeURIComponent(ticker)}?interval=${interval}&range=${range}`;
              const res = await fetch(chartUrl, {
                headers: {
                  'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
                  'Accept': 'application/json'
                }
              });
              if (!res || !res.ok) return [];
              const data = await res.json();
              const result = data && data.chart && Array.isArray(data.chart.result) ? data.chart.result[0] : null;
              const timestamps = result && Array.isArray(result.timestamp) ? result.timestamp : null;
              const quote = result && result.indicators && Array.isArray(result.indicators.quote) ? result.indicators.quote[0] : null;
              if (!timestamps || !quote || !Array.isArray(quote.high) || !Array.isArray(quote.low)) return [];
              const parsed = [];
              for (let i = 0; i < timestamps.length; i++) {
                const ts = timestamps[i];
                const hi = quote.high[i];
                const lo = quote.low[i];
                if (typeof ts !== 'number' || typeof hi !== 'number' || typeof lo !== 'number') continue;
                if (!Number.isFinite(hi) || !Number.isFinite(lo) || hi <= 0 || lo <= 0) continue;
                const iso = new Date(ts * 1000).toISOString().slice(0, 10);
                parsed.push([iso, Number(hi.toFixed(2)), Number(lo.toFixed(2))]);
              }
              return parsed;
            };

            const [dailyBars, weeklyBars] = await Promise.all([
              fetchChart('2y', '1d'),
              fetchChart('max', '1wk')
            ]);

            if (dailyBars.length > 0 || weeklyBars.length > 0) {
              const dailyStart = dailyBars.length > 0 ? dailyBars[0][0] : '9999-12-31';
              const olderWeekly = weeklyBars.filter((b) => b[0] < dailyStart);
              bars = olderWeekly.concat(dailyBars);
              resolvedTicker = ticker;
              break;
            }
          } catch (_) {}
        }
        if (bars) break;
      }

      if (!bars) {
        return new Response(JSON.stringify({ error: 'Historical range unavailable', symbol: rawSym, exchange }), {
          status: 404,
          headers: { ...headers, 'Content-Type': 'application/json' }
        });
      }

      const payloadStr = JSON.stringify({
        symbol: rawSym,
        exchange,
        ticker: resolvedTicker,
        bars
      });
      if (env && env.TTS_AUDIO_KV && ctx && typeof ctx.waitUntil === 'function') {
        ctx.waitUntil(env.TTS_AUDIO_KV.put(rangeKvKey, payloadStr, { expirationTtl: 86400 }));
      }

      return new Response(payloadStr, {
        status: 200,
        headers: {
          ...headers,
          'Content-Type': 'application/json',
          'Cache-Control': 'public, max-age=21600',
          'X-Range-Cache': 'MISS'
        }
      });
    }

    if (url.pathname === '/api/market-ai-pulse') {
      const nowParam = Number(url.searchParams.get('now'));
      const nowMs = (Number.isFinite(nowParam) && nowParam > 1e12) ? nowParam : Date.now();
      const getIstSlotStart = (tsMs, isIntradayMode) => {
        if (!isIntradayMode) {
          const s15 = 15 * 60 * 1000;
          return Math.floor(tsMs / s15) * s15;
        }
        // Anchor 30-minute intraday slots strictly to :15 and :45 IST (09:15 .. 15:45 IST)
        const s30 = 30 * 60 * 1000;
        const offset15 = 15 * 60 * 1000;
        return Math.floor((tsMs - offset15) / s30) * s30 + offset15;
      };
      const getIntradayBoundsMs = (istDateKey) => {
        const minMs = Date.parse(`${istDateKey}T09:15:00+05:30`);
        const maxMs = Date.parse(`${istDateKey}T15:45:00+05:30`);
        return { minMs, maxMs };
      };
      const rawSlot = parseInt(url.searchParams.get('slot') || '', 10);

      // Check NSE official trading holidays (cached 24h in Edge/KV)
      let nseHolidayDates = new Set();
      try {
        const holCacheKey = new Request('https://stocks360.in/data/market/nse-holidays.json', { method: 'GET' });
        const holRes = await fetch(holCacheKey, { cf: { cacheTtl: 86400, cacheEverything: true } }).catch(() => null);
        if (holRes && holRes.ok) {
          const holJson = await holRes.json().catch(() => null);
          if (holJson && Array.isArray(holJson.holidays)) {
            holJson.holidays.forEach((h) => {
              if (h && h.date) nseHolidayDates.add(String(h.date).trim());
            });
          }
        }
      } catch (_) {}

      const getIstInfo = (tsMs) => {
        const dt = new Date(tsMs);
        const parts = new Intl.DateTimeFormat('en-US', {
          timeZone: 'Asia/Kolkata',
          year: 'numeric',
          month: '2-digit',
          day: '2-digit',
          weekday: 'short',
          hour: '2-digit',
          minute: '2-digit',
          hour12: false,
          hourCycle: 'h23'
        }).formatToParts(dt);
        const gv = (t) => (parts.find((p) => p.type === t) || {}).value || '';
        const wd = gv('weekday');
        const hrRaw = parseInt(gv('hour'), 10);
        const hr = hrRaw === 24 ? 0 : hrRaw;
        const min = parseInt(gv('minute'), 10) || 0;
        const totalMins = hr * 60 + min;
        const istDateKey = new Intl.DateTimeFormat('en-CA', {
          timeZone: 'Asia/Kolkata',
          year: 'numeric',
          month: '2-digit',
          day: '2-digit'
        }).format(dt);
        const isWeekend = wd === 'Sat' || wd === 'Sun';
        const isHoliday = nseHolidayDates.has(istDateKey);
        const isTradingDay = !isWeekend && !isHoliday;
        const isMorningHours = isTradingDay && totalMins >= 390 && totalMins < 555; // 06:30 AM - 09:14 AM IST
        const isMarketHours = isTradingDay && totalMins >= 555 && totalMins < 960; // 09:15 AM - 03:59 PM IST
        let backDays = 0;
        if (wd === 'Sat') backDays = 1;
        else if (wd === 'Sun') backDays = 2;
        else if (isHoliday || totalMins < 390) backDays = wd === 'Mon' ? 3 : 1;
        while (backDays < 7) {
          const candDt = new Date(tsMs - backDays * 86400000);
          const candWd = new Intl.DateTimeFormat('en-US', { timeZone: 'Asia/Kolkata', weekday: 'short' }).format(candDt);
          const candKey = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit' }).format(candDt);
          if (candWd !== 'Sat' && candWd !== 'Sun' && !nseHolidayDates.has(candKey)) break;
          backDays += 1;
        }
        const morningDateKey = istDateKey;
        const morningDisplayDate = new Intl.DateTimeFormat('en-GB', {
          timeZone: 'Asia/Kolkata',
          day: '2-digit',
          month: '2-digit',
          year: 'numeric'
        }).format(dt);
        const eodDt = new Date(tsMs - backDays * 86400000);
        const eodParts = new Intl.DateTimeFormat('en-CA', {
          timeZone: 'Asia/Kolkata',
          year: 'numeric',
          month: '2-digit',
          day: '2-digit'
        }).format(eodDt);
        const eodDisplayDate = new Intl.DateTimeFormat('en-GB', {
          timeZone: 'Asia/Kolkata',
          day: '2-digit',
          month: '2-digit',
          year: 'numeric'
        }).format(eodDt);
        const eodPhase = (isTradingDay && totalMins >= 960 && totalMins < 1140) ? 'close' : 'final';
        return { isMorningHours, isMarketHours, isTradingDay, isHoliday, totalMins, isWeekend, morningDateKey, morningDisplayDate, eodDateKey: eodParts, eodDisplayDate, eodPhase };
      };

      const istInfo = getIstInfo(nowMs);
      const mode = istInfo.isMorningHours ? 'morning' : (istInfo.isMarketHours ? 'intraday' : 'eod');
      const slotMs = mode === 'intraday' ? (30 * 60 * 1000) : (15 * 60 * 1000);
      const rawSlotStart = Number.isFinite(rawSlot) && rawSlot > 1e11
        ? getIstSlotStart(rawSlot, mode === 'intraday')
        : (Number.isFinite(rawSlot) && rawSlot > 0 ? getIstSlotStart(rawSlot * (15 * 60 * 1000), mode === 'intraday') : getIstSlotStart(nowMs, mode === 'intraday'));
      const intradayBounds = getIntradayBoundsMs(istInfo.morningDateKey);
      const slotStart = mode === 'intraday'
        ? Math.min(intradayBounds.maxMs, Math.max(intradayBounds.minMs, rawSlotStart))
        : rawSlotStart;
      const cache = caches && caches.default ? caches.default : null;
      const cacheKeyUrl = new URL(url.origin + '/api/market-ai-pulse');
      cacheKeyUrl.searchParams.set('v', '27');
      if (mode === 'morning') {
        cacheKeyUrl.searchParams.set('morning', istInfo.morningDateKey);
      } else if (mode === 'intraday') {
        cacheKeyUrl.searchParams.set('slot', String(slotStart));
      } else {
        cacheKeyUrl.searchParams.set('eod', `${istInfo.eodDateKey}:${istInfo.eodPhase}`);
      }
      const cacheKey = new Request(cacheKeyUrl.toString(), { method: 'GET' });

      const forceRefreshPulse = url.searchParams.get('force') === '1' || url.searchParams.get('refresh') === '1';

      if (cache && !forceRefreshPulse) {
        const edgeHit = await cache.match(cacheKey);
        if (edgeHit) {
          const hitHeaders = new Headers(edgeHit.headers);
          Object.entries(headers).forEach(([k, v]) => hitHeaders.set(k, v));
          hitHeaders.set('X-AI-Pulse-Cache', 'EDGE-HIT');
          return new Response(edgeHit.body, { status: 200, headers: hitHeaders });
        }
      }

      const kvKey = mode === 'morning'
        ? `market:ai-mood:v27:morning:${istInfo.morningDateKey}`
        : (mode === 'intraday' ? `market:ai-mood:v27:${slotStart}` : `market:ai-mood:v27:eod:${istInfo.eodDateKey}:${istInfo.eodPhase}`);
      const latestKvKey = 'market:ai-mood:v27:latest';
      const liveFeedKvKey = `market:live-feed:v2:${istInfo.morningDateKey}`;
      const cacheMaxAge = mode === 'intraday' ? 1800 : 3600;
      const kvTtl = mode === 'intraday' ? 3600 : (mode === 'morning' ? 86400 : 345600);

      const dispatchMarketPulseTelegram = async (pulseObj, giftPayload) => {
        if (!((mode === 'morning' || mode === 'eod') && env && env.TELEGRAM_BOT_TOKEN && env.TTS_AUDIO_KV && pulseObj)) return;
        try {
          const sentKey = `tg:sent:${kvKey}`;
          const alreadySent = await env.TTS_AUDIO_KV.get(sentKey);
          if (alreadySent) return;

          let adminChatId = await env.TTS_AUDIO_KV.get('tg:admin:chat');
          if (!adminChatId) {
            const listed = await env.TTS_AUDIO_KV.list({ prefix: 'tg:user:', limit: 50 });
            for (const k of (listed && listed.keys ? listed.keys : [])) {
              const raw = await env.TTS_AUDIO_KV.get(k.name);
              if (!raw) continue;
              try {
                const info = JSON.parse(raw);
                if (info && String(info.email || '').toLowerCase() === 'gowrishankar7778@gmail.com' && info.chatId) {
                  adminChatId = info.chatId;
                  await env.TTS_AUDIO_KV.put('tg:admin:chat', String(adminChatId));
                  break;
                }
              } catch (_) {}
            }
          }
          if (!adminChatId) return;

          const label = mode === 'morning' ? 'Morning Market Outlook' : 'Market Snapshot';
          const mData = pulseObj.marketData || {};
          const topIdxRows = (Array.isArray(mData.indices) ? mData.indices : [])
            .filter((r) => r && /^(?:NIFTY 50|NIFTY BANK|(?:BSE )?SENSEX)$/i.test(String(r.name || '').trim()))
            .map((r) => {
              const px = Number(r.last !== undefined ? r.last : r.price);
              const pct = Number(r.changePct);
              const pxStr = Number.isFinite(px) ? px.toLocaleString('en-IN', { maximumFractionDigits: 2 }) : '--';
              const pctStr = Number.isFinite(pct) ? `${pct >= 0 ? '+' : ''}${pct.toFixed(2)}%` : '--';
              return `• ${r.name}: ${pxStr} (${pctStr})`;
            });
          const gCues = giftPayload || (mData.globalCues && mData.globalCues.giftNifty ? { cmp: mData.globalCues.giftNifty.last, dayChangePct: mData.globalCues.giftNifty.changePct } : null);
          if (mode === 'morning' && gCues) {
            const gPx = Number(gCues.cmp);
            const gPct = Number(gCues.dayChangePct);
            if (Number.isFinite(gPx)) {
              topIdxRows.push(`• GIFT Nifty: ${gPx.toLocaleString('en-IN', { maximumFractionDigits: 2 })} (${Number.isFinite(gPct) ? `${gPct >= 0 ? '+' : ''}${gPct.toFixed(2)}%` : '--'})`);
            }
          }
          const topIdx = topIdxRows.join('\n');
          const br = mData.breadth || {};
          const breadthLine = (mode === 'eod' && br.adv != null && br.adv !== '--' && br.dec != null && br.dec !== '--')
            ? `Breadth: ${br.adv} Adv / ${br.dec} Dec`
            : '';

          const rawText = String(pulseObj.analysis || '')
            .replace(/\r/g, '\n')
            .replace(/[•\-–]\s+/g, '\n')
            .trim();
          const candidateSentences = rawText
            .split(/(?:\n+|(?<=[.!?])\s+(?=[A-Z0-9]))/)
            .map((s) => s.replace(/\s+/g, ' ').trim())
            .filter((s) => s.length >= 25);
          const keyPoints = candidateSentences
            .slice(0, 5)
            .map((s) => `• ${s.length > 240 ? s.slice(0, 237).replace(/\s+\S*$/, '') + '...' : s}`)
            .join('\n');

          const watchLines = (mode === 'morning' && Array.isArray(pulseObj.stocksToWatch) && pulseObj.stocksToWatch.length > 0)
            ? pulseObj.stocksToWatch.slice(0, 4).map((w) => `• ${w.symbol}: ${String(w.note || '').slice(0, 140)}`).join('\n')
            : '';

          const lines = [
            `Stocks 360 AI — ${label}`,
            pulseObj.headline ? `\n${pulseObj.headline}` : '',
            [pulseObj.mood ? `Mood: ${pulseObj.mood}` : '', breadthLine].filter(Boolean).join(' | '),
            topIdx ? `\n${topIdx}` : '',
            keyPoints ? `\nKey Points:\n${keyPoints}` : '',
            watchLines ? `\nStocks to Watch:\n${watchLines}` : '',
            `\nRead full ${label} & listen on Stocks 360:\nhttps://stocks360.web.app/market-mood.html#mm-dispatch`
          ].filter(Boolean);

          const tgResp = await fetch(`https://api.telegram.org/bot${env.TELEGRAM_BOT_TOKEN.trim()}/sendMessage`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              chat_id: adminChatId,
              text: lines.join('\n'),
              disable_web_page_preview: true
            })
          });
          const tgData = await tgResp.json().catch(() => ({}));
          if (tgResp.ok && tgData && tgData.ok) {
            await env.TTS_AUDIO_KV.put(sentKey, new Date().toISOString(), { expirationTtl: 172800 });
          }
        } catch (_) {}
      };

      if (env && env.TTS_AUDIO_KV && !forceRefreshPulse) {
        const kvSlot = await env.TTS_AUDIO_KV.get(kvKey, 'json').catch(() => null);
        if (kvSlot && kvSlot.analysis && kvSlot.aiProvider !== 'fallback-template') {
          const kvRes = new Response(JSON.stringify(kvSlot), {
            status: 200,
            headers: {
              ...headers,
              'Content-Type': 'application/json',
              'Cache-Control': `public, max-age=${cacheMaxAge}`,
              'X-AI-Pulse-Cache': 'KV-HIT'
            }
          });
          if (ctx && typeof ctx.waitUntil === 'function') {
            if (cache) ctx.waitUntil(cache.put(cacheKey, kvRes.clone()));
            if (mode === 'morning' || mode === 'eod') {
              ctx.waitUntil(dispatchMarketPulseTelegram(kvSlot, null));
            }
          }
          return kvRes;
        }
      }

      const nseHeaders = {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125.0.0.0 Safari/537.36',
        'Accept': 'application/json, text/plain, */*',
        'Accept-Language': 'en-US,en;q=0.9',
        'Referer': 'https://www.nseindia.com/'
      };

      const fetchRssSnippets = async () => {
        const isIntraday = mode === 'intraday';
        const rssUrls = isIntraday
          ? [
              'https://economictimes.indiatimes.com/markets/rssfeeds/1977021501.cms',
              'https://economictimes.indiatimes.com/markets/stocks/rssfeeds/2146842.cms',
              'https://www.livemint.com/rss/markets',
              'https://www.moneycontrol.com/rss/buzzingstocks.xml'
            ]
          : [
              'https://economictimes.indiatimes.com/markets/rssfeeds/1977021501.cms',
              'https://economictimes.indiatimes.com/markets/stocks/rssfeeds/2146842.cms',
              'https://www.livemint.com/rss/markets',
              'https://www.business-standard.com/rss/markets-106.rss',
              'https://www.moneycontrol.com/rss/buzzingstocks.xml'
            ];
        const intradayCatalystRx = /(nifty|sensex|bank nifty|rbi|sebi|inflation|gdp|fta|trade deal|cabinet|tariff|order|contract|result|profit|loss|merger|acquisition|surge|slump|rally|fall|drop|gain|rupee|fii|dii|ipo|deal|stake|dividend|block deal|bulk deal)/i;
        const maxItems = isIntraday ? 6 : 10;
        const cleanXmlText = (s) => String(s || '')
          .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
          .replace(/<[^>]+>/g, ' ')
          .replace(/&amp;/g, '&')
          .replace(/&lt;/g, '<')
          .replace(/&gt;/g, '>')
          .replace(/&quot;/g, '"')
          .replace(/&#39;|&apos;|#39;/g, "'")
          .replace(/https?:\/\/\S+/gi, '')
          .replace(/\s+/g, ' ')
          .trim();
        const xmlTexts = await Promise.all(rssUrls.map((u) => {
          const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
          const tId = ctrl ? setTimeout(() => ctrl.abort(), isIntraday ? 2800 : 3500) : null;
          return fetch(u, {
            headers: { 'User-Agent': nseHeaders['User-Agent'], 'Accept': 'application/rss+xml, application/xml, text/xml' },
            signal: ctrl ? ctrl.signal : undefined
          })
            .then((r) => (r.ok ? r.text() : ''))
            .catch(() => '')
            .finally(() => { if (tId) clearTimeout(tId); });
        }));
        const seenTitles = new Set();
        const out = [];
        for (const xml of xmlTexts) {
          if (!xml) continue;
          const itemMatches = xml.match(/<item\b[\s\S]*?<\/item>/gi) || [];
          for (const itemXml of itemMatches.slice(0, 4)) {
            const tMatch = itemXml.match(/<title\b[^>]*>([\s\S]*?)<\/title>/i);
            const dMatch = itemXml.match(/<description\b[^>]*>([\s\S]*?)<\/description>/i);
            const title = cleanXmlText(tMatch ? tMatch[1] : '').slice(0, 140);
            const desc = cleanXmlText(dMatch ? dMatch[1] : '').slice(0, 180);
            if (!title || seenTitles.has(title.toLowerCase())) continue;
            if (isIntraday && !intradayCatalystRx.test(`${title} ${desc}`)) continue;
            seenTitles.add(title.toLowerCase());
            out.push(desc && desc.toLowerCase() !== title.toLowerCase() ? `${title} — ${desc}` : title);
            if (out.length >= maxItems) return out;
          }
        }
        return out;
      };

      const isMorningMode = mode === 'morning';
      const needFiiDii = mode === 'eod';
      const fetchFiiDiiContext = async () => {
        if (!needFiiDii) return null;
        const parseNseFiiDateIso = (ds) => {
          const m = String(ds || '').trim().match(/^(\d{2})-([A-Za-z]{3})-(\d{4})$/);
          if (!m) return '';
          const mm = { JAN: '01', FEB: '02', MAR: '03', APR: '04', MAY: '05', JUN: '06', JUL: '07', AUG: '08', SEP: '09', OCT: '10', NOV: '11', DEC: '12' }[m[2].toUpperCase()];
          return mm ? `${m[3]}-${mm}-${m[1]}` : '';
        };
        try {
          const nseFii = await fetch('https://www.nseindia.com/api/fiidiiTradeReact', { headers: { ...nseHeaders, Referer: 'https://www.nseindia.com/reports/fii-dii' }, signal: AbortSignal.timeout(4500) }).then((r) => (r.ok ? r.json() : null)).catch(() => null);
          if (Array.isArray(nseFii) && nseFii.length > 0) {
            let fiiNet = null;
            let diiNet = null;
            let dtStr = '';
            for (const row of nseFii) {
              const cat = String(row.category || '').toUpperCase();
              if (!dtStr && row.date) dtStr = String(row.date).trim();
              const nv = parseFloat(String(row.netValue || '').replace(/,/g, ''));
              if (Number.isFinite(nv)) {
                if (cat.includes('FII') || cat.includes('FPI')) fiiNet = nv;
                else if (cat.includes('DII')) diiNet = nv;
              }
            }
            const isoDt = parseNseFiiDateIso(dtStr);
            if ((fiiNet !== null || diiNet !== null) && (mode === 'morning' || isoDt === istInfo.eodDateKey)) {
              return {
                date: isoDt || istInfo.eodDateKey,
                dateDisplay: dtStr || istInfo.eodDisplayDate,
                fii: fiiNet !== null ? { netCr: fiiNet } : null,
                dii: diiNet !== null ? { netCr: diiNet } : null,
                combinedNetCr: Number(((fiiNet || 0) + (diiNet || 0)).toFixed(2))
              };
            }
          }
          const pulseRes = await fetch('https://www.stocks360.in/data/market-pulse.json', { signal: AbortSignal.timeout(4000) }).then((r) => (r.ok ? r.json() : null)).catch(() => null);
          const latest = pulseRes && pulseRes.fiiDiiLatest ? pulseRes.fiiDiiLatest : null;
          if (latest && (mode === 'morning' || latest.date === istInfo.eodDateKey)) return latest;
          return null;
        } catch (_) {
          return null;
        }
      };
      const fetchMorningMacroContext = async () => {
        if (!isMorningMode || !(env && env.GEMINI_API_KEY)) return '';
        try {
          const macroPrompt = `Search Indian economic, trade, and policy news from yesterday (${istInfo.eodDisplayDate}) and today (${istInfo.morningDisplayDate}) for any landmark or high-impact developments affecting Indian equities:\n1. Major trade agreements / FTAs (e.g., India-EU, India-UK, US, EFTA), bilateral pacts, or tariff changes.\n2. RBI, SEBI, Ministry of Finance, Union Cabinet, or MOSPI macro releases (CPI, WPI, IIP, GDP, GST).\n3. Major global macro or geopolitical developments impacting Indian markets, crude oil, or INR.\nReturn ONLY 3 to 5 concise factual bullet points with concrete specifics (agreement names, figures, sectors impacted), or "NONE" if nothing major occurred. NEVER include website names, URLs, or citation brackets.`;
          const gUrl = `https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash-lite:generateContent?key=${encodeURIComponent(env.GEMINI_API_KEY.trim())}`;
          const res = await fetch(gUrl, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              contents: [{ role: 'user', parts: [{ text: macroPrompt }] }],
              tools: [{ google_search: {} }],
              generationConfig: {
                temperature: 0.2,
                maxOutputTokens: 500,
                thinkingConfig: { thinkingLevel: 'MINIMAL' }
              }
            }),
            signal: AbortSignal.timeout(6500)
          });
          if (!res.ok) return '';
          const data = await res.json();
          const parts = data && data.candidates?.[0]?.content?.parts;
          const txt = Array.isArray(parts) ? parts.map((p) => (p && p.text ? p.text : '')).join('\n').trim() : '';
          if (!txt || /^NONE\b/i.test(txt)) return '';
          return txt.replace(/\[(?:\d+(?:\s*,\s*\d+)*)\]/g, '').replace(/https?:\/\/\S+/gi, '').trim();
        } catch (_) {
          return '';
        }
      };
      const fetchMorningStocksToWatch = async () => {
        if (!isMorningMode || !(env && env.GEMINI_API_KEY)) return '';
        try {
          const stwPrompt = `Search Moneycontrol, Mint (Livemint), NDTV Profit, and NSE corporate announcements for "${istInfo.morningDisplayDate} stocks to watch" and overnight corporate news after market close on ${istInfo.eodDisplayDate}.\nList 5 to 10 specific NSE/BSE listed stocks with real pre-market catalysts for today's session (${istInfo.morningDisplayDate}) such as Q2/Q3 earnings, major order wins, USFDA/regulatory approvals, M&A/stake sales, block/bulk deals, dividends/buybacks, or brokerage upgrades/downgrades.\nDo NOT list stocks solely because they gained or fell yesterday without a fresh corporate catalyst.\nFormat each on one line as: SYMBOL: <exact verified catalyst with figures if any>. NEVER include website names, URLs, or citation brackets.`;
          const gUrl = `https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash-lite:generateContent?key=${encodeURIComponent(env.GEMINI_API_KEY.trim())}`;
          const res = await fetch(gUrl, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              contents: [{ role: 'user', parts: [{ text: stwPrompt }] }],
              tools: [{ google_search: {} }],
              generationConfig: {
                temperature: 0.2,
                maxOutputTokens: 700,
                thinkingConfig: { thinkingLevel: 'LOW' }
              }
            }),
            signal: AbortSignal.timeout(7500)
          });
          if (!res.ok) return '';
          const data = await res.json();
          const parts = data && data.candidates?.[0]?.content?.parts;
          const txt = Array.isArray(parts) ? parts.map((p) => (p && p.text ? p.text : '')).join('\n').trim() : '';
          return txt.replace(/\[(?:\d+(?:\s*,\s*\d+)*)\]/g, '').replace(/https?:\/\/\S+/gi, '').trim();
        } catch (_) {
          return '';
        }
      };
      const [nseIdxRes, bseIdxSparkRes, nseAnnRes, sensexRes, niftyFallbackRes, bankNiftyFallbackRes, vixFallbackRes, giftRes, sp500Res, nasdaqRes, dowRes, nikkeiRes, hangSengRes, brentRes, goldRes, silverRes, usdinrRes, rssSnippets, fiiDiiLatest, morningMacroContext, morningStocksToWatchCtx] = await Promise.all([
        fetch('https://www.nseindia.com/api/allIndices', { headers: nseHeaders }).then((r) => (r.ok ? r.json() : null)).catch(() => null),
        fetch('https://query1.finance.yahoo.com/v8/finance/spark?symbols=%5EBSESN,BSE-100.BO,BSE-500.BO,BSE-BANK.BO&range=5d&interval=1d', {
          headers: { 'User-Agent': nseHeaders['User-Agent'], 'Accept': 'application/json' }
        }).then((r) => (r.ok ? r.json() : null)).catch(() => null),
        fetch('https://www.nseindia.com/api/corporate-announcements?index=equities', { headers: nseHeaders }).then((r) => (r.ok ? r.json() : null)).catch(() => null),
        resolveQuotePayload('^BSESN', 'INDEX', '').catch(() => ({ ok: false })),
        resolveQuotePayload('^NSEI', 'INDEX', '').catch(() => ({ ok: false })),
        resolveQuotePayload('^NSEBANK', 'INDEX', '').catch(() => ({ ok: false })),
        resolveQuotePayload('^INDIAVIX', 'INDEX', '').catch(() => ({ ok: false })),
        isMorningMode ? resolveQuotePayload('GIFTNIFTY', 'NSEIX', '').catch(() => ({ ok: false })) : Promise.resolve({ ok: false }),
        isMorningMode ? resolveQuotePayload('^GSPC', 'INDEX', '').catch(() => ({ ok: false })) : Promise.resolve({ ok: false }),
        isMorningMode ? resolveQuotePayload('^IXIC', 'INDEX', '').catch(() => ({ ok: false })) : Promise.resolve({ ok: false }),
        isMorningMode ? resolveQuotePayload('^DJI', 'INDEX', '').catch(() => ({ ok: false })) : Promise.resolve({ ok: false }),
        isMorningMode ? resolveQuotePayload('^N225', 'INDEX', '').catch(() => ({ ok: false })) : Promise.resolve({ ok: false }),
        isMorningMode ? resolveQuotePayload('^HSI', 'INDEX', '').catch(() => ({ ok: false })) : Promise.resolve({ ok: false }),
        resolveQuotePayload('BZ=F', 'COMMODITY', '').catch(() => ({ ok: false })),
        resolveQuotePayload('GC=F', 'COMMODITY', '').catch(() => ({ ok: false })),
        resolveQuotePayload('SI=F', 'COMMODITY', '').catch(() => ({ ok: false })),
        resolveQuotePayload('INR=X', 'CURRENCY', '').catch(() => ({ ok: false })),
        fetchRssSnippets().catch(() => []),
        fetchFiiDiiContext().catch(() => null),
        fetchMorningMacroContext().catch(() => ''),
        fetchMorningStocksToWatch().catch(() => '')
      ]);

      const idxList = nseIdxRes && Array.isArray(nseIdxRes.data) ? nseIdxRes.data : [];
      const findNseIdx = (name) => idxList.find((x) => x && String(x.index || '').toUpperCase() === name);
      const n50 = findNseIdx('NIFTY 50');
      const bnf = findNseIdx('NIFTY BANK');
      const vix = findNseIdx('INDIA VIX');
      const midcap = findNseIdx('NIFTY MIDCAP 100');
      const smallcap = findNseIdx('NIFTY SMLCAP 100');

      const niftyVal = n50 && typeof n50.last === 'number' ? n50.last : (niftyFallbackRes.ok ? niftyFallbackRes.payload.cmp : null);
      const niftyPct = n50 && typeof n50.percentChange === 'number' ? n50.percentChange : (niftyFallbackRes.ok ? niftyFallbackRes.payload.dayChangePct : null);
      const bnfVal = bnf && typeof bnf.last === 'number' ? bnf.last : (bankNiftyFallbackRes.ok ? bankNiftyFallbackRes.payload.cmp : null);
      const bnfPct = bnf && typeof bnf.percentChange === 'number' ? bnf.percentChange : (bankNiftyFallbackRes.ok ? bankNiftyFallbackRes.payload.dayChangePct : null);
      const vixVal = vix && typeof vix.last === 'number' ? vix.last : (vixFallbackRes.ok ? vixFallbackRes.payload.cmp : null);
      const vixPct = vix && typeof vix.percentChange === 'number' ? vix.percentChange : (vixFallbackRes.ok ? vixFallbackRes.payload.dayChangePct : null);
      const midVal = midcap && typeof midcap.last === 'number' ? midcap.last : null;
      const midPct = midcap && typeof midcap.percentChange === 'number' ? midcap.percentChange : null;
      const smlVal = smallcap && typeof smallcap.last === 'number' ? smallcap.last : null;
      const smlPct = smallcap && typeof smallcap.percentChange === 'number' ? smallcap.percentChange : null;
      const bseSpark = bseIdxSparkRes && typeof bseIdxSparkRes === 'object' ? bseIdxSparkRes['^BSESN'] : null;
      const bseSparkCloses = bseSpark && Array.isArray(bseSpark.close) ? bseSpark.close.filter((v) => typeof v === 'number' && Number.isFinite(v)) : [];
      const bseSparkPrice = bseSpark && typeof bseSpark.fulldayPrice === 'number'
        ? bseSpark.fulldayPrice
        : (bseSparkCloses.length > 0 ? bseSparkCloses[bseSparkCloses.length - 1] : null);
      const bseSparkPct = bseSpark && typeof bseSpark.fulldayChangePercent === 'number'
        ? bseSpark.fulldayChangePercent
        : (bseSparkCloses.length >= 2 && bseSparkCloses[bseSparkCloses.length - 2] > 0
          ? ((bseSparkCloses[bseSparkCloses.length - 1] - bseSparkCloses[bseSparkCloses.length - 2]) / bseSparkCloses[bseSparkCloses.length - 2]) * 100
          : null);
      const sensexVal = sensexRes.ok ? sensexRes.payload.cmp : bseSparkPrice;
      const sensexPct = sensexRes.ok ? sensexRes.payload.dayChangePct : bseSparkPct;

      const sectorNames = ['NIFTY IT', 'NIFTY AUTO', 'NIFTY PHARMA', 'NIFTY PSU BANK', 'NIFTY METAL', 'NIFTY ENERGY', 'NIFTY FMCG', 'NIFTY REALTY', 'NIFTY MEDIA', 'NIFTY FIN SERVICE'];
      const sectors = sectorNames
        .map((sn) => findNseIdx(sn))
        .filter((s) => s && typeof s.percentChange === 'number')
        .sort((a, b) => b.percentChange - a.percentChange);
      const topGainers = sectors.slice(0, 3).map((s) => `${s.index} (${s.percentChange >= 0 ? '+' : ''}${s.percentChange.toFixed(2)}%)`);
      const topLaggards = sectors.slice(-3).reverse().map((s) => `${s.index} (${s.percentChange >= 0 ? '+' : ''}${s.percentChange.toFixed(2)}%)`);
      const adv = n50 && n50.advances != null ? n50.advances : null;
      const dec = n50 && n50.declines != null ? n50.declines : null;

      const broadIndianSyms = [
        'ADANIENT', 'ADANIPORTS', 'APOLLOHOSP', 'ASIANPAINT', 'AXISBANK', 'BAJAJ-AUTO', 'BAJFINANCE', 'BAJAJFINSV',
        'BEL', 'BHARTIARTL', 'BPCL', 'BRITANNIA', 'CIPLA', 'COALINDIA', 'DRREDDY', 'EICHERMOT', 'GRASIM',
        'HCLTECH', 'HDFCBANK', 'HDFCLIFE', 'HEROMOTOCO', 'HINDALCO', 'HINDUNILVR', 'ICICIBANK', 'INDUSINDBK',
        'INFY', 'ITC', 'JIOFIN', 'JSWSTEEL', 'KOTAKBANK', 'LT', 'M&M', 'MARUTI', 'NESTLEIND', 'NTPC', 'ONGC',
        'POWERGRID', 'RELIANCE', 'SBILIFE', 'SBIN', 'SHRIRAMFIN', 'SUNPHARMA', 'TATACONSUM', 'TATAMOTORS',
        'TATASTEEL', 'TCS', 'TECHM', 'TITAN', 'TRENT', 'ULTRACEMCO', 'WIPRO',
        'HAL', 'DMART', 'PIDILITIND', 'SIEMENS', 'ABB', 'BANKBARODA', 'PNB', 'CANBK', 'IOC', 'GAIL',
        'PFC', 'RECLTD', 'IRCTC', 'IRFC', 'RVNL', 'MAZDOCK', 'CGPOWER', 'DIXON', 'PERSISTENT', 'COFORGE',
        'LTIM', 'MPHASIS', 'POLYCAB', 'HAVELLS', 'VOLTAS', 'GODREJCP', 'DABUR', 'MARICO', 'COLPAL',
        'TORNTPHARM', 'LUPIN', 'AUROPHARMA', 'BIOCON', 'ZYDUSLIFE', 'DIVISLAB', 'DLF', 'LODHA',
        'OBEROIRLTY', 'INDIGO', 'VBL', 'TVSMOTOR', 'MOTHERSON', 'BHEL', 'TATAELXSI', 'SUZLON',
        'YESBANK', 'IDFCFIRSTB', 'FEDERALBNK', 'ETERNAL'
      ];
      const batches = [];
      for (let i = 0; i < broadIndianSyms.length; i += 20) {
        batches.push(broadIndianSyms.slice(i, i + 20));
      }
      const sparkResults = await Promise.all(batches.map((b) => {
        const symParam = b.map((s) => encodeURIComponent(`${s}.NS`)).join(',');
        return fetch(`https://query1.finance.yahoo.com/v8/finance/spark?symbols=${symParam}&range=5d&interval=1d`, {
          headers: { 'User-Agent': nseHeaders['User-Agent'], 'Accept': 'application/json' }
        }).then((r) => (r.ok ? r.json() : null)).catch(() => null);
      }));
      const yahooRows = [];
      for (const sp of sparkResults) {
        if (!sp || typeof sp !== 'object') continue;
        for (const [k, item] of Object.entries(sp)) {
          if (!item || typeof item !== 'object') continue;
          const sym = String(item.symbol || k).replace(/\.NS$/i, '').trim();
          const closes = Array.isArray(item.close) ? item.close.filter((v) => typeof v === 'number' && Number.isFinite(v)) : [];
          const lastPrice = typeof item.fulldayPrice === 'number' ? item.fulldayPrice : (closes.length > 0 ? closes[closes.length - 1] : null);
          let pChange = typeof item.fulldayChangePercent === 'number' ? item.fulldayChangePercent : null;
          if (pChange === null && closes.length >= 2 && closes[closes.length - 2] > 0) {
            pChange = ((closes[closes.length - 1] - closes[closes.length - 2]) / closes[closes.length - 2]) * 100;
          }
          if (sym && typeof pChange === 'number' && Number.isFinite(pChange)) {
            yahooRows.push({ symbol: sym, lastPrice, pChange });
          }
        }
      }
      const stockRows = yahooRows.sort((a, b) => b.pChange - a.pChange);
      const NIFTY_50_SET = new Set([
        'ADANIENT', 'ADANIPORTS', 'APOLLOHOSP', 'ASIANPAINT', 'AXISBANK', 'BAJAJ-AUTO', 'BAJFINANCE', 'BAJAJFINSV',
        'BEL', 'BHARTIARTL', 'CIPLA', 'COALINDIA', 'DRREDDY', 'EICHERMOT', 'ETERNAL', 'GRASIM',
        'HCLTECH', 'HDFCBANK', 'HDFCLIFE', 'HEROMOTOCO', 'HINDALCO', 'HINDUNILVR', 'ICICIBANK',
        'INDIGO', 'INFY', 'ITC', 'JIOFIN', 'JSWSTEEL', 'KOTAKBANK', 'LT', 'M&M', 'MARUTI', 'MAXHEALTH',
        'NESTLEIND', 'NTPC', 'ONGC', 'POWERGRID', 'RELIANCE', 'SBILIFE', 'SBIN', 'SHRIRAMFIN',
        'SUNPHARMA', 'TATACONSUM', 'TATAMOTORS', 'TATASTEEL', 'TCS', 'TECHM', 'TITAN', 'TRENT', 'ULTRACEMCO', 'WIPRO'
      ]);
      const nifty50StockRows = stockRows.filter((s) => NIFTY_50_SET.has(String(s.symbol).toUpperCase()));
      const broaderStockRows = stockRows.filter((s) => !NIFTY_50_SET.has(String(s.symbol).toUpperCase()));
      const topNiftyGainers = nifty50StockRows.slice(0, 5).map((s) => `${s.symbol} (${s.pChange >= 0 ? '+' : ''}${s.pChange.toFixed(2)}%)`);
      const topNiftyLosers = nifty50StockRows.slice(-5).reverse().map((s) => `${s.symbol} (${s.pChange >= 0 ? '+' : ''}${s.pChange.toFixed(2)}%)`);
      const topBroaderGainers = broaderStockRows.slice(0, 5).map((s) => `${s.symbol} (${s.pChange >= 0 ? '+' : ''}${s.pChange.toFixed(2)}%)`);
      const topBroaderLosers = broaderStockRows.slice(-5).reverse().map((s) => `${s.symbol} (${s.pChange >= 0 ? '+' : ''}${s.pChange.toFixed(2)}%)`);

      const trackedIndexNames = ['NIFTY 50', 'NIFTY BANK', 'NIFTY NEXT 50', 'NIFTY 100', 'NIFTY 500', 'NIFTY MIDCAP 100', 'NIFTY SMLCAP 100', 'INDIA VIX'];
      const indexRows = [];
      if (typeof sensexVal === 'number') {
        indexRows.push({ name: 'BSE SENSEX', last: sensexVal, changePct: sensexPct });
      }
      const bseMap = { 'BSE-100.BO': 'BSE 100', 'BSE-500.BO': 'BSE 500', 'BSE-BANK.BO': 'BSE BANKEX' };
      if (bseIdxSparkRes && typeof bseIdxSparkRes === 'object') {
        Object.entries(bseMap).forEach(([bSym, bLabel]) => {
          const item = bseIdxSparkRes[bSym];
          if (item && typeof item.fulldayPrice === 'number' && typeof item.fulldayChangePercent === 'number') {
            indexRows.push({ name: bLabel, last: item.fulldayPrice, changePct: item.fulldayChangePercent });
          }
        });
      }
      trackedIndexNames.forEach((ixName) => {
        const row = findNseIdx(ixName);
        if (row && typeof row.last === 'number') {
          indexRows.push({ name: row.index, last: row.last, changePct: row.percentChange });
        } else if (ixName === 'NIFTY 50' && typeof niftyVal === 'number') {
          indexRows.push({ name: 'NIFTY 50', last: niftyVal, changePct: niftyPct });
        } else if (ixName === 'NIFTY BANK' && typeof bnfVal === 'number') {
          indexRows.push({ name: 'NIFTY BANK', last: bnfVal, changePct: bnfPct });
        } else if (ixName === 'INDIA VIX' && typeof vixVal === 'number') {
          indexRows.push({ name: 'INDIA VIX', last: vixVal, changePct: vixPct });
        }
      });
      const sectorRows = sectors.map((s) => ({
        name: s.index,
        last: typeof s.last === 'number' ? s.last : null,
        changePct: s.percentChange
      }));
      const gainerSourceRows = nifty50StockRows.length ? nifty50StockRows : stockRows;
      const stockGainerObjs = gainerSourceRows.slice(0, 5).map((s) => ({
        symbol: String(s.symbol).trim(),
        last: typeof s.lastPrice === 'number' ? s.lastPrice : null,
        changePct: s.pChange
      }));
      const stockLoserObjs = gainerSourceRows.slice(-5).reverse().map((s) => ({
        symbol: String(s.symbol).trim(),
        last: typeof s.lastPrice === 'number' ? s.lastPrice : null,
        changePct: s.pChange
      }));

      const importantFilingRx = /(bagging|order|contract|award|loa|result|dividend|bonus|split|buyback|allotment|qip|fund|capital|acquisition|merger|amalgamation|joint venture|mou|agreement|commissioning|approval|usfda|patent|launch|outcome of board|credit rating|rating|resignation|appointment|insider trading|regulation 7|press release|demise|dispute|litigation|penalty)/i;
      const genericDescRx = /^(updates|general updates|press release|clarification)$/i;
      const seenFilings = new Set();
      const annItems = (Array.isArray(nseAnnRes) ? nseAnnRes : [])
        .filter((a) => a && (a.sm_name || a.symbol) && (a.desc || a.attchmntText))
        .map((a) => {
          const symbol = String(a.symbol || a.sm_name || '').trim();
          const desc = String(a.desc || '').replace(/\s+/g, ' ').trim();
          const rawAtt = String(a.attchmntText || '')
            .replace(/\s+/g, ' ')
            .replace(/^[^.]{2,90}?\bhas informed the Exchange (?:about|regarding|that)\s*/i, '')
            .trim();
          const isImportant = importantFilingRx.test(`${desc} ${rawAtt}`);
          const hasExtraDetail = rawAtt.length > 25 && rawAtt.toLowerCase() !== desc.toLowerCase();
          let summary = desc || rawAtt.slice(0, 140);
          if (isImportant && hasExtraDetail) {
            const brief = rawAtt.length > 180 ? `${rawAtt.slice(0, 177).trim()}...` : rawAtt;
            summary = (!desc || genericDescRx.test(desc)) ? brief : `${desc} — ${brief}`;
          } else if (summary.length > 140) {
            summary = `${summary.slice(0, 137).trim()}...`;
          }
          return { symbol, summary };
        })
        .filter((a) => {
          const k = `${a.symbol}:${a.summary}`;
          if (seenFilings.has(k)) return false;
          seenFilings.add(k);
          return true;
        })
        .slice(0, 6);
      const annList = annItems.map((a) => `${a.symbol}: ${a.summary}`);

      const fmtPct = (v) => (typeof v === 'number' && Number.isFinite(v) ? `${v >= 0 ? '+' : ''}${v.toFixed(2)}%` : 'N/A');
      const fmtNum = (v) => (typeof v === 'number' && Number.isFinite(v) ? Math.round(v).toLocaleString('en-IN') : 'N/A');
      const updatedIst = new Date(slotStart).toLocaleTimeString('en-IN', {
        timeZone: 'Asia/Kolkata',
        hour: '2-digit',
        minute: '2-digit',
        hour12: true
      }) + ' IST';
      const buttonLabel = mode === 'morning'
        ? `Market Outlook for ${istInfo.morningDisplayDate}`
        : (mode === 'intraday' ? 'Powered by Stocks 360 AI Market Tracking Desk' : `Market Snapshot as on ${istInfo.eodDisplayDate}`);
      const timestampLabel = mode === 'morning'
        ? '06:30 am IST by Stocks 360 AI'
        : (mode === 'intraday'
          ? `Last updated at ${updatedIst}`
          : (istInfo.eodPhase === 'close' ? '04:00 pm IST by Stocks 360 AI' : '07:00 pm IST by Stocks 360 AI'));

      const fallbackMood = typeof niftyPct === 'number'
        ? (niftyPct >= 0.6 ? 'Bullish' : niftyPct >= 0.15 ? 'Constructive' : niftyPct <= -0.6 ? 'Bearish' : niftyPct <= -0.15 ? 'Cautious' : 'Range-Bound')
        : 'Range-Bound';

      const rangeText = n50 && typeof n50.open === 'number' && typeof n50.high === 'number' && typeof n50.low === 'number'
        ? `Nifty 50 opened at ${fmtNum(n50.open)} and traded between ${fmtNum(n50.low)} and ${fmtNum(n50.high)} before ${mode === 'eod' ? 'closing' : 'standing'} at ${fmtNum(niftyVal)} (${fmtPct(niftyPct)}), while Sensex is at ${fmtNum(sensexVal)} (${fmtPct(sensexPct)}).`
        : `Nifty 50 is ${mode === 'eod' ? 'at close' : 'trading'} at ${fmtNum(niftyVal)} (${fmtPct(niftyPct)}) while Sensex is at ${fmtNum(sensexVal)} (${fmtPct(sensexPct)}).`;

      const fallbackAnalysis = [
        `${rangeText} Overall market sentiment is ${fallbackMood.toLowerCase()}, with Bank Nifty at ${fmtNum(bnfVal)} (${fmtPct(bnfPct)})${midVal !== null ? ` and Nifty Midcap 100 at ${fmtNum(midVal)} (${fmtPct(midPct)})` : ''}.`,
        `${adv !== null && dec !== null ? `Market breadth on the Nifty 50 shows ${adv} advances against ${dec} declines, while India VIX is at ${typeof vixVal === 'number' ? vixVal.toFixed(2) : 'N/A'} (${fmtPct(vixPct)}). ` : ''}${sectors.length > 0 ? `On the sectoral front, ${topGainers.join(', ')} are relatively resilient, whereas ${topLaggards.join(', ')} are weighing on the broader tape.` : ''}`
      ].filter(Boolean).join('\n\n');

      const slotIndex = Math.floor(slotStart / (15 * 60 * 1000));
      const daySeed = Number(String(mode === 'morning' ? istInfo.morningDateKey : istInfo.eodDateKey).replace(/-/g, '')) || 1;
      const sessionPhase = mode === 'intraday'
        ? (istInfo.totalMins < 615
          ? 'Opening Bell & Initial Price Discovery (09:15-10:15 IST)'
          : (istInfo.totalMins < 750
            ? 'Mid-Morning Trend & Sector Leadership (10:15-12:30 IST)'
            : (istInfo.totalMins < 855
              ? 'Mid-Day Consolidation & European Open (12:30-14:15 IST)'
              : 'Final-Hour Positioning & Closing Momentum (14:15-15:59 IST)')))
        : '';

      const morningStructures = [
        'Global-First Wire: Lead Paragraph 1 with overnight US/Asian cues and GIFT Nifty indication; Paragraph 2 with comprehensive overnight macro, policy, commodity/FX, and pre-market catalysts; Paragraph 3 with Nifty 50, Sensex, and Bank Nifty Support & Resistance levels and opening-bell setup.',
        'Cross-Asset & Catalyst Lens: Lead Paragraph 1 with overnight US/Asian markets, Brent, Gold, Silver, USD/INR, and GIFT Nifty; Paragraph 2 with key domestic macro, policy, and corporate catalysts; Paragraph 3 with Nifty 50, Sensex, and Bank Nifty Support & Resistance levels.',
        'Domestic Technical & Catalyst Setup: Lead Paragraph 1 with Nifty 50, Sensex, and Bank Nifty previous-close posture and Support & Resistance levels; Paragraph 2 with overnight US/Asian cues, GIFT Nifty, and commodities/USD-INR; Paragraph 3 with comprehensive opening-bell catalysts.',
        'Macro & Pre-Market Brief: Lead Paragraph 1 with major overnight global/macro drivers, Brent Crude, Gold, USD/INR, and GIFT Nifty; Paragraph 2 with US/Asian action and domestic sector triggers; Paragraph 3 with Nifty 50, Sensex, and Bank Nifty Support & Resistance levels.'
      ];
      const eodCloseStructures = [
        'Session Lede Wire: Lead Paragraph 1 with the full-day arc from open to close on Nifty 50, Sensex, and Bank Nifty; Paragraph 2 with sectoral rotation, Midcap/BSE 100/500 breadth, and Top 5 Gainers/Losers catalysts; Paragraph 3 with commodities, USD/INR, India VIX, and NSE filings.',
        'Sectoral Rotation & Breadth Focus: Lead Paragraph 1 with leading vs lagging sectors and Midcap/Smallcap vs large-cap divergence; Paragraph 2 with Nifty 50/Sensex/Bank Nifty closing levels, Advance/Decline breadth, and Top 5 Gainers/Losers; Paragraph 3 with cross-asset moves and NSE filings.',
        'Movers & Catalyst Dispatch: Lead Paragraph 1 with the primary domestic/macro catalyst and standout Top 5 Gainers/Losers; Paragraph 2 with Nifty 50, Sensex, Bank Nifty, BSE 100/500, and sectoral rotation; Paragraph 3 with India VIX, commodities, USD/INR, and corporate filings.',
        'Cross-Asset & Domestic Wrap: Lead Paragraph 1 with Nifty 50, Sensex, and India VIX closing posture alongside Brent Crude, Gold, Silver, and USD/INR; Paragraph 2 with sectoral leaders/laggards and Advance/Decline breadth; Paragraph 3 with Top 5 Gainers/Losers and notable NSE filings.'
      ];
      const eodFinalStructures = [
        'Comprehensive Evening Institutional Wrap: Lead Paragraph 1 with provisional FII/DII institutional flows alongside the full-day Nifty 50, Sensex, and Bank Nifty closing verdict; Paragraph 2 with sectoral rotation, Midcap/BSE breadth, and Top 5 Gainers/Losers catalysts; Paragraph 3 with post-market NSE filings, evening news, commodities, and USD/INR.',
        'Post-Market News & Flow Edition: Lead Paragraph 1 with key post-market corporate filings, evening domestic news, and provisional FII/DII flows; Paragraph 2 with today\'s Nifty/Sensex/Bank Nifty arc, sectoral rotation, and Top 5 Gainers/Losers; Paragraph 3 with India VIX, Advance/Decline breadth, commodities, and USD/INR.'
      ];
      const intradayStructures = [
        'Benchmark & Momentum Lede: Open with Nifty 50, Sensex, and Bank Nifty intraday positioning, then weave in sectoral rotation, Top 5 Gainers/Losers catalysts, breadth, and filings.',
        'Sectoral Rotation Dispatch: Open with the sharpest leading vs lagging sectors and live Google Search catalysts driving them, then connect to benchmark indices, breadth, and Top 5 movers.',
        'Broader Market & Breadth Pulse: Open with Midcap 100/Smallcap/BSE 100/500 divergence, Advance/Decline breadth, and India VIX, then cover Nifty/Sensex, sector leaders, and key stock catalysts.',
        'Movers & Filing Catalyst Focus: Open with the standout Top 5 Gainers/Losers or fresh NSE corporate filing moving the tape, then zoom out to Nifty/Sensex, sectoral tone, and cross-asset cues.',
        'Cross-Asset & Macro Tape: Open with Brent Crude, Gold, Silver, USD/INR, and rate/macro-sensitive pockets (Bank Nifty/IT/Energy), then cover broader index levels, breadth, and Top 5 movers.'
      ];

      const leadSignals = [];
      if (typeof vixPct === 'number' && Math.abs(vixPct) >= 4.0) {
        leadSignals.push(`Highlight the sharp ${fmtPct(vixPct)} move in India VIX (${typeof vixVal === 'number' ? vixVal.toFixed(2) : ''}) and what it signals for risk appetite.`);
      }
      if (n50 && typeof n50.high === 'number' && typeof n50.low === 'number' && typeof niftyVal === 'number' && n50.high > n50.low) {
        const rangePos = (niftyVal - n50.low) / (n50.high - n50.low);
        if (rangePos >= 0.75) leadSignals.push('Note how Nifty 50 is holding near the upper end of its intraday range, indicating steady buying support.');
        else if (rangePos <= 0.25) leadSignals.push('Note how Nifty 50 is trading near the lower end of its intraday range, reflecting sustained selling pressure.');
      }
      if (typeof midPct === 'number' && typeof niftyPct === 'number' && Math.abs(midPct - niftyPct) >= 0.5) {
        leadSignals.push(`Point out the divergence between large-caps (Nifty 50 ${fmtPct(niftyPct)}) and broader midcaps (Nifty Midcap 100 ${fmtPct(midPct)}).`);
      }
      if (sectors.length > 0) {
        const topSec = sectors[0];
        const botSec = sectors[sectors.length - 1];
        if (Math.abs(topSec.percentChange) >= 1.2 || Math.abs(botSec.percentChange) >= 1.2) {
          leadSignals.push(`Spotlight sectoral rotation led by ${topSec.index} (${fmtPct(topSec.percentChange)}) versus pressure in ${botSec.index} (${fmtPct(botSec.percentChange)}).`);
        }
      }
      const rotatingStructure = mode === 'morning'
        ? morningStructures[daySeed % morningStructures.length]
        : (mode === 'eod'
          ? (istInfo.eodPhase === 'final'
            ? eodFinalStructures[daySeed % eodFinalStructures.length]
            : eodCloseStructures[daySeed % eodCloseStructures.length])
          : intradayStructures[slotIndex % intradayStructures.length]);
      const signalNote = leadSignals.length > 0 ? ` Key Focus: ${leadSignals[slotIndex % leadSignals.length]}` : '';
      const leadAngle = `${rotatingStructure}${signalNote}`;

      let prevSlotContext = '';
      if (mode === 'intraday' && env && env.TTS_AUDIO_KV) {
        try {
          const prevLatest = await env.TTS_AUDIO_KV.get(latestKvKey, 'json').catch(() => null);
          if (prevLatest && prevLatest.mode === 'intraday' && prevLatest.slotStart !== slotStart && prevLatest.eodDateKey === istInfo.eodDateKey && prevLatest.headline) {
            const prevOpening = String(prevLatest.analysis || '').split('\n\n')[0].replace(/\s+/g, ' ').trim().slice(0, 200);
            prevSlotContext = `Previous 15-Min Update (${prevLatest.updatedIst || 'prior slot'}): Headline "${prevLatest.headline}" | Opening "${prevOpening}" — DO NOT repeat this opening or structure; focus on what shifted or rotated in the latest 15-minute window.`;
          }
        } catch (_) {}
      }

      const fiiDiiLine = fiiDiiLatest && (fiiDiiLatest.fii || fiiDiiLatest.dii)
        ? `Institutional Flows (${fiiDiiLatest.dateDisplay || fiiDiiLatest.date || 'Latest'}): FII Net ${fiiDiiLatest.fii && typeof fiiDiiLatest.fii.netCr === 'number' ? `₹${fiiDiiLatest.fii.netCr.toLocaleString('en-IN')} Cr` : 'N/A'}, DII Net ${fiiDiiLatest.dii && typeof fiiDiiLatest.dii.netCr === 'number' ? `₹${fiiDiiLatest.dii.netCr.toLocaleString('en-IN')} Cr` : 'N/A'}${typeof fiiDiiLatest.combinedNetCr === 'number' ? `, Combined Net ₹${fiiDiiLatest.combinedNetCr.toLocaleString('en-IN')} Cr` : ''}`
        : '';

      const giftLine = giftRes && giftRes.ok && giftRes.payload ? `GIFT Nifty: ${fmtNum(giftRes.payload.cmp)} (${fmtPct(giftRes.payload.dayChangePct)})` : '';
      const usLines = [
        sp500Res && sp500Res.ok && sp500Res.payload ? `S&P 500: ${fmtNum(sp500Res.payload.cmp)} (${fmtPct(sp500Res.payload.dayChangePct)})` : '',
        nasdaqRes && nasdaqRes.ok && nasdaqRes.payload ? `Nasdaq: ${fmtNum(nasdaqRes.payload.cmp)} (${fmtPct(nasdaqRes.payload.dayChangePct)})` : '',
        dowRes && dowRes.ok && dowRes.payload ? `Dow Jones: ${fmtNum(dowRes.payload.cmp)} (${fmtPct(dowRes.payload.dayChangePct)})` : ''
      ].filter(Boolean).join(', ');
      const asiaLines = [
        nikkeiRes && nikkeiRes.ok && nikkeiRes.payload ? `Nikkei 225: ${fmtNum(nikkeiRes.payload.cmp)} (${fmtPct(nikkeiRes.payload.dayChangePct)})` : '',
        hangSengRes && hangSengRes.ok && hangSengRes.payload ? `Hang Seng: ${fmtNum(hangSengRes.payload.cmp)} (${fmtPct(hangSengRes.payload.dayChangePct)})` : ''
      ].filter(Boolean).join(', ');
      const commLines = [
        brentRes && brentRes.ok && brentRes.payload ? `Brent Crude: $${Number(brentRes.payload.cmp).toFixed(2)} (${fmtPct(brentRes.payload.dayChangePct)})` : '',
        goldRes && goldRes.ok && goldRes.payload ? `Gold: $${Number(goldRes.payload.cmp).toFixed(0)} (${fmtPct(goldRes.payload.dayChangePct)})` : '',
        silverRes && silverRes.ok && silverRes.payload ? `Silver: $${Number(silverRes.payload.cmp).toFixed(2)} (${fmtPct(silverRes.payload.dayChangePct)})` : ''
      ].filter(Boolean).join(', ');
      const fxLine = usdinrRes && usdinrRes.ok && usdinrRes.payload ? `USD/INR: ${Number(usdinrRes.payload.cmp).toFixed(2)} (${fmtPct(usdinrRes.payload.dayChangePct)})` : '';

      const calcPivotLine = (label, h, l, c) => {
        if (typeof h !== 'number' || typeof l !== 'number' || typeof c !== 'number' || !Number.isFinite(h) || !Number.isFinite(l) || !Number.isFinite(c) || h <= l) return '';
        const pp = (h + l + c) / 3;
        const r1 = 2 * pp - l;
        const s1 = 2 * pp - h;
        const r2 = pp + (h - l);
        const s2 = pp - (h - l);
        return `${label} Levels -> Support: ${fmtNum(s1)} / ${fmtNum(s2)} | Resistance: ${fmtNum(r1)} / ${fmtNum(r2)} (Prev High: ${fmtNum(h)}, Low: ${fmtNum(l)}, Close: ${fmtNum(c)})`;
      };
      const bnfRow = findNseIdx('NIFTY BANK');
      const sxPayload = sensexRes && sensexRes.ok && sensexRes.payload ? sensexRes.payload : null;
      const n50Fallback = niftyFallbackRes && niftyFallbackRes.ok && niftyFallbackRes.payload ? niftyFallbackRes.payload : null;
      const bnfFallback = bankNiftyFallbackRes && bankNiftyFallbackRes.ok && bankNiftyFallbackRes.payload ? bankNiftyFallbackRes.payload : null;
      const pivotLines = mode === 'morning'
        ? [
            calcPivotLine('Nifty 50', n50 && typeof n50.high === 'number' ? n50.high : (n50Fallback && n50Fallback.dayHigh), n50 && typeof n50.low === 'number' ? n50.low : (n50Fallback && n50Fallback.dayLow), niftyVal),
            calcPivotLine('Sensex', sxPayload && sxPayload.dayHigh, sxPayload && sxPayload.dayLow, sensexVal),
            calcPivotLine('Bank Nifty', bnfRow && typeof bnfRow.high === 'number' ? bnfRow.high : (bnfFallback && bnfFallback.dayHigh), bnfRow && typeof bnfRow.low === 'number' ? bnfRow.low : (bnfFallback && bnfFallback.dayLow), bnfVal)
          ].filter(Boolean)
        : [];

      const dataPrompt = [
        `Mode: ${mode === 'morning' ? '6:30 AM IST Morning Market Outlook (News-Article Style)' : (mode === 'eod' ? (istInfo.eodPhase === 'final' ? '7:00 PM IST Comprehensive End of the Day Market Snapshot (News-Article Style)' : '4:00 PM IST Closing Market Snapshot (News-Article Style)') : '30-Minute Market Live Update (Stocks 360 Market Tracking Desk)')}`,
        `Date & Time: ${buttonLabel} | ${timestampLabel}`,
        sessionPhase ? `Session Phase: ${sessionPhase}` : '',
        `Editorial Angle: ${leadAngle}`,
        prevSlotContext,
        mode === 'eod' ? fiiDiiLine : '',
        giftLine,
        usLines ? `US Markets: ${usLines}` : '',
        asiaLines ? `Asian Markets: ${asiaLines}` : '',
        commLines ? (mode === 'intraday' ? `Commodities (mention ONLY if major move or breaking catalyst): ${commLines}` : `Commodities: ${commLines}`) : '',
        fxLine ? (mode === 'intraday' ? `FX (mention ONLY if major move or breaking catalyst): ${fxLine}` : fxLine) : '',
        `${mode === 'morning' ? 'Previous Close ' : ''}Nifty 50: ${fmtNum(niftyVal)} (${fmtPct(niftyPct)})${n50 && typeof n50.open === 'number' ? ` | Open: ${fmtNum(n50.open)}, High: ${fmtNum(n50.high)}, Low: ${fmtNum(n50.low)}` : ''}`,
        `${mode === 'morning' ? 'Previous Close ' : ''}Sensex: ${fmtNum(sensexVal)} (${fmtPct(sensexPct)})`,
        `Bank Nifty: ${fmtNum(bnfVal)} (${fmtPct(bnfPct)})`,
        ...pivotLines,
        midVal !== null ? `Nifty Midcap 100: ${fmtNum(midVal)} (${fmtPct(midPct)})` : '',
        smlVal !== null ? `Nifty Smallcap 100: ${fmtNum(smlVal)} (${fmtPct(smlPct)})` : '',
        `India VIX: ${typeof vixVal === 'number' ? vixVal.toFixed(2) : 'N/A'} (${fmtPct(vixPct)})`,
        adv !== null && dec !== null ? `Nifty 50 Breadth: ${adv} Advances, ${dec} Declines` : '',
        topGainers.length ? `Leading Sectors: ${topGainers.join(', ')}` : '',
        topLaggards.length ? `Lagging Sectors: ${topLaggards.join(', ')}` : '',
        (mode !== 'morning' && topNiftyGainers.length) ? `Top Nifty 50 Gainers (strictly Nifty 50 constituents only): ${topNiftyGainers.join(', ')}` : '',
        (mode !== 'morning' && topNiftyLosers.length) ? `Top Nifty 50 Losers (strictly Nifty 50 constituents only): ${topNiftyLosers.join(', ')}` : '',
        (mode !== 'morning' && topBroaderGainers.length) ? `Notable Broader NSE Gainers (outside Nifty 50 — NEVER label as Nifty 50): ${topBroaderGainers.join(', ')}` : '',
        (mode !== 'morning' && topBroaderLosers.length) ? `Notable Broader NSE Losers (outside Nifty 50 — NEVER label as Nifty 50): ${topBroaderLosers.join(', ')}` : '',
        (mode === 'morning' && morningStocksToWatchCtx) ? `Pre-Market Stocks to Watch Catalysts (${istInfo.morningDisplayDate}):\n${morningStocksToWatchCtx}` : '',
        (mode !== 'morning' && annList.length) ? `Recent NSE Filings:\n- ${annList.join('\n- ')}` : '',
        (mode === 'morning' && morningMacroContext) ? `Landmark India Macro, Trade & Policy Context (${istInfo.eodDisplayDate} - ${istInfo.morningDisplayDate}):\n${morningMacroContext}` : '',
        Array.isArray(rssSnippets) && rssSnippets.length ? `Market News Context (synthesize in your own words; NEVER include external site names, URLs, or publish times):\n- ${rssSnippets.join('\n- ')}` : ''
      ].filter(Boolean).join('\n');

      const aiSys = mode === 'morning'
        ? 'You are the Markets Desk Chief at Stocks 360 AI, writing an authoritative, publication-grade 6:30 AM IST Morning Market Outlook in the crisp journalistic style of a top financial news wire. Do NOT include FII/DII institutional flow figures or routine NSE compliance filings. Follow the Editorial Angle across 3 cohesive, tightly edited paragraphs covering: (1) exact Previous Close levels and percentage changes for Nifty 50, Sensex, and Bank Nifty alongside GIFT Nifty implied open and overnight US/Asian index moves; (2) comprehensive global/domestic macro, trade/FTA agreements, RBI/SEBI/MOSPI policy, commodity/FX, and pre-market catalysts from the provided Landmark India Macro Context and Google Search—strictly avoid vague clichés like "macroeconomic headwinds", "technical weakness", or "mixed cues" without naming the exact underlying catalyst or figure; and (3) exact Support and Resistance levels for Nifty 50, Sensex, and Bank Nifty from the provided data alongside India VIX, sectoral setup, and verified F&O cues (Nifty/Bank Nifty Put-Call Ratio, key Call/Put Open Interest strike levels, and NSE F&O ban list—include only when verified via Google Search and omit if unavailable). Follow with a STOCKS TO WATCH section listing 2 to 10 high-impact stocks from verified pre-market catalysts (earnings, order wins, USFDA/regulatory approvals, M&A, block deals, brokerage actions—NEVER pad with routine compliance notices like address changes or ESOPs), each with a sharp 1-2 sentence newsroom brief. Use ONLY verified facts from the provided data and Google Search; NEVER invent, extrapolate, or guess any price, level, OI strike, PCR, percentage, or corporate event; NEVER include external website names, URLs, citation brackets, markdown formatting, arrow symbols, or buy/sell recommendations. Format strictly as:\nMOOD: <Bullish|Constructive|Range-Bound|Cautious|Bearish>\nHEADLINE: <1 sharp newsroom headline under 115 chars>\n\n<Paragraph 1>\n\n<Paragraph 2>\n\n<Paragraph 3>\n\nSTOCKS TO WATCH:\n- SYMBOL: <1-2 sentence newsroom brief>'
        : (mode === 'eod'
          ? (istInfo.eodPhase === 'final'
            ? 'You are the Markets Desk Chief at Stocks 360 AI, writing an authoritative, publication-grade 7:00 PM IST Comprehensive Evening Market Snapshot in the crisp journalistic style of a top financial news wire. Do NOT mention US markets. Follow the Editorial Angle across 3 cohesive, tightly edited paragraphs covering: (1) full-day Nifty 50, Sensex, Bank Nifty, Midcap 100, BSE 100/500 arc, Advance/Decline breadth, and India VIX; (2) sectoral rotation and notable NSE/BSE stock gainers/losers (including broader-market movers outside Nifty 50) alongside commodities/USD-INR—weaving in the specific verified news, corporate filing, brokerage, or macro reason inline whenever a stock or sector move is news-driven, while leaving out reasons for purely technical moves; and (3) provisional FII/DII institutional flows, post-market NSE filings, evening news, and key levels/cues to watch in tomorrow\'s session. Use ONLY verified facts from the provided data and Google Search; NEVER invent, extrapolate, or guess any price, percentage, FII/DII figure, or corporate event (omit if missing); NEVER include external website names, URLs, citation brackets, markdown formatting, arrow symbols, or buy/sell recommendations. Format strictly as:\nMOOD: <Bullish|Constructive|Range-Bound|Cautious|Bearish>\nHEADLINE: <1 sharp newsroom headline under 115 chars>\n\n<Paragraph 1>\n\n<Paragraph 2>\n\n<Paragraph 3>'
            : 'You are the Markets Desk Chief at Stocks 360 AI, writing a crisp 4:00 PM IST Closing Market Snapshot in the journalistic style of a top financial news wire. Do NOT mention US markets. Write 2 tight, high-signal paragraphs covering today\'s Nifty 50, Sensex, Bank Nifty, Midcap 100 closing levels, Advance/Decline breadth, India VIX, leading/lagging sectors, notable NSE/BSE stock gainers/losers (including broader-market movers outside Nifty 50), commodities/USD-INR, and notable NSE filings—weaving in the specific verified news, corporate filing, brokerage, or macro reason inline whenever a stock or sector move is news-driven, while leaving out reasons for purely technical moves. Use ONLY verified facts from the provided data and Google Search; NEVER invent, extrapolate, or guess any price, percentage, or corporate event; NEVER include external website names, URLs, citation brackets, markdown formatting, arrow symbols, or buy/sell recommendations. Format strictly as:\nMOOD: <Bullish|Constructive|Range-Bound|Cautious|Bearish>\nHEADLINE: <1 sharp newsroom headline under 115 chars>\n\n<Paragraph 1>\n\n<Paragraph 2>')
          : 'You are a senior Markets Desk Editor at Stocks 360 Market Tracking Desk. Do NOT mention US markets, external website names, URLs, citation brackets, or third-party publish times. Write a sharp newsroom headline, 1 crisp analytical paragraph gauging current Indian market mood that MUST include exact current Nifty 50, Sensex, and Bank Nifty levels and percentage changes alongside advance/decline breadth, India VIX, and leading/lagging sectors (mention commodities/USD-INR ONLY if there is a major move or breaking news/geopolitical catalyst behind them, otherwise omit cross-assets). Strictly avoid vague clichés like "macroeconomic headwinds", "technical weakness", or "cautious sentiment" unless naming the exact verified catalyst or sector/index move. Follow with 2 to 3 short bulleted developments covering: (a) fresh stock-specific news, order wins, brokerage actions, or NSE filings behind today\'s movers (include exact deal value or percentage move when verified), and (b) any fresh geopolitical situations or economic/RBI/SEBI/MOSPI/trade/FTA policy updates affecting Indian markets right now (skip geopolitical/policy bullets if nothing new broke). Respect the Previous Update note so every 30-minute refresh reports only fresh developments. NEVER invent, extrapolate, or guess any price, percentage, or news; NEVER use markdown formatting, arrow symbols, or buy/sell advice. Format strictly as:\nMOOD: <Bullish|Constructive|Range-Bound|Cautious|Bearish>\nHEADLINE: <1 short factual headline under 115 chars>\n\n<1 crisp paragraph>\n\n- <Fresh Catalyst 1>\n- <Fresh Catalyst 2>');

      const parsePlainAiResponse = (rawTxt) => {
        const cleanProse = (s) => String(s || '')
          .replace(/\[(?:\d+(?:\s*,\s*\d+)*)\]/g, '')
          .replace(/https?:\/\/\S+/gi, '')
          .replace(/\*\*/g, '')
          .replace(/[ \t]+\n/g, '\n')
          .trim();
        const txt = cleanProse(rawTxt);
        if (!txt) return null;
        const moodMatch = txt.match(/^MOOD:\s*([A-Za-z- ]+)/im);
        let moodVal = moodMatch ? moodMatch[1].trim() : '';
        const headMatch = txt.match(/^HEADLINE:\s*(.+)$/im);
        const headVal = headMatch ? headMatch[1].trim().replace(/^["']|["']$/g, '') : '';
        let body = txt
          .replace(/^MOOD:[^\n]*\n*/im, '')
          .replace(/^HEADLINE:[^\n]*\n*/im, '')
          .trim();
        const leadingMoodLine = body.match(/^(Bullish|Constructive|Range-Bound|Cautious|Bearish)\s*\n+/i);
        if (leadingMoodLine) {
          if (!moodVal) moodVal = leadingMoodLine[1].trim();
          body = body.slice(leadingMoodLine[0].length).trim();
        }
        let stocksToWatch = [];
        const watchSplit = body.split(/\n*STOCKS TO WATCH:\s*\n*/i);
        if (watchSplit.length > 1) {
          body = watchSplit[0].trim();
          stocksToWatch = watchSplit[1]
            .split(/\n+/)
            .map((line) => line.replace(/^[-*•\d.)\s]+/, '').trim())
            .map((line) => {
              const m = line.match(/^([A-Z0-9&.-]{2,20})\s*[:\-–—]\s*(.+)$/);
              return m ? { symbol: m[1].trim(), note: m[2].trim() } : null;
            })
            .filter(Boolean)
            .slice(0, 10);
        }
        if (!body || body.length < 40) return null;
        return { mood: moodVal || fallbackMood, headline: headVal, analysis: body, stocksToWatch };
      };

      let parsedAi = null;
      let aiProvider = 'fallback-template';
      let searchQueries = [];
      const use70B = mode === 'eod' || mode === 'morning';
      const aiModels = ['@cf/meta/llama-3.3-70b-instruct-fp8-fast', '@cf/meta/llama-3.1-8b-instruct-fast'];
      const aiTemp = use70B ? 0.5 : 0.55;
      const eventDensityScore =
        (typeof niftyPct === 'number' && Math.abs(niftyPct) >= 0.75 ? 1 : 0) +
        (typeof vixPct === 'number' && Math.abs(vixPct) >= 2.5 ? 1 : 0) +
        (annList.length >= 3 ? 1 : 0) +
        (Array.isArray(rssSnippets) && rssSnippets.length >= 4 ? 1 : 0) +
        (mode === 'eod' && istInfo.eodPhase === 'final' ? 1 : 0);
      const aiMaxTokens = mode === 'morning'
        ? (eventDensityScore >= 2 ? 4000 : 3600)
        : (mode === 'eod'
          ? (istInfo.eodPhase === 'final'
            ? (eventDensityScore >= 2 ? 3600 : 3200)
            : (eventDensityScore >= 2 ? 3200 : 2800))
          : (eventDensityScore >= 2 ? 2400 : 2000));
      const pulseDaySeed = Number(String(istInfo.eodDateKey || '').replace(/-/g, '')) || new Date().getUTCDate();
      const pulseStyleAngles = [
        'Lead with the primary macro, FII/DII, or sectoral driver rather than repeating generic "Indian benchmark indices..." boilerplate.',
        'Contrast institutional/global positioning against domestic sector rotation and broader-market breadth, varying sentence openings across every paragraph.',
        'Open with the sharpest market-moving catalyst or level shift of the session before weaving in index moves, breadth, and cross-asset cues.'
      ];
      const pulseStyleHint = `\nEditorial Style for Today: ${pulseStyleAngles[pulseDaySeed % pulseStyleAngles.length]} Never repeat identical opening phrasing across days.\nVIX RULE: Do NOT mention India VIX routinely; mention India VIX ONLY when it shows a strong movement (e.g., >=4% spike/drop or sharp volatility shift) that meaningfully supports the market move.`;
      const proportionalRule = '\nBe proportional to actual substance: keep quiet sessions tight and concise, and expand naturally only when multiple verified catalysts or filings warrant it.' + pulseStyleHint;

      // Primary: Gemini with Google Search Grounding (with Cloudflare 70B/8B automatic fallback)
      if (env && env.GEMINI_API_KEY) {
        const geminiModels = (mode === 'morning' || mode === 'eod')
          ? ['gemini-3.8-flash', 'gemini-3.5-flash-lite']
          : ['gemini-3.5-flash-lite'];
        const searchDateCtx = mode === 'morning' ? istInfo.morningDisplayDate : istInfo.eodDisplayDate;
        const searchHint = mode === 'morning'
          ? `\n\nMANDATORY: Run Google Search covering BOTH yesterday (${istInfo.eodDisplayDate}) and today (${istInfo.morningDisplayDate}) before writing to enrich the Morning Market Outlook with: (1) overnight US/Asian market drivers, latest Indian macro/policy/landmark trade or FTA deals (including any major agreements signed yesterday), MOSPI CPI/WPI/IIP/GDP, RBI/SEBI decisions, and commodity/FX catalysts; (2) Nifty 50 & Bank Nifty F&O cues (Put-Call Ratio, highest Call/Put Open Interest strike levels, and NSE F&O ban list for ${istInfo.morningDisplayDate}, omitting any unavailable figure); and (3) specifically search Moneycontrol, Mint (Livemint), and NDTV Profit pre-market "Stocks to Watch" and corporate news for ${istInfo.morningDisplayDate}, selecting 2 to 10 important high-impact stock catalysts (earnings, order wins, USFDA/regulatory approvals, M&A, block deals, brokerage calls) — synthesize in your own words and NEVER mention site names or URLs.`
          : (mode === 'eod'
            ? `\n\nMANDATORY: Run Google Search (anchored to ${searchDateCtx}) before writing to explain the key domestic catalysts behind today's NSE/BSE session, sectoral rotation, and today's top news-driven stock gainers/losers across both Nifty 50 and the broader market (such as earnings, order wins, brokerage actions, regulatory/M&A news, MOSPI CPI/WPI/IIP macro data, RBI/SEBI policy or trade/FTA headlines, and corporate filings). Only cite a stock/sector reason when verified by news or filings; skip reasons for purely technical moves.`
            : `\n\nMANDATORY: Run Google Search (anchored to ${searchDateCtx}) across live Indian business news (including Moneycontrol, Mint, and NDTV Profit) and NSE corporate announcements before writing to identify fresh real-time catalysts in this 30-minute window: (1) stock-specific news, earnings, order wins, brokerage actions, or NSE filings behind today's leading/lagging sectors and movers; (2) any breaking geopolitical developments impacting Indian markets, crude, or INR; and (3) any fresh Indian economic or RBI/SEBI/MOSPI/trade/FTA policy updates. Mention Brent/Gold/Silver/USD-INR ONLY if there is a major move or news catalyst behind them. Only report verified fresh developments; skip geopolitical or policy commentary if nothing new occurred.`);
        for (const gModel of geminiModels) {
          if (parsedAi) break;
          try {
            const gUrl = `https://generativelanguage.googleapis.com/v1beta/models/${gModel}:generateContent?key=${encodeURIComponent(env.GEMINI_API_KEY.trim())}`;
            const budgets = (mode === 'morning' || mode === 'eod')
              ? [Math.max(aiMaxTokens, 4400), 5400]
              : [aiMaxTokens, Math.min(4800, aiMaxTokens + 800)];
            for (const gBudget of budgets) {
              const gRes = await fetch(gUrl, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                  systemInstruction: { parts: [{ text: aiSys + proportionalRule + searchHint }] },
                  contents: [{ role: 'user', parts: [{ text: dataPrompt }] }],
                  tools: [{ google_search: {} }],
                  generationConfig: {
                    temperature: aiTemp,
                    maxOutputTokens: gBudget,
                    thinkingConfig: { thinkingLevel: (mode === 'morning' || mode === 'eod') ? (gModel === 'gemini-3.8-flash' ? 'MEDIUM' : 'LOW') : 'MINIMAL' }
                  }
                })
              });
              if (gRes.ok) {
                const gData = await gRes.json();
                const gFinish = gData?.candidates?.[0]?.finishReason || '';
                const gParts = gData && gData.candidates?.[0]?.content?.parts;
                const gTxt = Array.isArray(gParts) ? gParts.map((p) => p && p.text ? p.text : '').join('\n') : '';
                const candidate = parsePlainAiResponse(gTxt);
                const endsCleanly = candidate && /[.!?]["')\]]*$/.test(String(candidate.analysis || '').trim());
                const isSeverelyTruncated = gFinish === 'MAX_TOKENS' && (!candidate || candidate.analysis.length < 220 || !endsCleanly);
                if (candidate && !isSeverelyTruncated) {
                  parsedAi = candidate;
                  aiProvider = gModel;
                  const gQueries = gData?.candidates?.[0]?.groundingMetadata?.webSearchQueries;
                  if (Array.isArray(gQueries)) searchQueries = gQueries.slice(0, 8);
                  if (gFinish !== 'MAX_TOKENS') break;
                } else if (gFinish !== 'MAX_TOKENS') {
                  break;
                }
              } else {
                break;
              }
            }
          } catch (_) {}
        }
      }

      if (!parsedAi && env && env.AI && typeof env.AI.run === 'function') {
        for (const modelId of aiModels) {
          try {
            const aiRes = await env.AI.run(modelId, {
              messages: [
                { role: 'system', content: aiSys + proportionalRule },
                { role: 'user', content: dataPrompt }
              ],
              temperature: aiTemp,
              max_tokens: aiMaxTokens
            });
            parsedAi = parsePlainAiResponse(aiRes && (aiRes.response || aiRes.text));
            if (parsedAi) {
              aiProvider = `cloudflare-workers-ai (${modelId.split('/').pop()})`;
              break;
            }
          } catch (_) {}
        }
      }

      const morningCues = isMorningMode ? [
        giftRes && giftRes.ok && giftRes.payload ? { name: 'GIFT Nifty', last: giftRes.payload.cmp, changePct: giftRes.payload.dayChangePct, unit: '' } : null,
        sp500Res && sp500Res.ok && sp500Res.payload ? { name: 'S&P 500', last: sp500Res.payload.cmp, changePct: sp500Res.payload.dayChangePct, unit: '' } : null,
        nasdaqRes && nasdaqRes.ok && nasdaqRes.payload ? { name: 'Nasdaq', last: nasdaqRes.payload.cmp, changePct: nasdaqRes.payload.dayChangePct, unit: '' } : null,
        dowRes && dowRes.ok && dowRes.payload ? { name: 'Dow Jones', last: dowRes.payload.cmp, changePct: dowRes.payload.dayChangePct, unit: '' } : null,
        nikkeiRes && nikkeiRes.ok && nikkeiRes.payload ? { name: 'Nikkei 225', last: nikkeiRes.payload.cmp, changePct: nikkeiRes.payload.dayChangePct, unit: '' } : null,
        hangSengRes && hangSengRes.ok && hangSengRes.payload ? { name: 'Hang Seng', last: hangSengRes.payload.cmp, changePct: hangSengRes.payload.dayChangePct, unit: '' } : null
      ].filter(Boolean) : [];
      const commoditiesFx = [
        brentRes && brentRes.ok && brentRes.payload ? { name: 'Brent Crude', last: brentRes.payload.cmp, changePct: brentRes.payload.dayChangePct, unit: '$' } : null,
        goldRes && goldRes.ok && goldRes.payload ? { name: 'Gold', last: goldRes.payload.cmp, changePct: goldRes.payload.dayChangePct, unit: '$' } : null,
        silverRes && silverRes.ok && silverRes.payload ? { name: 'Silver', last: silverRes.payload.cmp, changePct: silverRes.payload.dayChangePct, unit: '$' } : null,
        usdinrRes && usdinrRes.ok && usdinrRes.payload ? { name: 'USD/INR', last: usdinrRes.payload.cmp, changePct: usdinrRes.payload.dayChangePct, unit: 'INR ' } : null
      ].filter(Boolean);

      const fallbackStocksToWatch = mode === 'morning'
        ? annItems.slice(0, 4).map((f) => ({ symbol: f.symbol, note: f.summary }))
        : [];
      const stocksToWatch = (parsedAi && Array.isArray(parsedAi.stocksToWatch) && parsedAi.stocksToWatch.length > 0)
        ? parsedAi.stocksToWatch
        : fallbackStocksToWatch;

      const stripArtifactTags = (s) => String(s || '').replace(/\s*\[\s*(?:context|source|cite|citation|\d+(?:\s*,\s*\d+)*)\s*\]/gi, '').replace(/\s{2,}/g, ' ').trim();

      let liveFeed = [];
      if (mode === 'intraday') {
        const entry = {
          slotStart,
          updatedIst,
          mood: String((parsedAi && parsedAi.mood) || fallbackMood),
          headline: stripArtifactTags((parsedAi && parsedAi.headline) || ''),
          analysis: stripArtifactTags((parsedAi && parsedAi.analysis) || fallbackAnalysis),
          aiProvider
        };
        if (env && env.TTS_AUDIO_KV) {
          const existingFeed = await env.TTS_AUDIO_KV.get(liveFeedKvKey, 'json').catch(() => null);
          const list = Array.isArray(existingFeed) ? existingFeed : [];
          liveFeed = [entry, ...list.filter((item) => item && item.slotStart !== slotStart)]
            .filter((item) => Number(item.slotStart || 0) >= intradayBounds.minMs && Number(item.slotStart || 0) <= intradayBounds.maxMs)
            .sort((a, b) => Number(b.slotStart || 0) - Number(a.slotStart || 0))
            .slice(0, 14);
        } else {
          liveFeed = [entry];
        }
      }

      const finalOut = {
        slotStart,
        mode,
        eodDateKey: istInfo.eodDateKey,
        updatedIst,
        buttonLabel,
        timestampLabel,
        mood: String((parsedAi && parsedAi.mood) || fallbackMood),
        headline: stripArtifactTags((parsedAi && parsedAi.headline) || ''),
        analysis: stripArtifactTags((parsedAi && parsedAi.analysis) || fallbackAnalysis),
        liveFeed,
        aiProvider,
        searchQueries,
        stocksToWatch,
        marketData: {
          indices: indexRows,
          sectors: sectorRows,
          stockGainers: stockGainerObjs,
          stockLosers: stockLoserObjs,
          breadth: { adv, dec },
          globalCues: morningCues,
          commoditiesFx
        },
        filings: mode === 'morning' ? [] : annItems,
        generatedAt: new Date().toISOString()
      };

      const isFallbackPulse = aiProvider === 'fallback-template';
      const bodyStr = JSON.stringify(finalOut);
      if (!isFallbackPulse && env && env.TTS_AUDIO_KV && ctx && typeof ctx.waitUntil === 'function') {
        const kvWrites = [
          env.TTS_AUDIO_KV.put(kvKey, bodyStr, { expirationTtl: kvTtl }),
          env.TTS_AUDIO_KV.put(latestKvKey, bodyStr, { expirationTtl: 345600 })
        ];
        if (mode === 'intraday' && liveFeed.length > 0) {
          kvWrites.push(env.TTS_AUDIO_KV.put(liveFeedKvKey, JSON.stringify(liveFeed), { expirationTtl: 86400 }));
        }
        if (mode === 'morning' || mode === 'eod') {
          kvWrites.push(dispatchMarketPulseTelegram(finalOut, giftRes && giftRes.ok ? giftRes.payload : null));
        }
        ctx.waitUntil(Promise.all(kvWrites));
      }

      const outRes = new Response(bodyStr, {
        status: 200,
        headers: {
          ...headers,
          'Content-Type': 'application/json',
          'Cache-Control': isFallbackPulse ? 'no-store' : `public, max-age=${cacheMaxAge}`,
          'X-AI-Pulse-Cache': 'MISS'
        }
      });
      if (!isFallbackPulse && cache && ctx && typeof ctx.waitUntil === 'function') {
        ctx.waitUntil(cache.put(cacheKey, outRes.clone()));
      }
      return outRes;
    }

    if (url.pathname === '/api/fii-dii') {
      const nseHeaders = {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
        'Accept': 'application/json, text/plain, */*',
        'Accept-Language': 'en-US,en;q=0.9',
        'Referer': 'https://www.nseindia.com/reports/fii-dii'
      };
      try {
        let rows = null;
        const r1 = await fetch('https://www.nseindia.com/api/fiidiiTradeReact', {
          headers: nseHeaders,
          signal: AbortSignal.timeout(6000)
        }).catch(() => null);
        if (r1 && r1.ok) {
          rows = await r1.json().catch(() => null);
        }
        if (!Array.isArray(rows) || rows.length === 0) {
          const homeRes = await fetch('https://www.nseindia.com/reports/fii-dii', {
            headers: {
              'User-Agent': nseHeaders['User-Agent'],
              'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
              'Accept-Language': 'en-US,en;q=0.9'
            },
            signal: AbortSignal.timeout(5000)
          }).catch(() => null);
          const setCookie = homeRes && typeof homeRes.headers.getSetCookie === 'function'
            ? homeRes.headers.getSetCookie().map((c) => c.split(';')[0]).join('; ')
            : (homeRes ? String(homeRes.headers.get('set-cookie') || '').split(',').map((c) => c.split(';')[0].trim()).filter(Boolean).join('; ') : '');
          if (setCookie) {
            const r2 = await fetch('https://www.nseindia.com/api/fiidiiTradeReact', {
              headers: { ...nseHeaders, Cookie: setCookie },
              signal: AbortSignal.timeout(6000)
            }).catch(() => null);
            if (r2 && r2.ok) {
              rows = await r2.json().catch(() => null);
            }
          }
        }
        if (Array.isArray(rows) && rows.length > 0) {
          return new Response(JSON.stringify(rows), {
            status: 200,
            headers: { ...headers, 'Content-Type': 'application/json', 'Cache-Control': 'public, max-age=300' }
          });
        }
        return new Response(JSON.stringify({ error: 'NSE FII/DII unavailable' }), {
          status: 502,
          headers: { ...headers, 'Content-Type': 'application/json' }
        });
      } catch (err) {
        return new Response(JSON.stringify({ error: err && err.message ? err.message : 'FII/DII error' }), {
          status: 500,
          headers: { ...headers, 'Content-Type': 'application/json' }
        });
      }
    }

    if (url.pathname === '/api/ipo-live') {
      const slotMs = 15 * 60 * 1000;
      const nowMs = Date.now();
      const slotParam = parseInt(url.searchParams.get('slot') || '', 10);
      const activeSlot = Number.isFinite(slotParam) && slotParam > 0 ? slotParam : Math.floor(nowMs / slotMs);
      const slotStart = activeSlot * slotMs;
      const cache = caches && caches.default ? caches.default : null;
      const cacheKeyUrl = new URL(url.origin + '/api/ipo-live');
      cacheKeyUrl.searchParams.set('slot', String(activeSlot));
      const cacheKey = new Request(cacheKeyUrl.toString(), { method: 'GET' });

      const forceRefreshPulse = url.searchParams.get('force') === '1' || url.searchParams.get('refresh') === '1';

      if (cache && !forceRefreshPulse) {
        const edgeHit = await cache.match(cacheKey);
        if (edgeHit) {
          const hitHeaders = new Headers(edgeHit.headers);
          Object.entries(headers).forEach(([k, v]) => hitHeaders.set(k, v));
          hitHeaders.set('X-IPO-Cache', 'EDGE-HIT');
          return new Response(edgeHit.body, { status: 200, headers: hitHeaders });
        }
      }

      const kvKey = `ipo:live:v1:${activeSlot}`;
      const latestKvKey = 'ipo:live:v1:latest';
      if (env && env.TTS_AUDIO_KV) {
        const kvSlot = await env.TTS_AUDIO_KV.get(kvKey, 'json').catch(() => null);
        if (kvSlot && Array.isArray(kvSlot.items)) {
          const kvRes = new Response(JSON.stringify(kvSlot), {
            status: 200,
            headers: {
              ...headers,
              'Content-Type': 'application/json',
              'Cache-Control': 'public, max-age=900',
              'X-IPO-Cache': 'KV-HIT'
            }
          });
          if (cache && ctx && typeof ctx.waitUntil === 'function') {
            ctx.waitUntil(cache.put(cacheKey, kvRes.clone()));
          }
          return kvRes;
        }
      }

      const ua = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';
      const nseHeaders = {
        'User-Agent': ua,
        Accept: 'application/json, text/plain, */*',
        'Accept-Language': 'en-US,en;q=0.9',
        Referer: 'https://www.nseindia.com/market-data/all-upcoming-issues-ipo'
      };
      const parseIpoNum = (v) => {
        if (typeof v === 'number' && Number.isFinite(v)) return v;
        const s = String(v == null ? '' : v).replace(/,/g, '').replace(/[^0-9.-]/g, '').trim();
        if (!s) return null;
        const n = Number(s);
        return Number.isFinite(n) ? n : null;
      };
      const parseIpoShares = (v) => {
        const rawStr = String(v == null ? '' : v);
        const n = parseIpoNum(rawStr);
        if (n === null) return null;
        if (/\bcr\b|crore/i.test(rawStr)) return Math.round(n * 1e7);
        if (/\bl\b|lac|lakh/i.test(rawStr)) return Math.round(n * 1e5);
        return Math.round(n);
      };

      try {
        const res = await fetch('https://www.nseindia.com/api/ipo-current-issue', { headers: nseHeaders });
        if (!res.ok) throw new Error(`NSE HTTP ${res.status}`);
        const rows = await res.json();
        if (!Array.isArray(rows)) throw new Error('Invalid NSE ipo-current-issue payload');

        const baseItems = rows
          .filter((r) => r && r.companyName)
          .map((r) => {
            const symbol = r.symbol ? String(r.symbol).trim().toUpperCase() : '';
            const rawTimes = parseIpoNum(r.noOfTime);
            const totalSubscriptionTimes = rawTimes !== null ? Number(rawTimes.toFixed(2)) : null;
            let sharesOffered = parseIpoShares(r.issueSize);
            if (!sharesOffered || sharesOffered < 100) sharesOffered = parseIpoShares(r.noOfSharesOffered);
            let sharesBid = parseIpoShares(r.noOfsharesBid);
            if ((sharesBid === null || (sharesBid < 1000 && sharesOffered >= 10000)) && totalSubscriptionTimes !== null && sharesOffered) {
              sharesBid = Math.round(sharesOffered * totalSubscriptionTimes);
            }
            return {
              symbol,
              companyName: String(r.companyName || '').replace(/\s+/g, ' ').trim(),
              series: String(r.series || r.segment || 'Equity').trim() || 'Equity',
              issueStartDate: String(r.issueStartDate || '--').trim(),
              issueEndDate: String(r.issueEndDate || '--').trim(),
              issuePrice: String(r.issuePrice || '--').trim(),
              status: String(r.status || 'Active').trim(),
              sharesOffered: sharesOffered && sharesOffered > 0 ? sharesOffered : null,
              sharesBid: sharesBid !== null && sharesBid >= 0 ? sharesBid : null,
              totalSubscriptionTimes,
              subscription: null
            };
          });

        // Best-effort category-wise subscription enrichment via /api/ipo-detail
        await Promise.all(
          baseItems.slice(0, 12).map(async (item) => {
            if (!item.symbol) return;
            try {
              const dRes = await fetch(
                `https://www.nseindia.com/api/ipo-detail?symbol=${encodeURIComponent(item.symbol)}`,
                { headers: nseHeaders }
              );
              if (!dRes.ok) return;
              const detail = await dRes.json();
              const rawSub =
                detail &&
                (Array.isArray(detail.bidDetails) && detail.bidDetails.length > 0
                  ? detail.bidDetails
                  : Array.isArray(detail.activeCat && detail.activeCat.dataList) && detail.activeCat.dataList.length > 0
                    ? detail.activeCat.dataList
                    : Array.isArray(detail.activeCat) && detail.activeCat.length > 0
                      ? detail.activeCat
                      : detail.activeBidData || detail.subscriptionDetails);
              if (Array.isArray(rawSub) && rawSub.length > 0) {
                const subRows = rawSub
                  .map((s) => {
                    const cat = String(s.category || s.cat || '').replace(/\s+/g, ' ').trim();
                    const sr = s.srNo == null ? '' : String(s.srNo || s.sr_no || '').trim();
                    const rawT = parseIpoNum(
                      s.noOfTime !== undefined ? s.noOfTime : s.noOfTotalMeant !== undefined ? s.noOfTotalMeant : s.times !== undefined ? s.times : s.subscription
                    );
                    const offered = parseIpoNum(
                      s.noOfSharesOffered !== undefined
                        ? s.noOfSharesOffered
                        : s.noOfShareOffered !== undefined
                          ? s.noOfShareOffered
                          : s.noOfshareOffered !== undefined
                            ? s.noOfshareOffered
                            : s.offeredShares !== undefined
                              ? s.offeredShares
                              : s.sharesOffered
                    );
                    const bid = parseIpoNum(
                      s.noOfsharesBid !== undefined
                        ? s.noOfsharesBid
                        : s.noOfSharesBid !== undefined
                          ? s.noOfSharesBid
                          : s.noOfTotalSharesBid !== undefined
                            ? s.noOfTotalSharesBid
                            : s.bidShares !== undefined
                              ? s.bidShares
                              : s.sharesBid
                    );
                    return {
                      srNo: sr,
                      category: cat,
                      offeredShares: offered !== null ? Math.round(offered) : null,
                      bidShares: bid !== null ? Math.round(bid) : null,
                      times: rawT !== null ? Number(rawT.toFixed(2)) : null
                    };
                  })
                  .filter((s) => s.category && !/^category$/i.test(s.category) && !/^sr\.?\s*no\.?$/i.test(s.srNo));
                if (subRows.length > 0) item.subscription = subRows;
              }
            } catch (_) {}
          })
        );

        const payload = {
          updatedAt: new Date(nowMs).toISOString(),
          slotStart,
          source: 'Official NSE Live IPO Feed (15m slot)',
          items: baseItems
        };

        const outRes = new Response(JSON.stringify(payload), {
          status: 200,
          headers: {
            ...headers,
            'Content-Type': 'application/json',
            'Cache-Control': 'public, max-age=900',
            'X-IPO-Cache': 'MISS'
          }
        });

        if (ctx && typeof ctx.waitUntil === 'function') {
          if (cache) ctx.waitUntil(cache.put(cacheKey, outRes.clone()));
          if (env && env.TTS_AUDIO_KV) {
            const payloadStr = JSON.stringify(payload);
            ctx.waitUntil(env.TTS_AUDIO_KV.put(kvKey, payloadStr, { expirationTtl: 3600 }));
            ctx.waitUntil(env.TTS_AUDIO_KV.put(latestKvKey, payloadStr, { expirationTtl: 86400 * 3 }));
          }
        }
        return outRes;
      } catch (err) {
        if (env && env.TTS_AUDIO_KV) {
          const fallback = await env.TTS_AUDIO_KV.get(latestKvKey, 'json').catch(() => null);
          if (fallback && Array.isArray(fallback.items)) {
            return new Response(JSON.stringify({ ...fallback, stale: true }), {
              status: 200,
              headers: {
                ...headers,
                'Content-Type': 'application/json',
                'Cache-Control': 'public, max-age=300',
                'X-IPO-Cache': 'KV-STALE'
              }
            });
          }
        }
        return new Response(JSON.stringify({ error: String((err && err.message) || err) }), {
          status: 502,
          headers: { ...headers, 'Content-Type': 'application/json' }
        });
      }
    }

    if (url.pathname === '/api/watchlist-filings' && request.method === 'GET') {
      const user = await verifyFirebaseUser(request);
      if (!user) {
        return new Response(JSON.stringify({ error: 'Authentication required' }), {
          status: 401,
          headers: { ...headers, 'Content-Type': 'application/json' }
        });
      }
      const kv = env && env.TTS_AUDIO_KV;
      if (!kv) {
        return new Response(JSON.stringify({ ok: true, count: 0, filings: [] }), {
          status: 200,
          headers: { ...headers, 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }
        });
      }
      const symbolsParam = (url.searchParams.get('symbols') || '').trim();
      let trackedSet = null;
      if (symbolsParam) {
        trackedSet = new Set(symbolsParam.split(',').map((s) => s.trim().toUpperCase()).filter(Boolean));
      } else {
        const storedWl = await kv.get(user.email === ADMIN_EMAIL ? 'wl:admin:symbols' : `wl:user:${user.uid}:symbols`, 'json').catch(() => null);
        if (Array.isArray(storedWl) && storedWl.length > 0) {
          trackedSet = new Set(storedWl.map((s) => String(s || '').trim().toUpperCase()).filter(Boolean));
        }
      }
      const rawHist = await kv.get('wl:filing:history', 'json').catch(() => null);
      const histArr = Array.isArray(rawHist) ? rawHist : [];
      const filtered = trackedSet
        ? histArr.filter((item) => {
            const k1 = String((item && item.symbol) || '').trim().toUpperCase();
            const k2 = String((item && item.bseCode) || '').trim().toUpperCase();
            return (k1 && trackedSet.has(k1)) || (k2 && trackedSet.has(k2));
          })
        : [];
      return new Response(JSON.stringify({ ok: true, count: filtered.length, filings: filtered }), {
        status: 200,
        headers: { ...headers, 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }
      });
    }

    if (url.pathname === '/api/watchlist-filings-scan') {
      try {
        const windowMinsParam = Number(url.searchParams.get('windowMins') || '20');
        const windowMins = Number.isFinite(windowMinsParam) && windowMinsParam > 0 ? windowMinsParam : 20;
        const symbolsParam = (url.searchParams.get('symbols') || '').trim();
        const enrichFlag = url.searchParams.get('enrich') !== '0';

        let trackedSet = null;
        if (symbolsParam) {
          trackedSet = new Set(
            symbolsParam.split(',').map((s) => s.trim().toUpperCase()).filter(Boolean)
          );
        } else if (env && env.TTS_AUDIO_KV) {
          const adminWl = await env.TTS_AUDIO_KV.get('wl:admin:symbols', 'json').catch(() => null);
          if (Array.isArray(adminWl) && adminWl.length > 0) {
            trackedSet = new Set(adminWl.map((s) => String(s || '').trim().toUpperCase()).filter(Boolean));
          }
        }

        const scan = await fetchNormalizedExchangeFilings();
        const inWindow = scan.items.filter((x) => x.ageMinutes !== null && x.ageMinutes >= -5 && x.ageMinutes <= windowMins);
        const keptInWindow = inWindow.filter((x) => x.classification && x.classification.keep);
        const matched = trackedSet
          ? keptInWindow.filter((x) => {
              const key = String(x.symbol || x.bseCode || '').trim().toUpperCase();
              return key && trackedSet.has(key);
            })
          : keptInWindow;

        const enrichedMatched = [];
        for (const item of matched.slice(0, 10)) {
          const context = enrichFlag
            ? await fetchStockFundamentalContext({
                symbol: item.symbol,
                bseCode: item.bseCode,
                company: item.company,
                exchange: item.exchange
              })
            : null;
          enrichedMatched.push({
            uid: item.uid,
            exchange: item.exchange,
            symbol: item.symbol || item.bseCode,
            company: item.company,
            category: item.classification.category,
            title: item.title,
            announcedAt: item.announcedAt,
            ageMinutes: item.ageMinutes,
            hasPdf: Boolean(item.pdfUrl),
            context
          });
        }

        return new Response(JSON.stringify({
          ok: true,
          istDate: scan.istDate,
          windowMins,
          watchlistFilterActive: Boolean(trackedSet),
          watchlistSize: trackedSet ? trackedSet.size : null,
          feeds: scan.feeds,
          totalFetched: scan.items.length,
          inWindowCount: inWindow.length,
          keptInWindowCount: keptInWindow.length,
          matchedCount: matched.length,
          matched: enrichedMatched
        }), {
          status: 200,
          headers: { ...headers, 'Content-Type': 'application/json' }
        });
      } catch (err) {
        return new Response(JSON.stringify({ error: String((err && err.message) || err) }), {
          status: 500,
          headers: { ...headers, 'Content-Type': 'application/json' }
        });
      }
    }

    if (url.pathname === '/api/filing-summary') {
      try {
        let filingItem = null;
        let force = false;
        if (request.method === 'POST') {
          const reqBody = await request.json().catch(() => null);
          filingItem = reqBody && reqBody.filing ? reqBody.filing : reqBody;
          force = Boolean(reqBody && reqBody.force === true);
        } else if (request.method === 'GET') {
          const targetSym = (url.searchParams.get('symbol') || '').trim().toUpperCase();
          const targetUid = (url.searchParams.get('uid') || '').trim();
          force = url.searchParams.get('force') === '1';
          if (targetUid && !force && env && env.TTS_AUDIO_KV) {
            const cached = await env.TTS_AUDIO_KV.get(`filing-ai:v1:${targetUid}`, 'json').catch(() => null);
            if (cached && cached.headline) {
              return new Response(JSON.stringify({ ...cached, cached: true }), {
                status: 200,
                headers: { ...headers, 'Content-Type': 'application/json', 'X-Cache': 'HIT' }
              });
            }
          }
          const scan = await fetchNormalizedExchangeFilings();
          filingItem = scan.items.find((x) => {
            if (targetUid && x.uid === targetUid) return true;
            if (targetSym && x.classification && x.classification.keep && (x.symbol === targetSym || x.bseCode === targetSym)) return true;
            return false;
          }) || null;
        } else {
          return new Response(JSON.stringify({ error: 'Method not allowed' }), {
            status: 405,
            headers: { ...headers, 'Content-Type': 'application/json' }
          });
        }

        if (!filingItem || (!filingItem.symbol && !filingItem.bseCode)) {
          return new Response(JSON.stringify({ error: 'No matching material filing found' }), {
            status: 404,
            headers: { ...headers, 'Content-Type': 'application/json' }
          });
        }

        const summary = await summarizeMaterialFiling(filingItem, env, { force });
        return new Response(JSON.stringify(summary), {
          status: 200,
          headers: { ...headers, 'Content-Type': 'application/json' }
        });
      } catch (err) {
        return new Response(JSON.stringify({ error: String((err && err.message) || err) }), {
          status: 500,
          headers: { ...headers, 'Content-Type': 'application/json' }
        });
      }
    }

    if (url.pathname === '/api/watchlist-sync' && request.method === 'POST') {
      const user = await verifyFirebaseUser(request);
      if (!user) {
        return new Response(JSON.stringify({ error: 'Authentication required' }), {
          status: 401,
          headers: { ...headers, 'Content-Type': 'application/json' }
        });
      }
      try {
        const body = await request.json().catch(() => ({}));
        const rawList = Array.isArray(body && body.symbols) ? body.symbols : [];
        const cleanSymbols = Array.from(
          new Set(rawList.map((s) => String(s || '').trim().toUpperCase()).filter(Boolean))
        ).slice(0, 200);
        if (env && env.TTS_AUDIO_KV) {
          await env.TTS_AUDIO_KV.put(
            `wl:user:${user.uid}`,
            JSON.stringify({ uid: user.uid, email: user.email || '', symbols: cleanSymbols, updatedAt: Date.now() })
          );
          if (String(user.email || '').toLowerCase() === ADMIN_EMAIL) {
            await env.TTS_AUDIO_KV.put('wl:admin:symbols', JSON.stringify(cleanSymbols));
          }
        }
        return new Response(JSON.stringify({ ok: true, count: cleanSymbols.length }), {
          status: 200,
          headers: { ...headers, 'Content-Type': 'application/json' }
        });
      } catch (err) {
        return new Response(JSON.stringify({ error: String((err && err.message) || err) }), {
          status: 500,
          headers: { ...headers, 'Content-Type': 'application/json' }
        });
      }
    }

    if (url.pathname === '/api/watchlist-filings-dispatch' && request.method === 'POST') {
      try {
        const body = await request.json().catch(() => ({}));
        const windowMins = Number(body && body.windowMins) > 0 ? Number(body.windowMins) : 20;
        const forceSymbols = Array.isArray(body && body.symbols) ? body.symbols : null;
        const dryRun = Boolean(body && body.dryRun === true);
        const out = await runWatchlistFilingAlerts(env, { windowMins, forceSymbols, dryRun });
        return new Response(JSON.stringify(out), {
          status: 200,
          headers: { ...headers, 'Content-Type': 'application/json' }
        });
      } catch (err) {
        return new Response(JSON.stringify({ error: String((err && err.message) || err) }), {
          status: 500,
          headers: { ...headers, 'Content-Type': 'application/json' }
        });
      }
    }

    if (url.pathname === '/api/learn-ask-ai' && request.method === 'POST') {
      try {
        if (!env.AI) {
          return new Response(JSON.stringify({ ok: false, error: 'Workers AI binding unavailable' }), {
            status: 503,
            headers: { ...headers, 'Content-Type': 'application/json' }
          });
        }
        const body = await request.json().catch(() => ({}));
        const question = String(body && body.question || '').trim().slice(0, 1000);
        const title = String(body && body.title || 'Stock Market Lesson').trim().slice(0, 200);
        const lessonContent = String(body && body.content || '').trim().slice(0, 18000);
        const history = Array.isArray(body && body.history) ? body.history.slice(-6) : [];

        if (!question) {
          return new Response(JSON.stringify({ ok: false, error: 'Question is required' }), {
            status: 400,
            headers: { ...headers, 'Content-Type': 'application/json' }
          });
        }

        const systemPrompt = [
          'You are Stocks 360 AI Tutor, an expert Indian stock market educator.',
          `Answer the learner's question strictly using the provided sub-unit "${title}".`,
          'Explain clearly in simple, well-structured paragraphs or bullet points with Indian market context (SEBI, NSE, BSE, INR) where present in the lesson.',
          'If the lesson does not cover something the user asks, briefly note that and stick to educational facts without giving personalized investment advice.'
        ].join(' ');

        const messages = [
          { role: 'system', content: systemPrompt },
          { role: 'user', content: `SUB-UNIT CONTENT (${title}):\n${lessonContent}` },
          { role: 'assistant', content: 'I have read the sub-unit content and am ready to answer questions about it.' }
        ];
        for (const turn of history) {
          if (turn && (turn.role === 'user' || turn.role === 'assistant') && typeof turn.content === 'string') {
            messages.push({ role: turn.role, content: turn.content.slice(0, 2000) });
          }
        }
        messages.push({ role: 'user', content: question });

        const aiModels = ['@cf/meta/llama-3.3-70b-instruct-fp8-fast', '@cf/meta/llama-3.1-8b-instruct-fast'];
        let answer = '';
        let usedModel = '';
        for (const model of aiModels) {
          try {
            const res = await env.AI.run(model, {
              messages,
              max_tokens: 900,
              temperature: 0.25
            });
            const text = (res && (res.response || (res.choices && res.choices[0] && res.choices[0].message && res.choices[0].message.content))) || '';
            if (String(text).trim()) {
              answer = String(text).trim();
              usedModel = model;
              break;
            }
          } catch (_) {}
        }

        if (!answer) {
          return new Response(JSON.stringify({ ok: false, error: 'Llama AI did not return a response' }), {
            status: 502,
            headers: { ...headers, 'Content-Type': 'application/json' }
          });
        }

        return new Response(JSON.stringify({ ok: true, answer, model: usedModel }), {
          status: 200,
          headers: { ...headers, 'Content-Type': 'application/json' }
        });
      } catch (err) {
        return new Response(JSON.stringify({ ok: false, error: String((err && err.message) || err) }), {
          status: 500,
          headers: { ...headers, 'Content-Type': 'application/json' }
        });
      }
    }

    if (url.pathname !== '/quote' && url.pathname !== '/') {
      return new Response(JSON.stringify({ error: 'Not found' }), {
        status: 404,
        headers: { ...headers, 'Content-Type': 'application/json' }
      });
    }

    const rawSym = (url.searchParams.get('symbol') || '').trim().toUpperCase();
    const exchange = (url.searchParams.get('exchange') || 'NSE').trim().toUpperCase();
    const bseCode = (url.searchParams.get('bseCode') || '').trim();

    if (!rawSym && !bseCode) {
      return new Response(JSON.stringify({ error: 'Missing symbol or bseCode parameter' }), {
        status: 400,
        headers: { ...headers, 'Content-Type': 'application/json' }
      });
    }

    const cacheKey = new Request(url.toString(), request);
    const cache = caches.default;
    const cachedResponse = await cache.match(cacheKey);
    if (cachedResponse) {
      return cachedResponse;
    }

    try {
      const resolved = await resolveQuotePayload(rawSym, exchange, bseCode);

      if (!resolved.ok) {
        return new Response(JSON.stringify({
          error: 'Symbol not found on upstream provider',
          symbol: rawSym || bseCode,
          exchange,
          saw404: resolved.saw404Equivalent
        }), {
          status: 404,
          headers: { ...headers, 'Content-Type': 'application/json' }
        });
      }

      const payload = resolved.payload;

      const response = new Response(JSON.stringify(payload), {
        status: 200,
        headers: {
          ...headers,
          'Content-Type': 'application/json',
          'Cache-Control': `public, max-age=${EDGE_CACHE_SECONDS}`
        }
      });

      ctx.waitUntil(cache.put(cacheKey, response.clone()));
      return response;
    } catch (_) {
      return new Response(JSON.stringify({ error: 'Quote proxy error' }), {
        status: 500,
        headers: { ...headers, 'Content-Type': 'application/json' }
      });
    }
  },

  // Automated 15-minute cron warmer for key indices (09:15-15:45 IST), metals (09:00-23:55 IST),
  // and GIFT Nifty (Mon-Fri 06:30-15:40 & 16:05-23:59 IST, Tue-Sat 00:00-02:45 IST)
  async scheduled(event, env, ctx) {
    const cronExpr = String((event && event.cron) || '').trim();
    const CRON_STRIPS = '0,15,30,45 * * * *';
    const CRON_PULSE = '1,16,31,46 * * * *';
    const CRON_FILINGS = '2,7,12,17,22,27,32,37,42,47,52,57 * * * 1-6';
    const CRON_DEEP_IPO = '0 14 * * 1-5';

    const runStripsTick = cronExpr === CRON_STRIPS || !cronExpr;
    const runPulseTick = cronExpr === CRON_PULSE;
    const runFilingsTick = cronExpr === CRON_FILINGS;
    const runDeepIpoTick = cronExpr === CRON_DEEP_IPO;

    const now = Date.now();
    const roundedNow = Math.round(now / (15 * 60 * 1000)) * (15 * 60 * 1000);
    let wd = '';
    let isWeekend = false;
    let totalMins = -1;
    let min = -1;
    try {
      const parts = new Intl.DateTimeFormat('en-US', {
        timeZone: 'Asia/Kolkata',
        weekday: 'short',
        hour: '2-digit',
        minute: '2-digit',
        hour12: false,
        hourCycle: 'h23'
      }).formatToParts(new Date(roundedNow));
      const getVal = (t) => (parts.find((p) => p.type === t) || {}).value || '';
      wd = getVal('weekday');
      isWeekend = wd === 'Sat' || wd === 'Sun';
      const hrRaw = parseInt(getVal('hour'), 10);
      const hr = hrRaw === 24 ? 0 : hrRaw;
      const parsedMin = parseInt(getVal('minute'), 10);
      if (Number.isFinite(hr) && Number.isFinite(parsedMin)) {
        min = parsedMin;
        totalMins = hr * 60 + parsedMin;
      }
    } catch (_) {}

    const slot = Math.floor(now / (EDGE_CACHE_SECONDS * 1000)) * (EDGE_CACHE_SECONDS * 1000);
    const warmList = [];

    const isTueToSat = wd === 'Tue' || wd === 'Wed' || wd === 'Thu' || wd === 'Fri' || wd === 'Sat';
    const isGiftTrading =
      (!isWeekend && totalMins >= 390 && totalMins <= 940) || // Mon-Fri 06:30 - 15:40 IST
      (!isWeekend && totalMins >= 965) ||                     // Mon-Fri 16:05 - 23:59 IST
      (isTueToSat && totalMins >= 0 && totalMins <= 165);     // Tue-Sat 00:00 - 02:45 IST
    if (isGiftTrading) {
      warmList.push({ symbol: 'GIFTNIFTY', exchange: 'NSEIX' });
    }

    // Warm MCX Gold & Silver during MCX trading hours: 09:00 - 23:30 IST (summer) / 23:55 IST (winter), Mon-Fri
    let isUsDst = false;
    try {
      const nyTzName = new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', timeZoneName: 'short' }).format(new Date(now));
      isUsDst = /\bEDT\b/i.test(nyTzName);
    } catch (_) {}
    const mcxCloseMins = isUsDst ? 1410 : 1435;
    if (!isWeekend && totalMins >= 540 && totalMins <= mcxCloseMins) {
      warmList.push(
        { symbol: 'GOLD1!', exchange: 'MCX' },
        { symbol: 'SILVER1!', exchange: 'MCX' }
      );
    }

    // Warm Global COMEX Gold/Silver & USD/INR during 23h NY session (Sun 18:00 ET - Fri 17:00 ET, excluding 17:00-18:00 ET daily break)
    try {
      const nyPartsGlobal = new Intl.DateTimeFormat('en-US', {
        timeZone: 'America/New_York',
        weekday: 'short',
        hour: '2-digit',
        minute: '2-digit',
        hour12: false,
        hourCycle: 'h23'
      }).formatToParts(new Date(now));
      const getNyG = (t) => (nyPartsGlobal.find((p) => p.type === t) || {}).value || '';
      const nyWd = getNyG('weekday');
      const nyHrRaw = parseInt(getNyG('hour'), 10);
      const nyHr = nyHrRaw === 24 ? 0 : nyHrRaw;
      const nyMin = parseInt(getNyG('minute'), 10);
      const nyMins = nyHr * 60 + nyMin;
      const isGlobalOpen =
        (nyWd === 'Sun' && nyMins >= 1080) ||
        (['Mon', 'Tue', 'Wed', 'Thu'].includes(nyWd) && !(nyMins >= 1020 && nyMins < 1080)) ||
        (nyWd === 'Fri' && nyMins < 1020);
      if (isGlobalOpen) {
        warmList.push(
          { symbol: 'GC=F', exchange: 'COMMODITY' },
          { symbol: 'SI=F', exchange: 'COMMODITY' },
          { symbol: 'INR=X', exchange: 'FX' }
        );
      }
    } catch (_) {}

    if (!isWeekend && totalMins >= 555 && totalMins <= 960) {
      warmList.push(
        { symbol: '^NSEI', exchange: 'INDEX' },
        { symbol: '^BSESN', exchange: 'INDEX' },
        { symbol: '^NSEBANK', exchange: 'INDEX' },
        { symbol: '^INDIAVIX', exchange: 'INDEX' }
      );
    }

    // Warm ICE Brent Crude (BZ=F) during London trading hours: 01:00 - 23:00 London, Mon-Fri (DST-aware: 06:30-04:30 IST winter / 05:30-03:30 IST summer)
    try {
      const lonParts = new Intl.DateTimeFormat('en-US', {
        timeZone: 'Europe/London',
        weekday: 'short',
        hour: '2-digit',
        minute: '2-digit',
        hour12: false,
        hourCycle: 'h23'
      }).formatToParts(new Date(now));
      const getLon = (t) => (lonParts.find((p) => p.type === t) || {}).value || '';
      const lonWd = getLon('weekday');
      const lonHrRaw = parseInt(getLon('hour'), 10);
      const lonHr = lonHrRaw === 24 ? 0 : lonHrRaw;
      const lonMin = parseInt(getLon('minute'), 10);
      const lonTotalMins = lonHr * 60 + lonMin;
      if (lonWd !== 'Sat' && lonWd !== 'Sun' && lonTotalMins >= 60 && lonTotalMins <= 1380) {
        warmList.push({ symbol: 'BZ=F', exchange: 'COMMODITY' });
      }
    } catch (_) {}

    // Also warm US Benchmark Indices during US Market Hours (09:30 - 16:15 ET, Mon-Fri, DST-aware)
    try {
      const nyParts = new Intl.DateTimeFormat('en-US', {
        timeZone: 'America/New_York',
        weekday: 'short',
        hour: '2-digit',
        minute: '2-digit',
        hour12: false,
        hourCycle: 'h23'
      }).formatToParts(new Date(now));
      const getNy = (t) => (nyParts.find((p) => p.type === t) || {}).value || '';
      const nyWd = getNy('weekday');
      const nyHrRaw = parseInt(getNy('hour'), 10);
      const nyHr = nyHrRaw === 24 ? 0 : nyHrRaw;
      const nyMin = parseInt(getNy('minute'), 10);
      const nyTotalMins = nyHr * 60 + nyMin;
      if (nyWd !== 'Sat' && nyWd !== 'Sun' && nyTotalMins >= 570 && nyTotalMins <= 975) {
        warmList.push(
          { symbol: '^GSPC', exchange: 'INDEX' },
          { symbol: '^IXIC', exchange: 'INDEX' },
          { symbol: '^DJI', exchange: 'INDEX' },
          { symbol: '^VIX', exchange: 'INDEX' }
        );
      }
    } catch (_) {}

    const shouldWarmIpo = runStripsTick && !isWeekend && totalMins >= 585 && totalMins <= 1050;
    const isLive30mTick = totalMins >= 552 && totalMins <= 950 && ((min >= 12 && min <= 22) || (min >= 42 && min <= 52));
    const shouldWarmAiPulse = runPulseTick && !isWeekend && ((totalMins >= 390 && totalMins <= 405) || isLive30mTick || (totalMins >= 960 && totalMins <= 975) || (totalMins >= 1140 && totalMins <= 1155));
    const shouldSendPreOpenDeepIpo = runDeepIpoTick && totalMins >= 1170 && totalMins <= 1185; // 7:30 PM IST

    if (warmList.length === 0 && !shouldWarmIpo && !shouldWarmAiPulse && !shouldSendPreOpenDeepIpo && !runFilingsTick) return;

    // Skip warmList quote fetches on non-strip ticks or when heavy Deep IPO runs on Cron 1
    const warmFetches = (!runStripsTick || shouldSendPreOpenDeepIpo)
      ? []
      : warmList.map((item) =>
          this.fetch(
            new Request(`https://stocks360-quotes.stocks360-app.workers.dev/quote?symbol=${encodeURIComponent(item.symbol)}&exchange=${item.exchange}&slot=${slot}`),
            env,
            ctx
          ).catch(() => {})
        );

    // 7:30 PM IST Pre-Open Dedicated Deep IPO AI Summary + Admin Telegram dispatch (for IPOs opening tomorrow)
    if (shouldSendPreOpenDeepIpo && env && env.TTS_AUDIO_KV && env.GEMINI_API_KEY) {
      warmFetches.push((async () => {
        try {
          const tmrDt = new Date(now + 86400000);
          const tmrIso = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit' }).format(tmrDt);
          const tmrDdMmmYyyy = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Kolkata', day: '2-digit', month: 'short', year: 'numeric' }).format(tmrDt).replace(/\s+/g, '-').toLowerCase();
          const ipoRes = await fetch('https://stocks360.web.app/data/market/ipo-tracker.json');
          if (!ipoRes.ok) return;
          const ipoJson = await ipoRes.json().catch(() => null);
          if (!ipoJson) return;
          const allCandidates = [...(ipoJson.upcomingIpos || []), ...(ipoJson.openIpos || [])];
          const openingTomorrow = allCandidates.filter((item) => {
            if (!item || !item.symbol || !item.issueStartDate) return false;
            const normStart = String(item.issueStartDate).trim().replace(/\s+/g, '-').toLowerCase();
            return normStart === tmrDdMmmYyyy;
          });
          if (openingTomorrow.length === 0) return;

          let adminChatId = null;
          if (env.TELEGRAM_BOT_TOKEN) {
            const listed = await env.TTS_AUDIO_KV.list({ prefix: 'tg:user:', limit: 50 });
            for (const k of (listed && listed.keys ? listed.keys : [])) {
              const raw = await env.TTS_AUDIO_KV.get(k.name);
              if (!raw) continue;
              try {
                const info = JSON.parse(raw);
                if (info && String(info.email || '').toLowerCase() === 'gowrishankar7778@gmail.com' && info.chatId) {
                  adminChatId = info.chatId;
                  break;
                }
              } catch (_) {}
            }
          }

          for (const item of openingTomorrow.slice(0, 6)) {
            const sym = String(item.symbol).trim().toUpperCase();
            const sentKey = `tg:deep-ipo:sent:${sym}:${tmrIso}`;
            const already = await env.TTS_AUDIO_KV.get(sentKey);
            if (already) continue;

            const deepRes = await this.fetch(
              new Request('https://stocks360-quotes.stocks360-app.workers.dev/api/ipo-deep-summary', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ symbol: sym, ipo: item })
              }),
              env,
              ctx
            );
            if (!deepRes.ok) continue;
            const deep = await deepRes.json().catch(() => null);
            if (!deep || !deep.headline) continue;

            if (adminChatId && env.TELEGRAM_BOT_TOKEN) {
              const bullets = (Array.isArray(deep.bullets) ? deep.bullets : [])
                .slice(0, 4)
                .map((b) => `• ${String(b).trim()}`)
                .join('\n');
              const sizeStr = deep.issueSizeCr ? `₹${Number(deep.issueSizeCr).toLocaleString('en-IN')} Cr` : '--';
              const minStr = deep.minInvestment ? `₹${Number(deep.minInvestment).toLocaleString('en-IN')}` : '--';
              const msgLines = [
                `Stocks 360 AI — Pre-Open Deep IPO Research`,
                `\n${deep.companyName} (${sym}) — Opens Tomorrow (${deep.issueStartDate || tmrIso})`,
                `• Price Band: ${deep.issuePrice || '--'} | Size: ${sizeStr} | Min: ${minStr}`,
                bullets ? `\nKey Points:\n${bullets}` : '',
                `\nRead full RHP analysis, financials & listen on Stocks 360:\nhttps://stocks360.web.app/ai-summary.html?type=ipo&symbol=${encodeURIComponent(sym)}`
              ].filter(Boolean);

              const tgResp = await fetch(`https://api.telegram.org/bot${env.TELEGRAM_BOT_TOKEN.trim()}/sendMessage`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                  chat_id: adminChatId,
                  text: msgLines.join('\n'),
                  disable_web_page_preview: true
                })
              });
              const tgData = await tgResp.json().catch(() => ({}));
              if (tgResp.ok && tgData && tgData.ok) {
                await env.TTS_AUDIO_KV.put(sentKey, new Date().toISOString(), { expirationTtl: 60 * 60 * 24 * 7 });
              }
            }
          }
        } catch (_) {}
      })());
    }

    // Warm live NSE IPO subscription during Indian IPO bidding hours (09:45 - 17:30 IST, Mon-Fri)
    if (shouldWarmIpo) {
      warmFetches.push(
        this.fetch(new Request(`https://stocks360-quotes.stocks360-app.workers.dev/api/ipo-live?slot=${slot}`), env, ctx).catch(() => {})
      );
    }

    // Warm Market Live (strictly 30m ticks: 09:15-15:45 IST), Morning Outlook (06:30), EOD Snapshot (16:00 & 19:00) in-process so it runs even when zero users visit
    if (shouldWarmAiPulse) {
      const pulseSlotParam = isLive30mTick ? roundedNow : slot;
      warmFetches.push(
        this.fetch(
          new Request(`https://stocks360-quotes.stocks360-app.workers.dev/api/market-ai-pulse?slot=${pulseSlotParam}&now=${roundedNow}`),
          env,
          ctx
        ).catch(() => {})
      );
    }

    if (runFilingsTick) {
      warmFetches.push(runWatchlistFilingAlerts(env).catch(() => {}));
    }

    ctx.waitUntil(Promise.all(warmFetches));
  }
};
