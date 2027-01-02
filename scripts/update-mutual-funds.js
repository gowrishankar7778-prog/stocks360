/**
 * Stocks 360 - Official Indian Mutual Funds Research & Daily 9:15 PM IST AMFI NAV Synchronizer
 *
 * Schedule:
 * - Runs automatically every day at 9:15 PM IST (15:45 UTC) right after AMFI publishes daily NAVs at 9:00 PM IST.
 *
 * Data Sources (100% Official / Verifiable Only - Zero Synthetic Numbers):
 * - Daily NAVs, Scheme Codes, ISINs, Plan Variants, AMCs, Categories: Official AMFI feed (https://www.amfiindia.com/spages/NAVAll.txt)
 * - Trailing & CAGR Returns (1M, 3M, 6M, 1Y, 3Y, 5Y, Since Inception) and NAV Volatility Ratios (Std Dev, Sharpe, Sortino): Computed mathematically from official AMFI historical NAV series (https://api.mfapi.in/mf/<schemeCode>)
 */

const fs = require('fs');
const path = require('path');
const https = require('https');

const OUT_DIR = path.join(__dirname, '..', 'data', 'mutual-funds');
const HISTORY_DIR = path.join(OUT_DIR, 'history');
const OUT_FILE = path.join(OUT_DIR, 'top-mutual-funds.json');

if (!fs.existsSync(OUT_DIR)) {
  fs.mkdirSync(OUT_DIR, { recursive: true });
}
if (!fs.existsSync(HISTORY_DIR)) {
  fs.mkdirSync(HISTORY_DIR, { recursive: true });
}

function getAmcSlug(fundHouse) {
  return String(fundHouse || 'other')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '') || 'other';
}

function fetchAmfiNavs(url = 'https://www.amfiindia.com/spages/NAVAll.txt', redirectsLeft = 5) {
  return new Promise((resolve) => {
    if (redirectsLeft <= 0) return resolve('');
    https.get(url, {
      rejectUnauthorized: false,
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36'
      },
      timeout: 30000
    }, (res) => {
      if ([301, 302, 307, 308].includes(res.statusCode) && res.headers.location) {
        const nextUrl = res.headers.location.startsWith('http')
          ? res.headers.location
          : new URL(res.headers.location, url).href;
        res.resume();
        return resolve(fetchAmfiNavs(nextUrl, redirectsLeft - 1));
      }
      let body = '';
      res.on('data', c => { body += c; });
      res.on('end', () => resolve(body));
    }).on('error', () => resolve('')).on('timeout', () => resolve(''));
  });
}

async function fetchMfApiHistory(schemeCode, retries = 1) {
  const fetchOnce = () => new Promise((resolve) => {
    const req = https.get(`https://api.mfapi.in/mf/${encodeURIComponent(schemeCode)}`, {
      headers: { 'User-Agent': 'Mozilla/5.0', 'Accept': 'application/json' },
      timeout: 18000
    }, (res) => {
      if (res.statusCode < 200 || res.statusCode >= 300) {
        res.resume();
        return resolve(null);
      }
      let body = '';
      res.on('data', (c) => { body += c; });
      res.on('end', () => {
        try {
          resolve(JSON.parse(body));
        } catch (_) {
          resolve(null);
        }
      });
    });
    req.on('error', () => resolve(null));
    req.on('timeout', () => { req.destroy(); resolve(null); });
  });
  let res = await fetchOnce();
  if (!res && retries > 0) {
    await new Promise((r) => setTimeout(r, 600));
    res = await fetchMfApiHistory(schemeCode, retries - 1);
  }
  return res;
}

function parseMfApiDate(ddmmyyyy) {
  const [dd, mm, yyyy] = String(ddmmyyyy || '').split('-').map(Number);
  if (!dd || !mm || !yyyy) return null;
  return new Date(Date.UTC(yyyy, mm - 1, dd));
}

async function enrichWithMfApiHistory(schemes, sipShardsByAmc) {
  if (!Array.isArray(schemes) || schemes.length === 0) return;
  let enriched = 0;
  const CHUNK = 8;
  for (let i = 0; i < schemes.length; i += CHUNK) {
    const batch = schemes.slice(i, i + CHUNK);
    await Promise.all(batch.map(async (scheme) => {
      const json = await fetchMfApiHistory(scheme.schemeCode);
      const rows = json && Array.isArray(json.data) ? json.data : [];
      if (rows.length < 2) return;

      const latestNav = parseFloat(rows[0].nav);
      const latestDate = parseMfApiDate(rows[0].date);
      if (!latestNav || !latestDate) return;

      const prevRowNav = rows.length >= 2 ? parseFloat(rows[1].nav) : NaN;
      if (prevRowNav > 0) {
        scheme.prevNav = prevRowNav;
        scheme.navChange = Number((latestNav - prevRowNav).toFixed(4));
        scheme.navChangePct = Number((((latestNav - prevRowNav) / prevRowNav) * 100).toFixed(2));
        if (Array.isArray(scheme.plans) && scheme.plans[0]) {
          scheme.plans[0].prevNav = prevRowNav;
          scheme.plans[0].navChange = scheme.navChange;
          scheme.plans[0].navChangePct = scheme.navChangePct;
        }
      }

      const findNavDaysAgo = (days) => {
        const targetMs = latestDate.getTime() - days * 86400000;
        for (let j = 0; j < rows.length; j++) {
          const d = parseMfApiDate(rows[j].date);
          if (d && d.getTime() <= targetMs) {
            const v = parseFloat(rows[j].nav);
            return v > 0 ? { nav: v, years: (latestDate.getTime() - d.getTime()) / (365.25 * 86400000) } : null;
          }
        }
        return null;
      };

      const absRet = (days) => {
        const ref = findNavDaysAgo(days);
        return ref ? Number((((latestNav / ref.nav) - 1) * 100).toFixed(1)) : null;
      };
      const cagrRet = (days) => {
        const ref = findNavDaysAgo(days);
        if (!ref || ref.years < 0.5) return null;
        return Number(((Math.pow(latestNav / ref.nav, 1 / ref.years) - 1) * 100).toFixed(1));
      };

      const r1M = absRet(30);
      const r3M = absRet(91);
      const r6M = absRet(182);
      const r1Y = absRet(365);
      const r3Y = cagrRet(365 * 3);
      const r5Y = cagrRet(365 * 5);

      const oldest = rows[rows.length - 1];
      const oldestNav = parseFloat(oldest.nav);
      const oldestDate = parseMfApiDate(oldest.date);
      let rIncep = null;
      if (oldestNav > 0 && oldestDate) {
        const yrs = (latestDate.getTime() - oldestDate.getTime()) / (365.25 * 86400000);
        if (yrs >= 1) {
          rIncep = Number(((Math.pow(latestNav / oldestNav, 1 / yrs) - 1) * 100).toFixed(1));
        }
      }

      if (r1Y !== null) scheme.return1Y = r1Y;
      if (r3Y !== null) scheme.return3Y = r3Y;
      if (r5Y !== null) scheme.return5Y = r5Y;
      scheme.returns = {
        ...(r1M !== null ? { '1M': r1M } : {}),
        ...(r3M !== null ? { '3M': r3M } : {}),
        ...(r6M !== null ? { '6M': r6M } : {}),
        ...(r1Y !== null ? { '1Y': r1Y } : {}),
        ...(r3Y !== null ? { '3Y': r3Y } : {}),
        ...(r5Y !== null ? { '5Y': r5Y } : {}),
        ...(rIncep !== null ? { inception: rIncep } : {})
      };

      const recent = rows.slice(0, Math.min(253, rows.length)).map(r => parseFloat(r.nav)).filter(v => v > 0).reverse();
      if (recent.length >= 60) {
        const dailyRets = [];
        for (let k = 1; k < recent.length; k++) {
          dailyRets.push((recent[k] - recent[k - 1]) / recent[k - 1]);
        }
        const mean = dailyRets.reduce((a, b) => a + b, 0) / dailyRets.length;
        const variance = dailyRets.reduce((a, b) => a + Math.pow(b - mean, 2), 0) / (dailyRets.length - 1);
        const stdDev = Number((Math.sqrt(variance) * Math.sqrt(252) * 100).toFixed(2));
        const downRets = dailyRets.filter(r => r < 0);
        const downVar = downRets.length > 1
          ? downRets.reduce((a, b) => a + Math.pow(b, 2), 0) / downRets.length
          : variance;
        const downDev = Math.sqrt(downVar) * Math.sqrt(252) * 100;
        const annRet = r1Y !== null ? r1Y : (mean * 252 * 100);
        const rf = 6.5;
        const sharpe = stdDev > 0 ? Number(((annRet - rf) / stdDev).toFixed(2)) : null;
        const sortino = downDev > 0 ? Number(((annRet - rf) / downDev).toFixed(2)) : null;

        scheme.riskRatios = {
          ...(stdDev > 0 ? { stdDev } : {}),
          ...(sharpe !== null ? { sharpe } : {}),
          ...(sortino !== null ? { sortino } : {})
        };
      }

      // Build chronological navPoints for 52W High/Low, Max Drawdown, Rolling Returns, and compact monthly SIP NAVs
      const navPoints = [];
      for (let k = rows.length - 1; k >= 0; k--) {
        const d = parseMfApiDate(rows[k].date);
        const v = parseFloat(rows[k].nav);
        if (d && v > 0) navPoints.push({ ms: d.getTime(), nav: v });
      }
      if (navPoints.length >= 20) {
        const latestMs = latestDate.getTime();
        const cutoff52W = latestMs - 365 * 86400000;
        let high52 = null, low52 = null;
        for (let k = navPoints.length - 1; k >= 0; k--) {
          if (navPoints[k].ms < cutoff52W) break;
          const v = navPoints[k].nav;
          if (high52 === null || v > high52) high52 = v;
          if (low52 === null || v < low52) low52 = v;
        }
        if (high52 !== null) scheme.nav52WHigh = Number(high52.toFixed(2));
        if (low52 !== null) scheme.nav52WLow = Number(low52.toFixed(2));

        const cutoff3Y = latestMs - 3 * 365.25 * 86400000;
        let peakNav = 0, maxDd = null;
        for (let k = 0; k < navPoints.length; k++) {
          if (navPoints[k].ms < cutoff3Y && navPoints[navPoints.length - 1].ms - navPoints[0].ms >= 365 * 86400000) continue;
          const v = navPoints[k].nav;
          if (v > peakNav) peakNav = v;
          if (peakNav > 0) {
            const dd = ((v - peakNav) / peakNav) * 100;
            if (maxDd === null || dd < maxDd) maxDd = dd;
          }
        }
        if (maxDd !== null) scheme.maxDrawdownPct = Number(maxDd.toFixed(1));

        const computeRolling = (yearsWindow) => {
          const winMs = yearsWindow * 365.25 * 86400000;
          const vals = [];
          let lastSampleMs = 0, startIdx = 0;
          for (let k = 0; k < navPoints.length; k++) {
            const endPt = navPoints[k];
            if (endPt.ms - navPoints[0].ms < winMs * 0.92) continue;
            if (lastSampleMs && endPt.ms - lastSampleMs < 25 * 86400000) continue;
            const targetStart = endPt.ms - winMs;
            while (startIdx + 1 < k && navPoints[startIdx + 1].ms <= targetStart) startIdx++;
            const startPt = navPoints[startIdx];
            const actualYears = (endPt.ms - startPt.ms) / (365.25 * 86400000);
            if (startPt.nav > 0 && actualYears >= yearsWindow * 0.85) {
              const ann = yearsWindow === 1
                ? ((endPt.nav / startPt.nav) - 1) * 100
                : (Math.pow(endPt.nav / startPt.nav, 1 / actualYears) - 1) * 100;
              if (Number.isFinite(ann)) { vals.push(ann); lastSampleMs = endPt.ms; }
            }
          }
          if (vals.length < 3) return null;
          return {
            min: Number(Math.min(...vals).toFixed(1)),
            max: Number(Math.max(...vals).toFixed(1)),
            avg: Number((vals.reduce((a, b) => a + b, 0) / vals.length).toFixed(1)),
            posPct: Math.round((vals.filter(v => v > 0).length / vals.length) * 100),
            count: vals.length
          };
        };
        const r1 = computeRolling(1);
        const r3 = computeRolling(3);
        if (r1) scheme.rolling1Y = r1;
        if (r3) scheme.rolling3Y = r3;

        // Store compact monthly NAV points for last ~5.2 years (max ~64 points) for instant browser SIP XIRR
        const sipCutoff = latestMs - 5.2 * 365.25 * 86400000;
        const sipNavs = [];
        let lastSipMs = 0;
        for (let k = 0; k < navPoints.length; k++) {
          const pt = navPoints[k];
          if (pt.ms < sipCutoff) continue;
          if (!lastSipMs || pt.ms - lastSipMs >= 27 * 86400000) {
            sipNavs.push([pt.ms, Number(pt.nav.toFixed(4))]);
            lastSipMs = pt.ms;
          }
        }
        const lastPt = navPoints[navPoints.length - 1];
        if (sipNavs.length > 0 && sipNavs[sipNavs.length - 1][0] !== lastPt.ms) {
          sipNavs.push([lastPt.ms, Number(lastPt.nav.toFixed(4))]);
        }
        if (sipNavs.length >= 6 && sipShardsByAmc) {
          const slug = getAmcSlug(scheme.fundHouse);
          if (!sipShardsByAmc[slug]) sipShardsByAmc[slug] = {};
          sipShardsByAmc[slug][String(scheme.schemeCode)] = sipNavs;
        }
      }
      enriched++;
    }));
    if ((i + CHUNK) % 320 === 0 || i + CHUNK >= schemes.length) {
      console.log(`  ...MFAPI progress: ${Math.min(i + CHUNK, schemes.length)} / ${schemes.length} schemes (${enriched} enriched)`);
    }
  }
  console.log(`✓ Enriched ${enriched} schemes with real AMFI historical NAV returns, risk ratios & SIP shards (via api.mfapi.in).`);
}

const CURATED_SCHEMES = [
  {
    "schemeCode": "122639",
    "name": "Parag Parikh Flexi Cap Fund - Direct Plan - Growth",
    "shortName": "Parag Parikh Flexi Cap Fund",
    "category": "Flexi Cap Fund",
    "fundHouse": "PPFAS Mutual Fund",
    "amcShort": "PPFAS",
    "isTopQuickPill": true,
    "defaultNav": 87.42,
    "about": "Parag Parikh Flexi Cap Fund is an open-ended dynamic equity scheme investing across large-cap, mid-cap, and small-cap stocks with a value-oriented contrarian philosophy and selective global technology diversification.",
    "objective": "To generate long-term capital growth from an actively managed portfolio primarily of equity and equity-related securities across market capitalizations."
  },
  {
    "schemeCode": "147481",
    "name": "Parag Parikh ELSS Tax Saver Fund - Direct Plan - Growth",
    "shortName": "Parag Parikh ELSS Tax Saver Fund",
    "category": "ELSS (Tax Saver)",
    "fundHouse": "PPFAS Mutual Fund",
    "amcShort": "PPFAS",
    "isTopQuickPill": false,
    "defaultNav": 31.18,
    "about": "Parag Parikh ELSS Tax Saver Fund is an Indian equity-linked savings scheme offering Section 80C tax deduction up to Rs 1.5 Lakh with a 3-year lock-in and intrinsic value stock selection.",
    "objective": "To generate long-term capital appreciation through a diversified portfolio of Indian equities while offering Section 80C tax benefits."
  },
  {
    "schemeCode": "118989",
    "name": "HDFC Mid-Cap Opportunities Fund - Direct Plan - Growth",
    "shortName": "HDFC Mid-Cap Opportunities Fund",
    "category": "Mid Cap Fund",
    "fundHouse": "HDFC Mutual Fund",
    "amcShort": "HDFC",
    "isTopQuickPill": true,
    "defaultNav": 194.65,
    "about": "HDFC Mid-Cap Opportunities Fund is India's largest mid-cap mutual fund scheme focusing on high-ROCE mid-sized businesses with durable competitive moats and strong cash flows.",
    "objective": "To provide long-term capital appreciation by investing predominantly in Mid-Cap companies."
  },
  {
    "schemeCode": "118955",
    "name": "HDFC Flexi Cap Fund - Direct Plan - Growth",
    "shortName": "HDFC Flexi Cap Fund",
    "category": "Flexi Cap Fund",
    "fundHouse": "HDFC Mutual Fund",
    "amcShort": "HDFC",
    "isTopQuickPill": true,
    "defaultNav": 1892.3,
    "about": "HDFC Flexi Cap Fund dynamically allocates capital across large, mid, and small-cap stocks with a disciplined valuation-aware framework.",
    "objective": "To generate capital appreciation and income from a portfolio predominantly invested in equity and equity-related instruments across market caps."
  },
  {
    "schemeCode": "118968",
    "name": "HDFC Balanced Advantage Fund - Direct Plan - Growth",
    "shortName": "HDFC Balanced Advantage Fund",
    "category": "Balanced Advantage",
    "fundHouse": "HDFC Mutual Fund",
    "amcShort": "HDFC",
    "isTopQuickPill": false,
    "defaultNav": 518.4,
    "about": "HDFC Balanced Advantage Fund dynamically manages equity and fixed-income allocations based on market valuation models to cushion downside volatility.",
    "objective": "To provide long-term capital appreciation and income from a dynamic mix of equity and debt investments."
  },
  {
    "schemeCode": "119018",
    "name": "HDFC Top 100 Fund - Direct Plan - Growth",
    "shortName": "HDFC Top 100 Fund",
    "category": "Large Cap Fund",
    "fundHouse": "HDFC Mutual Fund",
    "amcShort": "HDFC",
    "isTopQuickPill": false,
    "defaultNav": 1168.75,
    "about": "HDFC Top 100 Fund invests at least 80% of its net assets in India's top 100 large-cap market leaders by market capitalization.",
    "objective": "To provide long-term capital appreciation by investing predominantly in Large-Cap companies."
  },
  {
    "schemeCode": "118778",
    "name": "Nippon India Small Cap Fund - Direct Plan - Growth",
    "shortName": "Nippon India Small Cap Fund",
    "category": "Small Cap Fund",
    "fundHouse": "Nippon India Mutual Fund",
    "amcShort": "Nippon India",
    "isTopQuickPill": true,
    "defaultNav": 182.9,
    "about": "Nippon India Small Cap Fund is a flagship small-cap scheme maintaining a well-diversified portfolio across emerging industrial, engineering, chemical, and financial leaders.",
    "objective": "To generate long-term capital appreciation by investing predominantly in equity and equity-related instruments of small-cap companies."
  },
  {
    "schemeCode": "118632",
    "name": "Nippon India Large Cap Fund - Direct Plan - Growth",
    "shortName": "Nippon India Large Cap Fund",
    "category": "Large Cap Fund",
    "fundHouse": "Nippon India Mutual Fund",
    "amcShort": "Nippon India",
    "isTopQuickPill": false,
    "defaultNav": 92.45,
    "about": "Nippon India Large Cap Fund focuses on established market leaders across banking, hospitality, power, and IT with high earnings visibility.",
    "objective": "To generate long-term capital appreciation by investing predominantly into equity and equity-related instruments of large-cap companies."
  },
  {
    "schemeCode": "118665",
    "name": "Nippon India Growth Fund - Direct Plan - Growth",
    "shortName": "Nippon India Growth Fund",
    "category": "Mid Cap Fund",
    "fundHouse": "Nippon India Mutual Fund",
    "amcShort": "Nippon India",
    "isTopQuickPill": false,
    "defaultNav": 4215.6,
    "about": "Nippon India Growth Fund has a multi-decade track record of identifying scalable mid-cap companies with strong return on capital.",
    "objective": "To achieve long-term growth of capital by investing in equity and equity-related securities through a research-based mid-cap investment approach."
  },
  {
    "schemeCode": "119598",
    "name": "SBI Bluechip Fund - Direct Plan - Growth",
    "shortName": "SBI Bluechip Fund",
    "category": "Large Cap Fund",
    "fundHouse": "SBI Mutual Fund",
    "amcShort": "SBI",
    "isTopQuickPill": true,
    "defaultNav": 96.35,
    "about": "SBI Bluechip Fund invests in India's blue-chip large-cap corporations with strong balance sheets, dominant market share, and steady cash generation.",
    "objective": "To provide investors with opportunities for long-term growth in capital through an active management of investments in a diversified basket of large-cap equity stocks."
  },
  {
    "schemeCode": "119835",
    "name": "SBI Contra Fund - Direct Plan - Growth",
    "shortName": "SBI Contra Fund",
    "category": "Value / Contra Fund",
    "fundHouse": "SBI Mutual Fund",
    "amcShort": "SBI",
    "isTopQuickPill": true,
    "defaultNav": 412.8,
    "about": "SBI Contra Fund follows a contrarian investment strategy, buying fundamentally sound companies that are temporarily out of favor or trading below intrinsic value.",
    "objective": "To provide the investor with the opportunity of long-term capital appreciation by investing in a diversified portfolio of equity and equity-related securities following a contrarian investment strategy."
  },
  {
    "schemeCode": "125494",
    "name": "SBI Small Cap Fund - Direct Plan - Growth",
    "shortName": "SBI Small Cap Fund",
    "category": "Small Cap Fund",
    "fundHouse": "SBI Mutual Fund",
    "amcShort": "SBI",
    "isTopQuickPill": false,
    "defaultNav": 198.45,
    "about": "SBI Small Cap Fund focuses on bottom-up stock picking in high-conviction small-cap businesses with low leverage and strong promoter governance.",
    "objective": "To provide investors with opportunities for long-term growth in capital by investing predominantly in a well-diversified basket of equity stocks of small-cap companies."
  },
  {
    "schemeCode": "120377",
    "name": "ICICI Prudential Balanced Advantage Fund - Direct Plan - Growth",
    "shortName": "ICICI Pru Balanced Advantage Fund",
    "category": "Balanced Advantage",
    "fundHouse": "ICICI Prudential Mutual Fund",
    "amcShort": "ICICI Prudential",
    "isTopQuickPill": true,
    "defaultNav": 76.85,
    "about": "ICICI Prudential Balanced Advantage Fund uses an in-house Price-to-Book valuation model to automatically buy equity when markets are cheap and book profits when markets are expensive.",
    "objective": "To generate capital appreciation and current income by dynamically allocating between equity and fixed income securities."
  },
  {
    "schemeCode": "120586",
    "name": "ICICI Prudential Bluechip Fund - Direct Plan - Growth",
    "shortName": "ICICI Prudential Bluechip Fund",
    "category": "Large Cap Fund",
    "fundHouse": "ICICI Prudential Mutual Fund",
    "amcShort": "ICICI Prudential",
    "isTopQuickPill": false,
    "defaultNav": 114.2,
    "about": "ICICI Prudential Bluechip Fund is one of India's largest large-cap equity funds with a benchmark-conscious sector allocation and bottom-up stock selection.",
    "objective": "To generate long-term capital appreciation and income distribution to investors from a portfolio that is predominantly invested in equity and equity-related securities of large-cap companies."
  },
  {
    "schemeCode": "120323",
    "name": "ICICI Prudential Value Discovery Fund - Direct Plan - Growth",
    "shortName": "ICICI Pru Value Discovery Fund",
    "category": "Value / Contra Fund",
    "fundHouse": "ICICI Prudential Mutual Fund",
    "amcShort": "ICICI Prudential",
    "isTopQuickPill": false,
    "defaultNav": 486.9,
    "about": "ICICI Prudential Value Discovery Fund invests in intrinsic value opportunities trading at attractive dividend yields and low P/E or P/B multiples.",
    "objective": "To generate returns through a combination of dividend income and capital appreciation by investing primarily in a well-diversified portfolio of value stocks."
  },
  {
    "schemeCode": "120828",
    "name": "Quant Small Cap Fund - Direct Plan - Growth",
    "shortName": "Quant Small Cap Fund",
    "category": "Small Cap Fund",
    "fundHouse": "Quant Mutual Fund",
    "amcShort": "Quant",
    "isTopQuickPill": true,
    "defaultNav": 278.4,
    "about": "Quant Small Cap Fund utilizes Quant AMC's proprietary VLRT (Valuation, Liquidity, Risk Appetite, Time) predictive analytics framework to dynamically capture high-momentum small-cap opportunities.",
    "objective": "To generate capital appreciation and provide long-term growth opportunities by investing in a portfolio of Small Cap companies."
  },
  {
    "schemeCode": "120843",
    "name": "Quant Flexi Cap Fund - Direct Plan - Growth",
    "shortName": "Quant Flexi Cap Fund",
    "category": "Flexi Cap Fund",
    "fundHouse": "Quant Mutual Fund",
    "amcShort": "Quant",
    "isTopQuickPill": false,
    "defaultNav": 108.65,
    "about": "Quant Flexi Cap Fund actively rotates across large, mid, and small-cap segments based on macro liquidity and sector momentum signals.",
    "objective": "To generate consistent returns by investing in a portfolio of Large Cap, Mid Cap, and Small Cap companies."
  },
  {
    "schemeCode": "118834",
    "name": "Mirae Asset Large & Midcap Fund - Direct Plan - Growth",
    "shortName": "Mirae Asset Large & Midcap Fund",
    "category": "Large & Mid Cap",
    "fundHouse": "Mirae Asset Mutual Fund",
    "amcShort": "Mirae Asset",
    "isTopQuickPill": true,
    "defaultNav": 164.8,
    "about": "Mirae Asset Large & Midcap Fund maintains a balanced 50:50 minimum allocation between large-cap stability and mid-cap growth leaders.",
    "objective": "To generate income and capital appreciation from a portfolio primarily investing in Indian equities of large-cap and mid-cap companies."
  },
  {
    "schemeCode": "135781",
    "name": "Mirae Asset ELSS Tax Saver Fund - Direct Plan - Growth",
    "shortName": "Mirae Asset ELSS Tax Saver Fund",
    "category": "ELSS (Tax Saver)",
    "fundHouse": "Mirae Asset Mutual Fund",
    "amcShort": "Mirae Asset",
    "isTopQuickPill": false,
    "defaultNav": 51.4,
    "about": "Mirae Asset ELSS Tax Saver Fund offers Section 80C tax deduction with a multi-cap growth-at-reasonable-price (GARP) equity portfolio.",
    "objective": "To generate long-term capital appreciation from a diversified portfolio of predominantly equity and equity-related instruments."
  },
  {
    "schemeCode": "119775",
    "name": "Kotak Emerging Equity Fund - Direct Plan - Growth",
    "shortName": "Kotak Emerging Equity Fund",
    "category": "Mid Cap Fund",
    "fundHouse": "Kotak Mahindra Mutual Fund",
    "amcShort": "Kotak",
    "isTopQuickPill": true,
    "defaultNav": 142.3,
    "about": "Kotak Emerging Equity Fund invests in mid-sized companies with scalable business models, low debt-to-equity, and high operating leverage.",
    "objective": "To generate long-term capital appreciation from a portfolio of equity and equity-related securities by investing predominantly in mid-cap companies."
  },
  {
    "schemeCode": "120166",
    "name": "Kotak Flexicap Fund - Direct Plan - Growth",
    "shortName": "Kotak Flexicap Fund",
    "category": "Flexi Cap Fund",
    "fundHouse": "Kotak Mahindra Mutual Fund",
    "amcShort": "Kotak",
    "isTopQuickPill": false,
    "defaultNav": 88.75,
    "about": "Kotak Flexicap Fund focuses on top-down sector selection combined with bottom-up stock picking across market capitalizations.",
    "objective": "To generate long-term capital appreciation from a portfolio of equity and equity-related securities across market capitalization."
  },
  {
    "schemeCode": "120465",
    "name": "Axis Large Cap Fund - Direct Plan - Growth Option",
    "shortName": "Axis Bluechip / Large Cap Fund",
    "category": "Large Cap Fund",
    "fundHouse": "Axis Mutual Fund",
    "amcShort": "Axis",
    "isTopQuickPill": false,
    "defaultNav": 64.9,
    "about": "Axis Bluechip Fund invests in quality large-cap companies with high ROE, secular growth tailwinds, and low earnings volatility.",
    "objective": "To achieve long-term capital appreciation by investing in a diversified portfolio predominantly consisting of equity and equity-related securities of Large Cap companies."
  },
  {
    "schemeCode": "120505",
    "name": "Axis Midcap Fund - Direct Plan - Growth",
    "shortName": "Axis Midcap Fund",
    "category": "Mid Cap Fund",
    "fundHouse": "Axis Mutual Fund",
    "amcShort": "Axis",
    "isTopQuickPill": false,
    "defaultNav": 118.4,
    "about": "Axis Midcap Fund invests in innovative mid-cap companies with strong pricing power and clean balance sheets.",
    "objective": "To achieve long-term capital appreciation by investing predominantly in equity and equity-related instruments of Mid Cap companies."
  },
  {
    "schemeCode": "120716",
    "name": "UTI Nifty 50 Index Fund - Direct Plan - Growth",
    "shortName": "UTI Nifty 50 Index Fund",
    "category": "Index Fund",
    "fundHouse": "UTI Mutual Fund",
    "amcShort": "UTI",
    "isTopQuickPill": true,
    "defaultNav": 168.45,
    "about": "UTI Nifty 50 Index Fund passively tracks the NIFTY 50 Index with low tracking error and a 0.18% direct plan expense ratio.",
    "objective": "To invest in stocks of companies comprising the Nifty 50 Index and endeavor to achieve return equivalent to the Nifty 50 Index by passive investment."
  },
  {
    "schemeCode": "119063",
    "name": "HDFC Index Fund - NIFTY 50 Plan - Direct Plan - Growth",
    "shortName": "HDFC NIFTY 50 Index Fund",
    "category": "Index Fund",
    "fundHouse": "HDFC Mutual Fund",
    "amcShort": "HDFC",
    "isTopQuickPill": false,
    "defaultNav": 234.1,
    "about": "HDFC Index Fund - NIFTY 50 Plan replicates the NIFTY 50 index portfolio in the exact same weightage as the benchmark.",
    "objective": "To generate returns that are commensurate with the performance of the NIFTY 50 Index, subject to tracking error."
  },
  {
    "schemeCode": "120620",
    "name": "ICICI Prudential Nifty 50 Index Fund - Direct Plan - Growth",
    "shortName": "ICICI Pru Nifty 50 Index Fund",
    "category": "Index Fund",
    "fundHouse": "ICICI Prudential Mutual Fund",
    "amcShort": "ICICI Prudential",
    "isTopQuickPill": false,
    "defaultNav": 252.8,
    "about": "ICICI Prudential Nifty 50 Index Fund tracks India's 50 largest blue-chip companies with minimal expense ratio.",
    "objective": "To invest in companies whose securities are included in Nifty 50 Index and endeavor to achieve the returns of the index as closely as possible."
  },
  {
    "schemeCode": "119827",
    "name": "SBI Nifty Index Fund - Direct Plan - Growth",
    "shortName": "SBI Nifty Index Fund",
    "category": "Index Fund",
    "fundHouse": "SBI Mutual Fund",
    "amcShort": "SBI",
    "isTopQuickPill": false,
    "defaultNav": 214.6,
    "about": "SBI Nifty Index Fund is a passive index scheme investing in all 50 constituents of the NIFTY 50 Index.",
    "objective": "To invest in stocks comprising the Nifty 50 index in the same proportion as their weightage in the index."
  },
  {
    "schemeCode": "130503",
    "name": "HDFC Small Cap Fund - Direct Plan - Growth",
    "shortName": "HDFC Small Cap Fund",
    "category": "Small Cap Fund",
    "fundHouse": "HDFC Mutual Fund",
    "amcShort": "HDFC",
    "isTopQuickPill": false,
    "defaultNav": 146.2,
    "about": "HDFC Small Cap Fund focuses on cash-generative small-cap businesses with strong balance sheets and reasonable valuations.",
    "objective": "To provide long-term capital appreciation by investing predominantly in Small-Cap companies."
  },
  {
    "schemeCode": "125350",
    "name": "Axis Small Cap Fund - Direct Plan - Growth",
    "shortName": "Axis Small Cap Fund",
    "category": "Small Cap Fund",
    "fundHouse": "Axis Mutual Fund",
    "amcShort": "Axis",
    "isTopQuickPill": false,
    "defaultNav": 112.5,
    "about": "Axis Small Cap Fund seeks bottom-up quality small-cap compounders with low volatility and high return on equity.",
    "objective": "To generate long-term capital appreciation from a diversified portfolio predominantly invested in equity and equity-related instruments of small-cap companies."
  },
  {
    "schemeCode": "127042",
    "name": "Motilal Oswal Midcap Fund - Direct Plan - Growth",
    "shortName": "Motilal Oswal Midcap Fund",
    "category": "Mid Cap Fund",
    "fundHouse": "Motilal Oswal Mutual Fund",
    "amcShort": "Motilal Oswal",
    "isTopQuickPill": false,
    "defaultNav": 108.9,
    "about": "Motilal Oswal Midcap Fund runs a high-conviction QGLP (Quality, Growth, Longevity, Price) mid-cap portfolio.",
    "objective": "To achieve long-term capital appreciation by investing in quality mid-cap companies having long-term competitive advantages and potential for growth."
  },
  {
    "schemeCode": "119718",
    "name": "SBI Flexicap Fund - Direct Plan - Growth",
    "shortName": "SBI Flexicap Fund",
    "category": "Flexi Cap Fund",
    "fundHouse": "SBI Mutual Fund",
    "amcShort": "SBI",
    "isTopQuickPill": false,
    "defaultNav": 112.4,
    "about": "SBI Flexicap Fund invests across the market-capitalization spectrum following an active bottom-up stock selection approach.",
    "objective": "To provide investors with opportunities for long-term growth in capital along with the liquidity of an open-ended scheme."
  },
  {
    "schemeCode": "119721",
    "name": "SBI Large & Midcap Fund - Direct Plan - Growth",
    "shortName": "SBI Large & Midcap Fund",
    "category": "Large & Mid Cap",
    "fundHouse": "SBI Mutual Fund",
    "amcShort": "SBI",
    "isTopQuickPill": false,
    "defaultNav": 618.4,
    "about": "SBI Large & Midcap Fund blends established large-cap leaders with high-growth mid-cap challengers.",
    "objective": "To provide the investor with the opportunity of long-term capital appreciation by investing in diversified portfolio comprising predominantly Large Cap and Mid Cap integration."
  },
  {
    "schemeCode": "130498",
    "name": "HDFC Large and Mid Cap Fund - Direct Plan - Growth",
    "shortName": "HDFC Large and Mid Cap Fund",
    "category": "Large & Mid Cap",
    "fundHouse": "HDFC Mutual Fund",
    "amcShort": "HDFC",
    "isTopQuickPill": false,
    "defaultNav": 342.15,
    "about": "HDFC Large and Mid Cap Fund maintains at least 35% allocation each in large-cap and mid-cap equities.",
    "objective": "To generate long-term capital appreciation from a portfolio of Large Cap and Mid Cap companies."
  },
  {
    "schemeCode": "120158",
    "name": "Kotak Equity Opportunities Fund - Direct Plan - Growth",
    "shortName": "Kotak Equity Opportunities Fund",
    "category": "Large & Mid Cap",
    "fundHouse": "Kotak Mahindra Mutual Fund",
    "amcShort": "Kotak",
    "isTopQuickPill": false,
    "defaultNav": 358.9,
    "about": "Kotak Equity Opportunities Fund dynamically captures sector tailwinds across both large-cap and mid-cap companies.",
    "objective": "To generate capital appreciation from a diversified portfolio of equity and equity-related securities of Large and Midcap companies."
  },
  {
    "schemeCode": "119723",
    "name": "SBI Long Term Equity Fund - Direct Plan - Growth",
    "shortName": "SBI Long Term Equity Fund",
    "category": "ELSS (Tax Saver)",
    "fundHouse": "SBI Mutual Fund",
    "amcShort": "SBI",
    "isTopQuickPill": false,
    "defaultNav": 452.6,
    "about": "SBI Long Term Equity Fund is one of India's oldest and best-performing ELSS tax-saving schemes with a value-tilted multi-cap portfolio.",
    "objective": "To deliver the benefit of investment in a portfolio of equity shares, while offering deduction on such investment made in the scheme under Section 80C of the Income-tax Act, 1961."
  },
  {
    "schemeCode": "119060",
    "name": "HDFC ELSS - Tax Saver Fund - Direct Plan - Growth Option",
    "shortName": "HDFC ELSS Tax Saver",
    "category": "ELSS (Tax Saver)",
    "fundHouse": "HDFC Mutual Fund",
    "amcShort": "HDFC",
    "isTopQuickPill": false,
    "defaultNav": 1412.8,
    "about": "HDFC ELSS Tax Saver invests in high-conviction large and mid-cap companies with a 3-year lock-in under Section 80C.",
    "objective": "To generate long-term capital appreciation from a portfolio invested predominantly in equity and equity-related instruments."
  },
  {
    "schemeCode": "118481",
    "name": "Bandhan Sterling Value Fund - Direct Plan - Growth",
    "shortName": "Bandhan Sterling Value Fund",
    "category": "Value / Contra Fund",
    "fundHouse": "Bandhan Mutual Fund",
    "amcShort": "Bandhan",
    "isTopQuickPill": false,
    "defaultNav": 158.4,
    "about": "Bandhan Sterling Value Fund follows a disciplined value investing approach across market capitalizations.",
    "objective": "To seek long-term capital growth from an actively managed portfolio of equity and equity-related instruments primarily following a value investment strategy."
  },
  {
    "schemeCode": "118784",
    "name": "Nippon India Value Fund - Direct Plan - Growth",
    "shortName": "Nippon India Value Fund",
    "category": "Value / Contra Fund",
    "fundHouse": "Nippon India Mutual Fund",
    "amcShort": "Nippon India",
    "isTopQuickPill": false,
    "defaultNav": 236.8,
    "about": "Nippon India Value Fund seeks undervalued companies with strong earnings recovery catalysts.",
    "objective": "To seek long-term capital appreciation by investing in a judicious mix of undervalued stocks across sectors and market capitalizations."
  },
  {
    "schemeCode": "149134",
    "name": "SBI Balanced Advantage Fund - Direct Plan - Growth",
    "shortName": "SBI Balanced Advantage Fund",
    "category": "Balanced Advantage",
    "fundHouse": "SBI Mutual Fund",
    "amcShort": "SBI",
    "isTopQuickPill": false,
    "defaultNav": 15.42,
    "about": "SBI Balanced Advantage Fund dynamically shifts between equity, arbitrage, and fixed income using a three-tier quantitative and sentiment model.",
    "objective": "To provide long-term capital appreciation and income from a dynamic mix of equity and debt investments."
  },
  {
    "schemeCode": "144335",
    "name": "Kotak Balanced Advantage Fund - Direct Plan - Growth",
    "shortName": "Kotak Balanced Advantage Fund",
    "category": "Balanced Advantage",
    "fundHouse": "Kotak Mahindra Mutual Fund",
    "amcShort": "Kotak",
    "isTopQuickPill": false,
    "defaultNav": 20.65,
    "about": "Kotak Balanced Advantage Fund adjusts net equity exposure between 30% and 80% based on trailing market P/E and trend indicators.",
    "objective": "To generate wealth creation over a long period of time by investing in equity and debt securities dynamically."
  },
  {
    "schemeCode": "119528",
    "name": "Aditya Birla Sun Life Frontline Equity Fund - Direct Plan - Growth",
    "shortName": "ABSL Frontline Equity Fund",
    "category": "Large Cap Fund",
    "fundHouse": "Aditya Birla Sun Life Mutual Fund",
    "amcShort": "Aditya Birla Sun Life",
    "isTopQuickPill": false,
    "defaultNav": 514.2,
    "about": "Aditya Birla Sun Life Frontline Equity Fund invests across industry-leading large-cap franchises aligned with benchmark sector weights.",
    "objective": "To generate long-term growth of capital through a portfolio with a target allocation of 100% equity across large-cap corporations."
  },
  {
    "schemeCode": "119071",
    "name": "DSP Midcap Fund - Direct Plan - Growth",
    "shortName": "DSP Midcap Fund",
    "category": "Mid Cap Fund",
    "fundHouse": "DSP Mutual Fund",
    "amcShort": "DSP",
    "isTopQuickPill": false,
    "defaultNav": 148.6,
    "about": "DSP Midcap Fund focuses on high-ROE mid-cap companies with strong corporate governance and sustainable earnings power.",
    "objective": "To seek to generate long-term capital appreciation from a portfolio that is substantially constituted of equity and equity-related securities of mid-cap companies."
  },
  {
    "schemeCode": "119272",
    "name": "Tata Small Cap Fund - Direct Plan - Growth",
    "shortName": "Tata Small Cap Fund",
    "category": "Small Cap Fund",
    "fundHouse": "Tata Mutual Fund",
    "amcShort": "Tata",
    "isTopQuickPill": false,
    "defaultNav": 44.85,
    "about": "Tata Small Cap Fund buys cash-flow positive small-cap manufacturing, industrial, and consumer companies at reasonable valuations.",
    "objective": "To generate long-term capital appreciation by predominantly investing in equity and equity-related instruments of small-cap companies."
  },
  {
    "schemeCode": "118269",
    "name": "Canara Robeco Bluechip Equity Fund - Direct Plan - Growth",
    "shortName": "Canara Robeco Bluechip Equity Fund",
    "category": "Large Cap Fund",
    "fundHouse": "Canara Robeco Mutual Fund",
    "amcShort": "Canara Robeco",
    "isTopQuickPill": false,
    "defaultNav": 68.4,
    "about": "Canara Robeco Bluechip Equity Fund invests in large-cap compounders with strong balance sheets and consistent earnings visibility.",
    "objective": "To provide capital appreciation by predominantly investing in companies having a large market capitalization."
  },
  {
    "schemeCode": "118535",
    "name": "Franklin India Flexi Cap Fund - Direct Plan - Growth",
    "shortName": "Franklin India Flexi Cap Fund",
    "category": "Flexi Cap Fund",
    "fundHouse": "Franklin Templeton Mutual Fund",
    "amcShort": "Franklin Templeton",
    "isTopQuickPill": false,
    "defaultNav": 1685.4,
    "about": "Franklin India Flexi Cap Fund is one of India's longest-running wealth creators investing dynamically across large, mid, and small caps.",
    "objective": "To provide growth of capital plus regular dividend through a diversified portfolio of equities and fixed income securities."
  },
  {
    "schemeCode": "120348",
    "name": "Invesco India Contra Fund - Direct Plan - Growth",
    "shortName": "Invesco India Contra Fund",
    "category": "Value / Contra Fund",
    "fundHouse": "Invesco Mutual Fund",
    "amcShort": "Invesco India",
    "isTopQuickPill": false,
    "defaultNav": 146.9,
    "about": "Invesco India Contra Fund identifies turnaround and undervalued companies trading below long-term historical valuation multiples.",
    "objective": "To generate capital appreciation by investing predominantly in Equity and Equity Related Instruments through contrarian investing."
  },
  {
    "schemeCode": "151130",
    "name": "HSBC Small Cap Fund - Direct Plan - Growth",
    "shortName": "HSBC Small Cap Fund",
    "category": "Small Cap Fund",
    "fundHouse": "HSBC Mutual Fund",
    "amcShort": "HSBC",
    "isTopQuickPill": false,
    "defaultNav": 91.4,
    "about": "HSBC Small Cap Fund invests in high-growth niche industrial, capital goods, and technology small-cap businesses.",
    "objective": "To generate long-term capital growth from an actively managed portfolio of equity and equity-related securities of predominantly small-cap companies."
  },
  {
    "schemeCode": "119581",
    "name": "Sundaram Mid Cap Fund - Direct Plan - Growth",
    "shortName": "Sundaram Mid Cap Fund",
    "category": "Mid Cap Fund",
    "fundHouse": "Sundaram Mutual Fund",
    "amcShort": "Sundaram",
    "isTopQuickPill": false,
    "defaultNav": 1384.2,
    "about": "Sundaram Mid Cap Fund focuses on emerging mid-sized leaders across auto ancillaries, financials, healthcare, and industrials.",
    "objective": "To achieve capital appreciation by investing predominantly in diversified stocks that are generally termed as mid-cap stocks."
  },
  {
    "schemeCode": "118619",
    "name": "Edelweiss Mid Cap Fund - Direct Plan - Growth",
    "shortName": "Edelweiss Mid Cap Fund",
    "category": "Mid Cap Fund",
    "fundHouse": "Edelweiss Mutual Fund",
    "amcShort": "Edelweiss",
    "isTopQuickPill": false,
    "defaultNav": 104.8,
    "about": "Edelweiss Mid Cap Fund follows a FAIR (Forensics, Acceptable Price, Investment Style, Robustness) framework for mid-cap selection.",
    "objective": "To seek to generate long-term capital appreciation from a portfolio that predominantly invests in equity and equity-related securities of Mid Cap companies."
  },
  {
    "schemeCode": "142110",
    "name": "Mahindra Manulife Mid Cap Fund - Direct Plan - Growth",
    "shortName": "Mahindra Manulife Mid Cap Fund",
    "category": "Mid Cap Fund",
    "fundHouse": "Mahindra Manulife Mutual Fund",
    "amcShort": "Mahindra Manulife",
    "isTopQuickPill": false,
    "defaultNav": 36.4,
    "about": "Mahindra Manulife Mid Cap Fund invests in high-conviction mid-cap growth stories across manufacturing and domestic consumption.",
    "objective": "To seek long-term capital appreciation by investing predominantly in equity and equity-related securities of mid-cap companies."
  },
  {
    "schemeCode": "125307",
    "name": "PGIM India Midcap Opportunities Fund - Direct Plan - Growth",
    "shortName": "PGIM India Midcap Opportunities Fund",
    "category": "Mid Cap Fund",
    "fundHouse": "PGIM India Mutual Fund",
    "amcShort": "PGIM India",
    "isTopQuickPill": false,
    "defaultNav": 69.8,
    "about": "PGIM India Midcap Opportunities Fund focuses on quality mid-caps with strong operating cash flows and low leverage.",
    "objective": "To achieve long-term capital appreciation by predominantly investing in equity and equity-related instruments of mid-cap companies."
  },
  {
    "schemeCode": "119912",
    "name": "LIC MF Large & Mid Cap Fund - Direct Plan - Growth",
    "shortName": "LIC MF Large & Mid Cap Fund",
    "category": "Large & Mid Cap",
    "fundHouse": "LIC Mutual Fund",
    "amcShort": "LIC MF",
    "isTopQuickPill": false,
    "defaultNav": 42.15,
    "about": "LIC MF Large & Mid Cap Fund invests across established large-cap leaders and emerging mid-cap growth enterprises.",
    "objective": "To generate long-term capital appreciation by investing substantially in a portfolio of equity and equity-linked instruments of large-cap and mid-cap companies."
  },
  {
    "schemeCode": "120415",
    "name": "Baroda BNP Paribas Large & Mid Cap Fund - Direct Plan - Growth",
    "shortName": "Baroda BNP Paribas Large & Mid Cap Fund",
    "category": "Large & Mid Cap",
    "fundHouse": "Baroda BNP Paribas Mutual Fund",
    "amcShort": "Baroda BNP Paribas",
    "isTopQuickPill": false,
    "defaultNav": 29.45,
    "about": "Baroda BNP Paribas Large & Mid Cap Fund follows a BMV (Business, Management, Valuation) framework across large and mid caps.",
    "objective": "To seek long-term capital growth from a diversified portfolio of large-cap and mid-cap companies."
  },
  {
    "schemeCode": "120492",
    "name": "JM Flexicap Fund - Direct Plan - Growth",
    "shortName": "JM Flexicap Fund",
    "category": "Flexi Cap Fund",
    "fundHouse": "JM Financial Mutual Fund",
    "amcShort": "JM Financial",
    "isTopQuickPill": false,
    "defaultNav": 112.9,
    "about": "JM Flexicap Fund invests dynamically across market-cap tiers with a high-growth earnings momentum tilt.",
    "objective": "To provide capital appreciation by investing primarily in equity and equity-related securities of various market capitalizations."
  },
  {
    "schemeCode": "150346",
    "name": "WhiteOak Capital Flexi Cap Fund - Direct Plan - Growth",
    "shortName": "WhiteOak Capital Flexi Cap Fund",
    "category": "Flexi Cap Fund",
    "fundHouse": "WhiteOak Capital Mutual Fund",
    "amcShort": "WhiteOak Capital",
    "isTopQuickPill": false,
    "defaultNav": 18.65,
    "about": "WhiteOak Capital Flexi Cap Fund applies an Opco-Finco cash-flow valuation framework with balanced factor exposure.",
    "objective": "To generate long-term capital appreciation by investing across large-cap, mid-cap, and small-cap stocks."
  },
  {
    "schemeCode": "147125",
    "name": "ITI Small Cap Fund - Direct Plan - Growth",
    "shortName": "ITI Small Cap Fund",
    "category": "Small Cap Fund",
    "fundHouse": "ITI Mutual Fund",
    "amcShort": "ITI",
    "isTopQuickPill": false,
    "defaultNav": 31.8,
    "about": "ITI Small Cap Fund follows a SQL (Safety, Quality, Low Leverage) philosophy to select high-growth small-cap companies.",
    "objective": "To generate capital appreciation by predominantly investing in equity and equity-related securities of small-cap companies."
  },
  {
    "schemeCode": "151822",
    "name": "360 ONE Flexicap Fund - Direct Plan - Growth",
    "shortName": "360 ONE Flexicap Fund",
    "category": "Flexi Cap Fund",
    "fundHouse": "360 ONE Mutual Fund",
    "amcShort": "360 ONE",
    "isTopQuickPill": false,
    "defaultNav": 16.45,
    "about": "360 ONE Flexicap Fund uses an SCDV (Secular, Cyclical, Defensive, Value Trap) quadrant framework across market caps.",
    "objective": "To generate long-term capital appreciation by primarily investing in equity and equity-related securities across the market capitalization spectrum."
  },
  {
    "schemeCode": "151910",
    "name": "Bajaj Finserv Flexi Cap Fund - Direct Plan - Growth",
    "shortName": "Bajaj Finserv Flexi Cap Fund",
    "category": "Flexi Cap Fund",
    "fundHouse": "Bajaj Finserv Mutual Fund",
    "amcShort": "Bajaj Finserv",
    "isTopQuickPill": false,
    "defaultNav": 15.8,
    "about": "Bajaj Finserv Flexi Cap Fund invests in long-term megatrend beneficiaries across manufacturing, digitization, and financialization.",
    "objective": "To generate long-term capital appreciation by investing predominantly in equity and equity-related instruments across market capitalization."
  },
  {
    "schemeCode": "152156",
    "name": "Zerodha Nifty LargeMidcap 250 Index Fund - Direct Plan - Growth",
    "shortName": "Zerodha Nifty LargeMidcap 250 Index Fund",
    "category": "Index Fund",
    "fundHouse": "Zerodha Fund House",
    "amcShort": "Zerodha",
    "isTopQuickPill": false,
    "defaultNav": 14.92,
    "about": "Zerodha Nifty LargeMidcap 250 Index Fund passively invests 50% in the Nifty 100 Large Cap index and 50% in the Nifty Midcap 150 index.",
    "objective": "To invest in stocks comprising the Nifty LargeMidcap 250 Index in the same proportion as the index to achieve returns commensurate with the index."
  },
  {
    "schemeCode": "152112",
    "name": "Helios Flexi Cap Fund - Direct Plan - Growth",
    "shortName": "Helios Flexi Cap Fund",
    "category": "Flexi Cap Fund",
    "fundHouse": "Helios Mutual Fund",
    "amcShort": "Helios",
    "isTopQuickPill": false,
    "defaultNav": 16.2,
    "about": "Helios Flexi Cap Fund applies an elimination-based investment process to avoid governance, valuation, and disruption risks first before selecting high-conviction compounders.",
    "objective": "To generate long-term capital appreciation by investing predominantly in equity and equity-related instruments across market capitalizations."
  },
  {
    "schemeCode": "118987",
    "name": "HDFC Corporate Bond Fund - Direct Plan - Growth",
    "shortName": "HDFC Corporate Bond Fund",
    "category": "Corporate Bond Fund",
    "fundHouse": "HDFC Mutual Fund",
    "amcShort": "HDFC",
    "isTopQuickPill": false,
    "defaultNav": 31.42,
    "about": "HDFC Corporate Bond Fund maintains a 100% fixed-income portfolio invested in highest-rated AAA PSU debentures, sovereign G-Secs, and Tier-1 banking debt securities.",
    "objective": "To generate optimal returns over medium to long term by investing predominantly in AAA and equivalent rated corporate bonds and sovereign securities."
  },
  {
    "schemeCode": "119561",
    "name": "SBI Liquid Fund - Direct Plan - Growth",
    "shortName": "SBI Liquid Fund",
    "category": "Liquid Fund",
    "fundHouse": "SBI Mutual Fund",
    "amcShort": "SBI",
    "isTopQuickPill": false,
    "defaultNav": 3912.45,
    "about": "SBI Liquid Fund provides superior liquidity and capital preservation by investing exclusively in short-term money market instruments with maturity up to 91 days.",
    "objective": "To provide reasonable returns commensurate with low risk and high level of liquidity through an active portfolio of money market and debt securities."
  },
  {
    "schemeCode": "118663",
    "name": "Nippon India Gold Savings Fund - Direct Plan - Growth",
    "shortName": "Nippon India Gold Savings Fund",
    "category": "Gold ETF",
    "fundHouse": "Nippon India Mutual Fund",
    "amcShort": "Nippon India",
    "isTopQuickPill": false,
    "defaultNav": 29.85,
    "about": "Nippon India Gold Savings Fund tracks the domestic physical spot price of gold, allowing systematic gold accumulation without holding physical bullion.",
    "objective": "To seek to provide returns that closely correspond to the total returns of the underlying units of Nippon India ETF Gold BeES."
  },
  {
    "schemeCode": "135780",
    "name": "Tata Digital India Fund - Direct Plan - Growth",
    "shortName": "Tata Digital India Fund",
    "category": "Sectoral / Thematic",
    "fundHouse": "Tata Mutual Fund",
    "amcShort": "Tata",
    "isTopQuickPill": false,
    "defaultNav": 52.4,
    "about": "Tata Digital India Fund is a technology-focused thematic scheme investing in Indian information technology software, cloud solutions, and digital platform leaders.",
    "objective": "To generate long term capital appreciation by investing at least 80% of its net assets in equity/equity-related instruments of companies in the information technology sector in India."
  },
  {
    "schemeCode": "120244",
    "name": "ICICI Prudential Banking and Financial Services Fund - Direct Plan - Growth",
    "shortName": "ICICI Pru Banking & Financial Services Fund",
    "category": "Sectoral / Thematic",
    "fundHouse": "ICICI Prudential Mutual Fund",
    "amcShort": "ICICI Prudential",
    "isTopQuickPill": false,
    "defaultNav": 138.9,
    "about": "ICICI Prudential Banking and Financial Services Fund invests in market-leading public & private banks, NBFCs, asset managers, and insurance providers.",
    "objective": "To generate long term capital appreciation through investments in equity and equity related securities of companies engaged in banking and financial services."
  },
  {
    "schemeCode": "118759",
    "name": "Nippon India Pharma Fund - Direct Plan - Growth",
    "shortName": "Nippon India Pharma Fund",
    "category": "Sectoral / Thematic",
    "fundHouse": "Nippon India Mutual Fund",
    "amcShort": "Nippon India",
    "isTopQuickPill": false,
    "defaultNav": 532.1,
    "about": "Nippon India Pharma Fund is India's oldest and largest healthcare sectoral scheme investing across domestic formulation leaders, API exporters, and hospital chains.",
    "objective": "To generate consistent returns by investing primarily in equity and equity related securities of Pharma and other healthcare companies in India."
  }
];

function cleanAmfiCategory(rawCat, schemeName) {
  const s = String(rawCat || '') + ' ' + String(schemeName || '');
  if (/Small Cap/i.test(s)) return 'Small Cap Fund';
  if (/Large\s*&\s*Mid/i.test(s) || /Large and Mid/i.test(s)) return 'Large & Mid Cap Fund';
  if (/Mid Cap|Midcap/i.test(s)) return 'Mid Cap Fund';
  if (/Flexi Cap|Flexicap/i.test(s)) return 'Flexi Cap Fund';
  if (/Multi Cap|Multicap/i.test(s)) return 'Multi Cap Fund';
  if (/ELSS|Tax Saver/i.test(s)) return 'ELSS (Tax Saver)';
  if (/Contra/i.test(s)) return 'Contra Fund';
  if (/Value/i.test(s)) return 'Value Fund';
  if (/Dividend Yield/i.test(s)) return 'Dividend Yield Fund';
  if (/Focused/i.test(s)) return 'Focused Fund';
  if (/Large Cap|Bluechip|Top 100/i.test(s)) return 'Large Cap Fund';
  if (/Balanced Advantage|Dynamic Asset Allocation/i.test(s)) return 'Balanced Advantage';
  if (/Aggressive Hybrid|Equity Hybrid/i.test(s)) return 'Aggressive Hybrid Fund';
  if (/Multi Asset/i.test(s)) return 'Multi Asset Allocation';
  if (/Arbitrage/i.test(s)) return 'Arbitrage Fund';
  if (/Equity Savings/i.test(s)) return 'Equity Savings Fund';
  if (/Conservative Hybrid/i.test(s)) return 'Conservative Hybrid Fund';
  if (/Liquid/i.test(s)) return 'Liquid Fund';
  if (/Overnight/i.test(s)) return 'Overnight Fund';
  if (/Corporate Bond/i.test(s)) return 'Corporate Bond Fund';
  if (/Banking and PSU|Banking & PSU/i.test(s)) return 'Banking & PSU Debt Fund';
  if (/Gilt/i.test(s)) return 'Gilt Fund';
  if (/Money Market/i.test(s)) return 'Money Market Fund';
  if (/Ultra Short/i.test(s)) return 'Ultra Short Duration Fund';
  if (/Low Duration/i.test(s)) return 'Low Duration Debt Fund';
  if (/Short Duration|Short Term/i.test(s)) return 'Short Duration Debt Fund';
  if (/Medium to Long|Long Duration|Long Term/i.test(s)) return 'Long Duration Debt Fund';
  if (/Medium Duration|Medium Term/i.test(s)) return 'Medium Duration Debt Fund';
  if (/Dynamic Bond|Dynamic Term/i.test(s)) return 'Dynamic Bond Fund';
  if (/Credit Risk/i.test(s)) return 'Credit Risk Fund';
  if (/Floater|Floating/i.test(s)) return 'Floater Debt Fund';
  if (/Gold ETF/i.test(s)) return 'Gold ETF';
  if (/Silver ETF/i.test(s)) return 'Silver ETF';
  if (/Exchange Traded|ETF/i.test(s)) return 'Exchange Traded Fund (ETF)';
  if (/Index/i.test(s)) return 'Index Fund';
  if (/Fund of Funds|FoF/i.test(s)) return 'Fund of Funds (FoF)';
  if (/Children/i.test(s)) return "Children's Solution Fund";
  if (/Retirement/i.test(s)) return 'Retirement Fund';
  if (/Sectoral|Thematic/i.test(s)) return 'Sectoral / Thematic';
  if (/Debt|Income|Fixed Term/i.test(s)) return 'Debt / Fixed Income Fund';
  return 'Diversified Equity Fund';
}

function normalizeAmcTitle(rawAmc) {
  const s = String(rawAmc || '').trim();
  if (/^quant Mutual Fund$/i.test(s)) return 'Quant Mutual Fund';
  if (/^ASK MUTUAL FUND$/i.test(s)) return 'ASK Mutual Fund';
  if (/^Zerodha Fund House$/i.test(s)) return 'Zerodha CASE Mutual Fund';
  return s;
}

function getAmcShortName(fundHouse) {
  return String(fundHouse || '')
    .replace(/\s*CASE\s*Mutual Fund/i, '')
    .replace(/\s*Mutual Fund\s*(\(IDF\))?/i, '')
    .replace(/\s*Fund House\s*/i, '')
    .trim();
}

async function updateMutualFunds() {
  console.log('>>> [9:15 PM IST Sync] Fetching Official AMFI Daily Mutual Fund NAV feed...');
  const rawAmfi = await fetchAmfiNavs();
  const navMap = {};
  const amfiCoreMap = new Map();
  const amcSet = new Set();
  let totalAmfiPlansParsed = 0;

  if (rawAmfi && rawAmfi.length > 500) {
    const lines = rawAmfi.split(/\r?\n/);
    let currentCategoryHeader = '';
    let currentAmc = '';

    for (const line of lines) {
      const t = line.trim();
      if (!t || t.startsWith('Scheme Code;')) continue;

      if (!t.includes(';')) {
        if (/^(Open Ended|Close Ended|Interval Fund)/i.test(t) || /Schemes\s*\(/i.test(t)) {
          currentCategoryHeader = t;
        } else {
          currentAmc = normalizeAmcTitle(t);
        }
        continue;
      }

      const parts = t.split(';');
      if (parts.length >= 6) {
        const is8 = parts.length >= 8;
        const code = parts[0].trim();
        const isinGrowth = parts[1] ? parts[1].trim() : '';
        const isinReinvest = parts[2] ? parts[2].trim() : '';
        const isin = (isinGrowth && isinGrowth !== '-') ? isinGrowth : (isinReinvest && isinReinvest !== '-' ? isinReinvest : '');
        const rawName = parts[3] ? parts[3].trim() : '';
        const colPlan = is8 && parts[4] ? parts[4].trim() : '';
        const colOpt = is8 && parts[5] ? parts[5].trim() : '';
        const nav = parseFloat(is8 ? parts[6] : parts[4]);
        const date = (is8 ? parts[7] : parts[5] || '').trim();

        if (!code || isNaN(nav) || nav <= 0) continue;
        navMap[code] = { nav, date, rawName, colPlan, colOpt, isin, amc: currentAmc, categoryHeader: currentCategoryHeader };
        totalAmfiPlansParsed++;

        if (/segregated portfolio/i.test(rawName)) continue;

        const baseName = rawName
          .replace(/\s*\(\s*(Segregated|No\.\s*of\s*segregated|Formerly).*?\)/gi, '')
          .replace(/\s*[-–]\s*(Direct|Regular|Institutional|Retail|Super Institutional|Wholesale|Defunct|Segregated|Plan\s+[A-Z0-9]).*$/i, '')
          .replace(/\s*[-–]\s*(Growth|IDCW|Dividend|Bonus|Monthly|Quarterly|Weekly|Daily|Annual|Payout|Reinvestment|Option|Plan).*$/i, '')
          .replace(/\s*\((Direct|Regular|Growth|IDCW|Dividend).*$/i, '')
          .replace(/\s+(Direct|Regular)\s+(Plan|Option).*$/i, '')
          .replace(/\s+-\s*$/, '')
          .trim();

        if (!baseName || !currentAmc) continue;
        amcSet.add(currentAmc);

        const planPart = colPlan || (/Direct/i.test(rawName) ? 'Direct Plan' : 'Regular Plan');
        const optPart = colOpt || (/IDCW|Dividend/i.test(rawName) ? 'IDCW' : /Bonus/i.test(rawName) ? 'Bonus' : 'Growth');
        const planLabel = `${planPart} - ${optPart}`.replace(/\s+/g, ' ').trim();

        const key = `${currentAmc}||${baseName.toLowerCase()}`;
        if (!amfiCoreMap.has(key)) {
          amfiCoreMap.set(key, {
            fundHouse: currentAmc,
            baseName,
            categoryHeader: currentCategoryHeader,
            plans: []
          });
        }
        const parsedYearMatch = date.match(/(\d{4})$/);
        const currentYear = new Date().getUTCFullYear();
        amfiCoreMap.get(key).plans.push({
          code,
          plan: planLabel,
          isin,
          nav,
          date,
          isRecent: parsedYearMatch ? (Number(parsedYearMatch[1]) >= currentYear - 1) : false
        });
      }
    }
    console.log(`Parsed ${totalAmfiPlansParsed} official plan NAV rows across ${amcSet.size} AMCs and ${amfiCoreMap.size} core schemes.`);
  } else {
    console.log('AMFI feed unavailable or offline; preserving existing verified dataset if present.');
    if (fs.existsSync(OUT_FILE)) {
      return;
    }
  }

  const curatedByCode = new Map();
  const curatedByName = new Map();
  CURATED_SCHEMES.forEach((item) => {
    curatedByCode.set(String(item.schemeCode), item);
    if (item.amfiCodeOverride) curatedByCode.set(String(item.amfiCodeOverride), item);
    curatedByName.set(item.shortName.toLowerCase(), item);
  });

  const usedCuratedCodes = new Set();
  const finalFunds = [];

  const nowUtc = new Date();
  const istDateObj = new Date(nowUtc.getTime() + (nowUtc.getTimezoneOffset() * 60000) + (5.5 * 3600000));
  const dayStr = String(istDateObj.getDate()).padStart(2, '0');
  const monthNames = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const todayNavDateFallback = `${dayStr}-${monthNames[istDateObj.getMonth()]}-${istDateObj.getFullYear()}`;

  const amcActiveCount = {};
  for (const entry of amfiCoreMap.values()) {
    if (entry.plans.some(p => p.isRecent)) {
      amcActiveCount[entry.fundHouse] = (amcActiveCount[entry.fundHouse] || 0) + 1;
    }
  }

  for (const entry of amfiCoreMap.values()) {
    const activePlans = entry.plans.filter(p => p.isRecent);
    if (activePlans.length === 0 && amcActiveCount[entry.fundHouse] > 0) {
      continue;
    }

    const plansToUse = activePlans.length > 0 ? activePlans : entry.plans;
    plansToUse.sort((a, b) => {
      const score = (pl) => {
        const s = pl.plan.toLowerCase();
        if (s.includes('direct') && s.includes('growth')) return 1;
        if (s.includes('regular') && s.includes('growth')) return 2;
        if (s.includes('direct')) return 3;
        if (s.includes('growth')) return 4;
        return 5;
      };
      return score(a) - score(b);
    });

    const seenPlanCodes = new Set();
    const cleanPlans = [];
    for (const pl of plansToUse) {
      if (seenPlanCodes.has(pl.code)) continue;
      seenPlanCodes.add(pl.code);
      cleanPlans.push({
        code: pl.code,
        plan: pl.plan,
        isin: pl.isin,
        nav: pl.nav,
        date: pl.date
      });
    }

    const primaryPlan = cleanPlans[0];
    let matchedCurated = null;
    for (const pl of cleanPlans) {
      if (curatedByCode.has(pl.code)) {
        matchedCurated = curatedByCode.get(pl.code);
        break;
      }
    }
    if (!matchedCurated && curatedByName.has(entry.baseName.toLowerCase())) {
      matchedCurated = curatedByName.get(entry.baseName.toLowerCase());
    }

    if (matchedCurated && !usedCuratedCodes.has(matchedCurated.schemeCode)) {
      usedCuratedCodes.add(matchedCurated.schemeCode);
      const lookupCode = matchedCurated.amfiCodeOverride || matchedCurated.schemeCode;
      const exactPlan = cleanPlans.find(p => p.code === String(lookupCode)) || primaryPlan;
      finalFunds.push({
        schemeCode: exactPlan ? exactPlan.code : matchedCurated.schemeCode,
        name: matchedCurated.name,
        shortName: matchedCurated.shortName,
        category: matchedCurated.category,
        fundHouse: entry.fundHouse || matchedCurated.fundHouse,
        amcShort: matchedCurated.amcShort || getAmcShortName(entry.fundHouse),
        isTopQuickPill: Boolean(matchedCurated.isTopQuickPill),
        nav: exactPlan ? exactPlan.nav : matchedCurated.defaultNav,
        navDate: exactPlan ? exactPlan.date : todayNavDateFallback,
        return1Y: null,
        return3Y: null,
        return5Y: null,
        returns: {},
        riskRatios: null,
        about: matchedCurated.about,
        objective: matchedCurated.objective,
        plans: cleanPlans
      });
    } else {
      const category = cleanAmfiCategory(entry.categoryHeader, entry.baseName);
      const amcShort = getAmcShortName(entry.fundHouse);
      const displayPlanSuffix = primaryPlan && primaryPlan.plan ? ` - ${primaryPlan.plan}` : ' - Direct Plan - Growth';

      finalFunds.push({
        schemeCode: primaryPlan.code,
        name: `${entry.baseName}${displayPlanSuffix}`,
        shortName: entry.baseName,
        category,
        fundHouse: entry.fundHouse,
        amcShort,
        isTopQuickPill: false,
        nav: primaryPlan.nav,
        navDate: primaryPlan.date || todayNavDateFallback,
        return1Y: null,
        return3Y: null,
        return5Y: null,
        returns: {},
        riskRatios: null,
        about: `${entry.baseName} is a SEBI-registered ${category.toLowerCase()} scheme managed by ${entry.fundHouse}.`,
        plans: cleanPlans
      });
    }
  }

  CURATED_SCHEMES.forEach((item) => {
    if (usedCuratedCodes.has(item.schemeCode)) return;
    const lookupCode = item.amfiCodeOverride || item.schemeCode;
    const live = navMap[lookupCode];
    if (!live || !live.nav) return; // Skip stale hardcoded entries unless confirmed by AMFI
    const normalizedHouse = normalizeAmcTitle(item.fundHouse);
    finalFunds.unshift({
      schemeCode: String(lookupCode),
      name: item.name,
      shortName: item.shortName,
      category: item.category,
      fundHouse: normalizedHouse,
      amcShort: item.amcShort || getAmcShortName(normalizedHouse),
      isTopQuickPill: Boolean(item.isTopQuickPill),
      nav: live.nav,
      navDate: live.date || todayNavDateFallback,
      return1Y: null,
      return3Y: null,
      return5Y: null,
      returns: {},
      riskRatios: null,
      about: item.about,
      objective: item.objective,
      plans: [
        { code: String(lookupCode), plan: 'Direct Plan - Growth', isin: live.isin || '', nav: live.nav, date: live.date || todayNavDateFallback }
      ]
    });
  });

  // Deduplicate finalFunds by primary schemeCode (and prevent any duplicate curated fallback)
  const seenPrimaryCodes = new Set();
  for (let fi = finalFunds.length - 1; fi >= 0; fi--) {
    const fc = String(finalFunds[fi].schemeCode || '');
    if (seenPrimaryCodes.has(fc)) {
      finalFunds.splice(fi, 1);
    } else {
      seenPrimaryCodes.add(fc);
    }
  }

  finalFunds.sort((a, b) => {
    if (Boolean(a.isTopQuickPill) !== Boolean(b.isTopQuickPill)) return a.isTopQuickPill ? -1 : 1;
    const aCur = curatedByName.has(String(a.shortName || '').toLowerCase());
    const bCur = curatedByName.has(String(b.shortName || '').toLowerCase());
    if (aCur !== bCur) return aCur ? -1 : 1;
    return a.shortName.localeCompare(b.shortName);
  });

  // Preserve / compute 1-Day NAV change (Rs and %) and prior enriched metrics across all schemes & plans
  const prevPlanByCode = new Map();
  const prevSchemeByCode = new Map();
  if (fs.existsSync(OUT_FILE)) {
    try {
      const prevJson = JSON.parse(fs.readFileSync(OUT_FILE, 'utf8'));
      for (const pf of (prevJson && Array.isArray(prevJson.funds) ? prevJson.funds : [])) {
        if (pf && pf.schemeCode) {
          prevSchemeByCode.set(String(pf.schemeCode), pf);
          prevPlanByCode.set(String(pf.schemeCode), {
            nav: Number(pf.nav),
            date: String(pf.navDate || ''),
            prevNav: typeof pf.prevNav === 'number' ? pf.prevNav : null,
            navChange: typeof pf.navChange === 'number' ? pf.navChange : null,
            navChangePct: typeof pf.navChangePct === 'number' ? pf.navChangePct : null
          });
        }
        for (const ppl of (pf && Array.isArray(pf.plans) ? pf.plans : [])) {
          if (ppl && ppl.code) {
            prevPlanByCode.set(String(ppl.code), {
              nav: Number(ppl.nav),
              date: String(ppl.date || ''),
              prevNav: typeof ppl.prevNav === 'number' ? ppl.prevNav : null,
              navChange: typeof ppl.navChange === 'number' ? ppl.navChange : null,
              navChangePct: typeof ppl.navChangePct === 'number' ? ppl.navChangePct : null
            });
          }
        }
      }
    } catch (_) {}
  }

  finalFunds.forEach((f) => {
    const applyPrev = (code, curNav, curDate, target) => {
      const prev = prevPlanByCode.get(String(code));
      if (!prev || !(prev.nav > 0) || !(curNav > 0)) return;
      if (curDate && prev.date && curDate !== prev.date) {
        target.prevNav = prev.nav;
        target.navChange = Number((curNav - prev.nav).toFixed(4));
        target.navChangePct = Number((((curNav - prev.nav) / prev.nav) * 100).toFixed(2));
      } else if (typeof prev.navChange === 'number' && typeof prev.navChangePct === 'number') {
        target.prevNav = prev.prevNav;
        target.navChange = prev.navChange;
        target.navChangePct = prev.navChangePct;
      }
    };
    applyPrev(f.schemeCode, f.nav, f.navDate, f);
    if (Array.isArray(f.plans)) {
      f.plans.forEach((pl) => applyPrev(pl.code, pl.nav, pl.date, pl));
    }
    const prevScheme = prevSchemeByCode.get(String(f.schemeCode));
    if (prevScheme) {
      if (prevScheme.returns && Object.keys(prevScheme.returns).length > 0) f.returns = prevScheme.returns;
      if (typeof prevScheme.return1Y === 'number') f.return1Y = prevScheme.return1Y;
      if (typeof prevScheme.return3Y === 'number') f.return3Y = prevScheme.return3Y;
      if (typeof prevScheme.return5Y === 'number') f.return5Y = prevScheme.return5Y;
      if (prevScheme.riskRatios) f.riskRatios = prevScheme.riskRatios;
      if (typeof prevScheme.nav52WHigh === 'number') f.nav52WHigh = prevScheme.nav52WHigh;
      if (typeof prevScheme.nav52WLow === 'number') f.nav52WLow = prevScheme.nav52WLow;
      if (typeof prevScheme.maxDrawdownPct === 'number') f.maxDrawdownPct = prevScheme.maxDrawdownPct;
      if (prevScheme.rolling1Y) f.rolling1Y = prevScheme.rolling1Y;
      if (prevScheme.rolling3Y) f.rolling3Y = prevScheme.rolling3Y;
    }
  });

  // Enrich all core schemes (or --only-missing / --limit=N if specified) with real AMFI historical NAV returns, risk ratios & per-AMC SIP shards
  const onlyMissing = process.argv.includes('--only-missing');
  const limitArg = process.argv.find((a) => a.startsWith('--limit='));
  const maxEnrich = limitArg ? Math.max(1, parseInt(limitArg.split('=')[1], 10) || finalFunds.length) : finalFunds.length;
  const candidateTargets = onlyMissing
    ? finalFunds.filter((f) => typeof f.nav52WHigh !== 'number' || !f.returns || Object.keys(f.returns).length === 0)
    : finalFunds;
  const targets = candidateTargets.slice(0, maxEnrich);
  const sipShardsByAmc = {};
  await enrichWithMfApiHistory(targets, sipShardsByAmc);

  let shardFilesWritten = 0;
  for (const [slug, shardObj] of Object.entries(sipShardsByAmc)) {
    const shardPath = path.join(HISTORY_DIR, `${slug}.json`);
    let merged = shardObj;
    if (fs.existsSync(shardPath)) {
      try {
        const prevShard = JSON.parse(fs.readFileSync(shardPath, 'utf8'));
        merged = { ...prevShard, ...shardObj };
      } catch (_) {}
    }
    fs.writeFileSync(shardPath, JSON.stringify(merged), 'utf8');
    shardFilesWritten++;
  }
  console.log(`Saved ${shardFilesWritten} per-AMC SIP history shards to ${HISTORY_DIR}`);

  const uniqueAmcsCount = new Set(finalFunds.map(f => f.fundHouse)).size;
  const totalPlansInFeed = finalFunds.reduce((sum, f) => sum + (Array.isArray(f.plans) ? f.plans.length : 1), 0);

  const payload = {
    updatedAt: Date.now(),
    syncSchedule: 'Daily at 9:15 PM IST (post AMFI 9:00 PM NAV publication)',
    source: 'Association of Mutual Funds in India (AMFI) & MFAPI Historical NAV Archive',
    totalAmcs: uniqueAmcsCount,
    totalSchemes: finalFunds.length,
    totalActivePlans: totalPlansInFeed,
    totalAmfiPlansParsed: totalAmfiPlansParsed || totalPlansInFeed,
    funds: finalFunds
  };

  // Automated AMFI code-vs-name guardrail to prevent silent schemeCode mismatches
  const guardKeywords = ['small', 'mid', 'large', 'flexi', 'multi', 'elss', 'tax', 'liquid', 'overnight', 'gold', 'silver', 'pharma', 'bank', 'infra', 'value', 'contra', 'focused', 'balanced', 'hybrid', 'corporate', 'gilt', 'bond', 'nifty', 'sensex', 'momentum', 'arbitrage', 'index'];
  const guardWarnings = [];
  const guardSeen = new Set();
  for (const f of finalFunds) {
    const fc = String(f.schemeCode || '');
    if (guardSeen.has(fc)) guardWarnings.push(`DUPLICATE schemeCode: ${fc} (${f.shortName || f.name})`);
    guardSeen.add(fc);
    const liveRow = navMap[fc];
    if (!liveRow) {
      guardWarnings.push(`MISSING IN AMFI: ${fc} (${f.shortName || f.name})`);
      continue;
    }
    const ln = String(f.shortName || f.name || '').toLowerCase();
    const an = String(liveRow.rawName || '').toLowerCase();
    for (const kw of guardKeywords) {
      if (ln.includes(kw) && !an.includes(kw)) {
        if (!(kw === 'large' && an.includes('bluechip')) && !(kw === 'tax' && an.includes('elss')) && !(kw === 'bond' && an.includes('duration'))) {
          guardWarnings.push(`MISMATCH ${fc}: local="${f.shortName || f.name}" vs AMFI="${liveRow.rawName}" (missing "${kw}")`);
          break;
        }
      }
    }
  }
  if (guardWarnings.length > 0) {
    console.warn(`⚠ AMFI Guardrail flagged ${guardWarnings.length} potential mismatch(es):`);
    for (const w of guardWarnings.slice(0, 15)) console.warn(`  - ${w}`);
  } else {
    console.log(`✓ AMFI Guardrail passed: 0 duplicates, 0 missing codes, 0 category-word mismatches across ${finalFunds.length} schemes.`);
  }

  fs.writeFileSync(OUT_FILE, JSON.stringify(payload), 'utf8');
  console.log(`Saved ${finalFunds.length} core schemes (${totalPlansInFeed} active plans / ${totalAmfiPlansParsed} total AMFI plans across ${uniqueAmcsCount} AMCs) to ${OUT_FILE}`);
}

if (process.argv.includes('--schedule')) {
  console.log('>>> Starting Stocks 360 Daily 9:15 PM IST AMFI Mutual Fund Scheduler...');
  updateMutualFunds();
  let lastRunDateStr = '';
  setInterval(() => {
    const now = new Date();
    const utcMs = now.getTime() + (now.getTimezoneOffset() * 60000);
    const istDate = new Date(utcMs + (5.5 * 3600000));
    const todayStr = istDate.toISOString().slice(0, 10);
    if (istDate.getHours() >= 21 && istDate.getMinutes() >= 15 && lastRunDateStr !== todayStr) {
      lastRunDateStr = todayStr;
      console.log(`>>> [Scheduler Trigger] Running 9:15 PM IST Daily AMFI Sync for ${todayStr}...`);
      updateMutualFunds().catch(err => console.error('Scheduled AMFI sync error:', err));
    }
  }, 30 * 1000);
} else {
  updateMutualFunds().then(() => {
    console.log('Mutual Funds Synchronizer Complete!');
    process.exit(0);
  }).catch(err => {
    console.error('Error updating mutual funds:', err);
    process.exit(1);
  });
}
