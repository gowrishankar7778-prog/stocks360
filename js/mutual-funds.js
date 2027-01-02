/**
 * Stocks 360 - Mutual Funds Research, AMC Explorer & Scheme Overview Controller
 * Displays official AMFI scheme NAVs, plan variants, and AMFI/MFAPI historical CAGR & NAV risk ratios.
 */

(function () {
  const RISK_RATIO_DEFINITIONS = {
    "Standard Deviation": "Standard Deviation measures the annualized volatility of the mutual fund's daily NAV returns over the trailing 1-year window. A lower Standard Deviation indicates steadier returns.",
    "Sharpe Ratio": "Sharpe Ratio measures risk-adjusted return — excess annualized NAV return above the 6.5% risk-free rate per unit of annualized Standard Deviation. Higher is better.",
    "Sortino Ratio": "Sortino Ratio measures excess annualized NAV return per unit of downside deviation (negative daily returns only). A higher Sortino Ratio indicates stronger downside protection.",
    "Max Drawdown (3Y)": "Maximum Drawdown measures the largest peak-to-trough percentage drop in daily NAV over the trailing 3 years. Smaller drops indicate stronger capital preservation.",
    "1Y Rolling Return": "1-Year Rolling Returns measure average, minimum, and maximum 1-year returns across every monthly rolling window in the fund's AMFI NAV history.",
    "3Y Rolling Return": "3-Year Rolling Returns (CAGR) measure average, minimum, and maximum 3-year annualized returns across monthly rolling windows, showing consistency across market cycles.",
    "5Y Rolling Return": "5-Year Rolling Returns (CAGR) measure average, minimum, and maximum 5-year annualized returns across monthly rolling windows, capturing full market-cycle consistency.",
    "Positive Months %": "Percentage of calendar months in the fund's AMFI NAV history that ended with a positive return compared to the previous month-end NAV."
  };

  const AMC_WEBSITES = {
    "HDFC": "https://www.hdfcfund.com",
    "SBI": "https://www.sbimf.com",
    "ICICI": "https://www.icicipruamc.com",
    "PPFAS": "https://amc.ppfas.com",
    "Nippon": "https://mf.nipponindiaim.com",
    "Kotak": "https://www.kotakmf.com",
    "Axis": "https://www.axismf.com",
    "Quant": "https://www.quantmutual.com",
    "Mirae": "https://www.miraeassetmf.co.in",
    "UTI": "https://www.utimf.com",
    "Aditya Birla": "https://mutualfund.adityabirlacapital.com",
    "DSP": "https://www.dspim.com",
    "Tata": "https://www.tatamutualfund.com",
    "Motilal": "https://www.motilaloswalmf.com",
    "Bandhan": "https://bandhanmutual.com",
    "Edelweiss": "https://www.edelweissmf.com",
    "Franklin": "https://www.franklintempletonindia.com",
    "HSBC": "https://www.assetmanagement.hsbc.co.in",
    "Invesco": "https://www.invescomutualfund.com",
    "Canara": "https://www.canararobeco.com",
    "Sundaram": "https://www.sundarammutual.com",
    "LIC": "https://www.licmf.com",
    "Bajaj Finserv": "https://www.bajajamc.com",
    "Zerodha": "https://www.zerodhafundhouse.com",
    "Helios": "https://www.heliosmf.in",
    "WhiteOak": "https://mf.whiteoakamc.com",
    "360 ONE": "https://www.360.one/asset-management/mutual-fund",
    "PGIM": "https://www.pgimindiamf.com",
    "Mahindra": "https://www.mahindramanulife.com",
    "Baroda BNP": "https://www.barodabnpparibasmf.in",
    "Union": "https://www.unionmf.com",
    "ITI": "https://www.itiamc.com",
    "JM Financial": "https://www.jmfinancialmf.com",
    "Groww": "https://www.growwmf.in",
    "Navi": "https://bfsi.navi.com",
    "Quantum": "https://www.quantumamc.com",
    "Samco": "https://www.samcomf.com",
    "Trust": "https://www.trustmf.com",
    "NJ": "https://www.njmutualfund.com",
    "Bank of India": "https://www.boimf.in",
    "Shriram": "https://www.shriramamc.in",
    "Taurus": "https://www.taurusmutualfund.com",
    "Old Bridge": "https://www.oldbridgemf.com",
    "Angel One": "https://www.angelonemf.com",
    "Jio BlackRock": "https://www.amfiindia.com",
    "Capitalmind": "https://www.capitalmindmf.com",
    "Unifi": "https://www.unifimf.com"
  };

  function getAmcOfficialLinks(fundHouse) {
    const fh = String(fundHouse || "");
    let websiteUrl = "https://www.amfiindia.com/research-information/other-data/scheme-details";
    for (const [key, url] of Object.entries(AMC_WEBSITES)) {
      if (fh.toLowerCase().includes(key.toLowerCase())) {
        websiteUrl = url;
        break;
      }
    }
    return {
      websiteUrl,
      sidUrl: "https://www.sebi.gov.in/sebiweb/other/OtherAction.do?doMutualFund=yes&type=1",
      amfiUrl: "https://www.amfiindia.com/net-asset-value/nav-history"
    };
  }

  let allFunds = [];
  let activeScheme = null;
  let activePlanCode = null;
  let activeAmc = null;
  let currentSuggestions = [];
  let activeSuggestionIndex = -1;
  const mfApiCache = new Map();
  const amcShardCache = new Map();

  function getAmcSlug(fundHouse) {
    return String(fundHouse || "other")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "") || "other";
  }

  function fetchAmcSipShard(fundHouse) {
    const slug = getAmcSlug(fundHouse);
    if (amcShardCache.has(slug)) return amcShardCache.get(slug);
    const p = fetch(`data/mutual-funds/history/${encodeURIComponent(slug)}.json?t=${Date.now()}`, { cache: "no-store" })
      .then((res) => (res.ok ? res.json() : {}))
      .catch(() => ({}));
    amcShardCache.set(slug, p);
    return p;
  }

  function fmtNavChangeHtml(obj, compact) {
    if (!obj || typeof obj.navChange !== "number" || typeof obj.navChangePct !== "number") {
      return compact ? `<span style="color:#64748b;">--</span>` : "";
    }
    const chg = obj.navChange;
    const pct = obj.navChangePct;
    const sign = chg > 0 ? "+" : "";
    const color = chg > 0 ? "#16a34a" : chg < 0 ? "#dc2626" : "#475569";
    const chgStr = `${chg < 0 ? "-" : sign}Rs ${Math.abs(chg).toFixed(compact ? 2 : 4)}`;
    const pctStr = `${pct > 0 ? "+" : ""}${pct.toFixed(2)}%`;
    return `<span style="color:${color}; font-weight:700;">${escapeHtml(chgStr)} (${escapeHtml(pctStr)})</span>`;
  }

  function escapeHtml(s) {
    return String(s || "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function announceA11y(text) {
    if (typeof window.speakText === "function" && localStorage.getItem("stocks360_special_a11y") === "true") {
      window.speakText(text, true);
    }
  }

  function parseMfApiDate(ddmmyyyy) {
    const parts = String(ddmmyyyy || "").split("-").map(Number);
    if (parts.length !== 3 || !parts[0] || !parts[1] || !parts[2]) return null;
    return Date.UTC(parts[2], parts[1] - 1, parts[0]);
  }

  async function fetchAndComputeMfApiMetrics(schemeCode) {
    const code = String(schemeCode || "").trim();
    if (!code) return null;
    if (mfApiCache.has(code)) {
      return mfApiCache.get(code);
    }

    const promise = fetch(`https://api.mfapi.in/mf/${encodeURIComponent(code)}`)
      .then((res) => (res.ok ? res.json() : null))
      .then((json) => {
        const rows = json && Array.isArray(json.data) ? json.data : [];
        if (rows.length < 2) {
          return { returns: {}, riskRatios: null, status: "unavailable" };
        }

        const latestNav = parseFloat(rows[0].nav);
        const latestMs = parseMfApiDate(rows[0].date);
        if (!latestNav || !latestMs) {
          return { returns: {}, riskRatios: null, status: "unavailable" };
        }

        const findNavDaysAgo = (days) => {
          const targetMs = latestMs - days * 86400000;
          for (let j = 0; j < rows.length; j++) {
            const dMs = parseMfApiDate(rows[j].date);
            if (dMs !== null && dMs <= targetMs) {
              const v = parseFloat(rows[j].nav);
              return v > 0 ? { nav: v, years: (latestMs - dMs) / (365.25 * 86400000) } : null;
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
        const oldestMs = parseMfApiDate(oldest.date);
        let rIncep = null;
        if (oldestNav > 0 && oldestMs !== null) {
          const yrs = (latestMs - oldestMs) / (365.25 * 86400000);
          if (yrs >= 1) {
            rIncep = Number(((Math.pow(latestNav / oldestNav, 1 / yrs) - 1) * 100).toFixed(1));
          }
        }

        const returns = {};
        if (r1M !== null) returns["1M"] = r1M;
        if (r3M !== null) returns["3M"] = r3M;
        if (r6M !== null) returns["6M"] = r6M;
        if (r1Y !== null) returns["1Y"] = r1Y;
        if (r3Y !== null) returns["3Y"] = r3Y;
        if (r5Y !== null) returns["5Y"] = r5Y;
        if (rIncep !== null) returns.inception = rIncep;

        let riskRatios = null;
        const recent = rows.slice(0, Math.min(253, rows.length)).map((r) => parseFloat(r.nav)).filter((v) => v > 0).reverse();
        if (recent.length >= 60) {
          const dailyRets = [];
          for (let k = 1; k < recent.length; k++) {
            dailyRets.push((recent[k] - recent[k - 1]) / recent[k - 1]);
          }
          const mean = dailyRets.reduce((a, b) => a + b, 0) / dailyRets.length;
          const variance = dailyRets.reduce((a, b) => a + Math.pow(b - mean, 2), 0) / (dailyRets.length - 1);
          const stdDev = Number((Math.sqrt(variance) * Math.sqrt(252) * 100).toFixed(2));
          const downRets = dailyRets.filter((r) => r < 0);
          const downVar = downRets.length > 1
            ? downRets.reduce((a, b) => a + Math.pow(b, 2), 0) / downRets.length
            : variance;
          const downDev = Math.sqrt(downVar) * Math.sqrt(252) * 100;
          const annRet = r1Y !== null ? r1Y : (mean * 252 * 100);
          const rf = 6.5;
          const sharpe = stdDev > 0 ? Number(((annRet - rf) / stdDev).toFixed(2)) : null;
          const sortino = downDev > 0 ? Number(((annRet - rf) / downDev).toFixed(2)) : null;

          riskRatios = {
            ...(stdDev > 0 ? { stdDev } : {}),
            ...(sharpe !== null ? { sharpe } : {}),
            ...(sortino !== null ? { sortino } : {})
          };
        }

        const navPoints = [];
        for (let k = rows.length - 1; k >= 0; k--) {
          const dMs = parseMfApiDate(rows[k].date);
          const v = parseFloat(rows[k].nav);
          if (dMs !== null && v > 0) navPoints.push({ ms: dMs, nav: v });
        }

        // 52W High / Low NAV
        const cutoff52W = latestMs - 365 * 86400000;
        let nav52WHigh = null;
        let nav52WLow = null;
        for (let k = navPoints.length - 1; k >= 0; k--) {
          if (navPoints[k].ms < cutoff52W) break;
          const v = navPoints[k].nav;
          if (nav52WHigh === null || v > nav52WHigh) nav52WHigh = v;
          if (nav52WLow === null || v < nav52WLow) nav52WLow = v;
        }

        // Max Drawdown (trailing 3 years or available history)
        const cutoff3Y = latestMs - 3 * 365.25 * 86400000;
        let peakNav = 0;
        let maxDrawdownPct = null;
        for (let k = 0; k < navPoints.length; k++) {
          if (navPoints[k].ms < cutoff3Y && navPoints[navPoints.length - 1].ms - navPoints[0].ms >= 365 * 86400000) {
            continue;
          }
          const v = navPoints[k].nav;
          if (v > peakNav) peakNav = v;
          if (peakNav > 0) {
            const dd = ((v - peakNav) / peakNav) * 100;
            if (maxDrawdownPct === null || dd < maxDrawdownPct) maxDrawdownPct = dd;
          }
        }
        if (maxDrawdownPct !== null) {
          maxDrawdownPct = Number(maxDrawdownPct.toFixed(1));
        }

        // Rolling Returns (1Y and 3Y, sampled monthly)
        const computeRolling = (yearsWindow) => {
          if (navPoints.length < 30) return null;
          const winMs = yearsWindow * 365.25 * 86400000;
          const vals = [];
          let lastSampleMs = 0;
          let startIdx = 0;
          for (let k = 0; k < navPoints.length; k++) {
            const endPt = navPoints[k];
            if (endPt.ms - navPoints[0].ms < winMs * 0.92) continue;
            if (lastSampleMs && endPt.ms - lastSampleMs < 25 * 86400000) continue;
            const targetStart = endPt.ms - winMs;
            while (startIdx + 1 < k && navPoints[startIdx + 1].ms <= targetStart) {
              startIdx++;
            }
            const startPt = navPoints[startIdx];
            const actualYears = (endPt.ms - startPt.ms) / (365.25 * 86400000);
            if (startPt.nav > 0 && actualYears >= yearsWindow * 0.85) {
              const ann = yearsWindow === 1
                ? ((endPt.nav / startPt.nav) - 1) * 100
                : (Math.pow(endPt.nav / startPt.nav, 1 / actualYears) - 1) * 100;
              if (Number.isFinite(ann)) {
                vals.push(ann);
                lastSampleMs = endPt.ms;
              }
            }
          }
          if (vals.length < 3) return null;
          const min = Number(Math.min(...vals).toFixed(1));
          const max = Number(Math.max(...vals).toFixed(1));
          const avg = Number((vals.reduce((a, b) => a + b, 0) / vals.length).toFixed(1));
          const posPct = Math.round((vals.filter((v) => v > 0).length / vals.length) * 100);
          return { min, max, avg, posPct, count: vals.length };
        };

        const rolling1Y = computeRolling(1);
        const rolling3Y = computeRolling(3);
        const rolling5Y = computeRolling(5);

        // Calendar-Year Returns (last 5 years present in NAV history)
        const yearEndNav = {};
        const monthEndNav = {};
        for (let k = 0; k < navPoints.length; k++) {
          const dt = new Date(navPoints[k].ms);
          const yr = dt.getUTCFullYear();
          const ym = `${yr}-${String(dt.getUTCMonth() + 1).padStart(2, "0")}`;
          yearEndNav[yr] = navPoints[k].nav;
          monthEndNav[ym] = navPoints[k].nav;
        }
        const sortedYears = Object.keys(yearEndNav).map(Number).sort((a, b) => b - a);
        const calendarReturns = [];
        for (let yi = 0; yi < sortedYears.length && calendarReturns.length < 5; yi++) {
          const y = sortedYears[yi];
          const prevEnd = yearEndNav[y - 1];
          const curEnd = yearEndNav[y];
          if (typeof prevEnd === "number" && prevEnd > 0 && typeof curEnd === "number" && curEnd > 0) {
            calendarReturns.push({
              year: y,
              retPct: Number((((curEnd / prevEnd) - 1) * 100).toFixed(2))
            });
          }
        }

        // Positive Calendar Months %
        const sortedMonths = Object.keys(monthEndNav).sort();
        let posMonths = 0;
        let totalMonths = 0;
        for (let mi = 1; mi < sortedMonths.length; mi++) {
          const pNav = monthEndNav[sortedMonths[mi - 1]];
          const cNav = monthEndNav[sortedMonths[mi]];
          if (pNav > 0 && cNav > 0) {
            totalMonths++;
            if (cNav > pNav) posMonths++;
          }
        }
        const positiveMonthsPct = totalMonths >= 6 ? Math.round((posMonths / totalMonths) * 100) : null;

        return {
          returns,
          riskRatios,
          latestNav,
          latestDate: rows[0].date,
          nav52WHigh: nav52WHigh !== null ? Number(nav52WHigh.toFixed(2)) : null,
          nav52WLow: nav52WLow !== null ? Number(nav52WLow.toFixed(2)) : null,
          maxDrawdownPct,
          rolling1Y,
          rolling3Y,
          rolling5Y,
          calendarReturns,
          positiveMonthsPct,
          totalMonths,
          navPoints,
          status: "loaded"
        };
      })
      .catch(() => ({ returns: {}, riskRatios: null, navPoints: [], status: "unavailable" }));

    mfApiCache.set(code, promise);
    return promise;
  }

  function computeHistoricalSipXirr(navPoints, monthlyAmount, years) {
    if (!Array.isArray(navPoints) || navPoints.length < 20 || !(monthlyAmount > 0)) return null;
    const latestPt = navPoints[navPoints.length - 1];
    const startTargetMs = latestPt.ms - years * 365.25 * 86400000;
    if (navPoints[0].ms > startTargetMs + 45 * 86400000) {
      return { insufficientHistory: true };
    }

    const totalMonths = years * 12;
    const cashflows = [];
    let totalUnits = 0;
    let totalInvested = 0;
    let ptr = 0;

    for (let m = 0; m < totalMonths; m++) {
      const targetMs = startTargetMs + m * (30.4375 * 86400000);
      while (ptr < navPoints.length - 1 && navPoints[ptr].ms < targetMs) {
        ptr++;
      }
      const pt = navPoints[ptr];
      if (!pt || pt.ms > latestPt.ms - 10 * 86400000) break;
      totalUnits += monthlyAmount / pt.nav;
      totalInvested += monthlyAmount;
      cashflows.push({ ms: pt.ms, amount: -monthlyAmount });
    }

    if (cashflows.length < 6 || totalInvested <= 0) return { insufficientHistory: true };
    const currentValue = totalUnits * latestPt.nav;
    cashflows.push({ ms: latestPt.ms, amount: currentValue });

    const t0 = cashflows[0].ms;
    const npv = (rate) => {
      let sum = 0;
      for (let i = 0; i < cashflows.length; i++) {
        const yrs = (cashflows[i].ms - t0) / (365.25 * 86400000);
        sum += cashflows[i].amount / Math.pow(1 + rate, yrs);
      }
      return sum;
    };
    const dNpv = (rate) => {
      let sum = 0;
      for (let i = 0; i < cashflows.length; i++) {
        const yrs = (cashflows[i].ms - t0) / (365.25 * 86400000);
        if (yrs > 0) sum -= (yrs * cashflows[i].amount) / Math.pow(1 + rate, yrs + 1);
      }
      return sum;
    };

    let rate = 0.12;
    for (let iter = 0; iter < 40; iter++) {
      const f = npv(rate);
      const df = dNpv(rate);
      if (Math.abs(df) < 1e-9) break;
      const next = rate - f / df;
      if (!Number.isFinite(next) || next <= -0.99) break;
      if (Math.abs(next - rate) < 1e-6) { rate = next; break; }
      rate = next;
    }

    const xirrPct = Number.isFinite(rate) && rate > -0.99 ? Number((rate * 100).toFixed(1)) : null;
    const absGainPct = Number((((currentValue / totalInvested) - 1) * 100).toFixed(1));
    return {
      insufficientHistory: false,
      installments: cashflows.length - 1,
      totalInvested: Math.round(totalInvested),
      totalUnits: Number(totalUnits.toFixed(2)),
      currentValue: Math.round(currentValue),
      absGainPct,
      xirrPct
    };
  }

  function getAmcList() {
    const map = {};
    allFunds.forEach((f) => {
      if (!map[f.fundHouse]) {
        map[f.fundHouse] = {
          fundHouse: f.fundHouse,
          amcShort: f.amcShort || f.fundHouse.replace(" Mutual Fund", ""),
          schemes: []
        };
      }
      map[f.fundHouse].schemes.push(f);
    });
    return Object.values(map);
  }

  function setMfSearchSectionVisible(visible) {
    const sec = document.getElementById("mf-search-section");
    if (!sec) return;
    sec.hidden = !visible;
    if (visible && typeof sec.removeAttribute === "function") {
      sec.removeAttribute("hidden");
    }
  }

  const CATEGORY_FILTERS = [
    { label: "Flexi Cap", match: /flexi\s*cap/i },
    { label: "Large Cap", match: /large\s*cap/i },
    { label: "Mid Cap", match: /mid\s*cap/i },
    { label: "Small Cap", match: /small\s*cap/i },
    { label: "ELSS", match: /elss/i },
    { label: "Index / ETF", match: /index|etf/i },
    { label: "Hybrid", match: /hybrid|balanced|arbitrage|equity savings/i },
    { label: "Debt", match: /debt|liquid|gilt|corporate bond|short duration|overnight/i }
  ];

  function renderCategoryPills() {
    const catContainer = document.getElementById("mf-category-pills");
    if (!catContainer) return;
    catContainer.innerHTML = CATEGORY_FILTERS
      .map(
        (c) => `<button type="button" class="quick-ticker-pill mf-category-pill-btn" data-category="${escapeHtml(c.label)}" style="cursor:pointer; padding:6px 14px; font-size:0.84rem; font-weight:600; border-radius:20px; background:#f8fafc; color:#1e293b; border:1px solid #cbd5e1; transition:all 0.15s ease;">
          ${escapeHtml(c.label)}
        </button>`
      )
      .join("");
    catContainer.querySelectorAll(".mf-category-pill-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        const cat = btn.getAttribute("data-category");
        if (cat) renderCategorySchemesView(cat, "3Y");
      });
    });
  }

  // Exact deals.html accessible collapsible combo box pattern (no native select arrow trap, auto-collapse on select/Esc)
  function upgradeSelectToDealsCombo(selectId) {
    const sel = document.getElementById(selectId);
    if (!sel || sel.dataset.mfComboUpgraded === "1") return;
    const options = Array.from(sel.options || []);
    if (options.length === 0) return;

    sel.dataset.mfComboUpgraded = "1";
    sel.hidden = true;
    sel.setAttribute("aria-hidden", "true");
    sel.setAttribute("tabindex", "-1");

    const labelEl = document.querySelector(`label[for="${selectId}"]`);
    const labelId = labelEl ? (labelEl.id || (labelEl.id = `${selectId}-combo-label`)) : "";
    const btnId = `${selectId}-combo-btn`;
    const listId = `${selectId}-combo-listbox`;

    const wrapper = document.createElement("div");
    wrapper.className = "deals-combo-wrapper";
    wrapper.id = `${selectId}-combo-wrapper`;
    wrapper.style.cssText = "position:relative; display:inline-block; width:100%;";

    const activeOpt = options[Math.max(0, sel.selectedIndex)] || options[0];
    const btn = document.createElement("button");
    btn.type = "button";
    btn.id = btnId;
    btn.className = "deals-combo-btn";
    btn.setAttribute("aria-haspopup", "listbox");
    btn.setAttribute("aria-expanded", "false");
    btn.setAttribute("aria-controls", listId);
    if (labelId) btn.setAttribute("aria-labelledby", `${labelId} ${btnId}`);
    btn.style.cssText = "width:100%; min-width:150px; padding:9px 14px; border:1px solid #2563eb; border-radius:8px; font-weight:700; background:#ffffff; color:#1e3a8a; font-size:0.9rem; cursor:pointer; text-align:left;";

    const valSpan = document.createElement("span");
    valSpan.textContent = activeOpt.textContent || activeOpt.value;
    btn.appendChild(valSpan);

    const listbox = document.createElement("div");
    listbox.id = listId;
    listbox.setAttribute("role", "listbox");
    if (labelId) listbox.setAttribute("aria-labelledby", labelId);
    listbox.hidden = true;
    listbox.style.cssText = "position:absolute; top:calc(100% + 4px); left:0; min-width:100%; max-height:280px; overflow-y:auto; background:#ffffff; border:1px solid #cbd5e1; border-radius:8px; box-shadow:0 10px 24px rgba(15,23,42,0.14); z-index:200; padding:4px;";

    const optBtns = options.map((opt, idx) => {
      const ob = document.createElement("button");
      ob.type = "button";
      ob.setAttribute("role", "option");
      ob.id = `${selectId}-opt-${idx}`;
      ob.className = "deals-combo-option";
      ob.dataset.value = opt.value;
      const isSel = opt.value === sel.value;
      ob.setAttribute("aria-selected", isSel ? "true" : "false");
      ob.textContent = opt.textContent || opt.value;
      ob.style.cssText = `display:block; width:100%; text-align:left; padding:9px 12px; border:none; border-radius:6px; font-size:0.9rem; font-weight:${isSel ? "700" : "600"}; background:${isSel ? "#eff6ff" : "#ffffff"}; color:${isSel ? "#1d4ed8" : "#1e293b"}; cursor:pointer;`;
      listbox.appendChild(ob);
      return ob;
    });

    function syncStyles() {
      optBtns.forEach((ob) => {
        const isSel = ob.dataset.value === sel.value;
        ob.setAttribute("aria-selected", isSel ? "true" : "false");
        ob.style.fontWeight = isSel ? "700" : "600";
        ob.style.background = isSel ? "#eff6ff" : "#ffffff";
        ob.style.color = isSel ? "#1d4ed8" : "#1e293b";
        if (isSel) valSpan.textContent = ob.textContent;
      });
    }

    function openCombo(focusIdx) {
      listbox.hidden = false;
      listbox.removeAttribute("hidden");
      btn.setAttribute("aria-expanded", "true");
      const target = typeof focusIdx === "number"
        ? focusIdx
        : Math.max(0, optBtns.findIndex((ob) => ob.dataset.value === sel.value));
      if (optBtns[target]) optBtns[target].focus();
    }

    function collapseCombo(restoreFocus) {
      listbox.hidden = true;
      listbox.setAttribute("hidden", "");
      btn.setAttribute("aria-expanded", "false");
      if (restoreFocus) btn.focus();
    }

    function selectValue(val) {
      sel.value = val;
      syncStyles();
      collapseCombo(true);
      sel.dispatchEvent(new Event("change", { bubbles: true }));
    }

    btn.addEventListener("click", (e) => {
      e.stopPropagation();
      if (listbox.hidden) openCombo();
      else collapseCombo(false);
    });
    btn.addEventListener("keydown", (e) => {
      if (e.key === "ArrowDown" || e.key === "Down") {
        e.preventDefault();
        openCombo();
      } else if (e.key === "ArrowUp" || e.key === "Up") {
        e.preventDefault();
        openCombo(optBtns.length - 1);
      } else if ((e.key === "Escape" || e.key === "Esc") && !listbox.hidden) {
        e.preventDefault();
        collapseCombo(true);
      }
    });

    optBtns.forEach((ob, idx) => {
      ob.addEventListener("click", (e) => {
        e.stopPropagation();
        selectValue(ob.dataset.value);
      });
      ob.addEventListener("keydown", (e) => {
        if (e.key === "ArrowDown" || e.key === "Down") {
          e.preventDefault();
          optBtns[(idx + 1) % optBtns.length].focus();
        } else if (e.key === "ArrowUp" || e.key === "Up") {
          e.preventDefault();
          optBtns[(idx - 1 + optBtns.length) % optBtns.length].focus();
        } else if (e.key === "Home") {
          e.preventDefault();
          optBtns[0].focus();
        } else if (e.key === "End") {
          e.preventDefault();
          optBtns[optBtns.length - 1].focus();
        } else if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          selectValue(ob.dataset.value);
        } else if (e.key === "Escape" || e.key === "Esc") {
          e.preventDefault();
          collapseCombo(true);
        } else if (e.key === "Tab") {
          collapseCombo(false);
        }
      });
    });

    document.addEventListener("click", (e) => {
      if (!listbox.hidden && !wrapper.contains(e.target)) {
        collapseCombo(false);
      }
    });

    wrapper.appendChild(btn);
    wrapper.appendChild(listbox);
    if (sel.parentNode) {
      sel.parentNode.insertBefore(wrapper, sel.nextSibling);
    }
    if (labelEl) {
      labelEl.addEventListener("click", (e) => {
        e.preventDefault();
        btn.focus();
      });
    }
  }

  function renderCategorySchemesView(categoryLabel, sortBy) {
    const filterObj = CATEGORY_FILTERS.find((c) => c.label === categoryLabel);
    if (!filterObj) return;
    const amcSection = document.getElementById("mf-amc-results-section");
    const overviewSection = document.getElementById("mf-scheme-overview-section");
    if (!amcSection) return;

    const matching = allFunds.filter((f) => filterObj.match.test(String(f.category || "")));
    const sortKey = sortBy || "3Y";
    matching.sort((a, b) => {
      const ra = a.returns || {};
      const rb = b.returns || {};
      const ka = a.riskRatios || {};
      const kb = b.riskRatios || {};
      if (sortKey === "5Y") return (rb["5Y"] ?? -999) - (ra["5Y"] ?? -999);
      if (sortKey === "1Y") return (rb["1Y"] ?? -999) - (ra["1Y"] ?? -999);
      if (sortKey === "sharpe") return (kb.sharpe ?? -999) - (ka.sharpe ?? -999);
      return (rb["3Y"] ?? -999) - (ra["3Y"] ?? -999);
    });

    amcSection.hidden = false;
    if (overviewSection) overviewSection.hidden = true;
    setMfSearchSectionVisible(false);

    amcSection.innerHTML = `
      <div style="background:#ffffff; border:1px solid #e2e8f0; border-radius:12px; padding:22px; margin-bottom:24px; box-shadow:0 1px 4px rgba(15,23,42,0.04);">
        <div class="focused-nav-bar" role="navigation" aria-label="Category navigation">
          <div class="focused-nav-group">
            <button type="button" id="mf-cat-back-btn" class="nav-back-btn primary-back" aria-label="Go back to mutual fund search">
              Go Back to Mutual Funds Search &amp; Categories
            </button>
            <a href="index.html" class="nav-back-btn" aria-label="Go back to Stocks 360 homepage">
              Go Back to Home
            </a>
          </div>
          <span class="focused-nav-hint">Press Esc to clear</span>
        </div>

        <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:12px; margin-bottom:16px; border-bottom:1px solid #e2e8f0; padding-bottom:12px;">
          <h2 id="mf-cat-heading" tabindex="-1" style="font-size:1.3rem; color:#0f172a; margin:0; font-weight:700;">
            ${escapeHtml(categoryLabel)} Mutual Funds (${matching.length} Schemes)
          </h2>
          <div style="display:flex; align-items:center; gap:8px;">
            <label for="mf-cat-sort" style="font-size:0.82rem; font-weight:600; color:#475569;">Sort by</label>
            <select id="mf-cat-sort" style="padding:7px 12px; font-size:0.86rem; font-weight:600; color:#0f172a; background:#ffffff; border:1px solid #cbd5e1; border-radius:8px; cursor:pointer;">
              <option value="3Y"${sortKey === "3Y" ? " selected" : ""}>3Y CAGR</option>
              <option value="5Y"${sortKey === "5Y" ? " selected" : ""}>5Y CAGR</option>
              <option value="1Y"${sortKey === "1Y" ? " selected" : ""}>1Y Return</option>
              <option value="sharpe"${sortKey === "sharpe" ? " selected" : ""}>Sharpe Ratio</option>
            </select>
          </div>
        </div>

        <div style="overflow-x:auto; border:1px solid #e2e8f0; border-radius:8px;">
          <table aria-label="${escapeHtml(categoryLabel)} mutual funds list" style="width:100%; border-collapse:collapse; min-width:640px; font-size:0.9rem;">
            <thead>
              <tr style="background:#f8fafc; border-bottom:1px solid #e2e8f0; text-align:left;">
                <th scope="col" style="padding:11px 14px; color:#1e293b; font-weight:700;">Scheme Name</th>
                <th scope="col" style="padding:11px 14px; color:#1e293b; font-weight:700; text-align:right;">Latest NAV (&#8377;)</th>
                <th scope="col" style="padding:11px 14px; color:#1e293b; font-weight:700; text-align:right;">1D Change</th>
                <th scope="col" style="padding:11px 14px; color:#1e293b; font-weight:700; text-align:right;">1Y</th>
                <th scope="col" style="padding:11px 14px; color:#1e293b; font-weight:700; text-align:right;">3Y CAGR</th>
                <th scope="col" style="padding:11px 14px; color:#1e293b; font-weight:700; text-align:right;">5Y CAGR</th>
                <th scope="col" style="padding:11px 14px; color:#1e293b; font-weight:700; text-align:right;">Sharpe</th>
              </tr>
            </thead>
            <tbody>
              ${matching.slice(0, 80).map((s, i) => {
                const r = s.returns || {};
                const rk = s.riskRatios || {};
                return `
                  <tr class="mf-amc-scheme-row" data-code="${escapeHtml(s.schemeCode)}" style="cursor:pointer; background:${i % 2 === 0 ? "#ffffff" : "#f8fafc"}; border-bottom:1px solid #f1f5f9;">
                    <td style="padding:12px 14px;">
                      <button type="button" class="mf-scheme-open-btn" data-code="${escapeHtml(s.schemeCode)}" style="background:none; border:none; padding:0; font:inherit; font-weight:700; color:#2563eb; text-align:left; cursor:pointer; text-decoration:underline;">${escapeHtml(s.shortName || s.name)}</button>
                    </td>
                    <td style="padding:12px 14px; text-align:right; font-weight:600; color:#0f172a;">&#8377; ${Number(s.nav).toFixed(2)}</td>
                    <td style="padding:12px 14px; text-align:right; white-space:nowrap;">${fmtNavChangeHtml(s, true)}</td>
                    <td style="padding:12px 14px; text-align:right; color:#0f172a;">${r["1Y"] !== undefined && r["1Y"] !== null ? `${r["1Y"]}%` : "--"}</td>
                    <td style="padding:12px 14px; text-align:right; font-weight:700; color:#0f172a;">${r["3Y"] !== undefined && r["3Y"] !== null ? `${r["3Y"]}%` : "--"}</td>
                    <td style="padding:12px 14px; text-align:right; color:#0f172a;">${r["5Y"] !== undefined && r["5Y"] !== null ? `${r["5Y"]}%` : "--"}</td>
                    <td style="padding:12px 14px; text-align:right; color:#334155;">${rk.sharpe !== undefined && rk.sharpe !== null ? rk.sharpe : "--"}</td>
                  </tr>
                `;
              }).join("")}
            </tbody>
          </table>
        </div>
      </div>
    `;

    const backBtn = document.getElementById("mf-cat-back-btn");
    if (backBtn) backBtn.addEventListener("click", (e) => { e.preventDefault(); closeAmcView(); });
    const sortSel = document.getElementById("mf-cat-sort");
    if (sortSel) sortSel.addEventListener("change", () => renderCategorySchemesView(categoryLabel, sortSel.value));
    upgradeSelectToDealsCombo("mf-cat-sort");
    const heading = document.getElementById("mf-cat-heading");
    scrollToElementHeading(heading);
    const srEl = document.getElementById("mf-sr-status");
    if (srEl) srEl.textContent = `Showing ${matching.length} ${categoryLabel} schemes.`;
  }

  function renderQuickPills() {
    const topPillsContainer = document.getElementById("mf-top-quick-pills");
    if (!topPillsContainer) return;

    const topFunds = allFunds.filter((f) => f.isTopQuickPill);
    topPillsContainer.innerHTML = topFunds
      .map((f) => {
        const isSelected = activeScheme && activeScheme.schemeCode === f.schemeCode;
        return `<button type="button" class="quick-ticker-pill mf-quick-scheme-btn" data-code="${escapeHtml(f.schemeCode)}" style="cursor:pointer; padding:6px 14px; font-size:0.84rem; font-weight:${isSelected ? "700" : "600"}; border-radius:20px; background:${isSelected ? "#2563eb" : "#f8fafc"}; color:${isSelected ? "#ffffff" : "#1e293b"}; border:1px solid ${isSelected ? "#2563eb" : "#cbd5e1"}; transition:all 0.15s ease;">
          ${escapeHtml(f.shortName)}
        </button>`;
      })
      .join("");
  }

  function renderAmcSchemesView(fundHouseName) {
    activeAmc = fundHouseName;
    activeScheme = null;
    activePlanCode = null;
    renderQuickPills();

    const amcSection = document.getElementById("mf-amc-results-section");
    const overviewSection = document.getElementById("mf-scheme-overview-section");
    if (!amcSection) return;

    const matchingSchemes = allFunds.filter(
      (f) =>
        f.fundHouse.toLowerCase() === fundHouseName.toLowerCase() ||
        (f.amcShort && f.amcShort.toLowerCase() === fundHouseName.toLowerCase()) ||
        f.fundHouse.toLowerCase().includes(fundHouseName.toLowerCase())
    );

    if (matchingSchemes.length === 0) {
      amcSection.hidden = true;
      return;
    }

    const displayAmcTitle = matchingSchemes[0].fundHouse;
    amcSection.hidden = false;
    if (overviewSection) overviewSection.hidden = true;
    setMfSearchSectionVisible(false);

    try {
      history.pushState({ amc: fundHouseName }, "", `mutual-funds.html?amc=${encodeURIComponent(fundHouseName)}`);
    } catch (_) {}

    amcSection.innerHTML = `
      <div style="background:#ffffff; border:1px solid #e2e8f0; border-radius:12px; padding:22px; margin-bottom:24px; box-shadow:0 1px 4px rgba(15,23,42,0.04);">
        <div class="focused-nav-bar" role="navigation" aria-label="AMC navigation">
          <div class="focused-nav-group">
            <button type="button" id="mf-amc-back-btn" class="nav-back-btn primary-back" aria-label="Go back to mutual fund search">
              Go Back to Mutual Funds Search &amp; All AMCs
            </button>
            <a href="index.html" class="nav-back-btn" aria-label="Go back to Stocks 360 homepage">
              Go Back to Home
            </a>
          </div>
          <span class="focused-nav-hint">Press Esc to clear</span>
        </div>

        <div style="margin-bottom:16px; border-bottom:1px solid #e2e8f0; padding-bottom:12px;">
          <h2 style="font-size:1.3rem; color:#0f172a; margin:0; font-weight:700;">
            ${escapeHtml(displayAmcTitle)} (${matchingSchemes.length} Schemes)
          </h2>
        </div>

        <div style="overflow-x:auto; border:1px solid #e2e8f0; border-radius:8px;">
          <table aria-label="${escapeHtml(displayAmcTitle)} mutual funds list" style="width:100%; border-collapse:collapse; min-width:640px; font-size:0.9rem;">
            <thead>
              <tr style="background:#f8fafc; border-bottom:1px solid #e2e8f0; text-align:left;">
                <th scope="col" style="padding:11px 14px; color:#1e293b; font-weight:700;">Scheme Name</th>
                <th scope="col" style="padding:11px 14px; color:#1e293b; font-weight:700;">Category</th>
                <th scope="col" style="padding:11px 14px; color:#1e293b; font-weight:700;">AMFI Code</th>
                <th scope="col" style="padding:11px 14px; color:#1e293b; font-weight:700; text-align:center;">Plans</th>
                <th scope="col" style="padding:11px 14px; color:#1e293b; font-weight:700; text-align:right;">Latest NAV (₹)</th>
                <th scope="col" style="padding:11px 14px; color:#1e293b; font-weight:700; text-align:right;">1D Change</th>
                <th scope="col" style="padding:11px 14px; color:#1e293b; font-weight:700; text-align:right;">NAV Date</th>
              </tr>
            </thead>
            <tbody>
              ${matchingSchemes
                .map(
                  (s, i) => `
                <tr class="mf-amc-scheme-row" data-code="${escapeHtml(s.schemeCode)}" style="cursor:pointer; background:${i % 2 === 0 ? "#ffffff" : "#f8fafc"}; border-bottom:1px solid #f1f5f9;">
                  <td style="padding:12px 14px;">
                    <button type="button" class="mf-scheme-open-btn" data-code="${escapeHtml(s.schemeCode)}" style="background:none; border:none; padding:0; font:inherit; font-weight:700; color:#2563eb; text-align:left; cursor:pointer; text-decoration:underline;">${escapeHtml(s.name)}</button>
                  </td>
                  <td style="padding:12px 14px; color:#475569;">${escapeHtml(s.category)}</td>
                  <td style="padding:12px 14px; color:#475569;">${escapeHtml(s.schemeCode)}</td>
                  <td style="padding:12px 14px; text-align:center; color:#475569;">${Array.isArray(s.plans) ? s.plans.length : 1}</td>
                  <td style="padding:12px 14px; text-align:right; font-weight:600; color:#0f172a;">₹ ${Number(s.nav).toFixed(4)}</td>
                  <td style="padding:12px 14px; text-align:right; white-space:nowrap;">${fmtNavChangeHtml(s, true)}</td>
                  <td style="padding:12px 14px; text-align:right; color:#64748b;">${escapeHtml(s.navDate || "--")}</td>
                </tr>
              `
                )
                .join("")}
            </tbody>
          </table>
        </div>
      </div>
    `;

    announceA11y(`Showing ${matchingSchemes.length} schemes maintained by ${displayAmcTitle}.`);

    const amcBackBtn = document.getElementById("mf-amc-back-btn");
    if (amcBackBtn) {
      amcBackBtn.addEventListener("click", function (e) {
        e.preventDefault();
        closeAmcView();
      });
    }
  }

  function computeCalendarReturnsFromNavPoints(navPoints) {
    if (!Array.isArray(navPoints) || navPoints.length < 20) return [];
    const yearEndNav = {};
    for (let k = 0; k < navPoints.length; k++) {
      const yr = new Date(navPoints[k].ms).getUTCFullYear();
      yearEndNav[yr] = navPoints[k].nav;
    }
    const sortedYears = Object.keys(yearEndNav).map(Number).sort((a, b) => b - a);
    const out = [];
    for (let i = 0; i < sortedYears.length && out.length < 5; i++) {
      const y = sortedYears[i];
      const prevEnd = yearEndNav[y - 1];
      const curEnd = yearEndNav[y];
      if (typeof prevEnd === "number" && prevEnd > 0 && typeof curEnd === "number" && curEnd > 0) {
        out.push({ year: y, retPct: Number((((curEnd / prevEnd) - 1) * 100).toFixed(2)) });
      }
    }
    return out;
  }

  function computeCategoryPeerStats(scheme, currentReturns, currentRisk) {
    if (!scheme || !scheme.category || !Array.isArray(allFunds)) return [];
    const peers = allFunds.filter((f) => f && f.category === scheme.category);
    if (peers.length < 2) return [];
    const metrics = [
      { key: "1Y", label: "1Y CAGR", src: "ret", unit: "%" },
      { key: "3Y", label: "3Y CAGR", src: "ret", unit: "%" },
      { key: "5Y", label: "5Y CAGR", src: "ret", unit: "%" },
      { key: "sharpe", label: "Sharpe Ratio", src: "risk", unit: "" }
    ];
    const rows = [];
    metrics.forEach((m) => {
      const vals = [];
      let myVal = null;
      if (m.src === "ret") {
        const v = currentReturns && currentReturns[m.key];
        if (typeof v === "number" && Number.isFinite(v) && !(m.key === "1Y" && (v < -85 || v > 200))) myVal = v;
        peers.forEach((p) => {
          const pv = p.schemeCode === scheme.schemeCode && myVal !== null
            ? myVal
            : (p.returns && typeof p.returns[m.key] === "number" ? p.returns[m.key] : null);
          // Exclude unadjusted ETF unit-split outliers (e.g. -90% to -99%) from category average & rank
          if (pv !== null && Number.isFinite(pv) && !(m.key === "1Y" && (pv < -85 || pv > 200))) {
            vals.push({ code: p.schemeCode, val: pv });
          }
        });
      } else {
        const myStd = currentRisk && typeof currentRisk.stdDev === "number" ? currentRisk.stdDev : null;
        if (myStd !== null && myStd < 0.3) return; // Skip Sharpe ranking for ultra-low-vol Overnight/Liquid funds
        const v = currentRisk && currentRisk[m.key];
        if (typeof v === "number" && Number.isFinite(v) && Math.abs(v) <= 12) myVal = v;
        peers.forEach((p) => {
          const pStd = p.riskRatios && typeof p.riskRatios.stdDev === "number" ? p.riskRatios.stdDev : null;
          if (pStd !== null && pStd < 0.3) return;
          const pv = p.schemeCode === scheme.schemeCode && myVal !== null
            ? myVal
            : (p.riskRatios && typeof p.riskRatios[m.key] === "number" ? p.riskRatios[m.key] : null);
          if (pv !== null && Number.isFinite(pv) && Math.abs(pv) <= 12) {
            vals.push({ code: p.schemeCode, val: pv });
          }
        });
      }
      if (vals.length >= 2 && myVal !== null) {
        vals.sort((a, b) => b.val - a.val);
        const rank = vals.findIndex((x) => x.code === scheme.schemeCode) + 1;
        const avg = vals.reduce((s, x) => s + x.val, 0) / vals.length;
        rows.push({
          label: m.label,
          fundVal: `${myVal.toFixed(2)}${m.unit}`,
          avgVal: `${avg.toFixed(2)}${m.unit}`,
          rankText: rank > 0 ? `#${rank} of ${vals.length}` : "--",
          beatAvg: myVal >= avg
        });
      }
    });
    return rows;
  }

  function buildCalendarAndPeerHtml(scheme, extraMetrics, navPoints, currentReturns, currentRisk) {
    const calRows = (extraMetrics && Array.isArray(extraMetrics.calendarReturns) && extraMetrics.calendarReturns.length > 0)
      ? extraMetrics.calendarReturns
      : computeCalendarReturnsFromNavPoints(navPoints);
    const peerRows = computeCategoryPeerStats(scheme, currentReturns, currentRisk);

    if (calRows.length === 0 && peerRows.length === 0) return "";

    const calHtml = calRows.length > 0 ? `
      <div style="margin-top:18px;">
        <h4 style="font-size:1.05rem; color:#0f172a; margin:0 0 10px 0; font-weight:700;">Calendar-Year Returns (NAV-Derived)</h4>
        <div style="display:grid; grid-template-columns:repeat(auto-fit, minmax(110px, 1fr)); gap:10px;">
          ${calRows.map((c) => `
            <div style="background:#f8fafc; border:1px solid #e2e8f0; border-radius:8px; padding:10px 12px; text-align:center;">
              <span style="display:block; font-size:0.78rem; color:#64748b; font-weight:600;">${escapeHtml(String(c.year))}</span>
              <strong style="display:block; font-size:1.1rem; margin-top:2px; color:${c.retPct >= 0 ? "#16a34a" : "#dc2626"}; font-weight:700;">${c.retPct >= 0 ? "+" : ""}${c.retPct.toFixed(2)}%</strong>
            </div>
          `).join("")}
        </div>
      </div>` : "";

    const peerHtml = peerRows.length > 0 ? `
      <div style="margin-top:18px;">
        <h4 style="font-size:1.05rem; color:#0f172a; margin:0 0 10px 0; font-weight:700;">Category Peer Rank — ${escapeHtml(scheme.category || "Peers")}</h4>
        <div style="overflow-x:auto;">
          <table style="width:100%; border-collapse:collapse; font-size:0.88rem;">
            <thead>
              <tr style="background:#f1f5f9; border-bottom:1px solid #cbd5e1; text-align:left;">
                <th scope="col" style="padding:8px 12px; color:#1e293b;">Metric</th>
                <th scope="col" style="padding:8px 12px; color:#1e293b; text-align:right;">This Fund</th>
                <th scope="col" style="padding:8px 12px; color:#1e293b; text-align:right;">Category Avg</th>
                <th scope="col" style="padding:8px 12px; color:#1e293b; text-align:right;">Rank</th>
              </tr>
            </thead>
            <tbody>
              ${peerRows.map((p) => `
                <tr style="border-bottom:1px solid #e2e8f0;">
                  <td style="padding:8px 12px; font-weight:600; color:#0f172a;">${escapeHtml(p.label)}</td>
                  <td style="padding:8px 12px; text-align:right; font-weight:700; color:${p.beatAvg ? "#16a34a" : "#dc2626"};">${escapeHtml(p.fundVal)}</td>
                  <td style="padding:8px 12px; text-align:right; color:#475569;">${escapeHtml(p.avgVal)}</td>
                  <td style="padding:8px 12px; text-align:right; font-weight:600; color:#1d4ed8;">${escapeHtml(p.rankText)}</td>
                </tr>
              `).join("")}
            </tbody>
          </table>
        </div>
      </div>` : "";

    return calHtml + peerHtml;
  }

  function buildRiskCardsHtml(riskRatios, isLoading, extraMetrics) {
    const r1 = extraMetrics && extraMetrics.rolling1Y ? extraMetrics.rolling1Y : null;
    const r3 = extraMetrics && extraMetrics.rolling3Y ? extraMetrics.rolling3Y : null;
    const r5 = extraMetrics && extraMetrics.rolling5Y ? extraMetrics.rolling5Y : null;
    const posMo = extraMetrics && extraMetrics.positiveMonthsPct !== undefined && extraMetrics.positiveMonthsPct !== null
      ? extraMetrics.positiveMonthsPct
      : null;
    const mdd = extraMetrics && extraMetrics.maxDrawdownPct !== undefined && extraMetrics.maxDrawdownPct !== null
      ? extraMetrics.maxDrawdownPct
      : null;

    const riskCardsData = [
      {
        name: "Standard Deviation",
        val: isLoading ? "Loading..." : (riskRatios && riskRatios.stdDev !== undefined && riskRatios.stdDev !== null ? `${riskRatios.stdDev}%` : "--"),
        sub: "",
        color: "#0f172a"
      },
      {
        name: "Sharpe Ratio",
        val: isLoading ? "Loading..." : (riskRatios && typeof riskRatios.stdDev === "number" && riskRatios.stdDev < 0.3 ? "N/A (Ultra-Low Vol)" : (riskRatios && riskRatios.sharpe !== undefined && riskRatios.sharpe !== null ? `${riskRatios.sharpe}` : "--")),
        sub: riskRatios && typeof riskRatios.stdDev === "number" && riskRatios.stdDev < 0.3 ? "Not meaningful for overnight/liquid volatility" : "",
        color: riskRatios && !(typeof riskRatios.stdDev === "number" && riskRatios.stdDev < 0.3) && riskRatios.sharpe > 0 ? "#16a34a" : "#0f172a"
      },
      {
        name: "Sortino Ratio",
        val: isLoading ? "Loading..." : (riskRatios && typeof riskRatios.stdDev === "number" && riskRatios.stdDev < 0.3 ? "N/A (Ultra-Low Vol)" : (riskRatios && riskRatios.sortino !== undefined && riskRatios.sortino !== null ? `${riskRatios.sortino}` : "--")),
        sub: riskRatios && typeof riskRatios.stdDev === "number" && riskRatios.stdDev < 0.3 ? "Not meaningful for overnight/liquid volatility" : "",
        color: riskRatios && !(typeof riskRatios.stdDev === "number" && riskRatios.stdDev < 0.3) && riskRatios.sortino > 0 ? "#16a34a" : "#0f172a"
      },
      {
        name: "Max Drawdown (3Y)",
        val: !extraMetrics ? "Loading..." : (mdd !== null ? `${mdd}%` : "--"),
        sub: mdd !== null ? "Worst peak-to-trough fall" : "",
        color: mdd !== null && mdd < 0 ? "#dc2626" : "#0f172a"
      },
      {
        name: "1Y Rolling Return",
        val: !extraMetrics ? "Loading..." : (r1 ? `Avg ${r1.avg}%` : "--"),
        sub: r1 ? `Min ${r1.min}% | Max ${r1.max}% (${r1.posPct}% positive)` : "",
        color: r1 && r1.avg > 0 ? "#16a34a" : "#0f172a"
      },
      {
        name: "3Y Rolling Return",
        val: !extraMetrics ? "Loading..." : (r3 ? `Avg ${r3.avg}% p.a.` : "--"),
        sub: r3 ? `Min ${r3.min}% | Max ${r3.max}% (${r3.posPct}% positive)` : "",
        color: r3 && r3.avg > 0 ? "#16a34a" : "#0f172a"
      },
      {
        name: "5Y Rolling Return",
        val: !extraMetrics ? "Loading..." : (r5 ? `Avg ${r5.avg}% p.a.` : "--"),
        sub: r5 ? `Min ${r5.min}% | Max ${r5.max}% (${r5.posPct}% positive)` : "",
        color: r5 && r5.avg > 0 ? "#16a34a" : "#0f172a"
      },
      {
        name: "Positive Months %",
        val: !extraMetrics ? "Loading..." : (posMo !== null ? `${posMo}%` : "--"),
        sub: posMo !== null && extraMetrics.totalMonths ? `Out of ${extraMetrics.totalMonths} calendar months` : "",
        color: posMo !== null && posMo >= 55 ? "#16a34a" : "#0f172a"
      }
    ];

    return riskCardsData
      .map(
        (r) => `
      <div style="background:#f8fafc; border:1px solid #e2e8f0; border-radius:10px; padding:14px 16px; display:flex; flex-direction:column; justify-content:space-between;">
        <div>
          <span style="display:block; font-size:0.78rem; color:#64748b; font-weight:600; text-transform:uppercase;">${escapeHtml(r.name)}</span>
          <strong style="display:block; font-size:1.25rem; color:${r.color}; margin-top:4px; font-weight:700;">${escapeHtml(r.val)}</strong>
          ${r.sub ? `<span style="display:block; font-size:0.74rem; color:#475569; margin-top:3px;">${escapeHtml(r.sub)}</span>` : ""}
        </div>
        <div style="margin-top:10px;">
          <button type="button" class="ratio-info-toggle-btn" aria-expanded="false" style="cursor:pointer; font-size:0.75rem; font-weight:600; color:#1d4ed8; background:#eff6ff; border:1px solid #bfdbfe; border-radius:6px; padding:4px 10px;">
            ${escapeHtml(r.name)} Information
          </button>
          <div class="ratio-info-box" hidden style="margin-top:6px; padding:8px 10px; background:#ffffff; border:1px solid #cbd5e1; border-radius:6px; font-size:0.78rem; color:#334155; line-height:1.45;">
            ${escapeHtml(RISK_RATIO_DEFINITIONS[r.name])}
          </div>
        </div>
      </div>
    `
      )
      .join("");
  }

  const MF_DEEP_SUMMARY_URL = "https://stocks360-quotes.stocks360-app.workers.dev/api/mf-deep-summary";
  let activeMfSpeechUtterance = null;

  function stopMfSummarySpeech() {
    try {
      if (typeof window !== "undefined" && "speechSynthesis" in window) {
        window.speechSynthesis.cancel();
      }
    } catch (_) {}
    activeMfSpeechUtterance = null;
    const btn = document.getElementById("mf-ai-listen-btn");
    if (btn) btn.textContent = "Listen";
  }

  function formatMfSummaryPlainText(d) {
    const lines = [
      `Stocks 360 AI Mutual Fund Research: ${d.schemeName || ""}`,
      d.istDateKey ? `Grounded on: ${d.istDateKey}` : "",
      d.headline || "",
      `AUM: ${d.aum || "Not verified"} | Direct TER: ${d.expenseRatioDirect || "Not verified"} | Regular TER: ${d.expenseRatioRegular || "Not verified"} | Exit Load: ${d.exitLoad || "Not verified"} | Benchmark: ${d.benchmark || "Not verified"} | Fund Manager: ${d.fundManagers || "Not verified"}`,
      d.executiveSummary ? `Executive Summary: ${d.executiveSummary}` : "",
      d.investmentStrategy ? `Investment Strategy: ${d.investmentStrategy}` : "",
      d.performanceAndRiskAnalysis ? `Performance & Risk Analysis: ${d.performanceAndRiskAnalysis}` : "",
      Array.isArray(d.topHoldings) && d.topHoldings.length
        ? `Top Holdings: ${d.topHoldings.map((h) => (typeof h === "object" && h ? `${h.name || ""} (${h.weight || "N/A"})` : String(h))).join(", ")}`
        : "",
      Array.isArray(d.topSectors) && d.topSectors.length ? `Top Sectors: ${d.topSectors.join(", ")}` : "",
      Array.isArray(d.strengths) && d.strengths.length ? `Strengths: ${d.strengths.join("; ")}` : "",
      Array.isArray(d.risksAndWatchouts) && d.risksAndWatchouts.length ? `Risks & Watchouts: ${d.risksAndWatchouts.join("; ")}` : "",
      d.suitability ? `Suitability: ${d.suitability}` : "",
      (d.recentUpdates && !/^(no major recent|no recent|not verified|none|n\/a|--|\.)/i.test(String(d.recentUpdates).trim()))
        ? `Recent Updates: ${d.recentUpdates}`
        : ""
    ].filter(Boolean);
    return lines.join("\n\n");
  }

  function renderMfAiSummaryHtml(d) {
    const facts = [
      ["AUM", d.aum],
      ["Direct TER", d.expenseRatioDirect],
      ["Regular TER", d.expenseRatioRegular],
      ["Exit Load", d.exitLoad],
      ["Benchmark", d.benchmark],
      ["Fund Manager(s)", d.fundManagers]
    ];
    const listHtml = (arr) => (Array.isArray(arr) && arr.length > 0)
      ? `<ul style="margin:6px 0 0 18px; padding:0; color:#334155; font-size:0.9rem; line-height:1.5;">${arr.map((x) => `<li>${escapeHtml(String(x))}</li>`).join("")}</ul>`
      : `<p style="margin:6px 0 0 0; color:#64748b; font-size:0.88rem;">Not verified</p>`;

    const holdingsTableHtml = (arr) => {
      if (!Array.isArray(arr) || arr.length === 0) {
        return `<p style="margin:6px 0 0 0; color:#64748b; font-size:0.88rem;">Not verified</p>`;
      }
      const rows = arr.slice(0, 10).map((item, idx) => {
        let name = "";
        let weight = "--";
        if (item && typeof item === "object") {
          name = String(item.name || item.holding || item.stock || "").trim();
          weight = String(item.weight || item.allocation || item.pct || "--").trim();
        } else {
          const s = String(item || "").trim();
          const m = s.match(/^(.*?)\s*\(([^)]+)\)\s*$/);
          if (m) {
            name = m[1].trim();
            weight = m[2].trim();
          } else {
            name = s;
          }
        }
        return `
          <tr style="border-bottom:1px solid #e2e8f0;">
            <td style="padding:6px 10px; color:#64748b; font-size:0.85rem;">${idx + 1}</td>
            <td style="padding:6px 10px; color:#0f172a; font-weight:600; font-size:0.88rem;">${escapeHtml(name)}</td>
            <td style="padding:6px 10px; text-align:right; color:#1e293b; font-weight:600; font-size:0.88rem;">${escapeHtml(weight)}</td>
          </tr>`;
      }).join("");
      return `
        <div style="overflow-x:auto; margin-top:8px;">
          <table style="width:100%; border-collapse:collapse; font-size:0.88rem;">
            <thead>
              <tr style="background:#f1f5f9; border-bottom:1px solid #cbd5e1; text-align:left;">
                <th scope="col" style="padding:7px 10px; color:#1e293b; width:42px;">No.</th>
                <th scope="col" style="padding:7px 10px; color:#1e293b;">Holding</th>
                <th scope="col" style="padding:7px 10px; color:#1e293b; text-align:right;">Weight</th>
              </tr>
            </thead>
            <tbody>${rows}</tbody>
          </table>
        </div>`;
    };

    const hasRecentUpdates = Boolean(
      d.recentUpdates &&
      String(d.recentUpdates).trim().length > 0 &&
      !/^(no major recent|no recent|not verified|none|n\/a|--|\.)/i.test(String(d.recentUpdates).trim())
    );

    return `
      <div style="margin-top:12px;">
        <div style="display:flex; flex-wrap:wrap; justify-content:space-between; align-items:center; gap:8px; margin-bottom:10px;">
          <span style="font-size:0.8rem; color:#475569; font-weight:600;">
            Grounded on ${escapeHtml(d.istDateKey || "")} &bull; ${d.cached ? "Cached (1-day KV)" : "Fresh Live Search"}
          </span>
          <div style="display:flex; gap:8px;">
            <button type="button" id="mf-ai-copy-btn" style="cursor:pointer; font-size:0.8rem; font-weight:600; color:#1e293b; background:#f1f5f9; border:1px solid #cbd5e1; border-radius:6px; padding:5px 12px;">Copy Summary</button>
            <button type="button" id="mf-ai-listen-btn" style="cursor:pointer; font-size:0.8rem; font-weight:600; color:#1d4ed8; background:#eff6ff; border:1px solid #bfdbfe; border-radius:6px; padding:5px 12px;">Listen</button>
          </div>
        </div>
        <h4 style="font-size:1.05rem; color:#0f172a; margin:0 0 12px 0; font-weight:700;">${escapeHtml(d.headline || "")}</h4>
        <div style="display:grid; grid-template-columns:repeat(auto-fit, minmax(170px, 1fr)); gap:10px; margin-bottom:14px;">
          ${facts.map(([k, v]) => `
            <div style="background:#f8fafc; border:1px solid #e2e8f0; border-radius:8px; padding:10px 12px;">
              <span style="display:block; font-size:0.74rem; color:#64748b; font-weight:600; text-transform:uppercase;">${escapeHtml(k)}</span>
              <strong style="display:block; font-size:0.9rem; color:#0f172a; margin-top:3px;">${escapeHtml(v || "Not verified")}</strong>
            </div>
          `).join("")}
        </div>
        <div style="display:grid; gap:12px;">
          <div><strong style="color:#0f172a; font-size:0.92rem;">Executive Summary</strong><p style="margin:4px 0 0 0; color:#334155; font-size:0.92rem; line-height:1.55;">${escapeHtml(d.executiveSummary || "")}</p></div>
          <div><strong style="color:#0f172a; font-size:0.92rem;">Investment Strategy</strong><p style="margin:4px 0 0 0; color:#334155; font-size:0.92rem; line-height:1.55;">${escapeHtml(d.investmentStrategy || "Not verified")}</p></div>
          <div><strong style="color:#0f172a; font-size:0.92rem;">Performance &amp; Risk Analysis (AMFI Verified)</strong><p style="margin:4px 0 0 0; color:#334155; font-size:0.92rem; line-height:1.55;">${escapeHtml(d.performanceAndRiskAnalysis || "")}</p></div>
          <div style="background:#f8fafc; border:1px solid #e2e8f0; border-radius:8px; padding:10px 12px;"><strong style="color:#0f172a; font-size:0.9rem;">Top 10 Holdings (Latest Disclosure)</strong>${holdingsTableHtml(d.topHoldings)}</div>
          <div style="background:#f8fafc; border:1px solid #e2e8f0; border-radius:8px; padding:10px 12px;"><strong style="color:#0f172a; font-size:0.88rem;">Top Sectors</strong>${listHtml(d.topSectors)}</div>
          <div style="display:grid; grid-template-columns:repeat(auto-fit, minmax(220px, 1fr)); gap:12px;">
            <div style="background:#f0fdf4; border:1px solid #bbf7d0; border-radius:8px; padding:10px 12px;"><strong style="color:#166534; font-size:0.88rem;">Key Strengths</strong>${listHtml(d.strengths)}</div>
            <div style="background:#fef2f2; border:1px solid #fecaca; border-radius:8px; padding:10px 12px;"><strong style="color:#991b1b; font-size:0.88rem;">Risks &amp; Watchouts</strong>${listHtml(d.risksAndWatchouts)}</div>
          </div>
          <div><strong style="color:#0f172a; font-size:0.92rem;">Suitability</strong><p style="margin:4px 0 0 0; color:#334155; font-size:0.9rem; line-height:1.5;">${escapeHtml(d.suitability || "Not verified")}</p></div>
          ${hasRecentUpdates ? `<div><strong style="color:#0f172a; font-size:0.92rem;">Recent Updates</strong><p style="margin:4px 0 0 0; color:#334155; font-size:0.9rem; line-height:1.5;">${escapeHtml(d.recentUpdates)}</p></div>` : ""}
        </div>
        <p style="margin:12px 0 0 0; font-size:0.78rem; color:#64748b;">Educational research only; not SEBI investment advice.</p>
      </div>
    `;
  }

  function renderSchemeOverview(scheme) {
    if (!scheme) return;
    activeScheme = scheme;
    renderQuickPills();

    try {
      history.pushState({ scheme: scheme.schemeCode }, "", `mutual-funds.html?scheme=${encodeURIComponent(scheme.schemeCode)}`);
    } catch (_) {}

    const overviewSection = document.getElementById("mf-scheme-overview-section");
    if (!overviewSection) return;
    overviewSection.hidden = false;
    setMfSearchSectionVisible(false);

    const plans = Array.isArray(scheme.plans) && scheme.plans.length > 0
      ? scheme.plans
      : [{ code: scheme.schemeCode, plan: "Direct Plan - Growth", nav: scheme.nav, date: scheme.navDate || "Latest" }];

    let currentReturns = (scheme.returns && Object.keys(scheme.returns).length > 0) ? scheme.returns : null;
    let currentRisk = (scheme.riskRatios && Object.keys(scheme.riskRatios).length > 0) ? scheme.riskRatios : null;
    const precomputedNavPoints = Array.isArray(scheme.sipNavs)
      ? scheme.sipNavs.map((pair) => ({ ms: Number(pair[0]), nav: Number(pair[1]) })).filter((p) => p.ms > 0 && p.nav > 0)
      : [];
    const precomputedExtra = (typeof scheme.nav52WHigh === "number" || typeof scheme.maxDrawdownPct === "number" || scheme.rolling1Y || scheme.rolling3Y)
      ? {
          nav52WHigh: typeof scheme.nav52WHigh === "number" ? scheme.nav52WHigh : null,
          nav52WLow: typeof scheme.nav52WLow === "number" ? scheme.nav52WLow : null,
          maxDrawdownPct: typeof scheme.maxDrawdownPct === "number" ? scheme.maxDrawdownPct : null,
          rolling1Y: scheme.rolling1Y || null,
          rolling3Y: scheme.rolling3Y || null
        }
      : null;
    let currentPlanCode = String(plans[0].code);
    activePlanCode = currentPlanCode;

    const officialLinks = getAmcOfficialLinks(scheme.fundHouse);
    const hasInitialMetrics = Boolean(currentReturns || currentRisk || precomputedExtra);

    overviewSection.innerHTML = `
      <div style="background:#ffffff; border:1px solid #e2e8f0; border-radius:12px; padding:24px; box-shadow:0 1px 6px rgba(15,23,42,0.04);">

        <div class="focused-nav-bar" role="navigation" aria-label="Mutual Fund Overview navigation">
          <div class="focused-nav-group">
            <button type="button" id="mf-back-to-search-btn" class="nav-back-btn primary-back" aria-label="Go back to mutual fund search and AMCs">
              Go Back to Mutual Funds Search &amp; AMCs
            </button>
            <a href="index.html" class="nav-back-btn" aria-label="Go back to Stocks 360 homepage">
              Go Back to Home
            </a>
          </div>
          <span class="focused-nav-hint">Press Esc to return</span>
        </div>

        <!-- SCHEME HERO HEADER & PLAN SWITCHER -->
        <div id="mf-scheme-hero" style="background:#f8fafc; border:1px solid #e2e8f0; border-radius:10px; padding:20px; margin-bottom:18px;">
          <div style="display:flex; justify-content:space-between; align-items:flex-start; flex-wrap:wrap; gap:16px; margin-bottom:16px; padding-bottom:14px; border-bottom:1px solid #e2e8f0;">
            <div>
              <div style="display:flex; align-items:center; gap:8px; flex-wrap:wrap; font-size:0.84rem; color:#64748b; font-weight:600; margin-bottom:6px;">
                <span>${escapeHtml(scheme.fundHouse)} &bull; ${escapeHtml(scheme.category)} &bull; AMFI Code: <span id="mf-live-scheme-code">${escapeHtml(currentPlanCode)}</span></span>
                <a href="${escapeHtml(officialLinks.websiteUrl)}" target="_blank" rel="noopener noreferrer" style="font-size:0.78rem; color:#2563eb; font-weight:700; text-decoration:none; padding:2px 8px; border-radius:4px; background:#eff6ff; border:1px solid #bfdbfe;">
                  AMC Website
                </a>
                <a href="${escapeHtml(officialLinks.sidUrl)}" target="_blank" rel="noopener noreferrer" style="font-size:0.78rem; color:#1e293b; font-weight:600; text-decoration:none; padding:2px 8px; border-radius:4px; background:#ffffff; border:1px solid #cbd5e1;">
                  Scheme Information Document (SID)
                </a>
              </div>
              <h2 id="mf-live-scheme-title" style="font-size:1.45rem; color:#0f172a; margin:0; font-weight:800;">
                ${escapeHtml(scheme.name)}
              </h2>
              <div id="mf-sec-ai-summary" style="margin-top:10px;">
                <a id="mf-ai-summary-link" href="ai-summary.html?type=mf&amp;code=${encodeURIComponent(currentPlanCode || scheme.schemeCode)}&amp;name=${encodeURIComponent(scheme.name || scheme.shortName || "")}&amp;amc=${encodeURIComponent(scheme.fundHouse || "")}&amp;cat=${encodeURIComponent(scheme.category || "")}" target="_blank" rel="noopener noreferrer" style="display:inline-block; font-size:0.9rem; font-weight:700; color:#1d4ed8; text-decoration:underline;">
                  ${escapeHtml(scheme.shortName || scheme.name || "Mutual Fund")} AI Summary
                </a>
              </div>
              <div style="margin-top:8px;">
                <button type="button" id="btn-mf-watchlist" aria-pressed="false" style="background:#ffffff; color:#0f172a; border:1px solid #cbd5e1; border-radius:8px; padding:6px 14px; font-size:0.86rem; font-weight:700; cursor:pointer;">Add to Watchlist</button>
              </div>
            </div>

            <div style="text-align:right;">
              <span id="mf-live-nav-date" style="display:block; font-size:0.75rem; font-weight:600; color:#64748b; text-transform:uppercase;">NAV (${escapeHtml(plans[0].date || scheme.navDate || "Latest")})</span>
              <strong id="mf-live-nav-val" style="display:block; font-size:1.55rem; font-weight:800; color:#0f172a; margin-top:2px;">
                ₹ ${Number(plans[0].nav || scheme.nav).toFixed(4)}
              </strong>
              <div id="mf-live-nav-change" style="font-size:0.84rem; margin-top:2px;">
                ${fmtNavChangeHtml(plans[0].navChange !== undefined ? plans[0] : scheme, false)}
              </div>
              <div id="mf-hero-nav-stats" style="font-size:0.76rem; color:#475569; font-weight:600; margin-top:4px;">
                Loading 52W NAV range and Max Drawdown...
              </div>
            </div>
          </div>

          <div style="min-width:240px; max-width:480px;">
            <label for="mf-plan-combo" style="display:block; font-size:0.82rem; font-weight:600; color:#475569; margin-bottom:6px;">
              Plan / Option (${plans.length} Official AMFI ${plans.length === 1 ? "Plan" : "Plans"})
            </label>
            <select id="mf-plan-combo" style="padding:9px 14px; font-size:0.9rem; font-weight:600; color:#0f172a; background:#ffffff; border:1px solid #cbd5e1; border-radius:8px; cursor:pointer; width:100%;">
              ${plans
                .map(
                  (pl, idx) =>
                    `<option value="${idx}">${escapeHtml(pl.plan)} — ₹${Number(pl.nav).toFixed(2)} (Code: ${escapeHtml(pl.code)})</option>`
                )
                .join("")}
            </select>
          </div>
        </div>

        <!-- WAI-ARIA ACCESSIBLE TABBED UI -->
        <div id="mf-section-tabs" class="company-tabs-bar" role="tablist" aria-label="Mutual fund scheme tabs">
          <div class="company-tabs-track">
            <button type="button" role="tab" id="mf-tab-overview" class="company-tab-btn active" data-tab="overview" aria-selected="true" aria-controls="mf-panel-overview" tabindex="0">Returns &amp; Overview</button>
            <button type="button" role="tab" id="mf-tab-risk" class="company-tab-btn" data-tab="risk" aria-selected="false" aria-controls="mf-panel-risk" tabindex="-1">Risk &amp; Volatility Ratios</button>
            <button type="button" role="tab" id="mf-tab-compare" class="company-tab-btn" data-tab="compare" aria-selected="false" aria-controls="mf-panel-compare" tabindex="-1">Compare Funds</button>
            <button type="button" role="tab" id="mf-tab-documents" class="company-tab-btn" data-tab="documents" aria-selected="false" aria-controls="mf-panel-documents" tabindex="-1">Official Documents</button>
          </div>
        </div>

        <!-- TAB PANEL 1: RETURNS & OVERVIEW -->
        <div id="mf-panel-overview" class="company-tab-panel" role="tabpanel" aria-labelledby="mf-tab-overview" tabindex="0">
          <section id="mf-sec-core" class="company-section-card" style="background:#ffffff; border:1px solid #e2e8f0; border-radius:12px; padding:20px;">
            <h3 style="font-size:1.2rem; color:#0f172a; margin:0 0 14px 0; font-weight:700; border-bottom:1px solid #e2e8f0; padding-bottom:8px;">
              Historical Returns &amp; Scheme Overview
            </h3>

            <div style="display:flex; flex-wrap:wrap; gap:16px; align-items:center; justify-content:space-between; background:#f8fafc; border:1px solid #e2e8f0; border-radius:10px; padding:16px; margin-bottom:18px;">
              <div style="min-width:220px;">
                <label for="mf-period-combo" style="display:block; font-size:0.82rem; font-weight:600; color:#475569; margin-bottom:6px;">
                  Return Period
                </label>
                <select id="mf-period-combo" style="padding:9px 14px; font-size:0.92rem; font-weight:600; color:#0f172a; background:#ffffff; border:1px solid #cbd5e1; border-radius:8px; cursor:pointer; width:100%;">
                  <option value="1M">1 Month</option>
                  <option value="3M">3 Months</option>
                  <option value="6M">6 Months</option>
                  <option value="1Y">1 Year</option>
                  <option value="3Y" selected>3 Years</option>
                  <option value="5Y">5 Years</option>
                  <option value="inception">Since Inception</option>
                  <option value="custom">Custom Date Range</option>
                </select>
              </div>
              <div id="mf-period-combo-output" aria-live="polite" style="display:flex; gap:24px; flex-wrap:wrap; align-items:center;"></div>
              <div id="mf-custom-date-row" role="group" aria-label="Custom date range" hidden style="width:100%; display:flex; flex-wrap:wrap; gap:12px; align-items:flex-end; padding-top:12px; border-top:1px solid #e2e8f0; margin-top:4px;">
                <div>
                  <label for="mf-custom-from" style="display:block; font-size:0.8rem; font-weight:600; color:#475569; margin-bottom:4px;">From Date</label>
                  <input type="date" id="mf-custom-from" style="padding:8px 10px; font-size:0.88rem; font-weight:600; color:#0f172a; background:#ffffff; border:1px solid #cbd5e1; border-radius:8px;">
                </div>
                <div>
                  <label for="mf-custom-to" style="display:block; font-size:0.8rem; font-weight:600; color:#475569; margin-bottom:4px;">To Date</label>
                  <input type="date" id="mf-custom-to" style="padding:8px 10px; font-size:0.88rem; font-weight:600; color:#0f172a; background:#ffffff; border:1px solid #cbd5e1; border-radius:8px;">
                </div>
                <button type="button" id="mf-custom-calc-btn" style="cursor:pointer; padding:9px 16px; font-size:0.88rem; font-weight:700; color:#ffffff; background:#1d4ed8; border:none; border-radius:8px;">Calculate Return</button>
              </div>
            </div>

            <div id="mf-direct-reg-gap" style="background:#f8fafc; border:1px solid #e2e8f0; border-radius:10px; padding:12px 16px; margin-bottom:18px; font-size:0.86rem; color:#334155;" hidden></div>

            <div id="mf-sip-tester" style="background:#f8fafc; border:1px solid #e2e8f0; border-radius:10px; padding:16px; margin-bottom:18px;">
              <h4 style="font-size:1rem; color:#0f172a; margin:0 0 10px 0; font-weight:700;">
                Historical SIP Backtester (Actual AMFI NAV Dates)
              </h4>
              <div style="display:flex; flex-wrap:wrap; gap:14px; align-items:flex-end; justify-content:space-between;">
                <div style="display:flex; flex-wrap:wrap; gap:12px; align-items:flex-end;">
                  <div>
                    <label for="mf-sip-amount" style="display:block; font-size:0.8rem; font-weight:600; color:#475569; margin-bottom:4px;">
                      Monthly SIP (&#8377;)
                    </label>
                    <input type="number" id="mf-sip-amount" min="500" step="500" value="10000" style="width:140px; padding:8px 12px; font-size:0.9rem; font-weight:600; color:#0f172a; background:#ffffff; border:1px solid #cbd5e1; border-radius:8px;">
                  </div>
                  <div>
                    <label for="mf-sip-years" style="display:block; font-size:0.8rem; font-weight:600; color:#475569; margin-bottom:4px;">
                      SIP Duration
                    </label>
                    <select id="mf-sip-years" style="padding:8px 12px; font-size:0.9rem; font-weight:600; color:#0f172a; background:#ffffff; border:1px solid #cbd5e1; border-radius:8px; cursor:pointer;">
                      <option value="1">1 Year</option>
                      <option value="3" selected>3 Years</option>
                      <option value="5">5 Years</option>
                    </select>
                  </div>
                </div>
                <div id="mf-sip-output" aria-live="polite" style="display:flex; gap:18px; flex-wrap:wrap; align-items:center; font-size:0.88rem; color:#475569;">
                  Loading historical NAVs for SIP backtest...
                </div>
              </div>
            </div>

            <div>
              <h4 style="font-size:1.05rem; color:#0f172a; margin:0 0 8px 0; font-weight:700;">
                About the Scheme
              </h4>
              <p style="font-size:0.93rem; color:#334155; line-height:1.65; margin:0;">
                ${escapeHtml(scheme.about)}${scheme.objective ? ` ${escapeHtml(scheme.objective)}` : ""}
              </p>
            </div>
          </section>
        </div>

        <!-- TAB PANEL 2: RISK RATIOS (NAV-DERIVED ONLY) -->
        <div id="mf-panel-risk" class="company-tab-panel" role="tabpanel" aria-labelledby="mf-tab-risk" tabindex="0" hidden>
          <section id="mf-sec-risk" class="company-section-card" style="background:#ffffff; border:1px solid #e2e8f0; border-radius:12px; padding:20px;">
            <h3 style="font-size:1.2rem; color:#0f172a; margin:0 0 14px 0; font-weight:700; border-bottom:1px solid #e2e8f0; padding-bottom:8px;">
              NAV Volatility &amp; Risk Ratios (1-Year Daily NAV)
            </h3>
            <div id="mf-risk-cards-grid" style="display:grid; grid-template-columns:repeat(auto-fit, minmax(220px, 1fr)); gap:12px;">
              ${buildRiskCardsHtml(currentRisk, !hasInitialMetrics)}
            </div>
            <div id="mf-cal-peer-slot"></div>
            <div id="mf-custom-rolling-box" role="region" aria-label="Custom-range rolling returns calculator" style="margin-top:20px; background:#f8fafc; border:1px solid #e2e8f0; border-radius:10px; padding:16px;">
              <h4 style="font-size:1.05rem; color:#0f172a; margin:0 0 10px 0; font-weight:700;">Custom-Range Rolling Returns</h4>
              <div style="display:flex; flex-wrap:wrap; gap:12px; align-items:flex-end;">
                <div style="min-width:150px;">
                  <label for="mf-roll-window" style="display:block; font-size:0.8rem; font-weight:600; color:#475569; margin-bottom:4px;">Rolling Window</label>
                  <select id="mf-roll-window" style="padding:8px 12px; font-size:0.9rem; font-weight:600; color:#0f172a; background:#ffffff; border:1px solid #cbd5e1; border-radius:8px; cursor:pointer; width:100%;">
                    <option value="1">1 Year</option>
                    <option value="3" selected>3 Years</option>
                    <option value="5">5 Years</option>
                    <option value="7">7 Years</option>
                    <option value="10">10 Years</option>
                  </select>
                </div>
                <div>
                  <label for="mf-roll-from" style="display:block; font-size:0.8rem; font-weight:600; color:#475569; margin-bottom:4px;">From Date</label>
                  <input type="date" id="mf-roll-from" style="padding:8px 10px; font-size:0.88rem; font-weight:600; color:#0f172a; background:#ffffff; border:1px solid #cbd5e1; border-radius:8px;">
                </div>
                <div>
                  <label for="mf-roll-to" style="display:block; font-size:0.8rem; font-weight:600; color:#475569; margin-bottom:4px;">To Date</label>
                  <input type="date" id="mf-roll-to" style="padding:8px 10px; font-size:0.88rem; font-weight:600; color:#0f172a; background:#ffffff; border:1px solid #cbd5e1; border-radius:8px;">
                </div>
                <button type="button" id="mf-roll-calc-btn" style="cursor:pointer; padding:9px 16px; font-size:0.88rem; font-weight:700; color:#ffffff; background:#1d4ed8; border:none; border-radius:8px;">Calculate Rolling Returns</button>
              </div>
              <div id="mf-roll-output" aria-live="polite" style="margin-top:14px; font-size:0.9rem; color:#334155;"></div>
            </div>
          </section>
        </div>

        <!-- TAB PANEL 3: COMPARE FUNDS -->
        <div id="mf-panel-compare" class="company-tab-panel" role="tabpanel" aria-labelledby="mf-tab-compare" tabindex="0" hidden>
          <section id="mf-sec-compare" class="company-section-card" style="background:#ffffff; border:1px solid #e2e8f0; border-radius:12px; padding:20px;">
            <h3 style="font-size:1.2rem; color:#0f172a; margin:0 0 14px 0; font-weight:700; border-bottom:1px solid #e2e8f0; padding-bottom:8px;">
              Compare with Another Mutual Fund
            </h3>
            <div style="margin-bottom:16px; max-width:560px;">
              <label for="mf-compare-filter" style="display:block; font-size:0.82rem; font-weight:600; color:#475569; margin-bottom:6px;">
                Filter Schemes Across All ${allFunds.length.toLocaleString("en-IN")} Funds (Optional)
              </label>
              <input type="search" id="mf-compare-filter" placeholder="Type scheme, AMC, or category (e.g. UTI Nifty, HDFC Mid Cap)..." aria-label="Filter mutual funds to compare" style="padding:8px 12px; font-size:0.88rem; color:#0f172a; background:#ffffff; border:1px solid #cbd5e1; border-radius:8px; width:100%; margin-bottom:10px;">
              <label for="mf-compare-select" style="display:block; font-size:0.82rem; font-weight:600; color:#475569; margin-bottom:6px;">
                Select Peer or Other Scheme to Compare <span id="mf-compare-count" style="font-weight:500; color:#64748b;"></span>
              </label>
              <select id="mf-compare-select" style="padding:9px 14px; font-size:0.9rem; font-weight:600; color:#0f172a; background:#ffffff; border:1px solid #cbd5e1; border-radius:8px; cursor:pointer; width:100%;">
                <option value="">Choose a scheme to compare...</option>
              </select>
            </div>
            <div id="mf-compare-output" style="font-size:0.88rem; color:#475569;">
              Select a mutual fund above to view the comparison table.
            </div>
          </section>
        </div>

        <!-- TAB PANEL 4: OFFICIAL DOCUMENTS & LINKS -->
        <div id="mf-panel-documents" class="company-tab-panel" role="tabpanel" aria-labelledby="mf-tab-documents" tabindex="0" hidden>
          <section id="mf-sec-documents" class="company-section-card" style="background:#ffffff; border:1px solid #e2e8f0; border-radius:12px; padding:20px;">
            <h3 style="font-size:1.2rem; color:#0f172a; margin:0 0 14px 0; font-weight:700; border-bottom:1px solid #e2e8f0; padding-bottom:8px;">
              Official AMC, SEBI &amp; AMFI Documents
            </h3>
            <p style="font-size:0.9rem; color:#475569; margin:0 0 14px 0;">
              Access official regulatory disclosures, Scheme Information Documents (SID), and daily NAV history directly from authorized portals.
            </p>
            <div style="display:flex; flex-wrap:wrap; gap:10px;">
              <a href="${escapeHtml(officialLinks.websiteUrl)}" target="_blank" rel="noopener noreferrer" style="font-size:0.86rem; font-weight:700; color:#1d4ed8; background:#eff6ff; border:1px solid #bfdbfe; padding:8px 14px; border-radius:6px; text-decoration:none;">
                Visit ${escapeHtml(scheme.amcShort || scheme.fundHouse)} Scheme Portal
              </a>
              <a href="${escapeHtml(officialLinks.sidUrl)}" target="_blank" rel="noopener noreferrer" style="font-size:0.86rem; font-weight:600; color:#334155; background:#f8fafc; border:1px solid #cbd5e1; padding:8px 14px; border-radius:6px; text-decoration:none;">
                Scheme Information Document (SID)
              </a>
              <a href="${escapeHtml(officialLinks.amfiUrl)}" target="_blank" rel="noopener noreferrer" style="font-size:0.86rem; font-weight:600; color:#334155; background:#f8fafc; border:1px solid #cbd5e1; padding:8px 14px; border-radius:6px; text-decoration:none;">
                AMFI NAV Archive
              </a>
            </div>
          </section>
        </div>

      </div>
    `;

    const planCombo = document.getElementById("mf-plan-combo");
    const periodCombo = document.getElementById("mf-period-combo");
    const periodOutput = document.getElementById("mf-period-combo-output");
    const riskGrid = document.getElementById("mf-risk-cards-grid");
    const heroStatsEl = document.getElementById("mf-hero-nav-stats");
    const directRegGapEl = document.getElementById("mf-direct-reg-gap");
    const sipAmountInput = document.getElementById("mf-sip-amount");
    const sipYearsSelect = document.getElementById("mf-sip-years");
    const sipOutputEl = document.getElementById("mf-sip-output");
    let currentNavPoints = precomputedNavPoints.slice();
    let currentExtraMetrics = precomputedExtra;
    let isLoadingPlanData = !(precomputedExtra && precomputedNavPoints.length >= 6);

    function applyHeroNavStats(extra) {
      if (!heroStatsEl) return;
      const parts = [];
      if (extra && typeof extra.nav52WHigh === "number" && typeof extra.nav52WLow === "number") {
        parts.push(`52W Range: Rs ${extra.nav52WLow.toFixed(2)} - Rs ${extra.nav52WHigh.toFixed(2)}`);
      }
      if (extra && typeof extra.maxDrawdownPct === "number") {
        parts.push(`Max Drawdown: ${extra.maxDrawdownPct}%`);
      }
      heroStatsEl.textContent = parts.length > 0 ? parts.join(" | ") : "Official AMFI NAV";
    }

    function updateSipOutput() {
      if (!sipOutputEl) return;
      const amt = sipAmountInput ? Number(sipAmountInput.value) : 10000;
      const yrs = sipYearsSelect ? Number(sipYearsSelect.value) : 3;
      if (!currentNavPoints || currentNavPoints.length === 0) {
        sipOutputEl.textContent = isLoadingPlanData
          ? "Loading historical NAVs for SIP backtest..."
          : "Historical SIP NAV series is pre-synced for flagship schemes (unavailable for this scheme right now).";
        return;
      }
      if (!(amt >= 100)) {
        sipOutputEl.textContent = "Enter a monthly SIP of at least Rs 100.";
        return;
      }
      const res = computeHistoricalSipXirr(currentNavPoints, amt, yrs);
      if (!res || res.insufficientHistory) {
        sipOutputEl.textContent = `Less than ${yrs} ${yrs === 1 ? "year" : "years"} of AMFI NAV history available for this plan.`;
        return;
      }
      const xirrStr = res.xirrPct !== null ? `${res.xirrPct > 0 ? "+" : ""}${res.xirrPct}% p.a.` : "--";
      const xirrColor = res.xirrPct !== null && res.xirrPct >= 0 ? "#16a34a" : "#dc2626";
      sipOutputEl.innerHTML = `
        <div><span style="display:block; font-size:0.72rem; color:#64748b; font-weight:600; text-transform:uppercase;">Invested (${res.installments} mo)</span><strong style="color:#0f172a;">&#8377; ${res.totalInvested.toLocaleString("en-IN")}</strong></div>
        <div><span style="display:block; font-size:0.72rem; color:#64748b; font-weight:600; text-transform:uppercase;">Current Value</span><strong style="color:#0f172a;">&#8377; ${res.currentValue.toLocaleString("en-IN")}</strong></div>
        <div><span style="display:block; font-size:0.72rem; color:#64748b; font-weight:600; text-transform:uppercase;">Actual SIP XIRR</span><strong style="color:${xirrColor}; font-size:1.1rem;">${escapeHtml(xirrStr)}</strong></div>
      `;
    }

    async function updateDirectVsRegularGap() {
      if (!directRegGapEl || !Array.isArray(plans) || plans.length < 2) return;
      const directPlan = plans.find((p) => /direct/i.test(p.plan) && /growth/i.test(p.plan)) || plans.find((p) => /direct/i.test(p.plan));
      const regularPlan = plans.find((p) => /regular/i.test(p.plan) && /growth/i.test(p.plan)) || plans.find((p) => /regular/i.test(p.plan));
      if (!directPlan || !regularPlan || String(directPlan.code) === String(regularPlan.code)) return;

      const [dirRes, regRes] = await Promise.all([
        fetchAndComputeMfApiMetrics(directPlan.code),
        fetchAndComputeMfApiMetrics(regularPlan.code)
      ]);
      if (!activeScheme || activeScheme.schemeCode !== scheme.schemeCode) return;

      const dir3Y = dirRes && dirRes.returns ? dirRes.returns["3Y"] : null;
      const reg3Y = regRes && regRes.returns ? regRes.returns["3Y"] : null;
      const dir1Y = dirRes && dirRes.returns ? dirRes.returns["1Y"] : null;
      const reg1Y = regRes && regRes.returns ? regRes.returns["1Y"] : null;
      const label = dir3Y != null && reg3Y != null ? "3Y CAGR" : (dir1Y != null && reg1Y != null ? "1Y Return" : null);
      const dVal = dir3Y != null && reg3Y != null ? dir3Y : dir1Y;
      const rVal = dir3Y != null && reg3Y != null ? reg3Y : reg1Y;
      if (!label || dVal == null || rVal == null) return;

      const diff = Number((dVal - rVal).toFixed(2));
      directRegGapEl.hidden = false;
      directRegGapEl.innerHTML = `<strong>Direct vs. Regular Plan Gap (${escapeHtml(label)}):</strong> Direct (${dVal}%) vs Regular (${rVal}%) &mdash; <strong>${diff >= 0 ? "+" : ""}${diff}% per year</strong> difference from official AMFI plan NAVs.`;
    }

    function findNavOnOrBefore(points, targetMs) {
      if (!Array.isArray(points) || points.length === 0) return null;
      let chosen = null;
      for (let i = points.length - 1; i >= 0; i--) {
        if (points[i].ms <= targetMs) {
          chosen = points[i];
          break;
        }
      }
      return chosen || points[0];
    }

    function fmtIsoFromMs(ms) {
      return new Date(ms).toISOString().slice(0, 10);
    }

    function fmtShortDateFromMs(ms) {
      return new Date(ms).toLocaleDateString("en-IN", { timeZone: "UTC", day: "2-digit", month: "short", year: "numeric" });
    }

    function computeAndRenderCustomReturn(focusFromIfNeeded) {
      const rowEl = document.getElementById("mf-custom-date-row");
      const fromEl = document.getElementById("mf-custom-from");
      const toEl = document.getElementById("mf-custom-to");
      if (!rowEl || !fromEl || !toEl || !periodOutput) return;

      rowEl.hidden = false;
      rowEl.style.display = "flex";

      const pts = Array.isArray(currentNavPoints) && currentNavPoints.length >= 2
        ? currentNavPoints.slice().sort((a, b) => a.ms - b.ms)
        : [];
      if (pts.length < 2) {
        periodOutput.innerHTML = `<div style="color:#475569; font-weight:600; font-size:0.9rem;">Loading full daily NAV history...</div>`;
        if (!isLoadingPlanData) hydrateMfApiForPlan(currentPlanCode);
        return;
      }

      const minIso = fmtIsoFromMs(pts[0].ms);
      const maxIso = fmtIsoFromMs(pts[pts.length - 1].ms);
      fromEl.min = minIso;
      fromEl.max = maxIso;
      toEl.min = minIso;
      toEl.max = maxIso;
      if (!fromEl.value) fromEl.value = minIso;
      if (!toEl.value) toEl.value = maxIso;
      if (focusFromIfNeeded) {
        setTimeout(() => { try { fromEl.focus(); } catch (_) {} }, 20);
      }

      const fromMs = Date.parse(`${fromEl.value}T00:00:00Z`);
      const toMs = Date.parse(`${toEl.value}T23:59:59Z`);
      if (!Number.isFinite(fromMs) || !Number.isFinite(toMs)) {
        periodOutput.innerHTML = `<div style="color:#b91c1c; font-weight:600; font-size:0.9rem;">Please select valid From and To dates.</div>`;
        return;
      }
      if (fromMs >= toMs) {
        periodOutput.innerHTML = `<div style="color:#b91c1c; font-weight:600; font-size:0.9rem;">From Date must be earlier than To Date.</div>`;
        return;
      }

      const startPt = findNavOnOrBefore(pts, fromMs + 86399000);
      const endPt = findNavOnOrBefore(pts, toMs);
      if (!startPt || !endPt || startPt.ms >= endPt.ms || startPt.nav <= 0) {
        periodOutput.innerHTML = `<div style="color:#b91c1c; font-weight:600; font-size:0.9rem;">Not enough business-day NAV data in this range.</div>`;
        return;
      }

      const absPct = ((endPt.nav / startPt.nav) - 1) * 100;
      const years = (endPt.ms - startPt.ms) / (365.25 * 86400000);
      const hasCagr = years >= 0.99;
      const cagrPct = hasCagr ? (Math.pow(endPt.nav / startPt.nav, 1 / years) - 1) * 100 : null;
      const grewVal = Math.round(100000 * (endPt.nav / startPt.nav));
      const color = absPct >= 0 ? "#16a34a" : "#dc2626";
      const sIso = fmtIsoFromMs(startPt.ms);
      const eIso = fmtIsoFromMs(endPt.ms);
      const snapped = (sIso !== fromEl.value || eIso !== toEl.value)
        ? `Used nearest business day NAV: ${fmtShortDateFromMs(startPt.ms)} to ${fmtShortDateFromMs(endPt.ms)}.`
        : `${fmtShortDateFromMs(startPt.ms)} to ${fmtShortDateFromMs(endPt.ms)} (${years.toFixed(1)} yrs).`;

      periodOutput.innerHTML = `
        <div>
          <span style="display:block; font-size:0.74rem; color:#64748b; font-weight:600; text-transform:uppercase;">Absolute Return</span>
          <strong style="font-size:1.3rem; color:${color}; font-weight:800;">${absPct >= 0 ? "+" : ""}${absPct.toFixed(2)}%</strong>
        </div>
        ${hasCagr ? `<div>
          <span style="display:block; font-size:0.74rem; color:#64748b; font-weight:600; text-transform:uppercase;">CAGR</span>
          <strong style="font-size:1.3rem; color:${cagrPct >= 0 ? "#16a34a" : "#dc2626"}; font-weight:800;">${cagrPct >= 0 ? "+" : ""}${cagrPct.toFixed(2)}% p.a.</strong>
        </div>` : ""}
        <div>
          <span style="display:block; font-size:0.74rem; color:#64748b; font-weight:600; text-transform:uppercase;">₹1,00,000 Grew To</span>
          <strong style="font-size:1.15rem; color:#0f172a; font-weight:700;">₹ ${grewVal.toLocaleString("en-IN")}</strong>
        </div>
        <div style="width:100%; font-size:0.82rem; color:#475569;">
          ${escapeHtml(snapped)} Start NAV: ₹${startPt.nav.toFixed(4)} &rarr; End NAV: ₹${endPt.nav.toFixed(4)}.
        </div>
      `;
    }

    function updatePeriodComboOutput(periodKey, isLoading) {
      if (!periodOutput) return;
      const customRow = document.getElementById("mf-custom-date-row");
      if (periodKey === "custom") {
        computeAndRenderCustomReturn(false);
        return;
      }
      if (customRow) {
        customRow.hidden = true;
        customRow.style.display = "none";
      }
      const isAnnualized = periodKey === "1Y" || periodKey === "3Y" || periodKey === "5Y" || periodKey === "inception";
      const val = currentReturns && currentReturns[periodKey] !== undefined && currentReturns[periodKey] !== null
        ? Number(currentReturns[periodKey])
        : null;

      let displayStr = "--";
      let color = "#64748b";
      if (isLoading && val === null) {
        displayStr = "Loading from MFAPI...";
        color = "#475569";
      } else if (val !== null && !isNaN(val)) {
        const sign = val > 0 ? "+" : "";
        displayStr = `${sign}${val}%${isAnnualized ? " p.a." : ""}`;
        color = val > 0 ? "#16a34a" : val < 0 ? "#dc2626" : "#0f172a";
      }

      periodOutput.innerHTML = `
        <div>
          <span style="display:block; font-size:0.75rem; color:#64748b; font-weight:600; text-transform:uppercase;">
            ${isAnnualized ? "NAV Return (CAGR)" : "Absolute NAV Return"}
          </span>
          <strong style="font-size:1.35rem; color:${color}; font-weight:800;">
            ${escapeHtml(displayStr)}
          </strong>
        </div>
      `;
    }

    async function hydrateMfApiForPlan(code) {
      const pKey = periodCombo ? periodCombo.value : "3Y";
      const result = await fetchAndComputeMfApiMetrics(code);
      if (!activeScheme || activeScheme.schemeCode !== scheme.schemeCode || String(activePlanCode) !== String(code)) {
        return;
      }
      isLoadingPlanData = false;
      if (result && result.status === "loaded") {
        if (Array.isArray(result.navPoints) && result.navPoints.length > 0) {
          currentNavPoints = result.navPoints;
        }
        currentExtraMetrics = result;
        if (result.returns && Object.keys(result.returns).length > 0) {
          currentReturns = result.returns;
          if (String(code) === String(scheme.schemeCode)) {
            scheme.returns = result.returns;
          }
        }
        if (result.riskRatios) {
          currentRisk = result.riskRatios;
          if (String(code) === String(scheme.schemeCode)) {
            scheme.riskRatios = result.riskRatios;
          }
        }
      } else if (!currentExtraMetrics) {
        currentExtraMetrics = { nav52WHigh: null, nav52WLow: null, maxDrawdownPct: null, rolling1Y: null, rolling3Y: null };
      }
      applyHeroNavStats(currentExtraMetrics);
      updatePeriodComboOutput(periodCombo ? periodCombo.value : pKey, false);
      updateSipOutput();
      if (riskGrid) {
        riskGrid.innerHTML = buildRiskCardsHtml(currentRisk, false, currentExtraMetrics);
      }
      const calPeerSlot = document.getElementById("mf-cal-peer-slot");
      if (calPeerSlot) {
        calPeerSlot.innerHTML = buildCalendarAndPeerHtml(scheme, currentExtraMetrics, currentNavPoints, currentReturns, currentRisk);
      }
    }

    updatePeriodComboOutput(periodCombo ? periodCombo.value : "3Y", !hasInitialMetrics);
    if (precomputedExtra) {
      applyHeroNavStats(precomputedExtra);
    }
    if (precomputedNavPoints.length >= 6) {
      updateSipOutput();
    } else {
      fetchAmcSipShard(scheme.fundHouse).then((shard) => {
        if (!activeScheme || activeScheme.schemeCode !== scheme.schemeCode) return;
        const raw = shard && shard[String(currentPlanCode)];
        if (Array.isArray(raw) && raw.length >= 6) {
          currentNavPoints = raw.map((pair) => ({ ms: Number(pair[0]), nav: Number(pair[1]) })).filter((p) => p.ms > 0 && p.nav > 0);
          isLoadingPlanData = false;
          updateSipOutput();
        }
      });
    }
    if (currentRisk || precomputedExtra) {
      if (riskGrid) riskGrid.innerHTML = buildRiskCardsHtml(currentRisk, false, currentExtraMetrics);
    }
    const initCalPeerSlot = document.getElementById("mf-cal-peer-slot");
    if (initCalPeerSlot) {
      initCalPeerSlot.innerHTML = buildCalendarAndPeerHtml(scheme, currentExtraMetrics, currentNavPoints, currentReturns, currentRisk);
    }
    if (!precomputedExtra || !currentReturns || Object.keys(currentReturns).length === 0) {
      hydrateMfApiForPlan(currentPlanCode);
    } else {
      isLoadingPlanData = false;
      updateSipOutput();
    }
    updateDirectVsRegularGap();

    const mfAiLink = document.getElementById("mf-ai-summary-link");
    if (mfAiLink) {
      mfAiLink.addEventListener("click", function () {
        try {
          const code = String(currentPlanCode || scheme.schemeCode || "");
          const activePlan = Array.isArray(scheme.plans)
            ? scheme.plans.find((p) => String(p.code || p.schemeCode) === code)
            : null;
          const deterministicMetrics = {
            latestNav: currentExtraMetrics && currentExtraMetrics.latestNav ? currentExtraMetrics.latestNav : scheme.nav,
            latestDate: currentExtraMetrics && currentExtraMetrics.latestDate ? currentExtraMetrics.latestDate : scheme.navDate,
            returnsCagrPct: currentReturns || {},
            riskRatios1Y: currentRisk || {},
            maxDrawdown3YPct: currentExtraMetrics ? currentExtraMetrics.maxDrawdownPct : null,
            rolling1Y: currentExtraMetrics ? currentExtraMetrics.rolling1Y : null,
            rolling3Y: currentExtraMetrics ? currentExtraMetrics.rolling3Y : null,
            rolling5Y: currentExtraMetrics ? currentExtraMetrics.rolling5Y : null,
            positiveMonthsPct: currentExtraMetrics ? currentExtraMetrics.positiveMonthsPct : null,
            calendarReturns: (currentExtraMetrics && Array.isArray(currentExtraMetrics.calendarReturns))
              ? currentExtraMetrics.calendarReturns
              : computeCalendarReturnsFromNavPoints(currentNavPoints),
            categoryPeerRank: computeCategoryPeerStats(scheme, currentReturns, currentRisk)
          };
          localStorage.setItem("mf_ai_ctx_" + code, JSON.stringify({
            schemeCode: code,
            schemeName: String(scheme.name || scheme.shortName || ""),
            fundHouse: scheme.fundHouse || "",
            category: scheme.category || "",
            planName: activePlan ? String(activePlan.plan || "").trim() : "",
            deterministicMetrics
          }));
          mfAiLink.href = `ai-summary.html?type=mf&code=${encodeURIComponent(code)}&name=${encodeURIComponent(scheme.name || scheme.shortName || "")}&amc=${encodeURIComponent(scheme.fundHouse || "")}&cat=${encodeURIComponent(scheme.category || "")}`;
        } catch (_) {}
      });
    }

    if (sipAmountInput) sipAmountInput.addEventListener("input", updateSipOutput);
    function computeAndRenderCustomRolling() {
      const winEl = document.getElementById("mf-roll-window");
      const fromEl = document.getElementById("mf-roll-from");
      const toEl = document.getElementById("mf-roll-to");
      const outEl = document.getElementById("mf-roll-output");
      if (!winEl || !fromEl || !toEl || !outEl) return;

      const ptsAll = Array.isArray(currentNavPoints) && currentNavPoints.length >= 20
        ? currentNavPoints.slice().sort((a, b) => a.ms - b.ms)
        : [];
      if (ptsAll.length < 20) {
        outEl.innerHTML = `<span style="color:#475569; font-weight:600;">Loading full daily NAV history...</span>`;
        if (!isLoadingPlanData) hydrateMfApiForPlan(currentPlanCode);
        return;
      }

      const minIso = fmtIsoFromMs(ptsAll[0].ms);
      const maxIso = fmtIsoFromMs(ptsAll[ptsAll.length - 1].ms);
      fromEl.min = minIso; fromEl.max = maxIso;
      toEl.min = minIso; toEl.max = maxIso;
      if (!fromEl.value) fromEl.value = minIso;
      if (!toEl.value) toEl.value = maxIso;

      const yearsWindow = parseInt(winEl.value, 10) || 3;
      const fromMs = Date.parse(`${fromEl.value}T00:00:00Z`);
      const toMs = Date.parse(`${toEl.value}T23:59:59Z`);
      if (!Number.isFinite(fromMs) || !Number.isFinite(toMs) || fromMs >= toMs) {
        outEl.innerHTML = `<span style="color:#b91c1c; font-weight:600;">Please select a valid From Date earlier than To Date.</span>`;
        return;
      }

      const pts = ptsAll.filter((pt) => pt.ms >= fromMs && pt.ms <= toMs);
      const spanYears = pts.length >= 2 ? (pts[pts.length - 1].ms - pts[0].ms) / (365.25 * 86400000) : 0;
      if (pts.length < 20 || spanYears < yearsWindow * 0.95) {
        outEl.innerHTML = `<span style="color:#b91c1c; font-weight:600;">Selected date range (${spanYears.toFixed(1)} years) is shorter than the ${yearsWindow}-year rolling window.</span>`;
        return;
      }

      const winMs = yearsWindow * 365.25 * 86400000;
      const samples = [];
      let lastSampleMs = 0;
      let startIdx = 0;
      for (let k = 0; k < pts.length; k++) {
        const endPt = pts[k];
        if (endPt.ms - pts[0].ms < winMs * 0.95) continue;
        if (lastSampleMs && endPt.ms - lastSampleMs < 25 * 86400000) continue;
        const targetStart = endPt.ms - winMs;
        while (startIdx + 1 < k && pts[startIdx + 1].ms <= targetStart) startIdx++;
        const startPt = pts[startIdx];
        const actualYears = (endPt.ms - startPt.ms) / (365.25 * 86400000);
        if (startPt.nav > 0 && actualYears >= yearsWindow * 0.9) {
          const val = yearsWindow === 1
            ? ((endPt.nav / startPt.nav) - 1) * 100
            : (Math.pow(endPt.nav / startPt.nav, 1 / actualYears) - 1) * 100;
          if (Number.isFinite(val)) {
            samples.push({ val, startMs: startPt.ms, endMs: endPt.ms });
            lastSampleMs = endPt.ms;
          }
        }
      }

      if (samples.length < 1) {
        outEl.innerHTML = `<span style="color:#b91c1c; font-weight:600;">Not enough overlapping ${yearsWindow}-year windows in this range.</span>`;
        return;
      }

      const sortedVals = samples.map((s) => s.val).sort((a, b) => a - b);
      const avg = sortedVals.reduce((a, b) => a + b, 0) / sortedVals.length;
      const mid = Math.floor(sortedVals.length / 2);
      const median = sortedVals.length % 2 === 0 ? (sortedVals[mid - 1] + sortedVals[mid]) / 2 : sortedVals[mid];
      const minObj = samples.reduce((a, b) => (b.val < a.val ? b : a));
      const maxObj = samples.reduce((a, b) => (b.val > a.val ? b : a));
      const pctOf = (pred) => Math.round((samples.filter(pred).length / samples.length) * 100);
      const suffix = yearsWindow === 1 ? "%" : "% p.a.";

      outEl.innerHTML = `
        <div style="display:grid; grid-template-columns:repeat(auto-fit, minmax(140px, 1fr)); gap:10px; margin-bottom:10px;">
          <div style="background:#ffffff; border:1px solid #e2e8f0; border-radius:8px; padding:10px 12px;"><span style="display:block; font-size:0.74rem; color:#64748b; font-weight:600; text-transform:uppercase;">Average</span><strong style="font-size:1.15rem; color:${avg >= 0 ? "#16a34a" : "#dc2626"};">${avg >= 0 ? "+" : ""}${avg.toFixed(2)}${suffix}</strong></div>
          <div style="background:#ffffff; border:1px solid #e2e8f0; border-radius:8px; padding:10px 12px;"><span style="display:block; font-size:0.74rem; color:#64748b; font-weight:600; text-transform:uppercase;">Median</span><strong style="font-size:1.15rem; color:${median >= 0 ? "#16a34a" : "#dc2626"};">${median >= 0 ? "+" : ""}${median.toFixed(2)}${suffix}</strong></div>
          <div style="background:#ffffff; border:1px solid #e2e8f0; border-radius:8px; padding:10px 12px;"><span style="display:block; font-size:0.74rem; color:#64748b; font-weight:600; text-transform:uppercase;">Best Window</span><strong style="font-size:1.15rem; color:#16a34a;">${maxObj.val >= 0 ? "+" : ""}${maxObj.val.toFixed(2)}${suffix}</strong><span style="display:block; font-size:0.72rem; color:#64748b; margin-top:2px;">${fmtShortDateFromMs(maxObj.startMs)} - ${fmtShortDateFromMs(maxObj.endMs)}</span></div>
          <div style="background:#ffffff; border:1px solid #e2e8f0; border-radius:8px; padding:10px 12px;"><span style="display:block; font-size:0.74rem; color:#64748b; font-weight:600; text-transform:uppercase;">Worst Window</span><strong style="font-size:1.15rem; color:${minObj.val >= 0 ? "#16a34a" : "#dc2626"};">${minObj.val >= 0 ? "+" : ""}${minObj.val.toFixed(2)}${suffix}</strong><span style="display:block; font-size:0.72rem; color:#64748b; margin-top:2px;">${fmtShortDateFromMs(minObj.startMs)} - ${fmtShortDateFromMs(minObj.endMs)}</span></div>
        </div>
        <div style="font-size:0.84rem; color:#334155; font-weight:600;">
          Windows Analyzed: ${samples.length} &bull; Positive (&gt;0%): ${pctOf((s) => s.val > 0)}% &bull; &ge;10%: ${pctOf((s) => s.val >= 10)}% &bull; &ge;12%: ${pctOf((s) => s.val >= 12)}% &bull; &ge;15%: ${pctOf((s) => s.val >= 15)}%
        </div>
      `;
    }

    const customCalcBtn = document.getElementById("mf-custom-calc-btn");
    if (customCalcBtn) {
      customCalcBtn.addEventListener("click", () => computeAndRenderCustomReturn(false));
    }
    if (periodCombo) {
      periodCombo.addEventListener("change", () => {
        if (periodCombo.value === "custom") computeAndRenderCustomReturn(true);
      });
    }
    const rollCalcBtn = document.getElementById("mf-roll-calc-btn");
    const rollWinSel = document.getElementById("mf-roll-window");
    if (rollCalcBtn) rollCalcBtn.addEventListener("click", computeAndRenderCustomRolling);
    if (rollWinSel) rollWinSel.addEventListener("change", computeAndRenderCustomRolling);
    upgradeSelectToDealsCombo("mf-plan-combo");
    upgradeSelectToDealsCombo("mf-period-combo");
    upgradeSelectToDealsCombo("mf-sip-years");
    upgradeSelectToDealsCombo("mf-roll-window");
    if (sipYearsSelect) sipYearsSelect.addEventListener("change", updateSipOutput);

    const mfWatchBtn = document.getElementById("btn-mf-watchlist");
    if (mfWatchBtn) {
      const syncMfWatchBtn = () => {
        const watched = typeof StocksAuth !== "undefined" && typeof StocksAuth.isMfWatched === "function" && StocksAuth.isMfWatched(scheme.schemeCode);
        mfWatchBtn.setAttribute("aria-pressed", watched ? "true" : "false");
        mfWatchBtn.textContent = watched ? "Watching (In Watchlist)" : "Add to Watchlist";
        mfWatchBtn.style.background = watched ? "#eff6ff" : "#ffffff";
        mfWatchBtn.style.color = watched ? "#1d4ed8" : "#0f172a";
        mfWatchBtn.style.borderColor = watched ? "#93c5fd" : "#cbd5e1";
      };
      syncMfWatchBtn();
      mfWatchBtn.addEventListener("click", () => {
        if (typeof StocksAuth !== "undefined" && typeof StocksAuth.toggleMfWatchlist === "function") {
          StocksAuth.toggleMfWatchlist(scheme);
          syncMfWatchBtn();
        }
      });
      window.addEventListener("stocks360:watchlist", syncMfWatchBtn);
    }

    const compareFilter = document.getElementById("mf-compare-filter");
    const compareCount = document.getElementById("mf-compare-count");
    const compareSelect = document.getElementById("mf-compare-select");
    const compareOutput = document.getElementById("mf-compare-output");

    function populateCompareOptions(filterText) {
      if (!compareSelect) return;
      const prevVal = compareSelect.value;
      const tokens = normalizeSearchText(filterText).split(" ").filter(Boolean);
      const candidates = allFunds
        .filter((f) => {
          if (String(f.schemeCode) === String(scheme.schemeCode)) return false;
          if (tokens.length === 0) return true;
          const blob = f._lcBlob || normalizeSearchText(`${f.name || ""} ${f.shortName || ""} ${f.category || ""} ${f.fundHouse || ""} ${f.schemeCode || ""}`);
          return tokens.every((t) => blob.includes(t));
        })
        .sort((a, b) => {
          const aSame = a.category === scheme.category ? 0 : 1;
          const bSame = b.category === scheme.category ? 0 : 1;
          if (aSame !== bSame) return aSame - bSame;
          return (a.shortName || a.name).localeCompare(b.shortName || b.name);
        });

      const limit = tokens.length > 0 ? 250 : 200;
      const shown = candidates.slice(0, limit);
      compareSelect.innerHTML =
        `<option value="">Choose a scheme to compare (${shown.length}${candidates.length > limit ? ` of ${candidates.length}` : ""} shown)...</option>` +
        shown
          .map((f) => `<option value="${escapeHtml(f.schemeCode)}">${escapeHtml(f.name || f.shortName)} (${escapeHtml(f.category || "")})</option>`)
          .join("");
      if (prevVal && shown.some((f) => String(f.schemeCode) === String(prevVal))) {
        compareSelect.value = prevVal;
      }
      if (compareCount) {
        compareCount.textContent = tokens.length > 0
          ? `(${candidates.length} matching)`
          : `(Same-category peers first; type above to search all ${(allFunds.length - 1).toLocaleString("en-IN")})`;
      }
    }

    populateCompareOptions("");
    if (compareFilter) {
      compareFilter.addEventListener("input", function () {
        populateCompareOptions(this.value);
      });
    }

    if (compareSelect && compareOutput) {
      compareSelect.addEventListener("change", async function () {
        const peerCode = this.value;
        if (!peerCode) {
          compareOutput.textContent = "Select a mutual fund above to view a side-by-side comparison of returns, risk ratios, and drawdown.";
          return;
        }
        const peer = allFunds.find((f) => String(f.schemeCode) === String(peerCode));
        if (!peer) return;
        compareOutput.textContent = `Loading comparison data for ${peer.shortName || peer.name}...`;
        const [baseRes, peerRes] = await Promise.all([
          (currentExtraMetrics && currentReturns && currentRisk) ? Promise.resolve(currentExtraMetrics) : fetchAndComputeMfApiMetrics(currentPlanCode),
          (peer.returns && peer.riskRatios && typeof peer.maxDrawdownPct === "number") ? Promise.resolve(peer) : fetchAndComputeMfApiMetrics(peer.schemeCode)
        ]);
        if (!activeScheme || activeScheme.schemeCode !== scheme.schemeCode) return;

        const bRet = (baseRes && baseRes.returns && Object.keys(baseRes.returns).length > 0 ? baseRes.returns : null) || currentReturns || {};
        const pRet = (peerRes && peerRes.returns && Object.keys(peerRes.returns).length > 0 ? peerRes.returns : null) || peer.returns || {};
        const bRisk = (baseRes && baseRes.riskRatios) || currentRisk || {};
        const pRisk = (peerRes && peerRes.riskRatios) || peer.riskRatios || {};
        const bMdd = baseRes && typeof baseRes.maxDrawdownPct === "number" ? baseRes.maxDrawdownPct : (typeof scheme.maxDrawdownPct === "number" ? scheme.maxDrawdownPct : null);
        const pMdd = peerRes && typeof peerRes.maxDrawdownPct === "number" ? peerRes.maxDrawdownPct : (typeof peer.maxDrawdownPct === "number" ? peer.maxDrawdownPct : null);
        const bRoll3 = (baseRes && baseRes.rolling3Y) || scheme.rolling3Y || null;
        const pRoll3 = (peerRes && peerRes.rolling3Y) || peer.rolling3Y || null;
        const fmtPct = (v, suffix = "%") => (v !== undefined && v !== null ? `${v > 0 ? "+" : ""}${v}${suffix}` : "--");
        const fmtNum = (v) => (v !== undefined && v !== null ? `${v}` : "--");
        const rows = [
          ["Category", escapeHtml(scheme.category || "--"), escapeHtml(peer.category || "--")],
          ["Latest NAV", `Rs ${Number((baseRes && baseRes.latestNav) || scheme.nav || 0).toFixed(2)}`, `Rs ${Number((peerRes && peerRes.latestNav) || peer.nav || 0).toFixed(2)}`],
          ["1Y Return", fmtPct(bRet["1Y"]), fmtPct(pRet["1Y"])],
          ["3Y CAGR", fmtPct(bRet["3Y"], "% p.a."), fmtPct(pRet["3Y"], "% p.a.")],
          ["5Y CAGR", fmtPct(bRet["5Y"], "% p.a."), fmtPct(pRet["5Y"], "% p.a.")],
          ["Max Drawdown (3Y)", bMdd !== null ? `${bMdd}%` : "--", pMdd !== null ? `${pMdd}%` : "--"],
          ["Sharpe Ratio", fmtNum(bRisk.sharpe), fmtNum(pRisk.sharpe)],
          ["Sortino Ratio", fmtNum(bRisk.sortino), fmtNum(pRisk.sortino)],
          ["3Y Rolling Avg", bRoll3 ? `${bRoll3.avg}% p.a.` : "--", pRoll3 ? `${pRoll3.avg}% p.a.` : "--"]
        ];

        compareOutput.innerHTML = `
          <div style="overflow-x:auto; border:1px solid #e2e8f0; border-radius:8px;">
            <table id="mf-compare-table" tabindex="-1" aria-label="Side-by-side mutual fund comparison" style="width:100%; border-collapse:collapse; font-size:0.86rem; min-width:520px;">
              <thead>
                <tr style="background:#f8fafc; border-bottom:1px solid #e2e8f0; color:#475569; font-size:0.75rem; text-transform:uppercase;">
                  <th scope="col" style="padding:10px 12px; text-align:left;">Metric</th>
                  <th scope="col" style="padding:10px 12px; text-align:right;">${escapeHtml(scheme.shortName || scheme.name)}</th>
                  <th scope="col" style="padding:10px 12px; text-align:right;">${escapeHtml(peer.shortName || peer.name)}</th>
                </tr>
              </thead>
              <tbody>
                ${rows.map(([label, v1, v2], idx) => `
                  <tr style="background:${idx % 2 === 0 ? "#ffffff" : "#f8fafc"}; border-bottom:1px solid #f1f5f9;">
                    <th scope="row" style="padding:9px 12px; text-align:left; font-weight:700; color:#334155;">${label}</th>
                    <td style="padding:9px 12px; text-align:right; font-weight:700; color:#0f172a;">${v1}</td>
                    <td style="padding:9px 12px; text-align:right; font-weight:700; color:#0f172a;">${v2}</td>
                  </tr>
                `).join("")}
              </tbody>
            </table>
          </div>
        `;
        const compareTable = document.getElementById("mf-compare-table");
        if (compareTable) scrollToElementHeading(compareTable);
        const srEl = document.getElementById("mf-sr-status");
        if (srEl) srEl.textContent = `Comparison table loaded for ${peer.shortName || peer.name}.`;
      });
    }

    if (planCombo) {
      planCombo.addEventListener("change", function () {
        const selectedPlan = plans[parseInt(this.value, 10)];
        if (!selectedPlan) return;
        currentPlanCode = String(selectedPlan.code);
        activePlanCode = currentPlanCode;

        const navValEl = document.getElementById("mf-live-nav-val");
        const navChgEl = document.getElementById("mf-live-nav-change");
        const navDateEl = document.getElementById("mf-live-nav-date");
        const codeEl = document.getElementById("mf-live-scheme-code");
        const titleEl = document.getElementById("mf-live-scheme-title");
        if (navValEl) navValEl.textContent = `₹ ${Number(selectedPlan.nav).toFixed(4)}`;
        if (navChgEl) navChgEl.innerHTML = fmtNavChangeHtml(selectedPlan, false);
        if (navDateEl) navDateEl.textContent = `NAV (${selectedPlan.date || "Latest"})`;
        if (codeEl) codeEl.textContent = selectedPlan.code;
        if (titleEl) titleEl.textContent = `${scheme.shortName || scheme.name} - ${selectedPlan.plan}`;

        currentReturns = null;
        currentRisk = null;
        updatePeriodComboOutput(periodCombo ? periodCombo.value : "3Y", true);
        if (riskGrid) riskGrid.innerHTML = buildRiskCardsHtml(null, true);
        hydrateMfApiForPlan(currentPlanCode);
      });
    }

    if (periodCombo) {
      periodCombo.addEventListener("change", function () {
        updatePeriodComboOutput(this.value, !currentReturns);
      });
    }

    const backSearchBtn = document.getElementById("mf-back-to-search-btn");
    if (backSearchBtn) {
      backSearchBtn.addEventListener("click", function (e) {
        e.preventDefault();
        closeSchemeOverview();
      });
    }

    // Connect WAI-ARIA Accessible Tabbed UI for Mutual Fund Scheme Overview
    (function initMfTabs() {
      const tabNav = document.getElementById("mf-section-tabs");
      if (!tabNav || typeof tabNav.querySelectorAll !== "function") return;
      const tabTrack = tabNav.querySelector ? tabNav.querySelector(".company-tabs-track") : null;
      const tabBtns = Array.prototype.slice.call(tabNav.querySelectorAll('.company-tab-btn[role="tab"]'));
      if (tabBtns.length === 0) return;

      const validKeys = new Set(tabBtns.map((b) => b.getAttribute("data-tab")));

      function activateMfTab(tabKey, options) {
        if (!tabKey || !validKeys.has(tabKey)) return;
        const opts = options || {};
        let activeBtn = null;

        for (let i = 0; i < tabBtns.length; i++) {
          const btn = tabBtns[i];
          const key = btn.getAttribute("data-tab");
          const isMatch = key === tabKey;
          if (btn.classList) {
            btn.classList.toggle("active", isMatch);
          }
          btn.setAttribute("aria-selected", isMatch ? "true" : "false");
          btn.setAttribute("tabindex", isMatch ? "0" : "-1");

          const panelId = btn.getAttribute("aria-controls");
          const panelEl = panelId ? document.getElementById(panelId) : null;
          if (panelEl) {
            panelEl.hidden = !isMatch;
            if (isMatch) {
              if (typeof panelEl.removeAttribute === "function") panelEl.removeAttribute("hidden");
            } else {
              if (typeof panelEl.setAttribute === "function") panelEl.setAttribute("hidden", "");
            }
          }

          if (isMatch) activeBtn = btn;
        }

        if (activeBtn && opts.moveFocus && typeof activeBtn.focus === "function") {
          activeBtn.focus();
        }

        if (activeBtn && tabTrack && typeof tabTrack.scrollTo === "function" && tabTrack.scrollWidth > tabTrack.clientWidth) {
          const desiredLeft = activeBtn.offsetLeft - (tabTrack.clientWidth / 2) + (activeBtn.offsetWidth / 2);
          try {
            tabTrack.scrollTo({ left: Math.max(0, desiredLeft), behavior: "smooth" });
          } catch (_) {
            tabTrack.scrollLeft = Math.max(0, desiredLeft);
          }
        }

        if (opts.updateHash !== false && typeof history !== "undefined" && typeof history.replaceState === "function" && typeof window !== "undefined" && window.location) {
          try {
            const nextUrl = window.location.pathname + window.location.search + "#" + encodeURIComponent(tabKey);
            history.replaceState(history.state, "", nextUrl);
          } catch (_) {}
        }
      }

      tabBtns.forEach((btn, idx) => {
        btn.addEventListener("click", (e) => {
          e.preventDefault();
          const key = btn.getAttribute("data-tab");
          if (key) activateMfTab(key, { moveFocus: false, updateHash: true });
        });

        btn.addEventListener("keydown", (e) => {
          if (e.altKey || e.ctrlKey || e.metaKey) return;
          let nextIdx = -1;
          if (e.key === "ArrowRight") {
            nextIdx = (idx + 1) % tabBtns.length;
          } else if (e.key === "ArrowLeft") {
            nextIdx = (idx - 1 + tabBtns.length) % tabBtns.length;
          } else if (e.key === "Home") {
            nextIdx = 0;
          } else if (e.key === "End") {
            nextIdx = tabBtns.length - 1;
          } else if (e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            const key = btn.getAttribute("data-tab");
            if (key) activateMfTab(key, { moveFocus: false, updateHash: true });
            return;
          }

          if (nextIdx >= 0 && tabBtns[nextIdx]) {
            e.preventDefault();
            const nextKey = tabBtns[nextIdx].getAttribute("data-tab");
            if (nextKey) activateMfTab(nextKey, { moveFocus: true, updateHash: true });
          }
        });
      });

      let initialTab = "overview";
      if (typeof window !== "undefined" && window.location && window.location.hash) {
        const rawHash = decodeURIComponent(window.location.hash.replace(/^#/, "")).replace(/^mf-(?:sec-|panel-)?/, "").toLowerCase();
        if (validKeys.has(rawHash)) {
          initialTab = rawHash;
        }
      }
      activateMfTab(initialTab, { moveFocus: false, updateHash: false });
    })();
  }

  function closeSchemeOverview() {
    const overviewSection = document.getElementById("mf-scheme-overview-section");
    const amcSection = document.getElementById("mf-amc-results-section");
    const searchInput = document.getElementById("mf-search");
    const listEl = document.getElementById("mf-search-suggestions");
    if (overviewSection) {
      overviewSection.hidden = true;
      overviewSection.innerHTML = "";
    }
    activeScheme = null;
    activePlanCode = null;
    currentSuggestions = [];
    activeSuggestionIndex = -1;
    if (listEl) {
      listEl.hidden = true;
      listEl.innerHTML = "";
    }
    renderQuickPills();
    if (amcSection && amcSection.innerHTML.trim() !== "" && !amcSection.hidden) {
      const amcHeading = amcSection.querySelector("h2") || amcSection;
      scrollToElementHeading(amcHeading);
    } else {
      setMfSearchSectionVisible(true);
      window.scrollTo({ top: 0, behavior: "smooth" });
      if (searchInput) {
        searchInput.value = "";
        searchInput.setAttribute("aria-expanded", "false");
        try {
          searchInput.focus({ preventScroll: true });
        } catch (_) {
          searchInput.focus();
        }
      }
    }
    try {
      history.pushState({}, "", "mutual-funds.html");
    } catch (_) {}
  }

  function closeAmcView() {
    const amcSection = document.getElementById("mf-amc-results-section");
    const searchInput = document.getElementById("mf-search");
    const listEl = document.getElementById("mf-search-suggestions");
    if (amcSection) {
      amcSection.hidden = true;
      amcSection.innerHTML = "";
    }
    activeAmc = null;
    currentSuggestions = [];
    activeSuggestionIndex = -1;
    setMfSearchSectionVisible(true);
    if (listEl) {
      listEl.hidden = true;
      listEl.innerHTML = "";
    }
    window.scrollTo({ top: 0, behavior: "smooth" });
    if (searchInput) {
      searchInput.value = "";
      searchInput.setAttribute("aria-expanded", "false");
      try {
        searchInput.focus({ preventScroll: true });
      } catch (_) {
        searchInput.focus();
      }
    }
    try {
      history.pushState({}, "", "mutual-funds.html");
    } catch (_) {}
  }

  let cachedAmcList = null;

  function normalizeSearchText(str) {
    return String(str || "")
      .toLowerCase()
      .replace(/[^a-z0-9\s]+/g, " ")
      .replace(/\s+/g, " ")
      .trim();
  }

  function tokensMatchInOrder(haystack, tokens) {
    let pos = 0;
    for (let i = 0; i < tokens.length; i++) {
      const idx = haystack.indexOf(tokens[i], pos);
      if (idx === -1) return false;
      pos = idx + tokens[i].length;
    }
    return true;
  }

  function buildSuggestions(query) {
    const qRaw = String(query || "").trim().toLowerCase();
    const qNorm = normalizeSearchText(qRaw);
    if (!qNorm) return [];
    const tokens = qNorm.split(" ").filter(Boolean);
    if (tokens.length === 0) return [];

    const scored = [];
    if (!cachedAmcList) {
      cachedAmcList = getAmcList().map((a) => ({
        ...a,
        _lcHouse: normalizeSearchText(a.fundHouse),
        _lcShort: normalizeSearchText(a.amcShort)
      }));
    }

    for (let i = 0; i < cachedAmcList.length; i++) {
      const a = cachedAmcList[i];
      const amcText = `${a._lcHouse} ${a._lcShort}`;
      if (tokens.every((t) => amcText.includes(t))) {
        let score = tokens.length === 1 ? 180 : 60;
        if (a._lcShort === qNorm || a._lcHouse === qNorm) score += 160;
        else if (a._lcShort.startsWith(qNorm) || a._lcHouse.startsWith(qNorm)) score += 90;
        scored.push({
          score,
          item: {
            type: "amc",
            title: `${a.fundHouse}`,
            subtitle: `View all ${a.schemes.length} schemes maintained by ${a.amcShort}`,
            amcName: a.fundHouse
          }
        });
      }
    }

    for (let i = 0; i < allFunds.length; i++) {
      const f = allFunds[i];
      if (!f._lcName) {
        const planCodes = Array.isArray(f.plans) ? f.plans.map((pl) => pl.code).join(" ") : "";
        f._lcName = normalizeSearchText(`${f.name || ""} ${f.shortName || ""}`);
        f._lcBlob = normalizeSearchText(`${f.name || ""} ${f.shortName || ""} ${f.category || ""} ${f.fundHouse || ""} ${f.schemeCode || ""} ${planCodes}`);
      }
      if (!tokens.every((t) => f._lcBlob.includes(t))) continue;

      let score = 50;
      const allInName = tokens.every((t) => f._lcName.includes(t));
      if (f._lcName.includes(qNorm)) score += 200;
      else if (allInName) score += 120;
      if (f._lcName.startsWith(tokens[0])) score += 50;
      if (allInName && tokensMatchInOrder(f._lcName, tokens)) score += 40;
      if (/direct/i.test(f.name || "") && /growth/i.test(f.name || "")) score += 15;
      if (f.isTopQuickPill) score += 10;
      // Slight preference for concise canonical index/flagship names over long thematic variants
      score -= Math.min(25, Math.floor((f.name || "").length / 6));

      scored.push({
        score,
        item: {
          type: "scheme",
          title: f.name,
          subtitle: `${f.fundHouse} • ${f.category} • NAV: ₹${Number(f.nav).toFixed(2)}`,
          schemeCode: f.schemeCode
        }
      });
    }

    scored.sort((a, b) => {
      if (b.score !== a.score) return b.score - a.score;
      return String(a.item.title).localeCompare(String(b.item.title));
    });

    return scored.slice(0, 15).map((entry) => entry.item);
  }

  function renderSuggestionsDropdown() {
    const listEl = document.getElementById("mf-search-suggestions");
    const inputEl = document.getElementById("mf-search");
    const srEl = document.getElementById("mf-sr-status");
    if (!listEl || !inputEl) return;

    const hasQuery = Boolean(inputEl.value && inputEl.value.trim().length > 0);
    if (currentSuggestions.length === 0) {
      if (hasQuery) {
        listEl.hidden = false;
        inputEl.setAttribute("aria-expanded", "true");
        inputEl.setAttribute("aria-activedescendant", "");
        listEl.innerHTML = `<li role="status" style="padding:12px 14px; color:#64748b; font-size:0.88rem;">No matching AMC or mutual fund found for "${escapeHtml(inputEl.value.trim())}". Try fewer keywords (e.g. UTI Nifty 50).</li>`;
        if (srEl) srEl.textContent = "No matching AMC or mutual fund found.";
      } else {
        listEl.hidden = true;
        inputEl.setAttribute("aria-expanded", "false");
        inputEl.setAttribute("aria-activedescendant", "");
        if (srEl) srEl.textContent = "";
      }
      return;
    }

    listEl.hidden = false;
    inputEl.setAttribute("aria-expanded", "true");
    inputEl.setAttribute(
      "aria-activedescendant",
      activeSuggestionIndex >= 0 ? `mf-sug-item-${activeSuggestionIndex}` : ""
    );
    if (srEl) {
      srEl.textContent = `${currentSuggestions.length} suggestion${currentSuggestions.length === 1 ? "" : "s"} available. Use Up and Down arrows to select.`;
    }

    listEl.innerHTML = currentSuggestions
      .map((item, idx) => {
        const isActive = idx === activeSuggestionIndex;
        const badge = item.type === "amc" ? "AMC" : "Fund";
        return `
        <li
          id="mf-sug-item-${idx}"
          role="option"
          aria-selected="${isActive ? "true" : "false"}"
          class="mf-suggestion-row"
          data-idx="${idx}"
          style="padding:10px 14px; cursor:pointer; border-bottom:1px solid #f1f5f9; background:${isActive ? "#eff6ff" : "#ffffff"}; display:flex; justify-content:space-between; align-items:center; gap:10px;"
        >
          <div>
            <div style="font-size:0.92rem; font-weight:700; color:#0f172a;">${escapeHtml(item.title)}</div>
            <div style="font-size:0.78rem; color:#64748b; margin-top:2px;">${escapeHtml(item.subtitle)}</div>
          </div>
          <span style="font-size:0.72rem; font-weight:700; padding:3px 8px; border-radius:6px; background:#f1f5f9; color:#334155; white-space:nowrap;">
            ${badge}
          </span>
        </li>
      `;
      })
      .join("");

    if (activeSuggestionIndex >= 0) {
      const activeRow = document.getElementById(`mf-sug-item-${activeSuggestionIndex}`);
      if (activeRow && typeof activeRow.scrollIntoView === "function") {
        activeRow.scrollIntoView({ block: "nearest" });
      }
    }
  }

  function scrollToElementHeading(el) {
    if (!el) return;
    const fn = () => {
      if (typeof el.scrollIntoView === "function") {
        el.scrollIntoView({ behavior: "smooth", block: "start" });
      }
      if (typeof el.setAttribute === "function" && !el.hasAttribute("tabindex")) {
        el.setAttribute("tabindex", "-1");
      }
      if (typeof el.focus === "function") {
        try {
          el.focus({ preventScroll: true });
        } catch (_) {
          el.focus();
        }
      }
    };
    if (typeof requestAnimationFrame === "function") {
      requestAnimationFrame(fn);
    } else {
      fn();
    }
  }

  function selectSuggestion(item) {
    const listEl = document.getElementById("mf-search-suggestions");
    const inputEl = document.getElementById("mf-search");
    const srEl = document.getElementById("mf-sr-status");
    if (listEl) listEl.hidden = true;
    if (inputEl) {
      inputEl.setAttribute("aria-expanded", "false");
      inputEl.setAttribute("aria-activedescendant", "");
    }
    if (srEl && item) {
      srEl.textContent = `Loaded ${item.title || item.amcName || "selection"}.`;
    }
    currentSuggestions = [];
    activeSuggestionIndex = -1;

    if (!item) return;

    if (item.type === "amc") {
      if (inputEl) {
        inputEl.value = "";
        if (typeof inputEl.blur === "function") inputEl.blur();
      }
      renderAmcSchemesView(item.amcName);
      const amcSec = document.getElementById("mf-amc-results-section");
      const amcHeading = amcSec ? (amcSec.querySelector("h2") || amcSec) : null;
      scrollToElementHeading(amcHeading);
    } else if (item.type === "scheme") {
      const found = allFunds.find((f) => f.schemeCode === item.schemeCode);
      if (found) {
        if (inputEl) {
          inputEl.value = "";
          if (typeof inputEl.blur === "function") inputEl.blur();
        }
        const amcSec = document.getElementById("mf-amc-results-section");
        if (amcSec) amcSec.hidden = true;
        renderSchemeOverview(found);
        const headingEl = document.getElementById("mf-live-scheme-title") || document.getElementById("mf-scheme-overview-section");
        scrollToElementHeading(headingEl);
      }
    }
  }

  function executeFreeTextSearch(rawQuery) {
    const q = String(rawQuery || "").trim();
    if (!q) return;

    const suggestions = buildSuggestions(q);
    if (suggestions.length > 0) {
      selectSuggestion(suggestions[0]);
    }
  }

  function bindEvents() {
    const input = document.getElementById("mf-search");
    const searchBtn = document.getElementById("mf-search-btn");
    const suggestionsEl = document.getElementById("mf-search-suggestions");

    if (input) {
      input.addEventListener("input", function () {
        currentSuggestions = buildSuggestions(this.value);
        activeSuggestionIndex = currentSuggestions.length > 0 ? 0 : -1;
        renderSuggestionsDropdown();
      });

      input.addEventListener("keydown", function (e) {
        if (e.key === "ArrowDown") {
          if (currentSuggestions.length === 0) {
            currentSuggestions = buildSuggestions(this.value);
          }
          if (currentSuggestions.length > 0) {
            e.preventDefault();
            activeSuggestionIndex = (activeSuggestionIndex + 1) % currentSuggestions.length;
            renderSuggestionsDropdown();
          }
        } else if (e.key === "ArrowUp") {
          if (currentSuggestions.length > 0) {
            e.preventDefault();
            activeSuggestionIndex = (activeSuggestionIndex - 1 + currentSuggestions.length) % currentSuggestions.length;
            renderSuggestionsDropdown();
          }
        } else if (e.key === "Enter") {
          e.preventDefault();
          if (suggestionsEl && !suggestionsEl.hidden && activeSuggestionIndex >= 0 && currentSuggestions[activeSuggestionIndex]) {
            selectSuggestion(currentSuggestions[activeSuggestionIndex]);
          } else {
            executeFreeTextSearch(this.value);
          }
        } else if (e.key === "Escape") {
          if (suggestionsEl) suggestionsEl.hidden = true;
          input.setAttribute("aria-expanded", "false");
        }
      });
    }

    if (searchBtn && input) {
      searchBtn.addEventListener("click", function () {
        if (suggestionsEl) suggestionsEl.hidden = true;
        executeFreeTextSearch(input.value);
      });
    }

    if (suggestionsEl) {
      suggestionsEl.addEventListener("click", function (e) {
        const li = e.target.closest(".mf-suggestion-row");
        if (!li) return;
        const idx = parseInt(li.getAttribute("data-idx"), 10);
        if (!isNaN(idx) && currentSuggestions[idx]) {
          selectSuggestion(currentSuggestions[idx]);
        }
      });
    }

    document.addEventListener("click", function (e) {
      if (suggestionsEl && !suggestionsEl.hidden) {
        if (!e.target.closest("#mf-search") && !e.target.closest("#mf-search-suggestions")) {
          suggestionsEl.hidden = true;
          if (input) input.setAttribute("aria-expanded", "false");
        }
      }

      const ratioBtn = e.target.closest(".ratio-info-toggle-btn");
      if (ratioBtn && e.target.closest("#mf-scheme-overview-section")) {
        e.preventDefault();
        const box = ratioBtn.nextElementSibling;
        if (box && box.classList.contains("ratio-info-box")) {
          const isHidden = box.hasAttribute("hidden");
          if (isHidden) {
            box.removeAttribute("hidden");
            ratioBtn.setAttribute("aria-expanded", "true");
            announceA11y(box.textContent);
          } else {
            box.setAttribute("hidden", "");
            ratioBtn.setAttribute("aria-expanded", "false");
          }
        }
        return;
      }

      const quickSchemeBtn = e.target.closest(".mf-quick-scheme-btn");
      if (quickSchemeBtn) {
        e.preventDefault();
        const code = quickSchemeBtn.getAttribute("data-code");
        const found = allFunds.find((f) => f.schemeCode === code);
        if (found) {
          if (suggestionsEl) suggestionsEl.hidden = true;
          const amcSec = document.getElementById("mf-amc-results-section");
          if (amcSec) amcSec.hidden = true;
          if (input) {
            input.value = "";
            input.setAttribute("aria-expanded", "false");
            if (typeof input.blur === "function") input.blur();
          }
          renderSchemeOverview(found);
          const headingEl = document.getElementById("mf-live-scheme-title") || document.getElementById("mf-scheme-overview-section");
          scrollToElementHeading(headingEl);
        }
        return;
      }

      const schemeRow = e.target.closest(".mf-amc-scheme-row");
      if (schemeRow) {
        const code = schemeRow.getAttribute("data-code");
        const found = allFunds.find((f) => f.schemeCode === code);
        if (found) {
          if (suggestionsEl) suggestionsEl.hidden = true;
          const amcSec = document.getElementById("mf-amc-results-section");
          if (amcSec) amcSec.hidden = true;
          if (input && typeof input.blur === "function") input.blur();
          renderSchemeOverview(found);
          const headingEl = document.getElementById("mf-live-scheme-title") || document.getElementById("mf-scheme-overview-section");
          scrollToElementHeading(headingEl);
        }
      }
    });

    document.addEventListener("keydown", function (e) {
      if (e.key !== "Enter" && e.key !== " ") return;
      const schemeRow = e.target.closest(".mf-amc-scheme-row");
      if (schemeRow) {
        e.preventDefault();
        const code = schemeRow.getAttribute("data-code");
        const found = allFunds.find((f) => f.schemeCode === code);
        if (found) {
          if (suggestionsEl) suggestionsEl.hidden = true;
          const amcSec = document.getElementById("mf-amc-results-section");
          if (amcSec) amcSec.hidden = true;
          if (input && typeof input.blur === "function") input.blur();
          renderSchemeOverview(found);
          const headingEl = document.getElementById("mf-live-scheme-title") || document.getElementById("mf-scheme-overview-section");
          scrollToElementHeading(headingEl);
        }
      }
    });

    document.addEventListener("keydown", function (e) {
      if (e.key === "Escape" || e.key === "Esc") {
        const openBox = document.querySelector(".ratio-info-box:not([hidden])");
        if (openBox) {
          openBox.setAttribute("hidden", "");
          const toggleBtn = openBox.previousElementSibling;
          if (toggleBtn && toggleBtn.classList.contains("ratio-info-toggle-btn")) {
            toggleBtn.setAttribute("aria-expanded", "false");
            toggleBtn.focus();
          }
          return;
        }

        if (suggestionsEl && !suggestionsEl.hidden) {
          suggestionsEl.hidden = true;
          if (input) input.setAttribute("aria-expanded", "false");
          return;
        }

        const overviewEl = document.getElementById("mf-scheme-overview-section");
        if (overviewEl && !overviewEl.hidden && overviewEl.innerHTML.trim() !== "") {
          closeSchemeOverview();
          return;
        }

        const amcEl = document.getElementById("mf-amc-results-section");
        if (amcEl && !amcEl.hidden && amcEl.innerHTML.trim() !== "") {
          closeAmcView();
          return;
        }
      }
    });

    window.addEventListener("popstate", function () {
      const p = new URLSearchParams(window.location.search);
      const schemeParam = p.get("scheme");
      const amcParam = p.get("amc");

      if (schemeParam) {
        const found = allFunds.find(
          (f) => String(f.schemeCode) === String(schemeParam) ||
                 f.name.toLowerCase() === schemeParam.toLowerCase() ||
                 f.shortName.toLowerCase() === schemeParam.toLowerCase()
        );
        if (found) renderSchemeOverview(found);
      } else if (amcParam) {
        renderAmcSchemesView(amcParam);
      } else {
        const overviewSection = document.getElementById("mf-scheme-overview-section");
        if (overviewSection) {
          overviewSection.hidden = true;
          overviewSection.innerHTML = "";
        }
        const amcSection = document.getElementById("mf-amc-results-section");
        if (amcSection) {
          amcSection.hidden = true;
          amcSection.innerHTML = "";
        }
        if (input) input.value = "";
      }
    });
  }

  function init() {
    bindEvents();

    fetch(`data/mutual-funds/top-mutual-funds.json?t=${Date.now()}`, { cache: "no-store" })
      .then((res) => (res.ok ? res.json() : Promise.reject()))
      .then((data) => {
        allFunds = data.funds || [];
        renderQuickPills();
        renderCategoryPills();

        const params = new URLSearchParams(window.location.search);
        const amcParam = params.get("amc");
        const schemeParam = params.get("scheme");
        if (amcParam) {
          renderAmcSchemesView(amcParam);
        } else if (schemeParam) {
          const found = allFunds.find(
            (f) => String(f.schemeCode) === String(schemeParam) ||
                   (Array.isArray(f.plans) && f.plans.some((p) => String(p.schemeCode) === String(schemeParam))) ||
                   String(f.name || "").toLowerCase() === schemeParam.toLowerCase() ||
                   String(f.shortName || "").toLowerCase() === schemeParam.toLowerCase()
          );
          if (found) {
            const input = document.getElementById("mf-search");
            if (input) input.value = found.shortName || found.name;
            renderSchemeOverview(found);
            const overviewEl = document.getElementById("mf-scheme-overview-section");
            if (overviewEl) overviewEl.scrollIntoView({ behavior: "smooth", block: "start" });
          }
        }
      })
      .catch(() => {
        const overviewSection = document.getElementById("mf-scheme-overview-section");
        if (overviewSection) {
          overviewSection.hidden = false;
          overviewSection.innerHTML = `<div style="padding:20px; background:#fef2f2; color:#991b1b; border-radius:8px;">Unable to load mutual funds data feed. Please refresh the page.</div>`;
        }
      });
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }
})();
