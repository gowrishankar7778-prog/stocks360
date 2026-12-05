#!/usr/bin/env node
"use strict";

/**
 * Generates data/superstar-portfolios.json from data/profiles/*.json and data/screener-data.json.
 * Enforces a rolling 10-quarter history window: whenever a new quarter arrives in NSE filings,
 * the oldest quarter automatically drops off.
 */

const fs = require("fs");
const path = require("path");
const vm = require("vm");

const ROOT_DIR = path.resolve(__dirname, "..");
const PROFILES_DIR = path.join(ROOT_DIR, "data", "profiles");
const SCREENER_INDEX_PATH = path.join(ROOT_DIR, "js", "screener-index.js");
const SCREENER_PATH = path.join(ROOT_DIR, "js", "screener-data.js");
const OUTPUT_PATH = path.join(ROOT_DIR, "data", "superstar-portfolios.json");

const MAX_QUARTERS = 10;

const FAMOUS_INVESTORS = [
  {
    id: "rekha-jhunjhunwala",
    name: "Rekha Jhunjhunwala",
    tag: "Rakesh Jhunjhunwala Family",
    aliases: ["REKHA JHUNJHUNWALA", "REKHA RAKESH JHUNJHUNWALA", "JHUNJHUNWALA REKHA"]
  },
  {
    id: "mukul-agrawal",
    name: "Mukul Mahavir Agrawal",
    tag: "Param Capital",
    aliases: ["MUKUL MAHAVIR AGRAWAL", "MUKUL AGRAWAL", "MUKUL MAHAVIRPRASAD AGRAWAL"]
  },
  {
    id: "ashish-kacholia",
    name: "Ashish Kacholia",
    tag: "Lucky Securities",
    aliases: ["ASHISH KACHOLIA", "ASHISH RAMESHCHANDRA KACHOLIA"]
  },
  {
    id: "radhakishan-damani",
    name: "Radhakishan S. Damani",
    tag: "DMart / Bright Star",
    aliases: ["RADHAKISHAN S DAMANI", "RADHAKISHAN SHIVKISHAN DAMANI", "BRIGHT STAR INVESTMENTS"]
  },
  {
    id: "vijay-kedia",
    name: "Vijay Kedia",
    tag: "Kedia Securities",
    aliases: ["VIJAY KEDIA", "VIJAY KISHANLAL KEDIA", "KEDIA SECURITIES"]
  },
  {
    id: "dolly-khanna",
    name: "Dolly Khanna",
    tag: "Chennai Value Investor",
    aliases: ["DOLLY KHANNA", "DOLLY RAJIV KHANNA"]
  },
  {
    id: "sunil-singhania",
    name: "Sunil Singhania (Abakkus)",
    tag: "Abakkus Growth Fund",
    aliases: ["SUNIL SINGHANIA", "ABAKKUS GROWTH FUND", "ABAKKUS EMERGING OPPORTUNITIES"]
  },
  {
    id: "porinju-veliyath",
    name: "Porinju Veliyath",
    tag: "Equity Intelligence",
    aliases: ["PORINJU V VELIYATH", "PORINJU VELIYATH", "EQUITY INTELLIGENCE INDIA"]
  },
  {
    id: "madhusudan-kela",
    name: "Madhusudan Kela",
    tag: "MK Ventures / Singularity",
    aliases: ["MADHUSUDAN KELA", "MADHUSUDAN MURLIDHAR KELA", "MADHURI MADHUSUDAN KELA", "MK VENTURES"]
  },
  {
    id: "akash-bhanshali",
    name: "Akash Bhanshali",
    tag: "Enam / Long-Term Value",
    aliases: ["AKASH BHANSHALI"]
  },
  {
    id: "hitesh-doshi",
    name: "Hitesh Satishchandra Doshi",
    tag: "Promoter & Value Investor",
    aliases: ["HITESH SATISHCHANDRA DOSHI"]
  },
  {
    id: "vanaja-iyer",
    name: "Vanaja Sundar Iyer",
    tag: "High-Conviction Investor",
    aliases: ["VANAJA SUNDAR IYER"]
  },
  {
    id: "ajay-upadhyaya",
    name: "Ajay Upadhyaya",
    tag: "Mid & Smallcap Investor",
    aliases: ["AJAY UPADHYAYA"]
  },
  {
    id: "hitesh-javeri",
    name: "Hitesh Ramji Javeri",
    tag: "Veteran Value Investor",
    aliases: ["HITESH RAMJI JAVERI"]
  },
  {
    id: "manohar-devabhaktuni",
    name: "Manohar Devabhaktuni",
    tag: "Auto & Industrial Value",
    aliases: ["MANOHAR DEVABHAKTUNI"]
  },
  {
    id: "girish-gulati",
    name: "Girish Gulati HUF",
    tag: "Smallcap Value Investor",
    aliases: ["GIRISH GULATI HUF", "GIRISH GULATI"]
  },
  {
    id: "ajay-aggarwal",
    name: "Ajay Kumar Aggarwal",
    tag: "Mid & Smallcap Investor",
    aliases: ["AJAY KUMAR AGGARWAL"]
  },
  {
    id: "dilipkumar-lakhi",
    name: "Dilipkumar Lakhi",
    tag: "Micro & Smallcap Investor",
    aliases: ["DILIPKUMAR LAKHI"]
  },
  {
    id: "chetan-shah",
    name: "Chetan Jayantilal Shah",
    tag: "Value Investor",
    aliases: ["CHETAN JAYANTILAL SHAH"]
  },
  {
    id: "zaki-nasser",
    name: "Zaki Abbas Nasser",
    tag: "Smallcap Value Investor",
    aliases: ["ZAKI ABBAS NASSER"]
  },
  {
    id: "sangeetha-s",
    name: "Sangeetha S",
    tag: "Smallcap Investor",
    aliases: ["SANGEETHA S"]
  },
  {
    id: "dipak-shah",
    name: "Dipak Kanayalal Shah",
    tag: "Smallcap Value Investor",
    aliases: ["DIPAK KANAYALAL SHAH"]
  },
  {
    id: "ashish-dhawan",
    name: "Ashish Dhawan",
    tag: "ChrysCapital Founder",
    aliases: ["ASHISH DHAWAN"]
  },
  {
    id: "ramesh-damani",
    name: "Ramesh S. Damani",
    tag: "BSE Veteran Investor",
    aliases: ["RAMESH DAMANI", "RAMESH S DAMANI", "RAMESH SHIVKISHAN DAMANI"]
  },
  {
    id: "anil-kumar-goel",
    name: "Anil Kumar Goel",
    tag: "Small & Midcap Value",
    aliases: ["ANIL KUMAR GOEL", "SEEMA GOEL"]
  },
  {
    id: "nemish-shah",
    name: "Nemish S. Shah",
    tag: "Enam Holdings",
    aliases: ["NEMISH S SHAH", "NEMISH SHANTILAL SHAH"]
  }
];

function normalizeName(str) {
  return String(str || "")
    .toUpperCase()
    .replace(/[^A-Z0-9\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function matchFamousInvestor(holderName) {
  const norm = normalizeName(holderName);
  if (!norm) return null;
  for (const inv of FAMOUS_INVESTORS) {
    for (const alias of inv.aliases) {
      if (norm === alias || norm.includes(alias)) {
        return inv;
      }
    }
  }
  return null;
}

function toFiniteNumber(val) {
  if (val === null || val === undefined || val === "") return null;
  const n = Number(val);
  return Number.isFinite(n) ? n : null;
}

function formatIsoToDisplayDate(isoDate) {
  const m = String(isoDate || "").match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return "";
  const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  const mon = months[Number(m[2]) - 1] || m[2];
  return `${m[3]}-${mon}-${m[1]}`;
}

function loadScreenerStocks() {
  const srcPath = fs.existsSync(SCREENER_INDEX_PATH) ? SCREENER_INDEX_PATH : SCREENER_PATH;
  const code = fs.readFileSync(srcPath, "utf8");
  let headerEodLabel = "";
  const bhavMatch = code.slice(0, 600).match(/EOD-Sync:\s*bhav=(\d{4}-\d{2}-\d{2})/);
  if (bhavMatch) {
    const disp = formatIsoToDisplayDate(bhavMatch[1]);
    if (disp) headerEodLabel = `Last Trading Day (${disp})`;
  }
  const sandbox = { window: {} };
  vm.runInNewContext(
    code + "\n;if (typeof STOCKS_SCREENER_DATASET !== 'undefined') window.STOCKS_SCREENER_DATASET = STOCKS_SCREENER_DATASET;",
    sandbox
  );
  if (Array.isArray(sandbox.window.STOCKS_SCREENER_DATASET)) {
    return { stocks: sandbox.window.STOCKS_SCREENER_DATASET, headerEodLabel };
  }
  return { stocks: [], headerEodLabel };
}

function main() {
  if ((!fs.existsSync(SCREENER_INDEX_PATH) && !fs.existsSync(SCREENER_PATH)) || !fs.existsSync(PROFILES_DIR)) {
    console.error("Missing js/screener-index.js, js/screener-data.js, or data/profiles directory.");
    process.exit(1);
  }

  const { stocks: screenerList, headerEodLabel } = loadScreenerStocks();
  const stockMetaMap = new Map();
  let latestEodLabel = headerEodLabel || "";

  for (const s of screenerList) {
    if (!s || !s.symbol) continue;
    const sym = String(s.symbol).toUpperCase();
    stockMetaMap.set(sym, {
      symbol: sym,
      name: s.name || sym,
      sector: s.sector || "Indian Equity",
      cmp: toFiniteNumber(s.cmp),
      marketCapCr: toFiniteNumber(s.marketCapCr ?? s.marketCap),
      sharesCr: toFiniteNumber(s.sharesCr),
      lastUpdated: s.lastUpdated || ""
    });
    if (!latestEodLabel && s.lastUpdated) {
      latestEodLabel = String(s.lastUpdated);
    }
  }

  const investorMap = new Map();
  for (const inv of FAMOUS_INVESTORS) {
    investorMap.set(inv.id, {
      id: inv.id,
      name: inv.name,
      tag: inv.tag,
      isFamous: true,
      holdingsBySymbol: new Map()
    });
  }

  const profileFiles = fs.readdirSync(PROFILES_DIR).filter((f) => f.endsWith(".json"));
  let latestFilingQuarter = "";
  let latestFilingQuarterKey = -1;

  function quarterSortKey(qStr) {
    const m = String(qStr || "").trim().match(/^([A-Za-z]{3})\s+(\d{4})$/);
    if (!m) return -1;
    const months = { mar: 3, jun: 6, sep: 9, dec: 12 };
    const mo = months[m[1].toLowerCase()] || 0;
    if (!mo) return -1;
    return Number(m[2]) * 100 + mo;
  }

  for (const file of profileFiles) {
    const profiles = JSON.parse(fs.readFileSync(path.join(PROFILES_DIR, file), "utf8"));
    for (const [rawSym, prof] of Object.entries(profiles)) {
      const shp = prof && prof.shareholding;
      if (!shp || !shp.holders) continue;

      const sym = String(rawSym).toUpperCase();
      const meta = stockMetaMap.get(sym) || {
        symbol: sym,
        name: prof.name || sym,
        sector: prof.sector || "Indian Equity",
        cmp: null,
        marketCapCr: null,
        lastUpdated: ""
      };

      const rawQuarters = Array.isArray(shp.quarters) ? shp.quarters : [];
      if (rawQuarters.length === 0) continue;

      const sliceStart = Math.max(0, rawQuarters.length - MAX_QUARTERS);
      const rollingQuarters = rawQuarters.slice(sliceStart);
      const qLen = rollingQuarters.length;
      if (qLen > 0) {
        const candidateQ = rollingQuarters[qLen - 1];
        const candidateKey = quarterSortKey(candidateQ);
        if (candidateKey > latestFilingQuarterKey) {
          latestFilingQuarterKey = candidateKey;
          latestFilingQuarter = candidateQ;
        }
      }

      const publicHolders = Array.isArray(shp.holders.public) ? shp.holders.public : [];
      const prevQuarterAvailable = publicHolders.some(
        (ph) => Array.isArray(ph.history) && ph.history.length === rawQuarters.length && toFiniteNumber(ph.history[rawQuarters.length - 2]) !== null
      );
      for (const h of publicHolders) {
        if (!h || !h.name) continue;
        const matched = matchFamousInvestor(h.name);
        if (!matched) continue;

        const invRecord = investorMap.get(matched.id);
        const rawHist = Array.isArray(h.history) && h.history.length === rawQuarters.length
          ? h.history.slice(sliceStart).map(toFiniteNumber)
          : rollingQuarters.map((_, idx) => (idx === qLen - 1 ? toFiniteNumber(h.pct) : null));

        const latestVal = rawHist[qLen - 1];
        const prevVal = qLen >= 2 ? rawHist[qLen - 2] : null;
        const activeInLatest = latestVal !== null && latestVal >= 1;
        const latestNonNull = (() => {
          for (let i = qLen - 1; i >= 0; i--) {
            if (rawHist[i] !== null && rawHist[i] >= 1) return { pct: rawHist[i], q: rollingQuarters[i] };
          }
          return null;
        })();

        if (!latestNonNull) continue;

        const existing = invRecord.holdingsBySymbol.get(sym);
        if (existing) {
          // Combine multiple aliases/entities of the same investor in the same stock
          for (let i = 0; i < qLen; i++) {
            const v = rawHist[i];
            if (v !== null) {
              existing.history[i] = Number((((existing.history[i] || 0)) + v).toFixed(2));
            }
          }
          const eLatest = existing.history[qLen - 1];
          const ePrev = qLen >= 2 ? existing.history[qLen - 2] : null;
          const eActive = eLatest !== null && eLatest >= 1;
          let eLastNonNull = null;
          for (let i = qLen - 1; i >= 0; i--) {
            if (existing.history[i] !== null && existing.history[i] >= 1) {
              eLastNonNull = { pct: existing.history[i], q: rollingQuarters[i] };
              break;
            }
          }
          existing.activeInLatest = eActive;
          existing.latestStakePct = eActive ? eLatest : null;
          existing.lastDisclosedPct = eLastNonNull ? eLastNonNull.pct : null;
          existing.prevStakePct = ePrev;
          existing.asOfQuarter = eActive ? rollingQuarters[qLen - 1] : (eLastNonNull ? eLastNonNull.q : existing.asOfQuarter);
          existing.qoqChange = eActive && ePrev !== null ? Number((eLatest - ePrev).toFixed(2)) : null;
          existing.isNewEntry = Boolean(eActive && ePrev === null && prevQuarterAvailable);
          existing.estValueCr = eActive && meta.marketCapCr && eLatest ? Number(((eLatest / 100) * meta.marketCapCr).toFixed(2)) : null;
          existing.approxShares = eActive && meta.sharesCr && eLatest
            ? Math.round((eLatest / 100) * meta.sharesCr * 1e7)
            : (eActive && meta.cmp && meta.cmp > 0 && existing.estValueCr ? Math.round((existing.estValueCr * 1e7) / meta.cmp) : null);
          continue;
        }

        const stakePct = activeInLatest ? latestVal : null;
        const qoqChange = activeInLatest && prevVal !== null ? Number((latestVal - prevVal).toFixed(2)) : null;
        const estValueCr = activeInLatest && meta.marketCapCr && stakePct ? Number(((stakePct / 100) * meta.marketCapCr).toFixed(2)) : null;
        const approxShares = activeInLatest && meta.sharesCr && stakePct
          ? Math.round((stakePct / 100) * meta.sharesCr * 1e7)
          : (activeInLatest && meta.cmp && meta.cmp > 0 && estValueCr ? Math.round((estValueCr * 1e7) / meta.cmp) : null);

        invRecord.holdingsBySymbol.set(sym, {
          symbol: sym,
          name: meta.name,
          sector: meta.sector,
          cmp: meta.cmp,
          marketCapCr: meta.marketCapCr,
          latestStakePct: stakePct,
          lastDisclosedPct: latestNonNull.pct,
          prevStakePct: prevVal,
          qoqChange,
          isNewEntry: Boolean(activeInLatest && prevVal === null && prevQuarterAvailable),
          activeInLatest,
          asOfQuarter: activeInLatest ? rollingQuarters[qLen - 1] : latestNonNull.q,
          estValueCr,
          approxShares,
          quarters: rollingQuarters,
          history: rawHist
        });
      }
    }
  }

  const investors = [];
  for (const inv of investorMap.values()) {
    const holdings = Array.from(inv.holdingsBySymbol.values()).sort((a, b) => {
      if (a.activeInLatest !== b.activeInLatest) return a.activeInLatest ? -1 : 1;
      return (b.estValueCr || 0) - (a.estValueCr || 0);
    });
    if (holdings.length === 0) continue;
    const activeHoldings = holdings.filter((h) => h.activeInLatest);
    const totalEstValueCr = Number(
      activeHoldings.reduce((acc, h) => acc + (h.estValueCr || 0), 0).toFixed(2)
    );
    investors.push({
      id: inv.id,
      name: inv.name,
      tag: inv.tag,
      activeCount: activeHoldings.length,
      totalTrackedCount: holdings.length,
      totalEstValueCr,
      holdings
    });
  }

  investors.sort((a, b) => b.totalEstValueCr - a.totalEstValueCr);

  const payload = {
    generatedAt: new Date().toISOString(),
    rollingQuarterWindow: MAX_QUARTERS,
    latestFilingQuarter,
    latestEodLabel,
    disclaimer: "Disclosed holdings are derived exclusively from official quarterly NSE/BSE shareholding filings where the public shareholder holds 1% or more equity. Holdings below 1% are not disclosed by exchanges. Approximate shares and holding values are estimated from the latest EOD closing price and market capitalization. Educational use only.",
    investors
  };

  fs.writeFileSync(OUTPUT_PATH, JSON.stringify(payload, null, 2));
  console.log(`Generated ${OUTPUT_PATH}: ${investors.length} super investors, latest quarter=${latestFilingQuarter}`);
  for (const inv of investors) {
    console.log(` - ${inv.name}: ${inv.activeCount} active >=1% (${inv.totalTrackedCount} total in 10Q), Est Value: Rs ${inv.totalEstValueCr} Cr`);
  }
}

main();
