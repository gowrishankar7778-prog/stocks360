/**
 * Stocks 360 - AI & Manual Stock Screener Controller (screener.js)
 * Implements:
 * 1. AI Natural-Language Screener with Interpretation, Edit/Proceed flow, Name, and Public/Private options
 * 2. Manual Screener.in-style Rule & Query Builder
 * 3. Explore Community & Personal Saved Screeners
 * 4. Fast, client-side zero-latency filtering (Zero additional API cost!)
 * 5. Audio readout & WCAG AA/AAA accessibility
 */

const StocksScreener = (function () {
  let activeTab = "ai"; // 'ai', 'manual', 'explore'
  let currentParsedCriteria = null;
  let manualRules = [];
  let savedScreenersCache = [];
  let currentSortState = null; // { key: string, dir: 'asc' | 'desc' }

  // Default featured community screens for instant discovery
  const FEATURED_SCREENS = [
    {
      id: "featured-qvt",
      name: "Stocks 360 QVT Leaders (QVT >= 70)",
      description: "Top NSE equities scoring 70+ on Stocks 360's composite Quality, Value & Technical Momentum Score.",
      author: "Stocks 360 Research",
      isPublic: true,
      requestedColumns: ["qvtOverall", "qvtQuality", "qvtValue", "qvtTrend", "marketCapCr", "pe"],
      filters: [
        { field: "qvtOverall", operator: ">=", value: 70, label: "Stocks 360 QVT Score >= 70" },
        { field: "qvtQuality", operator: ">=", value: 65, label: "QVT Quality >= 65" }
      ]
    },
    {
      id: "featured-1",
      name: "Golden Crossover Breakouts",
      description: "Bullish momentum stocks where short-term 50 DMA is trading above 200 DMA with strong volume.",
      author: "Stocks 360 Research",
      isPublic: true,
      requestedColumns: ["goldenCross", "dma50", "dma200", "volumeSurge"],
      filters: [
        { field: "goldenCross", operator: "==", value: true, label: "Golden Crossover (50 DMA > 200 DMA)" },
        { field: "volumeSurge", operator: ">=", value: 1.15, label: "Volume Surge >= 1.15x" }
      ]
    },
    {
      id: "featured-2",
      name: "Oversold Quality Rebound Candidates",
      description: "Liquid listed equities trading in oversold territory (RSI <= 35) with active market participation.",
      author: "Stocks 360 Research",
      isPublic: true,
      requestedColumns: ["rsi14", "cmp", "dma50", "volume"],
      filters: [
        { field: "rsi14", operator: "<=", value: 35, label: "RSI <= 35" },
        { field: "cmp", operator: ">", value: 50, label: "CMP > ₹50" },
        { field: "volume", operator: ">=", value: 100000, label: "Volume >= 1,00,000" }
      ]
    },
    {
      id: "featured-3",
      name: "Strong Uptrend Above 50 & 200 DMA",
      description: "Bullish stocks in a confirmed Golden Crossover with sustained momentum (RSI 50 to 70).",
      author: "Stocks 360 Research",
      isPublic: true,
      requestedColumns: ["goldenCross", "rsi14", "dma50", "dma200"],
      filters: [
        { field: "goldenCross", operator: "==", value: true, label: "Golden Crossover (50 DMA > 200 DMA)" },
        { field: "rsi14", operator: ">=", value: 50, label: "RSI >= 50" },
        { field: "rsi14", operator: "<=", value: 70, label: "RSI <= 70" }
      ]
    },
    {
      id: "featured-4",
      name: "High Volume Breakout Movers",
      description: "Equities witnessing heavy trading volume (>= 1.5x 10-day average) alongside strong daily gains (>= 1.5%).",
      author: "Stocks 360 Research",
      isPublic: true,
      requestedColumns: ["volumeSurge", "dayChangePct", "volume"],
      filters: [
        { field: "volumeSurge", operator: ">=", value: 1.5, label: "Volume Surge >= 1.5x" },
        { field: "dayChangePct", operator: ">=", value: 1.5, label: "Day Change >= +1.5%" }
      ]
    },
    {
      id: "featured-tech-macd-adx",
      name: "MACD Bullish & Strong Trend (ADX >= 25)",
      description: "Stocks in a strong directional trend (ADX >= 25) with positive MACD Histogram and >= 10 bullish Moving Averages.",
      author: "Stocks 360 Research",
      isPublic: true,
      requestedColumns: ["macdHist", "adx14", "maBullCount", "rsi14"],
      filters: [
        { field: "macdHist", operator: ">", value: 0, label: "MACD Histogram > 0" },
        { field: "adx14", operator: ">=", value: 25, label: "ADX >= 25" },
        { field: "maBullCount", operator: ">=", value: 10, label: "Bullish MAs >= 10" }
      ]
    },
    {
      id: "featured-tech-ema",
      name: "20 & 50 EMA Bullish Momentum",
      description: "Equities trading above their 20-Day EMA with 50-Day EMA above 200-Day EMA and healthy RSI (50–70).",
      author: "Stocks 360 Research",
      isPublic: true,
      requestedColumns: ["ema20", "ema50", "ema200", "rsi14"],
      filters: [
        { field: "cmp_vs_ema20", operator: ">", value: 0, label: "CMP > 20 EMA" },
        { field: "ema50_vs_ema200", operator: ">", value: 0, label: "50 EMA > 200 EMA" },
        { field: "rsi14", operator: ">=", value: 50, label: "RSI >= 50" },
        { field: "rsi14", operator: "<=", value: 70, label: "RSI <= 70" }
      ]
    },
    {
      id: "featured-5",
      name: "High ROE & Low Debt Quality Compounders",
      description: "Profitable NSE businesses with ROE >= 15%, ROCE >= 18%, low leverage (Debt/Equity <= 0.5), and Market Cap >= ₹1,000 Cr.",
      author: "Stocks 360 Research",
      isPublic: true,
      requestedColumns: ["marketCapCr", "pe", "roePct", "rocePct", "debtToEquity"],
      filters: [
        { field: "marketCapCr", operator: ">=", value: 1000, label: "Market Cap >= ₹1,000 Cr" },
        { field: "roePct", operator: ">=", value: 15, label: "ROE >= 15%" },
        { field: "rocePct", operator: ">=", value: 18, label: "ROCE >= 18%" },
        { field: "debtToEquity", operator: "<=", value: 0.5, label: "Debt/Equity <= 0.5" }
      ]
    },
    {
      id: "featured-6",
      name: "Value Stocks (P/E <= 25 & ROE >= 15%)",
      description: "Established companies trading below 25x TTM P/E with strong Return on Equity (>= 15%).",
      author: "Stocks 360 Research",
      isPublic: true,
      requestedColumns: ["marketCapCr", "pe", "roePct", "debtToEquity"],
      filters: [
        { field: "marketCapCr", operator: ">=", value: 1000, label: "Market Cap >= ₹1,000 Cr" },
        { field: "pe", operator: "<=", value: 25, label: "Stock P/E <= 25" },
        { field: "roePct", operator: ">=", value: 15, label: "ROE >= 15%" }
      ]
    }
  ];

  function init() {
    setupTabNavigation();
    setupAiScreener();
    setupManualScreener();
    setupExploreSection();
    const savedPromise = loadSavedScreeners();
    syncFromFirestoreSingleDoc();

    const params = new URLSearchParams(window.location.search);
    const screenIdParam = params.get("screenId");
    const fromProfileParam = params.get("from") === "profile";

    const enterCleanSavedScreenMode = () => {
      const intro = document.querySelector(".screener-header-intro");
      const tabsBar = document.querySelector(".screener-tabs-bar");
      if (intro) {
        intro.hidden = true;
        intro.setAttribute("hidden", "");
      }
      if (tabsBar) {
        tabsBar.hidden = true;
        tabsBar.setAttribute("hidden", "");
      }
      document.querySelectorAll(".screener-panel").forEach((panel) => {
        panel.hidden = true;
        panel.setAttribute("hidden", "");
      });
      const backLink = document.getElementById("screener-back-home");
      if (backLink && (fromProfileParam || (document.referrer && document.referrer.includes("profile.html")))) {
        backLink.href = "profile.html";
        backLink.textContent = "Go Back to Profile";
        backLink.setAttribute("aria-label", "Go back to your profile");
      }
    };

    if (screenIdParam) {
      enterCleanSavedScreenMode();
      let ranParamScreen = false;
      const tryRunParamScreen = () => {
        if (ranParamScreen) return true;
        const found =
          FEATURED_SCREENS.find((s) => s.id === screenIdParam) ||
          savedScreenersCache.find((s) => s.id === screenIdParam);
        if (found) {
          ranParamScreen = true;
          renderScreenerResults(found);
          const titleEl = document.getElementById("screener-results-title");
          if (titleEl) {
            titleEl.setAttribute("tabindex", "-1");
            setTimeout(() => { try { titleEl.focus(); } catch (_) {} }, 50);
          }
          return true;
        }
        return false;
      };
      if (!tryRunParamScreen()) {
        savedPromise.then(async () => {
          if (tryRunParamScreen()) return;
          if (typeof StocksFirebase !== "undefined" && StocksFirebase.isReady()) {
            try {
              const doc = await StocksFirebase.getDb().collection("screeners").doc(screenIdParam).get();
              if (doc && doc.exists) {
                const d = doc.data();
                if (d) {
                  savedScreenersCache.unshift(d);
                  tryRunParamScreen();
                }
              }
            } catch (_) {}
          }
        });
      }
    }

    // Check hash for direct tab navigation
    const handleHashNavigation = () => {
      const hash = window.location.hash;
      if (screenIdParam && !hash) {
        enterCleanSavedScreenMode();
        return;
      }
      if (hash === "#tab-manual") {
        switchTab("manual");
      } else if (hash === "#tab-explore" || hash === "#tab-saved" || hash === "#my-screens") {
        switchTab("explore");
        if (hash === "#my-screens" || hash === "#tab-saved") {
          const mySec = document.getElementById("my-screens");
          if (mySec) setTimeout(() => mySec.scrollIntoView({ behavior: "smooth", block: "start" }), 60);
        }
      } else {
        switchTab("ai");
      }
    };
    handleHashNavigation();
    window.addEventListener("hashchange", handleHashNavigation);
  }

  // ---------- TAB NAVIGATION ----------
  function setupTabNavigation() {
    const tabs = Array.from(document.querySelectorAll(".screener-nav-tab"));
    tabs.forEach((tab, idx) => {
      tab.addEventListener("click", function () {
        const target = this.getAttribute("data-tab");
        if (target) {
          switchTab(target);
        }
      });
      tab.addEventListener("keydown", function (e) {
        if (e.altKey || e.ctrlKey || e.metaKey) return;
        if (e.key === "ArrowRight" || e.key === "Right") {
          e.preventDefault();
          const next = tabs[(idx + 1) % tabs.length];
          if (next) {
            switchTab(next.getAttribute("data-tab"), true);
          }
        } else if (e.key === "ArrowLeft" || e.key === "Left") {
          e.preventDefault();
          const prev = tabs[(idx - 1 + tabs.length) % tabs.length];
          if (prev) {
            switchTab(prev.getAttribute("data-tab"), true);
          }
        } else if (e.key === "Home") {
          e.preventDefault();
          if (tabs[0]) switchTab(tabs[0].getAttribute("data-tab"), true);
        } else if (e.key === "End") {
          e.preventDefault();
          const last = tabs[tabs.length - 1];
          if (last) switchTab(last.getAttribute("data-tab"), true);
        }
      });
    });
  }

  function switchTab(tabKey, focusTab) {
    activeTab = tabKey;
    document.querySelectorAll(".screener-nav-tab").forEach((btn) => {
      const match = btn.getAttribute("data-tab") === tabKey;
      btn.classList.toggle("active", match);
      btn.setAttribute("aria-selected", match ? "true" : "false");
      btn.setAttribute("tabindex", match ? "0" : "-1");
      if (match && focusTab && typeof btn.focus === "function") {
        btn.focus();
      }
    });

    document.querySelectorAll(".screener-panel").forEach((panel) => {
      const isMatch = panel.id === `panel-${tabKey}`;
      panel.hidden = !isMatch;
      if (isMatch) panel.removeAttribute("hidden");
      else panel.setAttribute("hidden", "");
    });

    if (tabKey === "explore") {
      renderExploreCards();
    }
  }

  // ---------- AI SCREENER SECTION ----------
  function setupAiScreener() {
    const toggleBtn = document.getElementById("ai-screener-toggle-btn");
    const drawer = document.getElementById("ai-screener-drawer");
    const promptInput = document.getElementById("ai-screener-prompt");
    const sendBtn = document.getElementById("ai-screener-send-btn");
    const examplePills = document.querySelectorAll(".ai-prompt-pill");

    const interpretationCard = document.getElementById("ai-interpretation-card");
    const interpretationText = document.getElementById("ai-interpretation-text");
    const editBtn = document.getElementById("ai-edit-criteria-btn");
    const proceedBtn = document.getElementById("ai-proceed-btn");

    const saveForm = document.getElementById("ai-screener-save-form");
    const runBtn = document.getElementById("ai-run-save-btn");
    const authGateBtn = document.getElementById("ai-auth-gate-btn");

    const updateAiAuthGateUI = () => {
      const signedIn = typeof StocksAuth !== "undefined" && !!StocksAuth.getCurrentUser();
      if (authGateBtn) authGateBtn.hidden = signedIn;
      if (runBtn) runBtn.hidden = !signedIn;
    };
    updateAiAuthGateUI();
    if (typeof StocksAuth !== "undefined" && typeof StocksAuth.onAuthStateChanged === "function") {
      StocksAuth.onAuthStateChanged(() => {
        updateAiAuthGateUI();
        if (activeTab === "explore") renderExploreCards();
      });
    }
    if (authGateBtn) {
      authGateBtn.addEventListener("click", () => {
        if (typeof StocksAuth !== "undefined") {
          StocksAuth.requireAuth(() => {
            updateAiAuthGateUI();
            handleRunAndSaveAiScreen();
          });
        }
      });
    }

    if (toggleBtn && drawer) {
      toggleBtn.addEventListener("click", () => {
        const isHidden = drawer.hidden;
        drawer.hidden = !isHidden;
        toggleBtn.setAttribute("aria-expanded", isHidden ? "true" : "false");
        if (isHidden && promptInput) {
          promptInput.focus();
        }
      });
    }

    // Quick starter examples
    examplePills.forEach((pill) => {
      pill.addEventListener("click", function () {
        if (promptInput) {
          promptInput.value = this.getAttribute("data-prompt") || this.textContent.trim();
          if (sendBtn) sendBtn.hidden = !promptInput.value.trim();
          promptInput.focus();
        }
      });
    });

    if (sendBtn && promptInput) {
      sendBtn.hidden = !promptInput.value.trim();
      promptInput.addEventListener("input", () => {
        sendBtn.hidden = !promptInput.value.trim();
      });
      sendBtn.addEventListener("click", handleAiScreenerSend);
      promptInput.addEventListener("keydown", (e) => {
        if (e.key === "Enter" && !e.shiftKey) {
          e.preventDefault();
          handleAiScreenerSend();
        }
      });
    }

    if (editBtn) {
      editBtn.addEventListener("click", () => {
        if (interpretationCard) interpretationCard.hidden = true;
        if (saveForm) saveForm.hidden = true;
        if (promptInput) {
          promptInput.focus();
          promptInput.select();
        }
      });
    }

    if (proceedBtn) {
      proceedBtn.addEventListener("click", () => {
        if (!currentParsedCriteria) return;
        const quickScreen = buildAiScreenObject(currentParsedCriteria, {
          id: "ai_quick_" + Date.now().toString(36),
          name: currentParsedCriteria.suggestedName || "AI Screener Results",
          description: currentParsedCriteria.suggestedDescription || currentParsedCriteria.interpretation || ""
        });
        renderScreenerResults(quickScreen);
        showSaveConfigurationForm();
      });
    }

    if (runBtn) {
      runBtn.addEventListener("click", handleRunAndSaveAiScreen);
    }
  }

  let isAiInterpreting = false;

  async function handleAiScreenerSend() {
    if (isAiInterpreting) return;
    const promptInput = document.getElementById("ai-screener-prompt");
    const sendBtn = document.getElementById("ai-screener-send-btn");
    const interpretationCard = document.getElementById("ai-interpretation-card");
    const interpretationText = document.getElementById("ai-interpretation-text");
    const saveForm = document.getElementById("ai-screener-save-form");

    if (!promptInput) return;
    const userWords = promptInput.value.trim();
    if (!userWords) {
      alert("Please enter what kind of companies or indicators you want to screen.");
      promptInput.focus();
      return;
    }

    isAiInterpreting = true;
    if (sendBtn) {
      sendBtn.setAttribute("aria-busy", "true");
      sendBtn.innerHTML = `<span>Interpreting with Stocks 360 AI...</span>`;
    }

    try {
      if (typeof StocksGeminiAI !== "undefined") {
        currentParsedCriteria = await StocksGeminiAI.parseScreenerQuery(userWords);
      }
    } catch (e) {
      console.warn("AI interpretation failed, using fallback:", e);
    } finally {
      isAiInterpreting = false;
      if (sendBtn) {
        sendBtn.removeAttribute("aria-busy");
        sendBtn.innerHTML = `<span>Interpret Your Text with AI</span>`;
      }
    }

    if (!currentParsedCriteria) {
      alert("Could not process query. Please try rephrasing.");
      return;
    }

    if (interpretationCard && interpretationText) {
      interpretationText.textContent = currentParsedCriteria.interpretation;
      interpretationCard.hidden = false;
      showSaveConfigurationForm();
      interpretationCard.scrollIntoView({ behavior: "smooth", block: "nearest" });
    }
  }

  function showSaveConfigurationForm() {
    const saveForm = document.getElementById("ai-screener-save-form");
    const nameInput = document.getElementById("ai-screen-name");
    const descInput = document.getElementById("ai-screen-desc");

    if (!saveForm || !currentParsedCriteria) return;

    if (nameInput) {
      nameInput.value = currentParsedCriteria.suggestedName || "My Custom Stock Screener";
    }
    if (descInput) {
      descInput.value = "";
    }

    saveForm.hidden = false;
  }

  function buildAiScreenObject(criteria, meta) {
    const requestedCols = Array.isArray(criteria.requestedColumns) ? criteria.requestedColumns.slice() : [];
    const filters = Array.isArray(criteria.filters) ? criteria.filters : [];
    const queryText = typeof criteria.queryText === "string" ? criteria.queryText.trim() : "";
    let customAst = null;
    if (queryText) {
      const astRes = parseQueryTextToRules(queryText);
      if (astRes && astRes.ok && astRes.ast) {
        customAst = astRes.ast;
        astRes.fields.forEach((f) => {
          if (!requestedCols.includes(f)) requestedCols.push(f);
        });
      }
    }
    return Object.assign({
      requestedColumns: requestedCols,
      filters: filters,
      ...(queryText ? { queryText } : {}),
      ...(customAst ? { customAst } : {})
    }, meta || {});
  }

  async function handleRunAndSaveAiScreen() {
    if (!currentParsedCriteria) return;

    const doRunAndSave = async () => {
      const nameInput = document.getElementById("ai-screen-name");
      const descInput = document.getElementById("ai-screen-desc");
      const visEl = document.querySelector('input[name="ai-screen-visibility"]:checked');

      const screenName = (nameInput ? nameInput.value.trim() : "") || "Stocks 360 Strategy";
      const screenDesc = descInput ? descInput.value.trim() : "";
      const isPublic = visEl ? visEl.value === "public" : false;

      const user = typeof StocksAuth !== "undefined" ? StocksAuth.getCurrentUser() : null;
      if (!user) return;

      const screenObj = buildAiScreenObject(currentParsedCriteria, {
        id: "screen_" + Date.now().toString(36) + "_" + Math.random().toString(36).substr(2, 4),
        userId: user.uid,
        author: user.displayName || user.email.split("@")[0],
        name: screenName,
        description: screenDesc,
        isPublic: isPublic,
        createdAt: Date.now()
      });

      await persistScreener(screenObj);
      renderScreenerResults(screenObj);
    };

    const user = typeof StocksAuth !== "undefined" ? StocksAuth.getCurrentUser() : null;
    if (!user && typeof StocksAuth !== "undefined") {
      StocksAuth.requireAuth(() => {
        doRunAndSave();
      });
      return;
    }

    await doRunAndSave();
  }

  // ---------- PERSISTENCE (FIRESTORE & LOCAL) ----------
  async function persistScreener(screenObj) {
    savedScreenersCache.unshift(screenObj);
    try {
      localStorage.setItem("stocks360_saved_screeners", JSON.stringify(savedScreenersCache));
    } catch (_) {}

    if (typeof StocksFirebase !== "undefined" && StocksFirebase.isReady()) {
      try {
        await StocksFirebase.getDb()
          .collection("screeners")
          .doc(screenObj.id)
          .set(screenObj);
      } catch (e) {
        console.warn("Failed to save screener in Firestore:", e);
      }
    }
  }

  async function loadSavedScreeners() {
    try {
      const local = JSON.parse(localStorage.getItem("stocks360_saved_screeners") || "[]");
      savedScreenersCache = local;
    } catch (_) {}

    if (typeof StocksFirebase !== "undefined" && StocksFirebase.isReady()) {
      try {
        const snap = await Promise.race([
          StocksFirebase.getDb().collection("screeners").limit(50).get(),
          new Promise((resolve) => setTimeout(() => resolve(null), 2500))
        ]);
        if (snap && !snap.empty) {
          const list = [];
          snap.forEach((doc) => list.push(doc.data()));
          savedScreenersCache = list;
          try {
            localStorage.setItem("stocks360_saved_screeners", JSON.stringify(list));
          } catch (_) {}
          if (activeTab === "explore") {
            renderExploreCards();
          }
        }
      } catch (_) {}
    }
  }

  async function syncFromFirestoreSingleDoc() {
    if (typeof StocksFirebase !== "undefined" && StocksFirebase.isReady()) {
      try {
        const doc = await Promise.race([
          StocksFirebase.getDb().collection("site_settings").doc("stock_screener_data").get(),
          new Promise((resolve) => setTimeout(() => resolve(null), 1800))
        ]);
        if (doc && doc.exists) {
          const data = doc.data();
          if (data && data.topStocksJson) {
            const topUpdates = JSON.parse(data.topStocksJson);
            if (Array.isArray(topUpdates) && Array.isArray(window.STOCKS_SCREENER_DATASET)) {
              const updateMap = new Map(topUpdates.map((u) => [String(u.symbol || "").toUpperCase(), u]));
              window.STOCKS_SCREENER_DATASET.forEach((s) => {
                const u = updateMap.get(String(s.symbol || "").toUpperCase());
                if (u && typeof u.cmp === "number" && u.cmp > 0) {
                  s.cmp = u.cmp;
                  if (typeof u.dayChangePct === "number") s.dayChangePct = u.dayChangePct;
                  if (typeof u.isGain === "boolean") s.isGain = u.isGain;
                }
              });
            }
          } else if (data && data.stocksJson && (!Array.isArray(window.STOCKS_SCREENER_DATASET) || window.STOCKS_SCREENER_DATASET.length === 0)) {
            const parsed = JSON.parse(data.stocksJson);
            if (Array.isArray(parsed) && parsed.length > 0) {
              window.STOCKS_SCREENER_DATASET = parsed;
            }
          }
        }
      } catch (_) {}
    }
  }

  // ---------- SCREENER EXECUTION & TABLE RENDERING ----------
  function executeFilters(stocks, filters) {
    if (!Array.isArray(filters) || filters.length === 0) {
      return stocks;
    }

    return stocks.filter((stock) => {
      return filters.every((rule) => {
        const field = rule.field;
        const op = rule.operator;
        const targetVal = rule.value;

        // Custom computed checks
        if (field === "cmp_vs_dma200") {
          if (!(stock.cmp > 0) || !(stock.dma200 > 0)) return false;
          return op === ">" ? stock.cmp > stock.dma200 : stock.cmp <= stock.dma200;
        }
        if (field === "cmp_vs_dma50") {
          if (!(stock.cmp > 0) || !(stock.dma50 > 0)) return false;
          return op === ">" ? stock.cmp > stock.dma50 : stock.cmp <= stock.dma50;
        }
        if (field === "cmp_vs_ema20") {
          if (!(stock.cmp > 0) || !(stock.ema20 > 0)) return false;
          return op === ">" ? stock.cmp > stock.ema20 : stock.cmp <= stock.ema20;
        }
        if (field === "cmp_vs_ema50") {
          if (!(stock.cmp > 0) || !(stock.ema50 > 0)) return false;
          return op === ">" ? stock.cmp > stock.ema50 : stock.cmp <= stock.ema50;
        }
        if (field === "cmp_vs_ema200") {
          if (!(stock.cmp > 0) || !(stock.ema200 > 0)) return false;
          return op === ">" ? stock.cmp > stock.ema200 : stock.cmp <= stock.ema200;
        }
        if (field === "ema50_vs_ema200") {
          if (!(stock.ema50 > 0) || !(stock.ema200 > 0)) return false;
          return op === ">" ? stock.ema50 > stock.ema200 : stock.ema50 <= stock.ema200;
        }

        const stockVal = stock[field];
        if (stockVal === undefined || stockVal === null || stockVal === "") return false;
        if ((field === "pe" || field === "marketCapCr") && Number(stockVal) <= 0) return false;

        switch (op) {
          case ">":
            return Number(stockVal) > Number(targetVal);
          case ">=":
            return Number(stockVal) >= Number(targetVal);
          case "<":
            return Number(stockVal) < Number(targetVal);
          case "<=":
            return Number(stockVal) <= Number(targetVal);
          case "==":
          case "=":
            if (typeof stockVal === "string") {
              return String(stockVal).toLowerCase() === String(targetVal).toLowerCase();
            }
            return stockVal === targetVal;
          default:
            return true;
        }
      });
    });
  }

  function sortScreenerStocks(stocks, sortState) {
    return stocks.slice().sort((a, b) => {
      if (!sortState || !sortState.key) {
        const mDiff = (Number(b.marketCapCr) || 0) - (Number(a.marketCapCr) || 0);
        if (mDiff !== 0) return mDiff;
        return ((Number(b.cmp) || 0) * (Number(b.volume) || 0)) - ((Number(a.cmp) || 0) * (Number(a.volume) || 0));
      }

      const { key, dir } = sortState;
      const mult = dir === "asc" ? 1 : -1;

      if (key === "symbol") {
        const aName = String(a.name || a.symbol || "");
        const bName = String(b.name || b.symbol || "");
        return aName.localeCompare(bName) * mult;
      }

      const aVal = a[key];
      const bVal = b[key];
      const aMissing = aVal === undefined || aVal === null || aVal === "" || (typeof aVal === "number" && Number.isNaN(aVal));
      const bMissing = bVal === undefined || bVal === null || bVal === "" || (typeof bVal === "number" && Number.isNaN(bVal));
      if (aMissing && bMissing) return 0;
      if (aMissing) return 1;
      if (bMissing) return -1;

      if (typeof aVal === "boolean" || typeof bVal === "boolean") {
        return ((aVal ? 1 : 0) - (bVal ? 1 : 0)) * mult;
      }
      if (typeof aVal === "number" && typeof bVal === "number") {
        return (aVal - bVal) * mult;
      }
      return String(aVal).localeCompare(String(bVal)) * mult;
    });
  }

  function escapeCsvCell(val) {
    const str = val === undefined || val === null ? "" : String(val);
    if (/[",\r\n]/.test(str)) {
      return '"' + str.replace(/"/g, '""') + '"';
    }
    return str;
  }

  function exportScreenerCsv(screenObj, activeCols, stocks) {
    if (!stocks || stocks.length === 0) {
      alert("No matching stocks to export.");
      return;
    }

    const headers = [];
    activeCols.forEach((col) => {
      if (col.key === "symbol") {
        headers.push("Symbol", "Company Name");
      } else {
        headers.push(col.label);
      }
    });

    const rows = [headers.map(escapeCsvCell).join(",")];
    stocks.forEach((st) => {
      const line = [];
      activeCols.forEach((col) => {
        if (col.key === "symbol") {
          line.push(escapeCsvCell(st.symbol || ""), escapeCsvCell(st.name || ""));
        } else if (col.key === "goldenCross") {
          line.push(escapeCsvCell(st.goldenCross ? "Active Bullish" : "Inactive"));
        } else {
          const val = st[col.key];
          line.push(escapeCsvCell(val === undefined || val === null ? "" : val));
        }
      });
      rows.push(line.join(","));
    });

    const csvContent = "\uFEFF" + rows.join("\r\n");
    const blob = new Blob([csvContent], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const slug = String((screenObj && screenObj.name) || "screener-results")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-|-$/g, "")
      .slice(0, 48) || "screener-results";
    const dateTag = new Date().toISOString().slice(0, 10);

    const link = document.createElement("a");
    link.href = url;
    link.download = `stocks360-${slug}-${dateTag}.csv`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  function renderScreenerResults(screenObj, options) {
    const opts = options || {};
    if (!opts.preserveSort) {
      currentSortState = null;
    }

    const resultsContainer = document.getElementById("screener-results-section");
    if (!resultsContainer) return;

    resultsContainer.hidden = false;
    if (!opts.skipScroll) {
      resultsContainer.scrollIntoView({ behavior: "smooth", block: "start" });
    }

    const dataset = (typeof window !== "undefined" && Array.isArray(window.STOCKS_SCREENER_DATASET) && window.STOCKS_SCREENER_DATASET.length > 0)
      ? window.STOCKS_SCREENER_DATASET
      : ((typeof STOCKS_SCREENER_DATASET !== "undefined") ? STOCKS_SCREENER_DATASET : []);
    let activeAst = screenObj && screenObj.customAst ? screenObj.customAst : null;
    if (!activeAst && screenObj && typeof screenObj.queryText === "string" && screenObj.queryText.trim()) {
      const reParsed = parseQueryTextToRules(screenObj.queryText);
      if (reParsed && reParsed.ok && reParsed.ast) activeAst = reParsed.ast;
    }
    const filteredStocks = activeAst
      ? dataset.filter((stock) => evalAstNode(activeAst, stock))
      : executeFilters(dataset, screenObj.filters);
    const matchedStocks = sortScreenerStocks(filteredStocks, currentSortState);

    // Dynamic Columns:
    // User Requirement: "fetch only the filters the user asked and along with that it has to fetch the current market price which was last updated"
    const requestedCols = Array.isArray(screenObj.requestedColumns) ? screenObj.requestedColumns : [];
    
    // Always included fixed core columns:
    const baseColumns = [
      { key: "symbol", label: "Symbol / Company", category: "core" },
      { key: "cmp", label: "Current Market Price (CMP)", category: "price" }
    ];

    // Requested custom filter columns
    const dynamicColumns = [];
    const seen = new Set(["symbol", "cmp", "name"]);

    requestedCols.forEach((colKey) => {
      if (!seen.has(colKey) && SCREENER_METRIC_DEFINITIONS[colKey]) {
        seen.add(colKey);
        dynamicColumns.push({
          key: colKey,
          label: SCREENER_METRIC_DEFINITIONS[colKey].label,
          unit: SCREENER_METRIC_DEFINITIONS[colKey].unit
        });
      }
    });

    // Also include any fields explicitly filtered on if not already present
    (screenObj.filters || []).forEach((rule) => {
      const field = rule.field;
      if (!seen.has(field) && SCREENER_METRIC_DEFINITIONS[field]) {
        seen.add(field);
        dynamicColumns.push({
          key: field,
          label: SCREENER_METRIC_DEFINITIONS[field].label,
          unit: SCREENER_METRIC_DEFINITIONS[field].unit
        });
      }
    });

    const activeCols = baseColumns.concat(dynamicColumns);

    // Build Accessible HTML Table
    let tableRows = "";
    const displayLimit = 200;
    const displayedStocks = matchedStocks.slice(0, displayLimit);

    if (matchedStocks.length === 0) {
      tableRows = `
        <tr>
          <td colspan="${activeCols.length}" style="text-align:center; padding:32px 16px; color:#64748b;">
            <p style="font-size:1.1rem; font-weight:600; color:#1e293b; margin-bottom:6px;">No stocks currently match all criteria</p>
            <p style="font-size:0.92rem;">Try relaxing your thresholds (e.g. lowering ROE/ROCE or removing restrictive filters).</p>
          </td>
        </tr>
      `;
    } else {
      tableRows = displayedStocks
        .map((st, idx) => {
          let cells = "";
          activeCols.forEach((col) => {
            if (col.key === "symbol") {
              cells += `
                <td style="font-weight:700; color:#1e293b;">
                  <div><a href="index.html?symbol=${encodeURIComponent(st.symbol)}" style="color:#2563eb; text-decoration:none; font-weight:700;" title="View detailed analysis for ${escapeHtml(st.name)}">${escapeHtml(st.name)} (${escapeHtml(st.symbol)})</a></div>
                </td>
              `;
            } else if (col.key === "cmp") {
              cells += `
                <td style="font-weight:700; color:#2563eb; white-space:nowrap;">
                  <div>₹${st.cmp.toLocaleString("en-IN", { minimumFractionDigits: 2 })}</div>
                  <div style="font-size:0.75rem; font-weight:400; color:#64748b;">Last Updated: ${escapeHtml(st.lastUpdated)}</div>
                </td>
              `;
            } else if (col.key === "goldenCross") {
              cells += `
                <td>
                  <span class="badge ${st.goldenCross ? "badge-success" : "badge-neutral"}" style="font-size:0.8rem; padding:4px 8px; border-radius:4px;">
                    ${st.goldenCross ? "Active Bullish" : "Inactive"}
                  </span>
                </td>
              `;
            } else {
              const val = st[col.key];
              let formatted = "--";
              if (val !== undefined && val !== null) {
                if (typeof val === "number") {
                  formatted = val.toLocaleString("en-IN") + (col.unit && col.unit !== "₹" && col.unit !== "x" ? " " + col.unit : (col.unit === "%" ? "%" : ""));
                } else {
                  formatted = String(val);
                }
              }
              cells += `<td>${escapeHtml(formatted)}</td>`;
            }
          });
          return `<tr class="${idx % 2 === 0 ? "even" : "odd"}">${cells}</tr>`;
        })
        .join("");
    }

    const appliedFiltersBadges = (screenObj.filters || [])
      .map(
        (f) =>
          `<span class="filter-pill-badge" style="display:inline-block; font-size:0.82rem; padding:4px 10px; background:#eff6ff; color:#1e40af; border:1px solid #bfdbfe; border-radius:999px; margin:2px 4px 2px 0;">${escapeHtml(
            f.label || f.field
          )}</span>`
      )
      .join("");

    const urlParams = new URLSearchParams(window.location.search);
    const openedFromProfile = urlParams.get("from") === "profile";
    const curAuthUser = (typeof StocksAuth !== "undefined" && typeof StocksAuth.getCurrentUser === "function") ? StocksAuth.getCurrentUser() : null;
    const isAlreadySavedByMe = Boolean(
      screenObj &&
      screenObj.id &&
      savedScreenersCache.some((s) => s && s.id === screenObj.id && (!curAuthUser || !s.userId || s.userId === curAuthUser.uid))
    );
    const hideSaveAndCommunityBadge = openedFromProfile || isAlreadySavedByMe;

    resultsContainer.innerHTML = `
      <div class="results-header-box" style="margin-bottom: 18px; padding: 18px; background: #ffffff; border-radius: 12px; border: 1px solid #e2e8f0; box-shadow: 0 1px 3px rgba(0,0,0,0.05);">
        <div style="display:flex; justify-content:space-between; align-items:flex-start; flex-wrap:wrap; gap:12px;">
          <div>
            ${hideSaveAndCommunityBadge ? "" : `
            <div style="display:flex; align-items:center; gap:8px;">
              <span class="badge ${screenObj.isPublic ? "badge-success" : "badge-neutral"}" style="font-size:0.75rem;">
                ${screenObj.isPublic ? "Public Community Screen" : "Private Screen"}
              </span>
              <span style="font-size:0.82rem; color:#64748b;">Created by <strong>${escapeHtml(screenObj.author || "Learner")}</strong></span>
            </div>`}
            <h2 id="screener-results-title" style="margin-top:${hideSaveAndCommunityBadge ? "0" : "6px"}; font-size:1.45rem; color:#0f172a;">${escapeHtml(screenObj.name)}</h2>
            ${screenObj.description ? `<p style="color:#475569; font-size:0.95rem; margin-top:4px;">${escapeHtml(screenObj.description)}</p>` : ""}
          </div>
          
          <div style="display:flex; gap:8px; flex-wrap:wrap;">
            <button type="button" class="btn-secondary" id="btn-export-csv" aria-label="Export matching screener results to CSV" ${matchedStocks.length === 0 ? "disabled" : ""}>
              Export CSV
            </button>
            <button type="button" class="btn-secondary" id="btn-audio-read-results" aria-label="Listen to screener results summary">
              Read Results Aloud
            </button>
            ${hideSaveAndCommunityBadge ? "" : `
            <button type="button" class="btn-primary" id="btn-save-as-mine">
              Save to My Screens
            </button>`}
          </div>
        </div>

        <div style="margin-top: 14px; padding-top: 12px; border-top: 1px solid #f1f5f9;">
          <strong style="font-size:0.85rem; color:#64748b;">Applied Screen Rules:</strong>
          <div style="margin-top:6px;">${appliedFiltersBadges || "<span style='color:#64748b;'>None</span>"}</div>
        </div>

        <div style="margin-top: 10px; font-size: 0.95rem; font-weight: 600; color: #1e293b;">
          Found <span style="color:#2563eb;">${matchedStocks.length}</span> companies matching your criteria out of ${dataset.length} stocks.${matchedStocks.length > displayLimit ? ` <span style="font-weight:400; color:#64748b; font-size:0.85rem;">(Showing top ${displayLimit}; Export CSV includes all ${matchedStocks.length}.)</span>` : ""}
        </div>
      </div>

      <!-- ACCESSIBLE RESPONSIVE DATA TABLE -->
      <div class="table-responsive-wrapper" style="overflow-x:auto; background:#ffffff; border-radius:12px; border:1px solid #e2e8f0;">
        <table class="stocks360-data-table" style="width:100%; border-collapse:collapse; font-size:0.94rem;">
          <caption class="sr-only">Stock Screener Results for ${escapeHtml(screenObj.name)}</caption>
          <thead>
            <tr style="background:#f8fafc; border-bottom:2px solid #cbd5e1; text-align:left;">
              ${activeCols
                .map((c) => {
                  const isSorted = currentSortState && currentSortState.key === c.key;
                  const ariaSort = isSorted
                    ? (currentSortState.dir === "asc" ? "ascending" : "descending")
                    : "none";
                  const arrow = isSorted
                    ? (currentSortState.dir === "asc" ? "(Asc)" : "(Desc)")
                    : "";
                  return `<th scope="col" aria-sort="${ariaSort}" style="padding:12px 14px; font-weight:700; color:#334155; white-space:nowrap;">
                    <button type="button" class="screener-sort-btn" data-sort-key="${escapeHtml(c.key)}" style="background:none; border:none; padding:0; font:inherit; color:inherit; cursor:pointer; display:inline-flex; align-items:center; gap:6px;">
                      <span>${escapeHtml(c.label)}</span>
                      ${arrow ? `<span aria-hidden="true" style="font-size:0.78rem; color:#2563eb;">${arrow}</span>` : ""}
                    </button>
                  </th>`;
                })
                .join("")}
            </tr>
          </thead>
          <tbody>
            ${tableRows}
          </tbody>
        </table>
      </div>
    `;

    // Clickable column sorting
    resultsContainer.querySelectorAll(".screener-sort-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        const key = btn.getAttribute("data-sort-key");
        if (!key) return;
        if (currentSortState && currentSortState.key === key) {
          currentSortState = { key, dir: currentSortState.dir === "desc" ? "asc" : "desc" };
        } else {
          const defaultAsc = key === "symbol" || key === "sector" || key === "fibZone" || key === "techRating";
          currentSortState = { key, dir: defaultAsc ? "asc" : "desc" };
        }
        renderScreenerResults(screenObj, { preserveSort: true, skipScroll: true });
      });
    });

    // Export CSV
    const exportCsvBtn = document.getElementById("btn-export-csv");
    if (exportCsvBtn) {
      exportCsvBtn.addEventListener("click", () => {
        exportScreenerCsv(screenObj, activeCols, matchedStocks);
      });
    }

    // Audio read aloud for accessibility
    const audioBtn = document.getElementById("btn-audio-read-results");
    if (audioBtn) {
      audioBtn.addEventListener("click", () => {
        const summaryText = `Screener results for ${screenObj.name}. Found ${matchedStocks.length} matching companies. Top matches include ${matchedStocks.slice(0, 3).map((s) => s.name + " at " + s.cmp + " rupees").join(", ")}.`;
        if (typeof window.speakWithPitch === "function") {
          window.speakWithPitch(summaryText, true);
        } else if ("speechSynthesis" in window) {
          const u = new SpeechSynthesisUtterance(summaryText);
          window.speechSynthesis.speak(u);
        }
      });
    }

    const saveMineBtn = document.getElementById("btn-save-as-mine");
    if (saveMineBtn) {
      saveMineBtn.addEventListener("click", () => {
        if (typeof StocksAuth !== "undefined") {
          StocksAuth.requireAuth(async (user) => {
            const clone = Object.assign({}, screenObj, {
              id: "screen_" + Date.now().toString(36),
              userId: user.uid,
              author: user.displayName || user.email.split("@")[0],
              createdAt: Date.now()
            });
            await persistScreener(clone);
            alert("Saved to your personal screeners list!");
          });
        }
      });
    }
  }

  // ---------- MANUAL SCREENER (TWO-WAY QUERY EDITOR + GROUPED RULE BUILDER) ----------
  const METRIC_QUERY_ALIASES = {
    price: "cmp", mcap: "marketCapCr", marketcap: "marketCapCr",
    pe: "pe", pb: "pb", roe: "roePct", roce: "rocePct",
    opm: "opmPct", npm: "npmPct", salesgrowth: "salesGrowthPct", profitgrowth: "profitGrowthPct",
    ocf: "ocfCr", fii: "fiiPct", dii: "diiPct", promoter: "promoterPct", promoterholding: "promoterPct",
    sales: "ttmSalesCr", ttmsales: "ttmSalesCr", pat: "ttmPatCr", netprofit: "ttmPatCr", ttmnpat: "ttmPatCr",
    eps: "ttmEps", ttmeps: "ttmEps", bv: "bookValue", bookvalue: "bookValue",
    ps: "priceToSales", pricetosales: "priceToSales",
    pocf: "priceToOcf", pricetoocf: "priceToOcf", pcfo: "priceToOcf",
    peg: "pegRatio", pegratio: "pegRatio",
    below52whigh: "pctBelow52wHigh", off52whigh: "pctBelow52wHigh", dist52w: "pctBelow52wHigh",
    fcf: "freeCashFlowCr", freecashflow: "freeCashFlowCr",
    icr: "interestCoverage", interestcoverage: "interestCoverage",
    currentratio: "currentRatio",
    sales3y: "salesCagr3y", salescagr3y: "salesCagr3y",
    profit3y: "profitCagr3y", profitcagr3y: "profitCagr3y",
    sales5y: "salesCagr5y", salescagr5y: "salesCagr5y",
    profit5y: "profitCagr5y", profitcagr5y: "profitCagr5y",
    evebitda: "evToEbitda", pfcf: "priceToFcf", pricetofcf: "priceToFcf",
    debtebitda: "debtToEbitda", debttoebitda: "debtToEbitda",
    debt: "debtToEquity", debtequity: "debtToEquity", de: "debtToEquity",
    rsi: "rsi14", adx: "adx14", macd: "macdHist", atr: "atrPct",
    stoch: "stochK", roc: "roc14", bb: "bbPct",
    dma50: "dma50", dma200: "dma200", sma20: "sma20",
    ema20: "ema20", ema50: "ema50", ema200: "ema200",
    delivery: "deliveryPct", prevdelivery: "prevDeliveryPct", delivchg: "deliveryChangePct",
    volchg: "volumeChangePct", vol5d: "volAvg5d", vol10d: "volAvg10d", vol20d: "volAvg20d",
    deliv5d: "deliveryAvg5d", deliv10d: "deliveryAvg10d", deliv20d: "deliveryAvg20d",
    volumesurge: "volumeSurge", qvt: "qvtOverall"
  };

  function resolveMetricKey(rawToken) {
    const clean = String(rawToken || "").trim();
    if (!clean) return null;
    if (SCREENER_METRIC_DEFINITIONS[clean]) return clean;
    const lower = clean.toLowerCase();
    for (const k of Object.keys(SCREENER_METRIC_DEFINITIONS)) {
      if (k.toLowerCase() === lower) return k;
      const lbl = (SCREENER_METRIC_DEFINITIONS[k].label || "").toLowerCase();
      if (lbl === lower) return k;
    }
    const compact = lower.replace(/[^a-z0-9]/g, "");
    if (METRIC_QUERY_ALIASES[compact]) return METRIC_QUERY_ALIASES[compact];
    return null;
  }

  function syncQueryTextFromRules() {
    const queryEl = document.getElementById("manual-query-input");
    const statusEl = document.getElementById("manual-query-status");
    if (!queryEl) return;
    queryEl.value = manualRules
      .map((r) => `${r.field} ${r.operator === "==" ? "=" : r.operator} ${r.value}`)
      .join(" AND ");
    if (statusEl) {
      statusEl.style.color = "#475569";
      statusEl.textContent = manualRules.length > 0 ? `${manualRules.length} condition(s) ready.` : "";
    }
  }

  function tokenizeScreenerQuery(input) {
    const tokens = [];
    let i = 0;
    const str = String(input || "");
    while (i < str.length) {
      const ch = str[i];
      if (/\s/.test(ch)) { i++; continue; }
      if (ch === "(" || ch === ")" || ch === "+" || ch === "-" || ch === "*" || ch === "/") {
        tokens.push({ type: "PUNCT", value: ch });
        i++;
        continue;
      }
      const two = str.slice(i, i + 2);
      if (two === ">=" || two === "<=" || two === "==" || two === "!=" || two === "&&" || two === "||") {
        if (two === "&&") tokens.push({ type: "LOGIC", value: "AND" });
        else if (two === "||") tokens.push({ type: "LOGIC", value: "OR" });
        else tokens.push({ type: "CMP_OP", value: two });
        i += 2;
        continue;
      }
      if (ch === ">" || ch === "<" || ch === "=") {
        tokens.push({ type: "CMP_OP", value: ch === "=" ? "==" : ch });
        i++;
        continue;
      }
      if (ch === '"' || ch === "'") {
        const quote = ch;
        i++;
        let val = "";
        while (i < str.length && str[i] !== quote) {
          val += str[i++];
        }
        if (i >= str.length) throw new Error("Unclosed quoted string.");
        i++;
        tokens.push({ type: "STRING", value: val });
        continue;
      }
      if (/[0-9.]/.test(ch)) {
        let numStr = "";
        while (i < str.length && /[0-9.]/.test(str[i])) numStr += str[i++];
        if (str[i] === "%") i++;
        const num = Number(numStr);
        if (!Number.isFinite(num)) throw new Error(`Invalid number "${numStr}".`);
        tokens.push({ type: "NUMBER", value: num });
        continue;
      }
      if (/[A-Za-z_]/.test(ch)) {
        let word = "";
        while (i < str.length && /[A-Za-z0-9_]/.test(str[i])) word += str[i++];
        const upper = word.toUpperCase();
        if (upper === "AND" || upper === "OR") {
          tokens.push({ type: "LOGIC", value: upper });
        } else if (upper === "TRUE" || upper === "FALSE") {
          tokens.push({ type: "BOOL", value: upper === "TRUE" });
        } else {
          tokens.push({ type: "IDENT", value: word });
        }
        continue;
      }
      throw new Error(`Unexpected character "${ch}" in query.`);
    }
    return tokens;
  }

  function parseQueryTextToRules(rawText) {
    const text = String(rawText || "").trim();
    if (!text) return { ok: true, ast: null, fields: [], rules: [] };
    try {
      const tokens = tokenizeScreenerQuery(text);
      if (tokens.length === 0) return { ok: true, ast: null, fields: [], rules: [] };
      let pos = 0;
      const fields = new Set();
      const peek = () => tokens[pos] || null;
      const consume = () => tokens[pos++];

      function parseOr() {
        let left = parseAnd();
        while (peek() && peek().type === "LOGIC" && peek().value === "OR") {
          consume();
          const right = parseAnd();
          left = { type: "OR", left, right };
        }
        return left;
      }

      function parseAnd() {
        let left = parsePrimary();
        while (peek() && peek().type === "LOGIC" && peek().value === "AND") {
          consume();
          const right = parsePrimary();
          left = { type: "AND", left, right };
        }
        return left;
      }

      function parsePrimary() {
        const t = peek();
        if (!t) throw new Error("Unexpected end of query.");
        if (t.type === "PUNCT" && t.value === "(") {
          // Look ahead: could be grouped logic `(a < 1 OR b > 2)` or arithmetic `(a + b) > 5`
          const saved = pos;
          consume();
          try {
            const inner = parseOr();
            if (peek() && peek().type === "PUNCT" && peek().value === ")") {
              consume();
              if (!peek() || peek().type !== "CMP_OP") {
                return inner;
              }
            }
          } catch (_) {
            // Fall through and try as arithmetic expression comparison
          }
          pos = saved;
        }
        return parseComparison();
      }

      function parseComparison() {
        const left = parseExpr();
        const opTok = peek();
        if (!opTok || opTok.type !== "CMP_OP") {
          throw new Error("Expected comparison operator (<, <=, >, >=, =).");
        }
        consume();
        const right = parseExpr();
        return { type: "CMP", op: opTok.value, left, right };
      }

      function parseExpr() {
        let node = parseTerm();
        while (peek() && peek().type === "PUNCT" && (peek().value === "+" || peek().value === "-")) {
          const op = consume().value;
          const right = parseTerm();
          node = { type: "BIN", op, left: node, right };
        }
        return node;
      }

      function parseTerm() {
        let node = parseFactor();
        while (peek() && peek().type === "PUNCT" && (peek().value === "*" || peek().value === "/")) {
          const op = consume().value;
          const right = parseFactor();
          node = { type: "BIN", op, left: node, right };
        }
        return node;
      }

      function parseFactor() {
        const t = peek();
        if (!t) throw new Error("Unexpected end of expression.");
        if (t.type === "PUNCT" && t.value === "-") {
          consume();
          return { type: "NEG", expr: parseFactor() };
        }
        if (t.type === "PUNCT" && t.value === "(") {
          consume();
          const inner = parseExpr();
          if (!peek() || peek().type !== "PUNCT" || peek().value !== ")") {
            throw new Error("Missing closing parenthesis ')'.");
          }
          consume();
          return inner;
        }
        if (t.type === "NUMBER" || t.type === "BOOL" || t.type === "STRING") {
          consume();
          return { type: "LIT", value: t.value };
        }
        if (t.type === "IDENT") {
          consume();
          const key = resolveMetricKey(t.value);
          if (!key) {
            throw new Error(`Unknown metric "${t.value}". Check Available Metrics Reference below.`);
          }
          fields.add(key);
          return { type: "FIELD", key };
        }
        throw new Error(`Unexpected token "${t.value}".`);
      }

      const ast = parseOr();
      if (pos < tokens.length) {
        throw new Error(`Unexpected token "${tokens[pos].value}". Missing AND / OR?`);
      }
      const fieldList = Array.from(fields);
      return {
        ok: true,
        ast,
        fields: fieldList,
        rules: fieldList.map((f) => ({ field: f, operator: ">=", value: "" }))
      };
    } catch (err) {
      return { ok: false, error: err && err.message ? err.message : "Invalid query syntax." };
    }
  }

  function evalAstExpr(node, stock) {
    if (!node) return null;
    if (node.type === "LIT") return node.value;
    if (node.type === "FIELD") {
      const v = stock[node.key];
      if (v === undefined || v === null || v === "") return null;
      if ((node.key === "pe" || node.key === "marketCapCr") && Number(v) <= 0) return null;
      return v;
    }
    if (node.type === "NEG") {
      const v = evalAstExpr(node.expr, stock);
      return typeof v === "number" && Number.isFinite(v) ? -v : null;
    }
    if (node.type === "BIN") {
      const l = evalAstExpr(node.left, stock);
      const r = evalAstExpr(node.right, stock);
      if (typeof l !== "number" || typeof r !== "number" || !Number.isFinite(l) || !Number.isFinite(r)) return null;
      if (node.op === "+") return l + r;
      if (node.op === "-") return l - r;
      if (node.op === "*") return l * r;
      if (node.op === "/") return r === 0 ? null : l / r;
    }
    return null;
  }

  function evalAstNode(node, stock) {
    if (!node) return true;
    if (node.type === "AND") return evalAstNode(node.left, stock) && evalAstNode(node.right, stock);
    if (node.type === "OR") return evalAstNode(node.left, stock) || evalAstNode(node.right, stock);
    if (node.type === "CMP") {
      const l = evalAstExpr(node.left, stock);
      const r = evalAstExpr(node.right, stock);
      if (l === null || r === null) return false;
      if (typeof l === "string" || typeof r === "string") {
        const ls = String(l).toLowerCase();
        const rs = String(r).toLowerCase();
        if (node.op === "==") return ls === rs;
        if (node.op === "!=") return ls !== rs;
        return false;
      }
      if (typeof l === "boolean" || typeof r === "boolean") {
        if (node.op === "==") return Boolean(l) === Boolean(r);
        if (node.op === "!=") return Boolean(l) !== Boolean(r);
        return false;
      }
      const ln = Number(l);
      const rn = Number(r);
      if (!Number.isFinite(ln) || !Number.isFinite(rn)) return false;
      switch (node.op) {
        case ">": return ln > rn;
        case ">=": return ln >= rn;
        case "<": return ln < rn;
        case "<=": return ln <= rn;
        case "==": return ln === rn;
        case "!=": return ln !== rn;
        default: return false;
      }
    }
    return false;
  }

  function renderMetricsReference() {
    const refEl = document.getElementById("manual-metrics-ref");
    const queryEl = document.getElementById("manual-query-input");
    if (!refEl) return;
    const groups = { valuation: [], fundamental: [], technical: [], price: [], volume: [] };
    Object.keys(SCREENER_METRIC_DEFINITIONS).forEach((k) => {
      const cat = SCREENER_METRIC_DEFINITIONS[k].category || "fundamental";
      if (!groups[cat]) groups[cat] = [];
      groups[cat].push(k);
    });
    const labels = {
      valuation: "Valuation",
      fundamental: "Fundamentals",
      technical: "Technicals",
      price: "Price",
      volume: "Volume & Delivery"
    };
    refEl.innerHTML = Object.keys(groups)
      .filter((g) => groups[g].length > 0)
      .map((g) => `
        <div>
          <div style="font-size:0.76rem; font-weight:800; color:#475569; text-transform:uppercase; margin-bottom:4px;">${labels[g] || g}</div>
          <div style="display:flex; flex-wrap:wrap; gap:6px;">
            ${groups[g].map((k) => `<button type="button" class="manual-metric-chip" data-key="${k}" title="${SCREENER_METRIC_DEFINITIONS[k].label}" style="padding:3px 8px; font-size:0.78rem; font-weight:600; background:#ffffff; color:#1e293b; border:1px solid #cbd5e1; border-radius:6px; cursor:pointer;">${k} (${SCREENER_METRIC_DEFINITIONS[k].label})</button>`).join("")}
          </div>
        </div>
      `).join("");

    refEl.querySelectorAll(".manual-metric-chip").forEach((btn) => {
      btn.addEventListener("click", () => {
        if (!queryEl) return;
        const k = btn.getAttribute("data-key");
        const cur = queryEl.value.trim();
        queryEl.value = cur ? `${cur} AND ${k} > ` : `${k} > `;
        queryEl.focus();
      });
    });
  }

  function setupManualScreener() {
    const runBtn = document.getElementById("manual-run-btn");
    const saveBtn = document.getElementById("manual-save-btn");
    const clearBtn = document.getElementById("manual-clear-btn");
    const queryEl = document.getElementById("manual-query-input");
    const statusEl = document.getElementById("manual-query-status");

    renderMetricsReference();

    let activeCustomParse = null;

    if (clearBtn) {
      clearBtn.addEventListener("click", () => {
        manualRules = [];
        activeCustomParse = null;
        if (queryEl) queryEl.value = "";
        if (statusEl) {
          statusEl.style.color = "#475569";
          statusEl.textContent = "";
        }
      });
    }

    if (runBtn) {
      runBtn.addEventListener("click", () => {
        if (queryEl) {
          const res = parseQueryTextToRules(queryEl.value);
          if (!res.ok) {
            if (statusEl) {
              statusEl.style.color = "#b91c1c";
              statusEl.textContent = res.error;
            }
            queryEl.focus();
            return;
          }
          activeCustomParse = res;
          manualRules = res.rules;
        }
        if (!activeCustomParse || !activeCustomParse.ast) {
          if (statusEl) {
            statusEl.style.color = "#b91c1c";
            statusEl.textContent = "Please enter a screening query to run.";
          }
          if (queryEl) queryEl.focus();
          return;
        }
        const screenObj = {
          name: "Custom Query Screen",
          description: queryEl ? queryEl.value.trim() : "Custom query",
          requestedColumns: activeCustomParse.fields,
          filters: [],
          customAst: activeCustomParse.ast
        };
        if (statusEl) {
          const eodLabel = (Array.isArray(STOCKS_SCREENER_DATASET) && STOCKS_SCREENER_DATASET[0] && STOCKS_SCREENER_DATASET[0].lastUpdated)
            ? ` (EOD: ${STOCKS_SCREENER_DATASET[0].lastUpdated})`
            : "";
          statusEl.style.color = "#15803d";
          statusEl.textContent = `Query valid${eodLabel}`;
        }
        renderScreenerResults(screenObj);
      });
    }

    if (saveBtn) {
      saveBtn.addEventListener("click", () => {
        if (typeof StocksAuth !== "undefined") {
          StocksAuth.requireAuth(() => {
            if (queryEl) {
              const res = parseQueryTextToRules(queryEl.value);
              if (!res.ok || !res.ast) {
                if (statusEl) {
                  statusEl.style.color = "#b91c1c";
                  statusEl.textContent = res.ok ? "Please enter a query before saving." : res.error;
                }
                queryEl.focus();
                return;
              }
              activeCustomParse = res;
              manualRules = res.rules;
            }
            const screenObj = {
              name: "My Custom Strategy",
              description: queryEl ? queryEl.value.trim() : "",
              requestedColumns: activeCustomParse ? activeCustomParse.fields : [],
              filters: [],
              customAst: activeCustomParse ? activeCustomParse.ast : null
            };
            const name = prompt("Enter a name for this screener:", "My Custom Strategy");
            if (!name) return;
            screenObj.name = name;
            screenObj.isPublic = confirm("Do you want to publish this screener to the public community?\n\nClick OK for Public, Cancel for Private.");
            persistScreener(screenObj);
            renderScreenerResults(screenObj);
          });
        }
      });
    }

    // Initialize with 2 clean starter conditions
    manualRules = [
      { field: "rsi14", operator: "<=", value: 40 },
      { field: "volumeSurge", operator: ">=", value: 1.2 }
    ];
    syncQueryTextFromRules();
  }

  function addManualRuleRow(field = "rsi14", operator = "<=", value = 40) {
    manualRules.push({ field: field, operator: operator, value: value });
    renderManualRuleRows();
  }

  function buildGroupedMetricOptions() {
    const groups = { valuation: [], fundamental: [], technical: [], price: [], volume: [] };
    Object.keys(SCREENER_METRIC_DEFINITIONS).forEach((key) => {
      const cat = SCREENER_METRIC_DEFINITIONS[key].category || "fundamental";
      if (!groups[cat]) groups[cat] = [];
      groups[cat].push(key);
    });
    const labels = {
      valuation: "Valuation",
      fundamental: "Fundamentals",
      technical: "Technicals",
      price: "Price",
      volume: "Volume & Delivery"
    };
    return Object.keys(groups)
      .filter((g) => groups[g].length > 0)
      .map((g) => `<optgroup label="${labels[g] || g}">${groups[g].map((k) => `<option value="${k}">${SCREENER_METRIC_DEFINITIONS[k].label}</option>`).join("")}</optgroup>`)
      .join("");
  }

  function renderManualRuleRows(skipQuerySync) {
    const container = document.getElementById("manual-rules-container");
    if (!container) return;
    if (!skipQuerySync) syncQueryTextFromRules();

    if (manualRules.length === 0) {
      container.innerHTML = `
        <div style="padding: 18px; text-align: center; color: #64748b; background: #f8fafc; border-radius: 8px; border: 1px dashed #cbd5e1;">
          No filter rules added yet. Type a query above or click <strong>Add Condition</strong> below.
        </div>
      `;
      return;
    }

    const metricOptions = buildGroupedMetricOptions();

    container.innerHTML = manualRules
      .map((rule, idx) => {
        return `
          <div class="manual-rule-row" data-index="${idx}" style="display:flex; flex-wrap:wrap; gap:10px; align-items:center; margin-bottom:12px; padding:12px; background:#f8fafc; border:1px solid #e2e8f0; border-radius:8px;">
            <div style="flex: 2; min-width: 220px;">
              <label for="manual-metric-${idx}" class="sr-only">Metric or Indicator</label>
              <select id="manual-metric-${idx}" class="form-select rule-metric-select" style="width:100%; padding:8px 12px; border-radius:6px; border:1px solid #cbd5e1;">
                ${metricOptions}
              </select>
            </div>

            <div style="flex: 1; min-width: 90px;">
              <label for="manual-op-${idx}" class="sr-only">Operator</label>
              <select id="manual-op-${idx}" class="form-select rule-op-select" style="width:100%; padding:8px 12px; border-radius:6px; border:1px solid #cbd5e1;">
                <option value=">=">&gt;= (Greater or Equal)</option>
                <option value=">">&gt; (Greater than)</option>
                <option value="<=">&lt;= (Less or Equal)</option>
                <option value="<">&lt; (Less than)</option>
                <option value="==">= (Equal to)</option>
              </select>
            </div>

            <div style="flex: 1.5; min-width: 140px;">
              <label for="manual-val-${idx}" class="sr-only">Target Value</label>
              <input type="text" id="manual-val-${idx}" class="form-input rule-val-input" value="${rule.value !== undefined ? rule.value : ""}" placeholder="e.g. 15" style="width:100%; padding:8px 12px; border-radius:6px; border:1px solid #cbd5e1;">
            </div>

            <button type="button" class="btn-remove-rule" data-index="${idx}" aria-label="Remove this condition" style="background:#fee2e2; color:#dc2626; border:1px solid #fecaca; padding:8px 12px; border-radius:6px; cursor:pointer; font-weight:700;">
              Remove
            </button>
          </div>
        `;
      })
      .join("");

    // Set select values
    manualRules.forEach((rule, idx) => {
      const metricEl = document.getElementById(`manual-metric-${idx}`);
      const opEl = document.getElementById(`manual-op-${idx}`);
      if (metricEl) metricEl.value = rule.field;
      if (opEl) opEl.value = rule.operator;
    });

    // Wire change handlers with two-way sync to query editor
    container.querySelectorAll(".rule-metric-select").forEach((sel) => {
      sel.addEventListener("change", function () {
        const idx = parseInt(this.closest(".manual-rule-row").getAttribute("data-index"), 10);
        manualRules[idx].field = this.value;
        syncQueryTextFromRules();
      });
    });

    container.querySelectorAll(".rule-op-select").forEach((sel) => {
      sel.addEventListener("change", function () {
        const idx = parseInt(this.closest(".manual-rule-row").getAttribute("data-index"), 10);
        manualRules[idx].operator = this.value;
        syncQueryTextFromRules();
      });
    });

    container.querySelectorAll(".rule-val-input").forEach((inp) => {
      inp.addEventListener("input", function () {
        const idx = parseInt(this.closest(".manual-rule-row").getAttribute("data-index"), 10);
        const val = this.value.trim();
        manualRules[idx].value = isNaN(val) ? val : parseFloat(val);
        syncQueryTextFromRules();
      });
    });

    container.querySelectorAll(".btn-remove-rule").forEach((btn) => {
      btn.addEventListener("click", function () {
        const idx = parseInt(this.getAttribute("data-index"), 10);
        manualRules.splice(idx, 1);
        renderManualRuleRows();
      });
    });
  }

  function extractManualScreenObj() {
    const filters = [];
    const requestedColumns = [];

    manualRules.forEach((r) => {
      const def = SCREENER_METRIC_DEFINITIONS[r.field];
      const label = def ? `${def.label} ${r.operator} ${r.value}` : `${r.field} ${r.operator} ${r.value}`;
      filters.push({
        field: r.field,
        operator: r.operator,
        value: r.value,
        label: label
      });
      requestedColumns.push(r.field);
    });

    return {
      id: "manual_" + Date.now().toString(36),
      name: "Manual Filter Strategy",
      description: "Custom rule-based screen created via rule builder.",
      isPublic: false,
      author: "Learner",
      requestedColumns: requestedColumns,
      filters: filters
    };
  }

  // ---------- EXPLORE COMMUNITY & SAVED SCREENS ----------
  function setupExploreSection() {
    // Handled in renderExploreCards
  }

  function formatDateDDMMYYYY(ts) {
    const d = ts ? new Date(ts) : null;
    if (!d || Number.isNaN(d.getTime())) return "";
    const dd = String(d.getDate()).padStart(2, "0");
    const mm = String(d.getMonth() + 1).padStart(2, "0");
    const yyyy = String(d.getFullYear());
    return `${dd}${mm}${yyyy}`;
  }

  function renderExploreCards() {
    const featuredGrid = document.getElementById("explore-featured-grid");
    const communityGrid = document.getElementById("explore-community-grid");
    const savedGrid = document.getElementById("explore-saved-grid");

    const user = typeof StocksAuth !== "undefined" ? StocksAuth.getCurrentUser() : null;

    // 1. Featured Screens
    if (featuredGrid) {
      featuredGrid.innerHTML = FEATURED_SCREENS.map((s) => buildScreenCardHtml(s)).join("");
    }

    // 2. Community Public Screens
    if (communityGrid) {
      const publicScreens = savedScreenersCache.filter((s) => s.isPublic);
      if (publicScreens.length === 0) {
        communityGrid.innerHTML = `
          <div style="grid-column: 1 / -1; padding: 20px; text-align: center; color: #64748b; background: #ffffff; border-radius: 8px; border: 1px solid #e2e8f0;">
            No community public screeners published yet. Be the first learner to publish an AI strategy!
          </div>
        `;
      } else {
        communityGrid.innerHTML = publicScreens.map((s) => buildScreenCardHtml(s)).join("");
      }
    }

    // 3. My Screens (5-Column Table for Signed-In User: Sl. No, Screener Name, Description, Visibility, Created)
    if (savedGrid) {
      if (!user) {
        savedGrid.innerHTML = `
          <div style="padding: 24px; text-align: center; background: #ffffff; border-radius: 12px; border: 1px solid #e2e8f0;">
            <p style="font-weight:600; color:#1e293b; margin-bottom:6px;">Sign in to view and run your saved screeners</p>
            <p style="font-size:0.92rem; color:#64748b; margin-bottom:14px;">Both your Public and Private screeners are listed under My Screens once you sign in.</p>
            <button type="button" class="btn-primary" onclick="StocksAuth.showAuthModal('signin')">Sign In to Your Account</button>
          </div>
        `;
      } else {
        const userScreens = savedScreenersCache
          .filter((s) => s.userId === user.uid)
          .slice()
          .sort((a, b) => (Number(b.createdAt) || 0) - (Number(a.createdAt) || 0));

        if (userScreens.length === 0) {
          savedGrid.innerHTML = `
            <div style="padding: 20px; text-align: center; color: #64748b; background: #ffffff; border-radius: 8px; border: 1px solid #e2e8f0;">
              You haven't saved any screeners yet. Use the <strong>Create Screener with AI</strong> tab to build your first one!
            </div>
          `;
        } else {
          const rowsHtml = userScreens
            .map((s, idx) => {
              const desc = s.description ? escapeHtml(String(s.description).trim()) : "";
              const visibility = s.isPublic ? "Public" : "Private";
              const createdStr = formatDateDDMMYYYY(s.createdAt);
              return `
                <tr class="${idx % 2 === 0 ? "even" : "odd"}" style="border-bottom:1px solid #e2e8f0;">
                  <td style="padding:12px 14px; color:#475569; font-weight:600;">${idx + 1}</td>
                  <td style="padding:12px 14px; font-weight:700;">
                    <button type="button" class="my-screen-run-btn" data-id="${escapeHtml(s.id)}" style="background:none; border:none; padding:0; font:inherit; color:#2563eb; cursor:pointer; text-align:left; text-decoration:underline;">
                      ${escapeHtml(s.name || "Untitled Screener")}
                    </button>
                  </td>
                  <td style="padding:12px 14px; color:#475569;">${desc}</td>
                  <td style="padding:12px 14px;">
                    <span class="badge ${s.isPublic ? "badge-success" : "badge-neutral"}" style="font-size:0.78rem;">${visibility}</span>
                  </td>
                  <td style="padding:12px 14px; color:#475569; white-space:nowrap;">${createdStr}</td>
                </tr>
              `;
            })
            .join("");

          savedGrid.innerHTML = `
            <div class="table-responsive-wrapper" style="overflow-x:auto; background:#ffffff; border-radius:12px; border:1px solid #e2e8f0;">
              <table class="stocks360-data-table" style="width:100%; border-collapse:collapse; font-size:0.94rem;">
                <caption class="sr-only">My Screens</caption>
                <thead>
                  <tr style="background:#f8fafc; border-bottom:2px solid #cbd5e1; text-align:left;">
                    <th scope="col" style="padding:12px 14px; font-weight:700; color:#334155; white-space:nowrap;">Sl. No</th>
                    <th scope="col" style="padding:12px 14px; font-weight:700; color:#334155; white-space:nowrap;">Screener Name</th>
                    <th scope="col" style="padding:12px 14px; font-weight:700; color:#334155;">Description</th>
                    <th scope="col" style="padding:12px 14px; font-weight:700; color:#334155; white-space:nowrap;">Visibility</th>
                    <th scope="col" style="padding:12px 14px; font-weight:700; color:#334155; white-space:nowrap;">Created</th>
                  </tr>
                </thead>
                <tbody>
                  ${rowsHtml}
                </tbody>
              </table>
            </div>
          `;
        }
      }
    }

    // Attach click listeners to My Screens table buttons and Explore cards
    document.querySelectorAll(".screen-explore-card, .my-screen-run-btn").forEach((el) => {
      el.addEventListener("click", function () {
        const screenId = this.getAttribute("data-id");
        const found =
          FEATURED_SCREENS.find((s) => s.id === screenId) ||
          savedScreenersCache.find((s) => s.id === screenId);
        if (found) {
          renderScreenerResults(found);
        }
      });
    });
  }

  function buildScreenCardHtml(screen) {
    const rulesCount = (screen.filters || []).length;
    return `
      <div class="screen-explore-card" data-id="${screen.id}" tabindex="0" role="button" style="background:#ffffff; padding:18px; border-radius:12px; border:1px solid #e2e8f0; cursor:pointer; transition:transform 0.15s ease, box-shadow 0.15s ease; box-shadow:0 1px 3px rgba(0,0,0,0.05);">
        <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:8px;">
          <span class="badge ${screen.isPublic ? "badge-success" : "badge-neutral"}" style="font-size:0.75rem;">
            ${screen.isPublic ? "Public" : "Private"}
          </span>
          <span style="font-size:0.8rem; color:#64748b;">${rulesCount} Rules</span>
        </div>
        <h3 style="font-size:1.15rem; color:#0f172a; margin-bottom:6px;">${escapeHtml(screen.name)}</h3>
        <p style="font-size:0.88rem; color:#64748b; line-height:1.5; margin-bottom:12px; display:-webkit-box; -webkit-line-clamp:2; -webkit-box-orient:vertical; overflow:hidden;">
          ${escapeHtml(screen.description || "Custom fundamental and technical screening strategy.")}
        </p>
        <div style="display:flex; justify-content:space-between; align-items:center; font-size:0.82rem; color:#2563eb; font-weight:600; padding-top:8px; border-top:1px solid #f1f5f9;">
          <span>Run Screen</span>
          <span style="color:#64748b; font-weight:400;">by ${escapeHtml(screen.author || "Learner")}</span>
        </div>
      </div>
    `;
  }

  function escapeHtml(str) {
    if (!str) return "";
    return String(str)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  document.addEventListener("DOMContentLoaded", init);

  return {
    init: init,
    switchTab: switchTab,
    renderScreenerResults: renderScreenerResults
  };
})();

if (typeof window !== "undefined") {
  window.StocksScreener = StocksScreener;
}
