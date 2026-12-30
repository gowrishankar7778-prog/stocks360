/**
 * Stocks 360 - Global Stock Search & Screener.in-Style Detailed Company Analysis (stock-search.js)
 *
 * Features:
 * 1. Global Stock Search positioned right before the Homepage Ask 360 AI drawer
 * 2. Screener.in-style Detailed Company Analysis View:
 *    - Key Fundamental Ratios (Market Cap, P/E, ROE, ROCE, Debt/Equity, Div Yield)
 *    - Technical Indicators (50 DMA, 200 DMA, Golden Cross, Volume Surge)
 *    - Automated AI Pros & Cons Analysis
 *    - 5-Year Financial Performance History Table
 *    - Recent Corporate Announcements & News
 * 3. Browser Voice Audio Readout ("Listen to Company Overview")
 * 4. Strictly Grounded Stocks 360 AI Assistant for the searched company (zero external hallucination)
 */

const ENABLE_PUBLIC_STOCK_SEARCH = true;

document.addEventListener("DOMContentLoaded", function () {
  const searchSection = document.querySelector(".top-search-section");
  if (searchSection) {
    searchSection.hidden = !ENABLE_PUBLIC_STOCK_SEARCH;
  }

  // Purge all legacy AI profile caches so verified comprehensive statements always render cleanly
  try {
    for (let i = localStorage.length - 1; i >= 0; i--) {
      const k = localStorage.key(i);
      if (k && k.startsWith("stocks360_gemini_profile_")) {
        localStorage.removeItem(k);
      }
    }
  } catch (_) {}

  const searchInput = document.getElementById("stock-search");
  const searchButton = document.getElementById("search-button");
  const stockResult = document.getElementById("stock-result");
  const quickPills = document.querySelectorAll(".stock-quick-pick");

  let activeCompanyData = null;
  let cleanupCompanyJumpTabs = null;
  let cleanupCompanyDelayedAutoRefresh = null;

  function stopCompanyDelayedAutoRefresh() {
    if (typeof cleanupCompanyDelayedAutoRefresh === "function") {
      cleanupCompanyDelayedAutoRefresh();
      cleanupCompanyDelayedAutoRefresh = null;
    }
  }

  // Starter Quick Pick Pills
  function bindQuickPills() {
    const pills = document.querySelectorAll(".stock-quick-pick");
    pills.forEach((pill) => {
      pill.addEventListener("click", function () {
        const sym = this.getAttribute("data-symbol");
        if (searchInput && sym) {
          searchInput.value = sym;
          performSearch(sym, true);
        }
      });
    });
  }
  bindQuickPills();

  if (searchButton) {
    searchButton.addEventListener("click", () => performSearch(undefined, true));
  }

  // Keyboard navigation on search input is handled below in the suggestions controller

  // Look for URL query param (e.g. index.html?symbol=TCS or ?symbol=ABB&filing=nse:106892297)
  const urlParams = new URLSearchParams(window.location.search);
  const paramSymbol = urlParams.get("symbol") || urlParams.get("stock");
  let pendingFilingUid = (urlParams.get("filing") || "").trim();
  if (paramSymbol) {
    if (searchInput) searchInput.value = paramSymbol;
    setTimeout(() => performSearch(paramSymbol, true, { pushHistory: false }), 150);
  }

  // ---------------- SEARCH LOGIC & SUGGESTIONS ----------------
  function getStockDataset() {
    if (typeof window !== "undefined" && Array.isArray(window.STOCKS_SCREENER_DATASET) && window.STOCKS_SCREENER_DATASET.length > 0) {
      return window.STOCKS_SCREENER_DATASET;
    }
    if (typeof STOCKS_SCREENER_DATASET !== "undefined" && Array.isArray(STOCKS_SCREENER_DATASET)) {
      return STOCKS_SCREENER_DATASET;
    }
    return [];
  }

  const NOISE_WORDS = new Set([
    "COMPANY", "CO", "LTD", "LIMITED", "CORP", "CORPORATION", "INDIA",
    "THE", "AND", "&", "PVT", "INC", "HOLDINGS"
  ]);

  // Common phonetic / alias substitutions for popular equities (longer keys first)
  const COMMON_ALIASES = {
    "AEGISLOGISTICS": "AEGISLOG",
    "LTIMINDTREE": "LTM",
    "TATAMOTORS": "TMPV",
    "TATAPOWER": "TATAPOWER",
    "HDFCBANK": "HDFCBANK",
    "ICICIBANK": "ICICIBANK",
    "INFOSIS": "INFY",
    "RELINCE": "RELIANCE",
    "ZOMATO": "ETERNAL",
    "EGIS": "AEGIS",
    "LTIM": "LTM"
  };

  function cleanAlphanumeric(str) {
    return String(str || "").toUpperCase().replace(/[^A-Z0-9]/g, "");
  }

  function getQueryTokens(str) {
    return String(str || "")
      .toUpperCase()
      .replace(/[^A-Z0-9\s]/g, " ")
      .split(/\s+/)
      .filter((w) => w.length > 1 && !NOISE_WORDS.has(w));
  }

  // Levenshtein distance for fuzzy matching
  function levenshteinDistance(a, b) {
    if (a === b) return 0;
    if (!a.length) return b.length;
    if (!b.length) return a.length;
    const matrix = [];
    for (let i = 0; i <= b.length; i++) matrix[i] = [i];
    for (let j = 0; j <= a.length; j++) matrix[0][j] = j;
    for (let i = 1; i <= b.length; i++) {
      for (let j = 1; j <= a.length; j++) {
        if (b.charAt(i - 1) === a.charAt(j - 1)) {
          matrix[i][j] = matrix[i - 1][j - 1];
        } else {
          matrix[i][j] = Math.min(
            matrix[i - 1][j - 1] + 1,
            Math.min(matrix[i][j - 1] + 1, matrix[i - 1][j] + 1)
          );
        }
      }
    }
    return matrix[b.length][a.length];
  }

  function prepareQueryContext(rawQuery) {
    let raw = String(rawQuery || "").trim().toUpperCase();
    if (!raw) return null;

    for (const [k, v] of Object.entries(COMMON_ALIASES)) {
      if (raw === k) {
        raw = v;
        break;
      }
      if (raw.includes(k)) {
        raw = raw.replace(new RegExp("\\b" + k + "\\b", "g"), v);
      }
    }

    const cleanQ = cleanAlphanumeric(raw);
    const qTokens = getQueryTokens(raw);
    const qStems = qTokens.map((tk) => (tk.length > 5 ? tk.slice(0, 5) : tk));
    return { raw, cleanQ, qTokens, qStems };
  }

  function getStockSearchCache(s) {
    if (s._sc) return s._sc;
    const symClean = cleanAlphanumeric(s.symbol);
    const nameUpper = String(s.name || "").toUpperCase();
    const cleanName = cleanAlphanumeric(nameUpper);
    const sectorUpper = String(s.sector || "").toUpperCase();
    const bseUpper = s.bseCode ? String(s.bseCode).toUpperCase() : "";
    const combinedTarget = (s.symbol + " " + nameUpper + " " + sectorUpper).toUpperCase();
    const nameWords = nameUpper.split(/\s+/);
    const targetWords = combinedTarget.split(/\s+/);
    s._sc = { symClean, nameUpper, cleanName, sectorUpper, bseUpper, combinedTarget, nameWords, targetWords };
    return s._sc;
  }

  function scoreStockWithContext(s, qCtx) {
    const { raw, cleanQ, qTokens, qStems } = qCtx;
    const sc = getStockSearchCache(s);

    // 1. Exact Symbol or BSE Scrip Code match -> top priority
    if (sc.symClean === cleanQ) return 1000;
    if (sc.bseUpper && sc.bseUpper === cleanQ) return 950;

    // 2. Symbol starts with clean query (e.g. HS -> HSCL, AEGIS -> AEGISLOG)
    if (sc.symClean.startsWith(cleanQ)) return 850;

    // 3. Exact clean Name match
    if (sc.cleanName === cleanQ) return 800;

    // 4. Name starts with raw query
    if (sc.nameUpper.startsWith(raw)) return 700;

    // 5. Symbol includes clean query (e.g. EGIS in AEGISLOG)
    if (sc.symClean.includes(cleanQ)) return 600;

    // 6. Name contains raw query
    if (sc.nameUpper.includes(raw)) return 500;

    // 7. Multi-token match
    if (qTokens.length > 0) {
      let matchedCount = 0;

      for (let i = 0; i < qTokens.length; i++) {
        const tk = qTokens[i];
        const stem = qStems[i];
        if (sc.combinedTarget.includes(tk) || sc.combinedTarget.includes(stem)) {
          matchedCount++;
          continue;
        }
        if (tk.length >= 4) {
          for (const tw of sc.targetWords) {
            if (tw.length >= 4) {
              const dist = levenshteinDistance(tk, tw);
              if (dist <= 1 || (dist <= 2 && tk.length >= 6)) {
                matchedCount++;
                break;
              }
            }
          }
        }
      }

      const ratio = matchedCount / qTokens.length;
      if (ratio === 1.0) return 450;
      if (ratio >= 0.7) return 300;
      if (ratio >= 0.4) return 150;
    }

    // 8. Fuzzy match for whole query against name words
    if (raw.length >= 4) {
      for (const w of sc.nameWords) {
        if (w.length >= 4 && levenshteinDistance(raw, w) <= 1) {
          return 350;
        }
      }
    }

    // 9. Sector contains query
    if (sc.sectorUpper.includes(raw)) return 100;

    return 0;
  }

  function findStock(query) {
    const qCtx = prepareQueryContext(query);
    if (!qCtx) return null;
    const dataset = getStockDataset();

    let bestStock = null;
    let highestScore = 0;

    for (const s of dataset) {
      const score = scoreStockWithContext(s, qCtx);
      if (score > highestScore) {
        highestScore = score;
        bestStock = s;
        if (highestScore === 1000) break;
      }
    }

    if (highestScore >= 100) {
      return bestStock;
    }
    return null;
  }

  function getMatchingSuggestions(query, limit = 6) {
    const qCtx = prepareQueryContext(query);
    if (!qCtx) return [];
    const dataset = getStockDataset();

    const scored = [];
    for (const s of dataset) {
      const score = scoreStockWithContext(s, qCtx);
      if (score >= 80) {
        scored.push({ stock: s, score: score });
      }
    }
    scored.sort((a, b) => b.score - a.score);
    return scored.slice(0, limit).map((item) => item.stock);
  }

  // Interactive Live Suggestions Dropdown Setup
  let suggestionBox = document.getElementById("stock-search-suggestions");
  if (!suggestionBox && searchInput) {
    suggestionBox = document.createElement("div");
    suggestionBox.id = "stock-search-suggestions";
    suggestionBox.className = "stock-search-suggestions-container";
    suggestionBox.setAttribute("role", "listbox");
    suggestionBox.setAttribute("aria-label", "Stock Search Suggestions");
    suggestionBox.style.cssText = "position:absolute; top:100%; left:0; width:100%; background:#ffffff; border:1px solid #cbd5e1; border-radius:8px; box-shadow:0 12px 28px rgba(0,0,0,0.14); z-index:1000; max-height:300px; overflow-y:auto; margin-top:4px; display:none;";
    
    // Attach suggestion box directly below input element or input container
    const parentContainer = searchInput.parentElement || document.body;
    parentContainer.style.position = "relative";
    parentContainer.appendChild(suggestionBox);
  }

  // Ensure native browser autocomplete does not steal arrow keys or obscure dropdown
  if (searchInput) {
    searchInput.setAttribute("autocomplete", "off");
    searchInput.setAttribute("autocorrect", "off");
    searchInput.setAttribute("autocapitalize", "off");
    searchInput.setAttribute("spellcheck", "false");
    searchInput.setAttribute("aria-autocomplete", "list");
    searchInput.setAttribute("aria-controls", "stock-search-suggestions");
  }

  let currentSuggestions = [];
  let activeSuggestionIndex = -1;
  let originalTypedQuery = "";

  function updateSuggestionHighlight() {
    if (!suggestionBox) return;
    const items = suggestionBox.querySelectorAll(".stock-suggest-item");
    items.forEach((el, idx) => {
      if (idx === activeSuggestionIndex) {
        el.style.background = "#eff6ff";
        el.style.borderLeft = "4px solid #2563eb";
        el.setAttribute("aria-selected", "true");
        el.scrollIntoView({ block: "nearest" });
      } else {
        el.style.background = "#ffffff";
        el.style.borderLeft = "4px solid transparent";
        el.setAttribute("aria-selected", "false");
      }
    });
  }

  function renderSuggestions(query) {
    if (!suggestionBox) return;
    const matches = getMatchingSuggestions(query, 6);
    currentSuggestions = matches;
    activeSuggestionIndex = -1;

    if (matches.length === 0) {
      suggestionBox.style.display = "none";
      suggestionBox.innerHTML = "";
      return;
    }

    suggestionBox.innerHTML = matches
      .map(
        (s, idx) => `
      <div class="stock-suggest-item" data-index="${idx}" data-symbol="${escapeHtml(s.symbol)}" role="option" style="padding:10px 14px; border-bottom:1px solid #f1f5f9; border-left:4px solid transparent; cursor:pointer; display:flex; justify-content:space-between; align-items:center; transition:background 0.15s, border-left 0.15s;">
        <div>
          <span style="font-weight:700; color:#2563eb; font-size:0.95rem; margin-right:8px;">${escapeHtml(s.symbol)}</span>
          <span style="font-size:0.9rem; color:#1e293b;">${escapeHtml(s.name)}</span>
          <div style="font-size:0.78rem; color:#64748b;">${escapeHtml(s.sector)}</div>
        </div>
        <div style="text-align:right;">
          <div style="font-weight:700; font-size:0.95rem; color:#0f172a;">₹ ${s.cmp.toLocaleString("en-IN")}</div>
          <div style="font-size:0.75rem; color:#16a34a; font-weight:600;">NSE Live</div>
        </div>
      </div>
    `
      )
      .join("");

    suggestionBox.style.display = "block";

    suggestionBox.querySelectorAll(".stock-suggest-item").forEach((item) => {
      item.addEventListener("mouseenter", function () {
        const idx = parseInt(this.getAttribute("data-index"), 10);
        if (!isNaN(idx)) {
          activeSuggestionIndex = idx;
          updateSuggestionHighlight();
        }
      });
      item.addEventListener("click", function () {
        const sym = this.getAttribute("data-symbol");
        selectSuggestion(sym);
      });
    });
  }

  function selectSuggestion(symbol) {
    if (!symbol) return;
    originalTypedQuery = "";
    if (searchInput) {
      searchInput.value = "";
      if (typeof searchInput.removeAttribute === "function") searchInput.removeAttribute("aria-activedescendant");
      if (typeof searchInput.blur === "function") searchInput.blur();
    }
    if (suggestionBox) {
      suggestionBox.style.display = "none";
      activeSuggestionIndex = -1;
      currentSuggestions = [];
    }
    performSearch(symbol, true);
  }

  function setHomeMainNavVisible(visible) {
    const nav = document.getElementById("main-navigation");
    if (nav) nav.hidden = !visible;
  }

  if (searchInput) {
    searchInput.addEventListener("input", function () {
      originalTypedQuery = this.value;
      if (this.value && this.value.trim().length > 0 && stockResult && !stockResult.hidden) {
        stopCompanyVoiceOverview();
        stockResult.hidden = true;
        stockResult.style.display = "none";
        setHomeMainNavVisible(true);
      }
      renderSuggestions(this.value);
    });

    searchInput.addEventListener("focus", function () {
      if (this.value && this.value.trim().length > 0) {
        renderSuggestions(this.value);
      }
    });

    // ArrowDown, ArrowUp, Enter, Escape Navigation (dropdown-only until user selects)
    searchInput.addEventListener("keydown", function (e) {
      const isDropdownOpen = suggestionBox && suggestionBox.style.display !== "none" && currentSuggestions.length > 0;

      if (e.key === "ArrowDown") {
        e.preventDefault();
        if (!isDropdownOpen) {
          renderSuggestions(this.value);
          if (currentSuggestions.length > 0) {
            activeSuggestionIndex = 0;
            updateSuggestionHighlight();
            const activeStock = currentSuggestions[0];
            if (activeStock) {
              this.value = activeStock.symbol;
            }
          }
          return;
        }

        activeSuggestionIndex = (activeSuggestionIndex + 1) % currentSuggestions.length;
        updateSuggestionHighlight();
        const activeStock = currentSuggestions[activeSuggestionIndex];
        if (activeStock) {
          this.value = activeStock.symbol;
        }
      } else if (e.key === "ArrowUp") {
        if (!isDropdownOpen) return;
        e.preventDefault();
        activeSuggestionIndex = (activeSuggestionIndex - 1 + currentSuggestions.length) % currentSuggestions.length;
        updateSuggestionHighlight();
        const activeStock = currentSuggestions[activeSuggestionIndex];
        if (activeStock) {
          this.value = activeStock.symbol;
        }
      } else if (e.key === "Enter") {
        e.preventDefault();
        if (isDropdownOpen && activeSuggestionIndex >= 0 && activeSuggestionIndex < currentSuggestions.length) {
          const chosen = currentSuggestions[activeSuggestionIndex].symbol;
          selectSuggestion(chosen);
        } else {
          if (suggestionBox) suggestionBox.style.display = "none";
          performSearch(this.value);
        }
      } else if (e.key === "Escape") {
        if (suggestionBox) {
          suggestionBox.style.display = "none";
          activeSuggestionIndex = -1;
        }
        if (originalTypedQuery) {
          this.value = originalTypedQuery;
        }
      }
    });

    document.addEventListener("click", function (e) {
      if (suggestionBox && !searchInput.contains(e.target) && !suggestionBox.contains(e.target)) {
        suggestionBox.style.display = "none";
        activeSuggestionIndex = -1;
      }
    });
  }

  function performSearch(forcedQuery, shouldScroll = true, opts = {}) {
    if (suggestionBox) suggestionBox.style.display = "none";
    const q = (forcedQuery || (searchInput ? searchInput.value : "")).trim();
    if (!q) {
      alert("Please enter a stock name or symbol (e.g. HSCL, Aegis Logistics, TCS, INFY, HDFC Bank, Reliance).");
      if (searchInput) searchInput.focus();
      return;
    }

    const stock = findStock(q);
    if (!stock) {
      activeCompanyData = null;
      if (stockResult) {
        stockResult.removeAttribute("hidden");
        stockResult.hidden = false;
        stockResult.style.display = "block";
        setHomeMainNavVisible(false);
        const prevOwner = window._stocks360SelectedPeersOwner;
    const curOwner = stock && stock.symbol ? String(stock.symbol).toUpperCase() : "";
    if (prevOwner !== curOwner) {
      window._stocks360SelectedPeersOwner = curOwner;
      window._stocks360SelectedPeers = [];
      window._stocks360TechPeers = {};
    }

    stockResult.innerHTML = `
          <div style="background:#ffffff; border:1px solid #e2e8f0; border-radius:12px; padding:24px; text-align:center;">
            <h3 style="margin:0 0 8px 0; color:#0f172a; font-size:1.2rem;">Stock not found in NSE/BSE directory</h3>
            <p style="margin:0 0 14px 0; color:#64748b; font-size:0.92rem;">No listed equity matched "${escapeHtml(q)}". Try searching by official NSE symbol or BSE company name (e.g. TCS, INFY, HDFC Bank).</p>
            <button type="button" id="btn-notfound-close" class="nav-back-btn primary-back" style="cursor:pointer;">Back to Search</button>
          </div>`;
        const closeBtn = document.getElementById("btn-notfound-close");
        if (closeBtn) closeBtn.addEventListener("click", closeCompanyAnalysis);
      }
      return;
    }

    activeCompanyData = stock;
    if (searchInput) {
      searchInput.value = "";
      if (typeof searchInput.blur === "function") searchInput.blur();
    }
    try {
      const targetUrl = `index.html?symbol=${encodeURIComponent(stock.symbol)}`;
      const curParams = new URLSearchParams(window.location.search);
      const curSym = (curParams.get("symbol") || curParams.get("stock") || "").toUpperCase();
      if (opts && opts.pushHistory === false) {
        history.replaceState({ symbol: stock.symbol }, "", window.location.pathname + window.location.search + window.location.hash);
      } else if (curSym === String(stock.symbol || "").toUpperCase()) {
        history.replaceState({ symbol: stock.symbol }, "", targetUrl);
      } else {
        history.pushState({ symbol: stock.symbol }, "", targetUrl);
      }
    } catch (_) {}
    renderDetailedCompanyAnalysis(stock, shouldScroll);
  }

  function closeCompanyAnalysis() {
    activeCompanyData = null;
    stopCompanyVoiceOverview();
    stopCompanyDelayedAutoRefresh();
    if (typeof cleanupCompanyJumpTabs === "function") {
      cleanupCompanyJumpTabs();
      cleanupCompanyJumpTabs = null;
    }
    originalTypedQuery = "";
    currentSuggestions = [];
    activeSuggestionIndex = -1;
    if (suggestionBox) {
      suggestionBox.style.display = "none";
      suggestionBox.innerHTML = "";
    }
    if (stockResult) {
      stockResult.hidden = true;
      stockResult.style.display = "none";
      stockResult.innerHTML = "";
      setHomeMainNavVisible(true);
    }
    setHomeMainNavVisible(true);
    window.scrollTo({ top: 0, behavior: "smooth" });
    if (searchInput) {
      searchInput.value = "";
      try {
        searchInput.focus({ preventScroll: true });
      } catch (_) {
        searchInput.focus();
      }
    }
    try {
      history.replaceState({}, "", "index.html");
    } catch (_) {}
  }

  // Visual Statement Table Renderers (Reusable for initial render + verified shard async updates)
  function parseClientFilingNum(val) {
    if (val === null || val === undefined || val === "" || val === "--") return NaN;
    const cleaned = String(val).replace(/[^0-9.-]/g, "");
    if (!cleaned || cleaned === "-" || cleaned === ".") return NaN;
    const n = parseFloat(cleaned);
    return isFinite(n) ? n : NaN;
  }

  function mergePeerCellHtml(entries) {
    if (!Array.isArray(entries) || entries.length === 0) return "--";
    if (entries.length === 1) return escapeHtml(String(entries[0].text));
    return entries
      .map(
        (e, i) =>
          `<div style="line-height:1.4;"><span style="font-weight:700; color:${i === 0 ? "#1d4ed8" : "#475569"};">${escapeHtml(e.symbol)}:</span> <span style="color:${e.color || "#0f172a"}; font-weight:${i === 0 ? "700" : "600"};">${escapeHtml(String(e.text))}</span></div>`
      )
      .join("");
  }

  function isValidCompareValue(val) {
    if (val === null || val === undefined) return false;
    if (typeof val === "number") return Number.isFinite(val);
    const s = String(val).trim();
    return s !== "" && s !== "--" && s !== "-" && s !== "N/A" && s !== "NA" && s !== "null" && s !== "undefined" && s !== "—";
  }

  function filterCommonCompareRows(rows, getValuesFn, hasPeers) {
    if (!Array.isArray(rows)) return [];
    if (!hasPeers) return rows;
    return rows.filter((row) => {
      const vals = getValuesFn(row);
      return Array.isArray(vals) && vals.length > 0 && vals.every(isValidCompareValue);
    });
  }

  function findMatchingPeriodItem(list, periodField, targetPeriod) {
    if (!Array.isArray(list) || !targetPeriod) return null;
    const norm = String(targetPeriod).trim().toLowerCase();
    return list.find((item) => item && String(item[periodField] || "").trim().toLowerCase() === norm) || null;
  }

  function buildPeerStatementComparisonHtml(opts) {
    const { tableId, rowHeaderLabel, primarySymbol, primaryList, peers, periodField, listField, rowDefs, emptyMsg } = opts;
    const baseSym = primarySymbol || "Company";
    // Find the latest period in primaryList that exists across ALL selected peers
    let matchedPeriod = null;
    for (let i = primaryList.length - 1; i >= 0; i--) {
      const cand = primaryList[i];
      const pLabel = cand && cand[periodField];
      if (!pLabel) continue;
      if (peers.every((p) => Boolean(findMatchingPeriodItem(p[listField], periodField, pLabel)))) {
        matchedPeriod = String(pLabel);
        break;
      }
    }
    if (!matchedPeriod) {
      return `<div style="padding:16px; color:#64748b; background:#f8fafc; border-radius:8px;">${escapeHtml(emptyMsg || "No common reporting period available across the selected companies.")}</div>`;
    }

    const colItems = [
      { symbol: baseSym, item: findMatchingPeriodItem(primaryList, periodField, matchedPeriod) },
      ...peers.map((p) => ({ symbol: p.symbol, item: findMatchingPeriodItem(p[listField], periodField, matchedPeriod) }))
    ];

    const commonRows = rowDefs.filter((r) =>
      colItems.every((ci) => {
        const raw = r.getValue ? r.getValue(ci.item) : (ci.item ? ci.item[r.field] : null);
        return isValidCompareValue(raw);
      })
    );
    if (commonRows.length === 0) {
      return `<div style="padding:16px; color:#64748b; background:#f8fafc; border-radius:8px;">No common figures available for ${escapeHtml(matchedPeriod)} across the selected companies.</div>`;
    }

    return `
      <div style="overflow-x:auto; border:1px solid #e2e8f0; border-radius:8px;">
        <table class="stocks360-data-table" id="${escapeHtml(tableId)}" style="font-size:0.88rem; width:100%; border-collapse:collapse;">
          <thead>
            <tr style="background:#f8fafc;">
              <th scope="col" style="padding:10px 14px; text-align:left; border-bottom:1px solid #e2e8f0; font-weight:700; min-width:180px;">${escapeHtml(rowHeaderLabel)}</th>
              ${colItems.map((ci, cIdx) => `<th scope="col" style="padding:10px 14px; text-align:right; border-bottom:1px solid #e2e8f0; font-weight:700; color:${cIdx === 0 ? "#1d4ed8" : "#0f172a"}; white-space:nowrap;">${escapeHtml(ci.symbol)} <span style="font-size:0.75rem; font-weight:600; color:#64748b;">(${escapeHtml(matchedPeriod)})</span></th>`).join("")}
            </tr>
          </thead>
          <tbody>
            ${commonRows.map((r, rIdx) => `
              <tr style="background:${r.highlightBg || (rIdx % 2 === 0 ? "#ffffff" : "#f8fafc")}; border-bottom:1px solid #f1f5f9;">
                <th scope="row" style="padding:10px 14px; text-align:left; font-weight:${r.bold ? "700" : "600"}; color:#0f172a; white-space:nowrap;">${r.label}</th>
                ${colItems.map((ci, cIdx) => {
                  const raw = r.getValue ? r.getValue(ci.item) : ci.item[r.field];
                  const txt = r.format ? r.format(raw) : `${r.prefix || ""}${raw}`;
                  const col = r.colorFn ? r.colorFn(raw) : (cIdx === 0 ? "#1d4ed8" : "#0f172a");
                  return `<td style="padding:10px 14px; text-align:right; font-weight:${r.bold || cIdx === 0 ? "700" : "600"}; color:${col}; white-space:nowrap;">${escapeHtml(String(txt))}</td>`;
                }).join("")}
              </tr>
            `).join("")}
          </tbody>
        </table>
      </div>
    `;

    wirePeerCompareHandlers(stockResult, stock);
  }

  function buildQuarterlyTableHtml(quarterlyResults, isLoading, mainSymbol, peerList) {
    if (!Array.isArray(quarterlyResults) || quarterlyResults.length === 0) {
      return `<div style="padding:16px; color:#64748b; background:#f8fafc; border-radius:8px;">${isLoading ? "Loading official NSE quarterly results..." : "Quarterly results pending exchange filing."}</div>`;
    }
    const peers = Array.isArray(peerList) ? peerList : [];
    if (peers.length > 0) {
      return buildPeerStatementComparisonHtml({
        tableId: "company-quarterly-table",
        rowHeaderLabel: "Metric",
        primarySymbol: mainSymbol,
        primaryList: quarterlyResults,
        peers,
        periodField: "period",
        listField: "quarterlyResults",
        emptyMsg: "No common quarterly period available across the selected companies.",
        rowDefs: [
          { label: "Sales / Revenue", field: "sales", prefix: "₹ ", bold: true },
          { label: "Expenses", field: "expenses", prefix: "₹ ", colorFn: () => "#64748b" },
          { label: "Operating Profit", field: "operatingProfit", prefix: "₹ ", bold: true, colorFn: (v) => { const x = parseClientFilingNum(v); return !isNaN(x) && x < 0 ? "#dc2626" : "#0f172a"; } },
          { label: "OPM %", field: "opm", prefix: "" },
          { label: "Other Income", field: "otherIncome", prefix: "₹ ", colorFn: () => "#64748b" },
          { label: "Interest", field: "interest", prefix: "₹ ", colorFn: () => "#64748b" },
          { label: "Depreciation", field: "depreciation", prefix: "₹ ", colorFn: () => "#64748b" },
          { label: "Profit Before Tax (PBT)", field: "pbt", prefix: "₹ ", bold: true },
          { label: "Tax %", field: "taxPct", prefix: "" },
          { label: "Net Profit (PAT)", field: "netProfit", prefix: "₹ ", bold: true, highlightBg: "#fafafa", colorFn: (v) => { const x = parseClientFilingNum(v); return !isNaN(x) && x < 0 ? "#dc2626" : "#16a34a"; } },
          { label: "EPS in Rs", field: "eps", prefix: "" }
        ]
      });
    }
    const cols = quarterlyResults.slice(-12);
    const hasQField = (field) => cols.some((q) => q && q[field] !== undefined && q[field] !== null && q[field] !== "");
    const renderQCell = (q, field, prefix) => {
      const val = q[field];
      const txt = val !== undefined && val !== null && val !== "" ? `${prefix}${val}` : "--";
      return escapeHtml(String(txt));
    };
    const qRowHtml = (label, field, prefix, opts = {}) => `
      <tr${opts.bg ? ` style="background:${opts.bg};"` : ""}>
        <th scope="row" style="padding:10px 14px; border-bottom:1px solid #f1f5f9; text-align:left; font-weight:${opts.bold ? "700" : "500"}; color:#0f172a; white-space:nowrap;">${label}</th>
        ${cols.map((q) => {
          const val = q[field];
          const col = typeof opts.colorFn === "function" ? opts.colorFn(val) : (opts.muted ? "#64748b" : "#0f172a");
          return `<td style="padding:10px 12px; text-align:right; border-bottom:1px solid #f1f5f9; font-weight:${opts.bold ? "700" : "400"}; color:${col}; white-space:nowrap;">${renderQCell(q, field, prefix)}</td>`;
        }).join("")}
      </tr>`;
    return `
      <div style="overflow-x:auto; border:1px solid #e2e8f0; border-radius:8px;">
        <table class="stocks360-data-table" id="company-quarterly-table" style="font-size:0.88rem; width:100%; border-collapse:collapse; min-width:720px;">
          <thead>
            <tr style="background:#f8fafc;">
              <th scope="col" style="padding:10px 14px; text-align:left; border-bottom:1px solid #e2e8f0; font-weight:700; min-width:170px;">Metric</th>
              ${cols.map(q => `<th scope="col" style="padding:10px 12px; text-align:right; border-bottom:1px solid #e2e8f0; font-weight:700; white-space:nowrap;">${escapeHtml(String(q.period))}</th>`).join('')}
            </tr>
          </thead>
          <tbody>
            ${qRowHtml("Sales / Revenue", "sales", "₹ ", { bold: true })}
            ${qRowHtml("Expenses", "expenses", "₹ ", { muted: true })}
            ${qRowHtml("Operating Profit", "operatingProfit", "₹ ", { bold: true, colorFn: (v) => { const n = parseClientFilingNum(v); return !isNaN(n) && n < 0 ? "#dc2626" : "#0f172a"; } })}
            ${qRowHtml("OPM %", "opm", "")}
            ${hasQField("otherIncome") ? qRowHtml("Other Income", "otherIncome", "₹ ", { muted: true }) : ""}
            ${hasQField("interest") ? qRowHtml("Interest", "interest", "₹ ", { muted: true }) : ""}
            ${hasQField("depreciation") ? qRowHtml("Depreciation", "depreciation", "₹ ", { muted: true }) : ""}
            ${hasQField("pbt") ? qRowHtml("Profit Before Tax (PBT)", "pbt", "₹ ", { bold: true, colorFn: (v) => { const n = parseClientFilingNum(v); return !isNaN(n) && n < 0 ? "#dc2626" : "#0f172a"; } }) : ""}
            ${hasQField("taxPct") ? qRowHtml("Tax %", "taxPct", "", { muted: true }) : ""}
            ${qRowHtml("Net Profit (PAT)", "netProfit", "₹ ", { bold: true, bg: "#fafafa", colorFn: (v) => { const n = parseClientFilingNum(v); return !isNaN(n) && n < 0 ? "#dc2626" : "#16a34a"; } })}
            ${qRowHtml("EPS in Rs", "eps", "")}
          </tbody>
        </table>
      </div>
    `;

    wirePeerCompareHandlers(stockResult, stock);
  }

  function buildAnnualPnlTableHtml(annualPnl, isLoading, mainSymbol, peerList) {
    if (!Array.isArray(annualPnl) || annualPnl.length === 0) {
      return `<div style="padding:16px; color:#64748b; background:#f8fafc; border-radius:8px;">${isLoading ? "Loading official NSE annual profit &amp; loss statements..." : "Annual profit &amp; loss statements pending official exchange filings."}</div>`;
    }
    const peers = Array.isArray(peerList) ? peerList : [];
    if (peers.length > 0) {
      return buildPeerStatementComparisonHtml({
        tableId: "company-annual-pnl-table",
        rowHeaderLabel: "Metric",
        primarySymbol: mainSymbol,
        primaryList: annualPnl,
        peers,
        periodField: "year",
        listField: "annualPnl",
        emptyMsg: "No common annual P&L period available across the selected companies.",
        rowDefs: [
          { label: "Sales / Revenue", field: "sales", prefix: "₹ ", bold: true },
          { label: "Expenses", field: "expenses", prefix: "₹ ", colorFn: () => "#64748b" },
          { label: "Operating Profit", field: "operatingProfit", prefix: "₹ ", bold: true, colorFn: (v) => { const x = parseClientFilingNum(v); return !isNaN(x) && x < 0 ? "#dc2626" : "#0f172a"; } },
          { label: "OPM %", field: "opm", prefix: "" },
          { label: "Other Income", field: "otherIncome", prefix: "₹ ", colorFn: () => "#64748b" },
          { label: "Interest", field: "interest", prefix: "₹ ", colorFn: () => "#64748b" },
          { label: "Depreciation", field: "depreciation", prefix: "₹ ", colorFn: () => "#64748b" },
          { label: "Profit Before Tax (PBT)", field: "pbt", prefix: "₹ ", bold: true },
          { label: "Tax %", field: "taxPct", prefix: "" },
          { label: "Net Profit (PAT)", field: "netProfit", prefix: "₹ ", bold: true, highlightBg: "#fafafa", colorFn: (v) => { const x = parseClientFilingNum(v); return !isNaN(x) && x < 0 ? "#dc2626" : "#16a34a"; } },
          { label: "EPS in Rs", field: "eps", prefix: "" }
        ]
      });
    }
    const cols = annualPnl.slice(-6);
    const hasField = (field) => cols.some((a) => a && a[field] !== undefined && a[field] !== null && a[field] !== "");
    const hasXbrlPnl = hasField("xbrlDetailed") || hasField("depreciation") || hasField("interest");
    const renderACell = (a, field, prefix) => {
      const val = a[field];
      const txt = val !== undefined && val !== null && val !== "" ? `${prefix}${val}` : "--";
      return escapeHtml(String(txt));
    };
    const rowHtml = (label, field, prefix, opts = {}) => `
      <tr${opts.bg ? ` style="background:${opts.bg};"` : ""}>
        <th scope="row" style="padding:10px 14px; border-bottom:1px solid #f1f5f9; text-align:left; font-weight:${opts.bold ? "700" : "500"}; color:${opts.labelColor || "#0f172a"}; white-space:nowrap;">${label}</th>
        ${cols.map((a) => {
          const val = a[field];
          const col = typeof opts.colorFn === "function" ? opts.colorFn(val) : (opts.muted ? "#64748b" : "#0f172a");
          return `<td style="padding:10px 12px; text-align:right; border-bottom:1px solid #f1f5f9; font-weight:${opts.bold ? "700" : "400"}; color:${col}; white-space:nowrap;">${renderACell(a, field, prefix)}</td>`;
        }).join("")}
      </tr>`;
    return `
      <div style="overflow-x:auto; border:1px solid #e2e8f0; border-radius:8px;">
        <table class="stocks360-data-table" id="company-annual-pnl-table" style="font-size:0.88rem; width:100%; border-collapse:collapse; min-width:540px;">
          <thead>
            <tr style="background:#f8fafc;">
              <th scope="col" style="padding:10px 14px; text-align:left; border-bottom:1px solid #e2e8f0; font-weight:700; min-width:170px;">Metric</th>
              ${cols.map(a => `<th scope="col" style="padding:10px 12px; text-align:right; border-bottom:1px solid #e2e8f0; font-weight:700; white-space:nowrap;">${escapeHtml(String(a.year))}</th>`).join('')}
            </tr>
          </thead>
          <tbody>
            ${rowHtml("Sales / Revenue", "sales", "₹ ", { bold: true })}
            ${rowHtml("Expenses", "expenses", "₹ ", { muted: true })}
            ${rowHtml(hasXbrlPnl ? "Operating Profit" : "Operating Profit (PBT)", "operatingProfit", "₹ ", { bold: true, colorFn: (v) => { const n = parseClientFilingNum(v); return !isNaN(n) && n < 0 ? "#dc2626" : "#0f172a"; } })}
            ${rowHtml("OPM %", "opm", "")}
            ${hasField("otherIncome") ? rowHtml("Other Income", "otherIncome", "₹ ", { muted: true }) : ""}
            ${hasField("interest") ? rowHtml("Interest", "interest", "₹ ", { muted: true }) : ""}
            ${hasField("depreciation") ? rowHtml("Depreciation", "depreciation", "₹ ", { muted: true }) : ""}
            ${hasField("pbt") ? rowHtml("Profit Before Tax (PBT)", "pbt", "₹ ", { bold: true, colorFn: (v) => { const n = parseClientFilingNum(v); return !isNaN(n) && n < 0 ? "#dc2626" : "#0f172a"; } }) : ""}
            ${hasField("taxPct") ? rowHtml("Tax %", "taxPct", "", { muted: true }) : ""}
            ${rowHtml("Net Profit (PAT)", "netProfit", "₹ ", { bold: true, bg: "#fafafa", colorFn: (v) => { const n = parseClientFilingNum(v); return !isNaN(n) && n < 0 ? "#dc2626" : "#16a34a"; } })}
            ${rowHtml("EPS in Rs", "eps", "")}
          </tbody>
        </table>
      </div>
    `;

    wirePeerCompareHandlers(stockResult, stock);
  }

  function buildBalanceSheetTableHtml(balanceSheet, isLoading, mainSymbol, peerList) {
    if (!Array.isArray(balanceSheet) || balanceSheet.length === 0) {
      return `<div style="padding:16px; color:#64748b; background:#f8fafc; border-radius:8px;">${isLoading ? "Loading official NSE XBRL balance sheet..." : "Balance sheet statements pending exchange filing."}</div>`;
    }
    const fmtBs = (v) => (v === "Nil" ? "Nil" : (v !== undefined && v !== null && v !== "" ? `₹ ${v}` : "--"));
    const peers = Array.isArray(peerList) ? peerList : [];
    if (peers.length > 0) {
      return buildPeerStatementComparisonHtml({
        tableId: "company-balancesheet-table",
        rowHeaderLabel: "Line Item",
        primarySymbol: mainSymbol,
        primaryList: balanceSheet,
        peers,
        periodField: "year",
        listField: "balanceSheet",
        emptyMsg: "No common Balance Sheet period available across the selected companies.",
        rowDefs: [
          { label: "Equity Capital", field: "equityCapital", format: fmtBs },
          { label: "Reserves &amp; Surplus", field: "reserves", format: fmtBs },
          { label: "Borrowings (Debt)", field: "borrowings", format: fmtBs, bold: true, colorFn: (v) => (v === "Nil" || v === "0" ? "#16a34a" : "#0f172a") },
          { label: "Other Liabilities", field: "otherLiabilities", format: fmtBs, colorFn: () => "#64748b" },
          { label: "Total Liabilities", field: "totalLiabilities", format: fmtBs, bold: true, highlightBg: "#fafafa" },
          { label: "Fixed Assets", field: "fixedAssets", format: fmtBs },
          { label: "Investments", field: "investments", format: fmtBs },
          { label: "Other Assets", field: "otherAssets", format: fmtBs, colorFn: () => "#64748b" },
          { label: "Total Assets", field: "totalAssets", format: fmtBs, bold: true, highlightBg: "#fafafa" }
        ]
      });
    }
    const cols = balanceSheet.slice(-6);
    const hasBsField = (field) => cols.some((b) => b && b[field] !== undefined && b[field] !== null && b[field] !== "");
    const renderBsCell = (b, field) => escapeHtml(String(fmtBs(b[field])));
    const bsRowHtml = (label, field, opts = {}) => `
      <tr${opts.bg ? ` style="background:${opts.bg};"` : ""}>
        <th scope="row" style="padding:10px 14px; border-bottom:1px solid ${opts.border || "#f1f5f9"}; text-align:left; font-weight:${opts.bold ? "700" : "500"}; white-space:nowrap;">${label}</th>
        ${cols.map((b) => `<td style="padding:10px 12px; text-align:right; border-bottom:1px solid ${opts.border || "#f1f5f9"}; font-weight:${opts.bold ? "700" : "400"}; color:${typeof opts.colorFn === "function" ? opts.colorFn(b[field]) : (opts.muted ? "#64748b" : "#0f172a")}; white-space:nowrap;">${renderBsCell(b, field)}</td>`).join("")}
      </tr>`;
    return `
      <div style="overflow-x:auto; border:1px solid #e2e8f0; border-radius:8px;">
        <table class="stocks360-data-table" id="company-balancesheet-table" style="font-size:0.88rem; width:100%; border-collapse:collapse; min-width:620px;">
          <thead>
            <tr style="background:#f8fafc;">
              <th scope="col" style="padding:10px 14px; text-align:left; border-bottom:1px solid #e2e8f0; font-weight:700; min-width:170px;">Line Item</th>
              ${cols.map(b => `<th scope="col" style="padding:10px 12px; text-align:right; border-bottom:1px solid #e2e8f0; font-weight:700; white-space:nowrap;">${escapeHtml(String(b.year))}</th>`).join('')}
            </tr>
          </thead>
          <tbody>
            ${bsRowHtml("Equity Capital", "equityCapital")}
            ${bsRowHtml("Reserves &amp; Surplus", "reserves")}
            ${bsRowHtml("Borrowings (Debt)", "borrowings", { bold: true, colorFn: (v) => (v === "Nil" || v === "0" ? "#16a34a" : "#0f172a") })}
            ${hasBsField("currentLiabilities") ? bsRowHtml("Current Liabilities", "currentLiabilities", { muted: true }) : ""}
            ${hasBsField("payables") ? bsRowHtml("Trade Payables", "payables", { muted: true }) : ""}
            ${bsRowHtml("Other Liabilities", "otherLiabilities", { muted: true })}
            ${bsRowHtml("Total Liabilities", "totalLiabilities", { bold: true, bg: "#fafafa", border: "#e2e8f0" })}
            ${bsRowHtml("Fixed Assets", "fixedAssets")}
            ${bsRowHtml("Investments", "investments")}
            ${hasBsField("currentAssets") ? bsRowHtml("Current Assets", "currentAssets", { muted: true }) : ""}
            ${hasBsField("receivables") ? bsRowHtml("Trade Receivables", "receivables", { muted: true }) : ""}
            ${hasBsField("inventory") ? bsRowHtml("Inventory", "inventory", { muted: true }) : ""}
            ${hasBsField("cashAndBank") ? bsRowHtml("Cash &amp; Bank", "cashAndBank", { muted: true }) : ""}
            ${bsRowHtml("Other Assets", "otherAssets", { muted: true })}
            ${bsRowHtml("Total Assets", "totalAssets", { bold: true, bg: "#fafafa" })}
          </tbody>
        </table>
      </div>
    `;

    wirePeerCompareHandlers(stockResult, stock);
  }

  function buildCreditRatingsTableHtml(newsItems, isLoading) {
    if (isLoading && (!Array.isArray(newsItems) || newsItems.length === 0)) {
      return `<div style="padding:14px; color:#64748b; background:#f8fafc; border-radius:8px;">Loading credit rating filings from exchange announcements...</div>`;
    }
    const items = (Array.isArray(newsItems) ? newsItems : []).filter((it) => {
      if (!it) return false;
      const cat = String(it.category || "");
      const head = String(it.headline || "");
      const combined = `${cat} ${head}`;
      return /credit\s*rating/i.test(combined) ||
        (/(crisil|icra|care\s*ratings?|india\s*ratings|acuit[eé]|brickwork|infomerics)\b/i.test(combined) && /rating/i.test(combined));
    });

    if (items.length === 0) {
      return `<div style="padding:14px; color:#64748b; background:#f8fafc; border-radius:8px; font-size:0.88rem;">No credit rating filings found in recent exchange announcements.</div>`;
    }

    const extractAgency = (txt) => {
      const m = String(txt || "").match(/\b(CRISIL|ICRA|CARE|India\s+Ratings|Acuit[eé]|Brickwork|Infomerics)\b/i);
      return m ? m[1] : "";
    };

    const getActionBadge = (cat, head) => {
      const txt = `${cat} ${head}`;
      if (/upgrade/i.test(txt)) return { label: cat || "Upgraded", bg: "#f0fdf4", color: "#15803d", border: "#bbf7d0" };
      if (/downgrade/i.test(txt)) return { label: cat || "Downgraded", bg: "#fef2f2", color: "#b91c1c", border: "#fecaca" };
      if (/reaffirm/i.test(txt)) return { label: cat || "Reaffirmed", bg: "#eff6ff", color: "#1d4ed8", border: "#bfdbfe" };
      if (/revision/i.test(txt)) return { label: cat || "Revision", bg: "#fffbeb", color: "#b45309", border: "#fde68a" };
      return { label: cat || "Credit Rating", bg: "#f1f5f9", color: "#334155", border: "#cbd5e1" };
    };

    return `
      <div style="overflow-x:auto; border:1px solid #e2e8f0; border-radius:8px;">
        <table class="stocks360-data-table" id="company-credit-ratings-table" aria-label="Credit Ratings" style="font-size:0.88rem; width:100%; border-collapse:collapse; min-width:620px;">
          <thead>
            <tr style="background:#f8fafc;">
              <th scope="col" style="padding:10px 14px; text-align:left; border-bottom:1px solid #e2e8f0; font-weight:700; white-space:nowrap;">Date</th>
              <th scope="col" style="padding:10px 14px; text-align:left; border-bottom:1px solid #e2e8f0; font-weight:700; white-space:nowrap;">Rating Action / Agency</th>
              <th scope="col" style="padding:10px 14px; text-align:left; border-bottom:1px solid #e2e8f0; font-weight:700;">Exchange Filing Summary</th>
              <th scope="col" style="padding:10px 14px; text-align:right; border-bottom:1px solid #e2e8f0; font-weight:700; white-space:nowrap;">Official Filing</th>
            </tr>
          </thead>
          <tbody>
            ${items.map((it, idx) => {
              const bg = idx % 2 === 0 ? "#ffffff" : "#f8fafc";
              const agency = extractAgency(`${it.category || ""} ${it.headline || ""}`);
              const badge = getActionBadge(it.category || "", it.headline || "");
              const hasPdf = it.link && /^https?:\/\//i.test(it.link);
              return `
                <tr style="background:${bg}; border-bottom:1px solid #f1f5f9;">
                  <td style="padding:10px 14px; font-weight:600; color:#334155; white-space:nowrap;">${escapeHtml(String(it.date || "--"))}</td>
                  <td style="padding:10px 14px; white-space:nowrap;">
                    ${agency ? `<span style="display:inline-block; margin-right:6px; padding:2px 8px; border-radius:999px; font-size:0.75rem; font-weight:700; background:#e0e7ff; color:#3730a3;">${escapeHtml(agency)}</span>` : ""}
                    <span style="display:inline-block; padding:2px 8px; border-radius:999px; font-size:0.75rem; font-weight:700; background:${badge.bg}; color:${badge.color}; border:1px solid ${badge.border};">${escapeHtml(badge.label)}</span>
                  </td>
                  <td style="padding:10px 14px; color:#0f172a; line-height:1.45;">${escapeHtml(String(it.headline || ""))}</td>
                  <td style="padding:10px 14px; text-align:right; white-space:nowrap;">
                    ${hasPdf
                      ? `<a href="${escapeHtml(it.link)}" target="_blank" rel="noopener noreferrer" style="color:#2563eb; font-weight:700; text-decoration:none;">Open Filing PDF</a>`
                      : `<span style="color:#94a3b8;">--</span>`}
                  </td>
                </tr>
              `;
            }).join("")}
          </tbody>
        </table>
      </div>
    `;
  }

  function buildCashFlowTableHtml(cashFlows, isLoading, mainSymbol, peerList) {
    if (!Array.isArray(cashFlows) || cashFlows.length === 0) {
      return `<div style="padding:16px; color:#64748b; background:#f8fafc; border-radius:8px;">${isLoading ? "Loading official NSE XBRL cash flows..." : "Cash flow statements pending exchange filing."}</div>`;
    }
    const peers = Array.isArray(peerList) ? peerList : [];
    if (peers.length > 0) {
      return buildPeerStatementComparisonHtml({
        tableId: "company-cashflow-table",
        rowHeaderLabel: "Activity",
        primarySymbol: mainSymbol,
        primaryList: cashFlows,
        peers,
        periodField: "year",
        listField: "cashFlows",
        emptyMsg: "No common Cash Flow period available across the selected companies.",
        rowDefs: [
          { label: "Cash from Operating Activity (CFO)", field: "cfo", prefix: "₹ ", bold: true, colorFn: (v) => { const x = parseClientFilingNum(v); return !isNaN(x) && x < 0 ? "#dc2626" : "#16a34a"; } },
          { label: "Cash from Investing Activity (CFI)", field: "cfi", prefix: "₹ ", colorFn: () => "#64748b" },
          { label: "Cash from Financing Activity (CFF)", field: "cff", prefix: "₹ ", colorFn: () => "#64748b" },
          { label: "Net Cash Flow", getValue: (c) => (c ? (c.netCash ?? c.netCashFlow) : null), prefix: "₹ ", bold: true, highlightBg: "#fafafa", colorFn: (v) => { const x = parseClientFilingNum(v); return !isNaN(x) && x < 0 ? "#dc2626" : "#0f172a"; } }
        ]
      });
    }
    const cols = cashFlows.slice(-6);
    const hasCfField = (field) => cols.some((c) => c && c[field] !== undefined && c[field] !== null && c[field] !== "");
    const renderCfCell = (c, field) => {
      const raw = field === "netCash" ? (c.netCash ?? c.netCashFlow) : c[field];
      const txt = raw !== undefined && raw !== null && raw !== "" ? `₹ ${raw}` : "--";
      return escapeHtml(String(txt));
    };
    const cfRowHtml = (label, field, opts = {}) => `
      <tr${opts.bg ? ` style="background:${opts.bg};"` : ""}>
        <th scope="row" style="padding:10px 14px; border-bottom:1px solid #f1f5f9; text-align:left; font-weight:${opts.bold ? "700" : "500"}; white-space:nowrap;">${label}</th>
        ${cols.map((c) => {
          const val = field === "netCash" ? (c.netCash ?? c.netCashFlow ?? "--") : c[field];
          const col = typeof opts.colorFn === "function" ? opts.colorFn(val) : (opts.muted ? "#64748b" : "#0f172a");
          return `<td style="padding:10px 12px; text-align:right; border-bottom:1px solid #f1f5f9; font-weight:${opts.bold ? "700" : "400"}; color:${col}; white-space:nowrap;">${renderCfCell(c, field)}</td>`;
        }).join("")}
      </tr>`;
    return `
      <div style="overflow-x:auto; border:1px solid #e2e8f0; border-radius:8px;">
        <table class="stocks360-data-table" id="company-cashflow-table" style="font-size:0.88rem; width:100%; border-collapse:collapse; min-width:620px;">
          <thead>
            <tr style="background:#f8fafc;">
              <th scope="col" style="padding:10px 14px; text-align:left; border-bottom:1px solid #e2e8f0; font-weight:700; min-width:210px;">Activity</th>
              ${cols.map(c => `<th scope="col" style="padding:10px 12px; text-align:right; border-bottom:1px solid #e2e8f0; font-weight:700; white-space:nowrap;">${escapeHtml(String(c.year))}</th>`).join('')}
            </tr>
          </thead>
          <tbody>
            ${cfRowHtml("Cash from Operating Activity (CFO)", "cfo", { bold: true, colorFn: (v) => { const n = parseClientFilingNum(v); return !isNaN(n) && n < 0 ? "#dc2626" : "#16a34a"; } })}
            ${cfRowHtml("Cash from Investing Activity (CFI)", "cfi", { muted: true })}
            ${cfRowHtml("Cash from Financing Activity (CFF)", "cff", { muted: true })}
            ${hasCfField("capex") ? cfRowHtml("Capex (PPE &amp; Intangibles)", "capex", { muted: true }) : ""}
            ${hasCfField("freeCashFlow") ? cfRowHtml("Free Cash Flow (FCF)", "freeCashFlow", { bold: true, colorFn: (v) => { const n = parseClientFilingNum(v); return !isNaN(n) && n < 0 ? "#dc2626" : "#16a34a"; } }) : ""}
            ${hasCfField("dividendsPaid") ? cfRowHtml("Dividends Paid", "dividendsPaid", { muted: true }) : ""}
            ${hasCfField("taxPaid") ? cfRowHtml("Direct Taxes Paid", "taxPaid", { muted: true }) : ""}
            ${cfRowHtml("Net Cash Flow", "netCash", { bold: true, bg: "#fafafa", colorFn: (v) => { const n = parseClientFilingNum(v); return !isNaN(n) && n < 0 ? "#dc2626" : "#0f172a"; } })}
          </tbody>
        </table>
      </div>
    `;

    wirePeerCompareHandlers(stockResult, stock);
  }

  function extractFiscalPeriodKey(yearStr) {
    const s = String(yearStr || "").trim();
    if (!s || /^ttm$/i.test(s)) return null;
    const m = s.match(/(20\d{2}|\d{2})\s*$/);
    if (m) {
      const yy = m[1].length === 4 ? Number(m[1].slice(2)) : Number(m[1]);
      return { label: s, sortKey: yy };
    }
    return { label: s, sortKey: 0 };
  }

  function buildFinancialRatiosTableHtml(stock, isLoading, peerList) {
    const peers = Array.isArray(peerList) ? peerList : [];
    const qrList = Array.isArray(stock && stock.quarterlyResults) ? stock.quarterlyResults : [];
    const pnlList = Array.isArray(stock && stock.annualPnl) ? stock.annualPnl : [];
    const bsList = Array.isArray(stock && stock.balanceSheet) ? stock.balanceSheet : [];
    const cfList = Array.isArray(stock && stock.cashFlows) ? stock.cashFlows : [];

    if (qrList.length === 0 && pnlList.length === 0 && bsList.length === 0) {
      return `<div style="padding:16px; color:#64748b; background:#f8fafc; border-radius:8px;">${isLoading ? "Loading official NSE XBRL statements to compute ratios..." : "Financial &amp; efficiency ratios pending exchange filing."}</div>`;
    }

    // 1. Identify Latest Quarter, Previous Quarter, and Same Quarter Last Year strictly by month + (year - 1)
    const latestQ = qrList.length >= 1 ? qrList[qrList.length - 1] : null;
    const prevQ = qrList.length >= 2 ? qrList[qrList.length - 2] : null;
    let sameQLastYr = null;
    if (latestQ && latestQ.period) {
      const m = String(latestQ.period).trim().match(/^([A-Za-z]+)\s+(\d{2,4})$/);
      if (m) {
        const targetMon = m[1].toLowerCase().slice(0, 3);
        const yrNum = Number(m[2]);
        const prevYrStr = m[2].length === 4 ? String(yrNum - 1) : String(yrNum - 1).padStart(2, "0");
        sameQLastYr = qrList.find((q) => {
          const qm = String((q && q.period) || "").trim().match(/^([A-Za-z]+)\s+(\d{2,4})$/);
          return qm && qm[1].toLowerCase().slice(0, 3) === targetMon && qm[2] === prevYrStr;
        }) || null;
      }
    }

    function extractQMetric(q, key) {
      if (!q) return null;
      if (key === "npm") {
        const s = parseClientFilingNum(q.sales);
        const p = parseClientFilingNum(q.netProfit);
        return !isNaN(s) && s > 0 && !isNaN(p) ? (p / s) * 100 : null;
      }
      const raw = key === "opm" ? q.opm : key === "eps" ? q.eps : q[key];
      const n = parseClientFilingNum(raw);
      return !isNaN(n) ? n : null;
    }

    // 2. Align Annual P&L, Balance Sheet & Cash Flow cleanly by exact period (preferring Mar annual periods; pairing Sep half-year with TTM if no Mar BS exists)
    const normPeriodKey = (str) => String(str || "").trim().toUpperCase();
    function alignAnnualCols(pList, bList, cList) {
      const pArr = Array.isArray(pList) ? pList : [];
      const bArr = Array.isArray(bList) ? bList : [];
      const cArr = Array.isArray(cList) ? cList : [];
      const ttmRow = pArr.find((r) => r && /^ttm$/i.test(String(r.year || "").trim())) || null;
      const byPeriod = new Map();
      const ensurePeriod = (yearStr) => {
        const parsed = extractFiscalPeriodKey(yearStr);
        if (!parsed) return null;
        const key = normPeriodKey(parsed.label);
        const isMar = /^MAR\b/i.test(key);
        const monthOrd = isMar ? 3 : /^SEP\b/i.test(key) ? 9 : 1;
        if (!byPeriod.has(key)) {
          byPeriod.set(key, {
            label: parsed.label,
            sortKey: parsed.sortKey * 100 + monthOrd,
            isMar,
            pnl: null,
            bs: null,
            cf: null
          });
        }
        return byPeriod.get(key);
      };
      pArr.forEach((r) => { const e = ensurePeriod(r && r.year); if (e) e.pnl = r; });
      bArr.forEach((r) => { const e = ensurePeriod(r && r.year); if (e) e.bs = r; });
      cArr.forEach((r) => { const e = ensurePeriod(r && r.year); if (e) e.cf = r; });

      const marAligned = Array.from(byPeriod.values())
        .filter((c) => c.isMar && c.pnl && c.bs)
        .sort((a, b) => a.sortKey - b.sortKey);
      if (marAligned.length > 0) return marAligned;

      return Array.from(byPeriod.values())
        .filter((c) => c.bs || c.pnl)
        .sort((a, b) => a.sortKey - b.sortKey)
        .map((c) => (c.bs && !c.pnl && ttmRow ? { ...c, pnl: ttmRow } : c));
    }

    const annualCols = alignAnnualCols(pnlList, bsList, cfList);
    const latestAnnual = annualCols.length >= 1 ? annualCols[annualCols.length - 1] : null;
    const prevAnnual = annualCols.length >= 2 ? annualCols[annualCols.length - 2] : null;

    function computeAnnualMetrics(col) {
      if (!col) return {};
      const p = col.pnl || {};
      const b = col.bs || {};
      const f = col.cf || {};
      const sales = parseClientFilingNum(p.sales);
      const expenses = parseClientFilingNum(p.expenses);
      const opProfit = parseClientFilingNum(p.operatingProfit);
      const netProfit = parseClientFilingNum(p.netProfit);
      const eqCap = parseClientFilingNum(b.equityCapital);
      const reserves = parseClientFilingNum(b.reserves);
      const borrowings = parseClientFilingNum(b.borrowings);
      const fixedAssets = parseClientFilingNum(b.fixedAssets);
      const totalAssets = parseClientFilingNum(b.totalAssets);
      const cfo = parseClientFilingNum(f.cfo);
      const receivables = b.receivables !== undefined && b.receivables !== null ? parseClientFilingNum(b.receivables) : NaN;
      const inventory = b.inventory !== undefined && b.inventory !== null ? parseClientFilingNum(b.inventory) : NaN;
      const payables = b.payables !== undefined && b.payables !== null ? parseClientFilingNum(b.payables) : NaN;

      const equity = (!isNaN(eqCap) ? eqCap : 0) + (!isNaN(reserves) ? reserves : 0);
      const capEmployed = equity + (!isNaN(borrowings) ? borrowings : 0);

      const debtorDays = !isNaN(receivables) && sales > 0 ? (receivables / sales) * 365 : null;
      const invDays = !isNaN(inventory) && expenses > 0 ? (inventory / expenses) * 365 : null;
      const payDays = !isNaN(payables) && expenses > 0 ? (payables / expenses) * 365 : null;

      return {
        roe: !isNaN(netProfit) && equity > 0 ? (netProfit / equity) * 100 : null,
        roce: !isNaN(opProfit) && capEmployed > 0 ? (opProfit / capEmployed) * 100 : null,
        de: !isNaN(borrowings) && equity > 0 ? borrowings / equity : null,
        assetTurn: sales > 0 && totalAssets > 0 ? sales / totalAssets : null,
        fixedTurn: sales > 0 && fixedAssets > 0 ? sales / fixedAssets : null,
        cfoToPat: !isNaN(cfo) && netProfit > 0 ? cfo / netProfit : null,
        debtorDays,
        invDays,
        payDays,
        ccc: debtorDays !== null && payDays !== null ? debtorDays + (invDays !== null ? invDays : 0) - payDays : null
      };
    }

    const latestAnnMetrics = computeAnnualMetrics(latestAnnual);
    const prevAnnMetrics = computeAnnualMetrics(prevAnnual);

    function buildDeltaBadge(baseVal, latestVal, mode, higherIsBetter) {
      if (baseVal === null || baseVal === undefined || latestVal === null || latestVal === undefined) {
        return "";
      }
      let diffText = "";
      let improved = null;
      if (mode === "relPct") {
        if (Math.abs(baseVal) > 0) {
          const pct = ((latestVal - baseVal) / Math.abs(baseVal)) * 100;
          if (Math.abs(pct) >= 0.2) {
            diffText = `${pct > 0 ? "+" : ""}${pct.toFixed(1)}%`;
            improved = higherIsBetter ? pct > 0 : pct < 0;
          } else {
            diffText = "0.0%";
          }
        }
      } else if (mode === "absPct") {
        const diff = latestVal - baseVal;
        if (Math.abs(diff) >= 0.1) {
          diffText = `${diff > 0 ? "+" : ""}${diff.toFixed(1)}%`;
          improved = higherIsBetter ? diff > 0 : diff < 0;
        } else {
          diffText = "0.0%";
        }
      } else if (mode === "absX") {
        const diff = latestVal - baseVal;
        if (Math.abs(diff) >= 0.02) {
          diffText = `${diff > 0 ? "+" : ""}${diff.toFixed(2)}x`;
          improved = higherIsBetter ? diff > 0 : diff < 0;
        } else {
          diffText = "0.00x";
        }
      } else if (mode === "absDays") {
        const diff = Math.round(latestVal - baseVal);
        if (Math.abs(diff) >= 1) {
          diffText = `${diff > 0 ? "+" : ""}${diff}d`;
          improved = higherIsBetter ? diff > 0 : diff < 0;
        } else {
          diffText = "0d";
        }
      }
      if (!diffText) return "";
      const pillStyle =
        improved === true
          ? "background:#dcfce7; color:#166534;"
          : improved === false
          ? "background:#fef2f2; color:#991b1b;"
          : "background:#f1f5f9; color:#475569;";
      return `<span style="display:inline-block; margin-left:6px; padding:1px 6px; border-radius:999px; font-size:0.74rem; font-weight:700; ${pillStyle}">${escapeHtml(diffText)}</span>`;
    }

    function formatInlineCompareCell(baseVal, latestVal, fmtFn, mode, higherIsBetter) {
      if (baseVal === null || baseVal === undefined) {
        return `<span style="color:#94a3b8;">--</span>`;
      }
      const valHtml = `<span style="font-weight:600; color:#0f172a;">${escapeHtml(fmtFn(baseVal))}</span>`;
      const badge = buildDeltaBadge(baseVal, latestVal, mode, higherIsBetter);
      return `${valHtml}${badge}`;
    }

    const quarterlyRows = [
      { label: "Sales (₹ Cr)", key: "sales", src: "q", fmt: (v) => `₹ ${Math.round(v).toLocaleString("en-IN")}` },
      { label: "Operating Profit (₹ Cr)", key: "operatingProfit", src: "q", fmt: (v) => `₹ ${Math.round(v).toLocaleString("en-IN")}` },
      { label: "Operating Margin (OPM %)", key: "opm", src: "q", fmt: (v) => `${v.toFixed(1)}%` },
      { label: "Net Profit (₹ Cr)", key: "netProfit", src: "q", fmt: (v) => `₹ ${Math.round(v).toLocaleString("en-IN")}` },
      { label: "Net Profit Margin (NPM %)", key: "npm", src: "q", fmt: (v) => `${v.toFixed(1)}%` },
      { label: "EPS (₹)", key: "eps", src: "q", fmt: (v) => `₹ ${v.toFixed(2)}` }
    ];

    const annualRatioRows = [
      { label: "ROE %", key: "roe", src: "a", fmt: (v) => `${v.toFixed(1)}%` },
      { label: "ROCE %", key: "roce", src: "a", fmt: (v) => `${v.toFixed(1)}%` },
      { label: "Debt / Equity (x)", key: "de", src: "a", fmt: (v) => `${v.toFixed(2)}x` },
      { label: "Asset Turnover (x)", key: "assetTurn", src: "a", fmt: (v) => `${v.toFixed(2)}x` },
      { label: "Fixed Asset Turnover (x)", key: "fixedTurn", src: "a", fmt: (v) => `${v.toFixed(2)}x` },
      { label: "CFO / Net Profit (x)", key: "cfoToPat", src: "a", fmt: (v) => `${v.toFixed(2)}x` },
      { label: "Debtor Days", key: "debtorDays", src: "a", fmt: (v) => `${Math.round(v)}d` },
      { label: "Inventory Days", key: "invDays", src: "a", fmt: (v) => `${Math.round(v)}d` },
      { label: "Payable Days", key: "payDays", src: "a", fmt: (v) => `${Math.round(v)}d` },
      { label: "Cash Conversion Cycle", key: "ccc", src: "a", fmt: (v) => `${Math.round(v)}d` }
    ];

    const allRatioDefs = [...quarterlyRows, ...annualRatioRows];
    const latestHeaderLabel =
      latestQ && latestQ.period
        ? latestQ.period
        : latestAnnual && latestAnnual.label
        ? latestAnnual.label
        : "Latest Period";

    const rowsHtml = [];
    allRatioDefs.forEach((r) => {
      if (peers.length === 0) {
        const val =
          r.src === "q"
            ? extractQMetric(latestQ, r.key)
            : (latestAnnMetrics[r.key] !== undefined ? latestAnnMetrics[r.key] : null);
        if (val === null || val === undefined) return;
        const idx = rowsHtml.length;
        rowsHtml.push(`
          <tr style="background:${idx % 2 === 0 ? "#ffffff" : "#f8fafc"}; border-bottom:1px solid #f1f5f9;">
            <th scope="row" style="padding:10px 14px; text-align:left; font-weight:600; color:#0f172a; white-space:nowrap;">${r.label}</th>
            <td style="padding:10px 14px; text-align:right; font-weight:700; color:#0f172a; white-space:nowrap;">${escapeHtml(r.fmt(val))}</td>
          </tr>`);
        return;
      }

      const allCos = [stock, ...peers];
      const vals = [];
      let allHaveValue = true;
      allCos.forEach((co) => {
        let val = null;
        if (r.src === "q") {
          const qArr = Array.isArray(co.quarterlyResults) ? co.quarterlyResults : [];
          const lMatch = latestQ && latestQ.period ? findMatchingPeriodItem(qArr, "period", latestQ.period) : qArr[qArr.length - 1];
          val = extractQMetric(lMatch, r.key);
        } else {
          const coCols = alignAnnualCols(co.annualPnl, co.balanceSheet, co.cashFlows);
          const coLatCol = (latestAnnual && coCols.find((c) => normPeriodKey(c.label) === normPeriodKey(latestAnnual.label)))
            || (coCols.length >= 1 ? coCols[coCols.length - 1] : null);
          const lm = computeAnnualMetrics(coLatCol);
          val = lm[r.key] !== undefined ? lm[r.key] : null;
        }
        if (val === null || val === undefined || !isFinite(val)) allHaveValue = false;
        vals.push(val);
      });
      if (!allHaveValue) return;
      const idx = rowsHtml.length;
      rowsHtml.push(`
        <tr style="background:${idx % 2 === 0 ? "#ffffff" : "#f8fafc"}; border-bottom:1px solid #f1f5f9;">
          <th scope="row" style="padding:10px 14px; text-align:left; font-weight:600; color:#0f172a; white-space:nowrap;">${r.label}</th>
          ${vals.map((v, cIdx) => `<td style="padding:10px 14px; text-align:right; font-weight:${cIdx === 0 ? "700" : "600"}; color:${cIdx === 0 ? "#1d4ed8" : "#0f172a"}; white-space:nowrap;">${escapeHtml(r.fmt(v))}</td>`).join("")}
        </tr>`);
    });

    if (rowsHtml.length === 0) {
      return `<div style="padding:16px; color:#64748b; background:#f8fafc; border-radius:8px;">${peers.length > 0 ? "No common ratios available across the selected companies." : "Financial &amp; efficiency ratios pending exchange filing."}</div>`;
    }

    const ratioHeadersHtml = peers.length === 0
      ? `<th scope="col" style="padding:10px 14px; text-align:right; border-bottom:1px solid #e2e8f0; font-weight:700; white-space:nowrap;">Latest (${escapeHtml(latestHeaderLabel)})</th>`
      : [stock, ...peers].map((co, cIdx) => `<th scope="col" style="padding:10px 14px; text-align:right; border-bottom:1px solid #e2e8f0; font-weight:700; color:${cIdx === 0 ? "#1d4ed8" : "#0f172a"}; white-space:nowrap;">${escapeHtml(co.symbol)} <span style="font-size:0.75rem; font-weight:600; color:#64748b;">(${escapeHtml(latestHeaderLabel)})</span></th>`).join("");

    return `
      <div style="overflow-x:auto; border:1px solid #e2e8f0; border-radius:8px;">
        <table class="stocks360-data-table" id="company-ratios-table" aria-label="Financial and Efficiency Ratios" style="font-size:0.88rem; width:100%; border-collapse:collapse;">
          <thead>
            <tr style="background:#f8fafc;">
              <th scope="col" style="padding:10px 14px; text-align:left; border-bottom:1px solid #e2e8f0; font-weight:700; min-width:220px;">Ratio / Metric</th>
              ${ratioHeadersHtml}
            </tr>
          </thead>
          <tbody>
            ${rowsHtml.join("")}
          </tbody>
        </table>
      </div>
    `;

    wirePeerCompareHandlers(stockResult, stock);
  }

  function matchAmcForMutualFundsLink(holderName) {
    const clean = String(holderName || "").toUpperCase().replace(/[^A-Z0-9\s]/g, " ").replace(/\s+/g, " ").trim();
    if (!clean) return null;
    const amcRules = [
      { re: /\bBARODA\s+BNP\b/, label: "Baroda BNP Paribas MF", amcParam: "Baroda BNP" },
      { re: /\bADITYA\s+BIRLA\b/, label: "Aditya Birla Sun Life MF", amcParam: "Aditya Birla" },
      { re: /\bCANARA\s+ROBECO\b|\bCANARA\b/, label: "Canara Robeco MF", amcParam: "Canara" },
      { re: /\bPARAG\s+PARIKH\b|\bPPFAS\b/, label: "PPFAS Mutual Fund", amcParam: "PPFAS" },
      { re: /ICICI\s+PRUDENTIAL/, label: "ICICI Prudential MF", amcParam: "ICICI Prudential" },
      { re: /\bNIPPON\b/, label: "Nippon India MF", amcParam: "Nippon" },
      { re: /\bMOTILAL\b/, label: "Motilal Oswal MF", amcParam: "Motilal" },
      { re: /\bJM\s+FINANCIAL\b/, label: "JM Financial MF", amcParam: "JM Financial" },
      { re: /\b360\s+ONE\b/, label: "360 ONE Mutual Fund", amcParam: "360 ONE" },
      { re: /\bQUANTUM\b/, label: "Quantum Mutual Fund", amcParam: "Quantum" },
      { re: /\bQUANT\b/, label: "Quant Mutual Fund", amcParam: "Quant" },
      { re: /\bSBI\b/, label: "SBI Mutual Fund", amcParam: "SBI" },
      { re: /\bHDFC\b/, label: "HDFC Mutual Fund", amcParam: "HDFC" },
      { re: /\bUTI\b/, label: "UTI Mutual Fund", amcParam: "UTI" },
      { re: /\bKOTAK\b/, label: "Kotak Mahindra MF", amcParam: "Kotak" },
      { re: /\bAXIS\b/, label: "Axis Mutual Fund", amcParam: "Axis" },
      { re: /\bMIRAE\b/, label: "Mirae Asset MF", amcParam: "Mirae" },
      { re: /\bDSP\b/, label: "DSP Mutual Fund", amcParam: "DSP" },
      { re: /\bTATA\b/, label: "Tata Mutual Fund", amcParam: "Tata" },
      { re: /\bFRANKLIN\b/, label: "Franklin Templeton MF", amcParam: "Franklin" },
      { re: /\bSUNDARAM\b/, label: "Sundaram Mutual Fund", amcParam: "Sundaram" },
      { re: /\bINVESCO\b/, label: "Invesco Mutual Fund", amcParam: "Invesco" },
      { re: /\bBANDHAN\b/, label: "Bandhan Mutual Fund", amcParam: "Bandhan" },
      { re: /\bHSBC\b/, label: "HSBC Mutual Fund", amcParam: "HSBC" },
      { re: /\bEDELWEISS\b/, label: "Edelweiss Mutual Fund", amcParam: "Edelweiss" },
      { re: /\bLIC\b/, label: "LIC Mutual Fund", amcParam: "LIC" },
      { re: /\bPGIM\b/, label: "PGIM India MF", amcParam: "PGIM" },
      { re: /\bWHITEOAK\b/, label: "WhiteOak Capital MF", amcParam: "WhiteOak" },
      { re: /\bMAHINDRA\b/, label: "Mahindra Manulife MF", amcParam: "Mahindra" },
      { re: /\bUNION\b/, label: "Union Mutual Fund", amcParam: "Union" }
    ];
    for (let i = 0; i < amcRules.length; i++) {
      if (amcRules[i].re.test(clean)) {
        return { label: amcRules[i].label, amcParam: amcRules[i].amcParam };
      }
    }
    return null;
  }

  function getLatestSeriesValue(series, qs) {
    const arr = Array.isArray(series) ? series : [];
    let idx = -1;
    for (let i = arr.length - 1; i >= 0; i--) {
      if (typeof arr[i] === "number" && Number.isFinite(arr[i])) {
        idx = i;
        break;
      }
    }
    const val = idx >= 0 ? arr[idx] : null;
    const prev = idx > 0 && typeof arr[idx - 1] === "number" ? arr[idx - 1] : null;
    const qoq = val !== null && prev !== null ? Number((val - prev).toFixed(2)) : null;
    const label = idx >= 0 && Array.isArray(qs) && qs[idx] ? qs[idx] : "Latest Quarter";
    return { val, prev, qoq, idx, label };
  }

  function normalizeInstitutionalHolders(rawList, qs, latestQLabel, includeAmcLinks) {
    const lastQuarterIdx = Array.isArray(qs) && qs.length > 0 ? qs.length - 1 : -1;
    return (Array.isArray(rawList) ? rawList : [])
      .map((h) => {
        if (!h) return null;
        const hist = Array.isArray(h.history) ? h.history : [];
        let lastHIdx = -1;
        for (let i = hist.length - 1; i >= 0; i--) {
          if (typeof hist[i] === "number" && Number.isFinite(hist[i])) {
            lastHIdx = i;
            break;
          }
        }
        const activeInLatest = lastQuarterIdx >= 0 && lastHIdx === lastQuarterIdx;
        const stakePct = lastHIdx >= 0
          ? hist[lastHIdx]
          : (typeof h.pct === "number" && Number.isFinite(h.pct) ? h.pct : null);
        const prevStake = lastHIdx > 0 && typeof hist[lastHIdx - 1] === "number" ? hist[lastHIdx - 1] : null;
        const qoq = stakePct !== null && prevStake !== null ? Number((stakePct - prevStake).toFixed(2)) : null;
        const asOfQuarter = lastHIdx >= 0 && qs[lastHIdx] ? qs[lastHIdx] : latestQLabel;
        const isMutualFund = h.subCategory === "Mutual Funds" || /mutual\s*fund/i.test(String(h.name || ""));
        const amcMatch = includeAmcLinks && isMutualFund ? matchAmcForMutualFundsLink(h.name) : null;
        return {
          name: String(h.name || "").trim(),
          category: String(h.subCategory || (includeAmcLinks ? "Domestic Institution" : "FPI / FII")).trim(),
          stakePct,
          qoq,
          activeInLatest,
          asOfQuarter,
          isMutualFund,
          amcMatch
        };
      })
      .filter((h) => h && h.name && h.stakePct !== null && h.stakePct >= 1)
      .sort((a, b) => {
        if (a.activeInLatest !== b.activeInLatest) return a.activeInLatest ? -1 : 1;
        return (b.stakePct || 0) - (a.stakePct || 0);
      });
  }

  function buildInstitutionalTableHtml(title, regionLabel, holders, showActionCol, emptyNote, fmtDelta) {
    if (!holders || holders.length === 0) {
      return `
        <h4 style="margin:0 0 8px 0; font-size:0.96rem; color:#0f172a; font-weight:800;">${escapeHtml(title)}</h4>
        <p style="margin:0 0 16px 0; padding:12px 14px; background:#f8fafc; border:1px solid #e2e8f0; border-radius:8px; font-size:0.86rem; color:#475569;">
          ${escapeHtml(emptyNote)}
        </p>
      `;
    }

    return `
      <h4 style="margin:0 0 8px 0; font-size:0.96rem; color:#0f172a; font-weight:800;">${escapeHtml(title)}</h4>
      <div class="table-responsive-wrapper" style="overflow-x:auto; border:1px solid #e2e8f0; border-radius:8px; margin-bottom:16px;">
        <table class="stocks360-data-table" style="width:100%; border-collapse:collapse; font-size:0.86rem; min-width:580px;">
          <thead>
            <tr style="background:#f8fafc; border-bottom:1px solid #e2e8f0; color:#475569; font-size:0.75rem; text-transform:uppercase;">
              <th scope="col" style="padding:9px 12px; text-align:left;">Institution Name</th>
              <th scope="col" style="padding:9px 12px; text-align:left;">Category</th>
              <th scope="col" style="padding:9px 12px; text-align:right;">Latest Stake (%)</th>
              <th scope="col" style="padding:9px 12px; text-align:right;">QoQ Change</th>
              ${showActionCol ? `<th scope="col" style="padding:9px 12px; text-align:right;">Mutual Fund Schemes</th>` : ""}
            </tr>
          </thead>
          <tbody>
            ${holders
              .map((h, idx) => {
                const bg = idx % 2 === 0 ? "#ffffff" : "#f8fafc";
                const qCol = h.qoq === null ? "#475569" : h.qoq >= 0 ? "#15803d" : "#b91c1c";
                let actionCell = "";
                if (showActionCol) {
                  const linkHtml = h.amcMatch
                    ? `<a href="mutual-funds.html?amc=${encodeURIComponent(h.amcMatch.amcParam)}" target="_blank" rel="noopener noreferrer" style="font-weight:700; color:#1d4ed8; text-decoration:underline;">View ${escapeHtml(h.amcMatch.label)}</a>`
                    : (h.isMutualFund
                      ? `<a href="mutual-funds.html" target="_blank" rel="noopener noreferrer" style="font-weight:600; color:#475569; text-decoration:underline;">MF Explorer</a>`
                      : `<span style="color:#94a3b8;">&mdash;</span>`);
                  actionCell = `<td style="padding:9px 12px; text-align:right; white-space:nowrap;">${linkHtml}</td>`;
                }
                return `
                  <tr style="background:${bg}; border-bottom:1px solid #f1f5f9;">
                    <td style="padding:9px 12px; color:#0f172a; font-weight:700;">
                      ${escapeHtml(h.name)}
                      ${!h.activeInLatest && h.asOfQuarter ? `<div style="font-size:0.74rem; color:#64748b; font-weight:500;">Last reported &ge; 1% in ${escapeHtml(h.asOfQuarter)}</div>` : ""}
                    </td>
                    <td style="padding:9px 12px; color:#475569; font-weight:600; white-space:nowrap;">${escapeHtml(h.category)}</td>
                    <td style="padding:9px 12px; text-align:right; color:#0f172a; font-weight:800; white-space:nowrap;">${h.stakePct.toFixed(2)}%</td>
                    <td style="padding:9px 12px; text-align:right; color:${qCol}; font-weight:700; white-space:nowrap;">${h.qoq !== null ? fmtDelta(h.qoq) : (h.activeInLatest ? '<span style="display:inline-block; padding:1px 6px; border-radius:4px; background:#eff6ff; color:#1d4ed8; font-size:0.74rem; font-weight:700;">New</span>' : '<span style="display:inline-block; padding:1px 6px; border-radius:4px; background:#fef3c7; color:#92400e; font-size:0.74rem; font-weight:700;">&lt;1%</span>')}</td>
                    ${actionCell}
                  </tr>
                `;
              })
              .join("")}
          </tbody>
        </table>
      </div>
    `;

    wirePeerCompareHandlers(stockResult, stock);
  }

  function buildInstitutionalHoldingsModalHtml(stock, isLoading) {
    const sh = stock && stock.shareholding && typeof stock.shareholding === "object" ? stock.shareholding : null;
    const headerHtml = `
      <div style="display:flex; justify-content:space-between; align-items:flex-start; flex-wrap:wrap; gap:12px; margin-bottom:16px; padding-bottom:12px; border-bottom:1px solid #e2e8f0;">
        <div>
          <h3 id="institutional-holdings-modal-heading" tabindex="-1" style="margin:0; font-size:1.22rem; color:#0f172a; font-weight:800;">
            Institutional Holdings in ${escapeHtml(stock ? stock.name : "")}
          </h3>
          <p style="margin:4px 0 0 0; font-size:0.82rem; color:#475569;">
            Major non-promoter institutional investors holding 1% or more stake. Press Esc or Close to return.
          </p>
        </div>
        <button type="button" id="btn-close-institutional-holdings" style="padding:7px 14px; border-radius:7px; border:1px solid #0f172a; background:#0f172a; color:#ffffff; font-weight:700; font-size:0.84rem; cursor:pointer;">
          Close
        </button>
      </div>
    `;

    wirePeerCompareHandlers(stockResult, stock);

    if (!sh) {
      return `
        <div class="stocks360-modal-dialog" role="document">
          ${headerHtml}
          <div style="padding:14px 16px; background:#f8fafc; border:1px solid #e2e8f0; border-radius:8px; color:#475569; font-size:0.9rem;">
            ${isLoading ? "Loading official quarterly Institutional shareholding disclosures..." : "Official quarterly Institutional shareholding data is pending exchange filing for this company."}
          </div>
        </div>
      `;
    }

    const qs = Array.isArray(sh.quarters) ? sh.quarters : [];
    const series = sh.series && typeof sh.series === "object" ? sh.series : {};
    const fmtDelta = (d) => (d === null ? "--" : `${d > 0 ? "+" : ""}${d.toFixed(2)}%`);

    const fiiStat = getLatestSeriesValue(series.fii, qs);
    const diiStat = getLatestSeriesValue(series.dii, qs);
    const mfStat = getLatestSeriesValue(series.diiMutualFunds, qs);
    const latestQLabel = diiStat.val !== null ? diiStat.label : (fiiStat.val !== null ? fiiStat.label : (qs[qs.length - 1] || "Latest Quarter"));

    const combinedInstPct = (fiiStat.val !== null || diiStat.val !== null)
      ? Number(((fiiStat.val || 0) + (diiStat.val || 0)).toFixed(2))
      : null;

    const rawDii = sh.holders && Array.isArray(sh.holders.dii) ? sh.holders.dii : [];
    const rawFii = sh.holders && Array.isArray(sh.holders.fii) ? sh.holders.fii : [];
    const diiHolders = normalizeInstitutionalHolders(rawDii, qs, latestQLabel, true);
    const fiiHolders = normalizeInstitutionalHolders(rawFii, qs, latestQLabel, false);

    const summaryCardsHtml = `
      <div style="display:grid; grid-template-columns:repeat(auto-fit, minmax(190px, 1fr)); gap:10px; margin-bottom:16px;">
        <div style="background:#f8fafc; border:1px solid #e2e8f0; border-radius:8px; padding:10px 12px;">
          <div style="font-size:0.74rem; color:#475569; font-weight:700; text-transform:uppercase;">Combined Institutional (FII + DII)</div>
          <div style="font-size:1.22rem; font-weight:800; color:#0f172a; margin-top:3px;">${combinedInstPct !== null ? `${combinedInstPct.toFixed(2)}%` : "--"}</div>
          <div style="font-size:0.75rem; color:#64748b;">As of ${escapeHtml(latestQLabel)}</div>
        </div>
        <div style="background:#f8fafc; border:1px solid #e2e8f0; border-radius:8px; padding:10px 12px;">
          <div style="font-size:0.74rem; color:#475569; font-weight:700; text-transform:uppercase;">Domestic Institutions (DII)</div>
          <div style="font-size:1.22rem; font-weight:800; color:#0f172a; margin-top:3px;">${diiStat.val !== null ? `${diiStat.val.toFixed(2)}%` : "--"}</div>
          <div style="font-size:0.75rem; color:${diiStat.qoq === null ? "#64748b" : diiStat.qoq >= 0 ? "#15803d" : "#b91c1c"}; font-weight:600;">
            ${diiHolders.length} named &ge;1% &bull; QoQ: ${fmtDelta(diiStat.qoq)}
          </div>
        </div>
        <div style="background:#f8fafc; border:1px solid #e2e8f0; border-radius:8px; padding:10px 12px;">
          <div style="font-size:0.74rem; color:#475569; font-weight:700; text-transform:uppercase;">Foreign Institutions (FII / FPI)</div>
          <div style="font-size:1.22rem; font-weight:800; color:#0f172a; margin-top:3px;">${fiiStat.val !== null ? `${fiiStat.val.toFixed(2)}%` : "--"}</div>
          <div style="font-size:0.75rem; color:${fiiStat.qoq === null ? "#64748b" : fiiStat.qoq >= 0 ? "#15803d" : "#b91c1c"}; font-weight:600;">
            ${fiiHolders.length} named &ge;1% &bull; QoQ: ${fmtDelta(fiiStat.qoq)}
          </div>
        </div>
      </div>
    `;

    wirePeerCompareHandlers(stockResult, stock);

    const diiTableHtml = buildInstitutionalTableHtml(
      `Domestic Institutional Investors (DII ≥ 1% Stake)`,
      "Domestic Institutional Investors holding 1 percent or more",
      diiHolders,
      true,
      diiStat.val && diiStat.val > 0
        ? `Total DII ownership is ${diiStat.val.toFixed(2)}%, distributed across funds/institutions individually holding below the 1% quarterly disclosure threshold.`
        : "No Domestic Institutional Investor (DII) holdings ≥ 1% reported in the latest quarterly shareholding filing.",
      fmtDelta
    );

    const fiiTableHtml = buildInstitutionalTableHtml(
      `Foreign Institutional Investors (FII / FPI ≥ 1% Stake)`,
      "Foreign Institutional Investors holding 1 percent or more",
      fiiHolders,
      false,
      fiiStat.val && fiiStat.val > 0
        ? `Total FII/FPI ownership is ${fiiStat.val.toFixed(2)}%, distributed across foreign funds individually holding below the 1% quarterly disclosure threshold.`
        : "No Foreign Institutional Investor (FII / FPI) holdings ≥ 1% reported in the latest quarterly shareholding filing.",
      fmtDelta
    );

    const fiiSeries = Array.isArray(series.fii) ? series.fii : [];
    const diiSeries = Array.isArray(series.dii) ? series.dii : [];
    const mfSeries = Array.isArray(series.diiMutualFunds) ? series.diiMutualFunds : [];
    const trendCols = [];
    for (let i = 0; i < qs.length; i++) {
      const fVal = typeof fiiSeries[i] === "number" && Number.isFinite(fiiSeries[i]) ? fiiSeries[i] : null;
      const dVal = typeof diiSeries[i] === "number" && Number.isFinite(diiSeries[i]) ? diiSeries[i] : null;
      const mVal = typeof mfSeries[i] === "number" && Number.isFinite(mfSeries[i]) ? mfSeries[i] : null;
      if (fVal !== null || dVal !== null || mVal !== null) {
        trendCols.push({ q: qs[i], fVal, dVal, mVal });
      }
    }

    const trendPrev = trendCols.length >= 2 ? trendCols[trendCols.length - 2] : null;
    const trendCurr = trendCols.length >= 2 ? trendCols[trendCols.length - 1] : null;
    const trendHtml = trendCols.length > 0
      ? `
        <h4 style="margin:0 0 8px 0; font-size:0.96rem; color:#0f172a; font-weight:800;">Quarterly Institutional Ownership Trend</h4>
        <div class="table-responsive-wrapper" style="overflow-x:auto; border:1px solid #e2e8f0; border-radius:8px; margin-bottom:12px;">
          <table class="stocks360-data-table" style="width:100%; border-collapse:collapse; font-size:0.82rem; min-width:520px;">
            <thead>
              <tr style="background:#f8fafc; border-bottom:1px solid #e2e8f0; color:#475569;">
                <th scope="col" style="padding:8px 10px; text-align:left;">Category</th>
                ${trendCols.map((p) => `<th scope="col" style="padding:8px 10px; text-align:right; white-space:nowrap;">${escapeHtml(p.q)}</th>`).join("")}
                ${trendCols.length >= 2 ? `<th scope="col" style="padding:8px 10px; text-align:right; white-space:nowrap;">QoQ Change</th>` : ""}
              </tr>
            </thead>
            <tbody>
              <tr style="background:#ffffff; border-bottom:1px solid #f1f5f9;">
                <td style="padding:8px 10px; font-weight:700; color:#0f172a; white-space:nowrap;">FII / FPI Total</td>
                ${trendCols.map((p) => `<td style="padding:8px 10px; text-align:right; font-weight:700; color:#0f172a; white-space:nowrap;">${p.fVal !== null ? `${p.fVal.toFixed(2)}%` : "--"}</td>`).join("")}
                ${trendCols.length >= 2 ? buildShareholdingQoqCell(trendPrev.fVal, trendCurr.fVal, true) : ""}
              </tr>
              <tr style="background:#f8fafc; border-bottom:1px solid #f1f5f9;">
                <td style="padding:8px 10px; font-weight:700; color:#0f172a; white-space:nowrap;">DII Total</td>
                ${trendCols.map((p) => `<td style="padding:8px 10px; text-align:right; font-weight:700; color:#0f172a; white-space:nowrap;">${p.dVal !== null ? `${p.dVal.toFixed(2)}%` : "--"}</td>`).join("")}
                ${trendCols.length >= 2 ? buildShareholdingQoqCell(trendPrev.dVal, trendCurr.dVal, true) : ""}
              </tr>
              <tr style="background:#ffffff;">
                <td style="padding:8px 10px; font-weight:700; color:#1d4ed8; white-space:nowrap;">Mutual Funds (within DII)</td>
                ${trendCols.map((p) => `<td style="padding:8px 10px; text-align:right; font-weight:700; color:#1d4ed8; white-space:nowrap;">${p.mVal !== null ? `${p.mVal.toFixed(2)}%` : "--"}</td>`).join("")}
                ${trendCols.length >= 2 ? buildShareholdingQoqCell(trendPrev.mVal, trendCurr.mVal, true) : ""}
              </tr>
            </tbody>
          </table>
        </div>
      `
      : "";

    return `
      <div class="stocks360-modal-dialog" role="document">
        ${headerHtml}
        ${summaryCardsHtml}
        ${diiTableHtml}
        ${fiiTableHtml}
        ${trendHtml}
        <p style="margin:0; font-size:0.78rem; color:#64748b;">
          Based on quarterly exchange shareholding filings (institutions holding 1% or more).
          ${mfStat.val !== null ? `Mutual Funds represent ${mfStat.val.toFixed(2)}% within DII.` : ""}
        </p>
      </div>
    `;

    wirePeerCompareHandlers(stockResult, stock);
  }

  function buildShareholdingQoqCell(prevVal, currVal, isBold = false) {
    const p = prevVal !== null && prevVal !== undefined && prevVal !== "" && !isNaN(Number(prevVal)) ? Number(prevVal) : null;
    const c = currVal !== null && currVal !== undefined && currVal !== "" && !isNaN(Number(currVal)) ? Number(currVal) : null;
    const fw = isBold ? "700" : "600";
    let html = '<span style="color:#94a3b8;">--</span>';
    if (c !== null && p !== null) {
      const diff = Number((c - p).toFixed(2));
      const color = diff > 0 ? "#15803d" : (diff < 0 ? "#b91c1c" : "#64748b");
      const sign = diff > 0 ? "+" : "";
      html = `<span style="color:${color}; font-weight:${fw};">${sign}${diff.toFixed(2)}%</span>`;
    } else if (c !== null && c > 0 && p === null) {
      html = '<span style="display:inline-block; padding:1px 6px; border-radius:4px; background:#eff6ff; color:#1d4ed8; font-size:0.74rem; font-weight:700;">New</span>';
    } else if (c === null && p !== null && p > 0) {
      html = '<span style="display:inline-block; padding:1px 6px; border-radius:4px; background:#fef3c7; color:#92400e; font-size:0.74rem; font-weight:700;">&lt;1%</span>';
    }
    return `<td style="padding:8px 12px; text-align:right; border-bottom:1px solid #f1f5f9; white-space:nowrap;">${html}</td>`;
  }

  function buildShareholdingHtml(shareholding, isLoading, stockSymbol, peerList) {
    const peers = Array.isArray(peerList) ? peerList : [];
    if (peers.length > 0) {
      const getShpVal = (shpObj, key) => {
        if (!shpObj || typeof shpObj !== "object") return "--";
        if (Array.isArray(shpObj.quarters) && shpObj.quarters.length > 0 && shpObj.series && Array.isArray(shpObj.series[key])) {
          const arr = shpObj.series[key];
          const v = arr[arr.length - 1];
          return v !== null && v !== undefined && !isNaN(Number(v)) ? `${Number(v).toFixed(2)}%` : "--";
        }
        const raw = shpObj[key];
        if (raw === null || raw === undefined || raw === "") return "--";
        const n = parseFloat(String(raw).replace(/%/g, "").trim());
        return !isNaN(n) ? `${n.toFixed(2)}%` : String(raw);
      };
      const getShpQuarterLabel = (shpObj) => {
        if (shpObj && Array.isArray(shpObj.quarters) && shpObj.quarters.length > 0) {
          return String(shpObj.quarters[shpObj.quarters.length - 1] || "");
        }
        return "";
      };
      const allCos = [
        { symbol: stockSymbol || "Company", shareholding },
        ...peers.map((p) => ({ symbol: p.symbol, shareholding: p.shareholding }))
      ];
      const shpCats = filterCommonCompareRows(
        [
          { label: "Promoters & Promoter Group", key: "promoters" },
          { label: "FIIs / Foreign Institutions (FPI)", key: "fii" },
          { label: "DIIs / Domestic Institutions", key: "dii" },
          { label: "Public & Retail Shareholders", key: "public" }
        ],
        (cat) => allCos.map((c) => getShpVal(c.shareholding, cat.key)),
        true
      );
      if (shpCats.length === 0) {
        return `<div style="padding:16px; color:#64748b; background:#f8fafc; border-radius:8px;">No common shareholding categories available across the selected companies.</div>`;
      }
      return `
        <div style="overflow-x:auto; border:1px solid #e2e8f0; border-radius:8px; margin-bottom:14px;">
          <table class="stocks360-data-table" id="company-shareholding-table" style="font-size:0.86rem; width:100%; border-collapse:collapse;">
            <thead>
              <tr style="background:#f8fafc;">
                <th scope="col" style="padding:10px 14px; text-align:left; border-bottom:1px solid #e2e8f0; font-weight:700; min-width:240px;">Shareholder Category</th>
                ${allCos.map((c, cIdx) => {
                  const qLbl = getShpQuarterLabel(c.shareholding);
                  return `<th scope="col" style="padding:10px 14px; text-align:right; border-bottom:1px solid #e2e8f0; font-weight:700; color:${cIdx === 0 ? "#1d4ed8" : "#0f172a"}; white-space:nowrap;">${escapeHtml(c.symbol)}${qLbl ? ` <span style="font-size:0.75rem; font-weight:600; color:#64748b;">(${escapeHtml(qLbl)})</span>` : ""}</th>`;
                }).join("")}
              </tr>
            </thead>
            <tbody>
              ${shpCats.map((cat, idx) => `
                <tr style="background:${idx % 2 === 0 ? "#ffffff" : "#f8fafc"}; border-bottom:1px solid #f1f5f9;">
                  <th scope="row" style="padding:10px 14px; text-align:left; font-weight:600; color:#0f172a; white-space:nowrap;">${cat.label}</th>
                  ${allCos.map((c, cIdx) => `<td style="padding:10px 14px; text-align:right; font-weight:${cIdx === 0 ? "700" : "600"}; color:${cIdx === 0 ? "#1d4ed8" : "#0f172a"}; white-space:nowrap;">${escapeHtml(getShpVal(c.shareholding, cat.key))}</td>`).join("")}
                </tr>
              `).join("")}
            </tbody>
          </table>
        </div>
      `;
    }
    if (!shareholding || typeof shareholding !== "object" || !shareholding.promoters) {
      return `<div style="padding:16px; color:#64748b; background:#f8fafc; border-radius:8px;">${isLoading ? "Loading official NSE shareholding pattern..." : "Shareholding pattern pending official exchange filing."}</div>`;
    }

    const fmtPctCell = (val) => {
      if (val === null || val === undefined || val === "" || isNaN(Number(val))) return '<span style="color:#94a3b8;">--</span>';
      return `${Number(val).toFixed(2)}%`;
    };

    if (Array.isArray(shareholding.quarters) && shareholding.quarters.length > 0 && shareholding.series) {
      const qs = shareholding.quarters;
      const nQ = qs.length;
      const s = shareholding.series;
      const holders = shareholding.holders || {};
      const promHolders = Array.isArray(holders.promoters) ? holders.promoters : [];
      const fiiHolders = Array.isArray(holders.fii) ? holders.fii : [];
      const diiHolders = Array.isArray(holders.dii) ? holders.dii : [];
      const pubHolders = Array.isArray(holders.public) ? holders.public : [];

      const hasAnyNumeric = (arr) => Array.isArray(arr) && arr.some((v) => typeof v === "number" && v > 0);
      const hasFiiOrDii = Array.isArray(s.fii) && s.fii.some((v) => v !== null && v !== undefined);
      const hasDiiSub = hasAnyNumeric(s.diiMutualFunds) || hasAnyNumeric(s.diiInsurance) || hasAnyNumeric(s.diiPensionFunds);
      const hasGovt = hasAnyNumeric(s.government);
      const hasEmpTrust = hasAnyNumeric(s.employeeTrusts);
      const hasAnyNamedHolders = promHolders.length > 0 || fiiHolders.length > 0 || diiHolders.length > 0 || pubHolders.length > 0 || hasDiiSub;

      const buildSeriesCells = (arr, isBold = false, color = "#0f172a") => {
        const cells = qs.map((_, qi) => {
          const val = Array.isArray(arr) ? arr[qi] : null;
          return `<td style="padding:9px 12px; text-align:right; border-bottom:1px solid #f1f5f9; font-weight:${isBold ? "700" : "600"}; color:${color}; white-space:nowrap;">${fmtPctCell(val)}</td>`;
        }).join("");
        if (nQ < 2) return cells;
        const prev = Array.isArray(arr) ? arr[nQ - 2] : null;
        const curr = Array.isArray(arr) ? arr[nQ - 1] : null;
        return cells + buildShareholdingQoqCell(prev, curr, isBold);
      };

      const buildHolderRows = (groupKey, list, badgeBg, badgeColor) => {
        if (!Array.isArray(list) || list.length === 0) return "";
        return list.map((h) => {
          const hist = Array.isArray(h.history) && h.history.length === nQ
            ? h.history
            : qs.map((_, qi) => (qi === nQ - 1 ? h.pct : null));
          const subBadge = h.subCategory
            ? `<span style="font-size:0.68rem; font-weight:600; padding:1px 6px; border-radius:4px; background:${badgeBg}; color:${badgeColor}; margin-left:6px; white-space:nowrap;">${escapeHtml(h.subCategory)}</span>`
            : "";
          const qoqCell = nQ >= 2 ? buildShareholdingQoqCell(hist[nQ - 2], hist[nQ - 1], false) : "";
          return `
            <tr class="shp-holder-subrow" data-shp-parent="${escapeHtml(groupKey)}" style="background:#fcfdff;">
              <td style="padding:7px 12px 7px 32px; border-bottom:1px solid #f1f5f9; font-size:0.82rem; color:#334155; font-weight:500;">
                ${escapeHtml(h.name)}${subBadge}
              </td>
              ${hist.map((val) => `<td style="padding:7px 12px; text-align:right; border-bottom:1px solid #f1f5f9; font-size:0.82rem; color:#475569; white-space:nowrap;">${fmtPctCell(val)}</td>`).join("")}${qoqCell}
            </tr>
          `;
        }).join("");
      };

      const buildDiiCategorySubRows = () => {
        if (!hasDiiSub) return "";
        const subRows = [
          { label: "Mutual Funds (Category Total)", arr: s.diiMutualFunds },
          { label: "Insurance Companies (Category Total)", arr: s.diiInsurance },
          { label: "Provident & Pension Funds (Category Total)", arr: s.diiPensionFunds }
        ].filter((r) => hasAnyNumeric(r.arr));
        return subRows.map((r) => `
          <tr class="shp-holder-subrow" data-shp-parent="dii" style="background:#f8fafc;">
            <td style="padding:7px 12px 7px 26px; border-bottom:1px solid #f1f5f9; font-size:0.82rem; color:#0f172a; font-weight:600;">
              ${escapeHtml(r.label)}
            </td>
            ${qs.map((_, qi) => `<td style="padding:7px 12px; text-align:right; border-bottom:1px solid #f1f5f9; font-size:0.82rem; font-weight:600; color:#0f172a; white-space:nowrap;">${fmtPctCell(r.arr[qi])}</td>`).join("")}${nQ >= 2 ? buildShareholdingQoqCell(r.arr[nQ - 2], r.arr[nQ - 1], true) : ""}
          </tr>
        `).join("");
      };

      const renderCatToggleBtn = (groupKey, countLabel) => `
        <button type="button" class="shp-cat-toggle-btn" data-shp-group="${escapeHtml(groupKey)}" aria-expanded="true" title="Expand or collapse named ${escapeHtml(groupKey)} shareholders" style="margin-left:8px; padding:1px 7px; font-size:0.75rem; font-weight:700; color:#1d4ed8; background:#eff6ff; border:1px solid #bfdbfe; border-radius:4px; cursor:pointer;">
          <span class="shp-toggle-icon">&minus;</span> ${escapeHtml(countLabel)}
        </button>
      `;

      const latestIdx = nQ - 1;
      const latestProm = Number(s.promoters && s.promoters[latestIdx]) || 0;
      const latestFii = Number(s.fii && s.fii[latestIdx]) || 0;
      const latestDii = Number(s.dii && s.dii[latestIdx]) || 0;
      const latestGovt = Number(s.government && s.government[latestIdx]) || 0;
      const latestPub = Number(s.public && s.public[latestIdx]) || Math.max(0, Number((100 - latestProm - latestFii - latestDii - latestGovt).toFixed(2)));

      return `
        ${hasAnyNamedHolders ? `
          <div style="display:flex; justify-content:flex-end; margin-bottom:10px;">
            <button type="button" id="btn-toggle-all-shp-holders" data-expanded="true" style="padding:5px 12px; font-size:0.78rem; font-weight:700; color:#1d4ed8; background:#eff6ff; border:1px solid #bfdbfe; border-radius:6px; cursor:pointer;">
              Collapse Named Institutions (&minus;)
            </button>
          </div>
        ` : ""}
        <div style="overflow-x:auto; border:1px solid #e2e8f0; border-radius:8px; margin-bottom:14px;">
          <table class="stocks360-data-table" id="company-shareholding-table" style="font-size:0.86rem; width:100%; border-collapse:collapse; min-width:720px;">
            <thead>
              <tr style="background:#f8fafc;">
                <th style="padding:10px 14px; text-align:left; border-bottom:1px solid #e2e8f0; font-weight:700; min-width:260px;">Shareholder Category / Named Institution</th>
                ${qs.map((q) => `<th style="padding:10px 12px; text-align:right; border-bottom:1px solid #e2e8f0; font-weight:700; white-space:nowrap;">${escapeHtml(q)}</th>`).join("")}
                ${nQ >= 2 ? `<th style="padding:10px 12px; text-align:right; border-bottom:1px solid #e2e8f0; font-weight:700; white-space:nowrap;">QoQ Change</th>` : ""}
              </tr>
            </thead>
            <tbody>
              <tr>
                <td style="padding:10px 14px; border-bottom:1px solid #f1f5f9; font-weight:700; color:#0f172a;">
                  <span style="display:inline-block; width:9px; height:9px; border-radius:50%; background:#2563eb; margin-right:8px;"></span>Promoters &amp; Promoter Group
                  ${promHolders.length > 0 ? renderCatToggleBtn("promoters", `${promHolders.length} named`) : ""}
                </td>
                ${buildSeriesCells(s.promoters, true, "#0f172a")}
              </tr>
              ${buildHolderRows("promoters", promHolders, "#dbeafe", "#1e40af")}

              ${hasFiiOrDii ? `
                <tr>
                  <td style="padding:10px 14px; border-bottom:1px solid #f1f5f9; font-weight:700; color:#0f172a;">
                    <span style="display:inline-block; width:9px; height:9px; border-radius:50%; background:#7c3aed; margin-right:8px;"></span>FIIs / Foreign Institutions (FPI)
                    ${fiiHolders.length > 0 ? renderCatToggleBtn("fii", `${fiiHolders.length} institutions`) : ""}
                  </td>
                  ${buildSeriesCells(s.fii, true, "#0f172a")}
                </tr>
                ${buildHolderRows("fii", fiiHolders, "#f3e8ff", "#6b21a8")}

                <tr>
                  <td style="padding:10px 14px; border-bottom:1px solid #f1f5f9; font-weight:700; color:#0f172a;">
                    <span style="display:inline-block; width:9px; height:9px; border-radius:50%; background:#059669; margin-right:8px;"></span>DIIs / Domestic Institutions (MF, Insurance, NPS)
                    ${(diiHolders.length > 0 || hasDiiSub) ? renderCatToggleBtn("dii", diiHolders.length > 0 ? `${diiHolders.length} institutions` : "breakdown") : ""}
                  </td>
                  ${buildSeriesCells(s.dii, true, "#0f172a")}
                </tr>
                ${buildDiiCategorySubRows()}
                ${buildHolderRows("dii", diiHolders, "#d1fae5", "#065f46")}
              ` : ""}

              ${hasGovt ? `
                <tr>
                  <td style="padding:10px 14px; border-bottom:1px solid #f1f5f9; font-weight:600; color:#0f172a;">
                    <span style="display:inline-block; width:9px; height:9px; border-radius:50%; background:#d97706; margin-right:8px;"></span>Government (Central / State)
                  </td>
                  ${buildSeriesCells(s.government, false, "#334155")}
                </tr>
              ` : ""}

              <tr>
                <td style="padding:10px 14px; border-bottom:1px solid #f1f5f9; font-weight:700; color:#0f172a;">
                  <span style="display:inline-block; width:9px; height:9px; border-radius:50%; background:#64748b; margin-right:8px;"></span>Public &amp; Retail Shareholders
                  ${pubHolders.length > 0 ? renderCatToggleBtn("public", `${pubHolders.length} major`) : ""}
                </td>
                ${buildSeriesCells(s.public, false, "#334155")}
              </tr>
              ${buildHolderRows("public", pubHolders, "#f1f5f9", "#334155")}

              ${hasEmpTrust ? `
                <tr>
                  <td style="padding:10px 14px; border-bottom:1px solid #f1f5f9; font-weight:600; color:#475569;">
                    <span style="display:inline-block; width:9px; height:9px; border-radius:50%; background:#0ea5e9; margin-right:8px;"></span>Employee Benefit Trusts
                  </td>
                  ${buildSeriesCells(s.employeeTrusts, false, "#475569")}
                </tr>
              ` : ""}

              <tr style="background:#fafafa;">
                <td style="padding:10px 14px; font-weight:700; color:#0f172a;">Total Shareholding</td>
                ${qs.map(() => `<td style="padding:10px 12px; text-align:right; font-weight:700; color:#0f172a;">100.00%</td>`).join("")}
                ${nQ >= 2 ? `<td style="padding:10px 12px; text-align:right; font-weight:700; color:#64748b;">0.00%</td>` : ""}
              </tr>
            </tbody>
          </table>
        </div>
        <div style="background:#f8fafc; border:1px solid #e2e8f0; border-radius:8px; padding:12px 16px;">
          <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:10px; margin-bottom:8px; font-size:0.8rem; color:#334155; font-weight:600;">
            <span>Latest Filing Split (${escapeHtml(qs[latestIdx])}):</span>
            <div style="display:flex; flex-wrap:wrap; gap:14px;">
              <span><i style="display:inline-block; width:8px; height:8px; border-radius:50%; background:#2563eb; margin-right:5px;"></i>Promoters: ${latestProm.toFixed(2)}%</span>
              ${hasFiiOrDii ? `
                <span><i style="display:inline-block; width:8px; height:8px; border-radius:50%; background:#7c3aed; margin-right:5px;"></i>FIIs: ${latestFii.toFixed(2)}%</span>
                <span><i style="display:inline-block; width:8px; height:8px; border-radius:50%; background:#059669; margin-right:5px;"></i>DIIs: ${latestDii.toFixed(2)}%</span>
              ` : ""}
              ${latestGovt > 0 ? `<span><i style="display:inline-block; width:8px; height:8px; border-radius:50%; background:#d97706; margin-right:5px;"></i>Govt: ${latestGovt.toFixed(2)}%</span>` : ""}
              <span><i style="display:inline-block; width:8px; height:8px; border-radius:50%; background:#64748b; margin-right:5px;"></i>Public: ${latestPub.toFixed(2)}%</span>
            </div>
          </div>
          <div style="height:12px; border-radius:6px; overflow:hidden; display:flex; background:#94a3b8;">
            <div style="width:${Math.max(0, Math.min(100, latestProm))}%; background:#2563eb;" title="Promoters: ${latestProm.toFixed(2)}%"></div>
            <div style="width:${Math.max(0, Math.min(100, latestFii))}%; background:#7c3aed;" title="FIIs: ${latestFii.toFixed(2)}%"></div>
            <div style="width:${Math.max(0, Math.min(100, latestDii))}%; background:#059669;" title="DIIs: ${latestDii.toFixed(2)}%"></div>
            <div style="width:${Math.max(0, Math.min(100, latestGovt))}%; background:#d97706;" title="Government: ${latestGovt.toFixed(2)}%"></div>
          </div>
        </div>
      `;
    }

    const promStr = String(shareholding.promoters).trim();
    const promNum = parseFloat(promStr);
    const pubStr = shareholding.public && shareholding.public !== "--"
      ? String(shareholding.public).trim()
      : (!isNaN(promNum) ? Math.max(0, Number((100 - promNum).toFixed(2))).toFixed(2) + "%" : "--");
    const promWidth = !isNaN(promNum) ? Math.max(0, Math.min(100, promNum)) + "%" : "0%";

    return `
      <div style="overflow-x:auto; border:1px solid #e2e8f0; border-radius:8px; margin-bottom:14px;">
        <table class="stocks360-data-table" id="company-shareholding-table" style="font-size:0.9rem; width:100%; border-collapse:collapse;">
          <thead>
            <tr style="background:#f8fafc;">
              <th style="padding:10px 14px; text-align:left; border-bottom:1px solid #e2e8f0; font-weight:700;">Shareholder Category</th>
              <th style="padding:10px 14px; text-align:right; border-bottom:1px solid #e2e8f0; font-weight:700;">Latest Official Filing</th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <td style="padding:10px 14px; border-bottom:1px solid #f1f5f9; font-weight:600;">
                <span style="display:inline-block; width:9px; height:9px; border-radius:50%; background:#2563eb; margin-right:8px;"></span>Promoters &amp; Promoter Group
              </td>
              <td style="padding:10px 14px; text-align:right; border-bottom:1px solid #f1f5f9; font-weight:600; color:#0f172a;">${escapeHtml(promStr)}</td>
            </tr>
            <tr>
              <td style="padding:10px 14px; border-bottom:1px solid #f1f5f9; font-weight:600;">
                <span style="display:inline-block; width:9px; height:9px; border-radius:50%; background:#64748b; margin-right:8px;"></span>Public Shareholders (Institutional &amp; Retail)
              </td>
              <td style="padding:10px 14px; text-align:right; border-bottom:1px solid #f1f5f9; color:#475569;">${escapeHtml(pubStr)}</td>
            </tr>
            <tr style="background:#fafafa;">
              <td style="padding:10px 14px; font-weight:700; color:#0f172a;">Total Shareholding</td>
              <td style="padding:10px 14px; text-align:right; font-weight:700; color:#0f172a;">100.00%</td>
            </tr>
          </tbody>
        </table>
      </div>
      <div style="background:#f8fafc; border:1px solid #e2e8f0; border-radius:8px; padding:12px 16px;">
        <div style="height:12px; border-radius:6px; overflow:hidden; display:flex; background:#94a3b8;">
          <div style="width:${escapeHtml(promWidth)}; background:#2563eb;" title="Promoters: ${escapeHtml(promStr)}"></div>
        </div>
      </div>
    `;

    wirePeerCompareHandlers(stockResult, stock);
  }

  function buildFundamentalsGridHtml(stock, quoteOverride, peerList) {
    if (quoteOverride && stock) stock._activeQuoteSnapshot = quoteOverride;
    const peers = Array.isArray(peerList) ? peerList : [];
    if (peers.length > 0) {
      const fmtNumPeer = (val, digits = 2) => Number(val).toLocaleString("en-IN", { minimumFractionDigits: digits, maximumFractionDigits: digits });
      const getFundMetrics = (s, qOv) => {
        const cmp = Number((qOv && qOv.cmp) || s.cmp) || 0;
        const vol = Number(qOv && qOv.volume !== undefined ? qOv.volume : s.volume) || 0;
        const h52 = Number((qOv && qOv.high52) || s.high52) || 0;
        const l52 = Number((qOv && qOv.low52) || s.low52) || 0;
        const tvCr = cmp > 0 && vol > 0 ? (cmp * vol) / 10000000 : 0;
        const tvStr = tvCr >= 0.1
          ? `₹ ${tvCr.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} Cr`
          : (cmp > 0 && vol > 0 ? `₹ ${((cmp * vol) / 100000).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} L` : "--");
        let mcap = null;
        if (typeof s.sharesCr === "number" && s.sharesCr > 0 && cmp > 0) {
          mcap = Math.round(cmp * s.sharesCr);
        } else if (typeof s.marketCapCr === "number" && s.marketCapCr > 0) {
          mcap = s.cmp > 0 && cmp > 0 ? Math.round(s.marketCapCr * (cmp / s.cmp)) : Math.round(s.marketCapCr);
        }
        let pe = null;
        if (typeof s.ttmEps === "number" && s.ttmEps > 0 && cmp > 0) {
          const rawPe = cmp / s.ttmEps;
          if (rawPe > 0 && rawPe < 2000) pe = Number(rawPe.toFixed(1));
        } else if (typeof s.pe === "number" && s.pe > 0) {
          const ratio = s.cmp > 0 && cmp > 0 ? (cmp / s.cmp) : 1;
          pe = Number((s.pe * ratio).toFixed(1));
        }
        return {
          "Current Price": cmp > 0 ? `₹ ${fmtNumPeer(cmp)}` : "--",
          "52W High / Low": h52 > 0 && l52 > 0 ? `₹ ${fmtNumPeer(h52)} / ₹ ${fmtNumPeer(l52)}` : "--",
          "Daily Traded Value": tvStr,
          "Trading Volume": vol > 0 ? `${vol.toLocaleString("en-IN")}` : "--",
          "Market Cap": mcap ? `₹ ${mcap.toLocaleString("en-IN")} Cr` : "--",
          "Stock P/E (TTM)": pe !== null ? `${pe}x` : "--",
          "TTM EPS": typeof s.ttmEps === "number" ? `₹ ${fmtNumPeer(s.ttmEps)}` : "--",
          "Book Value": typeof s.bookValue === "number" ? `₹ ${fmtNumPeer(s.bookValue, 1)}` : "--",
          "ROE % (TTM)": typeof s.roePct === "number" ? `${s.roePct}%` : "--",
          "ROCE % (TTM)": typeof s.rocePct === "number" ? `${s.rocePct}%` : "--",
          "Debt to Equity": typeof s.debtToEquity === "number" ? `${s.debtToEquity}` : "--",
          "TTM Sales / Net Profit": typeof s.ttmSalesCr === "number" ? `₹ ${s.ttmSalesCr.toLocaleString("en-IN")} / ₹ ${(s.ttmPatCr ?? 0).toLocaleString("en-IN")} Cr` : "--"
        };
      };
      const allCos = [stock, ...peers];
      const metricMaps = allCos.map((c, i) => ({ symbol: c.symbol, map: getFundMetrics(c, i === 0 ? (quoteOverride || stock._activeQuoteSnapshot || null) : null) }));
      const commonLabels = filterCommonCompareRows(
        Object.keys(metricMaps[0].map),
        (lbl) => metricMaps.map((m) => m.map[lbl]),
        true
      );
      if (commonLabels.length === 0) {
        return `<div style="padding:16px; color:#64748b; background:#f8fafc; border-radius:8px;">No common fundamental metrics available across the selected companies.</div>`;
      }
      return `
        <div style="overflow-x:auto; border:1px solid #e2e8f0; border-radius:8px;">
          <table class="stocks360-data-table" id="company-fundamentals-table" aria-label="Fundamentals Peer Comparison" style="font-size:0.88rem; width:100%; border-collapse:collapse;">
            <thead>
              <tr style="background:#f8fafc;">
                <th scope="col" style="padding:10px 14px; text-align:left; border-bottom:1px solid #e2e8f0; font-weight:700; min-width:200px;">Fundamental Metric</th>
                ${metricMaps.map((m, cIdx) => `<th scope="col" style="padding:10px 14px; text-align:right; border-bottom:1px solid #e2e8f0; font-weight:700; color:${cIdx === 0 ? "#1d4ed8" : "#0f172a"}; white-space:nowrap;">${escapeHtml(m.symbol)}</th>`).join("")}
              </tr>
            </thead>
            <tbody>
              ${commonLabels.map((lbl, idx) => `
                <tr style="background:${idx % 2 === 0 ? "#ffffff" : "#f8fafc"}; border-bottom:1px solid #f1f5f9;">
                  <th scope="row" style="padding:10px 14px; text-align:left; font-weight:600; color:#0f172a; white-space:nowrap;">${escapeHtml(lbl)}</th>
                  ${metricMaps.map((m, cIdx) => `<td style="padding:10px 14px; text-align:right; font-weight:${cIdx === 0 ? "700" : "600"}; color:${cIdx === 0 ? "#1d4ed8" : "#0f172a"}; white-space:nowrap;">${escapeHtml(m.map[lbl])}</td>`).join("")}
                </tr>
              `).join("")}
            </tbody>
          </table>
        </div>
      `;
    }
    const activeCmp = Number((quoteOverride && quoteOverride.cmp) || stock.cmp) || 0;
    const activeVol = Number(quoteOverride && quoteOverride.volume !== undefined ? quoteOverride.volume : stock.volume) || 0;
    const activeHigh52 = Number((quoteOverride && quoteOverride.high52) || stock.high52) || 0;
    const activeLow52 = Number((quoteOverride && quoteOverride.low52) || stock.low52) || 0;
    const activeDayHigh = Number((quoteOverride && quoteOverride.dayHigh) || stock.dayHigh || activeCmp) || 0;
    const activeDayLow = Number((quoteOverride && quoteOverride.dayLow) || stock.dayLow || activeCmp) || 0;
    const activePrevClose = Number((quoteOverride && quoteOverride.prevClose) || stock.prevClose || activeCmp) || 0;
    const activeExch = (quoteOverride && quoteOverride.exchangeLabel) || (stock.exchanges === "BSE" ? "BSE" : "NSE");
    const isBseOnly = stock.exchanges === "BSE";

    const tradedValCr = activeCmp > 0 && activeVol > 0 ? (activeCmp * activeVol) / 10000000 : 0;
    const tradedValText = tradedValCr >= 0.1
      ? `₹ ${tradedValCr.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} Cr`
      : (activeCmp > 0 && activeVol > 0 ? `₹ ${((activeCmp * activeVol) / 100000).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} L` : "Not Traded");

    let activeMcapCr = null;
    if (typeof stock.sharesCr === "number" && stock.sharesCr > 0 && activeCmp > 0) {
      activeMcapCr = Math.round(activeCmp * stock.sharesCr);
    } else if (typeof stock.marketCapCr === "number" && stock.marketCapCr > 0) {
      activeMcapCr = stock.cmp > 0 ? Math.round(stock.marketCapCr * (activeCmp / stock.cmp)) : stock.marketCapCr;
    }

    let activePe = null;
    if (typeof stock.ttmEps === "number" && stock.ttmEps > 0 && activeCmp > 0) {
      const rawPe = activeCmp / stock.ttmEps;
      if (rawPe > 0 && rawPe < 2000) activePe = Number(rawPe.toFixed(1));
    } else if (typeof stock.pe === "number" && stock.pe > 0) {
      const ratio = stock.cmp > 0 ? (activeCmp / stock.cmp) : 1;
      activePe = Number((stock.pe * ratio).toFixed(1));
    }

    const fmtNum = (val, digits = 2) => Number(val).toLocaleString("en-IN", { minimumFractionDigits: digits, maximumFractionDigits: digits });

    const bhavcopyCards = [
      {
        id: "metric-current-price",
        label: "Current Price",
        btnLabel: "Current Price Information",
        value: activeCmp > 0 ? `₹ ${fmtNum(activeCmp)}` : "Not Available",
        info: `Latest closing equity price on ${activeExch}.`
      },
      {
        id: "metric-high-low-52",
        label: "52W High / Low",
        btnLabel: "52W High / Low Information",
        value: activeHigh52 > 0 && activeLow52 > 0 ? `₹ ${fmtNum(activeHigh52)} / ₹ ${fmtNum(activeLow52)}` : "Not Available",
        info: "Highest and lowest traded prices tracked over the past 52 weeks."
      },
      {
        id: "metric-traded-value",
        label: "Daily Traded Value",
        btnLabel: "Daily Traded Value Information",
        value: tradedValText,
        info: `Session turnover computed from official ${activeExch} closing price and traded volume.`
      },
      {
        id: "metric-volume",
        label: "Trading Volume",
        btnLabel: "Trading Volume Information",
        value: activeVol > 0 ? `${activeVol.toLocaleString("en-IN")} shares` : "0 shares",
        info: "Total number of equity shares traded in the latest exchange session."
      }
    ];

    const filingCards = isBseOnly
      ? [
          {
            id: "metric-prev-close",
            label: "Previous Close",
            btnLabel: "Previous Close Information",
            value: activePrevClose > 0 ? `₹ ${fmtNum(activePrevClose)}` : "Not Available",
            info: `Official previous session closing price on ${activeExch}.`
          },
          {
            id: "metric-day-range",
            label: "Day High / Low",
            btnLabel: "Day High / Low Information",
            value: activeDayHigh > 0 && activeDayLow > 0 ? `₹ ${fmtNum(activeDayHigh)} / ₹ ${fmtNum(activeDayLow)}` : "Not Available",
            info: `Intraday highest and lowest traded prices on ${activeExch}.`
          },
          {
            id: "metric-avg-vol",
            label: "10-Day Avg Volume",
            btnLabel: "10-Day Avg Volume Information",
            value: Number(stock.avgVolume) > 0 ? `${Math.round(Number(stock.avgVolume)).toLocaleString("en-IN")} shares` : `${activeVol.toLocaleString("en-IN")} shares`,
            info: "Rolling 10-session average daily trading volume."
          },
          {
            id: "metric-dma-pair",
            label: "50-DMA / 200-DMA",
            btnLabel: "50-DMA / 200-DMA Information",
            value: Number(stock.dma50) > 0 && Number(stock.dma200) > 0 ? `₹ ${fmtNum(stock.dma50)} / ₹ ${fmtNum(stock.dma200)}` : `₹ ${fmtNum(activeCmp)}`,
            info: "50-Day and 200-Day Moving Averages computed from official exchange closing prices."
          }
        ]
      : [
          {
            id: "metric-mcap",
            label: "Market Cap",
            btnLabel: "Market Cap Information",
            value: activeMcapCr ? `₹ ${activeMcapCr.toLocaleString("en-IN")} Cr` : "Pending Filing",
            info: "Current Market Price multiplied by diluted equity shares derived from latest official NSE quarterly filings."
          },
          {
            id: "metric-pe",
            label: "Stock P/E (TTM)",
            btnLabel: "Stock P/E Information",
            value: activePe !== null ? `${activePe}x` : (typeof stock.ttmEps === "number" && stock.ttmEps <= 0 ? "N/A (Loss)" : "Pending Filing"),
            info: "Current Market Price divided by Trailing 12-Month Diluted EPS from official NSE filings."
          },
          {
            id: "metric-ttm-eps",
            label: "TTM EPS",
            btnLabel: "TTM EPS Information",
            value: typeof stock.ttmEps === "number" ? `₹ ${fmtNum(stock.ttmEps)}` : "Pending Filing",
            info: "Trailing 12-Month Diluted Earnings Per Share from official NSE quarterly filings."
          },
          {
            id: "metric-book-value",
            label: "Book Value",
            btnLabel: "Book Value Information",
            value: typeof stock.bookValue === "number" ? `₹ ${fmtNum(stock.bookValue, 1)}` : "Pending Filing",
            info: "Net Worth (Equity Capital + Reserves) from official NSE XBRL Balance Sheet divided by diluted shares."
          },
          {
            id: "metric-roe",
            label: "ROE % (TTM)",
            btnLabel: "ROE Information",
            value: typeof stock.roePct === "number" ? `${stock.roePct}%` : "Pending Filing",
            info: "Trailing 12-Month Net Profit divided by Total Equity (Equity Capital + Reserves) from official NSE filings."
          },
          {
            id: "metric-roce",
            label: "ROCE % (TTM)",
            btnLabel: "ROCE Information",
            value: typeof stock.rocePct === "number" ? `${stock.rocePct}%` : "Pending Filing",
            info: "Trailing 12-Month Operating Profit (PBT) divided by Capital Employed (Total Equity + Borrowings) from official NSE filings."
          },
          {
            id: "metric-de",
            label: "Debt to Equity",
            btnLabel: "Debt to Equity Information",
            value: typeof stock.debtToEquity === "number" ? `${stock.debtToEquity}` : "Pending Filing",
            info: "Total Borrowings divided by Total Equity from latest official NSE XBRL Balance Sheet filing."
          },
          {
            id: "metric-ttm-rev-pat",
            label: "TTM Sales / Net Profit",
            btnLabel: "TTM Sales & Profit Information",
            value: typeof stock.ttmSalesCr === "number"
              ? `₹ ${stock.ttmSalesCr.toLocaleString("en-IN")} / ₹ ${(stock.ttmPatCr ?? 0).toLocaleString("en-IN")} Cr`
              : "Pending Filing",
            info: "Cumulative Trailing 12-Month Sales and Net Profit (₹ Crores) from official NSE quarterly filings."
          }
        ];

    const cards = bhavcopyCards.concat(filingCards);

    return `
      <div style="display:grid; grid-template-columns:repeat(auto-fit, minmax(240px, 1fr)); gap:12px;">
        ${cards.map((c) => `
          <div class="fundamental-item-card" style="background:#f8fafc; border:1px solid #e2e8f0; border-radius:10px; padding:12px 16px;">
            <div class="fundamental-line-item" style="display:block; font-size:0.94rem; color:#0f172a; line-height:1.5; padding-bottom:8px; border-bottom:1px solid #e2e8f0;">
              <span style="color:#475569; font-weight:600;">${escapeHtml(c.label)}:</span>
              <strong id="${escapeHtml(c.id)}" style="font-size:0.98rem; color:#0f172a; font-weight:700; margin-left:6px;">${escapeHtml(c.value)}</strong>
            </div>
            <div style="margin-top:8px; display:block;">
              <button type="button" class="ratio-info-toggle-btn" aria-expanded="false" style="cursor:pointer; font-size:0.76rem; font-weight:600; color:#1d4ed8; background:#eff6ff; border:1px solid #bfdbfe; border-radius:6px; padding:4px 10px; display:inline-block;">
                ${escapeHtml(c.btnLabel || (c.label + " Information"))}
              </button>
              <div class="ratio-info-box" hidden style="margin-top:6px; font-size:0.8rem; color:#334155; background:#ffffff; border:1px solid #cbd5e1; border-radius:6px; padding:8px 10px; line-height:1.45;">
                ${escapeHtml(c.info)}
              </div>
            </div>
          </div>
        `).join("")}
      </div>
    `;

    wirePeerCompareHandlers(stockResult, stock);
  }

  function computeStocks360QvtScore(stock) {
    const isBankOrNbfc = /^(BANKS|CREDIT SERVICES|MORTGAGE FINANCE|FINANCIAL CONGLOMERATES|INSURANCE)/i.test(String(stock.industry || ""))
      || /BANKING & FINANCIAL|FINANCIAL SERVICES & NBFC/i.test(String(stock.sector || ""));

    // 1. QUALITY (strictly normalized over available audited metrics — zero neutral fallbacks)
    let qEarned = 0;
    let qAvail = 0;

    const roe = typeof stock.roePct === "number" ? stock.roePct : null;
    const roce = typeof stock.rocePct === "number" ? stock.rocePct : null;
    if (isBankOrNbfc && roe !== null) {
      qEarned += roe >= 16 ? 25 : roe >= 12 ? 20 : roe >= 8 ? 14 : roe > 0 ? 8 : 0;
      qAvail += 25;
    } else if (!isBankOrNbfc && (roe !== null || roce !== null)) {
      if (roe !== null) {
        qEarned += roe >= 20 ? 15 : roe >= 15 ? 12 : roe >= 10 ? 8 : roe > 0 ? 4 : 0;
        qAvail += 15;
      }
      if (roce !== null) {
        qEarned += roce >= 20 ? 10 : roce >= 15 ? 8 : roce >= 10 ? 5 : roce > 0 ? 2 : 0;
        qAvail += 10;
      }
    }

    let salesGrowthPct = null;
    let patGrowthPct = null;
    const ap = Array.isArray(stock.annualPnl) ? stock.annualPnl.filter((r) => r && r.year !== "TTM") : [];
    if (ap.length >= 2) {
      const first = ap[0], last = ap[ap.length - 1];
      const s0 = parseClientFilingNum(first.sales), s1 = parseClientFilingNum(last.sales);
      const p0 = parseClientFilingNum(first.netProfit), p1 = parseClientFilingNum(last.netProfit);
      const yrs = Math.max(1, ap.length - 1);
      if (s0 > 0 && s1 > 0) salesGrowthPct = (Math.pow(s1 / s0, 1 / yrs) - 1) * 100;
      if (p0 > 0 && p1 > 0) patGrowthPct = (Math.pow(p1 / p0, 1 / yrs) - 1) * 100;
      else if (p0 < 0 && p1 > 0) patGrowthPct = 20;
    } else if (Array.isArray(stock.quarterlyResults) && stock.quarterlyResults.length >= 5) {
      const qr = stock.quarterlyResults;
      const cur = qr[qr.length - 1], prev = qr[qr.length - 5];
      const s0 = parseClientFilingNum(prev.sales), s1 = parseClientFilingNum(cur.sales);
      const p0 = parseClientFilingNum(prev.netProfit), p1 = parseClientFilingNum(cur.netProfit);
      if (s0 > 0 && s1 > 0) salesGrowthPct = ((s1 - s0) / s0) * 100;
      if (p0 > 0 && p1 > 0) patGrowthPct = ((p1 - p0) / p0) * 100;
    }
    if (salesGrowthPct !== null) {
      qEarned += salesGrowthPct >= 15 ? 12 : salesGrowthPct >= 8 ? 9 : salesGrowthPct > 0 ? 6 : 2;
      qAvail += 12;
    }
    if (patGrowthPct !== null) {
      qEarned += patGrowthPct >= 15 ? 13 : patGrowthPct >= 8 ? 10 : patGrowthPct > 0 ? 6 : 1;
      qAvail += 13;
    }

    const cfs = Array.isArray(stock.cashFlows) ? stock.cashFlows : [];
    if (cfs.length > 0) {
      const posCfo = cfs.filter((c) => { const v = parseClientFilingNum(c.cfo); return !isNaN(v) && v > 0; }).length;
      qEarned += Math.round((posCfo / cfs.length) * 20);
      qAvail += 20;
    }

    if (isBankOrNbfc && typeof stock.bookValue === "number" && stock.bookValue > 0) {
      qEarned += 15;
      qAvail += 15;
    } else if (!isBankOrNbfc && typeof stock.debtToEquity === "number") {
      const de = stock.debtToEquity;
      qEarned += de <= 0.25 ? 15 : de <= 0.50 ? 12 : de <= 1.0 ? 8 : de <= 1.5 ? 4 : 1;
      qAvail += 15;
    }

    const sh = stock.shareholding;
    if (sh && typeof sh === "object" && sh.promoters !== undefined) {
      const prom = parseFloat(sh.promoters) || 0;
      const fii = parseFloat(sh.fii) || 0;
      const dii = parseFloat(sh.dii) || 0;
      const basePts = (prom >= 30 || (fii + dii) >= 40) ? 8 : (prom >= 15 || (fii + dii) >= 20) ? 5 : 3;
      let stabPts = 7;
      if (sh.series && Array.isArray(sh.series.promoters) && sh.series.promoters.length >= 2) {
        const firstP = Number(sh.series.promoters[0]) || 0;
        const lastP = Number(sh.series.promoters[sh.series.promoters.length - 1]) || 0;
        if (firstP - lastP > 3) stabPts = 3;
      }
      qEarned += basePts + stabPts;
      qAvail += 15;
    }

    const q = qAvail >= 40 ? Math.max(0, Math.min(100, Math.round((qEarned / qAvail) * 100))) : null;

    // 2. VALUE (strictly normalized over available valuation metrics; null if loss/missing P/E)
    let vEarned = 0;
    let vAvail = 0;
    const dataset = getStockDataset();
    const targetInd = String(stock.industry || "").trim().toLowerCase();
    const peerPes = dataset
      .filter((p) => targetInd && String(p.industry || "").trim().toLowerCase() === targetInd && typeof p.pe === "number" && p.pe > 0 && p.pe < 250)
      .map((p) => p.pe);
    const peerAvgPe = peerPes.length > 0 ? peerPes.reduce((a, b) => a + b, 0) / peerPes.length : null;
    const pe = typeof stock.pe === "number" && stock.pe > 0 ? stock.pe : null;

    if (pe !== null) {
      if (peerAvgPe !== null && peerAvgPe > 0) {
        const ratio = pe / peerAvgPe;
        vEarned += ratio <= 0.70 ? 40 : ratio <= 0.90 ? 34 : ratio <= 1.10 ? 26 : ratio <= 1.35 ? 18 : ratio <= 1.75 ? 10 : 4;
        vAvail += 40;
      }
      vEarned += pe <= 12 ? 30 : pe <= 18 ? 25 : pe <= 25 ? 19 : pe <= 35 ? 13 : pe <= 50 ? 7 : 3;
      vAvail += 30;
    }
    const pb = (Number(stock.cmp) > 0 && typeof stock.bookValue === "number" && stock.bookValue > 0)
      ? (Number(stock.cmp) / stock.bookValue)
      : null;
    if (pb !== null) {
      vEarned += pb <= 1.5 ? 30 : pb <= 2.5 ? 25 : pb <= 4.0 ? 19 : pb <= 6.5 ? 13 : pb <= 10.0 ? 7 : 3;
      vAvail += 30;
    }
    const v = (pe !== null && vAvail >= 30) ? Math.max(0, Math.min(100, Math.round((vEarned / vAvail) * 100))) : null;

    // 3. TECHNICAL MOMENTUM (comprehensive Bhavcopy MAs, MACD, ADX, RSI, 52W & Volume/Delivery)
    let tEarned = 0;
    let tAvail = 0;
    const cmp = Number(stock.cmp) || 0;
    const dma50 = Number(stock.dma50) || 0;
    const dma200 = Number(stock.dma200) || 0;
    const h52 = Number(stock.high52) || 0;
    const l52 = Number(stock.low52) || 0;
    const tech = stock.technicals && typeof stock.technicals === "object" ? stock.technicals : null;
    const ind = tech && tech.indicators ? tech.indicators : null;
    const rsi = (ind && typeof ind.rsi14 === "number" && ind.rsi14 > 0)
      ? ind.rsi14
      : (typeof stock.rsi14 === "number" && stock.rsi14 > 0 ? stock.rsi14 : null);
    const volSurge = Number(stock.volumeSurge) || 0;
    const delivPct = Number(stock.deliveryPct) || 0;

    if (tech && tech.maTotalValid > 0) {
      tEarned += Math.round((tech.maBullCount / tech.maTotalValid) * 30);
      tAvail += 30;
    } else if (typeof stock.maBullCount === "number" && stock.maBullCount >= 0) {
      tEarned += Math.round((Math.min(16, stock.maBullCount) / 16) * 30);
      tAvail += 30;
    } else if (cmp > 0 && dma200 > 0 && dma50 > 0) {
      tEarned += (cmp > dma200 ? 12 : 0) + (cmp > dma50 ? 9 : 0) + ((stock.goldenCross || dma50 > dma200) ? 9 : 0);
      tAvail += 30;
    }

    const macdObj = ind && ind.macd ? ind.macd : null;
    const macdHist = macdObj ? macdObj.histogram : (typeof stock.macdHist === "number" ? stock.macdHist : null);
    if (macdHist !== null) {
      tEarned += macdHist > 0 ? 12 : macdHist === 0 ? 6 : 2;
      tAvail += 12;
    }

    const adxVal = ind && typeof ind.adx14 === "number" ? ind.adx14 : (typeof stock.adx14 === "number" ? stock.adx14 : null);
    if (adxVal !== null) {
      const plusDi = ind && typeof ind.plusDi14 === "number" ? ind.plusDi14 : null;
      const minusDi = ind && typeof ind.minusDi14 === "number" ? ind.minusDi14 : null;
      if (adxVal >= 25) {
        tEarned += (plusDi !== null && minusDi !== null) ? (plusDi > minusDi ? 8 : 1) : 6;
      } else if (adxVal >= 18) {
        tEarned += 5;
      } else {
        tEarned += 3;
      }
      tAvail += 8;
    }

    if (cmp > 0 && h52 > l52 && l52 > 0) {
      const pos = Math.max(0, Math.min(1, (cmp - l52) / (h52 - l52)));
      tEarned += Math.round(pos * 20);
      tAvail += 20;
    }
    if (rsi !== null) {
      tEarned += (rsi >= 50 && rsi <= 70) ? 15 : ((rsi >= 40 && rsi < 50) || (rsi > 70 && rsi <= 80)) ? 10 : rsi > 80 ? 7 : rsi >= 30 ? 6 : 4;
      tAvail += 15;
    }
    if (volSurge > 0) {
      tEarned += volSurge >= 1.25 ? 8 : volSurge >= 1.0 ? 5 : 2;
      tAvail += 8;
    }
    if (delivPct > 0) {
      tEarned += delivPct >= 50 ? 7 : delivPct >= 35 ? 5 : 3;
      tAvail += 7;
    }
    const t = tAvail >= 35 ? Math.max(0, Math.min(100, Math.round((tEarned / tAvail) * 100))) : null;

    const pillars = [q, v, t].filter((x) => typeof x === "number");
    const overall = pillars.length >= 2 ? Math.round(pillars.reduce((a, b) => a + b, 0) / pillars.length) : null;

    return { q, v, t, overall, isBankOrNbfc };
  }

  function renderVerdictBadge(verdict) {
    const v = String(verdict || "Neutral");
    let color = "#475569";
    let bg = "#f1f5f9";
    let border = "#cbd5e1";
    if (/strong bullish|bullish|active|uptrend|positive|accumulation|golden support|above 23\.6/i.test(v)) {
      color = "#15803d";
      bg = "#f0fdf4";
      border = "#bbf7d0";
    } else if (/bearish|downtrend|overbought|oversold|negative|weak|below 61\.8/i.test(v)) {
      color = "#b91c1c";
      bg = "#fef2f2";
      border = "#fecaca";
    } else if (/moderate|squeeze|pullback|neutral|normal/i.test(v)) {
      color = "#b45309";
      bg = "#fffbeb";
      border = "#fde68a";
    }
    return `<span style="display:inline-block; font-size:0.78rem; font-weight:700; padding:3px 9px; border-radius:999px; color:${color}; background:${bg}; border:1px solid ${border}; white-space:nowrap;">${escapeHtml(v)}</span>`;
  }

  function formatInrPrice(v) {
    return typeof v === "number" && Number.isFinite(v)
      ? v.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })
      : "--";
  }

  function buildComprehensiveTechnicalsHtml(stock, isLoading, peerSelMap) {
    const isBseOnly = stock && stock.exchanges === "BSE";
    const tech = !isBseOnly && stock && stock.technicals && typeof stock.technicals === "object" ? stock.technicals : null;
    const selMap = peerSelMap && typeof peerSelMap === "object" ? peerSelMap : {};
    const dataset = getStockDataset();
    const resolvePeers = (k) =>
      (Array.isArray(selMap[k]) ? selMap[k] : [])
        .map((sym) => dataset.find((s) => s && s.symbol && s.symbol.toUpperCase() === sym.toUpperCase()))
        .filter(Boolean);

    if (isBseOnly || !tech) {
      const statusNote = !isBseOnly && isLoading
        ? `<p style="margin:0 0 12px 0; font-size:0.86rem; color:#475569;">Loading full Moving Averages, Indicators, and Fibonacci levels...</p>`
        : "";
      return `
        <h3 style="font-size:1.25rem; color:#0f172a; margin:0 0 14px 0; font-weight:700;">Technicals</h3>
        ${statusNote}
        <div style="display:grid; grid-template-columns:repeat(auto-fit, minmax(220px, 1fr)); gap:10px;">
          <div style="background:#f8fafc; border:1px solid #e2e8f0; border-radius:8px; padding:10px 14px; display:flex; justify-content:space-between; align-items:center;">
            <span style="font-size:0.88rem; color:#475569;">50-DMA</span>
            <strong style="font-size:0.92rem; color:#0f172a;">${typeof stock.dma50 === "number" && stock.dma50 > 0 ? "₹ " + formatInrPrice(stock.dma50) : "--"}</strong>
          </div>
          <div style="background:#f8fafc; border:1px solid #e2e8f0; border-radius:8px; padding:10px 14px; display:flex; justify-content:space-between; align-items:center;">
            <span style="font-size:0.88rem; color:#475569;">200-DMA</span>
            <strong style="font-size:0.92rem; color:#0f172a;">${typeof stock.dma200 === "number" && stock.dma200 > 0 ? "₹ " + formatInrPrice(stock.dma200) : "--"}</strong>
          </div>
          <div style="background:#f8fafc; border:1px solid #e2e8f0; border-radius:8px; padding:10px 14px; display:flex; justify-content:space-between; align-items:center;">
            <span style="font-size:0.88rem; color:#475569;">Golden Crossover</span>
            <strong style="font-size:0.92rem; color:${stock.goldenCross ? '#16a34a' : '#64748b'};">${stock.goldenCross ? 'Active Bullish' : 'Neutral'}</strong>
          </div>
          <div style="background:#f8fafc; border:1px solid #e2e8f0; border-radius:8px; padding:10px 14px; display:flex; justify-content:space-between; align-items:center;">
            <span style="font-size:0.88rem; color:#475569;">14-Day RSI</span>
            <strong style="font-size:0.92rem; color:#0f172a;">${typeof stock.rsi14 === "number" && stock.rsi14 > 0 ? Number(stock.rsi14).toFixed(1) : "--"}</strong>
          </div>
          <div style="background:#f8fafc; border:1px solid #e2e8f0; border-radius:8px; padding:10px 14px; display:flex; justify-content:space-between; align-items:center;">
            <span style="font-size:0.88rem; color:#475569;">Volume Surge</span>
            <strong style="font-size:0.92rem; color:#0f172a;">${typeof stock.volumeSurge === "number" && stock.volumeSurge > 0 ? Number(stock.volumeSurge).toFixed(2) + "x" : "--"}</strong>
          </div>
          <div style="background:#f8fafc; border:1px solid #e2e8f0; border-radius:8px; padding:10px 14px; display:flex; justify-content:space-between; align-items:center;">
            <span style="font-size:0.88rem; color:#475569;">Trading Volume</span>
            <strong style="font-size:0.92rem; color:#0f172a;">${typeof stock.volume === "number" && stock.volume > 0 ? stock.volume.toLocaleString("en-IN") : "--"}</strong>
          </div>
        </div>
      `;
    }

    const maPeers = resolvePeers("tech-ma");
    const maAllCos = [stock, ...maPeers];
    const maPeriodsAll = [5, 10, 20, 26, 30, 50, 100, 200];
    const maPeriods = maPeers.length === 0
      ? maPeriodsAll
      : maPeriodsAll.filter((p) =>
          maAllCos.every((co) => {
            const r = co.technicals?.movingAverages?.[String(p)];
            return r && typeof r.sma === "number" && typeof r.ema === "number";
          })
        );
    const maMap = tech.movingAverages || {};
    const maRowsHtml = maPeriods
      .map((p, idx) => {
        const bg = idx % 2 === 0 ? "#ffffff" : "#f8fafc";
        if (maPeers.length === 0) {
          const row = maMap[String(p)] || {};
          const smaTxt = typeof row.sma === "number" ? `₹ ${formatInrPrice(row.sma)}` : "--";
          const emaTxt = typeof row.ema === "number" ? `₹ ${formatInrPrice(row.ema)}` : "--";
          return `
            <tr style="background:${bg}; border-bottom:1px solid #f1f5f9;">
              <td style="padding:9px 12px; font-weight:700; color:#0f172a; white-space:nowrap;">${p}-Day</td>
              <td style="padding:9px 12px; text-align:right; font-weight:700; color:#0f172a; white-space:nowrap;">${smaTxt}</td>
              <td style="padding:9px 12px; text-align:center;">${renderVerdictBadge(row.smaVerdict || "Insufficient Data")}</td>
              <td style="padding:9px 12px; text-align:right; font-weight:700; color:#0f172a; white-space:nowrap;">${emaTxt}</td>
              <td style="padding:9px 12px; text-align:center;">${renderVerdictBadge(row.emaVerdict || "Insufficient Data")}</td>
            </tr>
          `;
        }
        return `
          <tr style="background:${bg}; border-bottom:1px solid #f1f5f9;">
            <td style="padding:9px 12px; font-weight:700; color:#0f172a; white-space:nowrap;">${p}-Day</td>
            ${maAllCos.map((co, cIdx) => {
              const r = co.technicals?.movingAverages?.[String(p)] || {};
              const smaTxt = typeof r.sma === "number" ? `₹ ${formatInrPrice(r.sma)}` : "--";
              const emaTxt = typeof r.ema === "number" ? `₹ ${formatInrPrice(r.ema)}` : "--";
              const col = cIdx === 0 ? "#1d4ed8" : "#0f172a";
              return `
                <td style="padding:9px 10px; text-align:right; font-weight:700; color:${col}; white-space:nowrap;">${smaTxt}</td>
                <td style="padding:9px 10px; text-align:right; font-weight:600; color:${col}; white-space:nowrap;">${emaTxt}</td>
                <td style="padding:9px 10px; text-align:center; white-space:nowrap;">${renderVerdictBadge(r.smaVerdict || r.emaVerdict || "Insufficient Data")}</td>
              `;
            }).join("")}
          </tr>
        `;
      })
      .join("");

    const ind = tech.indicators || {};
    const rsi = typeof ind.rsi14 === "number" ? ind.rsi14 : null;
    const rsiVerdict = rsi === null ? "Insufficient Data"
      : rsi >= 70 ? "Overbought"
      : rsi <= 30 ? "Oversold"
      : rsi >= 55 ? "Bullish Momentum"
      : rsi <= 45 ? "Bearish Momentum"
      : "Neutral";

    const macd = ind.macd || null;
    const macdVal = macd ? `${macd.macd.toFixed(2)} (Sig: ${macd.signal.toFixed(2)}, Hist: ${macd.histogram >= 0 ? "+" : ""}${macd.histogram.toFixed(2)})` : "--";
    const macdVerdict = !macd ? "Insufficient Data"
      : (macd.macd > macd.signal && macd.histogram > 0) ? "Bullish Crossover"
      : "Bearish Crossover";

    const bb = ind.bollinger || null;
    const bbVal = bb ? `₹ ${formatInrPrice(bb.lower)} – ₹ ${formatInrPrice(bb.upper)} (${bb.posPct.toFixed(0)}%)` : "--";
    const bbVerdict = !bb ? "Insufficient Data"
      : bb.posPct >= 95 ? "Overbought (Upper Band)"
      : bb.posPct <= 5 ? "Oversold (Lower Band)"
      : bb.widthPct < 8 ? "Volatility Squeeze"
      : "Normal Range";

    const adx = typeof ind.adx14 === "number" ? ind.adx14 : null;
    const adxVal = adx !== null ? `${adx.toFixed(1)} (+DI: ${ind.plusDi14?.toFixed(1) ?? "--"}, -DI: ${ind.minusDi14?.toFixed(1) ?? "--"})` : "--";
    const adxVerdict = adx === null ? "Insufficient Data"
      : (adx >= 25 && ind.plusDi14 > ind.minusDi14) ? "Strong Uptrend"
      : (adx >= 25 && ind.minusDi14 > ind.plusDi14) ? "Strong Downtrend"
      : adx < 20 ? "Weak / Sideways"
      : "Moderate Trend";

    const atrVal = typeof ind.atr14 === "number" ? `₹ ${formatInrPrice(ind.atr14)} (${ind.atrPct?.toFixed(2) ?? "--"}%)` : "--";
    const atrVerdict = typeof ind.atrPct !== "number" ? "Insufficient Data"
      : ind.atrPct >= 4 ? "High Volatility"
      : ind.atrPct <= 1.5 ? "Low Volatility"
      : "Moderate Volatility";

    const stoch = ind.stochastic || null;
    const stochVal = stoch ? `%K: ${stoch.k.toFixed(1)} / %D: ${stoch.d.toFixed(1)}` : "--";
    const stochVerdict = !stoch ? "Insufficient Data"
      : stoch.k >= 80 ? "Overbought"
      : stoch.k <= 20 ? "Oversold"
      : stoch.k > stoch.d ? "Bullish"
      : "Bearish";

    const roc = typeof ind.roc14 === "number" ? ind.roc14 : null;
    const rocVal = roc !== null ? `${roc >= 0 ? "+" : ""}${roc.toFixed(2)}%` : "--";
    const rocVerdict = roc === null ? "Insufficient Data"
      : roc >= 5 ? "Strong Positive"
      : roc > 0 ? "Positive"
      : roc <= -5 ? "Strong Negative"
      : "Negative";

    const deliv = typeof stock.deliveryPct === "number" && stock.deliveryPct > 0 ? stock.deliveryPct : null;
    const volSurge = typeof stock.volumeSurge === "number" && stock.volumeSurge > 0 ? stock.volumeSurge : null;
    const delivVal = deliv !== null ? `${deliv.toFixed(1)}%${volSurge !== null ? ` (Vol ${volSurge.toFixed(2)}x)` : ""}` : (volSurge !== null ? `Vol ${volSurge.toFixed(2)}x` : "--");
    const delivVerdict = deliv !== null
      ? (deliv >= 50 ? "High Accumulation" : deliv >= 35 ? "Moderate Delivery" : "Low Delivery")
      : (volSurge !== null ? (volSurge >= 1.25 ? "Volume Surge" : "Normal Volume") : "Neutral");

    const indPeers = resolvePeers("tech-indicators");
    const indAllCos = [stock, ...indPeers];
    const extractIndForCo = (co) => {
      const tInd = (co && co.technicals && co.technicals.indicators) || {};
      const coRsi = typeof tInd.rsi14 === "number" ? tInd.rsi14 : (typeof co.rsi14 === "number" ? co.rsi14 : null);
      const coRsiV = coRsi === null ? "Insufficient Data" : coRsi >= 70 ? "Overbought" : coRsi <= 30 ? "Oversold" : coRsi >= 55 ? "Bullish Momentum" : coRsi <= 45 ? "Bearish Momentum" : "Neutral";
      const coMacd = tInd.macd || null;
      const coMacdTxt = coMacd ? `${coMacd.macd.toFixed(2)} (Sig: ${coMacd.signal.toFixed(2)}, Hist: ${coMacd.histogram >= 0 ? "+" : ""}${coMacd.histogram.toFixed(2)})` : (typeof co.macdHist === "number" ? `Hist: ${co.macdHist >= 0 ? "+" : ""}${co.macdHist.toFixed(2)}` : "--");
      const coMacdV = coMacd ? ((coMacd.macd > coMacd.signal && coMacd.histogram > 0) ? "Bullish Crossover" : "Bearish Crossover") : (typeof co.macdHist === "number" ? (co.macdHist > 0 ? "Bullish Crossover" : "Bearish Crossover") : "Insufficient Data");
      const coBb = tInd.bollinger || null;
      const coBbTxt = coBb ? `₹ ${formatInrPrice(coBb.lower)} – ₹ ${formatInrPrice(coBb.upper)} (${coBb.posPct.toFixed(0)}%)` : (typeof co.bbPct === "number" ? `${co.bbPct.toFixed(0)}%` : "--");
      const coBbV = coBb ? (coBb.posPct >= 95 ? "Overbought (Upper Band)" : coBb.posPct <= 5 ? "Oversold (Lower Band)" : coBb.widthPct < 8 ? "Volatility Squeeze" : "Normal Range") : (typeof co.bbPct === "number" ? (co.bbPct >= 95 ? "Overbought" : co.bbPct <= 5 ? "Oversold" : "Normal Range") : "Insufficient Data");
      const coAdx = typeof tInd.adx14 === "number" ? tInd.adx14 : (typeof co.adx14 === "number" ? co.adx14 : null);
      const coAdxTxt = typeof tInd.adx14 === "number" ? `${coAdx.toFixed(1)} (+DI: ${tInd.plusDi14?.toFixed(1) ?? "--"}, -DI: ${tInd.minusDi14?.toFixed(1) ?? "--"})` : (coAdx !== null ? coAdx.toFixed(1) : "--");
      const coAdxV = coAdx === null ? "Insufficient Data" : (typeof tInd.plusDi14 === "number" && typeof tInd.minusDi14 === "number" && coAdx >= 25 && tInd.plusDi14 > tInd.minusDi14) ? "Strong Uptrend" : (typeof tInd.plusDi14 === "number" && typeof tInd.minusDi14 === "number" && coAdx >= 25 && tInd.minusDi14 > tInd.plusDi14) ? "Strong Downtrend" : coAdx < 20 ? "Weak / Sideways" : "Moderate Trend";
      const coAtrPct = typeof tInd.atrPct === "number" ? tInd.atrPct : (typeof co.atrPct === "number" ? co.atrPct : null);
      const coAtrTxt = typeof tInd.atr14 === "number" ? `₹ ${formatInrPrice(tInd.atr14)} (${coAtrPct?.toFixed(2) ?? "--"}%)` : (coAtrPct !== null ? `${coAtrPct.toFixed(2)}%` : "--");
      const coAtrV = coAtrPct === null ? "Insufficient Data" : coAtrPct >= 4 ? "High Volatility" : coAtrPct <= 1.5 ? "Low Volatility" : "Moderate Volatility";
      const coStoch = tInd.stochastic || null;
      const coStochTxt = coStoch ? `%K: ${coStoch.k.toFixed(1)} / %D: ${coStoch.d.toFixed(1)}` : (typeof co.stochK === "number" ? `%K: ${co.stochK.toFixed(1)}` : "--");
      const coStochV = coStoch ? (coStoch.k >= 80 ? "Overbought" : coStoch.k <= 20 ? "Oversold" : coStoch.k > coStoch.d ? "Bullish" : "Bearish") : (typeof co.stochK === "number" ? (co.stochK >= 80 ? "Overbought" : co.stochK <= 20 ? "Oversold" : "Neutral") : "Insufficient Data");
      const coRoc = typeof tInd.roc14 === "number" ? tInd.roc14 : (typeof co.roc14 === "number" ? co.roc14 : null);
      const coRocTxt = coRoc !== null ? `${coRoc >= 0 ? "+" : ""}${coRoc.toFixed(2)}%` : "--";
      const coRocV = coRoc === null ? "Insufficient Data" : coRoc >= 5 ? "Strong Positive" : coRoc > 0 ? "Positive" : coRoc <= -5 ? "Strong Negative" : "Negative";
      const coDeliv = typeof co.deliveryPct === "number" && co.deliveryPct > 0 ? co.deliveryPct : null;
      const coVolS = typeof co.volumeSurge === "number" && co.volumeSurge > 0 ? co.volumeSurge : null;
      const coDelivTxt = coDeliv !== null ? `${coDeliv.toFixed(1)}%${coVolS !== null ? ` (Vol ${coVolS.toFixed(2)}x)` : ""}` : (coVolS !== null ? `Vol ${coVolS.toFixed(2)}x` : "--");
      const coDelivV = coDeliv !== null ? (coDeliv >= 50 ? "High Accumulation" : coDeliv >= 35 ? "Moderate Delivery" : "Low Delivery") : (coVolS !== null ? (coVolS >= 1.25 ? "Volume Surge" : "Normal Volume") : "Neutral");
      return [
        { name: "RSI (14)", value: coRsi !== null ? coRsi.toFixed(2) : "--", verdict: coRsiV },
        { name: "MACD (12, 26, 9)", value: coMacdTxt, verdict: coMacdV },
        { name: "Bollinger Bands (20, 2)", value: coBbTxt, verdict: coBbV },
        { name: "ADX (14)", value: coAdxTxt, verdict: coAdxV },
        { name: "ATR (14)", value: coAtrTxt, verdict: coAtrV },
        { name: "Stochastic (14, 3)", value: coStochTxt, verdict: coStochV },
        { name: "ROC (14-Day)", value: coRocTxt, verdict: coRocV },
        { name: "Delivery % & Volume Surge", value: coDelivTxt, verdict: coDelivV }
      ];
    };
    const coIndLists = indAllCos.map(extractIndForCo);
    const indRowIndices = filterCommonCompareRows(
      coIndLists[0].map((_, idx) => idx),
      (idx) => coIndLists.map((list) => list[idx].value),
      indPeers.length > 0
    );

    const indicatorRowsHtml = indRowIndices
      .map((rowIdx, dispIdx) => {
        const bg = dispIdx % 2 === 0 ? "#ffffff" : "#f8fafc";
        const rowName = coIndLists[0][rowIdx].name;
        if (indPeers.length === 0) {
          const r = coIndLists[0][rowIdx];
          return `
            <tr style="background:${bg}; border-bottom:1px solid #f1f5f9;">
              <td style="padding:9px 12px; font-weight:700; color:#0f172a; white-space:nowrap;">${escapeHtml(r.name)}</td>
              <td style="padding:9px 12px; text-align:right; font-weight:700; color:#0f172a; white-space:nowrap;">${escapeHtml(r.value)}</td>
              <td style="padding:9px 12px; text-align:center;">${renderVerdictBadge(r.verdict)}</td>
            </tr>
          `;
        }
        return `
          <tr style="background:${bg}; border-bottom:1px solid #f1f5f9;">
            <td style="padding:9px 12px; font-weight:700; color:#0f172a; white-space:nowrap;">${escapeHtml(rowName)}</td>
            ${coIndLists.map((list, cIdx) => {
              const r = list[rowIdx];
              return `
                <td style="padding:9px 10px; text-align:right; font-weight:700; color:${cIdx === 0 ? "#1d4ed8" : "#0f172a"}; white-space:nowrap;">${escapeHtml(r.value)}</td>
                <td style="padding:9px 10px; text-align:center; white-space:nowrap;">${renderVerdictBadge(r.verdict)}</td>
              `;
            }).join("")}
          </tr>
        `;
      })
      .join("");

    const fib = tech.fibonacci || null;
    const piv = tech.pivots || null;

    const fibTableHtml = fib ? `
      <div class="table-responsive-wrapper" style="overflow-x:auto; border:1px solid #e2e8f0; border-radius:8px;">
        <table class="stocks360-data-table" style="width:100%; border-collapse:collapse; font-size:0.84rem;">
          <thead>
            <tr style="background:#f8fafc; border-bottom:1px solid #e2e8f0; color:#475569; font-size:0.75rem; text-transform:uppercase;">
              <th scope="col" style="padding:8px 12px; text-align:left;">Fibonacci Ratio</th>
              <th scope="col" style="padding:8px 12px; text-align:right;">Price Level (₹)</th>
            </tr>
          </thead>
          <tbody>
            <tr style="background:#ffffff; border-bottom:1px solid #f1f5f9;"><td style="padding:7px 12px; font-weight:600;">0.0% (Swing High)</td><td style="padding:7px 12px; text-align:right; font-weight:700;">₹ ${formatInrPrice(fib.swingHigh)}</td></tr>
            <tr style="background:#f8fafc; border-bottom:1px solid #f1f5f9;"><td style="padding:7px 12px; font-weight:600;">23.6% Retracement</td><td style="padding:7px 12px; text-align:right; font-weight:700;">₹ ${formatInrPrice(fib.r236)}</td></tr>
            <tr style="background:#ffffff; border-bottom:1px solid #f1f5f9;"><td style="padding:7px 12px; font-weight:600;">38.2% Retracement</td><td style="padding:7px 12px; text-align:right; font-weight:700;">₹ ${formatInrPrice(fib.r382)}</td></tr>
            <tr style="background:#f8fafc; border-bottom:1px solid #f1f5f9;"><td style="padding:7px 12px; font-weight:600;">50.0% Retracement</td><td style="padding:7px 12px; text-align:right; font-weight:700;">₹ ${formatInrPrice(fib.r500)}</td></tr>
            <tr style="background:#ffffff; border-bottom:1px solid #f1f5f9;"><td style="padding:7px 12px; font-weight:600;">61.8% (Golden Ratio)</td><td style="padding:7px 12px; text-align:right; font-weight:700;">₹ ${formatInrPrice(fib.r618)}</td></tr>
            <tr style="background:#f8fafc; border-bottom:1px solid #f1f5f9;"><td style="padding:7px 12px; font-weight:600;">78.6% Retracement</td><td style="padding:7px 12px; text-align:right; font-weight:700;">₹ ${formatInrPrice(fib.r786)}</td></tr>
            <tr style="background:#ffffff;"><td style="padding:7px 12px; font-weight:600;">100.0% (Swing Low)</td><td style="padding:7px 12px; text-align:right; font-weight:700;">₹ ${formatInrPrice(fib.swingLow)}</td></tr>
          </tbody>
        </table>
      </div>
      <div style="margin-top:8px; font-size:0.82rem; color:#334155;">Current Zone: ${renderVerdictBadge(fib.zone)}</div>
    ` : "";

    const pivTableHtml = piv ? `
      <div class="table-responsive-wrapper" style="overflow-x:auto; border:1px solid #e2e8f0; border-radius:8px;">
        <table class="stocks360-data-table" style="width:100%; border-collapse:collapse; font-size:0.84rem;">
          <thead>
            <tr style="background:#f8fafc; border-bottom:1px solid #e2e8f0; color:#475569; font-size:0.75rem; text-transform:uppercase;">
              <th scope="col" style="padding:8px 12px; text-align:left;">Classic Pivot Level</th>
              <th scope="col" style="padding:8px 12px; text-align:right;">Price Level (₹)</th>
            </tr>
          </thead>
          <tbody>
            <tr style="background:#ffffff; border-bottom:1px solid #f1f5f9;"><td style="padding:7px 12px; font-weight:600; color:#b91c1c;">Resistance 3 (R3)</td><td style="padding:7px 12px; text-align:right; font-weight:700;">₹ ${formatInrPrice(piv.r3)}</td></tr>
            <tr style="background:#f8fafc; border-bottom:1px solid #f1f5f9;"><td style="padding:7px 12px; font-weight:600; color:#b91c1c;">Resistance 2 (R2)</td><td style="padding:7px 12px; text-align:right; font-weight:700;">₹ ${formatInrPrice(piv.r2)}</td></tr>
            <tr style="background:#ffffff; border-bottom:1px solid #f1f5f9;"><td style="padding:7px 12px; font-weight:600; color:#b91c1c;">Resistance 1 (R1)</td><td style="padding:7px 12px; text-align:right; font-weight:700;">₹ ${formatInrPrice(piv.r1)}</td></tr>
            <tr style="background:#eff6ff; border-bottom:1px solid #bfdbfe;"><td style="padding:7px 12px; font-weight:800; color:#1d4ed8;">Pivot Point (PP)</td><td style="padding:7px 12px; text-align:right; font-weight:800; color:#1d4ed8;">₹ ${formatInrPrice(piv.pp)}</td></tr>
            <tr style="background:#ffffff; border-bottom:1px solid #f1f5f9;"><td style="padding:7px 12px; font-weight:600; color:#15803d;">Support 1 (S1)</td><td style="padding:7px 12px; text-align:right; font-weight:700;">₹ ${formatInrPrice(piv.s1)}</td></tr>
            <tr style="background:#f8fafc; border-bottom:1px solid #f1f5f9;"><td style="padding:7px 12px; font-weight:600; color:#15803d;">Support 2 (S2)</td><td style="padding:7px 12px; text-align:right; font-weight:700;">₹ ${formatInrPrice(piv.s2)}</td></tr>
            <tr style="background:#ffffff;"><td style="padding:7px 12px; font-weight:600; color:#15803d;">Support 3 (S3)</td><td style="padding:7px 12px; text-align:right; font-weight:700;">₹ ${formatInrPrice(piv.s3)}</td></tr>
          </tbody>
        </table>
      </div>
    ` : "";

    const fmtSignedPct = (v) => {
      if (typeof v !== "number" || !Number.isFinite(v)) return "";
      const sign = v >= 0 ? "+" : "";
      return `${sign}${v.toFixed(2)}%`;
    };

    const dayChgPctNum = Number(stock.dayChangePct) || 0;
    const todayVolNum = typeof stock.volume === "number" && stock.volume > 0 ? stock.volume : null;
    const todayVolChg = typeof stock.volumeChangePct === "number" && Number.isFinite(stock.volumeChangePct) ? stock.volumeChangePct : null;
    const todayDelivChg = typeof stock.deliveryChangePct === "number" && Number.isFinite(stock.deliveryChangePct) ? stock.deliveryChangePct : null;
    const v5 = typeof stock.volAvg5d === "number" && stock.volAvg5d > 0 ? stock.volAvg5d : null;
    const v10 = typeof stock.volAvg10d === "number" && stock.volAvg10d > 0 ? stock.volAvg10d : null;
    const v20 = typeof stock.volAvg20d === "number" && stock.volAvg20d > 0 ? stock.volAvg20d : null;
    const d5 = typeof stock.deliveryAvg5d === "number" && stock.deliveryAvg5d > 0 ? stock.deliveryAvg5d : null;
    const d10 = typeof stock.deliveryAvg10d === "number" && stock.deliveryAvg10d > 0 ? stock.deliveryAvg10d : null;
    const d20 = typeof stock.deliveryAvg20d === "number" && stock.deliveryAvg20d > 0 ? stock.deliveryAvg20d : null;

    const getTodayDvVerdict = () => {
      if (deliv === null && todayVolNum === null) return "Insufficient Data";
      const highDeliv = deliv !== null && (deliv >= 50 || (d20 !== null && deliv > d20));
      const lowDeliv = deliv !== null && deliv < 35;
      const highVol = todayVolNum !== null && v20 !== null && todayVolNum >= v20;
      if (dayChgPctNum > 0 && highDeliv && (highVol || v20 === null)) return "Bullish";
      if (dayChgPctNum < 0 && highDeliv) return "Dip Accumulation Watch";
      if (dayChgPctNum < 0 && lowDeliv && highVol) return "Bearish";
      return "Neutral";
    };

    const getPeriodDvVerdict = (dAvg) => {
      if (dAvg === null) return "Insufficient Data";
      if (dAvg >= 50) return "High Accumulation";
      if (dAvg >= 35) return "Moderate Delivery";
      return "Low Delivery";
    };

    const isIntradaySession = typeof shouldUseDelayedQuotesToday === "function" && shouldUseDelayedQuotesToday();
    const dvTrendRows = [
      {
        period: isIntradaySession ? "Today (15m Vol / Last EOD Deliv)" : "Latest EOD",
        vol: todayVolNum !== null ? `${todayVolNum.toLocaleString("en-IN")}${todayVolChg !== null ? ` (${fmtSignedPct(todayVolChg)})` : ""}` : "--",
        deliv: deliv !== null ? `${deliv.toFixed(2)}%${todayDelivChg !== null ? ` (${fmtSignedPct(todayDelivChg)})` : ""}` : "--",
        verdict: getTodayDvVerdict()
      },
      {
        period: "5-Day Avg",
        vol: v5 !== null ? v5.toLocaleString("en-IN") : "--",
        deliv: d5 !== null ? `${d5.toFixed(2)}%` : "--",
        verdict: getPeriodDvVerdict(d5)
      },
      {
        period: "10-Day Avg",
        vol: v10 !== null ? v10.toLocaleString("en-IN") : "--",
        deliv: d10 !== null ? `${d10.toFixed(2)}%` : "--",
        verdict: getPeriodDvVerdict(d10)
      },
      {
        period: "20-Day Avg",
        vol: v20 !== null ? v20.toLocaleString("en-IN") : "--",
        deliv: d20 !== null ? `${d20.toFixed(2)}%` : "--",
        verdict: getPeriodDvVerdict(d20)
      }
    ];

    const dvPeers = resolvePeers("tech-delivery");
    const dvAllCos = [stock, ...dvPeers];
    const getDvMetricsForCo = (co, idx) => {
      if (idx === 0) {
        const pVol = typeof co.volume === "number" && co.volume > 0 ? co.volume : null;
        const pVolChg = typeof co.volumeChangePct === "number" && Number.isFinite(co.volumeChangePct) ? co.volumeChangePct : null;
        const pDeliv = typeof co.deliveryPct === "number" && co.deliveryPct > 0 ? co.deliveryPct : null;
        const pDelivChg = typeof co.deliveryChangePct === "number" && Number.isFinite(co.deliveryChangePct) ? co.deliveryChangePct : null;
        const pV20 = typeof co.volAvg20d === "number" && co.volAvg20d > 0 ? co.volAvg20d : null;
        const pD20 = typeof co.deliveryAvg20d === "number" && co.deliveryAvg20d > 0 ? co.deliveryAvg20d : null;
        const pChg = Number(co.dayChangePct) || 0;
        let pVerdict = "Neutral";
        if (pDeliv === null && pVol === null) pVerdict = "Insufficient Data";
        else {
          const hDeliv = pDeliv !== null && (pDeliv >= 50 || (pD20 !== null && pDeliv > pD20));
          const lDeliv = pDeliv !== null && pDeliv < 35;
          const hVol = pVol !== null && pV20 !== null && pVol >= pV20;
          if (pChg > 0 && hDeliv && (hVol || pV20 === null)) pVerdict = "Bullish";
          else if (pChg < 0 && hDeliv) pVerdict = "Dip Accumulation Watch";
          else if (pChg < 0 && lDeliv && hVol) pVerdict = "Bearish";
        }
        return {
          vol: pVol !== null ? `${pVol.toLocaleString("en-IN")}${pVolChg !== null ? ` (${fmtSignedPct(pVolChg)})` : ""}` : "--",
          deliv: pDeliv !== null ? `${pDeliv.toFixed(2)}%${pDelivChg !== null ? ` (${fmtSignedPct(pDelivChg)})` : ""}` : "--",
          verdict: pVerdict
        };
      }
      const pVol = idx === 1 ? co.volAvg5d : idx === 2 ? co.volAvg10d : co.volAvg20d;
      const pDeliv = idx === 1 ? co.deliveryAvg5d : idx === 2 ? co.deliveryAvg10d : co.deliveryAvg20d;
      const pVolStr = typeof pVol === "number" && pVol > 0 ? pVol.toLocaleString("en-IN") : "--";
      const pDelivStr = typeof pDeliv === "number" && pDeliv > 0 ? `${pDeliv.toFixed(2)}%` : "--";
      return {
        vol: pVolStr,
        deliv: pDelivStr,
        verdict: getPeriodDvVerdict(typeof pDeliv === "number" && pDeliv > 0 ? pDeliv : null)
      };
    };
    const dvRowIndices = filterCommonCompareRows(
      dvTrendRows.map((_, idx) => idx),
      (idx) => {
        const vals = [];
        dvAllCos.forEach((co, cIdx) => {
          const m = cIdx === 0 ? dvTrendRows[idx] : getDvMetricsForCo(co, idx);
          vals.push(m.vol, m.deliv);
        });
        return vals;
      },
      dvPeers.length > 0
    );
    const dvTrendRowsHtml = dvRowIndices
      .map((rowIdx, dispIdx) => {
        const r = dvTrendRows[rowIdx];
        const bg = dispIdx % 2 === 0 ? "#ffffff" : "#f8fafc";
        if (dvPeers.length === 0) {
          return `
            <tr style="background:${bg}; border-bottom:1px solid #f1f5f9;">
              <td style="padding:9px 12px; font-weight:700; color:#1e293b;">${r.period}</td>
              <td style="padding:9px 12px; text-align:right; color:#0f172a; font-weight:600;">${r.vol}</td>
              <td style="padding:9px 12px; text-align:right; color:#2563eb; font-weight:700;">${r.deliv}</td>
              <td style="padding:9px 12px; text-align:center;">${renderVerdictBadge(r.verdict)}</td>
            </tr>
          `;
        }
        return `
          <tr style="background:${bg}; border-bottom:1px solid #f1f5f9;">
            <td style="padding:9px 12px; font-weight:700; color:#1e293b; white-space:nowrap;">${r.period}</td>
            ${dvAllCos.map((co, cIdx) => {
              const m = cIdx === 0 ? r : getDvMetricsForCo(co, rowIdx);
              return `
                <td style="padding:9px 10px; text-align:right; color:${cIdx === 0 ? "#1d4ed8" : "#0f172a"}; font-weight:600; white-space:nowrap;">${m.vol}</td>
                <td style="padding:9px 10px; text-align:right; color:#2563eb; font-weight:700; white-space:nowrap;">${m.deliv}</td>
                <td style="padding:9px 10px; text-align:center; white-space:nowrap;">${renderVerdictBadge(m.verdict)}</td>
              `;
            }).join("")}
          </tr>
        `;
      })
      .join("");

    const maHeadHtml = maPeers.length === 0
      ? `
        <th scope="col" style="padding:9px 12px; text-align:left;">Period</th>
        <th scope="col" style="padding:9px 12px; text-align:right;">SMA (₹)</th>
        <th scope="col" style="padding:9px 12px; text-align:center;">SMA Verdict</th>
        <th scope="col" style="padding:9px 12px; text-align:right;">EMA (₹)</th>
        <th scope="col" style="padding:9px 12px; text-align:center;">EMA Verdict</th>
      `
      : `<th scope="col" style="padding:9px 12px; text-align:left;">Period</th>${maAllCos.map((co, cIdx) => `
        <th scope="col" style="padding:9px 10px; text-align:right; color:${cIdx === 0 ? "#1d4ed8" : "#475569"};">${escapeHtml(co.symbol)} SMA</th>
        <th scope="col" style="padding:9px 10px; text-align:right; color:${cIdx === 0 ? "#1d4ed8" : "#475569"};">${escapeHtml(co.symbol)} EMA</th>
        <th scope="col" style="padding:9px 10px; text-align:center; color:${cIdx === 0 ? "#1d4ed8" : "#475569"};">Verdict</th>
      `).join("")}`;

    const indHeadHtml = indPeers.length === 0
      ? `
        <th scope="col" style="padding:9px 12px; text-align:left;">Indicator</th>
        <th scope="col" style="padding:9px 12px; text-align:right;">Value</th>
        <th scope="col" style="padding:9px 12px; text-align:center;">Verdict</th>
      `
      : `<th scope="col" style="padding:9px 12px; text-align:left;">Indicator</th>${indAllCos.map((co, cIdx) => `
        <th scope="col" style="padding:9px 10px; text-align:right; color:${cIdx === 0 ? "#1d4ed8" : "#475569"};">${escapeHtml(co.symbol)}</th>
        <th scope="col" style="padding:9px 10px; text-align:center; color:${cIdx === 0 ? "#1d4ed8" : "#475569"};">Verdict</th>
      `).join("")}`;

    const dvHeadHtml = dvPeers.length === 0
      ? `
        <th scope="col" style="padding:9px 12px; text-align:left;">Timeframe</th>
        <th scope="col" style="padding:9px 12px; text-align:right;">Volume</th>
        <th scope="col" style="padding:9px 12px; text-align:right;">Delivery %</th>
        <th scope="col" style="padding:9px 12px; text-align:center;">Verdict</th>
      `
      : `<th scope="col" style="padding:9px 12px; text-align:left;">Timeframe</th>${dvAllCos.map((co, cIdx) => `
        <th scope="col" style="padding:9px 10px; text-align:right; color:${cIdx === 0 ? "#1d4ed8" : "#475569"};">${escapeHtml(co.symbol)} Vol</th>
        <th scope="col" style="padding:9px 10px; text-align:right; color:${cIdx === 0 ? "#1d4ed8" : "#475569"};">Deliv %</th>
        <th scope="col" style="padding:9px 10px; text-align:center; color:${cIdx === 0 ? "#1d4ed8" : "#475569"};">Verdict</th>
      `).join("")}`;

    return `
      <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:10px; margin-bottom:16px;">
        <h3 style="font-size:1.25rem; color:#0f172a; margin:0; font-weight:700;">Technicals</h3>
        <div>
          ${renderVerdictBadge(tech.overallRating)}
        </div>
      </div>

      <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:10px; margin:0 0 10px 0;">
        <h4 style="font-size:1.05rem; color:#0f172a; margin:0; font-weight:800;">Moving Averages</h4>
        ${buildPeerCompareControlHtml("tech-ma", "Compare Moving Averages", stock, selMap["tech-ma"] || [])}
      </div>
      <div id="company-tech-ma-container" class="table-responsive-wrapper" style="overflow-x:auto; border:1px solid #e2e8f0; border-radius:8px; margin-bottom:20px;">
        <table class="stocks360-data-table" style="width:100%; border-collapse:collapse; font-size:0.86rem; min-width:560px;">
          <thead>
            <tr style="background:#f8fafc; border-bottom:1px solid #e2e8f0; color:#475569; font-size:0.75rem; text-transform:uppercase;">
              ${maHeadHtml}
            </tr>
          </thead>
          <tbody>
            ${maRowsHtml || `<tr><td colspan="10" style="padding:14px; color:#64748b;">No common moving average periods available across selected companies.</td></tr>`}
          </tbody>
        </table>
      </div>

      <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:10px; margin:0 0 10px 0;">
        <h4 style="font-size:1.05rem; color:#0f172a; margin:0; font-weight:800;">Indicators</h4>
        ${buildPeerCompareControlHtml("tech-indicators", "Compare Indicators", stock, selMap["tech-indicators"] || [])}
      </div>
      <div id="company-tech-indicators-container" class="table-responsive-wrapper" style="overflow-x:auto; border:1px solid #e2e8f0; border-radius:8px; margin-bottom:20px;">
        <table class="stocks360-data-table" style="width:100%; border-collapse:collapse; font-size:0.86rem; min-width:500px;">
          <thead>
            <tr style="background:#f8fafc; border-bottom:1px solid #e2e8f0; color:#475569; font-size:0.75rem; text-transform:uppercase;">
              ${indHeadHtml}
            </tr>
          </thead>
          <tbody>
            ${indicatorRowsHtml || `<tr><td colspan="10" style="padding:14px; color:#64748b;">No common technical indicators available across selected companies.</td></tr>`}
          </tbody>
        </table>
      </div>

      <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:10px; margin:0 0 10px 0;">
        <h4 style="font-size:1.05rem; color:#0f172a; margin:0; font-weight:800;">Delivery &amp; Volume Trends</h4>
        ${buildPeerCompareControlHtml("tech-delivery", "Compare Delivery & Volume", stock, selMap["tech-delivery"] || [])}
      </div>
      <div id="company-tech-delivery-container" class="table-responsive-wrapper" style="overflow-x:auto; border:1px solid #e2e8f0; border-radius:8px; margin-bottom:20px;">
        <table class="stocks360-data-table" style="width:100%; border-collapse:collapse; font-size:0.86rem; min-width:520px;">
          <thead>
            <tr style="background:#f8fafc; border-bottom:1px solid #e2e8f0; color:#475569; font-size:0.75rem; text-transform:uppercase;">
              ${dvHeadHtml}
            </tr>
          </thead>
          <tbody>
            ${dvTrendRowsHtml || `<tr><td colspan="10" style="padding:14px; color:#64748b;">No common delivery &amp; volume trends available across selected companies.</td></tr>`}
          </tbody>
        </table>
      </div>

      ${(fibTableHtml || pivTableHtml) ? `
        <h4 style="font-size:1.05rem; color:#0f172a; margin:0 0 10px 0; font-weight:800;">Fibonacci Retracement &amp; Pivot Levels</h4>
        <div style="display:grid; grid-template-columns:repeat(auto-fit, minmax(290px, 1fr)); gap:16px;">
          ${fibTableHtml ? `<div>${fibTableHtml}</div>` : ""}
          ${pivTableHtml ? `<div>${pivTableHtml}</div>` : ""}
        </div>
      ` : ""}
    `;
  }

  function getStockPeerGroup(stock) {
    if (!stock || !stock.symbol) return [];
    const dataset = getStockDataset();
    const targetInd = String(stock.industry || "").trim().toLowerCase();
    const targetSec = String(stock.sector || "").trim().toLowerCase();

    function peerRankScore(p) {
      const mcap = Number(p.marketCapCr) || 0;
      const hasFullRatios = mcap > 0 && typeof p.pe === "number" && typeof p.roePct === "number" && typeof p.debtToEquity === "number";
      if (hasFullRatios) return mcap * 1000000;
      if (mcap > 0) return mcap * 100000;
      return ((Number(p.cmp) || 0) * (Number(p.volume) || 0)) / 10000000;
    }

    const industryPeers = [];
    const seenSyms = new Set();
    if (targetInd) {
      for (const s of dataset) {
        if (s && s.symbol && String(s.industry || "").trim().toLowerCase() === targetInd) {
          seenSyms.add(s.symbol);
          industryPeers.push(s);
        }
      }
    }
    industryPeers.sort((a, b) => peerRankScore(b) - peerRankScore(a));

    const topPeers = [];
    const included = new Set();
    for (const p of industryPeers) {
      if (topPeers.length >= 7 && p.symbol !== stock.symbol) continue;
      if (!included.has(p.symbol)) {
        included.add(p.symbol);
        topPeers.push(p.symbol === stock.symbol ? stock : p);
      }
      if (topPeers.length >= 8) break;
    }

    if (!included.has(stock.symbol)) {
      included.add(stock.symbol);
      topPeers.push(stock);
    }

    if (topPeers.length < 8 && targetSec) {
      const sectorBackfill = [];
      for (const s of dataset) {
        if (s && s.symbol && !seenSyms.has(s.symbol) && !included.has(s.symbol) && String(s.sector || "").trim().toLowerCase() === targetSec) {
          sectorBackfill.push(s);
        }
      }
      sectorBackfill.sort((a, b) => peerRankScore(b) - peerRankScore(a));
      for (const p of sectorBackfill) {
        if (topPeers.length >= 8) break;
        included.add(p.symbol);
        topPeers.push(p);
      }
    }

    topPeers.sort((a, b) => peerRankScore(b) - peerRankScore(a));
    return topPeers;
  }

  function getIndustryPeerCandidates(stock) {
    if (!stock || !stock.symbol) return [];
    const curSym = String(stock.symbol).toUpperCase();
    return getStockPeerGroup(stock).filter(
      (p) => p && p.symbol && p.symbol.toUpperCase() !== curSym && (stock.exchanges === "BSE" || p.exchanges !== "BSE")
    );
  }

  function buildPeerCompareControlHtml(sectionKey, btnLabel, stock, selectedPeers) {
    if (!stock || stock.exchanges === "BSE") return "";
    const candidates = getIndustryPeerCandidates(stock);
    if (candidates.length === 0) return "";
    const selected = Array.isArray(selectedPeers) ? selectedPeers : [];
    const btnId = `peer-combo-btn-${sectionKey}`;
    const listId = `peer-combo-list-${sectionKey}`;
    const activeText = selected.length > 0 ? `Compare: ${selected.join(", ")}` : (btnLabel || "Compare with Peers");
    const maxReached = selected.length >= 2;

    return `
      <div class="deals-combo-wrapper peer-compare-block" data-peer-section="${escapeHtml(sectionKey)}" style="position:relative; display:inline-block;">
        <button
          type="button"
          id="${btnId}"
          class="deals-combo-btn peer-compare-toggle-btn"
          data-section="${escapeHtml(sectionKey)}"
          data-rest-label="${escapeHtml(btnLabel || "Compare with Peers")}"
          aria-haspopup="listbox"
          aria-expanded="false"
          aria-controls="${listId}"
          style="padding:7px 14px; border:1px solid #2563eb; border-radius:8px; font-weight:700; background:${selected.length > 0 ? "#eff6ff" : "#ffffff"}; color:#1e3a8a; font-size:0.84rem; cursor:pointer; display:inline-flex; align-items:center; justify-content:space-between; gap:8px;"
        >
          <span class="peer-combo-btn-text">${escapeHtml(activeText)}</span>
        </button>
        <div
          id="${listId}"
          class="peer-compare-listbox"
          role="listbox"
          aria-multiselectable="true"
          aria-label="${escapeHtml(btnLabel || "Compare with Peers")}"
          hidden
          style="position:absolute; top:calc(100% + 4px); right:0; width:min(320px, calc(100vw - 24px)); max-height:300px; overflow-y:auto; background:#ffffff; border:1px solid #cbd5e1; border-radius:8px; box-shadow:0 10px 24px rgba(15,23,42,0.14); z-index:200; padding:0 6px 6px 6px;"
        >
          ${candidates.length > 8 ? `
            <div style="position:sticky; top:0; background:#ffffff; padding:6px 0; border-bottom:1px solid #e2e8f0; margin-bottom:4px; z-index:1;">
              <input
                type="search"
                class="peer-combo-search"
                data-section="${escapeHtml(sectionKey)}"
                placeholder="Search ${candidates.length} peers..."
                aria-label="Filter peers"
                style="width:100%; box-sizing:border-box; padding:6px 10px; border:1px solid #cbd5e1; border-radius:6px; font-size:0.82rem; color:#0f172a; outline:none;"
              >
            </div>
          ` : `<div style="height:6px;"></div>`}
          ${candidates
            .map((p) => {
              const isSel = selected.includes(p.symbol);
              const isDisabled = !isSel && maxReached;
              const searchKey = `${p.symbol} ${p.name || ""}`.toLowerCase();
              return `
                <button
                  type="button"
                  role="option"
                  class="deals-combo-option peer-cmp-option"
                  data-section="${escapeHtml(sectionKey)}"
                  data-symbol="${escapeHtml(p.symbol)}"
                  data-peer-search="${escapeHtml(searchKey)}"
                  aria-selected="${isSel ? "true" : "false"}"
                  aria-disabled="${isDisabled ? "true" : "false"}"
                  style="display:flex; align-items:center; gap:8px; width:100%; text-align:left; padding:8px 10px; border:none; border-radius:6px; cursor:${isDisabled ? "not-allowed" : "pointer"}; font-size:0.84rem; font-weight:${isSel ? "700" : "600"}; color:${isSel ? "#1d4ed8" : "#1e293b"}; opacity:${isDisabled ? "0.5" : "1"}; background:${isSel ? "#eff6ff" : "#ffffff"};"
                >
                  <span class="peer-opt-check" aria-hidden="true" style="font-size:0.9rem; width:16px; flex-shrink:0; text-align:center;">${isSel ? "☑" : "☐"}</span>
                  <span style="overflow:hidden; text-overflow:ellipsis; white-space:nowrap;">${escapeHtml(p.symbol)}${p.name ? ` — ${escapeHtml(String(p.name))}` : ""}</span>
                </button>
              `;
            })
            .join("")}
          <div class="peer-combo-empty" hidden style="padding:10px; text-align:center; font-size:0.82rem; color:#64748b;">No matching peers</div>
        </div>
      </div>
    `;

    wirePeerCompareHandlers(stockResult, stock);
  }

  function hydrateStockWithVerifiedProfile(targetStock, verified) {
    if (!targetStock || !verified || typeof verified !== "object") return targetStock;
    const protectedFields = new Set([
      "cmp", "dayOpen", "dayHigh", "dayLow", "prevClose", "dayChange", "dayChangePct",
      "isGain", "high52", "low52", "volume", "avgVolume", "volumeSurge",
      "dma50", "dma200", "rsi14", "goldenCross", "lastUpdated", "sector", "name", "symbol"
    ]);
    Object.keys(verified).forEach((k) => {
      if (!protectedFields.has(k) && verified[k] !== null && verified[k] !== undefined) {
        targetStock[k] = verified[k];
      }
    });
    if (verified.ratios && typeof verified.ratios === "object") {
      [
        "marketCapCr", "pe", "ttmEps", "ttmSalesCr", "ttmPatCr", "bookValue",
        "roePct", "rocePct", "debtToEquity", "promoterPct", "assetTurnover",
        "fixedAssetTurnover", "cfoToPat", "debtorDays", "inventoryDays",
        "payableDays", "workingCapitalDays"
      ].forEach((rk) => {
        if (targetStock[rk] === null || targetStock[rk] === undefined) {
          if (typeof verified.ratios[rk] === "number" && isFinite(verified.ratios[rk])) {
            targetStock[rk] = verified.ratios[rk];
          }
        }
      });
    }
    targetStock._profileLoaded = true;
    return targetStock;
  }

  function getUnifiedSelectedPeers(stock) {
    if (!stock || !stock.symbol) return [];
    const curSym = String(stock.symbol).toUpperCase();
    if (window._stocks360SelectedPeersOwner !== curSym) {
      window._stocks360SelectedPeers = [];
      window._stocks360SelectedPeersOwner = curSym;
    }
    return Array.isArray(window._stocks360SelectedPeers) ? window._stocks360SelectedPeers.slice() : [];
  }

  function getUnifiedPeerStocks(stock) {
    const syms = getUnifiedSelectedPeers(stock);
    if (syms.length === 0) return [];
    const dataset = getStockDataset();
    return syms
      .map((sym) => dataset.find((s) => s && s.symbol && s.symbol.toUpperCase() === String(sym).toUpperCase()))
      .filter(Boolean);
  }

  function syncAllPeerComboControls(rootEl, selectedSyms) {
    if (!rootEl) return;
    const selected = Array.isArray(selectedSyms) ? selectedSyms : [];
    const maxReached = selected.length >= 2;
    rootEl.querySelectorAll(".peer-compare-block").forEach((block) => {
      const btn = block.querySelector(".peer-compare-toggle-btn");
      const listEl = block.querySelector(".peer-compare-listbox");
      if (btn) {
        const textEl = btn.querySelector(".peer-combo-btn-text");
        const rest = btn.getAttribute("data-rest-label") || "Compare with Peers";
        if (textEl) textEl.textContent = selected.length > 0 ? `Compare: ${selected.join(", ")}` : rest;
        btn.style.background = selected.length > 0 ? "#eff6ff" : "#ffffff";
      }
      if (listEl) {
        listEl.querySelectorAll(".peer-cmp-option").forEach((optEl) => {
          const val = optEl.getAttribute("data-symbol") || "";
          const sel = Boolean(val && selected.includes(val));
          const dis = !sel && maxReached;
          optEl.setAttribute("aria-selected", sel ? "true" : "false");
          optEl.setAttribute("aria-disabled", dis ? "true" : "false");
          optEl.style.background = sel ? "#eff6ff" : "#ffffff";
          optEl.style.color = sel ? "#1d4ed8" : "#1e293b";
          optEl.style.fontWeight = sel ? "700" : "600";
          optEl.style.opacity = dis ? "0.5" : "1";
          optEl.style.cursor = dis ? "not-allowed" : "pointer";
          const chk = optEl.querySelector(".peer-opt-check");
          if (chk) chk.textContent = sel ? "☑" : "☐";
        });
      }
    });
  }

  async function ensurePeerProfilesHydrated(peerStocks) {
    if (!Array.isArray(peerStocks) || peerStocks.length === 0) return;
    await Promise.all(
      peerStocks.map((c) => {
        if (!c || !c.symbol || c._profileLoaded) return Promise.resolve();
        return loadVerifiedProfile(c.symbol).then((prof) => {
          if (prof) {
            hydrateStockWithVerifiedProfile(c, prof);
          } else {
            c._profileLoaded = true;
          }
        });
      })
    );
  }

  async function applyPeerMergeToSection(sectionKey, stock, selectedSyms) {
    const syms = Array.isArray(selectedSyms) ? selectedSyms.slice(0, 2) : [];
    window._stocks360SelectedPeersOwner = stock && stock.symbol ? String(stock.symbol).toUpperCase() : "";
    window._stocks360SelectedPeers = syms.slice();
    window._stocks360TechPeers = window._stocks360TechPeers || {};
    ["tech-ma", "tech-indicators", "tech-delivery", "tech-pivots"].forEach((tk) => {
      window._stocks360TechPeers[tk] = syms.slice();
    });

    const dataset = getStockDataset();
    const peerStocks = syms
      .map((sym) => dataset.find((s) => s && s.symbol && s.symbol.toUpperCase() === String(sym).toUpperCase()))
      .filter(Boolean);

    if (peerStocks.length > 0) {
      await ensurePeerProfilesHydrated(peerStocks);
      if (!activeCompanyData || activeCompanyData.symbol !== stock.symbol) return;
    }

    const renderAndRebind = (containerId, htmlStr) => {
      const el = document.getElementById(containerId);
      if (!el) return;
      el.innerHTML = htmlStr;
      wirePeerCompareHandlers(el, stock);
    };

    const allFinSections = [
      ["fin-fundamentals", () => renderAndRebind("company-fundamentals-container", buildFundamentalsGridHtml(stock, null, peerStocks))],
      ["fin-shareholding", () => renderAndRebind("company-shareholding-container", buildShareholdingHtml(stock.shareholding, false, stock.symbol, peerStocks))],
      ["fin-quarterly", () => renderAndRebind("company-quarterly-container", buildQuarterlyTableHtml(stock.quarterlyResults, false, stock.symbol, peerStocks))],
      ["fin-annual-pnl", () => renderAndRebind("company-annual-pnl-container", buildAnnualPnlTableHtml(stock.annualPnl, false, stock.symbol, peerStocks))],
      ["fin-balancesheet", () => renderAndRebind("company-balancesheet-container", buildBalanceSheetTableHtml(stock.balanceSheet, false, stock.symbol, peerStocks))],
      ["fin-cashflow", () => renderAndRebind("company-cashflow-container", buildCashFlowTableHtml(stock.cashFlows, false, stock.symbol, peerStocks))],
      ["fin-ratios", () => renderAndRebind("company-ratios-container", buildFinancialRatiosTableHtml(stock, false, peerStocks))]
    ];

    allFinSections.forEach(([, fn]) => fn());

    const techContainer = document.getElementById("company-technicals-container");
    if (techContainer) {
      techContainer.innerHTML = buildComprehensiveTechnicalsHtml(stock, false, window._stocks360TechPeers);
      wirePeerCompareHandlers(techContainer, stock);
    }
    const rootEl = document.getElementById("stock-result");
    if (rootEl) syncAllPeerComboControls(rootEl, syms);
  }

  function wirePeerCompareHandlers(rootEl, stock) {
    if (!rootEl) return;

    function getVisibleOptions(listEl) {
      return Array.from(listEl.querySelectorAll(".peer-cmp-option")).filter(
        (opt) => opt.style.display !== "none"
      );
    }

    function hasHiddenAttr(el) {
      return Boolean(el.hidden || (typeof el.hasAttribute === "function" && el.hasAttribute("hidden")));
    }

    function positionPeerListbox(btn, listEl) {
      const rect = btn.getBoundingClientRect();
      if (rect.right < 330) {
        listEl.style.left = "0";
        listEl.style.right = "auto";
      } else {
        listEl.style.right = "0";
        listEl.style.left = "auto";
      }
      const spaceBelow = window.innerHeight - rect.bottom;
      if (spaceBelow < 310 && rect.top > 310) {
        listEl.style.top = "auto";
        listEl.style.bottom = "calc(100% + 4px)";
      } else {
        listEl.style.top = "calc(100% + 4px)";
        listEl.style.bottom = "auto";
      }
    }

    function collapsePeerListbox(btn, listEl, restoreFocus) {
      if (listEl) {
        listEl.hidden = true;
        if (typeof listEl.setAttribute === "function") listEl.setAttribute("hidden", "");
      }
      if (btn) {
        btn.setAttribute("aria-expanded", "false");
        if (restoreFocus && typeof btn.focus === "function") {
          btn.focus({ preventScroll: true });
        }
      }
    }

    function openPeerListbox(btn, listEl, focusLast) {
      rootEl.querySelectorAll(".peer-compare-listbox").forEach((other) => {
        if (other !== listEl) {
          other.hidden = true;
          if (typeof other.setAttribute === "function") other.setAttribute("hidden", "");
        }
      });
      rootEl.querySelectorAll(".peer-compare-toggle-btn").forEach((otherBtn) => {
        if (otherBtn !== btn) otherBtn.setAttribute("aria-expanded", "false");
      });
      positionPeerListbox(btn, listEl);
      btn.setAttribute("aria-expanded", "true");
      listEl.hidden = false;
      if (typeof listEl.removeAttribute === "function") listEl.removeAttribute("hidden");
      const opts = getVisibleOptions(listEl);
      const firstSelectedIdx = opts.findIndex((o) => o.getAttribute("aria-selected") === "true");
      const target = focusLast
        ? opts[opts.length - 1]
        : (firstSelectedIdx >= 0 ? opts[firstSelectedIdx] : opts[0]);
      if (target && typeof target.focus === "function") {
        target.focus({ preventScroll: true });
      }
    }

    rootEl.querySelectorAll(".peer-compare-toggle-btn").forEach((btn) => {
      if (btn.dataset.bound) return;
      btn.dataset.bound = "1";
      btn.addEventListener("click", (e) => {
        e.stopPropagation();
        const key = btn.getAttribute("data-section");
        const listEl = rootEl.querySelector(`#peer-combo-list-${key}`);
        if (!listEl) return;
        if (hasHiddenAttr(listEl)) {
          openPeerListbox(btn, listEl, false);
        } else {
          collapsePeerListbox(btn, listEl, false);
        }
      });
      btn.addEventListener("keydown", (e) => {
        const key = btn.getAttribute("data-section");
        const listEl = rootEl.querySelector(`#peer-combo-list-${key}`);
        if (!listEl) return;
        if (e.key === "ArrowDown" || e.key === "Down") {
          e.preventDefault();
          openPeerListbox(btn, listEl, false);
        } else if (e.key === "ArrowUp" || e.key === "Up") {
          e.preventDefault();
          openPeerListbox(btn, listEl, true);
        } else if ((e.key === "Escape" || e.key === "Esc") && !hasHiddenAttr(listEl)) {
          e.preventDefault();
          collapsePeerListbox(btn, listEl, true);
        }
      });
    });

    rootEl.querySelectorAll(".peer-combo-search").forEach((inp) => {
      if (inp.dataset.bound) return;
      inp.dataset.bound = "1";
      inp.addEventListener("input", () => {
        const key = inp.getAttribute("data-section");
        const listEl = rootEl.querySelector(`#peer-combo-list-${key}`);
        if (!listEl) return;
        const q = inp.value.trim().toLowerCase();
        let visible = 0;
        listEl.querySelectorAll(".peer-cmp-option").forEach((optEl) => {
          const match = !q || (optEl.getAttribute("data-peer-search") || "").includes(q);
          optEl.style.display = match ? "flex" : "none";
          if (match) visible++;
        });
        const emptyEl = listEl.querySelector(".peer-combo-empty");
        if (emptyEl) emptyEl.hidden = visible > 0;
      });
      inp.addEventListener("keydown", (e) => {
        const key = inp.getAttribute("data-section");
        const listEl = rootEl.querySelector(`#peer-combo-list-${key}`);
        const btn = rootEl.querySelector(`#peer-combo-btn-${key}`);
        if (e.key === "Escape" || e.key === "Esc") {
          e.preventDefault();
          e.stopPropagation();
          collapsePeerListbox(btn, listEl, true);
        } else if (e.key === "ArrowDown" || e.key === "Down") {
          e.preventDefault();
          const opts = listEl ? getVisibleOptions(listEl) : [];
          if (opts[0]) opts[0].focus({ preventScroll: true });
        }
      });
    });

    rootEl.querySelectorAll(".peer-cmp-option").forEach((optEl) => {
      if (optEl.dataset.bound) return;
      optEl.dataset.bound = "1";
      optEl.addEventListener("click", (e) => {
        e.stopPropagation();
        if (optEl.getAttribute("aria-disabled") === "true") return;
        const key = optEl.getAttribute("data-section");
        const sym = optEl.getAttribute("data-symbol");
        const listEl = rootEl.querySelector(`#peer-combo-list-${key}`);
        const btn = rootEl.querySelector(`#peer-combo-btn-${key}`);
        if (!listEl || !sym) return;

        const curSelected = Array.from(listEl.querySelectorAll(".peer-cmp-option[aria-selected='true']"))
          .map((el) => el.getAttribute("data-symbol"))
          .filter(Boolean);
        let nextSelected;
        if (curSelected.includes(sym)) {
          nextSelected = curSelected.filter((s) => s !== sym);
        } else {
          if (curSelected.length >= 2) return;
          nextSelected = [...curSelected, sym];
        }

        syncAllPeerComboControls(document.getElementById("stock-result") || rootEl, nextSelected);
        collapsePeerListbox(btn, listEl, true);
        window._stocks360PendingMerge = window._stocks360PendingMerge || {};
        window._stocks360PendingMerge[key] = applyPeerMergeToSection(key, stock, nextSelected);
      });
      optEl.addEventListener("mouseenter", () => {
        if (optEl.getAttribute("aria-selected") !== "true" && optEl.getAttribute("aria-disabled") !== "true") {
          optEl.style.background = "#f8fafc";
        }
      });
      optEl.addEventListener("mouseleave", () => {
        if (optEl.getAttribute("aria-selected") !== "true") {
          optEl.style.background = "#ffffff";
        }
      });
      optEl.addEventListener("keydown", (e) => {
        const key = optEl.getAttribute("data-section");
        const listEl = rootEl.querySelector(`#peer-combo-list-${key}`);
        const btn = rootEl.querySelector(`#peer-combo-btn-${key}`);
        const opts = listEl ? getVisibleOptions(listEl) : [];
        const idx = opts.indexOf(optEl);
        if (e.key === "ArrowDown" || e.key === "Down") {
          e.preventDefault();
          const next = idx >= 0 ? opts[(idx + 1) % opts.length] : opts[0];
          if (next) next.focus({ preventScroll: true });
        } else if (e.key === "ArrowUp" || e.key === "Up") {
          e.preventDefault();
          const prev = idx >= 0 ? opts[(idx - 1 + opts.length) % opts.length] : opts[opts.length - 1];
          if (prev) prev.focus({ preventScroll: true });
        } else if (e.key === "Home") {
          e.preventDefault();
          if (opts[0]) opts[0].focus({ preventScroll: true });
        } else if (e.key === "End") {
          e.preventDefault();
          if (opts[opts.length - 1]) opts[opts.length - 1].focus({ preventScroll: true });
        } else if (e.key === "Escape" || e.key === "Esc") {
          e.preventDefault();
          e.stopPropagation();
          collapsePeerListbox(btn, listEl, true);
        } else if (e.key === "Tab") {
          collapsePeerListbox(btn, listEl, false);
        }
      });
    });

    if (!window._stocks360PeerComboDocBound) {
      window._stocks360PeerComboDocBound = true;
      document.addEventListener("click", (e) => {
        if (e.target.closest(".peer-compare-block")) return;
        document.querySelectorAll(".peer-compare-listbox:not([hidden])").forEach((el) => {
          el.hidden = true;
          if (typeof el.setAttribute === "function") el.setAttribute("hidden", "");
        });
        document.querySelectorAll(".peer-compare-toggle-btn[aria-expanded='true']").forEach((b) => {
          b.setAttribute("aria-expanded", "false");
        });
      });
    }
  }

  function buildQvtScoreSectionHtml(stock) {
    if (!stock || stock.exchanges === "BSE") return "";
    const qvt = computeStocks360QvtScore(stock);
    const getBand = (score, labels) => {
      if (score === null || score === undefined) return { text: "N/A", color: "#64748b", bg: "#f1f5f9", border: "#cbd5e1" };
      return score >= 70 ? { text: labels[0], color: "#15803d", bg: "#f0fdf4", border: "#bbf7d0" }
        : score >= 45 ? { text: labels[1], color: "#b45309", bg: "#fffbeb", border: "#fde68a" }
        : { text: labels[2], color: "#b91c1c", bg: "#fef2f2", border: "#fecaca" };
    };

    const qBand = getBand(qvt.q, ["Strong", "Moderate", "Weak"]);
    const vBand = getBand(qvt.v, ["Attractive", "Fair", "Expensive"]);
    const tBand = getBand(qvt.t, ["Bullish", "Neutral", "Bearish"]);

    const cards = [
      {
        id: "qvt-quality",
        label: "Quality",
        btnLabel: "Quality Information",
        score: qvt.q,
        band: qBand,
        desc: "Evaluates 3-year financial durability from official NSE filings: return efficiency (ROE/ROCE), multi-year revenue & profit growth consistency, operating cash flow generation, balance sheet leverage safety, and promoter/institutional ownership stability."
      },
      {
        id: "qvt-value",
        label: "Value",
        btnLabel: "Value Information",
        score: qvt.v,
        band: vBand,
        desc: "Evaluates valuation attractiveness by comparing the stock's current TTM P/E against its exact industry peer average, earnings yield (100/P/E), and Price-to-Book multiple."
      },
      {
        id: "qvt-momentum",
        label: "Technical Momentum",
        btnLabel: "Technical Momentum Information",
        score: qvt.t,
        band: tBand,
        desc: "Evaluates price and volume trend strength from daily NSE market data: 50-DMA & 200-DMA alignment, Golden Crossover, 52-week range position, 14-day RSI zone, volume surge, and delivery conviction."
      }
    ];

    return `
      <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:12px; margin-bottom:14px;">
        <div style="display:flex; align-items:center; gap:10px; flex-wrap:wrap;">
          <h3 style="font-size:1.25rem; color:#0f172a; margin:0; font-weight:700;">Stocks 360 QVT Score</h3>
          <span id="qvt-overall-pill" style="font-size:0.84rem; font-weight:700; padding:4px 10px; border-radius:999px; background:#eff6ff; color:#1d4ed8; border:1px solid #bfdbfe;">
            Overall QVT: ${typeof qvt.overall === "number" ? `${qvt.overall} / 100` : "N/A"}
          </span>
        </div>
      </div>

      <div style="display:grid; grid-template-columns:repeat(auto-fit, minmax(260px, 1fr)); gap:12px; margin-bottom:12px;">
        ${cards.map((c) => `
          <div style="background:#f8fafc; border:1px solid #e2e8f0; border-radius:10px; padding:14px 16px;">
            <div style="display:flex; justify-content:space-between; align-items:center; padding-bottom:8px; border-bottom:1px solid #e2e8f0;">
              <span style="font-size:0.96rem; color:#334155; font-weight:700;">${escapeHtml(c.label)}:</span>
              <div style="display:flex; align-items:center; gap:8px;">
                <strong id="${escapeHtml(c.id)}" style="font-size:1.05rem; color:#0f172a; font-weight:800;">${typeof c.score === "number" ? `${c.score} / 100` : "N/A"}</strong>
                <span style="font-size:0.74rem; font-weight:700; padding:2px 8px; border-radius:999px; background:${c.band.bg}; color:${c.band.color}; border:1px solid ${c.band.border};">${escapeHtml(c.band.text)}</span>
              </div>
            </div>
            <div style="margin-top:8px; display:block;">
              <button type="button" class="ratio-info-toggle-btn" aria-expanded="false" style="cursor:pointer; font-size:0.76rem; font-weight:600; color:#1d4ed8; background:#eff6ff; border:1px solid #bfdbfe; border-radius:6px; padding:4px 10px; display:inline-block;">
                ${escapeHtml(c.btnLabel)}
              </button>
              <div class="ratio-info-box" hidden style="margin-top:6px; font-size:0.8rem; color:#334155; background:#ffffff; border:1px solid #cbd5e1; border-radius:6px; padding:10px 12px; line-height:1.48;">
                ${escapeHtml(c.desc)}
              </div>
            </div>
          </div>
        `).join("")}
      </div>

      <div id="qvt-methodology-disclaimer" style="font-size:0.78rem; color:#64748b; background:#fffbeb; border:1px solid #fde68a; border-radius:8px; padding:9px 12px; line-height:1.45;">
        <strong style="color:#92400e;">Disclaimer:</strong> The Stocks 360 QVT Score is a rule-based analytical metric derived solely from the last 3 years of official NSE financial filings and daily market technicals. Because multi-decade historical data is not used for backtesting, this score is not backtested across prior market cycles and is meant strictly for educational and screening reference, not SEBI-registered investment advice. Stocks 360 is not a SEBI registered investment adviser.
      </div>
    `;

    wirePeerCompareHandlers(stockResult, stock);
  }

  function buildStockPeerComparisonHtml(stock) {
    const isBseOnly = stock.exchanges === "BSE";
    const topPeers = getStockPeerGroup(stock);

    function avgMetric(list, getter, digits, positiveOnly) {
      const vals = list.map(getter).filter((v) => typeof v === "number" && !isNaN(v) && (!positiveOnly || v > 0));
      if (vals.length === 0) return null;
      const avg = vals.reduce((a, b) => a + b, 0) / vals.length;
      return digits === 0 ? Math.round(avg) : Number(avg.toFixed(digits));
    }
    const avgCmp = avgMetric(topPeers, (p) => (p.cmp !== undefined && p.cmp !== null ? Number(p.cmp) : NaN), 2, true);
    const avgChg = avgMetric(topPeers, (p) => (p.dayChangePct !== undefined && p.dayChangePct !== null ? Number(p.dayChangePct) : NaN), 2, false);
    const avgMcap = avgMetric(topPeers, (p) => (typeof p.marketCapCr === "number" && p.marketCapCr > 0 ? p.marketCapCr : NaN), 0, true);
    const avgPe = avgMetric(topPeers, (p) => (typeof p.pe === "number" && p.pe > 0 ? p.pe : NaN), 1, true);
    const avgRoe = avgMetric(topPeers, (p) => (typeof p.roePct === "number" ? p.roePct : NaN), 1, false);
    const avgDe = avgMetric(topPeers, (p) => (typeof p.debtToEquity === "number" ? p.debtToEquity : NaN), 2, false);
    const avgH52 = avgMetric(topPeers, (p) => (Number(p.high52) > 0 ? Number(p.high52) : NaN), 2, true);
    const avgL52 = avgMetric(topPeers, (p) => (Number(p.low52) > 0 ? Number(p.low52) : NaN), 2, true);
    const avgDma50 = avgMetric(topPeers, (p) => (p.dma50 !== undefined && p.dma50 !== null ? Number(p.dma50) : NaN), 2, true);
    const avgDma200 = avgMetric(topPeers, (p) => (p.dma200 !== undefined && p.dma200 !== null ? Number(p.dma200) : NaN), 2, true);
    const avgRsi = avgMetric(topPeers, (p) => (p.rsi14 !== undefined && p.rsi14 !== null ? Number(p.rsi14) : NaN), 1, true);
    const avgSurge = avgMetric(topPeers, (p) => (Number(p.volumeSurge) > 0 ? Number(p.volumeSurge) : NaN), 2, true);
    const avgTurnover = avgMetric(topPeers, (p) => (Number(p.cmp) > 0 && Number(p.volume) > 0 ? (Number(p.cmp) * Number(p.volume)) / 10000000 : NaN), 2, true);

    if (isBseOnly) {
      return `
        <div style="overflow-x:auto; border:1px solid #e2e8f0; border-radius:8px;">
          <table id="company-peers-table" style="width:100%; border-collapse:collapse; font-size:0.85rem; min-width:960px;">
            <thead>
              <tr style="background:#f8fafc; border-bottom:1px solid #e2e8f0; text-align:left;">
                <th style="padding:10px 10px; color:#1e293b; font-weight:700; width:42px;">S.No.</th>
                <th style="padding:10px 12px; color:#1e293b; font-weight:700;">Company Name</th>
                <th style="padding:10px 10px; color:#1e293b; font-weight:700;">Exchange</th>
                <th style="padding:10px 10px; color:#1e293b; font-weight:700; text-align:right;">CMP (₹)</th>
                <th style="padding:10px 10px; color:#1e293b; font-weight:700; text-align:right;">Day Chg %</th>
                <th style="padding:10px 10px; color:#1e293b; font-weight:700; text-align:right;">52W High (₹)</th>
                <th style="padding:10px 10px; color:#1e293b; font-weight:700; text-align:right;">52W Low (₹)</th>
                <th style="padding:10px 10px; color:#1e293b; font-weight:700; text-align:right;">50-DMA (₹)</th>
                <th style="padding:10px 10px; color:#1e293b; font-weight:700; text-align:right;">200-DMA (₹)</th>
                <th style="padding:10px 10px; color:#1e293b; font-weight:700; text-align:right;">14D RSI</th>
                <th style="padding:10px 10px; color:#1e293b; font-weight:700; text-align:right;">Vol Surge</th>
                <th style="padding:10px 10px; color:#1e293b; font-weight:700; text-align:right;">Traded Val (₹ Cr)</th>
              </tr>
            </thead>
            <tbody>
              ${topPeers
                .map((p, idx) => {
                  const isCurrent = p.symbol === stock.symbol;
                  const pCmp = Number(p.cmp) || 0;
                  const pChg = typeof p.dayChangePct === "number" && !isNaN(p.dayChangePct) ? p.dayChangePct : null;
                  const pH52 = Number(p.high52) > 0 ? "₹ " + Number(p.high52).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : "--";
                  const pL52 = Number(p.low52) > 0 ? "₹ " + Number(p.low52).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : "--";
                  const pDma50 = Number(p.dma50) > 0 ? "₹ " + Number(p.dma50).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : "--";
                  const pDma200 = Number(p.dma200) > 0 ? "₹ " + Number(p.dma200).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : "--";
                  const pRsi = typeof p.rsi14 === "number" && p.rsi14 > 0 ? Number(p.rsi14).toFixed(1) : "--";
                  const pSurge = Number(p.volumeSurge) > 0 ? Number(p.volumeSurge).toFixed(2) + "x" : "--";
                  const pTurnoverCr = pCmp > 0 && Number(p.volume) > 0 ? ((pCmp * Number(p.volume)) / 10000000).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : "0.00";
                  const pExch = p.exchanges || (p.bseCode ? "NSE,BSE" : "NSE");
                  const chgColor = pChg === null ? "#64748b" : (pChg >= 0 ? "#16a34a" : "#dc2626");
                  const chgText = pChg === null ? "--" : `${pChg >= 0 ? "+" : ""}${pChg.toFixed(2)}%`;
                  return `
                    <tr style="background:${isCurrent ? "#eff6ff" : idx % 2 === 0 ? "#ffffff" : "#f8fafc"}; border-bottom:1px solid #f1f5f9;">
                      <td style="padding:10px 10px; color:#64748b; font-weight:600;">${idx + 1}.</td>
                      <td style="padding:10px 12px;">
                        <a href="index.html?symbol=${encodeURIComponent(p.symbol)}" class="stock-peer-link" data-symbol="${escapeHtml(p.symbol)}" style="color:${isCurrent ? "#1d4ed8" : "#2563eb"}; font-weight:${isCurrent ? "800" : "700"}; text-decoration:none;">
                          ${escapeHtml(p.name)}
                        </a>
                        <span style="font-size:0.75rem; color:#64748b; margin-left:6px;">(${escapeHtml(p.symbol)})</span>
                      </td>
                      <td style="padding:10px 10px; color:#475569; font-size:0.78rem; font-weight:600;">${escapeHtml(pExch)}</td>
                      <td style="padding:10px 10px; text-align:right; font-weight:700; color:#0f172a;">₹ ${pCmp.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td>
                      <td style="padding:10px 10px; text-align:right; font-weight:700; color:${chgColor};">${chgText}</td>
                      <td style="padding:10px 10px; text-align:right; color:#334155;">${pH52}</td>
                      <td style="padding:10px 10px; text-align:right; color:#334155;">${pL52}</td>
                      <td style="padding:10px 10px; text-align:right; color:#334155;">${pDma50}</td>
                      <td style="padding:10px 10px; text-align:right; color:#334155;">${pDma200}</td>
                      <td style="padding:10px 10px; text-align:right; font-weight:600; color:#0f172a;">${pRsi}</td>
                      <td style="padding:10px 10px; text-align:right; color:#334155;">${pSurge}</td>
                      <td style="padding:10px 10px; text-align:right; color:#475569;">${pTurnoverCr}</td>
                    </tr>
                  `;
                })
                .join("")}
              <tr style="background:#f8fafc; border-top:2px solid #cbd5e1; font-weight:700;">
                <td style="padding:10px 10px; color:#64748b;">—</td>
                <td style="padding:10px 12px; color:#0f172a;">Peer Average (${escapeHtml(stock.industry || stock.sector || "Peers")})</td>
                <td style="padding:10px 10px; color:#64748b;">—</td>
                <td style="padding:10px 10px; text-align:right; color:#0f172a;">${avgCmp !== null ? "₹ " + avgCmp.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : "--"}</td>
                <td style="padding:10px 10px; text-align:right; color:${avgChg !== null && avgChg >= 0 ? "#16a34a" : "#dc2626"};">${avgChg !== null ? (avgChg >= 0 ? "+" : "") + avgChg.toFixed(2) + "%" : "--"}</td>
                <td style="padding:10px 10px; text-align:right; color:#0f172a;">${avgH52 !== null ? "₹ " + avgH52.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : "--"}</td>
                <td style="padding:10px 10px; text-align:right; color:#0f172a;">${avgL52 !== null ? "₹ " + avgL52.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : "--"}</td>
                <td style="padding:10px 10px; text-align:right; color:#0f172a;">${avgDma50 !== null ? "₹ " + avgDma50.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : "--"}</td>
                <td style="padding:10px 10px; text-align:right; color:#0f172a;">${avgDma200 !== null ? "₹ " + avgDma200.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : "--"}</td>
                <td style="padding:10px 10px; text-align:right; color:#0f172a;">${avgRsi !== null ? avgRsi.toFixed(1) : "--"}</td>
                <td style="padding:10px 10px; text-align:right; color:#0f172a;">${avgSurge !== null ? avgSurge.toFixed(2) + "x" : "--"}</td>
                <td style="padding:10px 10px; text-align:right; color:#0f172a;">${avgTurnover !== null ? avgTurnover.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : "--"}</td>
              </tr>
            </tbody>
          </table>
        </div>
      `;
    }

    return `
      <div style="overflow-x:auto; border:1px solid #e2e8f0; border-radius:8px;">
        <table id="company-peers-table" style="width:100%; border-collapse:collapse; font-size:0.85rem; min-width:960px;">
          <thead>
            <tr style="background:#f8fafc; border-bottom:1px solid #e2e8f0; text-align:left;">
              <th style="padding:10px 10px; color:#1e293b; font-weight:700; width:42px;">S.No.</th>
              <th style="padding:10px 12px; color:#1e293b; font-weight:700;">Company Name</th>
              <th style="padding:10px 10px; color:#1e293b; font-weight:700;">Exchange</th>
              <th style="padding:10px 10px; color:#1e293b; font-weight:700; text-align:right;">CMP (₹)</th>
              <th style="padding:10px 10px; color:#1e293b; font-weight:700; text-align:right;">Day Chg %</th>
              <th style="padding:10px 10px; color:#1e293b; font-weight:700; text-align:right;">Mar Cap (₹ Cr)</th>
              <th style="padding:10px 10px; color:#1e293b; font-weight:700; text-align:right;">P/E</th>
              <th style="padding:10px 10px; color:#1e293b; font-weight:700; text-align:right;">ROE %</th>
              <th style="padding:10px 10px; color:#1e293b; font-weight:700; text-align:right;">Debt/Eq</th>
              <th style="padding:10px 10px; color:#1e293b; font-weight:700; text-align:right;">50-DMA (₹)</th>
              <th style="padding:10px 10px; color:#1e293b; font-weight:700; text-align:right;">14D RSI</th>
              <th style="padding:10px 10px; color:#1e293b; font-weight:700; text-align:right;">Traded Val (₹ Cr)</th>
            </tr>
          </thead>
          <tbody>
            ${topPeers
              .map((p, idx) => {
                const isCurrent = p.symbol === stock.symbol;
                const pCmp = Number(p.cmp) || 0;
                const pChg = typeof p.dayChangePct === "number" && !isNaN(p.dayChangePct) ? p.dayChangePct : null;
                const pMcap = typeof p.marketCapCr === "number" && p.marketCapCr > 0 ? Number(p.marketCapCr).toLocaleString("en-IN") : "--";
                const pPe = typeof p.pe === "number" && p.pe > 0 ? Number(p.pe).toFixed(1) : "--";
                const pRoe = typeof p.roePct === "number" ? Number(p.roePct).toFixed(1) + "%" : "--";
                const pDe = typeof p.debtToEquity === "number" ? Number(p.debtToEquity).toFixed(2) : "--";
                const pDma50 = Number(p.dma50) > 0 ? "₹ " + Number(p.dma50).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : "--";
                const pRsi = typeof p.rsi14 === "number" && p.rsi14 > 0 ? Number(p.rsi14).toFixed(1) : "--";
                const pTurnoverCr = pCmp > 0 && Number(p.volume) > 0 ? ((pCmp * Number(p.volume)) / 10000000).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : "--";
                const pExch = p.exchanges || (p.bseCode ? "NSE,BSE" : "NSE");
                const chgColor = pChg === null ? "#64748b" : (pChg >= 0 ? "#16a34a" : "#dc2626");
                const chgText = pChg === null ? "--" : `${pChg >= 0 ? "+" : ""}${pChg.toFixed(2)}%`;
                return `
                  <tr style="background:${isCurrent ? "#eff6ff" : idx % 2 === 0 ? "#ffffff" : "#f8fafc"}; border-bottom:1px solid #f1f5f9;">
                    <td style="padding:10px 10px; color:#64748b; font-weight:600;">${idx + 1}.</td>
                    <td style="padding:10px 12px;">
                      <a href="index.html?symbol=${encodeURIComponent(p.symbol)}" class="stock-peer-link" data-symbol="${escapeHtml(p.symbol)}" style="color:${isCurrent ? "#1d4ed8" : "#2563eb"}; font-weight:${isCurrent ? "800" : "700"}; text-decoration:none;">
                        ${escapeHtml(p.name)}
                      </a>
                      <span style="font-size:0.75rem; color:#64748b; margin-left:6px;">(${escapeHtml(p.symbol)})</span>
                    </td>
                    <td style="padding:10px 10px; color:#475569; font-size:0.78rem; font-weight:600;">${escapeHtml(pExch)}</td>
                    <td style="padding:10px 10px; text-align:right; font-weight:700; color:#0f172a;">₹ ${pCmp.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td>
                    <td style="padding:10px 10px; text-align:right; font-weight:700; color:${chgColor};">${chgText}</td>
                    <td style="padding:10px 10px; text-align:right; font-weight:600; color:#0f172a;">${pMcap}</td>
                    <td style="padding:10px 10px; text-align:right; color:#334155;">${pPe}</td>
                    <td style="padding:10px 10px; text-align:right; color:#334155;">${pRoe}</td>
                    <td style="padding:10px 10px; text-align:right; color:#334155;">${pDe}</td>
                    <td style="padding:10px 10px; text-align:right; color:#334155;">${pDma50}</td>
                    <td style="padding:10px 10px; text-align:right; font-weight:600; color:#0f172a;">${pRsi}</td>
                    <td style="padding:10px 10px; text-align:right; color:#475569;">${pTurnoverCr}</td>
                  </tr>
                `;
              })
              .join("")}
            <tr style="background:#f8fafc; border-top:2px solid #cbd5e1; font-weight:700;">
              <td style="padding:10px 10px; color:#64748b;">—</td>
              <td style="padding:10px 12px; color:#0f172a;">Peer Average (${escapeHtml(stock.industry || stock.sector || "Peers")})</td>
              <td style="padding:10px 10px; color:#64748b;">—</td>
              <td style="padding:10px 10px; text-align:right; color:#0f172a;">${avgCmp !== null ? "₹ " + avgCmp.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : "--"}</td>
              <td style="padding:10px 10px; text-align:right; color:${avgChg !== null && avgChg >= 0 ? "#16a34a" : "#dc2626"};">${avgChg !== null ? (avgChg >= 0 ? "+" : "") + avgChg.toFixed(2) + "%" : "--"}</td>
              <td style="padding:10px 10px; text-align:right; color:#0f172a;">${avgMcap !== null ? avgMcap.toLocaleString("en-IN") : "--"}</td>
              <td style="padding:10px 10px; text-align:right; color:#0f172a;">${avgPe !== null ? avgPe.toFixed(1) : "--"}</td>
              <td style="padding:10px 10px; text-align:right; color:#0f172a;">${avgRoe !== null ? avgRoe.toFixed(1) + "%" : "--"}</td>
              <td style="padding:10px 10px; text-align:right; color:#0f172a;">${avgDe !== null ? avgDe.toFixed(2) : "--"}</td>
              <td style="padding:10px 10px; text-align:right; color:#0f172a;">${avgDma50 !== null ? "₹ " + avgDma50.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : "--"}</td>
              <td style="padding:10px 10px; text-align:right; color:#0f172a;">${avgRsi !== null ? avgRsi.toFixed(1) : "--"}</td>
              <td style="padding:10px 10px; text-align:right; color:#0f172a;">${avgTurnover !== null ? avgTurnover.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : "--"}</td>
            </tr>
          </tbody>
        </table>
      </div>
    `;

    wirePeerCompareHandlers(stockResult, stock);
  }

  // ---------------- VERIFIED REAL COMPANY PROFILES & STATEMENTS ----------------
  // Official company descriptions, websites, and audited multi-year financials
  // fetched from official exchange data feeds into data/profiles/<first-letter>.json (Rs 0 cost).
  let syncManifestPromise = null;
  function getSyncManifest() {
    if (!syncManifestPromise) {
      syncManifestPromise = fetch("data/sync-manifest.json?t=" + Date.now(), { cache: "no-store" })
        .then((res) => (res.ok ? res.json() : {}))
        .catch(() => ({}));
    }
    return syncManifestPromise;
  }

  function fetchDatasetShard(folder, symbol, cache) {
    const key = newsShardKey(symbol);
    if (!cache[key]) {
      const relPath = folder + "/" + encodeURIComponent(key) + ".json";
      cache[key] = getSyncManifest()
        .then((manifest) => {
          const bust = manifest && manifest.stamp ? "v=" + encodeURIComponent(manifest.stamp) : "t=" + Date.now();
          const r2Base = manifest && manifest.r2PublicBaseUrl ? String(manifest.r2PublicBaseUrl).replace(/\/+$/, "") : "";
          const primaryUrl = (r2Base ? r2Base + "/" + relPath : relPath) + "?" + bust;
          return fetch(primaryUrl, { cache: "no-store" }).then((res) => {
            if (res.ok) return res.json();
            if (r2Base) {
              return fetch(relPath + "?t=" + Date.now(), { cache: "no-store" }).then((fb) => (fb.ok ? fb.json() : {}));
            }
            return {};
          });
        })
        .catch(() => ({}));
    }
    return cache[key];
  }

  const profileShardCache = {};

  function loadVerifiedProfile(symbol) {
    return fetchDatasetShard("data/profiles", symbol, profileShardCache).then(
      (shard) => (shard && shard[String(symbol).toUpperCase()]) || null
    );
  }

  const bseShardCache = {};

  function loadBseQuote(symbol) {
    return fetchDatasetShard("data/bse", symbol, bseShardCache).then(
      (shard) => (shard && shard[String(symbol).toUpperCase()]) || null
    );
  }

  // ---------------- REAL CORPORATE NEWS & ANNOUNCEMENTS ----------------
  // Announcements come from the official NSE feed, synced daily by
  // scripts/update-nse-news.js into data/news/<first-letter>.json (no AI cost).
  const newsShardCache = {};

  function newsShardKey(symbol) {
    const c = String(symbol || "").charAt(0).toUpperCase();
    return /[A-Z]/.test(c) ? c : "0-9";
  }

  function loadCompanyNews(symbol) {
    return fetchDatasetShard("data/news", symbol, newsShardCache).then(
      (shard) => (shard && shard[String(symbol).toUpperCase()]) || []
    );
  }

  const concallShardCache = {};
  const concallSummaryCache = new Map();
  const CONCALL_SUMMARY_ENDPOINT = "https://stocks360-quotes.stocks360-app.workers.dev/api/concall-summary";

  function loadCompanyConcalls(symbol) {
    return fetchDatasetShard("data/concalls", symbol, concallShardCache).then(
      (shard) => (shard && shard[String(symbol).toUpperCase()]) || []
    );
  }

  function fetchConcallSummary(stock, item) {
    const symbol = String((stock && stock.symbol) || "").toUpperCase();
    const quarter = String((item && item.quarter) || "Latest");
    const pdfUrl = String((item && (item.transcriptUrl || item.presentationUrl)) || "");
    if (!symbol || !pdfUrl) {
      return Promise.reject(new Error("Official PDF URL is unavailable for this quarter."));
    }
    const cacheKey = `${symbol}|${quarter}|${pdfUrl}`;
    if (concallSummaryCache.has(cacheKey)) {
      return concallSummaryCache.get(cacheKey);
    }
    const req = fetch(CONCALL_SUMMARY_ENDPOINT, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        symbol,
        quarter,
        pdfUrl,
        companyName: (stock && stock.name) || symbol
      })
    })
      .then(async (res) => {
        const data = await res.json().catch(() => null);
        if (!res.ok || !data || data.error) {
          throw new Error((data && data.error) || `HTTP ${res.status}`);
        }
        return data;
      })
      .catch((err) => {
        concallSummaryCache.delete(cacheKey);
        throw err;
      });
    concallSummaryCache.set(cacheKey, req);
    return req;
  }

  let jsPdfLoadPromise = null;
  function loadJsPdf() {
    if (window.jspdf && typeof window.jspdf.jsPDF === "function") {
      return Promise.resolve(window.jspdf.jsPDF);
    }
    if (jsPdfLoadPromise) return jsPdfLoadPromise;
    jsPdfLoadPromise = new Promise((resolve, reject) => {
      const script = document.createElement("script");
      script.src = "https://cdnjs.cloudflare.com/ajax/libs/jspdf/2.5.1/jspdf.umd.min.js";
      script.async = true;
      script.onload = () => {
        if (window.jspdf && typeof window.jspdf.jsPDF === "function") {
          resolve(window.jspdf.jsPDF);
        } else {
          jsPdfLoadPromise = null;
          reject(new Error("PDF library failed to initialize"));
        }
      };
      script.onerror = () => {
        jsPdfLoadPromise = null;
        reject(new Error("Could not load PDF generator"));
      };
      document.head.appendChild(script);
    });
    return jsPdfLoadPromise;
  }

  function formatConcallSummaryText(summary, ctx) {
    const meta = ctx || {};
    const titleParts = [meta.symbol, meta.quarter, "Concall AI Summary"].filter(Boolean);
    const lines = [];
    if (titleParts.length) lines.push(titleParts.join(" · "));
    if (meta.date) lines.push(`Date: ${meta.date}`);
    lines.push(`Headline: ${summary.headline || "Concall Summary"}`);
    lines.push(`Tone: ${summary.sentiment || "Neutral"}`);
    lines.push("");
    if (Array.isArray(summary.keyTakeaways) && summary.keyTakeaways.length) {
      lines.push("Key Takeaways:");
      summary.keyTakeaways.forEach((t) => lines.push(`- ${t}`));
      lines.push("");
    }
    if (summary.guidance) {
      lines.push(`Management Outlook: ${summary.guidance}`);
      lines.push("");
    }
    if (Array.isArray(summary.risks) && summary.risks.length) {
      lines.push("Key Risks & Headwinds:");
      summary.risks.forEach((r) => lines.push(`- ${r}`));
      lines.push("");
    }
    if (Array.isArray(summary.qaHighlights) && summary.qaHighlights.length) {
      lines.push("Q&A / Presentation Highlights:");
      summary.qaHighlights.forEach((q) => lines.push(`- ${q}`));
      lines.push("");
    }
    lines.push("Generated by Stocks 360 (stocks360.in) — For educational and research purposes only.");
    return lines.join("\n");
  }

  async function copyTextToClipboard(text) {
    if (navigator.clipboard && typeof navigator.clipboard.writeText === "function") {
      try {
        await navigator.clipboard.writeText(text);
        return;
      } catch (_) {}
    }
    const ta = document.createElement("textarea");
    ta.value = text;
    ta.setAttribute("readonly", "");
    ta.style.position = "fixed";
    ta.style.left = "-9999px";
    document.body.appendChild(ta);
    ta.select();
    document.execCommand("copy");
    document.body.removeChild(ta);
  }

  async function downloadConcallSummaryPdf(summary, ctx) {
    const JsPDF = await loadJsPdf();
    const doc = new JsPDF({ unit: "pt", format: "a4" });
    const pageW = doc.internal.pageSize.getWidth();
    const pageH = doc.internal.pageSize.getHeight();
    const margin = 44;
    const maxW = pageW - margin * 2;
    let y = 48;

    const ensureSpace = (needed) => {
      if (y + needed > pageH - 48) {
        doc.addPage();
        y = 48;
      }
    };

    const writeWrapped = (text, fontSize, fontStyle, colorRgb, gapAfter) => {
      doc.setFont("helvetica", fontStyle || "normal");
      doc.setFontSize(fontSize);
      doc.setTextColor(colorRgb[0], colorRgb[1], colorRgb[2]);
      const wrapped = doc.splitTextToSize(String(text || ""), maxW);
      const lineH = fontSize * 1.4;
      wrapped.forEach((line) => {
        ensureSpace(lineH);
        doc.text(line, margin, y);
        y += lineH;
      });
      y += gapAfter || 0;
    };

    const meta = ctx || {};
    writeWrapped("STOCKS 360 · CONCALL AI SUMMARY", 9, "bold", [29, 78, 216], 4);
    const title = [meta.symbol, meta.quarter].filter(Boolean).join(" · ") || "Concall Summary";
    writeWrapped(title, 16, "bold", [15, 23, 42], 2);
    if (meta.date) writeWrapped(`Filing Date: ${meta.date}`, 9.5, "normal", [100, 116, 139], 8);

    writeWrapped(`${summary.headline || "Concall Summary"} (${summary.sentiment || "Neutral"} Tone)`, 11.5, "bold", [30, 41, 59], 8);

    const writeListSection = (heading, items) => {
      if (!Array.isArray(items) || !items.length) return;
      ensureSpace(24);
      writeWrapped(heading, 11, "bold", [15, 23, 42], 3);
      items.forEach((item) => writeWrapped(`• ${item}`, 10, "normal", [51, 65, 85], 3));
      y += 6;
    };

    writeListSection("Key Takeaways", summary.keyTakeaways);
    if (summary.guidance) {
      ensureSpace(24);
      writeWrapped("Management Outlook", 11, "bold", [15, 23, 42], 3);
      writeWrapped(summary.guidance, 10, "normal", [51, 65, 85], 8);
    }
    writeListSection("Key Risks & Headwinds", summary.risks);
    writeListSection("Q&A / Presentation Highlights", summary.qaHighlights);

    ensureSpace(24);
    writeWrapped("Disclaimer: AI-generated summary from official NSE filings for educational & research purposes only.", 8.5, "italic", [100, 116, 139], 0);

    const safeSym = String(meta.symbol || "STOCK").replace(/[^a-zA-Z0-9_-]+/g, "-");
    const safeQtr = String(meta.quarter || "Latest").replace(/[^a-zA-Z0-9_-]+/g, "-");
    doc.save(`${safeSym}-${safeQtr}-Concall-AI-Summary.pdf`);
  }

  function bindConcallSummaryActions(containerEl, summary, ctx) {
    if (!containerEl || !summary) return;
    const copyBtn = containerEl.querySelector(".btn-concall-copy");
    const listenBtn = containerEl.querySelector(".btn-concall-listen");
    const pdfBtn = containerEl.querySelector(".btn-concall-pdf");
    const statusEl = containerEl.querySelector(".concall-action-status");

    if (listenBtn && ctx && ctx.stock && ctx.item) {
      listenBtn.dataset.restLabel = "Listen";
      listenBtn.addEventListener("click", () => playConcallSummaryVoice(ctx.stock, ctx.item, listenBtn));
    }

    if (copyBtn) {
      copyBtn.addEventListener("click", async () => {
        try {
          await copyTextToClipboard(formatConcallSummaryText(summary, ctx));
          copyBtn.textContent = "Copied!";
          if (statusEl) statusEl.textContent = "Summary copied to clipboard.";
          setTimeout(() => {
            copyBtn.textContent = "Copy AI Summary";
            if (statusEl) statusEl.textContent = "";
          }, 2200);
        } catch (_) {
          if (statusEl) statusEl.textContent = "Could not copy automatically.";
        }
      });
    }

    if (pdfBtn) {
      pdfBtn.addEventListener("click", async () => {
        const origText = pdfBtn.textContent;
        pdfBtn.disabled = true;
        pdfBtn.textContent = "Preparing PDF...";
        if (statusEl) statusEl.textContent = "";
        try {
          await downloadConcallSummaryPdf(summary, ctx);
          if (statusEl) statusEl.textContent = "PDF downloaded.";
        } catch (err) {
          if (statusEl) statusEl.textContent = (err && err.message) || "PDF download failed.";
        } finally {
          pdfBtn.disabled = false;
          pdfBtn.textContent = origText;
        }
      });
    }
  }

  function renderConcallSummaryHtml(summary) {
    const sentiment = String(summary.sentiment || "Neutral");
    const badgeColor =
      sentiment === "Positive"
        ? "background:#dcfce7; color:#166534; border:1px solid #86efac;"
        : sentiment === "Cautious"
        ? "background:#fef3c7; color:#92400e; border:1px solid #fcd34d;"
        : "background:#f1f5f9; color:#334155; border:1px solid #cbd5e1;";
    const takeaways = Array.isArray(summary.keyTakeaways)
      ? summary.keyTakeaways.map((t) => `<li style="margin-bottom:4px;">${escapeHtml(t)}</li>`).join("")
      : "";
    const qaItems = Array.isArray(summary.qaHighlights)
      ? summary.qaHighlights.map((q) => `<li style="margin-bottom:4px;">${escapeHtml(q)}</li>`).join("")
      : "";
    const riskItems = Array.isArray(summary.risks)
      ? summary.risks.map((r) => `<li style="margin-bottom:4px;">${escapeHtml(r)}</li>`).join("")
      : "";
    return `
      <div style="display:flex; flex-wrap:wrap; align-items:center; justify-content:space-between; gap:8px; margin-bottom:8px;">
        <strong style="color:#0f172a; font-size:0.95rem;">${escapeHtml(summary.headline || "Concall Summary")}</strong>
        <span style="padding:2px 8px; border-radius:999px; font-size:0.78rem; font-weight:700; ${badgeColor}">${escapeHtml(sentiment)} Tone</span>
      </div>
      <div class="concall-summary-actions" style="display:flex; flex-wrap:wrap; align-items:center; justify-content:flex-end; gap:8px; margin:0 0 10px 0;">
        <span class="concall-action-status" role="status" aria-live="polite" style="font-size:0.8rem; color:#15803d; font-weight:600; margin-right:auto;"></span>
        <button type="button" class="btn-concall-copy" style="background:#f8fafc; color:#0f172a; border:1px solid #cbd5e1; border-radius:6px; padding:5px 11px; font-size:0.82rem; font-weight:700; cursor:pointer;">Copy AI Summary</button>
        <button type="button" class="btn-concall-listen concall-listen-btn" aria-pressed="false" style="background:#f0f9ff; color:#0369a1; border:1px solid #bae6fd; border-radius:6px; padding:5px 11px; font-size:0.82rem; font-weight:700; cursor:pointer;">Listen</button>
        <button type="button" class="btn-concall-pdf" style="background:#eff6ff; color:#1d4ed8; border:1px solid #bfdbfe; border-radius:6px; padding:5px 11px; font-size:0.82rem; font-weight:700; cursor:pointer;">Download PDF</button>
      </div>
      ${takeaways ? `<div style="margin-bottom:8px;"><div style="font-weight:700; color:#1e293b; margin-bottom:4px;">Key Takeaways</div><ul style="margin:0; padding-left:18px;">${takeaways}</ul></div>` : ""}
      ${summary.guidance ? `<div style="margin-bottom:8px;"><span style="font-weight:700; color:#1e293b;">Management Outlook:</span> ${escapeHtml(summary.guidance)}</div>` : ""}
      ${riskItems ? `<div style="margin-bottom:8px;"><div style="font-weight:700; color:#1e293b; margin-bottom:4px;">Key Risks &amp; Headwinds</div><ul style="margin:0; padding-left:18px;">${riskItems}</ul></div>` : ""}
      ${qaItems ? `<div><div style="font-weight:700; color:#1e293b; margin-bottom:4px;">Q&amp;A / Presentation Highlights</div><ul style="margin:0; padding-left:18px;">${qaItems}</ul></div>` : ""}
    `;
  }

  function buildConcallsTableHtml(concalls, isLoading, symbol) {
    if (isLoading) {
      return `<div style="padding:16px; color:#64748b; background:#f8fafc; border-radius:8px;">Loading official NSE concall transcripts &amp; presentations...</div>`;
    }
    if (!Array.isArray(concalls) || concalls.length === 0) {
      return `<div style="padding:16px; color:#64748b; background:#f8fafc; border-radius:8px;">No concall transcripts or investor presentations filed with NSE for this company in the tracked window.</div>`;
    }
    const visibleDefault = 4;
    const rowsHtml = concalls
      .map((item, idx) => {
        const qLabel = escapeHtml(item.quarter || "Latest");
        const dateLabel = item.date ? escapeHtml(item.date) : "";
        const pdfLinks = [];
        if (item.transcriptUrl && /^https:\/\//i.test(item.transcriptUrl)) {
          pdfLinks.push(
            `<a href="${escapeHtml(item.transcriptUrl)}" target="_blank" rel="noopener noreferrer" aria-label="Open ${qLabel} official concall transcript PDF for ${escapeHtml(symbol || "")}" style="display:inline-block; padding:5px 10px; border-radius:6px; background:#eff6ff; color:#1d4ed8; border:1px solid #bfdbfe; font-weight:600; font-size:0.84rem; text-decoration:none; margin-right:6px;">Transcript PDF</a>`
          );
        }
        if (item.presentationUrl && /^https:\/\//i.test(item.presentationUrl)) {
          pdfLinks.push(
            `<a href="${escapeHtml(item.presentationUrl)}" target="_blank" rel="noopener noreferrer" aria-label="Open ${qLabel} investor presentation PDF for ${escapeHtml(symbol || "")}" style="display:inline-block; padding:5px 10px; border-radius:6px; background:#f8fafc; color:#334155; border:1px solid #cbd5e1; font-weight:600; font-size:0.84rem; text-decoration:none;">Presentation PDF</a>`
          );
        }
        const pdfCell = pdfLinks.length > 0 ? pdfLinks.join("") : `<span style="color:#94a3b8;">Pending PDF</span>`;
        const primaryPdfUrl = item.transcriptUrl || item.presentationUrl || "";
        const hiddenAttr = idx >= visibleDefault ? ' data-concall-extra="true" hidden' : "";
        const summaryRowId = `concall-summary-row-${idx}`;
        return `
          <tr data-concall-idx="${idx}"${hiddenAttr} style="border-bottom:1px solid #f1f5f9;">
            <td style="padding:10px 12px; font-weight:700; color:#0f172a; white-space:nowrap;">
              ${qLabel}${dateLabel ? `<div style="font-size:0.78rem; font-weight:500; color:#64748b; margin-top:2px;">${dateLabel}</div>` : ""}
            </td>
            <td style="padding:10px 12px;">${pdfCell}</td>
            <td style="padding:10px 12px;">
              <button type="button" class="concall-summary-toggle" data-idx="${idx}" data-quarter="${qLabel}" data-pdf="${escapeHtml(primaryPdfUrl)}" aria-expanded="false" aria-controls="${summaryRowId}" style="padding:6px 12px; border-radius:6px; border:1px solid #cbd5e1; background:#ffffff; color:#0f172a; font-weight:600; font-size:0.84rem; cursor:pointer;">
                AI Summary
              </button>
            </td>
            <td style="padding:10px 12px;">
              <button type="button" class="concall-listen-btn" data-idx="${idx}" data-quarter="${qLabel}" data-pdf="${escapeHtml(primaryPdfUrl)}" aria-label="Listen to ${qLabel} concall summary" style="padding:6px 12px; border-radius:6px; border:1px solid #bae6fd; background:#f0f9ff; color:#0369a1; font-weight:600; font-size:0.84rem; cursor:pointer;">
                Listen
              </button>
            </td>
          </tr>
          <tr id="${summaryRowId}" data-concall-summary-row="${idx}" hidden style="background:#f8fafc; border-bottom:1px solid #e2e8f0;">
            <td colspan="4" style="padding:12px 14px; color:#334155; font-size:0.9rem; line-height:1.55;">
              <div class="concall-summary-body" data-idx="${idx}"></div>
            </td>
          </tr>
        `;
      })
      .join("");

    const toggleOlderBtn =
      concalls.length > visibleDefault
        ? `<div style="margin-top:10px;"><button type="button" id="btn-toggle-older-concalls" aria-expanded="false" style="padding:6px 12px; border-radius:6px; border:1px solid #cbd5e1; background:#f8fafc; color:#334155; font-weight:600; font-size:0.84rem; cursor:pointer;">Show all ${concalls.length} quarters (${concalls.length - visibleDefault} older)</button></div>`
        : "";

    return `
      <div style="overflow-x:auto;">
        <table class="stocks360-data-table" id="company-concalls-table" style="font-size:0.9rem; width:100%; border-collapse:collapse; min-width:560px;">
          <thead>
            <tr style="background:#f8fafc; border-bottom:2px solid #e2e8f0; text-align:left;">
              <th scope="col" style="padding:10px 12px; color:#334155; font-weight:700;">Quarter</th>
              <th scope="col" style="padding:10px 12px; color:#334155; font-weight:700;">Official PDF</th>
              <th scope="col" style="padding:10px 12px; color:#334155; font-weight:700;">AI Summary</th>
              <th scope="col" style="padding:10px 12px; color:#334155; font-weight:700;">Listen</th>
            </tr>
          </thead>
          <tbody>
            ${rowsHtml}
          </tbody>
        </table>
      </div>
      ${toggleOlderBtn}
    `;
  }

  function renderNewsItems(items, stock) {
    if (!items || items.length === 0) {
      const nseUrl = "https://www.nseindia.com/get-quotes/equity?symbol=" + encodeURIComponent(stock.symbol);
      return `
        <div style="padding:14px 16px; background:#f8fafc; border:1px solid #e2e8f0; border-radius:8px; font-size:0.93rem; color:#475569;">
          No exchange announcements filed by ${escapeHtml(stock.name)} in the last 90 days.
          <a href="${nseUrl}" target="_blank" rel="noopener noreferrer" style="color:#2563eb; font-weight:600;">View on NSE</a>
        </div>`;
    }
    return items
      .map((n) => {
        const safeLink = n.link && /^https:\/\/(nsearchives\.nseindia\.com|www\.nseindia\.com)\//.test(n.link) ? n.link : "";
        const headline = escapeHtml(n.headline);
        return `
        <div style="padding:12px 16px; background:#f8fafc; border:1px solid #e2e8f0; border-radius:8px; display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:8px;">
          <div style="flex:1; min-width:240px;">
            <span class="badge badge-neutral" style="font-size:0.75rem; margin-right:8px;">${escapeHtml(n.category || "Announcement")}</span>
            ${safeLink
              ? `<a href="${safeLink}" target="_blank" rel="noopener noreferrer" style="font-size:0.93rem; color:#1e293b; font-weight:600; text-decoration:none;">${headline}</a>`
              : `<span style="font-size:0.93rem; color:#1e293b; font-weight:600;">${headline}</span>`}
          </div>
          <span style="font-size:0.8rem; color:#64748b;">${escapeHtml(n.source || "NSE Filing")} &bull; ${escapeHtml(n.date || "")}</span>
        </div>`;
      })
      .join("");
  }

  // Gemini / shared-cache text is untrusted: render as escaped paragraphs, never raw HTML.
  function formatProfileAbout(text) {
    return String(text || "")
      .split(/\n\s*\n/)
      .map((p) => p.trim())
      .filter(Boolean)
      .map((p) => `<p style="margin:0 0 12px 0;">${escapeHtml(p)}</p>`)
      .join("");
  }

  // ---------------- RENDER COMPLETE DETAILED VIEW ----------------
  function renderDetailedCompanyAnalysis(stock, shouldScroll = true) {
    if (!stock || !stockResult) return;
    stopCompanyDelayedAutoRefresh();
    if (typeof cleanupCompanyJumpTabs === "function") {
      cleanupCompanyJumpTabs();
      cleanupCompanyJumpTabs = null;
    }
    stockResult.removeAttribute("hidden");
    stockResult.hidden = false;
    stockResult.style.display = "block";
    setHomeMainNavVisible(false);

    const isBseOnly = stock.exchanges === "BSE";
    const isProfileLoading = !isBseOnly && !stock._profileLoaded;

    // 2. Comprehensive Financial Statements Suites (Official Exchange Filings Only - No Synthetic Numbers)
    const quarterlyResults = (!isBseOnly && Array.isArray(stock.quarterlyResults)) ? stock.quarterlyResults : [];
    const balanceSheet = (!isBseOnly && Array.isArray(stock.balanceSheet)) ? stock.balanceSheet : [];
    const cashFlows = (!isBseOnly && Array.isArray(stock.cashFlows)) ? stock.cashFlows : [];
    const shareholding = (!isBseOnly && stock.shareholding && typeof stock.shareholding === "object") ? stock.shareholding : null;

    // 3. About the Company Profile Text
    const aboutText = stock.about
      ? (typeof stock.about === "string" && stock.about.includes("<p>") ? stock.about : formatProfileAbout(stock.about))
      : `<strong>${escapeHtml(stock.name)}</strong> is an equity security listed on ${isBseOnly ? "BSE Ltd" : "NSE"} in the <strong>${escapeHtml(stock.sector)}</strong> sector${stock.industry ? ` (${escapeHtml(stock.industry)})` : ""}.`;

    const initialNews = (!isBseOnly && Array.isArray(stock.news) && stock.news.length > 0) ? stock.news : null;

    // 5. Authentic Exchange OHLC & 52-Week Range metrics (zero synthetic multipliers)
    const fmtPrice = (v) => Number(v || 0).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    const dayOpen = (typeof stock.dayOpen === "number" && stock.dayOpen > 0) ? stock.dayOpen : ((typeof stock.open === "number" && stock.open > 0) ? stock.open : stock.cmp);
    const dayHigh = (typeof stock.dayHigh === "number" && stock.dayHigh > 0) ? stock.dayHigh : stock.cmp;
    const dayLow = (typeof stock.dayLow === "number" && stock.dayLow > 0) ? stock.dayLow : stock.cmp;
    const high52 = (typeof stock.high52 === "number" && stock.high52 > 0) ? stock.high52 : dayHigh;
    const low52 = (typeof stock.low52 === "number" && stock.low52 > 0) ? stock.low52 : dayLow;

    const dayChange = typeof stock.dayChange === "number" ? stock.dayChange : 0;
    const dayChangePct = typeof stock.dayChangePct === "number" ? stock.dayChangePct : 0;
    const isGain = stock.isGain !== undefined ? stock.isGain : dayChange >= 0;
    const prevClose = (typeof stock.prevClose === "number" && stock.prevClose > 0) ? stock.prevClose : Number((stock.cmp - dayChange).toFixed(2));
    const dayPerformanceText = isGain
      ? `+ ₹${Math.abs(dayChange).toFixed(2)} (+${Math.abs(dayChangePct).toFixed(2)}%) Day Gain`
      : `- ₹${Math.abs(dayChange).toFixed(2)} (-${Math.abs(dayChangePct).toFixed(2)}%) Day Loss`;
    const sectorHeadingLabel = stock.industry && stock.industry !== stock.sector
      ? `${stock.sector} • ${stock.industry}`
      : (stock.sector || "Sector Peers");
    const fmtOvSignedPct = (v) => {
      if (typeof v !== "number" || !Number.isFinite(v)) return "";
      const color = v >= 0 ? "#16a34a" : "#dc2626";
      const sign = v >= 0 ? "+" : "";
      return ` <span style="font-size:0.84rem; font-weight:700; color:${color};">(${sign}${v.toFixed(2)}% vs Prev)</span>`;
    };
    const todayVolText = typeof stock.volume === "number" && stock.volume > 0
      ? stock.volume.toLocaleString("en-IN") + fmtOvSignedPct(stock.volumeChangePct)
      : "--";
    const delivPctText = typeof stock.deliveryPct === "number" && stock.deliveryPct > 0
      ? Number(stock.deliveryPct).toFixed(2) + "%" + fmtOvSignedPct(stock.deliveryChangePct)
      : "--";
    const vol5dText = typeof stock.volAvg5d === "number" && stock.volAvg5d > 0 ? stock.volAvg5d.toLocaleString("en-IN") : "--";
    const vol10dText = typeof stock.volAvg10d === "number" && stock.volAvg10d > 0 ? stock.volAvg10d.toLocaleString("en-IN") : "--";
    const vol20dText = typeof stock.volAvg20d === "number" && stock.volAvg20d > 0 ? stock.volAvg20d.toLocaleString("en-IN") : "--";
    const deliv5dText = typeof stock.deliveryAvg5d === "number" && stock.deliveryAvg5d > 0 ? Number(stock.deliveryAvg5d).toFixed(2) + "%" : "--";
    const deliv10dText = typeof stock.deliveryAvg10d === "number" && stock.deliveryAvg10d > 0 ? Number(stock.deliveryAvg10d).toFixed(2) + "%" : "--";
    const deliv20dText = typeof stock.deliveryAvg20d === "number" && stock.deliveryAvg20d > 0 ? Number(stock.deliveryAvg20d).toFixed(2) + "%" : "--";

    const isDelayedSession = typeof shouldUseDelayedQuotesToday === "function" && shouldUseDelayedQuotesToday();
    const freshnessNoteText = isDelayedSession
      ? "Note: Price & Volume are 15-minute delayed; Delivery %, Technicals, Fundamentals & Financials reflect the latest official EOD & exchange filings."
      : "All prices, delivery, technicals & filings reflect the latest official EOD session.";
    const ppOpenLabel = isDelayedSession ? "Today's Open" : "Open";
    const ppHighLabel = isDelayedSession ? "Today's High" : "High";
    const ppLowLabel = isDelayedSession ? "Today's Low" : "Low";
    const dvVolLabel = isDelayedSession ? "Today's Volume (15m delayed)" : "Volume";
    const dvDelivLabel = isDelayedSession ? "Last EOD Delivery %" : "Delivery %";

    const prevOwner = window._stocks360SelectedPeersOwner;
    const curOwner = stock && stock.symbol ? String(stock.symbol).toUpperCase() : "";
    if (prevOwner !== curOwner) {
      window._stocks360SelectedPeersOwner = curOwner;
      window._stocks360SelectedPeers = [];
      window._stocks360TechPeers = {};
    }

    stockResult.innerHTML = `
      <div class="company-detail-card" style="background:#ffffff; border-radius:14px; border:1px solid #e2e8f0; padding:24px; box-shadow:0 2px 12px rgba(0,0,0,0.06); font-family:inherit;">
        
        <!-- FOCUSED BACK NAVIGATION BAR (v62) -->
        <div class="focused-nav-bar" role="navigation" aria-label="Company analysis navigation">
          <div class="focused-nav-group">
            <button type="button" id="btn-back-to-home-search" class="nav-back-btn primary-back" aria-label="Go back to Home and stock search">
              <span aria-hidden="true">&#8592;</span> Go Back to Home &amp; Stock Search
            </button>
          </div>
          <span class="focused-nav-hint">Press Esc or click back to return</span>
        </div>

        <!-- HEADER & LIVE QUOTE BAR -->
        <div class="company-price-header" style="margin-bottom:20px; padding-bottom:18px; border-bottom:1px solid #e2e8f0;">
          <div style="display:flex; justify-content:space-between; align-items:flex-start; flex-wrap:wrap; gap:16px;">
            <div>
              <div style="display:flex; align-items:center; gap:8px; flex-wrap:wrap;">
                <span id="company-exchange-badge" class="badge badge-success" style="font-size:0.75rem; background:${stock.exchanges === 'BSE' ? '#2563eb' : '#10b981'}; color:#ffffff; padding:3px 8px; border-radius:4px; font-weight:700;">${stock.exchanges === 'BSE' ? `BSE: ${escapeHtml(stock.bseCode || stock.symbol)}` : `NSE: ${escapeHtml(stock.symbol)}`}</span>
                <span id="company-sector-label" style="font-size:0.85rem; color:#64748b; font-weight:600;">${escapeHtml(sectorHeadingLabel)}</span>
              </div>
              <h2 id="company-view-title" tabindex="-1" style="margin:8px 0 4px 0; font-size:1.75rem; color:#0f172a; font-weight:800;">${escapeHtml(stock.name)}</h2>
              <div style="margin:6px 0 8px 0; display:flex; align-items:center; gap:10px; flex-wrap:wrap;">
                <button type="button" id="btn-company-watchlist" aria-pressed="false" style="background:#f8fafc; color:#0f172a; border:1px solid #cbd5e1; border-radius:8px; padding:6px 14px; font-size:0.86rem; font-weight:700; cursor:pointer;">+ Add to Watchlist</button>
              </div>
              ${!isBseOnly ? `<div style="margin:6px 0 8px 0;">
                <a href="#institutional-holdings" id="link-see-institutional-holdings" class="institutional-holdings-link" role="button" aria-haspopup="dialog" aria-expanded="false" aria-controls="company-institutional-holdings-modal">
                  See this in Institutional Holdings
                </a>
              </div>` : ''}
              
              <div style="display:flex; align-items:baseline; gap:12px; margin-top:6px; flex-wrap:wrap;">
                <span id="company-hero-cmp" style="font-size:2.1rem; font-weight:800; color:#0f172a;">₹ ${fmtPrice(stock.cmp)}</span>
                <span id="company-hero-day-pill" class="price-performance-pill" style="font-size:1.02rem; font-weight:700; padding:4px 12px; border-radius:6px; background:${isGain ? "#f0fdf4" : "#fef2f2"}; color:${isGain ? "#16a34a" : "#dc2626"}; border:1px solid ${isGain ? "#bbf7d0" : "#fecaca"};">
                  ${dayPerformanceText}
                </span>
                <span id="company-hero-session" style="font-size:0.82rem; color:#64748b;">(Session: ${escapeHtml(stock.lastUpdated || "Today, 3:30 PM IST")})</span>
              </div>
            </div>

            <div style="display:flex; flex-direction:column; align-items:flex-end; gap:8px;">
              <div style="display:flex; gap:10px; flex-wrap:wrap; align-items:center;">
                <button type="button" class="btn-secondary" id="btn-listen-company" aria-pressed="false" style="font-weight:700; padding:10px 16px; font-size:0.92rem; border-radius:8px; cursor:pointer;">
                  Listen to About the Company
                </button>
                <a id="company-official-website-link" href="${stock.website ? escapeHtml(stock.website) : '#'}" target="_blank" rel="noopener noreferrer" style="display:${stock.website ? 'inline-flex' : 'none'}; font-size:0.86rem; color:#2563eb; font-weight:700; text-decoration:none; padding:9px 14px; border-radius:8px; background:#eff6ff; border:1px solid #bfdbfe;">Company Website</a>
              </div>
              <button type="button" class="btn-secondary" id="btn-read-latest-concall" aria-expanded="false" hidden style="font-weight:700; padding:8px 14px; font-size:0.86rem; border-radius:8px; cursor:pointer; background:#f0f9ff; color:#0369a1; border:1px solid #bae6fd;">
                Read Latest Concall AI Summary
              </button>
            </div>
          </div>
          <p id="company-data-freshness-note" role="note" style="margin:12px 0 0 0; font-size:0.8rem; color:${isDelayedSession ? '#92400e' : '#475569'}; background:${isDelayedSession ? '#fffbeb' : '#f8fafc'}; border:1px solid ${isDelayedSession ? '#fde68a' : '#e2e8f0'}; border-radius:6px; padding:7px 11px;">
            ${freshnessNoteText}
          </p>
        </div>

        ${!isBseOnly ? `<div id="company-institutional-holdings-modal" class="stocks360-modal-backdrop" role="dialog" aria-modal="true" aria-labelledby="institutional-holdings-modal-heading" hidden></div>` : ''}
        ${!isBseOnly ? `<div id="company-concall-summary-modal" class="stocks360-modal-backdrop" role="dialog" aria-modal="true" aria-labelledby="concall-summary-modal-heading" hidden></div>` : ''}

        <!-- EXCHANGE SWITCHER (NSE / BSE) -->
        <div id="exchange-switcher-bar" role="group" aria-label="Switch Stock Exchange" style="display:flex; align-items:center; justify-content:space-between; flex-wrap:wrap; gap:10px; margin-bottom:14px; padding:10px 14px; background:#f8fafc; border:1px solid #e2e8f0; border-radius:10px;">
          <div style="display:flex; align-items:center; gap:8px; flex-wrap:wrap;">
            <span style="font-size:0.85rem; font-weight:700; color:#334155;">Exchange View:</span>
            <button type="button" id="btn-exchange-nse" data-exchange="NSE" aria-pressed="${stock.exchanges !== 'BSE' ? 'true' : 'false'}" ${stock.exchanges === 'BSE' ? 'disabled title="Not listed on NSE"' : ''} style="padding:6px 14px; font-size:0.84rem; font-weight:700; border-radius:6px; cursor:${stock.exchanges === 'BSE' ? 'not-allowed' : 'pointer'}; border:1px solid ${stock.exchanges !== 'BSE' ? '#0f172a' : '#cbd5e1'}; background:${stock.exchanges !== 'BSE' ? '#0f172a' : '#ffffff'}; color:${stock.exchanges !== 'BSE' ? '#ffffff' : '#64748b'}; opacity:${stock.exchanges === 'BSE' ? '0.5' : '1'};">
              NSE (${escapeHtml(stock.symbol)})
            </button>
            <button type="button" id="btn-exchange-bse" data-exchange="BSE" aria-pressed="${stock.exchanges === 'BSE' ? 'true' : 'false'}" ${!stock.bseCode ? 'disabled title="Loading BSE data..."' : ''} style="padding:6px 14px; font-size:0.84rem; font-weight:700; border-radius:6px; cursor:${stock.bseCode ? 'pointer' : 'not-allowed'}; border:1px solid ${stock.exchanges === 'BSE' ? '#2563eb' : '#cbd5e1'}; background:${stock.exchanges === 'BSE' ? '#2563eb' : '#ffffff'}; color:${stock.exchanges === 'BSE' ? '#ffffff' : '#334155'}; opacity:${stock.bseCode ? '1' : '0.55'};">
              BSE ${stock.bseCode ? `(${escapeHtml(stock.bseCode)})` : ''}
            </button>
          </div>
          <span id="exchange-switcher-status" style="font-size:0.78rem; color:#64748b;">${stock.exchanges === 'BSE' ? 'Exchange: BSE' : 'Exchange: NSE'}</span>
        </div>

        <!-- WAI-ARIA ACCESSIBLE TABBED UI -->
        <div id="company-section-tabs" class="company-tabs-bar" role="tablist" aria-label="Company analysis tabs">
          <div class="company-tabs-track">
            <button type="button" role="tab" id="tab-overview" class="company-tab-btn active" data-tab="overview" aria-selected="true" aria-controls="panel-overview" tabindex="0">Overview</button>
            <button type="button" role="tab" id="tab-fundamentals" class="company-tab-btn" data-tab="fundamentals" aria-selected="false" aria-controls="panel-fundamentals" tabindex="-1">Fundamentals</button>
            <button type="button" role="tab" id="tab-technicals" class="company-tab-btn" data-tab="technicals" aria-selected="false" aria-controls="panel-technicals" tabindex="-1">${isBseOnly ? 'Technicals' : 'Technicals &amp; QVT'}</button>
            ${!isBseOnly ? `<button type="button" role="tab" id="tab-financials" class="company-tab-btn" data-tab="financials" aria-selected="false" aria-controls="panel-financials" tabindex="-1">Financial Statements</button>` : ''}
            ${!isBseOnly ? `<button type="button" role="tab" id="tab-shareholding" class="company-tab-btn" data-tab="shareholding" aria-selected="false" aria-controls="panel-shareholding" tabindex="-1">Shareholding</button>` : ''}
            ${!isBseOnly ? `<button type="button" role="tab" id="tab-filings" class="company-tab-btn" data-tab="filings" aria-selected="false" aria-controls="panel-filings" tabindex="-1">Filings &amp; News</button>` : ''}
            <button type="button" role="tab" id="tab-peers" class="company-tab-btn" data-tab="peers" aria-selected="false" aria-controls="panel-peers" tabindex="-1">Peer Comparison</button>
          </div>
        </div>

        <!-- TAB PANEL 1: OVERVIEW (PRICE PERFORMANCE, CHART & ABOUT) -->
        <div id="panel-overview" class="company-tab-panel" role="tabpanel" aria-labelledby="tab-overview" tabindex="0">
          <!-- PRICE PERFORMANCE -->
          <section id="sec-price" class="company-section-card" style="margin-bottom:20px; background:#ffffff; border:1px solid #e2e8f0; border-radius:12px; padding:20px;">
            <h3 style="font-size:1.25rem; color:#0f172a; margin:0 0 14px 0; font-weight:700;">Price Performance</h3>
            <div style="display:grid; grid-template-columns:repeat(auto-fit, minmax(160px, 1fr)); gap:10px;">
              <div style="background:#f8fafc; border:1px solid #e2e8f0; border-radius:8px; padding:10px 14px; display:flex; justify-content:space-between; align-items:center;">
                <span id="pp-open-label" style="font-size:0.88rem; color:#475569;">${ppOpenLabel}</span>
                <strong id="pp-open" style="font-size:0.92rem; color:#0f172a;">₹ ${fmtPrice(dayOpen)}</strong>
              </div>
              <div style="background:#f8fafc; border:1px solid #e2e8f0; border-radius:8px; padding:10px 14px; display:flex; justify-content:space-between; align-items:center;">
                <span id="pp-high-label" style="font-size:0.88rem; color:#475569;">${ppHighLabel}</span>
                <strong id="pp-high" style="font-size:0.92rem; color:#16a34a;">₹ ${fmtPrice(dayHigh)}</strong>
              </div>
              <div style="background:#f8fafc; border:1px solid #e2e8f0; border-radius:8px; padding:10px 14px; display:flex; justify-content:space-between; align-items:center;">
                <span id="pp-low-label" style="font-size:0.88rem; color:#475569;">${ppLowLabel}</span>
                <strong id="pp-low" style="font-size:0.92rem; color:#dc2626;">₹ ${fmtPrice(dayLow)}</strong>
              </div>
              <div style="background:#f8fafc; border:1px solid #e2e8f0; border-radius:8px; padding:10px 14px; display:flex; justify-content:space-between; align-items:center;">
                <span style="font-size:0.88rem; color:#475569;">Previous Close</span>
                <strong id="pp-prev-close" style="font-size:0.92rem; color:#0f172a;">₹ ${fmtPrice(prevClose)}</strong>
              </div>
              <div style="background:#f8fafc; border:1px solid #e2e8f0; border-radius:8px; padding:10px 14px; display:flex; justify-content:space-between; align-items:center;">
                <span style="font-size:0.88rem; color:#475569;">52-Week High</span>
                <strong id="pp-high52" style="font-size:0.92rem; color:#16a34a;">₹ ${fmtPrice(high52)}</strong>
              </div>
              <div style="background:#f8fafc; border:1px solid #e2e8f0; border-radius:8px; padding:10px 14px; display:flex; justify-content:space-between; align-items:center;">
                <span style="font-size:0.88rem; color:#475569;">52-Week Low</span>
                <strong id="pp-low52" style="font-size:0.92rem; color:#dc2626;">₹ ${fmtPrice(low52)}</strong>
              </div>
            </div>
          </section>

          <!-- DELIVERY & VOLUME -->
          <section id="sec-delivery-volume" class="company-section-card" style="margin-bottom:20px; background:#ffffff; border:1px solid #e2e8f0; border-radius:12px; padding:20px;">
            <h3 style="font-size:1.25rem; color:#0f172a; margin-bottom:14px; font-weight:700;">Delivery &amp; Volume</h3>
            <div style="display:flex; flex-direction:column; gap:8px;">
              <div style="background:#f8fafc; border:1px solid #e2e8f0; border-radius:8px; padding:10px 14px; display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:8px;">
                <span id="dv-vol-label" style="font-size:0.9rem; color:#475569;">${dvVolLabel}</span>
                <strong id="dv-today-vol" style="font-size:0.94rem; color:#0f172a;">${todayVolText}</strong>
              </div>
              <div style="background:#f8fafc; border:1px solid #e2e8f0; border-radius:8px; padding:10px 14px; display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:8px;">
                <span id="dv-deliv-label" style="font-size:0.9rem; color:#475569;">${dvDelivLabel}</span>
                <strong id="pp-deliv-pct" style="font-size:0.94rem; color:#2563eb;">${delivPctText}</strong>
              </div>
              <div style="background:#f8fafc; border:1px solid #e2e8f0; border-radius:8px; padding:10px 14px; display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:8px;">
                <span style="font-size:0.9rem; color:#475569;">5-Day Average Volume</span>
                <strong style="font-size:0.94rem; color:#0f172a;">${vol5dText}</strong>
              </div>
              <div style="background:#f8fafc; border:1px solid #e2e8f0; border-radius:8px; padding:10px 14px; display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:8px;">
                <span style="font-size:0.9rem; color:#475569;">5-Day Average Delivery %</span>
                <strong style="font-size:0.94rem; color:#2563eb;">${deliv5dText}</strong>
              </div>
              <div style="background:#f8fafc; border:1px solid #e2e8f0; border-radius:8px; padding:10px 14px; display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:8px;">
                <span style="font-size:0.9rem; color:#475569;">10-Day Average Volume</span>
                <strong style="font-size:0.94rem; color:#0f172a;">${vol10dText}</strong>
              </div>
              <div style="background:#f8fafc; border:1px solid #e2e8f0; border-radius:8px; padding:10px 14px; display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:8px;">
                <span style="font-size:0.9rem; color:#475569;">10-Day Average Delivery %</span>
                <strong style="font-size:0.94rem; color:#2563eb;">${deliv10dText}</strong>
              </div>
              <div style="background:#f8fafc; border:1px solid #e2e8f0; border-radius:8px; padding:10px 14px; display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:8px;">
                <span style="font-size:0.9rem; color:#475569;">20-Day Average Volume</span>
                <strong style="font-size:0.94rem; color:#0f172a;">${vol20dText}</strong>
              </div>
              <div style="background:#f8fafc; border:1px solid #e2e8f0; border-radius:8px; padding:10px 14px; display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:8px;">
                <span style="font-size:0.9rem; color:#475569;">20-Day Average Delivery %</span>
                <strong style="font-size:0.94rem; color:#2563eb;">${deliv20dText}</strong>
              </div>
            </div>
            <p id="dv-delayed-note" role="note" ${isDelayedSession ? "" : "hidden"} style="margin:10px 0 0 0; font-size:0.78rem; color:#92400e; background:#fffbeb; border:1px solid #fde68a; border-radius:6px; padding:7px 11px;">
              <strong>Note:</strong> Volume is 15-minute delayed during market hours. Official Delivery % settles post-market (~6:25 PM IST); until then, Delivery % reflects the last completed EOD session.
            </p>
          </section>

          <!-- HIGH AND LOW ACROSS THE TIME FRAME -->
          <section id="sec-range-high-low" class="company-section-card" style="margin-bottom:20px; background:#ffffff; border:1px solid #e2e8f0; border-radius:12px; padding:20px;">
            <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:12px; margin-bottom:14px;">
              <h3 id="hl-combo-label" style="font-size:1.25rem; color:#0f172a; margin:0; font-weight:700;">High and Low Across the Time Frame</h3>
              <div class="deals-combo-wrapper" id="hl-combo-wrapper" style="position:relative; display:inline-block;">
                <button
                  type="button"
                  id="hl-combo-btn"
                  class="deals-combo-btn"
                  aria-haspopup="listbox"
                  aria-expanded="false"
                  aria-controls="hl-combo-listbox"
                  aria-labelledby="hl-combo-label hl-combo-btn"
                  style="min-width:210px; padding:9px 14px; border:1px solid #2563eb; border-radius:8px; font-weight:700; background:#ffffff; color:#1e3a8a; font-size:0.92rem; cursor:pointer; display:inline-flex; align-items:center; justify-content:space-between; gap:12px;"
                >
                  <span id="hl-combo-value-text">1 Week High &amp; Low</span>
                </button>
                <div
                  id="hl-combo-listbox"
                  role="listbox"
                  aria-labelledby="hl-combo-label"
                  hidden
                  style="position:absolute; top:calc(100% + 4px); right:0; min-width:220px; background:#ffffff; border:1px solid #cbd5e1; border-radius:8px; box-shadow:0 10px 24px rgba(15,23,42,0.14); z-index:200; padding:4px;"
                >
                  <button type="button" role="option" id="hl-option-1W" class="hl-combo-option" data-value="1W" aria-selected="true" style="display:block; width:100%; text-align:left; padding:9px 12px; border:none; border-radius:6px; font-size:0.9rem; font-weight:700; background:#eff6ff; color:#1d4ed8; cursor:pointer;">1 Week High &amp; Low</button>
                  <button type="button" role="option" id="hl-option-1M" class="hl-combo-option" data-value="1M" aria-selected="false" style="display:block; width:100%; text-align:left; padding:9px 12px; border:none; border-radius:6px; font-size:0.9rem; font-weight:600; background:#ffffff; color:#1e293b; cursor:pointer;">1 Month High &amp; Low</button>
                  <button type="button" role="option" id="hl-option-3M" class="hl-combo-option" data-value="3M" aria-selected="false" style="display:block; width:100%; text-align:left; padding:9px 12px; border:none; border-radius:6px; font-size:0.9rem; font-weight:600; background:#ffffff; color:#1e293b; cursor:pointer;">3 Months High &amp; Low</button>
                  <button type="button" role="option" id="hl-option-6M" class="hl-combo-option" data-value="6M" aria-selected="false" style="display:block; width:100%; text-align:left; padding:9px 12px; border:none; border-radius:6px; font-size:0.9rem; font-weight:600; background:#ffffff; color:#1e293b; cursor:pointer;">6 Months High &amp; Low</button>
                  <button type="button" role="option" id="hl-option-1Y" class="hl-combo-option" data-value="1Y" aria-selected="false" style="display:block; width:100%; text-align:left; padding:9px 12px; border:none; border-radius:6px; font-size:0.9rem; font-weight:600; background:#ffffff; color:#1e293b; cursor:pointer;">1 Year High &amp; Low</button>
                  <button type="button" role="option" id="hl-option-3Y" class="hl-combo-option" data-value="3Y" aria-selected="false" style="display:block; width:100%; text-align:left; padding:9px 12px; border:none; border-radius:6px; font-size:0.9rem; font-weight:600; background:#ffffff; color:#1e293b; cursor:pointer;">3 Years High &amp; Low</button>
                  <button type="button" role="option" id="hl-option-ALL" class="hl-combo-option" data-value="ALL" aria-selected="false" style="display:block; width:100%; text-align:left; padding:9px 12px; border:none; border-radius:6px; font-size:0.9rem; font-weight:600; background:#ffffff; color:#1e293b; cursor:pointer;">All Time High &amp; Low</button>
                  <button type="button" role="option" id="hl-option-CUSTOM" class="hl-combo-option" data-value="CUSTOM" aria-selected="false" style="display:block; width:100%; text-align:left; padding:9px 12px; border:none; border-radius:6px; font-size:0.9rem; font-weight:600; background:#ffffff; color:#1e293b; cursor:pointer;">Custom Date Range</button>
                </div>
              </div>
            </div>

            <form id="hl-custom-date-form" hidden style="display:none; flex-wrap:wrap; align-items:end; gap:14px; margin-bottom:14px; padding:12px 14px; background:#f8fafc; border:1px solid #e2e8f0; border-radius:8px;">
              <fieldset style="border:none; margin:0; padding:0;">
                <legend style="font-size:0.78rem; font-weight:700; color:#334155; margin-bottom:6px;">From Date</legend>
                <div style="display:flex; gap:6px; flex-wrap:wrap;">
                  <select id="hl-from-day" aria-label="From Day" style="padding:7px 8px; border:1px solid #cbd5e1; border-radius:6px; font-size:0.86rem; color:#0f172a; background:#ffffff;"></select>
                  <select id="hl-from-month" aria-label="From Month" style="padding:7px 8px; border:1px solid #cbd5e1; border-radius:6px; font-size:0.86rem; color:#0f172a; background:#ffffff;"></select>
                  <select id="hl-from-year" aria-label="From Year" style="padding:7px 8px; border:1px solid #cbd5e1; border-radius:6px; font-size:0.86rem; color:#0f172a; background:#ffffff;"></select>
                </div>
              </fieldset>
              <fieldset style="border:none; margin:0; padding:0;">
                <legend style="font-size:0.78rem; font-weight:700; color:#334155; margin-bottom:6px;">To Date</legend>
                <div style="display:flex; gap:6px; flex-wrap:wrap;">
                  <select id="hl-to-day" aria-label="To Day" style="padding:7px 8px; border:1px solid #cbd5e1; border-radius:6px; font-size:0.86rem; color:#0f172a; background:#ffffff;"></select>
                  <select id="hl-to-month" aria-label="To Month" style="padding:7px 8px; border:1px solid #cbd5e1; border-radius:6px; font-size:0.86rem; color:#0f172a; background:#ffffff;"></select>
                  <select id="hl-to-year" aria-label="To Year" style="padding:7px 8px; border:1px solid #cbd5e1; border-radius:6px; font-size:0.86rem; color:#0f172a; background:#ffffff;"></select>
                </div>
              </fieldset>
              <button type="submit" id="hl-custom-see-btn" style="padding:8px 18px; border:none; border-radius:6px; background:#2563eb; color:#ffffff; font-size:0.88rem; font-weight:700; cursor:pointer;">See</button>
            </form>

            <div id="hl-results-grid" style="display:grid; grid-template-columns:repeat(auto-fit, minmax(210px, 1fr)); gap:10px;">
              <div style="background:#f8fafc; border:1px solid #e2e8f0; border-radius:8px; padding:12px 14px; display:flex; justify-content:space-between; align-items:center; gap:10px;">
                <div>
                  <div style="font-size:0.86rem; color:#475569; font-weight:600;">Period High</div>
                  <div id="hl-period-high-date" style="font-size:0.76rem; color:#64748b; margin-top:2px;">--</div>
                </div>
                <strong id="hl-period-high" style="font-size:1rem; color:#16a34a; white-space:nowrap;">Loading...</strong>
              </div>
              <div style="background:#f8fafc; border:1px solid #e2e8f0; border-radius:8px; padding:12px 14px; display:flex; justify-content:space-between; align-items:center; gap:10px;">
                <div>
                  <div style="font-size:0.86rem; color:#475569; font-weight:600;">Period Low</div>
                  <div id="hl-period-low-date" style="font-size:0.76rem; color:#64748b; margin-top:2px;">--</div>
                </div>
                <strong id="hl-period-low" style="font-size:1rem; color:#dc2626; white-space:nowrap;">Loading...</strong>
              </div>
            </div>
            <p id="hl-range-status" aria-live="polite" style="margin:8px 0 0 0; font-size:0.78rem; color:#64748b;"></p>
          </section>

          <!-- TRADINGVIEW CHART LINKS -->
          <section id="sec-live-chart" style="margin-bottom:20px;">
            <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:12px; padding:14px 18px; background:#f8fafc; border:1px solid #e2e8f0; border-radius:12px;">
              <h3 style="font-size:1.2rem; color:#0f172a; margin:0; font-weight:700;">TradingView Chart</h3>
              <div style="display:flex; align-items:center; gap:10px; flex-wrap:wrap;">
                ${stock.exchanges !== 'BSE' ? `<a id="tv-btn-open-nse" href="https://www.tradingview.com/chart/?symbol=${encodeURIComponent('NSE:' + stock.symbol)}" target="_blank" rel="noopener noreferrer" style="padding:8px 14px; font-size:0.85rem; font-weight:700; color:#ffffff; background:#2563eb; border:1px solid #2563eb; border-radius:7px; text-decoration:none;">See TradingView Chart in NSE</a>` : ''}
                <a id="tv-btn-open-bse" href="https://www.tradingview.com/chart/?symbol=${encodeURIComponent('BSE:' + (stock.bseCode || stock.symbol))}" target="_blank" rel="noopener noreferrer" style="padding:8px 14px; font-size:0.85rem; font-weight:700; color:#1d4ed8; background:#eff6ff; border:1px solid #bfdbfe; border-radius:7px; text-decoration:none;${stock.exchanges === 'BSE' || stock.bseCode ? '' : ' display:none;'}">See TradingView Chart in BSE</a>
              </div>
            </div>
          </section>

          <!-- ABOUT THE COMPANY -->
          <section id="sec-about" class="company-section-card" style="margin-bottom:8px; background:#ffffff; border:1px solid #e2e8f0; border-radius:12px; padding:20px;">
            <h3 style="font-size:1.25rem; color:#0f172a; margin:0 0 14px 0; font-weight:700;">About the Company</h3>
            <div id="company-about-content" style="font-size:0.95rem; color:#334155; line-height:1.7;">
              ${aboutText}
            </div>
          </section>
        </div>

        <!-- TAB PANEL 2: FUNDAMENTALS -->
        <div id="panel-fundamentals" class="company-tab-panel" role="tabpanel" aria-labelledby="tab-fundamentals" tabindex="0" hidden>
          <section id="sec-fundamentals" class="company-section-card" style="margin-bottom:8px; background:#ffffff; border:1px solid #e2e8f0; border-radius:12px; padding:20px;">
            <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:10px; margin:0 0 14px 0;">
              <h3 style="font-size:1.25rem; color:#0f172a; margin:0; font-weight:700;">Fundamentals</h3>
              ${buildPeerCompareControlHtml("fin-fundamentals", "Compare Fundamentals", stock, getUnifiedSelectedPeers(stock))}
            </div>
            <div id="company-fundamentals-container">
              ${buildFundamentalsGridHtml(stock)}
            </div>
          </section>
        </div>

        <!-- TAB PANEL 3: TECHNICALS & QVT SCORE -->
        <div id="panel-technicals" class="company-tab-panel" role="tabpanel" aria-labelledby="tab-technicals" tabindex="0" hidden>
          <section id="sec-technicals" class="company-section-card" style="margin-bottom:20px; background:#ffffff; border:1px solid #e2e8f0; border-radius:12px; padding:20px;">
            <div id="company-technicals-container">
              ${buildComprehensiveTechnicalsHtml(stock, isProfileLoading)}
            </div>
          </section>

          <!-- STOCKS 360 QVT SCORE (NSE ONLY) -->
          <section id="sec-qvt-score" class="company-section-card" ${isBseOnly ? 'hidden' : ''} style="margin-bottom:8px; background:#ffffff; border:1px solid #e2e8f0; border-radius:12px; padding:20px;">
            <div id="company-qvt-container">
              ${isBseOnly ? '' : buildQvtScoreSectionHtml(stock)}
            </div>
          </section>
        </div>

        ${!isBseOnly ? `
        <!-- TAB PANEL 4: FINANCIAL STATEMENTS (OFFICIAL EXCHANGE FILINGS ONLY) -->
        <div id="panel-financials" class="company-tab-panel" role="tabpanel" aria-labelledby="tab-financials" tabindex="0" hidden>
          <section id="sec-financials" style="margin-bottom:8px;">
            <h3 style="font-size:1.25rem; color:#0f172a; margin:0 0 16px 0; font-weight:700; border-bottom:2px solid #e2e8f0; padding-bottom:8px;">Financial Statements</h3>

            <!-- 4.1: QUARTERLY RESULTS -->
            <div id="sec-quarterly" class="company-section-card" style="margin-bottom:20px; background:#ffffff; border:1px solid #e2e8f0; border-radius:12px; padding:20px;">
              <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:10px; margin:0 0 14px 0;">
                <h4 style="font-size:1.15rem; color:#0f172a; margin:0; font-weight:700;">Quarterly Results (₹ Crores)</h4>
                ${buildPeerCompareControlHtml("fin-quarterly", "Compare Quarterly", stock, getUnifiedSelectedPeers(stock))}
              </div>
              <div id="company-quarterly-container">
                ${buildQuarterlyTableHtml(quarterlyResults, isProfileLoading, stock.symbol)}
              </div>
            </div>

            <!-- 4.1A: DEEP-LINKED MATERIAL FILING AI SUMMARY -->
            <div id="sec-filing-ai-summary" class="company-section-card" style="display:none; margin-bottom:20px; background:#ffffff; border:1px solid #cbd5e1; border-left:4px solid #1d4ed8; border-radius:12px; padding:20px;"></div>

            <!-- 4.1B: CONCALL TRANSCRIPTS & PRESENTATIONS -->
            <div id="sec-concalls" class="company-section-card" style="margin-bottom:20px; background:#ffffff; border:1px solid #e2e8f0; border-radius:12px; padding:20px;">
              <h4 style="font-size:1.15rem; color:#0f172a; margin:0 0 14px 0; font-weight:700;">Concall Transcripts &amp; Presentations</h4>
              <div id="company-concalls-container">
                ${buildConcallsTableHtml([], true, stock.symbol)}
              </div>
            </div>

            <!-- 4.2: ANNUAL PROFIT & LOSS -->
            <div id="sec-annual-pnl" class="company-section-card" style="margin-bottom:20px; background:#ffffff; border:1px solid #e2e8f0; border-radius:12px; padding:20px;">
              <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:10px; margin:0 0 14px 0;">
                <h4 style="font-size:1.15rem; color:#0f172a; margin:0; font-weight:700;">Annual Profit &amp; Loss (₹ Crores)</h4>
                ${buildPeerCompareControlHtml("fin-annual-pnl", "Compare Annual P&L", stock, getUnifiedSelectedPeers(stock))}
              </div>
              <div id="company-annual-pnl-container">
                ${buildAnnualPnlTableHtml((!isBseOnly && Array.isArray(stock.annualPnl)) ? stock.annualPnl : [], isProfileLoading, stock.symbol)}
              </div>
            </div>

            <!-- 4.3: BALANCE SHEET -->
            <div id="sec-balancesheet" class="company-section-card" style="margin-bottom:20px; background:#ffffff; border:1px solid #e2e8f0; border-radius:12px; padding:20px;">
              <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:10px; margin:0 0 14px 0;">
                <h4 style="font-size:1.15rem; color:#0f172a; margin:0; font-weight:700;">Balance Sheet (₹ Crores)</h4>
                ${buildPeerCompareControlHtml("fin-balancesheet", "Compare Balance Sheet", stock, getUnifiedSelectedPeers(stock))}
              </div>
              <div id="company-balancesheet-container">
                ${buildBalanceSheetTableHtml(balanceSheet, isProfileLoading, stock.symbol)}
              </div>
            </div>

            <!-- 4.4: CASH FLOWS -->
            <div id="sec-cashflow" class="company-section-card" style="margin-bottom:20px; background:#ffffff; border:1px solid #e2e8f0; border-radius:12px; padding:20px;">
              <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:10px; margin:0 0 14px 0;">
                <h4 style="font-size:1.15rem; color:#0f172a; margin:0; font-weight:700;">Cash Flows (₹ Crores)</h4>
                ${buildPeerCompareControlHtml("fin-cashflow", "Compare Cash Flows", stock, getUnifiedSelectedPeers(stock))}
              </div>
              <div id="company-cashflow-container">
                ${buildCashFlowTableHtml(cashFlows, isProfileLoading, stock.symbol)}
              </div>
            </div>

            <!-- 4.4B: CREDIT RATINGS (EXCHANGE FILINGS) -->
            <div id="sec-credit-ratings" class="company-section-card" style="margin-bottom:20px; background:#ffffff; border:1px solid #e2e8f0; border-radius:12px; padding:20px;">
              <h4 style="font-size:1.15rem; color:#0f172a; margin:0 0 14px 0; font-weight:700;">Credit Ratings</h4>
              <div id="company-credit-ratings-container">
                ${buildCreditRatingsTableHtml(initialNews || [], !initialNews)}
              </div>
            </div>

            <!-- 4.5: FINANCIAL & EFFICIENCY RATIOS -->
            <div id="sec-ratios" class="company-section-card" style="margin-bottom:8px; background:#ffffff; border:1px solid #e2e8f0; border-radius:12px; padding:20px;">
              <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:10px; margin:0 0 14px 0;">
                <h4 style="font-size:1.15rem; color:#0f172a; margin:0; font-weight:700;">Financial &amp; Efficiency Ratios</h4>
                ${buildPeerCompareControlHtml("fin-ratios", "Compare Ratios", stock, getUnifiedSelectedPeers(stock))}
              </div>
              <div id="company-ratios-container">
                ${buildFinancialRatiosTableHtml(stock, isProfileLoading)}
              </div>
            </div>
          </section>
        </div>

        <!-- TAB PANEL 5: SHAREHOLDING PATTERN -->
        <div id="panel-shareholding" class="company-tab-panel" role="tabpanel" aria-labelledby="tab-shareholding" tabindex="0" hidden>
          <section id="sec-shareholding" class="company-section-card" style="margin-bottom:8px; background:#ffffff; border:1px solid #e2e8f0; border-radius:12px; padding:20px;">
            <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:10px; margin:0 0 14px 0;">
              <h3 style="font-size:1.25rem; color:#0f172a; margin:0; font-weight:700;">Shareholding Pattern</h3>
              ${buildPeerCompareControlHtml("fin-shareholding", "Compare Shareholding", stock, getUnifiedSelectedPeers(stock))}
            </div>
            <div id="company-shareholding-container">
              ${buildShareholdingHtml(shareholding, isProfileLoading)}
            </div>
          </section>
        </div>

        <!-- TAB PANEL 6: NEWS AND CORPORATE FILINGS -->
        <div id="panel-filings" class="company-tab-panel" role="tabpanel" aria-labelledby="tab-filings" tabindex="0" hidden>
          <section id="sec-filings" class="company-section-card" style="margin-bottom:8px; background:#ffffff; border:1px solid #e2e8f0; border-radius:12px; padding:20px;">
            <h3 style="font-size:1.25rem; color:#0f172a; margin:0 0 14px 0; font-weight:700;">News and Corporate Filings</h3>
            <div id="company-news-list" style="display:flex; flex-direction:column; gap:10px;">
              ${initialNews
                ? renderNewsItems(initialNews, stock)
                : `<div style="padding:12px 16px; font-size:0.9rem; color:#64748b; background:#f8fafc; border-radius:8px;">Loading latest NSE announcements...</div>`}
            </div>
          </section>
        </div>
        ` : ''}

        <!-- TAB PANEL 7: PEER COMPARISON -->
        <div id="panel-peers" class="company-tab-panel" role="tabpanel" aria-labelledby="tab-peers" tabindex="0" hidden>
          <section id="sec-peers" class="company-section-card" style="margin-bottom:8px; background:#ffffff; border:1px solid #e2e8f0; border-radius:12px; padding:20px;">
            <h3 id="company-peers-title" style="font-size:1.25rem; color:#0f172a; margin:0 0 14px 0; font-weight:700;">Peer Comparison (${escapeHtml(stock.industry || stock.sector || "Sector Peers")})</h3>
            <div id="company-peers-container">
              ${buildStockPeerComparisonHtml(stock)}
            </div>
          </section>
        </div>

      </div>
    `;

    wirePeerCompareHandlers(stockResult, stock);

    // Delegated click handler for Ratio Information toggle buttons and Peer Company Links
    if (!stockResult.dataset.ratioInfoBound) {
      stockResult.dataset.ratioInfoBound = "true";
      stockResult.addEventListener("click", function (e) {
        const peerLink = e.target.closest(".stock-peer-link");
        if (peerLink) {
          const sym = peerLink.getAttribute("data-symbol");
          if (sym && !e.ctrlKey && !e.metaKey && !e.shiftKey) {
            e.preventDefault();
            if (searchInput) searchInput.value = sym;
            performSearch(sym, true);
          }
          return;
        }

        const shpCatBtn = e.target.closest(".shp-cat-toggle-btn");
        if (shpCatBtn) {
          e.preventDefault();
          const group = shpCatBtn.getAttribute("data-shp-group");
          const isExp = shpCatBtn.getAttribute("aria-expanded") !== "false";
          const nextExp = !isExp;
          shpCatBtn.setAttribute("aria-expanded", nextExp ? "true" : "false");
          const iconEl = shpCatBtn.querySelector(".shp-toggle-icon");
          if (iconEl) iconEl.innerHTML = nextExp ? "&minus;" : "+";
          const rows = stockResult.querySelectorAll(`tr.shp-holder-subrow[data-shp-parent="${group}"]`);
          rows.forEach((r) => {
            r.style.display = nextExp ? "" : "none";
          });
          return;
        }

        const shpAllBtn = e.target.closest("#btn-toggle-all-shp-holders");
        if (shpAllBtn) {
          e.preventDefault();
          const isExp = shpAllBtn.getAttribute("data-expanded") !== "false";
          const nextExp = !isExp;
          shpAllBtn.setAttribute("data-expanded", nextExp ? "true" : "false");
          shpAllBtn.innerHTML = nextExp ? "Collapse Named Institutions (&minus;)" : "Expand Named Institutions (+)";
          stockResult.querySelectorAll(".shp-cat-toggle-btn").forEach((b) => {
            b.setAttribute("aria-expanded", nextExp ? "true" : "false");
            const ic = b.querySelector(".shp-toggle-icon");
            if (ic) ic.innerHTML = nextExp ? "&minus;" : "+";
          });
          stockResult.querySelectorAll("tr.shp-holder-subrow").forEach((r) => {
            r.style.display = nextExp ? "" : "none";
          });
          return;
        }

        const btn = e.target.closest(".ratio-info-toggle-btn");
        if (!btn) return;
        e.preventDefault();
        const box = btn.nextElementSibling;
        if (!box || !box.classList.contains("ratio-info-box")) return;
        const isHidden = box.hasAttribute("hidden");
        if (isHidden) {
          box.removeAttribute("hidden");
          btn.setAttribute("aria-expanded", "true");
          box.setAttribute("tabindex", "-1");
          if (typeof window.speakText === "function" && localStorage.getItem("stocks360_special_a11y") === "true") {
            window.speakText(box.textContent, true);
          }
        } else {
          box.setAttribute("hidden", "");
          btn.setAttribute("aria-expanded", "false");
        }
      });

      // Keyboard handler: collapse ratio information box or close stock analysis when Escape is pressed
      if (!stockResult.dataset.escBound) {
        stockResult.dataset.escBound = "1";
        stockResult.addEventListener("keydown", function (e) {
        if (e.key === "Escape" || e.key === "Esc") {
          const openPeerList = stockResult.querySelector(".peer-compare-listbox:not([hidden])");
          if (openPeerList) {
            e.preventDefault();
            e.stopPropagation();
            openPeerList.hidden = true;
            const sec = openPeerList.id.replace("peer-combo-list-", "");
            const comboBtn = stockResult.querySelector(`#peer-combo-btn-${sec}`);
            if (comboBtn) {
              comboBtn.setAttribute("aria-expanded", "false");
              comboBtn.focus();
            }
            return;
          }
          const activeEl = document.activeElement;
          if (activeEl) {
            const openBox = activeEl.closest(".ratio-info-box");
            if (openBox && !openBox.hasAttribute("hidden")) {
              e.preventDefault();
              openBox.setAttribute("hidden", "");
              const toggleBtn = openBox.previousElementSibling;
              if (toggleBtn && toggleBtn.classList.contains("ratio-info-toggle-btn")) {
                toggleBtn.setAttribute("aria-expanded", "false");
                toggleBtn.focus();
              }
              return;
            }
            if (activeEl.classList && activeEl.classList.contains("ratio-info-toggle-btn") && activeEl.getAttribute("aria-expanded") === "true") {
              e.preventDefault();
              activeEl.setAttribute("aria-expanded", "false");
              const nextBox = activeEl.nextElementSibling;
              if (nextBox && nextBox.classList.contains("ratio-info-box")) {
                nextBox.setAttribute("hidden", "");
              }
              return;
            }
          }
          e.preventDefault();
          e.stopPropagation();
          closeCompanyAnalysis();
        }
      });
      }
    }

    // NSE / BSE Exchange Switcher state (declared before applyVerifiedProfileToView)
    const nseQuoteSnapshot = {
      exchangeLabel: "NSE",
      cmp: stock.cmp,
      dayOpen,
      dayHigh,
      dayLow,
      prevClose,
      dayChange,
      dayChangePct,
      isGain,
      high52,
      low52,
      volume: stock.volume,
      deliveryVolume: stock.deliveryVolume,
      deliveryPct: stock.deliveryPct,
      lastUpdated: stock.lastUpdated || "Today, 3:30 PM IST"
    };
    let bseQuoteSnapshot = null;
    let activeExchangeView = stock.exchanges === "BSE" ? "BSE" : "NSE";
    const delayedQuotes = { NSE: null, BSE: null };

    const quoteTimestamps = { NSE: 0, BSE: 0 };
    let scheduleCompanyQuoteRefresh = null;

    function formatIstUpdateTime(ts) {
      try {
        return new Date(ts || Date.now()).toLocaleTimeString("en-IN", {
          timeZone: "Asia/Kolkata",
          hour: "2-digit",
          minute: "2-digit"
        });
      } catch (_) {
        return "";
      }
    }

    function applyDelayedDataToSnapshot(target, q) {
      if (!target || !q || typeof q.cmp !== "number") return target;
      const nextCmp = q.cmp;
      const nextOpen = typeof q.dayOpen === "number" && q.dayOpen > 0 ? q.dayOpen : (target.dayOpen || nextCmp);
      const nextHigh = typeof q.dayHigh === "number" && q.dayHigh > 0 ? q.dayHigh : (target.dayHigh || nextCmp);
      const nextLow = typeof q.dayLow === "number" && q.dayLow > 0 ? q.dayLow : (target.dayLow || nextCmp);
      const nextPrev = typeof q.prevClose === "number" && q.prevClose > 0 ? q.prevClose : (target.prevClose || nextCmp);
      const nextChange = typeof q.dayChange === "number" ? q.dayChange : Number((nextCmp - nextPrev).toFixed(2));
      const nextPct = typeof q.dayChangePct === "number" ? q.dayChangePct : (nextPrev > 0 ? Number(((nextChange / nextPrev) * 100).toFixed(2)) : 0);
      target.cmp = nextCmp;
      target.dayOpen = nextOpen;
      target.dayHigh = nextHigh;
      target.dayLow = nextLow;
      target.prevClose = nextPrev;
      target.dayChange = nextChange;
      target.dayChangePct = nextPct;
      target.isGain = typeof q.isGain === "boolean" ? q.isGain : nextChange >= 0;
      target.high52 = Math.max(target.high52 || 0, nextHigh || 0);
      target.low52 = target.low52 > 0 ? Math.min(target.low52, nextLow || target.low52) : (nextLow || 0);
      const trueQuoteTs = (typeof q._fetchedAt === "number" && q._fetchedAt > 0)
        ? q._fetchedAt
        : ((typeof q.timestamp === "number" && q.timestamp > 0) ? q.timestamp : Date.now());
      const updatedTimeStr = formatIstUpdateTime(trueQuoteTs);
      target.lastUpdated = !isIndianMarketHours()
        ? "Last updated at 3:45 PM"
        : (updatedTimeStr
          ? `15-min delayed • Updated ${updatedTimeStr} IST`
          : "Market Hours • 15-min delayed");
      target._quoteTimestamp = trueQuoteTs;
      target._isDelayedLive = true;
      return target;
    }

    function triggerDelayedRefresh(exch) {
      const targetExch = exch === "BSE" ? "BSE" : "NSE";
      if (!shouldUseDelayedQuotesToday()) return;
      const reqBseCode = targetExch === "BSE"
        ? ((bseQuoteSnapshot && bseQuoteSnapshot.bseCode) || stock.bseCode || "")
        : "";
      refreshDelayedPriceIfMarketHours(stock, targetExch, {
        bseCode: reqBseCode,
        onQuote: (q) => {
          // Use the exact Worker cache timestamp (e.g., 2:31 PM even if revisited at 2:41 PM)
          const trueQuoteTs = (typeof q.timestamp === "number" && q.timestamp > 0) ? q.timestamp : Date.now();
          q._fetchedAt = trueQuoteTs;
          quoteTimestamps[targetExch] = trueQuoteTs;
          delayedQuotes[targetExch] = q;
          if (targetExch === "NSE") {
            applyDelayedDataToSnapshot(nseQuoteSnapshot, q);
          } else {
            if (!bseQuoteSnapshot) {
              bseQuoteSnapshot = {
                exchangeLabel: "BSE",
                bseCode: stock.bseCode || "",
                high52,
                low52,
                volume: stock.volume,
                deliveryVolume: stock.deliveryVolume,
                deliveryPct: stock.deliveryPct
              };
            }
            applyDelayedDataToSnapshot(bseQuoteSnapshot, q);
          }
          if (activeExchangeView === targetExch) {
            applyExchangeQuote(targetExch, { skipRefresh: true });
          }
          if (typeof scheduleCompanyQuoteRefresh === "function") {
            scheduleCompanyQuoteRefresh();
          }
        }
      });
    }

    // Helper to apply Verified profile data to DOM elements live
    function applyVerifiedProfileToView(profile) {
      if (!activeCompanyData || activeCompanyData.symbol !== stock.symbol) return;

      const sectorEl = document.getElementById("company-sector-label");
      if (sectorEl && (stock.sector || stock.industry)) {
        const lbl = stock.industry && stock.industry !== stock.sector
          ? `${stock.sector} • ${stock.industry}`
          : (stock.sector || "Sector Peers");
        sectorEl.textContent = lbl;
      }

      const aboutEl = document.getElementById("company-about-content");
      if (aboutEl && profile && profile.about) {
        aboutEl.innerHTML = formatProfileAbout(profile.about);
        preloadCompanyVoiceOverview(stock);
      }

      if (profile && profile.website) {
        const siteLinkEl = document.getElementById("company-official-website-link");
        if (siteLinkEl) {
          siteLinkEl.href = profile.website;
          siteLinkEl.style.display = "inline-flex";
        }
        const aboutSiteEl = document.getElementById("about-official-website-link");
        if (aboutSiteEl) {
          aboutSiteEl.href = profile.website;
          aboutSiteEl.style.display = "inline-flex";
        }
      }

      const activePeers = getUnifiedPeerStocks(stock);
      const activeTechPeers = activePeers.length > 0 ? window._stocks360TechPeers : undefined;

      const fundContainer = document.getElementById("company-fundamentals-container");
      if (fundContainer) {
        const activeQuote = activeExchangeView === "BSE" && bseQuoteSnapshot ? bseQuoteSnapshot : nseQuoteSnapshot;
        fundContainer.innerHTML = buildFundamentalsGridHtml(stock, activeQuote, activePeers);
      }

      const qvtContainer = document.getElementById("company-qvt-container");
      if (qvtContainer && stock.exchanges !== "BSE") {
        qvtContainer.innerHTML = buildQvtScoreSectionHtml(stock);
      }

      const techContainer = document.getElementById("company-technicals-container");
      if (techContainer) {
        techContainer.innerHTML = buildComprehensiveTechnicalsHtml(stock, false, activeTechPeers);
      }

      const qContainer = document.getElementById("company-quarterly-container");
      if (qContainer) qContainer.innerHTML = buildQuarterlyTableHtml(stock.quarterlyResults, false, stock.symbol, activePeers);

      const apContainer = document.getElementById("company-annual-pnl-container");
      if (apContainer) apContainer.innerHTML = buildAnnualPnlTableHtml(stock.annualPnl, false, stock.symbol, activePeers);

      const bContainer = document.getElementById("company-balancesheet-container");
      if (bContainer) bContainer.innerHTML = buildBalanceSheetTableHtml(stock.balanceSheet, false, stock.symbol, activePeers);

      const cContainer = document.getElementById("company-cashflow-container");
      if (cContainer) cContainer.innerHTML = buildCashFlowTableHtml(stock.cashFlows, false, stock.symbol, activePeers);
      const rContainer = document.getElementById("company-ratios-container");
      if (rContainer) rContainer.innerHTML = buildFinancialRatiosTableHtml(stock, false, activePeers);

      const shContainer = document.getElementById("company-shareholding-container");
      if (shContainer) shContainer.innerHTML = buildShareholdingHtml(stock.shareholding, false, stock.symbol, activePeers);

      refreshInstitutionalHoldingsModal(false);

      const peersTitle = document.getElementById("company-peers-title");
      if (peersTitle) {
        peersTitle.textContent = `Peer Comparison (${stock.industry || stock.sector || "Sector Peers"})`;
      }
      const peersContainer = document.getElementById("company-peers-container");
      if (peersContainer) peersContainer.innerHTML = buildStockPeerComparisonHtml(stock);

      wirePeerCompareHandlers(stockResult, stock);
      syncAllPeerComboControls(stockResult, getUnifiedSelectedPeers(stock));
    }

    // Load official verified profile shard (audited statements, balance sheet, cash flows, ratios, shareholding)
    if (!isBseOnly) loadVerifiedProfile(stock.symbol).then((verified) => {
      stock._profileLoaded = true;
      if (verified) {
        hydrateStockWithVerifiedProfile(stock, verified);
      }
      if (activeCompanyData && activeCompanyData.symbol === stock.symbol) {
        applyVerifiedProfileToView(verified || {});
      }
    });

    function applyExchangeQuote(exch, opts) {
      activeExchangeView = exch;
      const q = exch === "BSE" && bseQuoteSnapshot ? bseQuoteSnapshot : nseQuoteSnapshot;
      const badgeEl = document.getElementById("company-exchange-badge");
      const cmpEl = document.getElementById("company-hero-cmp");
      const pillEl = document.getElementById("company-hero-day-pill");
      const sessEl = document.getElementById("company-hero-session");
      const openEl = document.getElementById("pp-open");
      const highEl = document.getElementById("pp-high");
      const lowEl = document.getElementById("pp-low");
      const prevEl = document.getElementById("pp-prev-close");
      const h52El = document.getElementById("pp-high52");
      const l52El = document.getElementById("pp-low52");
      const delivVolEl = document.getElementById("pp-deliv-vol");
      const delivPctEl = document.getElementById("pp-deliv-pct");
      const fundContainer = document.getElementById("company-fundamentals-container");
      const statusEl = document.getElementById("exchange-switcher-status");
      const btnNse = document.getElementById("btn-exchange-nse");
      const btnBse = document.getElementById("btn-exchange-bse");
      const discEl = document.getElementById("price-delayed-disclaimer");

      if (badgeEl) {
        badgeEl.textContent = exch === "BSE"
          ? `BSE: ${(bseQuoteSnapshot && bseQuoteSnapshot.bseCode) || stock.bseCode || stock.symbol}`
          : `NSE: ${stock.symbol}`;
        badgeEl.style.background = exch === "BSE" ? "#2563eb" : "#10b981";
      }
      if (cmpEl) cmpEl.textContent = `₹ ${fmtPrice(q.cmp)}`;
      if (pillEl) {
        const gain = q.isGain;
        const dc = Math.abs(Number(q.dayChange) || 0).toFixed(2);
        const dcp = Math.abs(Number(q.dayChangePct) || 0).toFixed(2);
        pillEl.textContent = gain ? `+ ₹${dc} (+${dcp}%) Day Gain` : `- ₹${dc} (-${dcp}%) Day Loss`;
        pillEl.style.background = gain ? "#f0fdf4" : "#fef2f2";
        pillEl.style.color = gain ? "#16a34a" : "#dc2626";
        pillEl.style.borderColor = gain ? "#bbf7d0" : "#fecaca";
      }
      if (sessEl) sessEl.textContent = `(Session: ${q.lastUpdated || "Today, 3:30 PM IST"})`;
      if (openEl) openEl.textContent = `₹ ${fmtPrice(q.dayOpen)}`;
      if (highEl) highEl.textContent = `₹ ${fmtPrice(q.dayHigh)}`;
      if (lowEl) lowEl.textContent = `₹ ${fmtPrice(q.dayLow)}`;
      if (prevEl) prevEl.textContent = `₹ ${fmtPrice(q.prevClose)}`;
      if (h52El) h52El.textContent = `₹ ${fmtPrice(q.high52 || high52)}`;
      if (l52El) l52El.textContent = `₹ ${fmtPrice(q.low52 || low52)}`;
      if (delivVolEl) delivVolEl.textContent = typeof q.deliveryVolume === "number" && q.deliveryVolume > 0 ? q.deliveryVolume.toLocaleString("en-IN") : "--";
      if (delivPctEl && typeof q.deliveryPct === "number" && q.deliveryPct > 0 && typeof q.deliveryChangePct !== "number") {
        delivPctEl.textContent = Number(q.deliveryPct).toFixed(2) + "%";
      }
      const dvTodayVolEl = document.getElementById("dv-today-vol");
      const isDelayedLiveNow = Boolean(q && q._isDelayedLive && shouldUseDelayedQuotesToday());
      if (dvTodayVolEl && isDelayedLiveNow && typeof q.volume === "number" && q.volume > 0) {
        dvTodayVolEl.textContent = q.volume.toLocaleString("en-IN");
      }
      const ppOpenLblEl = document.getElementById("pp-open-label");
      const ppHighLblEl = document.getElementById("pp-high-label");
      const ppLowLblEl = document.getElementById("pp-low-label");
      const dvVolLblEl = document.getElementById("dv-vol-label");
      const dvDelivLblEl = document.getElementById("dv-deliv-label");
      const dvNoteEl = document.getElementById("dv-delayed-note");
      const freshNoteEl = document.getElementById("company-data-freshness-note");
      if (ppOpenLblEl) ppOpenLblEl.textContent = isDelayedLiveNow ? "Today's Open" : "Open";
      if (ppHighLblEl) ppHighLblEl.textContent = isDelayedLiveNow ? "Today's High" : "High";
      if (ppLowLblEl) ppLowLblEl.textContent = isDelayedLiveNow ? "Today's Low" : "Low";
      if (dvVolLblEl) dvVolLblEl.textContent = isDelayedLiveNow ? "Today's Volume (15m delayed)" : "Volume";
      if (dvDelivLblEl) dvDelivLblEl.textContent = isDelayedLiveNow ? "Last EOD Delivery %" : "Delivery %";
      if (dvNoteEl) {
        dvNoteEl.hidden = !isDelayedLiveNow;
        if (isDelayedLiveNow && typeof dvNoteEl.removeAttribute === "function") dvNoteEl.removeAttribute("hidden");
      }
      if (freshNoteEl) {
        freshNoteEl.textContent = isDelayedLiveNow
          ? "Note: Price & Volume are 15-minute delayed; Delivery %, Technicals, Fundamentals & Financials reflect the latest official EOD & exchange filings."
          : "All prices, delivery, technicals & filings reflect the latest official EOD session.";
      }
      if (fundContainer) {
        fundContainer.innerHTML = buildFundamentalsGridHtml(stock, Object.assign({ exchangeLabel: exch, high52, low52 }, q), getUnifiedPeerStocks(stock));
        wirePeerCompareHandlers(fundContainer, stock);
      }
      if (statusEl) statusEl.textContent = exch === "BSE" ? "Exchange: BSE" : "Exchange: NSE";
      if (discEl) {
        if (q && q._isDelayedLive && shouldUseDelayedQuotesToday()) {
          discEl.hidden = false;
          if (typeof discEl.removeAttribute === "function") discEl.removeAttribute("hidden");
        } else {
          discEl.hidden = true;
        }
      }

      if (btnNse) {
        const active = exch === "NSE";
        btnNse.setAttribute("aria-pressed", active ? "true" : "false");
        btnNse.style.background = active ? "#0f172a" : "#ffffff";
        btnNse.style.color = active ? "#ffffff" : "#334155";
        btnNse.style.borderColor = active ? "#0f172a" : "#cbd5e1";
      }
      if (btnBse) {
        const active = exch === "BSE";
        btnBse.setAttribute("aria-pressed", active ? "true" : "false");
        btnBse.style.background = active ? "#2563eb" : "#ffffff";
        btnBse.style.color = active ? "#ffffff" : "#334155";
        btnBse.style.borderColor = active ? "#2563eb" : "#cbd5e1";
      }

      if (!(opts && opts.skipRefresh) && shouldUseDelayedQuotesToday() && !(q && q._isDelayedLive)) {
        triggerDelayedRefresh(exch);
      } else if (typeof scheduleCompanyQuoteRefresh === "function") {
        scheduleCompanyQuoteRefresh();
      }
      if (typeof window._stocks360RefreshRangeHighLow === "function") {
        window._stocks360RefreshRangeHighLow(exch);
      }
    }

    const btnNseInit = document.getElementById("btn-exchange-nse");
    const btnBseInit = document.getElementById("btn-exchange-bse");
    if (btnNseInit) {
      btnNseInit.addEventListener("click", () => {
        if (stock.exchanges !== "BSE") applyExchangeQuote("NSE");
      });
    }
    if (btnBseInit) {
      btnBseInit.addEventListener("click", () => {
        if (bseQuoteSnapshot) applyExchangeQuote("BSE");
      });
    }

    loadBseQuote(stock.symbol).then((bse) => {
      if (!activeCompanyData || activeCompanyData.symbol !== stock.symbol) return;
      const btnBse = document.getElementById("btn-exchange-bse");
      if (bse && bse.cmp) {
        const nextBseSnapshot = {
          ...bse,
          high52: Math.max(high52 || 0, bse.dayHigh || 0),
          low52: low52 > 0 ? Math.min(low52, bse.dayLow || low52) : (bse.dayLow || 0)
        };
        if (delayedQuotes.BSE) {
          applyDelayedDataToSnapshot(nextBseSnapshot, delayedQuotes.BSE);
        }
        bseQuoteSnapshot = nextBseSnapshot;
        if (btnBse) {
          btnBse.disabled = false;
          btnBse.removeAttribute("title");
          btnBse.style.cursor = "pointer";
          btnBse.style.opacity = "1";
          btnBse.textContent = `BSE (${bse.bseCode})`;
        }
        const tvBseBtn = document.getElementById("tv-btn-open-bse");
        if (tvBseBtn) {
          const bseSym = bse.bseSymbol || bse.bseCode || stock.bseCode || stock.symbol;
          tvBseBtn.setAttribute("href", `https://www.tradingview.com/chart/?symbol=${encodeURIComponent("BSE:" + bseSym)}`);
          tvBseBtn.style.display = "inline-block";
        }
        if (activeExchangeView === "BSE") {
          applyExchangeQuote("BSE", { skipRefresh: Boolean(bseQuoteSnapshot._isDelayedLive) });
        }
      } else if (btnBse && stock.exchanges !== "BSE") {
        btnBse.disabled = true;
        btnBse.title = "Not listed on BSE";
        btnBse.style.cursor = "not-allowed";
        btnBse.style.opacity = "0.5";
        btnBse.textContent = "BSE (N/A)";
        const tvBseBtn = document.getElementById("tv-btn-open-bse");
        if (tvBseBtn) tvBseBtn.style.display = "none";
      }
    });

    // Render deep-linked Material Filing AI Summary if ?filing=<uid> is in URL
    if (pendingFilingUid) {
      const filingUidToLoad = pendingFilingUid;
      pendingFilingUid = "";
      const filingEl = document.getElementById("sec-filing-ai-summary");
      if (filingEl) {
        filingEl.style.display = "block";
        filingEl.innerHTML = `<div style="font-weight:700; color:#1e3a8a;">Loading AI Filing Summary...</div>`;
        setTimeout(() => filingEl.scrollIntoView({ behavior: "smooth", block: "start" }), 180);
        fetch(`https://stocks360-quotes.stocks360-app.workers.dev/api/filing-summary?uid=${encodeURIComponent(filingUidToLoad)}`)
          .then((r) => (r.ok ? r.json() : Promise.reject(new Error(`HTTP ${r.status}`))))
          .then((data) => {
            if (!activeCompanyData || activeCompanyData.symbol !== stock.symbol) return;
            const catLabels = {
              ORDER_WIN: "Order Win",
              ACQUISITION_MA: "Acquisition / M&A",
              RESULTS_EARNINGS: "Results / Earnings",
              CAPEX_EXPANSION: "Capex / Expansion",
              FUNDRAISE_CORP_ACTION: "Fundraise / Corp Action",
              LEADERSHIP_GOVERNANCE: "Leadership / Rating"
            };
            const catLabel = catLabels[data.category] || data.category || "Material Filing";
            const ctx = data.context || {};
            const metaParts = [
              ctx.marketCapCr ? `Market Cap: ₹${Number(ctx.marketCapCr).toLocaleString("en-IN")} Cr` : "",
              ctx.ttmSalesCr ? `TTM Revenue: ₹${Number(ctx.ttmSalesCr).toLocaleString("en-IN")} Cr` : "",
              ctx.pe ? `P/E: ${ctx.pe}x` : ""
            ].filter(Boolean);
            const bulletsHtml = (Array.isArray(data.bullets) ? data.bullets : [])
              .map((b) => `<li style="margin-bottom:6px;">${escapeHtml(String(b || "").replace(/^[•\-–]\s*/, ""))}</li>`)
              .join("");
            const parasHtml = String(data.fullSummary || "")
              .split(/\n+/)
              .map((p) => p.trim())
              .filter(Boolean)
              .map((p) => `<p style="margin:0 0 12px 0; color:#1e293b; line-height:1.65;">${escapeHtml(p)}</p>`)
              .join("");
            filingEl.innerHTML = `
              <div style="display:flex; flex-wrap:wrap; align-items:center; justify-content:space-between; gap:10px; margin-bottom:10px;">
                <div style="display:flex; flex-wrap:wrap; align-items:center; gap:8px;">
                  <span style="background:#dbeafe; color:#1e40af; font-weight:800; font-size:0.78rem; padding:4px 10px; border-radius:999px;">${escapeHtml(catLabel)}</span>
                  <span style="background:#f1f5f9; color:#0f172a; font-weight:700; font-size:0.78rem; padding:4px 10px; border-radius:999px;">Impact: ${escapeHtml(data.impact || "Medium")}</span>
                  ${data.announcedAt ? `<span style="color:#64748b; font-size:0.82rem; font-weight:600;">${escapeHtml(data.announcedAt)}</span>` : ""}
                </div>
                <div style="display:flex; gap:8px; flex-wrap:wrap;">
                  ${data.pdfUrl ? `<a href="${escapeHtml(data.pdfUrl)}" target="_blank" rel="noopener noreferrer" style="padding:6px 12px; border-radius:6px; background:#0f172a; color:#ffffff; font-weight:700; font-size:0.82rem; text-decoration:none;">Official PDF ↗</a>` : ""}
                  <button type="button" id="btn-copy-filing-summary" style="padding:6px 12px; border-radius:6px; border:1px solid #cbd5e1; background:#f8fafc; color:#0f172a; font-weight:700; font-size:0.82rem; cursor:pointer;">Copy Summary</button>
                </div>
              </div>
              <h4 style="margin:0 0 8px 0; font-size:1.08rem; color:#0f172a; font-weight:800;">${escapeHtml(data.headline || "")}</h4>
              ${metaParts.length ? `<div style="font-size:0.82rem; color:#475569; font-weight:600; margin-bottom:12px;">${escapeHtml(metaParts.join("  ·  "))}</div>` : ""}
              ${bulletsHtml ? `<ul style="margin:0 0 14px 18px; padding:0; color:#0f172a; font-size:0.92rem;">${bulletsHtml}</ul>` : ""}
              <div style="border-top:1px solid #e2e8f0; padding-top:12px;">${parasHtml}</div>
              <div style="font-size:0.76rem; color:#64748b; margin-top:6px;">AI summary generated from official exchange filing for educational &amp; research purposes only (not SEBI-registered investment advice).</div>
            `;
            const copyBtn = document.getElementById("btn-copy-filing-summary");
            if (copyBtn) {
              copyBtn.addEventListener("click", () => {
                const txt = [
                  `${data.company || stock.symbol} (${data.symbol || stock.symbol}) — ${catLabel}`,
                  data.headline || "",
                  ...(Array.isArray(data.bullets) ? data.bullets : []),
                  "",
                  data.fullSummary || ""
                ].filter(Boolean).join("\n");
                copyTextToClipboard(txt).then(() => {
                  copyBtn.textContent = "Copied!";
                  setTimeout(() => { copyBtn.textContent = "Copy Summary"; }, 1800);
                });
              });
            }
          })
          .catch(() => {
            filingEl.innerHTML = `<div style="color:#64748b; font-size:0.9rem;">Filing AI summary is unavailable or expired.</div>`;
          });
      }
    }

    // Load real NSE concall transcripts & investor presentations for this company
    if (!isBseOnly) loadCompanyConcalls(stock.symbol).then((concalls) => {
      if (!activeCompanyData || activeCompanyData.symbol !== stock.symbol) return;
      stock.concalls = concalls;
      const concallsEl = document.getElementById("company-concalls-container");
      if (!concallsEl) return;
      concallsEl.innerHTML = buildConcallsTableHtml(concalls, false, stock.symbol);

      const toggleOlderBtn = document.getElementById("btn-toggle-older-concalls");
      if (toggleOlderBtn) {
        toggleOlderBtn.addEventListener("click", () => {
          const expanded = toggleOlderBtn.getAttribute("aria-expanded") === "true";
          const nextExpanded = !expanded;
          toggleOlderBtn.setAttribute("aria-expanded", String(nextExpanded));
          concallsEl.querySelectorAll('tr[data-concall-extra="true"]').forEach((row) => {
            row.hidden = !nextExpanded;
            if (!nextExpanded) {
              const idx = row.getAttribute("data-concall-idx");
              const sRow = concallsEl.querySelector(`tr[data-concall-summary-row="${idx}"]`);
              const sBtn = concallsEl.querySelector(`.concall-summary-toggle[data-idx="${idx}"]`);
              if (sRow) sRow.hidden = true;
              if (sBtn) sBtn.setAttribute("aria-expanded", "false");
            }
          });
          toggleOlderBtn.textContent = nextExpanded
            ? "Show latest 4 quarters"
            : `Show all ${concalls.length} quarters (${concalls.length - 4} older)`;
        });
      }

      concallsEl.querySelectorAll(".concall-summary-toggle").forEach((btn) => {
        btn.addEventListener("click", () => {
          const idx = btn.getAttribute("data-idx");
          const sRow = concallsEl.querySelector(`tr[data-concall-summary-row="${idx}"]`);
          const bodyEl = concallsEl.querySelector(`.concall-summary-body[data-idx="${idx}"]`);
          if (!sRow || !bodyEl) return;
          const isOpen = btn.getAttribute("aria-expanded") === "true";
          const nextOpen = !isOpen;
          btn.setAttribute("aria-expanded", String(nextOpen));
          sRow.hidden = !nextOpen;
          btn.textContent = nextOpen ? "Hide AI Summary" : "AI Summary";
          if (nextOpen && !bodyEl.dataset.loaded && !bodyEl.dataset.loading) {
            const item = concalls[Number(idx)];
            bodyEl.dataset.loading = "1";
            bodyEl.innerHTML = `<span style="color:#475569;">Summarizing ${escapeHtml((item && item.quarter) || "concall")} official PDF...</span>`;
            fetchConcallSummary(stock, item)
              .then((summary) => {
                if (!activeCompanyData || activeCompanyData.symbol !== stock.symbol) return;
                bodyEl.dataset.loaded = "1";
                delete bodyEl.dataset.loading;
                bodyEl.innerHTML = renderConcallSummaryHtml(summary);
                bindConcallSummaryActions(bodyEl, summary, {
                  symbol: stock.symbol,
                  quarter: (item && item.quarter) || "Latest",
                  date: (item && item.date) || "",
                  stock,
                  item
                });
              })
              .catch((err) => {
                delete bodyEl.dataset.loading;
                const pdfHref = (item && (item.transcriptUrl || item.presentationUrl)) || "";
                const fallbackLink = pdfHref
                  ? ` <a href="${escapeHtml(pdfHref)}" target="_blank" rel="noopener noreferrer" style="color:#1d4ed8; font-weight:600;">Open Official PDF</a>`
                  : "";
                bodyEl.innerHTML = `<span style="color:#b45309;">Could not generate AI summary right now (${escapeHtml((err && err.message) || "unavailable")}).${fallbackLink}</span>`;
              });
          }
        });
      });
      concallsEl.querySelectorAll(".concall-listen-btn").forEach((btn) => {
        btn.addEventListener("click", () => {
          const idx = Number(btn.getAttribute("data-idx"));
          const item = concalls[idx];
          if (item) playConcallSummaryVoice(stock, item, btn);
        });
      });

      const heroConcallBtn = document.getElementById("btn-read-latest-concall");
      const heroWatchBtn = document.getElementById("btn-company-watchlist");
      if (heroWatchBtn) {
        const syncWatchBtn = () => {
          const watched = typeof StocksAuth !== "undefined" && typeof StocksAuth.isStockWatched === "function" && StocksAuth.isStockWatched(stock.symbol);
          heroWatchBtn.setAttribute("aria-pressed", watched ? "true" : "false");
          heroWatchBtn.textContent = watched ? "Watching (In Watchlist)" : "+ Add to Watchlist";
          heroWatchBtn.style.background = watched ? "#eff6ff" : "#f8fafc";
          heroWatchBtn.style.color = watched ? "#1d4ed8" : "#0f172a";
          heroWatchBtn.style.borderColor = watched ? "#93c5fd" : "#cbd5e1";
        };
        syncWatchBtn();
        heroWatchBtn.addEventListener("click", () => {
          if (typeof StocksAuth !== "undefined" && typeof StocksAuth.toggleStockWatchlist === "function") {
            StocksAuth.toggleStockWatchlist(stock);
            syncWatchBtn();
          }
        });
        window.addEventListener("stocks360:watchlist", syncWatchBtn);
      }
      const concallModal = document.getElementById("company-concall-summary-modal");

      function closeConcallSummaryModal(restoreFocus) {
        if (concallModal) {
          concallModal.hidden = true;
          if (typeof concallModal.setAttribute === "function") concallModal.setAttribute("hidden", "");
        }
        if (heroConcallBtn) {
          heroConcallBtn.setAttribute("aria-expanded", "false");
          if (restoreFocus && typeof heroConcallBtn.focus === "function") heroConcallBtn.focus();
        }
      }

      if (concallModal) {
        concallModal.hidden = true;
        if (typeof concallModal.setAttribute === "function") concallModal.setAttribute("hidden", "");
        concallModal.addEventListener("click", (e) => {
          if (e.target === concallModal) closeConcallSummaryModal(true);
        });
      }

      if (heroConcallBtn && Array.isArray(concalls) && concalls.length > 0) {
        const latestItem = concalls[0];
        const quarterLabel = latestItem.quarter || "Latest";
        const latestLabel = `Read Latest Concall AI Summary (${quarterLabel})`;
        heroConcallBtn.textContent = latestLabel;
        heroConcallBtn.hidden = false;

        // Background prefetch latest concall summary so opening the modal is instant
        if (latestItem.transcriptUrl || latestItem.presentationUrl) {
          fetchConcallSummary(stock, latestItem).catch(() => {});
        }

        heroConcallBtn.onclick = () => {
          if (!concallModal) return;
          concallModal.hidden = false;
          if (typeof concallModal.removeAttribute === "function") concallModal.removeAttribute("hidden");
          heroConcallBtn.setAttribute("aria-expanded", "true");

          const pdfHref = latestItem.transcriptUrl || latestItem.presentationUrl || "";
          const renderModalShell = (bodyHtml) => {
            concallModal.innerHTML = `
              <div class="stocks360-modal-dialog" role="document" style="max-width:680px;">
                <div style="display:flex; align-items:center; justify-content:space-between; gap:12px; margin-bottom:14px; padding-bottom:10px; border-bottom:1px solid #e2e8f0;">
                  <div>
                    <h3 id="concall-summary-modal-heading" style="margin:0; font-size:1.1rem; color:#0f172a;">${escapeHtml(stock.symbol)} &middot; ${escapeHtml(quarterLabel)} Concall AI Summary</h3>
                    <div style="font-size:0.8rem; color:#64748b; margin-top:2px;">${escapeHtml(latestItem.date || "")}${latestItem.headline ? " &mdash; " + escapeHtml(latestItem.headline) : ""}</div>
                  </div>
                  <button type="button" id="btn-close-concall-summary-modal" aria-label="Close Concall Summary" style="background:#f1f5f9; border:1px solid #cbd5e1; color:#334155; border-radius:8px; padding:6px 12px; font-weight:700; cursor:pointer;">Close</button>
                </div>
                <div style="font-size:0.9rem; color:#334155; line-height:1.55;">${bodyHtml}</div>
                ${pdfHref ? `<div style="display:flex; flex-wrap:wrap; align-items:center; justify-content:flex-end; gap:10px; margin-top:16px; padding-top:12px; border-top:1px solid #e2e8f0;"><a href="${escapeHtml(pdfHref)}" target="_blank" rel="noopener noreferrer" style="color:#1d4ed8; font-weight:700; font-size:0.86rem; text-decoration:none;">Open Official PDF &rarr;</a></div>` : ""}
              </div>
            `;
            const closeBtn = document.getElementById("btn-close-concall-summary-modal");
            if (closeBtn) {
              closeBtn.addEventListener("click", (ev) => {
                ev.preventDefault();
                closeConcallSummaryModal(true);
              });
              closeBtn.focus();
            }
          };

          renderModalShell(`<div style="padding:14px 16px; background:#f8fafc; border:1px solid #e2e8f0; border-radius:8px; color:#475569;">Generating AI summary for ${escapeHtml(quarterLabel)}...</div>`);

          fetchConcallSummary(stock, latestItem)
            .then((summary) => {
              if (!concallModal.hidden) {
                renderModalShell(renderConcallSummaryHtml(summary));
                bindConcallSummaryActions(concallModal, summary, {
                  symbol: stock.symbol,
                  quarter: quarterLabel,
                  date: latestItem.date || "",
                  stock,
                  item: latestItem
                });
              }
            })
            .catch((err) => {
              if (!concallModal.hidden) {
                const fallbackLink = pdfHref ? ` <a href="${escapeHtml(pdfHref)}" target="_blank" rel="noopener noreferrer" style="color:#1d4ed8; font-weight:600;">Open Official PDF</a>` : "";
                renderModalShell(`<span style="color:#b45309;">Could not generate AI summary right now (${escapeHtml((err && err.message) || "unavailable")}).${fallbackLink}</span>`);
              }
            });
        };
      }
    });

    // Load real NSE announcements for this company (free, refreshed daily by the sync script)
    if (!isBseOnly) loadCompanyNews(stock.symbol).then((items) => {
      if (!activeCompanyData || activeCompanyData.symbol !== stock.symbol) return;
      const listEl = document.getElementById("company-news-list");
      if (listEl && (items.length > 0 || !initialNews)) {
        listEl.innerHTML = renderNewsItems(items.map((n) => Object.assign({ source: "NSE Filing" }, n)), stock);
      }
      const crEl = document.getElementById("company-credit-ratings-container");
      if (crEl) {
        crEl.innerHTML = buildCreditRatingsTableHtml(items || [], false);
      }

      // Automatically detect if the company has published an official Annual Report PDF in NSE filings
      const arItem = (items || []).find((it) => {
        if (!it || !it.link || !/^https:\/\//i.test(it.link)) return false;
        const combined = `${it.category || ""} ${it.headline || ""}`;
        return /annual\s*report|integrated\s*report|business\s*responsibility.*sustainability\s*report/i.test(combined);
      });
      if (arItem && arItem.link) {
        stock.latestAnnualReportUrl = arItem.link;
        const headerArBtn = document.getElementById("btn-annual-report-header");
        if (headerArBtn) {
          headerArBtn.href = arItem.link;
          headerArBtn.textContent = `Latest Annual Report PDF (${arItem.date || "NSE"})`;
        }
        const aboutArBtn = document.getElementById("btn-annual-report-about");
        if (aboutArBtn) {
          aboutArBtn.href = arItem.link;
          aboutArBtn.textContent = `Latest Annual Report PDF (${stock.symbol} - ${arItem.date || "NSE"})`;
        }
      }
    });


    function closeInstitutionalHoldingsModal(restoreFocus) {
      const modal = document.getElementById("company-institutional-holdings-modal");
      const link = document.getElementById("link-see-institutional-holdings");
      if (modal) {
        modal.hidden = true;
        if (typeof modal.setAttribute === "function") modal.setAttribute("hidden", "");
      }
      if (link) {
        link.setAttribute("aria-expanded", "false");
        if (restoreFocus && typeof link.focus === "function") link.focus();
      }
    }

    function refreshInstitutionalHoldingsModal(forceRender) {
      const modal = document.getElementById("company-institutional-holdings-modal");
      if (!modal) return;
      if (!forceRender && modal.hidden) return;
      modal.innerHTML = buildInstitutionalHoldingsModalHtml(stock, !isBseOnly && !stock._profileLoaded);
      const closeBtn = document.getElementById("btn-close-institutional-holdings");
      if (closeBtn) {
        closeBtn.addEventListener("click", (e) => {
          e.preventDefault();
          closeInstitutionalHoldingsModal(true);
        });
      }
    }

    const instModalInit = document.getElementById("company-institutional-holdings-modal");
    if (instModalInit) {
      instModalInit.hidden = true;
      if (typeof instModalInit.setAttribute === "function") instModalInit.setAttribute("hidden", "");
      instModalInit.addEventListener("click", (e) => {
        if (e.target === instModalInit) {
          closeInstitutionalHoldingsModal(true);
        }
      });
    }

    const instHoldingsLink = document.getElementById("link-see-institutional-holdings");
    if (instHoldingsLink) {
      instHoldingsLink.addEventListener("click", (e) => {
        e.preventDefault();
        const modal = document.getElementById("company-institutional-holdings-modal");
        if (!modal) return;
        const isClosed = Boolean(modal.hidden || (typeof modal.hasAttribute === "function" && modal.hasAttribute("hidden")));
        if (!isClosed) {
          closeInstitutionalHoldingsModal(false);
          return;
        }
        modal.hidden = false;
        if (typeof modal.removeAttribute === "function") modal.removeAttribute("hidden");
        instHoldingsLink.setAttribute("aria-expanded", "true");
        refreshInstitutionalHoldingsModal(true);
        const modalHeading = document.getElementById("institutional-holdings-modal-heading");
        if (modalHeading && typeof modalHeading.focus === "function") {
          modalHeading.focus();
        }
        if (typeof window.speakText === "function" && typeof localStorage !== "undefined" && localStorage.getItem("stocks360_special_a11y") === "true") {
          window.speakText(`Showing institutional holdings in ${stock.name}. Press Escape to close.`, true);
        }
      });
    }

    // Connect Dedicated "Go Back to Home & Stock Search" Button
    const backHomeBtn = document.getElementById("btn-back-to-home-search");
    if (backHomeBtn) {
      backHomeBtn.addEventListener("click", (e) => {
        e.preventDefault();
        closeCompanyAnalysis();
      });
    }

    // Connect Audio Readout for About the Company
    const listenBtn = document.getElementById("btn-listen-company");
    if (listenBtn) {
      const narration = typeof getAboutCompanyNarration === "function" ? getAboutCompanyNarration(stock) : "";
      if (narration && typeof StocksAudioEngine !== "undefined" && typeof StocksAudioEngine.mountInlinePlayer === "function") {
        StocksAudioEngine.mountInlinePlayer(
          listenBtn,
          { id: "company-overview-" + (stock.symbol || stock.bseCode || "stock"), title: "", content: narration },
          { idPrefix: "company-overview-inline", insertAfterEl: document.getElementById("company-data-freshness-note") || listenBtn.parentElement }
        );
      } else {
        listenBtn.addEventListener("click", (e) => {
          e.preventDefault();
          e.stopPropagation();
          toggleCompanyVoiceOverview(stock);
        });
      }
    }

    initRangeHighLowSection(stock, () => activeExchangeView);
    // Connect WAI-ARIA Accessible Tabbed UI
    (function initCompanyTabs() {
      const tabNav = document.getElementById("company-section-tabs");
      if (!tabNav || typeof tabNav.querySelectorAll !== "function") return;
      const tabTrack = tabNav.querySelector ? tabNav.querySelector(".company-tabs-track") : null;
      const tabBtns = Array.prototype.slice.call(tabNav.querySelectorAll('.company-tab-btn[role="tab"]'));
      if (tabBtns.length === 0) return;

      const validKeys = new Set(tabBtns.map((b) => b.getAttribute("data-tab")));

      function activateTab(tabKey, options) {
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

        // Keep active tab scrolled horizontally into view on mobile screens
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
          if (key) activateTab(key, { moveFocus: false, updateHash: true });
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
            if (key) activateTab(key, { moveFocus: false, updateHash: true });
            return;
          }

          if (nextIdx >= 0 && tabBtns[nextIdx]) {
            e.preventDefault();
            const nextKey = tabBtns[nextIdx].getAttribute("data-tab");
            if (nextKey) activateTab(nextKey, { moveFocus: true, updateHash: true });
          }
        });
      });

      // Restore tab from URL hash if present (supports #financials or legacy #sec-financials)
      let initialTab = "overview";
      if (typeof window !== "undefined" && window.location && window.location.hash) {
        const rawHash = decodeURIComponent(window.location.hash.replace(/^#/, "")).replace(/^sec-/, "").toLowerCase();
        const hashAlias = rawHash === "technicals-group" ? "technicals" : rawHash;
        if (validKeys.has(hashAlias)) {
          initialTab = hashAlias;
        }
      }
      activateTab(initialTab, { moveFocus: false, updateHash: false });
    })();

    warmUpLocalVoice();
    triggerDelayedRefresh(activeExchangeView);

    // Auto-refresh this stock's 15-min delayed quote in place aligned to its exact Worker cache expiry (q.timestamp + 15m)
    (function startCompanyDelayedAutoRefresh() {
      const STOCK_REFRESH_MS = 15 * 60 * 1000;
      let timerId = null;

      function isDelayedAutoRefreshWindowIST() {
        try {
          const parts = new Intl.DateTimeFormat("en-US", {
            timeZone: "Asia/Kolkata",
            weekday: "short",
            hour: "2-digit",
            minute: "2-digit",
            hour12: false,
            hourCycle: "h23"
          }).formatToParts(new Date());
          const getVal = (type) => {
            const p = parts.find((x) => x.type === type);
            return p ? p.value : "";
          };
          const wd = getVal("weekday");
          if (wd === "Sat" || wd === "Sun") return false;
          const hr = parseInt(getVal("hour"), 10);
          const min = parseInt(getVal("minute"), 10);
          if (!Number.isFinite(hr) || !Number.isFinite(min)) return false;
          const totalMins = (hr === 24 ? 0 : hr) * 60 + min;
          return totalMins >= 555 && totalMins <= 945 && !isEodSyncedForToday();
        } catch (_) {
          return false;
        }
      }

      function scheduleNext() {
        if (timerId) {
          clearTimeout(timerId);
          timerId = null;
        }
        if (!activeCompanyData || activeCompanyData.symbol !== stock.symbol || !stockResult || stockResult.hidden) return;
        if (!isDelayedAutoRefreshWindowIST()) return;

        const now = Date.now();
        const activeQuoteTs = quoteTimestamps[activeExchangeView] || 0;
        let delay;
        if (activeQuoteTs > 0) {
          const expiresAt = activeQuoteTs + STOCK_REFRESH_MS;
          // If quote expires in the future (e.g. fetched 2:31 PM, visited 2:41 PM -> expires 2:46 PM),
          // fire 2s after expiry (2:46:02 PM). If already past expiry due to slight clock skew, retry in 5s.
          delay = expiresAt > now ? (expiresAt - now + 2000) : 5000;
        } else {
          delay = STOCK_REFRESH_MS;
        }

        timerId = setTimeout(function () {
          if (!activeCompanyData || activeCompanyData.symbol !== stock.symbol || !stockResult || stockResult.hidden) return;
          if (isDelayedAutoRefreshWindowIST()) {
            triggerDelayedRefresh(activeExchangeView);
          }
        }, delay);
      }

      scheduleCompanyQuoteRefresh = scheduleNext;

      function onVisibilityChange() {
        if (document.hidden) return;
        if (!activeCompanyData || activeCompanyData.symbol !== stock.symbol || !stockResult || stockResult.hidden) return;
        const activeQuoteTs = quoteTimestamps[activeExchangeView] || 0;
        if ((activeQuoteTs === 0 || Date.now() - activeQuoteTs >= STOCK_REFRESH_MS) && shouldUseDelayedQuotesToday()) {
          triggerDelayedRefresh(activeExchangeView);
        } else {
          scheduleNext();
        }
      }

      if (typeof document !== "undefined" && typeof document.addEventListener === "function") {
        document.addEventListener("visibilitychange", onVisibilityChange);
      }
      scheduleNext();

      cleanupCompanyDelayedAutoRefresh = function () {
        scheduleCompanyQuoteRefresh = null;
        if (timerId) {
          clearTimeout(timerId);
          timerId = null;
        }
        if (typeof document !== "undefined" && typeof document.removeEventListener === "function") {
          document.removeEventListener("visibilitychange", onVisibilityChange);
        }
      };
    })();

    if (shouldScroll) {
      const headingEl = document.getElementById("company-view-title") || stockResult;
      const scrollFn = () => {
        if (headingEl && typeof headingEl.scrollIntoView === "function") {
          headingEl.scrollIntoView({ behavior: "smooth", block: "start" });
        }
        if (headingEl && typeof headingEl.focus === "function") {
          try {
            headingEl.focus({ preventScroll: true });
          } catch (_) {
            headingEl.focus();
          }
        }
      };
      if (typeof requestAnimationFrame === "function") {
        requestAnimationFrame(scrollFn);
      } else {
        scrollFn();
      }
    }
  }

  // ---------------- DEDICATED LOW-LATENCY SPEECH SYNTHESIS ENGINE ----------------
  let cachedLocalEnVoice = null;
  function warmUpLocalVoice() {
    if (!("speechSynthesis" in window)) return null;
    try {
      const voices = window.speechSynthesis.getVoices() || [];
      if (voices.length > 0) {
        cachedLocalEnVoice =
          voices.find((v) => v.localService && /en[-_](IN|GB|US)/i.test(v.lang)) ||
          voices.find((v) => v.localService && /^en/i.test(v.lang)) ||
          voices.find((v) => /^en/i.test(v.lang)) ||
          voices[0];
      }
    } catch (_) {}
    return cachedLocalEnVoice;
  }
  if (typeof window !== "undefined" && "speechSynthesis" in window) {
    warmUpLocalVoice();
    if (typeof window.speechSynthesis.addEventListener === "function") {
      window.speechSynthesis.addEventListener("voiceschanged", warmUpLocalVoice);
    }
  }

  function splitNarrationSentences(text) {
    const raw = String(text || "").replace(/\s+/g, " ").trim();
    if (!raw) return [];
    const parts = raw.match(/[^.!?]+[.!?]+(?:\s+|$)|[^.!?]+$/g) || [raw];
    const chunks = [];
    for (let i = 0; i < parts.length; i++) {
      const p = parts[i].trim();
      if (!p) continue;
      // Keep the very first chunk short (<= 120 chars) for sub-50ms start across all mobile & desktop devices
      if (chunks.length === 0 && p.length > 120) {
        const subParts = p.match(/[^,;]+[,;]?(?:\s+|$)/g) || [p];
        let firstBuf = "";
        for (let j = 0; j < subParts.length; j++) {
          const sp = subParts[j].trim();
          if (!sp) continue;
          if (!firstBuf || (chunks.length > 0 && firstBuf.length + sp.length <= 155)) {
            firstBuf = firstBuf ? firstBuf + " " + sp : sp;
          } else {
            chunks.push(firstBuf);
            firstBuf = sp;
          }
        }
        if (firstBuf) chunks.push(firstBuf);
      } else if (chunks.length > 1 && chunks[chunks.length - 1].length + p.length < 155) {
        chunks[chunks.length - 1] += " " + p;
      } else {
        chunks.push(p);
      }
    }
    return chunks;
  }

  function clearSpeechKeepAlive() {
    if (window._stocks360SpeechKeepAliveId) {
      clearInterval(window._stocks360SpeechKeepAliveId);
      window._stocks360SpeechKeepAliveId = null;
    }
  }

  function resetListenButtonUI() {
    clearSpeechKeepAlive();
    const listenBtn = document.getElementById("btn-listen-company");
    if (listenBtn) {
      listenBtn.textContent = "Listen to About the Company";
      listenBtn.setAttribute("aria-pressed", "false");
      listenBtn.setAttribute("aria-busy", "false");
      listenBtn.style.background = "";
      listenBtn.style.color = "";
    }
    window._stocks360IsSpeakingCompany = false;
    window._stocks360SpeechUtterance = null;
    window._stocks360SpeechSessionId = (window._stocks360SpeechSessionId || 0) + 1;
  }

  function resetConcallListenButtonsUI() {
    const heroBtn = document.getElementById("btn-listen-latest-concall");
    if (heroBtn) {
      heroBtn.textContent = heroBtn.dataset.restLabel || "Listen to Latest Concall Summary";
      heroBtn.setAttribute("aria-pressed", "false");
      heroBtn.setAttribute("aria-busy", "false");
      heroBtn.style.background = "#f0f9ff";
      heroBtn.style.color = "#0369a1";
      heroBtn.style.borderColor = "#bae6fd";
    }
    document.querySelectorAll(".concall-listen-btn").forEach((b) => {
      b.textContent = "Listen";
      b.setAttribute("aria-pressed", "false");
      b.setAttribute("aria-busy", "false");
      b.style.background = "#f0f9ff";
      b.style.color = "#0369a1";
      b.style.borderColor = "#bae6fd";
    });
    window._stocks360ActiveConcallBtn = null;
  }

  function playConcallSummaryVoice(stock, item, triggerBtn) {
    const wasActive = triggerBtn && window._stocks360ActiveConcallBtn === triggerBtn && triggerBtn.getAttribute("aria-pressed") === "true";
    stopCompanyVoiceOverview();
    if (wasActive) return;

    window._stocks360SpeechSessionId = (window._stocks360SpeechSessionId || 0) + 1;
    const sessionId = window._stocks360SpeechSessionId;
    window._stocks360ActiveConcallBtn = triggerBtn;

    function setConcallPlayingUI() {
      if (triggerBtn) {
        triggerBtn.textContent = "Stop Concall Audio";
        triggerBtn.setAttribute("aria-pressed", "true");
        triggerBtn.setAttribute("aria-busy", "false");
        triggerBtn.style.background = "#dc2626";
        triggerBtn.style.color = "#ffffff";
        triggerBtn.style.borderColor = "#dc2626";
      }
    }

    function showAudioUnavailable() {
      resetConcallListenButtonsUI();
      if (triggerBtn) {
        const orig = triggerBtn.dataset.restLabel || "Listen";
        triggerBtn.textContent = "Audio Unavailable";
        setTimeout(() => {
          if (triggerBtn.textContent === "Audio Unavailable") triggerBtn.textContent = orig;
        }, 2500);
      }
    }

    if (triggerBtn) {
      if (!triggerBtn.dataset.restLabel) triggerBtn.dataset.restLabel = triggerBtn.textContent;
      triggerBtn.textContent = "Summarizing...";
      triggerBtn.setAttribute("aria-busy", "true");
    }

    fetchConcallSummary(stock, item)
      .then((summary) => {
        if (window._stocks360SpeechSessionId !== sessionId) return;
        const spoken = String((summary && summary.spokenScript) || "").trim().slice(0, 4500);
        if (!spoken) throw new Error("Empty concall audio script");

        window._stocks360IsSpeakingCompany = true;
        const started = playBrowserSpeechFallback(spoken, sessionId, {
          onStart: setConcallPlayingUI,
          onEnd: () => {
            if (window._stocks360SpeechSessionId === sessionId) stopCompanyVoiceOverview();
          }
        });
        if (!started) showAudioUnavailable();
      })
      .catch((err) => {
        if (window._stocks360SpeechSessionId !== sessionId) return;
        console.warn("Concall summary error:", err);
        showAudioUnavailable();
      });
  }

  function stopCompanyVoiceOverview() {
    if (window._stocks360CompanyAudioEl) {
      try {
        window._stocks360CompanyAudioEl.pause();
        window._stocks360CompanyAudioEl.removeAttribute("src");
        window._stocks360CompanyAudioEl.load();
      } catch (_) {}
      window._stocks360CompanyAudioEl = null;
    }
    if (typeof StocksAudioEngine !== "undefined" && typeof StocksAudioEngine.stopSimpleSpeech === "function") {
      StocksAudioEngine.stopSimpleSpeech();
    }
    if ("speechSynthesis" in window) {
      try { window.speechSynthesis.cancel(); } catch (_) {}
    }
    resetListenButtonUI();
    resetConcallListenButtonsUI();
  }

  function setListenButtonPlayingUI() {
    const listenBtn = document.getElementById("btn-listen-company");
    if (listenBtn) {
      listenBtn.textContent = "Stop Listening";
      listenBtn.setAttribute("aria-pressed", "true");
      listenBtn.setAttribute("aria-busy", "false");
      listenBtn.style.background = "#dc2626";
      listenBtn.style.color = "#ffffff";
    }
  }

  function getAboutCompanyNarration(stock) {
    const aboutEl = document.getElementById("company-about-content");
    let text = "";
    if (aboutEl) {
      text = (aboutEl.innerText || aboutEl.textContent || "").trim();
    }
    if (!text && stock.about) {
      text = String(stock.about)
        .replace(/<[^>]*>/g, " ")
        .replace(/\s+/g, " ")
        .trim();
    }
    if (!text) {
      text = `${stock.name} is a leading enterprise in the ${stock.sector || "Indian Equity"} sector in India, listed on the National Stock Exchange under symbol ${stock.symbol}.`;
    }
    return text;
  }

  function playBrowserSpeechFallback(narration, sessionId, callbacks) {
    const onStart = (callbacks && callbacks.onStart) || setListenButtonPlayingUI;
    const onEnd = (callbacks && callbacks.onEnd) || resetListenButtonUI;
    if (typeof StocksAudioEngine !== "undefined" && typeof StocksAudioEngine.speakTextNatural === "function") {
      return StocksAudioEngine.speakTextNatural(narration, {
        lang: "en-IN",
        rate: 0.98,
        onStart: function () {
          if (window._stocks360IsSpeakingCompany && window._stocks360SpeechSessionId === sessionId) {
            onStart();
          }
        },
        onEnd: function () {
          if (window._stocks360SpeechSessionId === sessionId) {
            onEnd();
          }
        },
        onError: function () {
          if (window._stocks360SpeechSessionId === sessionId) {
            onEnd();
          }
        }
      });
    }
    const chunks = splitNarrationSentences(narration);
    if (chunks.length === 0 || !("speechSynthesis" in window) || typeof SpeechSynthesisUtterance === "undefined") {
      onEnd();
      return false;
    }

    onStart();
    try {
      if (window.speechSynthesis.speaking || window.speechSynthesis.pending) {
        window.speechSynthesis.cancel();
      }
      if (window.speechSynthesis.paused) {
        window.speechSynthesis.resume();
      }

      const voice = cachedLocalEnVoice || warmUpLocalVoice();

      function speakChunk(idx) {
        if (!window._stocks360IsSpeakingCompany || window._stocks360SpeechSessionId !== sessionId) return;
        if (idx >= chunks.length) {
          onEnd();
          return;
        }
        const utterance = new SpeechSynthesisUtterance(chunks[idx]);
        utterance.rate = 0.98;
        utterance.volume = 1.0;
        utterance.pitch = 1.0;
        if (voice) {
          utterance.voice = voice;
          utterance.lang = voice.lang;
        } else {
          utterance.lang = "en-US";
        }

        window._stocks360SpeechUtterance = utterance;
        utterance.onend = function () {
          if (!window._stocks360IsSpeakingCompany || window._stocks360SpeechSessionId !== sessionId) return;
          speakChunk(idx + 1);
        };
        utterance.onerror = function (err) {
          if (err && (err.error === "interrupted" || err.error === "canceled")) return;
          onEnd();
        };

        window.speechSynthesis.speak(utterance);
      }

      speakChunk(0);

      setTimeout(() => {
        if (window._stocks360IsSpeakingCompany && window._stocks360SpeechSessionId === sessionId && window.speechSynthesis.paused) {
          try { window.speechSynthesis.resume(); } catch (_) {}
        }
      }, 120);
      return true;
    } catch (e) {
      console.warn("Speech synthesis error:", e);
      onEnd();
      return false;
    }
  }

  const TTS_ENDPOINT = "https://stocks360-quotes.stocks360-app.workers.dev/api/tts";
  const TTS_VOICE = "en-IN-Wavenet-B";
  const TTS_RATE = 0.98;
  const SILENT_UNLOCK_WAV = "data:audio/wav;base64,UklGRigAAABXQVZFZm10IBIAAAABAAEARKwAAIhYAQACABAAAABkYXRhAgAAAAEA";

  function fetchTtsBlobWithRetry(trimmedText, attempt) {
    const controller = typeof AbortController !== "undefined" ? new AbortController() : null;
    const timeoutId = controller ? setTimeout(() => controller.abort(), 3500) : null;
    const reqOpts = controller ? { signal: controller.signal } : {};
    const req = trimmedText.length <= 1600
      ? fetch(`${TTS_ENDPOINT}?voice=${encodeURIComponent(TTS_VOICE)}&rate=${TTS_RATE}&text=${encodeURIComponent(trimmedText)}`, reqOpts)
      : fetch(TTS_ENDPOINT, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ text: trimmedText, voice: TTS_VOICE, speakingRate: TTS_RATE }),
          ...reqOpts
        });
    return req.then((res) => {
      if (timeoutId) clearTimeout(timeoutId);
      if (!res.ok) {
        const err = new Error("TTS HTTP " + res.status);
        err.status = res.status;
        if ((res.status >= 400 && res.status < 500) || res.status === 502) err.noRetry = true;
        throw err;
      }
      return res.blob();
    }).catch((err) => {
      if (timeoutId) clearTimeout(timeoutId);
      if (err && err.name === "AbortError") err.noRetry = true;
      if (attempt < 1 && !(err && err.noRetry)) {
        return new Promise((resolve) => setTimeout(resolve, 250)).then(() => fetchTtsBlobWithRetry(trimmedText, attempt + 1));
      }
      throw err;
    });
  }

  function getTtsBlobEntry(trimmedText) {
    if (!window._stocks360TtsCache) {
      window._stocks360TtsCache = new Map();
    }
    if (!window._stocks360FailedTtsKeys) {
      window._stocks360FailedTtsKeys = new Set();
    }
    const cacheKey = `${TTS_VOICE}|${TTS_RATE}|${trimmedText}`;
    if (window._stocks360FailedTtsKeys.has(cacheKey)) {
      return { blobUrl: null, promise: Promise.reject(new Error("TTS previously failed in session")) };
    }
    let entry = window._stocks360TtsCache.get(cacheKey);
    if (entry) return entry;

    const reqPromise = fetchTtsBlobWithRetry(trimmedText, 0)
      .then((blob) => {
        const blobUrl = URL.createObjectURL(blob);
        entry.blobUrl = blobUrl;
        return blobUrl;
      })
      .catch((err) => {
        window._stocks360TtsCache.delete(cacheKey);
        if (err && err.noRetry) window._stocks360FailedTtsKeys.add(cacheKey);
        throw err;
      });

    entry = { blobUrl: null, promise: reqPromise };
    window._stocks360TtsCache.set(cacheKey, entry);
    return entry;
  }

  function preloadCompanyVoiceOverview() {
    try {
      warmUpLocalVoice();
    } catch (_) {}
  }

  function playCloudNeuralVoice(narration, sessionId) {
    const trimmed = String(narration || "").trim().slice(0, 4500);
    if (!trimmed) {
      resetListenButtonUI();
      return;
    }

    let fallbackTriggered = false;
    let loadWatchdogId = null;
    function clearLoadWatchdog() {
      if (loadWatchdogId) {
        clearTimeout(loadWatchdogId);
        loadWatchdogId = null;
      }
    }
    function triggerFallback() {
      clearLoadWatchdog();
      if (fallbackTriggered) return;
      if (!window._stocks360IsSpeakingCompany || window._stocks360SpeechSessionId !== sessionId) return;
      fallbackTriggered = true;
      if (window._stocks360CompanyAudioEl) {
        try {
          window._stocks360CompanyAudioEl.pause();
          window._stocks360CompanyAudioEl.removeAttribute("src");
        } catch (_) {}
        window._stocks360CompanyAudioEl = null;
      }
      const btn = document.getElementById("btn-listen-company");
      if (btn) btn.setAttribute("data-voice-engine", "browser-fallback");
      playBrowserSpeechFallback(narration, sessionId);
    }

    try {
      const audio = new Audio();
      audio.preload = "auto";
      window._stocks360CompanyAudioEl = audio;

      function attachPlaybackListeners() {
        audio.addEventListener("playing", () => {
          clearLoadWatchdog();
          if (!window._stocks360IsSpeakingCompany || window._stocks360SpeechSessionId !== sessionId) {
            try { audio.pause(); } catch (_) {}
            return;
          }
          const btn = document.getElementById("btn-listen-company");
          if (btn) btn.setAttribute("data-voice-engine", "cloud-wavenet");
          setListenButtonPlayingUI();
        });

        audio.addEventListener("ended", () => {
          if (window._stocks360SpeechSessionId === sessionId) {
            resetListenButtonUI();
          }
        });

        audio.addEventListener("error", () => {
          triggerFallback();
        });
      }

      const entry = getTtsBlobEntry(trimmed);
      if (entry.blobUrl) {
        attachPlaybackListeners();
        audio.src = entry.blobUrl;
        const playPromise = audio.play();
        if (playPromise && typeof playPromise.catch === "function") {
          playPromise.catch(() => triggerFallback());
        }
        return;
      }

      // Unlock HTML5 Audio synchronously inside the user click gesture while MP3 loads
      try {
        audio.src = SILENT_UNLOCK_WAV;
        const unlockPromise = audio.play();
        if (unlockPromise && typeof unlockPromise.catch === "function") {
          unlockPromise.catch(() => {});
        }
      } catch (_) {}

      const listenBtn = document.getElementById("btn-listen-company");
      if (listenBtn) {
        listenBtn.textContent = "Loading Voice...";
        listenBtn.setAttribute("aria-busy", "true");
      }
      loadWatchdogId = setTimeout(() => {
        triggerFallback();
      }, 4000);

      entry.promise
        .then((blobUrl) => {
          if (!window._stocks360IsSpeakingCompany || window._stocks360SpeechSessionId !== sessionId) return;
          attachPlaybackListeners();
          audio.src = blobUrl;
          const playPromise = audio.play();
          if (playPromise && typeof playPromise.catch === "function") {
            playPromise.catch(() => triggerFallback());
          }
        })
        .catch(() => triggerFallback());
    } catch (_) {
      triggerFallback();
    }
  }

  function toggleCompanyVoiceOverview(stock) {
    // If currently speaking, stop immediately
    if (window._stocks360IsSpeakingCompany) {
      stopCompanyVoiceOverview();
      return;
    }

    const narration = getAboutCompanyNarration(stock);
    if (!narration) return;

    // Record start timestamp so smart-assist.js does not cancel speech on reflexive Ctrl press
    window._stocks360SpeechStartedAt = Date.now();
    window._stocks360IsSpeakingCompany = true;
    const sessionId = (window._stocks360SpeechSessionId || 0) + 1;
    window._stocks360SpeechSessionId = sessionId;

    // Use device-native Browser TTS directly (no Cloudflare TTS network delay)
    const started = playBrowserSpeechFallback(narration, sessionId);
    if (!started) {
      window._stocks360IsSpeakingCompany = false;
      resetListenButtonUI();
    }
  }

  function initRangeHighLowSection(stock, getActiveExch) {
    const btn = document.getElementById("hl-combo-btn");
    const listbox = document.getElementById("hl-combo-listbox");
    const valueTextEl = document.getElementById("hl-combo-value-text");
    const wrapper = document.getElementById("hl-combo-wrapper");
    const customFormEl = document.getElementById("hl-custom-date-form");
    const fromDayEl = document.getElementById("hl-from-day");
    const fromMonthEl = document.getElementById("hl-from-month");
    const fromYearEl = document.getElementById("hl-from-year");
    const toDayEl = document.getElementById("hl-to-day");
    const toMonthEl = document.getElementById("hl-to-month");
    const toYearEl = document.getElementById("hl-to-year");
    const highEl = document.getElementById("hl-period-high");
    const lowEl = document.getElementById("hl-period-low");
    const resultsGridEl = document.getElementById("hl-results-grid");
    const highDateEl = document.getElementById("hl-period-high-date");
    const lowDateEl = document.getElementById("hl-period-low-date");
    const statusEl = document.getElementById("hl-range-status");
    if (!btn || !listbox || !highEl || !lowEl) return;

    let selectedMode = "1W";
    let customSubmitted = false;
    let currentBars = [];
    let dateSelectsPopulated = false;
    listbox.hidden = true;
    btn.setAttribute("aria-expanded", "false");

    const MONTH_NAMES = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

    function populateDateSelects(earliestIso, latestIso) {
      if (!fromDayEl || !fromMonthEl || !fromYearEl || !toDayEl || !toMonthEl || !toYearEl) return;
      const minYear = parseInt(String(earliestIso || "2000").slice(0, 4), 10) || 2000;
      const maxYear = parseInt(String(latestIso || new Date().getUTCFullYear()).slice(0, 4), 10) || new Date().getUTCFullYear();

      if (!dateSelectsPopulated) {
        const dayOpts = Array.from({ length: 31 }, (_, i) => {
          const val = String(i + 1).padStart(2, "0");
          return `<option value="${val}">${val}</option>`;
        }).join("");
        const monthOpts = MONTH_NAMES.map((m, i) => {
          const val = String(i + 1).padStart(2, "0");
          return `<option value="${val}">${m}</option>`;
        }).join("");
        fromDayEl.innerHTML = dayOpts;
        toDayEl.innerHTML = dayOpts;
        fromMonthEl.innerHTML = monthOpts;
        toMonthEl.innerHTML = monthOpts;
        dateSelectsPopulated = true;
      }

      const yearOpts = [];
      for (let y = maxYear; y >= minYear; y--) {
        yearOpts.push(`<option value="${y}">${y}</option>`);
      }
      const yearHtml = yearOpts.join("");
      const prevFromY = fromYearEl.value;
      const prevToY = toYearEl.value;
      fromYearEl.innerHTML = yearHtml;
      toYearEl.innerHTML = yearHtml;

      const defFrom = subtractPeriodIso(latestIso, "1M") < earliestIso ? earliestIso : subtractPeriodIso(latestIso, "1M");
      if (prevFromY && Number(prevFromY) >= minYear && Number(prevFromY) <= maxYear) {
        fromYearEl.value = prevFromY;
      } else {
        fromYearEl.value = defFrom.slice(0, 4);
        fromMonthEl.value = defFrom.slice(5, 7);
        fromDayEl.value = defFrom.slice(8, 10);
      }
      if (prevToY && Number(prevToY) >= minYear && Number(prevToY) <= maxYear) {
        toYearEl.value = prevToY;
      } else {
        toYearEl.value = latestIso.slice(0, 4);
        toMonthEl.value = latestIso.slice(5, 7);
        toDayEl.value = latestIso.slice(8, 10);
      }
    }

    function readSelectedIso(dayEl, monthEl, yearEl) {
      if (!dayEl || !monthEl || !yearEl) return null;
      const y = parseInt(yearEl.value, 10);
      const m = parseInt(monthEl.value, 10);
      const d = parseInt(dayEl.value, 10);
      if (!y || !m || !d) return null;
      const dt = new Date(Date.UTC(y, m - 1, d));
      if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== m - 1 || dt.getUTCDate() !== d) {
        return null;
      }
      return `${String(y).padStart(4, "0")}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
    }

    if (!window._stocks360RangeHistoryCache) {
      window._stocks360RangeHistoryCache = new Map();
    }

    function getOptionEls() {
      return Array.from(listbox.querySelectorAll(".hl-combo-option"));
    }

    function openCombo(focusIndex) {
      listbox.hidden = false;
      listbox.removeAttribute("hidden");
      btn.setAttribute("aria-expanded", "true");
      const opts = getOptionEls();
      const targetIdx = typeof focusIndex === "number"
        ? focusIndex
        : Math.max(0, opts.findIndex((o) => o.getAttribute("data-value") === selectedMode));
      const target = opts[targetIdx] || opts[0];
      if (target && typeof target.focus === "function") target.focus();
    }

    function collapseCombo(restoreFocus) {
      listbox.hidden = true;
      listbox.setAttribute("hidden", "");
      btn.setAttribute("aria-expanded", "false");
      if (restoreFocus && typeof btn.focus === "function") btn.focus();
    }

    function syncOptionStyles() {
      getOptionEls().forEach((optEl) => {
        const isSel = optEl.getAttribute("data-value") === selectedMode;
        optEl.setAttribute("aria-selected", isSel ? "true" : "false");
        optEl.style.fontWeight = isSel ? "700" : "600";
        optEl.style.background = isSel ? "#eff6ff" : "#ffffff";
        optEl.style.color = isSel ? "#1d4ed8" : "#1e293b";
      });
    }

    function formatRangePrice(v) {
      return Number(v || 0).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    }

    function fmtDisplayDate(iso) {
      if (!iso) return "--";
      const d = new Date(iso + "T00:00:00Z");
      if (isNaN(d.getTime())) return iso;
      return d.toLocaleDateString("en-IN", { timeZone: "UTC", day: "2-digit", month: "short", year: "numeric" });
    }

    function subtractPeriodIso(latestIso, mode) {
      const d = new Date(latestIso + "T00:00:00Z");
      if (isNaN(d.getTime())) return latestIso;
      if (mode === "1W") d.setUTCDate(d.getUTCDate() - 7);
      else if (mode === "1M") d.setUTCMonth(d.getUTCMonth() - 1);
      else if (mode === "3M") d.setUTCMonth(d.getUTCMonth() - 3);
      else if (mode === "6M") d.setUTCMonth(d.getUTCMonth() - 6);
      else if (mode === "1Y") d.setUTCFullYear(d.getUTCFullYear() - 1);
      else if (mode === "3Y") d.setUTCFullYear(d.getUTCFullYear() - 3);
      return d.toISOString().slice(0, 10);
    }

    function setResultsVisible(visible) {
      if (!resultsGridEl) return;
      resultsGridEl.hidden = !visible;
      resultsGridEl.style.display = visible ? "grid" : "none";
    }

    function computeAndRender(bars) {
      currentBars = Array.isArray(bars) ? bars : [];
      const mode = selectedMode || "1W";
      if (customFormEl) {
        const isCustom = mode === "CUSTOM";
        customFormEl.hidden = !isCustom;
        customFormEl.style.display = isCustom ? "flex" : "none";
      }

      if (mode === "CUSTOM" && !customSubmitted) {
        setResultsVisible(false);
        if (currentBars.length > 0) {
          populateDateSelects(currentBars[0][0], currentBars[currentBars.length - 1][0]);
        }
        if (statusEl) statusEl.textContent = "Select From and To dates, then press See.";
        return;
      }
      setResultsVisible(true);

      if (currentBars.length === 0) {
        // Fallback to 52-Week High/Low or Today's High/Low when upstream chart history is unavailable
        if ((mode === "1Y" || mode === "ALL") && typeof stock.high52 === "number" && stock.high52 > 0 && typeof stock.low52 === "number" && stock.low52 > 0) {
          highEl.textContent = `₹ ${formatRangePrice(stock.high52)}`;
          lowEl.textContent = `₹ ${formatRangePrice(stock.low52)}`;
          if (highDateEl) highDateEl.textContent = "52-Week High";
          if (lowDateEl) lowDateEl.textContent = "52-Week Low";
          if (statusEl) statusEl.textContent = "Showing 52-Week High and Low from exchange snapshot.";
          return;
        }
        highEl.textContent = "--";
        lowEl.textContent = "--";
        if (highDateEl) highDateEl.textContent = "--";
        if (lowDateEl) lowDateEl.textContent = "--";
        if (statusEl) statusEl.textContent = "Historical high/low data is unavailable for this symbol.";
        return;
      }

      const earliestIso = currentBars[0][0];
      const latestIso = currentBars[currentBars.length - 1][0];
      populateDateSelects(earliestIso, latestIso);

      let fromIso = earliestIso;
      let toIso = latestIso;
      if (mode === "CUSTOM") {
        fromIso = readSelectedIso(fromDayEl, fromMonthEl, fromYearEl);
        toIso = readSelectedIso(toDayEl, toMonthEl, toYearEl);
        if (!fromIso || !toIso) {
          highEl.textContent = "--";
          lowEl.textContent = "--";
          if (highDateEl) highDateEl.textContent = "--";
          if (lowDateEl) lowDateEl.textContent = "--";
          if (statusEl) statusEl.textContent = "Please select a valid calendar date for From and To.";
          return;
        }
        if (fromIso > toIso) {
          highEl.textContent = "--";
          lowEl.textContent = "--";
          if (highDateEl) highDateEl.textContent = "--";
          if (lowDateEl) lowDateEl.textContent = "--";
          if (statusEl) statusEl.textContent = "From Date must be on or before To Date.";
          return;
        }
      } else if (mode !== "ALL") {
        fromIso = subtractPeriodIso(latestIso, mode);
      }

      let maxHi = -Infinity;
      let maxHiDate = "";
      let minLo = Infinity;
      let minLoDate = "";
      let count = 0;

      for (let i = 0; i < currentBars.length; i++) {
        const b = currentBars[i];
        if (b[0] < fromIso || b[0] > toIso) continue;
        count++;
        if (b[1] > maxHi) { maxHi = b[1]; maxHiDate = b[0]; }
        if (b[2] < minLo) { minLo = b[2]; minLoDate = b[0]; }
      }

      if (count === 0 || !Number.isFinite(maxHi) || !Number.isFinite(minLo)) {
        highEl.textContent = "--";
        lowEl.textContent = "--";
        if (highDateEl) highDateEl.textContent = "--";
        if (lowDateEl) lowDateEl.textContent = "--";
        if (statusEl) statusEl.textContent = "No trading sessions found in the selected date range.";
        return;
      }

      highEl.textContent = `₹ ${formatRangePrice(maxHi)}`;
      lowEl.textContent = `₹ ${formatRangePrice(minLo)}`;
      if (highDateEl) highDateEl.textContent = fmtDisplayDate(maxHiDate);
      if (lowDateEl) lowDateEl.textContent = fmtDisplayDate(minLoDate);
      if (statusEl) {
        statusEl.textContent = `Showing ${fmtDisplayDate(fromIso < earliestIso ? earliestIso : fromIso)} to ${fmtDisplayDate(toIso > latestIso ? latestIso : toIso)}.`;
      }
    }

    function selectOption(mode, labelText, restoreFocus = true) {
      selectedMode = mode;
      customSubmitted = false;
      if (valueTextEl) valueTextEl.textContent = labelText;
      syncOptionStyles();
      collapseCombo(restoreFocus);
      const targetExch = typeof getActiveExch === "function" ? getActiveExch() : "NSE";
      const cached = window._stocks360RangeHistoryCache.get(`${stock.symbol}:${targetExch === "BSE" ? "BSE" : "NSE"}`);
      if (cached) computeAndRender(cached);
      else loadForExchange(targetExch);
    }

    btn.addEventListener("click", (e) => {
      e.stopPropagation();
      if (listbox.hidden || listbox.hasAttribute("hidden")) openCombo();
      else collapseCombo(false);
    });

    btn.addEventListener("keydown", (e) => {
      if (e.key === "ArrowDown" || e.key === "Down") {
        e.preventDefault();
        openCombo();
      } else if (e.key === "ArrowUp" || e.key === "Up") {
        e.preventDefault();
        openCombo(getOptionEls().length - 1);
      } else if ((e.key === "Escape" || e.key === "Esc") && !listbox.hidden) {
        e.preventDefault();
        collapseCombo(true);
      }
    });

    const optionEls = getOptionEls();
    optionEls.forEach((optEl, idx) => {
      const optVal = optEl.getAttribute("data-value");
      const optLabel = optEl.textContent.trim();
      optEl.addEventListener("click", (e) => {
        e.stopPropagation();
        selectOption(optVal, optLabel, true);
      });
      optEl.addEventListener("keydown", (e) => {
        const opts = getOptionEls();
        if (e.key === "ArrowDown" || e.key === "Down") {
          e.preventDefault();
          opts[(idx + 1) % opts.length].focus();
        } else if (e.key === "ArrowUp" || e.key === "Up") {
          e.preventDefault();
          opts[(idx - 1 + opts.length) % opts.length].focus();
        } else if (e.key === "Home") {
          e.preventDefault();
          opts[0].focus();
        } else if (e.key === "End") {
          e.preventDefault();
          opts[opts.length - 1].focus();
        } else if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          selectOption(optVal, optLabel, true);
        } else if (e.key === "Escape" || e.key === "Esc") {
          e.preventDefault();
          collapseCombo(true);
        } else if (e.key === "Tab") {
          collapseCombo(false);
        }
      });
    });

    document.addEventListener("click", (e) => {
      if (wrapper && !wrapper.contains(e.target) && !listbox.hidden) {
        collapseCombo(false);
      }
    });

    function fetchRangeBars(url, attempt) {
      return fetch(url)
        .then((res) => (res.ok ? res.json() : null))
        .then((data) => {
          const bars = data && Array.isArray(data.bars) ? data.bars : [];
          if (bars.length === 0 && attempt < 1) {
            return new Promise((r) => setTimeout(r, 300)).then(() => fetchRangeBars(url, attempt + 1));
          }
          return bars;
        })
        .catch(() => {
          if (attempt < 1) {
            return new Promise((r) => setTimeout(r, 300)).then(() => fetchRangeBars(url, attempt + 1));
          }
          return [];
        });
    }

    function loadForExchange(exch) {
      const targetExch = exch === "BSE" ? "BSE" : "NSE";
      const cacheKey = `${stock.symbol}:${targetExch}`;
      const cached = window._stocks360RangeHistoryCache.get(cacheKey);
      if (cached) {
        computeAndRender(cached);
        return;
      }

      highEl.textContent = "Loading...";
      lowEl.textContent = "Loading...";
      const bseParam = stock.bseCode ? `&bseCode=${encodeURIComponent(stock.bseCode)}` : "";
      const url = `https://stocks360-quotes.stocks360-app.workers.dev/api/range-history?symbol=${encodeURIComponent(stock.symbol)}&exchange=${targetExch}${bseParam}`;
      fetchRangeBars(url, 0).then((bars) => {
        if (bars.length > 0) {
          window._stocks360RangeHistoryCache.set(cacheKey, bars);
        }
        if (!activeCompanyData || activeCompanyData.symbol !== stock.symbol) return;
        computeAndRender(bars);
      });
    }

    window._stocks360RefreshRangeHighLow = loadForExchange;

    if (customFormEl) {
      customFormEl.addEventListener("submit", (e) => {
        e.preventDefault();
        customSubmitted = true;
        computeAndRender(currentBars);
      });
    }

    loadForExchange(typeof getActiveExch === "function" ? getActiveExch() : "NSE");
  }

  function isEodSyncedForToday() {
    try {
      const now = new Date();
      const parts = new Intl.DateTimeFormat("en-GB", {
        timeZone: "Asia/Kolkata",
        month: "short",
        day: "2-digit"
      }).formatToParts(now);
      const day = (parts.find((p) => p.type === "day") || {}).value || "";
      const month = (parts.find((p) => p.type === "month") || {}).value || "";
      const dayNoPad = String(parseInt(day, 10));
      const ds = typeof window !== "undefined" && Array.isArray(window.STOCKS_SCREENER_DATASET)
        ? window.STOCKS_SCREENER_DATASET
        : null;
      if (ds && ds.length > 0) {
        for (let i = 0; i < Math.min(5, ds.length); i++) {
          const lu = String((ds[i] && ds[i].lastUpdated) || "");
          if (lu && (lu.includes(`(${day} ${month}`) || lu.includes(`(${dayNoPad} ${month}`) || lu.includes(`(${day}-${month}`) || lu.includes(`(${dayNoPad}-${month}`))) {
            return true;
          }
        }
      }
    } catch (_) {}
    return false;
  }

  function shouldUseDelayedQuotesToday(nowDate) {
    try {
      const dt = nowDate instanceof Date ? nowDate : new Date();
      const parts = new Intl.DateTimeFormat("en-US", {
        timeZone: "Asia/Kolkata",
        weekday: "short",
        hour: "2-digit",
        minute: "2-digit",
        hour12: false,
        hourCycle: "h23"
      }).formatToParts(dt);
      const getVal = (type) => {
        const p = parts.find((x) => x.type === type);
        return p ? p.value : "";
      };
      const wd = getVal("weekday");
      if (wd === "Sat" || wd === "Sun") return false;
      const hr = parseInt(getVal("hour"), 10);
      const min = parseInt(getVal("minute"), 10);
      if (!Number.isFinite(hr) || !Number.isFinite(min)) return false;
      const totalMins = (hr === 24 ? 0 : hr) * 60 + min;
      if (totalMins < 555) return false; // Before 09:15 IST
      if (isEodSyncedForToday()) return false; // Automated EOD workflow already synced today
      return true;
    } catch (_) {
      return false;
    }
  }

  function isIndianMarketHours(nowDate) {
    try {
      const dt = nowDate instanceof Date ? nowDate : new Date();
      const parts = new Intl.DateTimeFormat("en-US", {
        timeZone: "Asia/Kolkata",
        weekday: "short",
        hour: "2-digit",
        minute: "2-digit",
        hour12: false,
        hourCycle: "h23"
      }).formatToParts(dt);
      const getVal = (type) => {
        const p = parts.find((x) => x.type === type);
        return p ? p.value : "";
      };
      const wd = getVal("weekday");
      if (wd === "Sat" || wd === "Sun") return false;
      const hr = parseInt(getVal("hour"), 10);
      const min = parseInt(getVal("minute"), 10);
      if (!Number.isFinite(hr) || !Number.isFinite(min)) return false;
      const totalMins = (hr === 24 ? 0 : hr) * 60 + min;
      return totalMins >= 555 && totalMins <= 930; // 09:15 to 15:30 IST
    } catch (_) {
      return false;
    }
  }

  function getQuoteProxyUrl() {
    if (typeof window !== "undefined" && window.STOCKS360_QUOTE_PROXY_URL) {
      return String(window.STOCKS360_QUOTE_PROXY_URL).trim();
    }
    if (typeof FIREBASE_CONFIG !== "undefined" && FIREBASE_CONFIG && FIREBASE_CONFIG.quoteProxyUrl) {
      return String(FIREBASE_CONFIG.quoteProxyUrl).trim();
    }
    try {
      if (typeof localStorage !== "undefined") {
        const stored = String(localStorage.getItem("stocks360_quote_proxy_url") || "").trim();
        if (stored) return stored;
      }
    } catch (_) {}
    return "https://stocks360-quotes.stocks360-app.workers.dev/quote";
  }

  async function refreshDelayedPriceIfMarketHours(stock, exch, opts) {
    const hasCallback = Boolean(opts && typeof opts.onQuote === "function");
    const discEl = document.getElementById("price-delayed-disclaimer");
    if (!stock || !shouldUseDelayedQuotesToday()) {
      if (discEl && !hasCallback) discEl.hidden = true;
      return;
    }

    const proxyBase = getQuoteProxyUrl();
    if (!proxyBase || typeof fetch !== "function") {
      if (discEl && !hasCallback) discEl.hidden = true;
      return;
    }

    try {
      const targetExch = exch || "NSE";
      const reqBseCode = (opts && opts.bseCode !== undefined)
        ? opts.bseCode
        : (targetExch === "BSE" ? (stock.bseCode || "") : "");
      const sep = proxyBase.includes("?") ? "&" : "?";
      const reqUrl = `${proxyBase}${sep}symbol=${encodeURIComponent(stock.symbol)}&exchange=${encodeURIComponent(targetExch)}${reqBseCode ? `&bseCode=${encodeURIComponent(reqBseCode)}` : ""}`;
      const res = await fetch(reqUrl, { cache: "no-store" });
      if (!res || !res.ok) return;
      const q = await res.json();
      if (!q || typeof q.cmp !== "number" || !activeCompanyData || activeCompanyData.symbol !== stock.symbol) return;

      if (hasCallback) {
        opts.onQuote(q);
        return;
      }

      const fmtP = (v) => Number(v || 0).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
      const cmpEl = document.getElementById("company-hero-cmp");
      const pillEl = document.getElementById("company-hero-day-pill");
      const sessEl = document.getElementById("company-hero-session");
      const openEl = document.getElementById("pp-open");
      const highEl = document.getElementById("pp-high");
      const lowEl = document.getElementById("pp-low");
      const prevEl = document.getElementById("pp-prev-close");

      if (cmpEl) cmpEl.textContent = `₹ ${fmtP(q.cmp)}`;
      if (pillEl) {
        const gain = q.dayChange >= 0;
        pillEl.textContent = gain
          ? `+ ₹${Math.abs(q.dayChange).toFixed(2)} (+${Math.abs(q.dayChangePct).toFixed(2)}%) Day Gain`
          : `- ₹${Math.abs(q.dayChange).toFixed(2)} (-${Math.abs(q.dayChangePct).toFixed(2)}%) Day Loss`;
        pillEl.style.background = gain ? "#f0fdf4" : "#fef2f2";
        pillEl.style.color = gain ? "#16a34a" : "#dc2626";
        pillEl.style.borderColor = gain ? "#bbf7d0" : "#fecaca";
      }
      if (sessEl) {
        sessEl.textContent = isIndianMarketHours()
          ? "(Session: Market Hours • 15-min delayed)"
          : "(Session: Last updated at 3:45 PM)";
      }
      if (openEl && typeof q.dayOpen === "number") openEl.textContent = `₹ ${fmtP(q.dayOpen)}`;
      if (highEl && typeof q.dayHigh === "number") highEl.textContent = `₹ ${fmtP(q.dayHigh)}`;
      if (lowEl && typeof q.dayLow === "number") lowEl.textContent = `₹ ${fmtP(q.dayLow)}`;
      if (prevEl && typeof q.prevClose === "number") prevEl.textContent = `₹ ${fmtP(q.prevClose)}`;
      if (discEl) {
        discEl.hidden = false;
        if (typeof discEl.removeAttribute === "function") discEl.removeAttribute("hidden");
      }
    } catch (_) {
      // Quietly fall back to EOD data without showing any error
    }
  }

  function escapeHtml(str) {
    if (!str) return "";
    return String(str)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  // Keyboard shortcut: Escape key closes stock analysis view and restores focus to search
  document.addEventListener("keydown", function (e) {
    if ((e.key === "Escape" || e.key === "Esc") && stockResult && !stockResult.hidden && stockResult.style.display !== "none") {
      const openPeerList = stockResult.querySelector(".peer-compare-listbox:not([hidden])");
      if (openPeerList) {
        openPeerList.hidden = true;
        const sec = openPeerList.id.replace("peer-combo-list-", "");
        const comboBtn = stockResult.querySelector(`#peer-combo-btn-${sec}`);
        if (comboBtn) {
          comboBtn.setAttribute("aria-expanded", "false");
          comboBtn.focus();
        }
        return;
      }
      const openBox = stockResult.querySelector(".ratio-info-box:not([hidden])");
      if (openBox) {
        openBox.setAttribute("hidden", "");
        const toggleBtn = openBox.previousElementSibling;
        if (toggleBtn && toggleBtn.classList.contains("ratio-info-toggle-btn")) {
          toggleBtn.setAttribute("aria-expanded", "false");
          toggleBtn.focus();
        }
        return;
      }
      const concallModal = document.getElementById("company-concall-summary-modal");
      if (concallModal && !concallModal.hidden) {
        concallModal.hidden = true;
        if (typeof concallModal.setAttribute === "function") concallModal.setAttribute("hidden", "");
        const readBtn = document.getElementById("btn-read-latest-concall");
        if (readBtn) {
          readBtn.setAttribute("aria-expanded", "false");
          readBtn.focus();
        }
        return;
      }
      const instModal = document.getElementById("company-institutional-holdings-modal");
      if (instModal && !instModal.hidden) {
        instModal.hidden = true;
        if (typeof instModal.setAttribute === "function") instModal.setAttribute("hidden", "");
        const instLink = document.getElementById("link-see-institutional-holdings");
        if (instLink) {
          instLink.setAttribute("aria-expanded", "false");
          instLink.focus();
        }
        return;
      }
      e.preventDefault();
      e.stopPropagation();
      closeCompanyAnalysis();
    }
  });

  // Browser navigation history: popstate syncs stock search view
  window.addEventListener("popstate", function () {
    const p = new URLSearchParams(window.location.search);
    const sym = p.get("symbol") || p.get("stock");
    if (sym) {
      performSearch(sym, false, { pushHistory: false });
    } else if (stockResult && !stockResult.hidden) {
      activeCompanyData = null;
      if (window._stocks360IsSpeakingCompany) {
        stopCompanyVoiceOverview();
      }
      stopCompanyDelayedAutoRefresh();
      if (typeof cleanupCompanyJumpTabs === "function") {
        cleanupCompanyJumpTabs();
        cleanupCompanyJumpTabs = null;
      }
      stockResult.hidden = true;
      stockResult.style.display = "none";
      stockResult.innerHTML = "";
      setHomeMainNavVisible(true);
      window.scrollTo({ top: 0, behavior: "smooth" });
      if (searchInput) {
        searchInput.value = "";
        try { searchInput.focus({ preventScroll: true }); } catch (_) { searchInput.focus(); }
      }
    }
  });
});
