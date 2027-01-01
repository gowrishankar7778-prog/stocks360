// main.js
// Common functions and Stock 360 AI assistant controller for Stocks 360

document.addEventListener("DOMContentLoaded", function () {
  const skipLink = document.querySelector(".skip-link");
  if (skipLink) {
    skipLink.addEventListener("click", function () {
      const targetHref = skipLink.getAttribute("href");

      // Only on index.html where href="#home-nav-link"
      if (targetHref === "#home-nav-link") {
        const homeNavLink = document.getElementById("home-nav-link");
        if (homeNavLink) {
          homeNavLink.focus();
          homeNavLink.scrollIntoView({ behavior: "smooth", block: "nearest" });
        }
        return;
      }

      // On all subpages (News, Newsletter, Learn, About, Contact):
      // Jump directly to the visible page/article heading inside #main-content
      const candidateIds = ["detail-title", "nl-detail-title", "subunit-title", "unit-title", "page-heading"];
      let focusTarget = null;
      for (let i = 0; i < candidateIds.length; i++) {
        const el = document.getElementById(candidateIds[i]);
        if (el && !el.hidden && el.offsetParent !== null) {
          focusTarget = el;
          break;
        }
      }

      if (!focusTarget) {
        focusTarget = document.getElementById("page-heading") || document.getElementById("main-content");
      }

      if (focusTarget) {
        if (!focusTarget.hasAttribute("tabindex")) {
          focusTarget.setAttribute("tabindex", "-1");
        }
        if (focusTarget.id) {
          skipLink.setAttribute("href", "#" + focusTarget.id);
        }
        setTimeout(function () {
          focusTarget.focus();
          focusTarget.scrollIntoView({ behavior: "smooth", block: "start" });
        }, 10);
      }
    });
  }

  // Top Stock 360 AI drawer toggle & response handler
  const askBtn = document.getElementById("home-ask360-btn");
  const askDrawer = document.getElementById("home-ask360-drawer");
  const askInput = document.getElementById("home-ask360-input");
  const askSend = document.getElementById("home-ask360-send");
  const askResponse = document.getElementById("home-ask360-response");

  if (askBtn && askDrawer) {
    askBtn.addEventListener("click", function () {
      const isHidden = askDrawer.hidden;
      askDrawer.hidden = !isHidden;
      askBtn.setAttribute("aria-expanded", isHidden ? "true" : "false");
      if (isHidden) {
        if (askResponse && !askResponse.innerHTML.trim()) {
          renderStarterPrompts();
        }
        if (askInput) {
          askInput.focus();
        }
      }
    });
  }

  function renderStarterPrompts() {
    if (!askResponse) return;
    const starters = [
      "How is the market moving this week?",
      "How do global cues affect Indian markets?",
      "Why do Banking and IT drive Nifty 50?"
    ];
    askResponse.innerHTML = `
      <div class="ai-starter-chips" style="margin-top: 8px; display: flex; flex-wrap: wrap; gap: 8px;">
        ${starters
          .map(
            (s) =>
              `<button type="button" class="quick-ticker-pill home-ai-starter" data-prompt="${s}" style="border-radius:999px; font-size:0.86rem; padding:6px 14px;">${s}</button>`
          )
          .join("")}
      </div>
    `;
    askResponse.querySelectorAll(".home-ai-starter").forEach(function (btn) {
      btn.addEventListener("click", function (e) {
        e.preventDefault();
        e.stopPropagation();
        const promptText = this.getAttribute("data-prompt");
        if (askInput && promptText) {
          askInput.value = promptText;
          handleTopAsk360();
        }
      });
    });
  }

  async function handleTopAsk360() {
    if (!askInput || !askResponse) return;
    const q = askInput.value.trim();
    if (!q) {
      askResponse.innerHTML = `<p class="ask360-error">Type any question to start chatting with Stocks 360 AI.</p>`;
      return;
    }

    askInput.value = "";
    askInput.placeholder = "Ask a follow-up question about the market...";
    const existingStream = askResponse.querySelector(".ai-chat-stream");
    if (existingStream) {
      const tempTurn = document.createElement("div");
      tempTurn.style.marginBottom = "10px";
      tempTurn.innerHTML = `<p style="color:#2563eb; font-size:0.9rem; font-weight:500; margin:6px 0;">Thinking...</p>`;
      existingStream.appendChild(tempTurn);
      existingStream.scrollTop = existingStream.scrollHeight;
    } else {
      askResponse.innerHTML = `<div class="ask360-ai-card" style="padding:12px 16px;"><p style="color:#2563eb; font-weight:500; margin:0;">Thinking...</p></div>`;
    }

    if (typeof StocksGeminiAI !== "undefined") {
      const result = await StocksGeminiAI.askGeneralMarketTrends(q);
      if (result) {
        StocksGeminiAI.renderAiResponseCard(askResponse, result, function (followUpQ) {
          askInput.value = followUpQ;
          handleTopAsk360();
        });
        return;
      }
    }

    const safeQ = q.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
    const fallbackAnswer =
      "Right now, market movements are largely driven by corporate earnings, Banking and IT sector flows, and global interest rate cues.";
    askResponse.innerHTML = `
      <div class="ask360-ai-card" tabindex="-1">
        <p class="ai-answer-text">${fallbackAnswer}</p>
      </div>
    `;
  }

  if (askSend) {
    askSend.addEventListener("click", handleTopAsk360);
  }

  if (askInput) {
    askInput.addEventListener("keypress", function (e) {
      if (e.key === "Enter") {
        e.preventDefault();
        handleTopAsk360();
      }
    });
  }

  // =========================================================================
  // Global Auto-Collapse Controller for ALL Ask 360 AI Boxes Across the Site
  // Collapses the expanded AI box back into a button when:
  // 1. User presses Escape
  // 2. User clicks outside the AI box / trigger button with the mouse
  // 3. User navigates / moves focus outside the AI box to another area
  // =========================================================================
  const AI_PAIRS = [
    { btnId: "home-ask360-btn", boxId: "home-ask360-drawer" },
    { btnId: "detail-ask360-btn", boxId: "detail-ask360-box" },
    { btnId: "nl-ask360-btn", boxId: "nl-ask360-box" },
    { btnId: "learn-ask360-btn", boxId: "learn-ask360-box" }
  ];

  function collapseAiPair(pair, returnFocusToBtn) {
    const btn = document.getElementById(pair.btnId);
    const box = document.getElementById(pair.boxId);
    if (!box || box.hidden) return;

    box.hidden = true;
    if (btn) {
      btn.setAttribute("aria-expanded", "false");
      if (returnFocusToBtn) {
        btn.focus();
      }
    }
  }

  function isInsideAiPair(pair, targetNode) {
    if (!targetNode) return false;
    const btn = document.getElementById(pair.btnId);
    const box = document.getElementById(pair.boxId);
    return Boolean((btn && btn.contains(targetNode)) || (box && box.contains(targetNode)));
  }

  // 1. Press Escape -> collapse open AI box and return focus to its Ask 360 AI button
  document.addEventListener("keydown", function (e) {
    if (e.key === "Escape" || e.key === "Esc") {
      AI_PAIRS.forEach(function (pair) {
        const box = document.getElementById(pair.boxId);
        if (box && !box.hidden) {
          e.preventDefault();
          collapseAiPair(pair, true);
        }
      });
    }
  });

  // 2. Click outside with mouse -> collapse open AI box back into button
  document.addEventListener("mousedown", function (e) {
    AI_PAIRS.forEach(function (pair) {
      const box = document.getElementById(pair.boxId);
      if (box && !box.hidden && !isInsideAiPair(pair, e.target)) {
        collapseAiPair(pair, false);
      }
    });
  });

  // 3. Navigate / Tab / Focus to another area outside the AI box -> collapse open AI box
  document.addEventListener("focusin", function (e) {
    AI_PAIRS.forEach(function (pair) {
      const box = document.getElementById(pair.boxId);
      if (box && !box.hidden && !isInsideAiPair(pair, e.target)) {
        collapseAiPair(pair, false);
      }
    });
  });

  AI_PAIRS.forEach(function (pair) {
    const box = document.getElementById(pair.boxId);
    if (!box) return;
    if (!box.hasAttribute("tabindex")) {
      box.setAttribute("tabindex", "-1");
    }
    box.addEventListener("focusout", function () {
      setTimeout(function () {
        const active = document.activeElement;
        if ( active && active !== document.body && !isInsideAiPair(pair, active) ) {
          collapseAiPair(pair, false);
        }
      }, 80);
    });
  });

  // 4. Homepage 3-Indices Strip (NIFTY 50, SENSEX, BANK NIFTY) - 15-Minute Delayed Quotes
  (function initHomeIndicesStrip() {
    const stripEl = document.getElementById("home-indices-strip");
    const listEl = document.getElementById("home-indices-list");
    const detailEl = document.getElementById("home-indices-detail");
    const metaEl = document.getElementById("home-indices-meta");
    if (!listEl) return;

    const CACHE_KEY = "stocks360_home_indices_cache_v8";
    const REFRESH_MS = 15 * 60 * 1000; // 15 minutes
    const PROXY_BASE = "https://stocks360-quotes.stocks360-app.workers.dev/quote";

    const KEY_INDICES = [
      { label: "NIFTY 50", symbol: "^NSEI" },
      { label: "SENSEX", symbol: "^BSESN" },
      { label: "BANK NIFTY", symbol: "^NSEBANK" },
      { label: "INDIA VIX", symbol: "^INDIAVIX", collapsible: true }
    ];
    let giftNiftyItem = null;
    let activeDetailKey = null; // null | 'indiavix' | 'giftnifty'
    let lastGiftSlotStart = 0;

    const SLOT_MS = 15 * 60 * 1000; // Exact 15-min clock slots (IST = UTC+5:30 = 22 * 15m, so UTC & IST 15m boundaries match)

    function getIstClockParts(nowMs) {
      try {
        const dt = new Date(nowMs || Date.now());
        const parts = new Intl.DateTimeFormat("en-US", {
          timeZone: "Asia/Kolkata",
          weekday: "short",
          year: "numeric",
          month: "2-digit",
          day: "2-digit",
          hour: "2-digit",
          minute: "2-digit",
          second: "2-digit",
          hour12: false,
          hourCycle: "h23"
        }).formatToParts(dt);
        const getVal = function (type) {
          const p = parts.find(function (x) { return x.type === type; });
          return p ? p.value : "";
        };
        const wd = getVal("weekday");
        const year = parseInt(getVal("year"), 10);
        const month = parseInt(getVal("month"), 10);
        const day = parseInt(getVal("day"), 10);
        const hrRaw = parseInt(getVal("hour"), 10);
        const hr = hrRaw === 24 ? 0 : hrRaw;
        const min = parseInt(getVal("minute"), 10);
        const sec = parseInt(getVal("second"), 10) || 0;
        if (!Number.isFinite(hr) || !Number.isFinite(min)) return null;
        return {
          wd: wd,
          year: year,
          month: month,
          day: day,
          isWeekend: wd === "Sat" || wd === "Sun",
          totalMins: hr * 60 + min,
          sec: sec
        };
      } catch (_) {
        return null;
      }
    }

    // GIFT Nifty (NSE IX) hours: Mon-Fri 06:30-15:40 & 16:05-23:59 IST, Tue-Sat 00:00-02:45 IST
    function getTargetGiftNiftySlotMs(nowMs) {
      const ts = typeof nowMs === "number" ? nowMs : Date.now();
      const clk = getIstClockParts(ts);
      if (!clk) return null;
      const isTueToSat = clk.wd === "Tue" || clk.wd === "Wed" || clk.wd === "Thu" || clk.wd === "Fri" || clk.wd === "Sat";
      const isTrading =
        (!clk.isWeekend && clk.totalMins >= 390 && clk.totalMins <= 940) ||
        (!clk.isWeekend && clk.totalMins >= 965) ||
        (isTueToSat && clk.totalMins >= 0 && clk.totalMins <= 165);
      if (!isTrading) return null;
      return Math.floor(ts / SLOT_MS) * SLOT_MS;
    }

    // Returns the exact UTC ms of the most recent GIFT Nifty session close (15:40 IST or 02:45 IST)
    function getLastGiftNiftyCloseSlotMs(nowMs) {
      const ts = typeof nowMs === "number" ? nowMs : Date.now();
      const clk = getIstClockParts(ts);
      if (!clk || !Number.isFinite(clk.year)) return 0;
      const IST_OFFSET_MS = 5.5 * 3600 * 1000;
      const dayMidnightIstMs = Date.UTC(clk.year, clk.month - 1, clk.day) - IST_OFFSET_MS;
      const isTueToSat = clk.wd === "Tue" || clk.wd === "Wed" || clk.wd === "Thu" || clk.wd === "Fri" || clk.wd === "Sat";
      if (!clk.isWeekend && clk.totalMins > 940 && clk.totalMins < 965) {
        return dayMidnightIstMs + 940 * 60 * 1000; // 15:40 IST today
      }
      if (isTueToSat && clk.totalMins > 165) {
        return dayMidnightIstMs + 165 * 60 * 1000; // 02:45 IST today
      }
      // Step back to most recent Tue-Sat 02:45 IST
      for (let i = 1; i <= 3; i++) {
        const prevMid = dayMidnightIstMs - i * 86400 * 1000;
        const prevClk = getIstClockParts(prevMid + 12 * 3600 * 1000);
        if (prevClk && (prevClk.wd === "Tue" || prevClk.wd === "Wed" || prevClk.wd === "Thu" || prevClk.wd === "Fri" || prevClk.wd === "Sat")) {
          return prevMid + 165 * 60 * 1000;
        }
      }
      return 0;
    }

    // Returns the active 15-min IST slot start timestamp (09:15, 09:30, 09:45, ..., 15:45 IST),
    // clamping post-15:45 times to today's 15:45 IST closing-delay slot so browsers always fetch the closing quote.
    function getTargetIndexSlotMs(nowMs) {
      const ts = typeof nowMs === "number" ? nowMs : Date.now();
      const clk = getIstClockParts(ts);
      if (!clk || clk.isWeekend) return null;
      if (clk.totalMins < 555) return null; // Before 09:15 AM IST
      const currentSlot = Math.floor(ts / SLOT_MS) * SLOT_MS;
      if (clk.totalMins <= 960) {
        return currentSlot; // 09:15, 09:30, ... 16:00 IST (captures post-close adjusted close)
      }
      // After 16:00 IST: clamp to today's 16:00 IST slot
      const minsPast1600 = clk.totalMins - 960;
      const msPast1600 = (minsPast1600 * 60 + clk.sec) * 1000 + (ts % 1000);
      return Math.round((ts - msPast1600) / SLOT_MS) * SLOT_MS;
    }

    function isDelayedAutoRefreshWindowIST() {
      const clk = getIstClockParts(Date.now());
      if (!clk || clk.isWeekend) return false;
      return clk.totalMins >= 555 && clk.totalMins < 960 && !isEodSyncedForToday();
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

    function shouldUseDelayedIndicesToday() {
      try {
        const now = new Date();
        const ist = new Date(now.toLocaleString("en-US", { timeZone: "Asia/Kolkata" }));
        const day = ist.getDay();
        if (day === 0 || day === 6) return false;
        const mins = ist.getHours() * 60 + ist.getMinutes();
        if (mins < 555) return false; // Before 09:15 IST
        if (isEodSyncedForToday()) return false; // Automated EOD workflow already synced today
        return true;
      } catch (_) {
        return false;
      }
    }

    function fmtNum(v) {
      return Number(v).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    }

    function collapseIndexDetail(restoreFocus) {
      if (!activeDetailKey) return;
      const btnId = activeDetailKey === "indiavix" ? "index-btn-indiavix" : "index-btn-giftnifty";
      const prevBtn = document.getElementById(btnId);
      activeDetailKey = null;
      if (detailEl) {
        detailEl.hidden = true;
        detailEl.innerHTML = "";
      }
      if (lastRenderedItems) renderIndices(lastRenderedItems, lastRenderedTs);
      if (restoreFocus && prevBtn) {
        const focusBtn = document.getElementById(btnId);
        if (focusBtn && typeof focusBtn.focus === "function") focusBtn.focus();
      }
    }

    function renderIndexDetail() {
      if (!detailEl) return;
      if (!activeDetailKey) {
        detailEl.hidden = true;
        detailEl.innerHTML = "";
        return;
      }

      const keyMeta = {
        nsei: { symbol: "^NSEI", title: "Nifty 50", has52W: true },
        bsesn: { symbol: "^BSESN", title: "Sensex", has52W: true },
        nsebank: { symbol: "^NSEBANK", title: "Bank Nifty", has52W: true },
        indiavix: { symbol: "^INDIAVIX", title: "India VIX", has52W: true },
        giftnifty: { symbol: "GIFTNIFTY", title: "GIFT Nifty", has52W: false }
      };
      const meta = keyMeta[activeDetailKey] || keyMeta.giftnifty;
      const item = activeDetailKey === "giftnifty"
        ? giftNiftyItem
        : (lastRenderedItems || []).find(function (x) { return x && x.symbol === meta.symbol; });
      if (!item || typeof item.cmp !== "number") {
        detailEl.hidden = false;
        detailEl.innerHTML = `<p style="margin:0; font-size:0.85rem; color:#64748b;">Loading ${meta.title} details...</p>`;
        return;
      }

      const clkNow = getIstClockParts(Date.now());
      const isLiveSession = activeDetailKey === "giftnifty"
        ? Boolean(getTargetGiftNiftySlotMs(Date.now()))
        : Boolean(clkNow && !clkNow.isWeekend && clkNow.totalMins >= 555 && clkNow.totalMins < 945 && !isEodSyncedForToday());
      const openLabel = isLiveSession ? "Today's Open" : "Open";
      const highLabel = isLiveSession ? "Today's High" : "High";
      const lowLabel = isLiveSession ? "Today's Low" : "Low";

      const isUp = (typeof item.dayChange === "number" ? item.dayChange : 0) >= 0;
      const pillBg = isUp ? "#f0fdf4" : "#fef2f2";
      const pillColor = isUp ? "#15803d" : "#b91c1c";
      const pillBorder = isUp ? "#bbf7d0" : "#fecaca";
      const sign = isUp ? "+" : "-";
      const show52W = meta.has52W || (typeof item.high52 === "number" || typeof item.low52 === "number");
      const cards = show52W
        ? [
            { label: openLabel, val: typeof item.dayOpen === "number" ? fmtNum(item.dayOpen) : "--" },
            { label: highLabel, val: typeof item.dayHigh === "number" ? fmtNum(item.dayHigh) : "--", color: "#15803d" },
            { label: lowLabel, val: typeof item.dayLow === "number" ? fmtNum(item.dayLow) : "--", color: "#b91c1c" },
            { label: "Previous Close", val: typeof item.prevClose === "number" ? fmtNum(item.prevClose) : "--" },
            { label: "52-Week High", val: typeof item.high52 === "number" ? fmtNum(item.high52) : "--", color: "#15803d" },
            { label: "52-Week Low", val: typeof item.low52 === "number" ? fmtNum(item.low52) : "--", color: "#b91c1c" }
          ]
        : [
            { label: "Previous Close", val: typeof item.prevClose === "number" ? fmtNum(item.prevClose) : "--" },
            { label: openLabel, val: typeof item.dayOpen === "number" ? fmtNum(item.dayOpen) : "--" },
            { label: highLabel, val: typeof item.dayHigh === "number" ? fmtNum(item.dayHigh) : "--", color: "#15803d" },
            { label: lowLabel, val: typeof item.dayLow === "number" ? fmtNum(item.dayLow) : "--", color: "#b91c1c" }
          ];

      const titleText = meta.title;

      detailEl.hidden = false;
      detailEl.innerHTML = `
        <div style="display:flex; justify-content:space-between; align-items:flex-start; flex-wrap:wrap; gap:10px; margin-bottom:10px; padding-bottom:8px; border-bottom:1px solid #e2e8f0;">
          <div style="display:flex; align-items:center; gap:8px; flex-wrap:wrap;">
            <strong style="font-size:0.96rem; color:#0f172a;">${titleText}</strong>
            <span style="font-size:0.82rem; font-weight:700; padding:2px 8px; border-radius:999px; background:${pillBg}; color:${pillColor}; border:1px solid ${pillBorder};">
              ${sign}${fmtNum(Math.abs(item.dayChange || 0))} (${isUp ? "+" : ""}${(item.dayChangePct || 0).toFixed(2)}%)
            </span>
          </div>
          <button type="button" id="home-indices-close-btn" aria-label="Close index details" style="background:#ffffff; border:1px solid #cbd5e1; border-radius:6px; padding:3px 9px; font-size:0.78rem; font-weight:700; color:#475569; cursor:pointer;">Close</button>
        </div>
        <div style="display:grid; grid-template-columns:repeat(auto-fit, minmax(150px, 1fr)); gap:8px;">
          ${cards.map(function (c) {
            return `
              <div style="background:#ffffff; border:1px solid #e2e8f0; border-radius:8px; padding:8px 10px;">
                <div style="font-size:0.72rem; color:#64748b; font-weight:600;">${c.label}</div>
                <div style="font-size:0.9rem; font-weight:800; color:${c.color || "#0f172a"}; margin-top:2px;">${c.val}</div>
              </div>
            `;
          }).join("")}
        </div>
      `;

      const closeBtn = document.getElementById("home-indices-close-btn");
      if (closeBtn) {
        closeBtn.addEventListener("click", function () {
          collapseIndexDetail(true);
        });
      }
    }

    function buildCollapsibleIndexButtonHtml(key, btnId, label, item, baseBg, baseBorder, titleColor) {
      const hasVal = item && typeof item.cmp === "number" && Number.isFinite(item.cmp);
      const chg = hasVal && typeof item.dayChange === "number" ? item.dayChange : 0;
      const chgPct = hasVal && typeof item.dayChangePct === "number" ? item.dayChangePct : 0;
      const isUp = chg >= 0;
      const isOpen = activeDetailKey === key;
      const color = !hasVal ? "#64748b" : isUp ? "#15803d" : "#b91c1c";
      const bg = !hasVal ? baseBg : (isUp ? "#f0fdf4" : "#fef2f2");
      const border = isOpen ? "#2563eb" : (hasVal ? (isUp ? "#bbf7d0" : "#fecaca") : baseBorder);
      const sign = isUp ? "+" : "";
      const priceTxt = hasVal ? fmtNum(item.cmp) : "--";
      const chgTxt = hasVal ? `${sign}${chg.toFixed(2)} (${sign}${chgPct.toFixed(2)}%)` : "--";
      let pillTimeStr = "";
      let isGiftLive = false;
      if (hasVal && key === "giftnifty") {
        const nowMs = Date.now();
        isGiftLive = Boolean(getTargetGiftNiftySlotMs(nowMs));
        const closeFallback = !isGiftLive ? getLastGiftNiftyCloseSlotMs(nowMs) : 0;
        const tsMs = (isGiftLive
          ? (lastGiftSlotStart || (typeof item.timestamp === "number" && item.timestamp > 0 ? item.timestamp : 0))
          : (closeFallback || lastGiftSlotStart || (typeof item.timestamp === "number" && item.timestamp > 0 ? item.timestamp : 0)))
          || (typeof item.marketTime === "number" && item.marketTime > 0 ? item.marketTime * 1000 : 0);
        if (tsMs > 0) {
          const tPart = new Date(tsMs).toLocaleTimeString("en-IN", { timeZone: "Asia/Kolkata", hour: "2-digit", minute: "2-digit", hour12: true });
          if (isGiftLive) {
            pillTimeStr = tPart;
          } else {
            const dPart = new Date(tsMs).toLocaleDateString("en-IN", { timeZone: "Asia/Kolkata", day: "2-digit", month: "short" });
            pillTimeStr = `${dPart}, ${tPart}`;
          }
        }
      }
      const a11yText = hasVal
        ? `${label}: ${priceTxt}, ${chgTxt}${pillTimeStr ? `, ${isGiftLive ? "updated" : "closed"} ${pillTimeStr} IST` : ""}`
        : `${label}: loading`;

      return `
        <button type="button" id="${btnId}" data-index-detail="${key}" aria-expanded="${isOpen ? "true" : "false"}" aria-controls="home-indices-detail" aria-label="${a11yText}" style="display:flex; justify-content:space-between; align-items:center; gap:6px; width:100%; padding:7px 11px; background:${bg}; border:1px solid ${border}; border-radius:8px; font-size:0.86rem; white-space:nowrap; overflow:hidden; cursor:pointer; text-align:left; font-family:inherit;">
          <strong style="color:${titleColor}; font-weight:800; letter-spacing:0.2px;">${label}</strong>
          <span style="display:inline-flex; align-items:center; gap:5px;">
            <span style="font-weight:800; color:#0f172a;">${priceTxt}</span>
            <span style="font-weight:700; color:${color}; font-size:0.8rem;">${chgTxt}</span>
            ${pillTimeStr ? `<span style="font-weight:600; color:#64748b; font-size:0.72rem;">${pillTimeStr}</span>` : ""}
          </span>
        </button>
      `;
    }

    function renderIndices(items, updatedTs) {
      if (!Array.isArray(items) || items.length === 0) return;
      lastRenderedItems = items;
      lastRenderedTs = updatedTs;

      const cardsHtml = items.map(function (item) {
        const symKeyMap = {
          "^NSEI": { key: "nsei", btnId: "index-btn-nsei", label: "NIFTY 50" },
          "^BSESN": { key: "bsesn", btnId: "index-btn-bsesn", label: "SENSEX" },
          "^NSEBANK": { key: "nsebank", btnId: "index-btn-nsebank", label: "BANK NIFTY" },
          "^INDIAVIX": { key: "indiavix", btnId: "index-btn-indiavix", label: "INDIA VIX" }
        };
        const cfg = symKeyMap[item.symbol] || {
          key: String(item.symbol || "idx").replace(/[^a-z0-9]/gi, "").toLowerCase(),
          btnId: `index-btn-${String(item.symbol || "idx").replace(/[^a-z0-9]/gi, "").toLowerCase()}`,
          label: item.label || item.symbol
        };
        return buildCollapsibleIndexButtonHtml(cfg.key, cfg.btnId, cfg.label, item, "#f8fafc", "#e2e8f0", "#0f172a");
      }).join("");

      listEl.innerHTML = cardsHtml + buildCollapsibleIndexButtonHtml("giftnifty", "index-btn-giftnifty", "GIFT NIFTY", giftNiftyItem, "#f5f3ff", "#ddd6fe", "#5b21b6");
      listEl.querySelectorAll("button[data-index-detail]").forEach(function (btn) {
        btn.addEventListener("click", function (e) {
          e.stopPropagation();
          const key = btn.getAttribute("data-index-detail");
          activeDetailKey = activeDetailKey === key ? null : key;
          renderIndices(items, updatedTs);
        });
      });
      renderIndexDetail();

      if (metaEl && updatedTs) {
        try {
          const clkNow = getIstClockParts(Date.now());
          const eodReady = isEodSyncedForToday() || Boolean(lastLoadedIsEod);
          const isLiveSlot = Boolean(clkNow && !clkNow.isWeekend && clkNow.totalMins >= 555 && clkNow.totalMins < 945 && !eodReady);
          const dateStr = new Date(updatedTs).toLocaleDateString("en-IN", {
            timeZone: "Asia/Kolkata",
            day: "2-digit",
            month: "short",
            year: "numeric"
          });
          if (eodReady) {
            metaEl.textContent = `Official EOD • ${dateStr}, 03:30 pm IST`;
          } else if (isLiveSlot) {
            const timeStr = new Date(updatedTs).toLocaleTimeString("en-IN", {
              timeZone: "Asia/Kolkata",
              hour: "2-digit",
              minute: "2-digit"
            });
            metaEl.textContent = `15-min delayed • Updated ${timeStr} IST`;
          } else {
            const timeStr = new Date(updatedTs).toLocaleTimeString("en-IN", {
              timeZone: "Asia/Kolkata",
              hour: "2-digit",
              minute: "2-digit"
            });
            metaEl.textContent = `Market Closed • Last Updated ${dateStr}, ${timeStr} IST`;
          }
        } catch (_) {
          metaEl.textContent = "15-min delayed quotes";
        }
      }
    }

    let lastSlotStart = 0;
    let lastLoadedIsEod = false;
    let refreshTimerId = null;
    let giftRefreshTimerId = null;
    let indexRetryCount = 0;
    let giftRetryCount = 0;

    function saveIndicesCache(isEodFlag) {
      try {
        localStorage.setItem(
          CACHE_KEY,
          JSON.stringify({
            slotStart: lastSlotStart || 0,
            timestamp: lastRenderedTs || Date.now(),
            isEod: Boolean(isEodFlag),
            items: Array.isArray(lastRenderedItems) ? lastRenderedItems : [],
            giftNiftyItem: giftNiftyItem,
            giftSlotStart: lastGiftSlotStart || 0
          })
        );
      } catch (_) {}
    }

    function scheduleNextGiftRefresh() {
      if (giftRefreshTimerId) {
        clearTimeout(giftRefreshTimerId);
        giftRefreshTimerId = null;
      }
      const now = Date.now();
      const clk = getIstClockParts(now);
      if (!clk) return;
      const giftSlot = getTargetGiftNiftySlotMs(now);
      if (giftSlot) {
        let nextBoundaryMs = (Math.floor(now / SLOT_MS) + 1) * SLOT_MS;
        // Session 1 ends at 15:40 IST (940 mins), before the 15:45 boundary; wake right after 15:40 to stamp closed
        if (!clk.isWeekend && clk.totalMins >= 390 && clk.totalMins <= 940) {
          const secsToClose1 = (940 - clk.totalMins) * 60 - clk.sec;
          if (secsToClose1 > 0) {
            const close1Ms = now + secsToClose1 * 1000 + 3000;
            if (close1Ms < nextBoundaryMs) nextBoundaryMs = close1Ms;
          }
        }
        giftRefreshTimerId = setTimeout(fetchGiftNifty, Math.max(2000, nextBoundaryMs - now + 2000));
        return;
      }
      // Wake up at Session 1 open (06:30 IST) or Session 2 open (16:05 IST) on weekdays
      if (!clk.isWeekend) {
        let nextOpenMins = null;
        if (clk.totalMins < 390) nextOpenMins = 390;
        else if (clk.totalMins > 940 && clk.totalMins < 965) nextOpenMins = 965;
        if (nextOpenMins !== null) {
          const secsToOpen = (nextOpenMins - clk.totalMins) * 60 - clk.sec;
          giftRefreshTimerId = setTimeout(fetchGiftNifty, Math.max(2000, secsToOpen * 1000 + 2000));
        }
      }
    }

    function scheduleNextRefresh() {
      if (refreshTimerId) {
        clearTimeout(refreshTimerId);
        refreshTimerId = null;
      }
      const now = Date.now();
      const clk = getIstClockParts(now);
      if (!clk || clk.isWeekend || isEodSyncedForToday()) return;

      // Before 09:15 AM IST on a weekday: schedule wakeup right at 09:15:02 AM IST
      if (clk.totalMins < 555) {
        const secsUntil0915 = (555 - clk.totalMins) * 60 - clk.sec;
        const delayToOpen = Math.max(2000, secsUntil0915 * 1000 + 2000);
        refreshTimerId = setTimeout(function () {
          fetchAllIndices();
        }, delayToOpen);
        return;
      }

      // Stop scheduling new timers once the 16:00 IST post-close slot has been fetched
      if (clk.totalMins >= 960 && lastSlotStart >= (getTargetIndexSlotMs(now) || 0)) {
        return;
      }

      // Schedule for exact next quarter-hour boundary (:00, :15, :30, :45 IST) + 2s buffer
      const nextBoundaryMs = (Math.floor(now / SLOT_MS) + 1) * SLOT_MS;
      const delay = Math.max(2000, nextBoundaryMs - now + 2000);
      refreshTimerId = setTimeout(async function () {
        if (shouldUseDelayedIndicesToday()) {
          await fetchAllIndices();
        } else {
          scheduleNextRefresh();
        }
      }, delay);
    }

    function getTodayIstIso() {
      try {
        const istMs = Date.now() + 5.5 * 3600 * 1000;
        const d = new Date(istMs);
        return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}-${String(d.getUTCDate()).padStart(2, "0")}`;
      } catch (_) {
        return "";
      }
    }

    async function fetchOfficialEodIndices() {
      try {
        const res = await fetch(`data/market-pulse.json?t=${Date.now()}`, { cache: "no-store" });
        if (!res.ok) return false;
        const mp = await res.json();
        const nseList = Array.isArray(mp.nseIndices) ? mp.nseIndices : [];
        const bseList = Array.isArray(mp.bseIndices) ? mp.bseIndices : [];

        const nifty = nseList.find(function (x) { return x && x.index === "NIFTY 50"; });
        const sensex = bseList.find(function (x) { return x && x.index === "BSE SENSEX"; });
        const bankNifty = nseList.find(function (x) { return x && x.index === "NIFTY BANK"; });
        const indiaVix = nseList.find(function (x) { return x && x.index === "INDIA VIX"; });

        if (!nifty || !sensex || !bankNifty) return false;

        // Guard against mixed/stale trade dates (e.g. if NSE indices lagged behind BSE or today's EOD sync)
        const nseDate = nifty.tradeDate || "";
        const bseDate = sensex.tradeDate || "";
        if (!nseDate || (bseDate && nseDate !== bseDate)) {
          return false;
        }
        if (isEodSyncedForToday()) {
          const todayIso = getTodayIstIso();
          if (todayIso && nseDate !== todayIso) {
            return false;
          }
        }

        const mapIdx = function (label, symbol, row) {
          if (!row || typeof row.last !== "number") return { label: label, symbol: symbol };
          return {
            label: label,
            symbol: symbol,
            cmp: row.last,
            dayChange: typeof row.variation === "number" ? row.variation : 0,
            dayChangePct: typeof row.percentChange === "number" ? row.percentChange : 0,
            dayOpen: typeof row.open === "number" ? row.open : row.last,
            dayHigh: typeof row.high === "number" ? row.high : row.last,
            dayLow: typeof row.low === "number" ? row.low : row.last,
            prevClose: typeof row.previousClose === "number" ? row.previousClose : row.last,
            high52: typeof row.yearHigh === "number" ? row.yearHigh : null,
            low52: typeof row.yearLow === "number" ? row.yearLow : null,
            tradeDate: row.tradeDate || ""
          };
        };

        const results = [
          mapIdx("NIFTY 50", "^NSEI", nifty),
          mapIdx("SENSEX", "^BSESN", sensex),
          mapIdx("BANK NIFTY", "^NSEBANK", bankNifty),
          mapIdx("INDIA VIX", "^INDIAVIX", indiaVix)
        ];

        const tradeDateTs = nseDate ? Date.parse(`${nseDate}T12:00:00Z`) : NaN;
        const eodTs = Number.isFinite(tradeDateTs) ? tradeDateTs : (mp.updatedAt ? Date.parse(mp.updatedAt) : Date.now());
        const displayTs = Number.isFinite(eodTs) ? eodTs : Date.now();
        const targetSlot = getTargetIndexSlotMs(Date.now()) || displayTs;
        lastSlotStart = targetSlot;
        lastLoadedIsEod = true;
        renderIndices(results, displayTs);
        saveIndicesCache(true);
        return true;
      } catch (_) {
        return false;
      }
    }

    async function fetchGiftNifty() {
      const now = Date.now();
      const targetGiftSlot = getTargetGiftNiftySlotMs(now);
      const lastGiftCloseMs = !targetGiftSlot ? getLastGiftNiftyCloseSlotMs(now) : 0;
      if (giftNiftyItem && targetGiftSlot && lastGiftSlotStart === targetGiftSlot) {
        scheduleNextGiftRefresh();
        return;
      }
      if (giftNiftyItem && !targetGiftSlot && (!lastGiftCloseMs || lastGiftSlotStart >= lastGiftCloseMs)) {
        if (lastRenderedItems) renderIndices(lastRenderedItems, lastRenderedTs);
        scheduleNextGiftRefresh();
        return;
      }
      const giftSlotParam = targetGiftSlot ? `&slot=${targetGiftSlot}` : (lastGiftCloseMs ? `&slot=${lastGiftCloseMs}` : "");
      try {
        const res = await fetch(`${PROXY_BASE}?symbol=GIFTNIFTY&exchange=NSEIX${giftSlotParam}`, { cache: "no-store" });
        if (!res.ok) {
          if (giftRetryCount < 2) {
            giftRetryCount += 1;
            giftRefreshTimerId = setTimeout(fetchGiftNifty, 3000);
            return;
          }
          scheduleNextGiftRefresh();
          return;
        }
        const data = await res.json();
        if (typeof data.cmp === "number" && Number.isFinite(data.cmp)) {
          giftRetryCount = 0;
          giftNiftyItem = {
            label: "GIFT NIFTY",
            symbol: "GIFTNIFTY",
            cmp: data.cmp,
            dayChange: data.dayChange,
            dayChangePct: data.dayChangePct,
            dayOpen: data.dayOpen,
            dayHigh: data.dayHigh,
            dayLow: data.dayLow,
            prevClose: data.prevClose,
            high52: data.high52,
            low52: data.low52,
            marketTime: data.marketTime,
            timestamp: data.timestamp
          };
          if (targetGiftSlot) {
            lastGiftSlotStart = targetGiftSlot;
          } else if (lastGiftCloseMs > 0) {
            lastGiftSlotStart = lastGiftCloseMs;
          }
          saveIndicesCache(lastLoadedIsEod);
          if (lastRenderedItems) renderIndices(lastRenderedItems, lastRenderedTs);
          scheduleNextGiftRefresh();
          return;
        }
      } catch (_) {}
      if (giftRetryCount < 2) {
        giftRetryCount += 1;
        giftRefreshTimerId = setTimeout(fetchGiftNifty, 3000);
        return;
      }
      scheduleNextGiftRefresh();
    }

    let lastRenderedItems = null;
    let lastRenderedTs = 0;

    async function fetchAllIndices() {
      fetchGiftNifty();
      const clkNow = getIstClockParts(Date.now());
      const preOpenOrWeekend = !clkNow || clkNow.isWeekend || clkNow.totalMins < 555;
      if (isEodSyncedForToday() || preOpenOrWeekend) {
        const usedEod = await fetchOfficialEodIndices();
        if (usedEod) {
          scheduleNextRefresh();
          return;
        }
      }

      const now = Date.now();
      const targetSlot = getTargetIndexSlotMs(now);
      const slotParam = targetSlot ? `&slot=${targetSlot}` : "";
      try {
        const results = await Promise.all(
          KEY_INDICES.map(async function (idx) {
            try {
              const res = await fetch(
                `${PROXY_BASE}?symbol=${encodeURIComponent(idx.symbol)}&exchange=INDEX${slotParam}`,
                { cache: "no-store" }
              );
              if (!res.ok) return { label: idx.label, symbol: idx.symbol };
              const data = await res.json();
              return {
                label: idx.label,
                symbol: idx.symbol,
                cmp: data.cmp,
                dayChange: data.dayChange,
                dayChangePct: data.dayChangePct,
                dayOpen: data.dayOpen,
                dayHigh: data.dayHigh,
                dayLow: data.dayLow,
                prevClose: data.prevClose,
                high52: data.high52,
                low52: data.low52,
                marketTime: data.marketTime,
                timestamp: data.timestamp
              };
            } catch (_) {
              return { label: idx.label, symbol: idx.symbol };
            }
          })
        );

        const prevMap = new Map();
        if (Array.isArray(lastRenderedItems)) {
          lastRenderedItems.forEach(function (item) {
            if (item && item.symbol && typeof item.cmp === "number") prevMap.set(item.symbol, item);
          });
        }
        const allValid = results.every(function (r) { return typeof r.cmp === "number"; });
        const mergedResults = results.map(function (r) {
          return typeof r.cmp === "number" ? r : (prevMap.get(r.symbol) || r);
        });

        if (mergedResults.some(function (r) { return typeof r.cmp === "number"; })) {
          const mktTs = mergedResults.reduce(function (acc, r) {
            const mt = typeof r.marketTime === "number" && r.marketTime > 0 ? r.marketTime * 1000 : 0;
            return mt > acc ? mt : acc;
          }, 0);
          const displayTs = targetSlot || mktTs || mergedResults.reduce(function (acc, r) {
            return typeof r.timestamp === "number" && r.timestamp > acc ? r.timestamp : acc;
          }, 0) || Date.now();
          if (allValid) {
            indexRetryCount = 0;
            if (targetSlot) {
            lastSlotStart = targetSlot;
          } else if (lastMetalCloseMs > 0 && (goldRaw || silverRaw || fxRaw)) {
            lastSlotStart = lastMetalCloseMs;
          }
          }
          lastLoadedIsEod = false;
          renderIndices(mergedResults, displayTs);
          saveIndicesCache(false);
          if (!allValid && indexRetryCount < 3) {
            indexRetryCount += 1;
            refreshTimerId = setTimeout(fetchAllIndices, 3000);
            return;
          }
          scheduleNextRefresh();
          return;
        }
      } catch (_) {}

      // If first load failed transiently, retry quickly (up to 3 attempts, 3s apart)
      if (!hasCachedItems && indexRetryCount < 3) {
        indexRetryCount += 1;
        refreshTimerId = setTimeout(fetchAllIndices, 3000);
        return;
      }
      scheduleNextRefresh();
    }

    // Collapse index detail on outside click, focusout, mouseleave, or Escape
    if (stripEl) {
      document.addEventListener("click", function (e) {
        if (activeDetailKey && !stripEl.contains(e.target)) {
          collapseIndexDetail(false);
        }
      });
      stripEl.addEventListener("focusout", function (e) {
        if (activeDetailKey && e.relatedTarget && !stripEl.contains(e.relatedTarget)) {
          collapseIndexDetail(false);
        }
      });
      let idxHoverTimer = null;
      stripEl.addEventListener("mouseenter", function () {
        if (idxHoverTimer) { clearTimeout(idxHoverTimer); idxHoverTimer = null; }
      });
      stripEl.addEventListener("mouseleave", function () {
        if (!activeDetailKey) return;
        idxHoverTimer = setTimeout(function () {
          if (activeDetailKey) collapseIndexDetail(false);
        }, 150);
      });
      document.addEventListener("keydown", function (e) {
        if ((e.key === "Escape" || e.key === "Esc") && activeDetailKey) {
          collapseIndexDetail(true);
        }
      });
    }

    // 1. Render cached values immediately if available
    let hasCachedItems = false;
    let cachedTs = 0;
    let cachedIsEod = false;
    try {
      const cached = JSON.parse(localStorage.getItem(CACHE_KEY) || "null");
      if (cached && cached.giftNiftyItem) {
        giftNiftyItem = cached.giftNiftyItem;
        lastGiftSlotStart = Number(cached.giftSlotStart || 0);
      }
      if (cached && Array.isArray(cached.items) && cached.items.length === 4) {
        hasCachedItems = cached.items.every(function (it) { return it && typeof it.cmp === "number"; });
        lastSlotStart = hasCachedItems ? Number(cached.slotStart || 0) : 0;
        cachedTs = Number(cached.timestamp || 0);
        cachedIsEod = Boolean(cached.isEod);
        lastLoadedIsEod = cachedIsEod;
        lastRenderedItems = cached.items;
        lastRenderedTs = cached.slotStart || cached.timestamp;
        renderIndices(cached.items, lastRenderedTs);
      }
    } catch (_) {}

    // 2. Fetch if current 15-min IST slot hasn't been fetched yet, if EOD is synced and cache isn't EOD, if no cache exists, or if off-hours cache is >6h stale
    const initialTargetSlot = getTargetIndexSlotMs(Date.now());
    const initialGiftSlot = getTargetGiftNiftySlotMs(Date.now());
    const needsEodUpgrade = isEodSyncedForToday() && !cachedIsEod;
    const isStaleOffHours = !initialTargetSlot && hasCachedItems && (Date.now() - cachedTs > 6 * 3600 * 1000);
    if ((initialTargetSlot && lastSlotStart !== initialTargetSlot) || (initialGiftSlot && lastGiftSlotStart !== initialGiftSlot) || needsEodUpgrade || !hasCachedItems || isStaleOffHours || !giftNiftyItem) {
      fetchAllIndices();
    } else {
      scheduleNextRefresh();
      scheduleNextGiftRefresh();
    }

    // 3. Catch up immediately if tab wakes up in a newer 15-minute IST slot
    document.addEventListener("visibilitychange", function () {
      if (document.hidden) return;
      const currentTargetSlot = getTargetIndexSlotMs(Date.now());
      const currentGiftSlot = getTargetGiftNiftySlotMs(Date.now());
      if ((currentTargetSlot && lastSlotStart !== currentTargetSlot) || (currentGiftSlot && lastGiftSlotStart !== currentGiftSlot)) {
        fetchAllIndices();
      } else {
        scheduleNextRefresh();
        scheduleNextGiftRefresh();
      }
    });
  })();

  // Homepage Precious Metals Strip (Gold & Silver Global Spot USD/oz, 15-min delayed)
  (function initHomeMetalsStrip() {
    const stripEl = document.getElementById("home-metals-strip");
    const listEl = document.getElementById("home-metals-list");
    const detailEl = document.getElementById("home-metals-detail");
    const metaEl = document.getElementById("home-metals-meta");
    if (!stripEl || !listEl || !detailEl) return;

    const CACHE_KEY = "stocks360_home_metals_cache_v6";
    const SLOT_MS = 15 * 60 * 1000;
    const PROXY_BASE = "https://stocks360-quotes.stocks360-app.workers.dev/quote";

    let metalsState = { gold: null, silver: null, goldGlobal: null, silverGlobal: null, usdinr: null, brent: null, updatedTs: 0, mcxUpdatedTs: 0 };
    let activeMetalKey = null;
    let lastSlotStart = 0;
    let lastMcxSlotStart = 0;
    let lastBrentSlotStart = 0;
    let refreshTimerId = null;
    let metalRetryCount = 0;

    function getIstClock(nowMs) {
      try {
        const dt = new Date(nowMs || Date.now());
        const parts = new Intl.DateTimeFormat("en-US", {
          timeZone: "Asia/Kolkata",
          weekday: "short",
          year: "numeric",
          month: "2-digit",
          day: "2-digit",
          hour: "2-digit",
          minute: "2-digit",
          second: "2-digit",
          hour12: false,
          hourCycle: "h23"
        }).formatToParts(dt);
        const getVal = function (type) {
          const p = parts.find(function (x) { return x.type === type; });
          return p ? p.value : "";
        };
        const wd = getVal("weekday");
        const year = parseInt(getVal("year"), 10);
        const month = parseInt(getVal("month"), 10);
        const day = parseInt(getVal("day"), 10);
        const hrRaw = parseInt(getVal("hour"), 10);
        const hr = hrRaw === 24 ? 0 : hrRaw;
        const min = parseInt(getVal("minute"), 10);
        const sec = parseInt(getVal("second"), 10) || 0;
        if (!Number.isFinite(hr) || !Number.isFinite(min)) return null;
        return {
          wd: wd,
          year: year,
          month: month,
          day: day,
          isWeekend: wd === "Sat" || wd === "Sun",
          totalMins: hr * 60 + min,
          sec: sec
        };
      } catch (_) {
        return null;
      }
    }

    function isUsDstAt(ts) {
      try {
        const nyTzName = new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", timeZoneName: "short" }).format(new Date(ts));
        return /\bEDT\b/i.test(nyTzName);
      } catch (_) {
        return false;
      }
    }

    function getMcxCloseMins(ts) {
      return isUsDstAt(ts) ? 1410 : 1435; // 23:30 IST (summer US DST) / 23:55 IST (winter US DST)
    }

    // MCX Gold/Silver hours: 09:00 AM to 11:30 PM IST (summer US DST) / 11:55 PM IST (winter US DST), Mon-Fri
    function getTargetMcxSlotMs(nowMs) {
      const ts = typeof nowMs === "number" ? nowMs : Date.now();
      const clk = getIstClock(ts);
      if (!clk || clk.isWeekend) return null;
      const closeMins = getMcxCloseMins(ts);
      if (clk.totalMins < 540 || clk.totalMins > closeMins) return null;
      return Math.floor(ts / SLOT_MS) * SLOT_MS;
    }

    // Returns the exact UTC ms of the most recent MCX session close (23:30 or 23:55 IST on the last trading weekday)
    function getLastMcxCloseSlotMs(nowMs) {
      const ts = typeof nowMs === "number" ? nowMs : Date.now();
      const clk = getIstClock(ts);
      if (!clk || !Number.isFinite(clk.year)) return 0;
      const IST_OFFSET_MS = 5.5 * 3600 * 1000;
      let dayMidnightIstMs = Date.UTC(clk.year, clk.month - 1, clk.day) - IST_OFFSET_MS;
      const todayCloseMins = getMcxCloseMins(ts);
      if (!clk.isWeekend && clk.totalMins > todayCloseMins) {
        return dayMidnightIstMs + todayCloseMins * 60 * 1000;
      }
      // Otherwise step back to the previous weekday's close
      for (let i = 1; i <= 4; i++) {
        const prevMid = dayMidnightIstMs - i * 86400 * 1000;
        const prevClk = getIstClock(prevMid + 12 * 3600 * 1000);
        if (prevClk && !prevClk.isWeekend) {
          return prevMid + getMcxCloseMins(prevMid + 12 * 3600 * 1000) * 60 * 1000;
        }
      }
      return 0;
    }

    // Returns the exact UTC ms of the most recent COMEX / Global FX session close (17:00 ET on Mon-Fri, DST-aware)
    function getLastMetalCloseSlotMs(nowMs) {
      const ts = typeof nowMs === "number" ? nowMs : Date.now();
      try {
        const fmt = new Intl.DateTimeFormat("en-US", {
          timeZone: "America/New_York",
          weekday: "short",
          year: "numeric",
          month: "2-digit",
          day: "2-digit",
          hour: "2-digit",
          minute: "2-digit",
          hour12: false,
          hourCycle: "h23"
        });
        const parseNy = (ms) => {
          const parts = fmt.formatToParts(new Date(ms));
          const gv = (t) => (parts.find((p) => p.type === t) || {}).value || "";
          const hrRaw = parseInt(gv("hour"), 10);
          return {
            wd: gv("weekday"),
            year: parseInt(gv("year"), 10),
            month: parseInt(gv("month"), 10),
            day: parseInt(gv("day"), 10),
            totalMins: (hrRaw === 24 ? 0 : hrRaw) * 60 + (parseInt(gv("minute"), 10) || 0)
          };
        };
        const nyCloseUtcMs = (y, m, d) => {
          const guess = Date.UTC(y, m - 1, d, 22, 0, 0); // 17:00 EST
          const check = parseNy(guess);
          return check.totalMins === 1080 ? guess - 3600 * 1000 : guess; // Adjust to 17:00 EDT if DST
        };
        const cur = parseNy(ts);
        if (cur.wd !== "Sat" && cur.wd !== "Sun" && cur.totalMins >= 1020) {
          return nyCloseUtcMs(cur.year, cur.month, cur.day);
        }
        for (let i = 1; i <= 4; i++) {
          const prev = parseNy(ts - i * 86400 * 1000);
          if (prev.wd !== "Sat" && prev.wd !== "Sun") {
            return nyCloseUtcMs(prev.year, prev.month, prev.day);
          }
        }
      } catch (_) {}
      return 0;
    }

    // Global COMEX Gold/Silver & USD/INR hours: Sun 18:00 ET - Fri 17:00 ET (excluding 17:00-18:00 ET daily break)
    function getTargetMetalSlotMs(nowMs) {
      const ts = typeof nowMs === "number" ? nowMs : Date.now();
      try {
        const parts = new Intl.DateTimeFormat("en-US", {
          timeZone: "America/New_York",
          weekday: "short",
          hour: "2-digit",
          minute: "2-digit",
          hour12: false,
          hourCycle: "h23"
        }).formatToParts(new Date(ts));
        const getVal = function (type) {
          const p = parts.find(function (x) { return x.type === type; });
          return p ? p.value : "";
        };
        const wd = getVal("weekday");
        const hrRaw = parseInt(getVal("hour"), 10);
        const hr = hrRaw === 24 ? 0 : hrRaw;
        const min = parseInt(getVal("minute"), 10);
        const totalMins = hr * 60 + min;
        if (!Number.isFinite(totalMins)) return null;
        const isOpen =
          (wd === "Sun" && totalMins >= 1080) ||
          ((wd === "Mon" || wd === "Tue" || wd === "Wed" || wd === "Thu") && !(totalMins >= 1020 && totalMins < 1080)) ||
          (wd === "Fri" && totalMins < 1020);
        if (!isOpen) return null;
        return Math.floor(ts / SLOT_MS) * SLOT_MS;
      } catch (_) {
        return null;
      }
    }

    // Returns the exact UTC ms of the most recent ICE Brent Crude session close (23:00 London time on the last trading weekday)
    function getLastBrentCloseSlotMs(nowMs) {
      const ts = typeof nowMs === "number" ? nowMs : Date.now();
      try {
        const fmt = new Intl.DateTimeFormat("en-US", {
          timeZone: "Europe/London",
          weekday: "short",
          year: "numeric",
          month: "2-digit",
          day: "2-digit",
          hour: "2-digit",
          minute: "2-digit",
          hour12: false,
          hourCycle: "h23"
        });
        const parseLon = (ms) => {
          const parts = fmt.formatToParts(new Date(ms));
          const gv = (t) => (parts.find((p) => p.type === t) || {}).value || "";
          const hrRaw = parseInt(gv("hour"), 10);
          return {
            wd: gv("weekday"),
            year: parseInt(gv("year"), 10),
            month: parseInt(gv("month"), 10),
            day: parseInt(gv("day"), 10),
            totalMins: (hrRaw === 24 ? 0 : hrRaw) * 60 + (parseInt(gv("minute"), 10) || 0)
          };
        };
        const lonCloseUtcMs = (y, m, d) => {
          const guess = Date.UTC(y, m - 1, d, 23, 0, 0);
          const check = parseLon(guess);
          return check.totalMins === 0 ? guess - 3600 * 1000 : guess;
        };
        const cur = parseLon(ts);
        if (cur.wd !== "Sat" && cur.wd !== "Sun" && cur.totalMins > 1380) {
          return lonCloseUtcMs(cur.year, cur.month, cur.day);
        }
        for (let i = 1; i <= 4; i++) {
          const prev = parseLon(ts - i * 86400 * 1000);
          if (prev.wd !== "Sat" && prev.wd !== "Sun") {
            return lonCloseUtcMs(prev.year, prev.month, prev.day);
          }
        }
      } catch (_) {}
      return 0;
    }

    // ICE Brent Crude (BZ=F) hours: 01:00 - 23:00 London time Mon-Fri (DST-aware: 06:30-04:30 IST winter / 05:30-03:30 IST summer)
    function getTargetBrentSlotMs(nowMs) {
      const ts = typeof nowMs === "number" ? nowMs : Date.now();
      try {
        const parts = new Intl.DateTimeFormat("en-US", {
          timeZone: "Europe/London",
          weekday: "short",
          hour: "2-digit",
          minute: "2-digit",
          hour12: false,
          hourCycle: "h23"
        }).formatToParts(new Date(ts));
        const getVal = function (type) {
          const p = parts.find(function (x) { return x.type === type; });
          return p ? p.value : "";
        };
        const wd = getVal("weekday");
        if (wd === "Sat" || wd === "Sun") return null;
        const hrRaw = parseInt(getVal("hour"), 10);
        const hr = hrRaw === 24 ? 0 : hrRaw;
        const min = parseInt(getVal("minute"), 10);
        const totalMins = hr * 60 + min;
        if (!Number.isFinite(totalMins) || totalMins < 60 || totalMins > 1380) return null;
        return Math.floor(ts / SLOT_MS) * SLOT_MS;
      } catch (_) {
        return null;
      }
    }

    function fmtUsd(v) {
      if (typeof v !== "number" || !Number.isFinite(v)) return "--";
      return "$" + v.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    }

    function fmtInrRate(v) {
      if (typeof v !== "number" || !Number.isFinite(v)) return "--";
      return "₹" + v.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    }

    function fmtInrInt(v) {
      if (typeof v !== "number" || !Number.isFinite(v)) return "--";
      return "₹" + Math.round(v).toLocaleString("en-IN");
    }

    function fmtStripVal(key, v) {
      if (key === "gold" || key === "silver") return fmtInrInt(v);
      return key === "usdinr" ? fmtInrRate(v) : fmtUsd(v);
    }

    function buildMetalQuote(raw, label, subLabel) {
      if (!raw || typeof raw.cmp !== "number") return null;
      const chg = typeof raw.dayChange === "number" ? raw.dayChange : 0;
      const chgPct = typeof raw.dayChangePct === "number" ? raw.dayChangePct : 0;
      return {
        label: label,
        subLabel: subLabel,
        cmp: raw.cmp,
        dayOpen: raw.dayOpen,
        dayHigh: raw.dayHigh,
        dayLow: raw.dayLow,
        prevClose: raw.prevClose,
        high52: raw.high52,
        low52: raw.low52,
        dayChange: chg,
        dayChangePct: Number(chgPct.toFixed(2)),
        marketTime: typeof raw.marketTime === "number" ? raw.marketTime : 0
      };
    }

    function collapseMetalDetail(restoreFocus) {
      if (!activeMetalKey) return;
      const btnIdMap = { gold: "metal-btn-gold", silver: "metal-btn-silver", usdinr: "metal-btn-usdinr", brent: "metal-btn-brent" };
      const prevBtn = document.getElementById(btnIdMap[activeMetalKey] || "metal-btn-gold");
      activeMetalKey = null;
      detailEl.hidden = true;
      detailEl.innerHTML = "";
      listEl.querySelectorAll("button[data-metal]").forEach(function (btn) {
        btn.setAttribute("aria-expanded", "false");
        btn.style.boxShadow = "none";
      });
      if (restoreFocus && prevBtn && typeof prevBtn.focus === "function") {
        prevBtn.focus();
      }
    }

    function renderMetalDetail(key) {
      const m = metalsState[key];
      const nameMap = { gold: "Gold", silver: "Silver", usdinr: "USD / INR", brent: "Brent Crude" };
      if (!m) {
        detailEl.hidden = false;
        detailEl.innerHTML = `<p style="margin:0; font-size:0.85rem; color:#64748b;">Loading ${nameMap[key] || "quote"} details...</p>`;
        return;
      }
      const isLiveSession = (key === "gold" || key === "silver")
        ? Boolean(getTargetMcxSlotMs(Date.now()))
        : (key === "brent"
          ? Boolean(getTargetBrentSlotMs(Date.now()))
          : Boolean(getTargetMetalSlotMs(Date.now())));
      const openLabel = isLiveSession ? "Today's Open" : "Open";
      const highLabel = isLiveSession ? "Today's High" : "High";
      const lowLabel = isLiveSession ? "Today's Low" : "Low";

      const buildCardsHtml = function (quoteObj, valFmt) {
        const cards = [
          { label: openLabel, val: valFmt(quoteObj.dayOpen) },
          { label: highLabel, val: valFmt(quoteObj.dayHigh), color: "#15803d" },
          { label: lowLabel, val: valFmt(quoteObj.dayLow), color: "#b91c1c" },
          { label: "Previous Close", val: valFmt(quoteObj.prevClose) },
          { label: "52-Week High", val: valFmt(quoteObj.high52), color: "#15803d" },
          { label: "52-Week Low", val: valFmt(quoteObj.low52), color: "#b91c1c" }
        ];
        return `
          <div style="display:grid; grid-template-columns:repeat(auto-fit, minmax(150px, 1fr)); gap:8px;">
            ${cards.map(function (c) {
              return `
                <div style="background:#ffffff; border:1px solid #e2e8f0; border-radius:8px; padding:8px 10px;">
                  <div style="font-size:0.72rem; color:#64748b; font-weight:600;">${c.label}</div>
                  <div style="font-size:0.9rem; font-weight:800; color:${c.color || "#0f172a"}; margin-top:2px;">${c.val}</div>
                </div>
              `;
            }).join("")}
          </div>
        `;
      };

      const isUp = m.dayChangePct >= 0;
      const pillBg = isUp ? "#f0fdf4" : "#fef2f2";
      const pillColor = isUp ? "#15803d" : "#b91c1c";
      const pillBorder = isUp ? "#bbf7d0" : "#fecaca";
      const sign = isUp ? "+" : "-";
      const sourceNote = key === "usdinr"
        ? `Global Interbank Spot Rate (INR per 1 USD) &bull; ${isLiveSession ? "15-min delayed" : "Session Closed"}`
        : (key === "brent"
          ? `ICE Brent Crude Futures (USD / bbl) &bull; ${isLiveSession ? "15-min delayed" : "Session Closed"}`
          : (key === "gold"
            ? `MCX Gold Futures (INR per 10 grams) &bull; ${isLiveSession ? "15-min delayed" : "Session Closed"}`
            : `MCX Silver Futures (INR per 1 kg) &bull; ${isLiveSession ? "15-min delayed" : "Session Closed"}`));

      const globalObj = key === "gold" ? metalsState.goldGlobal : (key === "silver" ? metalsState.silverGlobal : null);
      const isGlobalLive = Boolean(getTargetMetalSlotMs(Date.now()));
      let globalSectionHtml = "";
      if (globalObj) {
        const gUp = globalObj.dayChangePct >= 0;
        const gBg = gUp ? "#f0fdf4" : "#fef2f2";
        const gCol = gUp ? "#15803d" : "#b91c1c";
        const gBdr = gUp ? "#bbf7d0" : "#fecaca";
        const gSign = gUp ? "+" : "-";
        globalSectionHtml = `
          <div style="margin-top:14px; padding-top:12px; border-top:1px solid #e2e8f0;">
            <div style="display:flex; align-items:center; gap:8px; flex-wrap:wrap; margin-bottom:8px;">
              <strong style="font-size:0.94rem; color:#0f172a;">${globalObj.subLabel}</strong>
              <span style="font-size:0.86rem; font-weight:800; color:#0f172a;">${fmtUsd(globalObj.cmp)}</span>
              <span style="font-size:0.8rem; font-weight:700; padding:2px 8px; border-radius:999px; background:${gBg}; color:${gCol}; border:1px solid ${gBdr};">
                ${gSign}${fmtUsd(Math.abs(globalObj.dayChange))} (${gUp ? "+" : ""}${globalObj.dayChangePct.toFixed(2)}%)
              </span>
            </div>
            <div style="font-size:0.74rem; color:#64748b; margin-bottom:8px;">International COMEX Futures (USD per troy ounce) &bull; ${isGlobalLive ? "15-min delayed" : "Session Closed"}</div>
            ${buildCardsHtml(globalObj, fmtUsd)}
          </div>
        `;
      }

      detailEl.hidden = false;
      detailEl.innerHTML = `
        <div style="display:flex; justify-content:space-between; align-items:flex-start; flex-wrap:wrap; gap:10px; margin-bottom:10px; padding-bottom:8px; border-bottom:1px solid #e2e8f0;">
          <div>
            <div style="display:flex; align-items:center; gap:8px; flex-wrap:wrap;">
              <strong style="font-size:0.96rem; color:#0f172a;">${m.subLabel}</strong>
              <span style="font-size:0.82rem; font-weight:700; padding:2px 8px; border-radius:999px; background:${pillBg}; color:${pillColor}; border:1px solid ${pillBorder};">
                ${sign}${fmtStripVal(key, Math.abs(m.dayChange))} (${isUp ? "+" : ""}${m.dayChangePct.toFixed(2)}%)
              </span>
            </div>
            ${sourceNote ? `<div style="font-size:0.75rem; color:#64748b; margin-top:3px;">${sourceNote}</div>` : ""}
          </div>
          <button type="button" id="home-metals-close-btn" aria-label="Close rate details" style="background:#ffffff; border:1px solid #cbd5e1; border-radius:6px; padding:3px 9px; font-size:0.78rem; font-weight:700; color:#475569; cursor:pointer;">Close</button>
        </div>
        ${buildCardsHtml(m, function (v) { return fmtStripVal(key, v); })}
        ${globalSectionHtml}
      `;

      const closeBtn = document.getElementById("home-metals-close-btn");
      if (closeBtn) {
        closeBtn.addEventListener("click", function () {
          collapseMetalDetail(true);
        });
      }
    }

    function renderMetalButtons() {
      [
        { key: "gold", btnId: "metal-btn-gold", title: "MCX Gold", baseBg: "#fffbeb", baseBorder: "#fde68a", titleColor: "#92400e", unitAria: "per 10 grams" },
        { key: "silver", btnId: "metal-btn-silver", title: "MCX Silver", baseBg: "#f8fafc", baseBorder: "#e2e8f0", titleColor: "#334155", unitAria: "per kg" },
        { key: "usdinr", btnId: "metal-btn-usdinr", title: "USD / INR", baseBg: "#f0f9ff", baseBorder: "#bae6fd", titleColor: "#0369a1", unitAria: "per US dollar" },
        { key: "brent", btnId: "metal-btn-brent", title: "Brent Crude", baseBg: "#fff7ed", baseBorder: "#fed7aa", titleColor: "#9a3412", unitAria: "per barrel" }
      ].forEach(function (cfg) {
        const btn = document.getElementById(cfg.btnId);
        if (!btn) return;
        const m = metalsState[cfg.key];
        if (!m) {
          btn.innerHTML = `<strong style="color:${cfg.titleColor}; font-weight:800;">${cfg.title}</strong><span style="color:#64748b; font-size:0.82rem;">--</span>`;
          return;
        }
        const chg = typeof m.dayChange === "number" ? m.dayChange : 0;
        const chgPct = typeof m.dayChangePct === "number" ? m.dayChangePct : 0;
        const isUp = chg >= 0;
        const chgColor = isUp ? "#15803d" : "#b91c1c";
        const sign = isUp ? "+" : "-";
        const pctSign = isUp ? "+" : "";
        const isOpen = activeMetalKey === cfg.key;
        const priceStr = fmtStripVal(cfg.key, m.cmp);
        const absChgStr = fmtStripVal(cfg.key, Math.abs(chg));
        const chgTxt = `${sign}${absChgStr} (${pctSign}${chgPct.toFixed(2)}%)`;
        let pillTimeStr = "";
        const nowMs = Date.now();
        const isItemLive = (cfg.key === "gold" || cfg.key === "silver")
          ? Boolean(getTargetMcxSlotMs(nowMs))
          : (cfg.key === "brent"
            ? Boolean(getTargetBrentSlotMs(nowMs))
            : Boolean(getTargetMetalSlotMs(nowMs)));
        if (cfg.key === "brent" || cfg.key === "gold" || cfg.key === "silver") {
          let tsMs = 0;
          if (cfg.key === "brent") {
            const brentCloseFallback = !isItemLive ? getLastBrentCloseSlotMs(nowMs) : 0;
            tsMs = (isItemLive ? (lastBrentSlotStart || (typeof m.marketTime === "number" && m.marketTime > 0 ? m.marketTime * 1000 : 0)) : (brentCloseFallback || lastBrentSlotStart)) || metalsState.updatedTs || 0;
          } else {
            const closeFallback = !isItemLive ? getLastMcxCloseSlotMs(nowMs) : 0;
            tsMs = (isItemLive ? (lastMcxSlotStart || metalsState.mcxUpdatedTs) : (closeFallback || metalsState.mcxUpdatedTs || lastMcxSlotStart)) || metalsState.updatedTs || 0;
          }
          if (tsMs > 0) {
            const tPart = new Date(tsMs).toLocaleTimeString("en-IN", { timeZone: "Asia/Kolkata", hour: "2-digit", minute: "2-digit", hour12: true });
            if (isItemLive) {
              pillTimeStr = tPart;
            } else {
              const dPart = new Date(tsMs).toLocaleDateString("en-IN", { timeZone: "Asia/Kolkata", day: "2-digit", month: "short" });
              pillTimeStr = `${dPart}, ${tPart}`;
            }
          }
        }
        btn.style.background = isUp ? "#f0fdf4" : "#fef2f2";
        btn.style.borderColor = isOpen ? "#2563eb" : (isUp ? "#bbf7d0" : "#fecaca");
        btn.setAttribute("aria-expanded", isOpen ? "true" : "false");
        btn.setAttribute("aria-label", `${cfg.title}: ${priceStr}, ${chgTxt}${pillTimeStr ? `, ${isItemLive ? "updated" : "closed"} ${pillTimeStr} IST` : ""}`);
        btn.innerHTML = `
          <strong style="color:${cfg.titleColor}; font-weight:800;">${cfg.title}</strong>
          <span style="display:inline-flex; align-items:center; gap:5px;">
            <span style="font-weight:800; color:#0f172a;">${priceStr}</span>
            <span style="font-weight:700; color:${chgColor}; font-size:0.8rem;">${chgTxt}</span>
            ${pillTimeStr ? `<span style="font-weight:600; color:#64748b; font-size:0.72rem;">${pillTimeStr}</span>` : ""}
          </span>
        `;
      });

      if (metaEl && (metalsState.updatedTs || metalsState.mcxUpdatedTs)) {
        try {
          const nowMs = Date.now();
          const isMcxLive = Boolean(getTargetMcxSlotMs(nowMs));
          const isGlobalLive = Boolean(getTargetMetalSlotMs(nowMs));
          const isBrentLive = Boolean(getTargetBrentSlotMs(nowMs));
          const refTs = metalsState.updatedTs || metalsState.mcxUpdatedTs;
          const tStr = new Date(refTs).toLocaleTimeString("en-IN", {
            timeZone: "Asia/Kolkata",
            hour: "2-digit",
            minute: "2-digit"
          });
          if (isMcxLive) {
            metaEl.textContent = `15-min delayed • Updated ${tStr} IST`;
          } else if (isGlobalLive || isBrentLive) {
            const mcxCloseTs = getLastMcxCloseSlotMs(nowMs) || metalsState.mcxUpdatedTs || lastMcxSlotStart || refTs;
            const mcxD = new Date(mcxCloseTs).toLocaleDateString("en-IN", {
              timeZone: "Asia/Kolkata",
              day: "2-digit",
              month: "short"
            });
            const mcxT = new Date(mcxCloseTs).toLocaleTimeString("en-IN", {
              timeZone: "Asia/Kolkata",
              hour: "2-digit",
              minute: "2-digit"
            });
            metaEl.textContent = `MCX Closed (${mcxD}, ${mcxT} IST) • Global 15m (${tStr} IST)`;
          } else {
            const dStr = new Date(refTs).toLocaleDateString("en-IN", {
              timeZone: "Asia/Kolkata",
              day: "2-digit",
              month: "short",
              year: "numeric"
            });
            metaEl.textContent = `Market Closed • Last Updated ${dStr}, ${tStr} IST`;
          }
        } catch (_) {}
      }

      if (activeMetalKey) {
        renderMetalDetail(activeMetalKey);
      }
    }

    function scheduleNextMetalRefresh() {
      if (refreshTimerId) {
        clearTimeout(refreshTimerId);
        refreshTimerId = null;
      }
      const now = Date.now();
      const metalSlot = getTargetMetalSlotMs(now);
      const mcxSlot = getTargetMcxSlotMs(now);
      const brentSlot = getTargetBrentSlotMs(now);
      const clk = getIstClock(now);
      if (metalSlot || mcxSlot || brentSlot) {
        let nextBoundaryMs = (Math.floor(now / SLOT_MS) + 1) * SLOT_MS;
        // If MCX is currently live and its session close (e.g. 23:55 IST) falls before the next 15-min boundary (00:00 IST),
        // wake up right after MCX closes to fetch the final closing quote and stamp the end-of-session date/time.
        if (mcxSlot && clk && !clk.isWeekend) {
          const closeMins = getMcxCloseMins(now);
          const secsToClose = (closeMins - clk.totalMins) * 60 - clk.sec;
          if (secsToClose > 0) {
            const closeAtMs = now + secsToClose * 1000;
            if (closeAtMs < nextBoundaryMs) {
              nextBoundaryMs = closeAtMs + 3000;
            }
          }
        }
        refreshTimerId = setTimeout(fetchMetals, Math.max(2000, nextBoundaryMs - now + 2000));
        return;
      }
      if (clk && !clk.isWeekend && clk.totalMins < 540) {
        const nextOpenMins = clk.totalMins < 330 ? 330 : (clk.totalMins < 390 ? 390 : 540);
        const secsToOpen = (nextOpenMins - clk.totalMins) * 60 - clk.sec;
        refreshTimerId = setTimeout(fetchMetals, Math.max(2000, secsToOpen * 1000 + 2000));
      }
    }

    async function fetchMetals() {
      const now = Date.now();
      const targetSlot = getTargetMetalSlotMs(now);
      const lastMetalCloseMs = !targetSlot ? getLastMetalCloseSlotMs(now) : 0;
      const targetMcxSlot = getTargetMcxSlotMs(now);
      const targetBrentSlot = getTargetBrentSlotMs(now);
      const lastMcxCloseMs = !targetMcxSlot ? getLastMcxCloseSlotMs(now) : 0;
      const lastBrentCloseMs = !targetBrentSlot ? getLastBrentCloseSlotMs(now) : 0;
      const slotParam = targetSlot ? `&slot=${targetSlot}` : (lastMetalCloseMs ? `&slot=${lastMetalCloseMs}` : "");
      const mcxSlotParam = targetMcxSlot ? `&slot=${targetMcxSlot}` : (lastMcxCloseMs ? `&slot=${lastMcxCloseMs}` : "");
      const brentSlotParam = targetBrentSlot ? `&slot=${targetBrentSlot}` : (lastBrentCloseMs ? `&slot=${lastBrentCloseMs}` : "");
      const shouldFetchMcx = !metalsState.gold || !metalsState.silver || (targetMcxSlot && lastMcxSlotStart !== targetMcxSlot) || (!targetMcxSlot && lastMcxCloseMs > 0 && lastMcxSlotStart < lastMcxCloseMs);
      const shouldFetchMetals = !metalsState.goldGlobal || !metalsState.silverGlobal || !metalsState.usdinr || (targetSlot && lastSlotStart !== targetSlot) || (!targetSlot && lastMetalCloseMs > 0 && lastSlotStart < lastMetalCloseMs);
      const shouldFetchBrent = !metalsState.brent || (targetBrentSlot && lastBrentSlotStart !== targetBrentSlot) || (!targetBrentSlot && lastBrentCloseMs > 0 && lastBrentSlotStart < lastBrentCloseMs);
      if (!shouldFetchMcx && !shouldFetchMetals && !shouldFetchBrent) {
        renderMetalButtons();
        scheduleNextMetalRefresh();
        return;
      }
      try {
        const [mcxGoldRes, mcxSilverRes, goldRes, silverRes, fxRes, brentRes] = await Promise.all([
          shouldFetchMcx ? fetch(`${PROXY_BASE}?symbol=GOLD1!&exchange=MCX${mcxSlotParam}`, { cache: "no-store" }) : Promise.resolve(null),
          shouldFetchMcx ? fetch(`${PROXY_BASE}?symbol=SILVER1!&exchange=MCX${mcxSlotParam}`, { cache: "no-store" }) : Promise.resolve(null),
          shouldFetchMetals ? fetch(`${PROXY_BASE}?symbol=GC%3DF&exchange=COMMODITY${slotParam}`, { cache: "no-store" }) : Promise.resolve(null),
          shouldFetchMetals ? fetch(`${PROXY_BASE}?symbol=SI%3DF&exchange=COMMODITY${slotParam}`, { cache: "no-store" }) : Promise.resolve(null),
          shouldFetchMetals ? fetch(`${PROXY_BASE}?symbol=INR%3DX&exchange=FX${slotParam}`, { cache: "no-store" }) : Promise.resolve(null),
          shouldFetchBrent ? fetch(`${PROXY_BASE}?symbol=BZ%3DF&exchange=COMMODITY${brentSlotParam}`, { cache: "no-store" }) : Promise.resolve(null)
        ]);
        const [mcxGoldRaw, mcxSilverRaw, goldRaw, silverRaw, fxRaw, brentRaw] = await Promise.all([
          mcxGoldRes && mcxGoldRes.ok ? mcxGoldRes.json() : null,
          mcxSilverRes && mcxSilverRes.ok ? mcxSilverRes.json() : null,
          goldRes && goldRes.ok ? goldRes.json() : null,
          silverRes && silverRes.ok ? silverRes.json() : null,
          fxRes && fxRes.ok ? fxRes.json() : null,
          brentRes && brentRes.ok ? brentRes.json() : null
        ]);
        if (mcxGoldRaw || mcxSilverRaw || goldRaw || silverRaw || fxRaw || brentRaw) {
          const hasValidNum = (raw) => Boolean(raw && typeof raw.cmp === "number" && Number.isFinite(raw.cmp));
          const mcxAllOk = !shouldFetchMcx || (hasValidNum(mcxGoldRaw) && hasValidNum(mcxSilverRaw));
          const globalAllOk = !shouldFetchMetals || (hasValidNum(goldRaw) && hasValidNum(silverRaw) && hasValidNum(fxRaw));
          const brentAllOk = !shouldFetchBrent || hasValidNum(brentRaw);
          const allGroupsOk = mcxAllOk && globalAllOk && brentAllOk;

          const rawMktSec = Math.max(
            (mcxGoldRaw && typeof mcxGoldRaw.marketTime === "number") ? mcxGoldRaw.marketTime : 0,
            (mcxSilverRaw && typeof mcxSilverRaw.marketTime === "number") ? mcxSilverRaw.marketTime : 0,
            (goldRaw && typeof goldRaw.marketTime === "number") ? goldRaw.marketTime : 0,
            (silverRaw && typeof silverRaw.marketTime === "number") ? silverRaw.marketTime : 0,
            (fxRaw && typeof fxRaw.marketTime === "number") ? fxRaw.marketTime : 0,
            (brentRaw && typeof brentRaw.marketTime === "number") ? brentRaw.marketTime : 0
          );
          const displayTs = targetSlot || targetMcxSlot || targetBrentSlot || (rawMktSec > 0 ? rawMktSec * 1000 : now);
          const mcxTs = targetMcxSlot || lastMcxCloseMs || metalsState.mcxUpdatedTs || displayTs;
          metalsState = {
            gold: hasValidNum(mcxGoldRaw) ? buildMetalQuote(mcxGoldRaw, "MCX Gold", "MCX Gold Futures (₹ / 10g)") : metalsState.gold,
            silver: hasValidNum(mcxSilverRaw) ? buildMetalQuote(mcxSilverRaw, "MCX Silver", "MCX Silver Futures (₹ / kg)") : metalsState.silver,
            goldGlobal: hasValidNum(goldRaw) ? buildMetalQuote(goldRaw, "Global Gold", "Global COMEX Gold Spot ($ / oz)") : metalsState.goldGlobal,
            silverGlobal: hasValidNum(silverRaw) ? buildMetalQuote(silverRaw, "Global Silver", "Global COMEX Silver Spot ($ / oz)") : metalsState.silverGlobal,
            usdinr: hasValidNum(fxRaw) ? buildMetalQuote(fxRaw, "USD / INR", "USD / INR (Global Spot Rate)") : metalsState.usdinr,
            brent: hasValidNum(brentRaw) ? buildMetalQuote(brentRaw, "Brent Crude", "Brent Crude (USD / bbl)") : metalsState.brent,
            updatedTs: displayTs,
            mcxUpdatedTs: mcxTs
          };
          if (shouldFetchMetals && globalAllOk) {
            if (targetSlot) {
              lastSlotStart = targetSlot;
            } else if (lastMetalCloseMs > 0) {
              lastSlotStart = lastMetalCloseMs;
            }
          }
          if (shouldFetchMcx && mcxAllOk) {
            if (targetMcxSlot) {
              lastMcxSlotStart = targetMcxSlot;
            } else if (lastMcxCloseMs > 0) {
              lastMcxSlotStart = lastMcxCloseMs;
            }
          }
          if (shouldFetchBrent && brentAllOk) {
            if (targetBrentSlot) {
              lastBrentSlotStart = targetBrentSlot;
            } else if (lastBrentCloseMs > 0) {
              lastBrentSlotStart = lastBrentCloseMs;
            }
          }
          renderMetalButtons();
          try {
            localStorage.setItem(CACHE_KEY, JSON.stringify({ slotStart: lastSlotStart, mcxSlotStart: lastMcxSlotStart, brentSlotStart: lastBrentSlotStart, state: metalsState }));
          } catch (_) {}
          if (allGroupsOk) {
            metalRetryCount = 0;
            scheduleNextMetalRefresh();
            return;
          }
          if (metalRetryCount < 3) {
            metalRetryCount += 1;
            refreshTimerId = setTimeout(fetchMetals, 3000);
            return;
          }
          scheduleNextMetalRefresh();
          return;
        }
      } catch (_) {}

      if (!hasCache && metalRetryCount < 3) {
        metalRetryCount += 1;
        refreshTimerId = setTimeout(fetchMetals, 3000);
        return;
      }
      scheduleNextMetalRefresh();
    }

    listEl.addEventListener("click", function (e) {
      const btn = e.target.closest("button[data-metal]");
      if (!btn) return;
      e.stopPropagation();
      const key = btn.getAttribute("data-metal");
      if (!key) return;
      if (activeMetalKey === key) {
        collapseMetalDetail(false);
        renderMetalButtons();
      } else {
        activeMetalKey = key;
        renderMetalButtons();
      }
    });

    // Collapse when clicking/tapping outside the metals strip
    document.addEventListener("click", function (e) {
      if (activeMetalKey && !stripEl.contains(e.target)) {
        collapseMetalDetail(false);
        renderMetalButtons();
      }
    });

    // Collapse when keyboard focus leaves the metals strip
    stripEl.addEventListener("focusout", function (e) {
      if (!activeMetalKey) return;
      if (e.relatedTarget && !stripEl.contains(e.relatedTarget)) {
        collapseMetalDetail(false);
        renderMetalButtons();
      }
    });

    // Collapse when cursor leaves the metals strip area (brief grace delay avoids accidental 1px flicker)
    let hoverLeaveTimer = null;
    stripEl.addEventListener("mouseenter", function () {
      if (hoverLeaveTimer) {
        clearTimeout(hoverLeaveTimer);
        hoverLeaveTimer = null;
      }
    });
    stripEl.addEventListener("mouseleave", function () {
      if (!activeMetalKey) return;
      hoverLeaveTimer = setTimeout(function () {
        if (activeMetalKey) {
          collapseMetalDetail(false);
          renderMetalButtons();
        }
      }, 150);
    });

    // Collapse on Escape key
    document.addEventListener("keydown", function (e) {
      if ((e.key === "Escape" || e.key === "Esc") && activeMetalKey) {
        collapseMetalDetail(true);
        renderMetalButtons();
      }
    });

    // Load cached metals immediately
    let hasCache = false;
    try {
      const cached = JSON.parse(localStorage.getItem(CACHE_KEY) || "null");
      if (cached && cached.state && (cached.state.gold || cached.state.silver || cached.state.brent)) {
        hasCache = true;
        lastSlotStart = Number(cached.slotStart || 0);
        lastMcxSlotStart = Number(cached.mcxSlotStart || 0);
        lastBrentSlotStart = Number(cached.brentSlotStart || 0);
        metalsState = cached.state;
        renderMetalButtons();
      }
    } catch (_) {}

    const initialSlot = getTargetMetalSlotMs(Date.now());
    const initialLastMetalClose = !initialSlot ? getLastMetalCloseSlotMs(Date.now()) : 0;
    const initialMcxSlot = getTargetMcxSlotMs(Date.now());
    const initialLastMcxClose = !initialMcxSlot ? getLastMcxCloseSlotMs(Date.now()) : 0;
    const initialBrentSlot = getTargetBrentSlotMs(Date.now());
    const initialLastBrentClose = !initialBrentSlot ? getLastBrentCloseSlotMs(Date.now()) : 0;
    if ((initialSlot && lastSlotStart !== initialSlot) || (!initialSlot && initialLastMetalClose > 0 && lastSlotStart < initialLastMetalClose) || (initialMcxSlot && lastMcxSlotStart !== initialMcxSlot) || (!initialMcxSlot && initialLastMcxClose > 0 && lastMcxSlotStart < initialLastMcxClose) || (initialBrentSlot && lastBrentSlotStart !== initialBrentSlot) || (!initialBrentSlot && initialLastBrentClose > 0 && lastBrentSlotStart < initialLastBrentClose) || !hasCache || !metalsState.gold || !metalsState.silver || !metalsState.goldGlobal || !metalsState.silverGlobal || !metalsState.usdinr || !metalsState.brent) {
      fetchMetals();
    } else {
      scheduleNextMetalRefresh();
    }

    document.addEventListener("visibilitychange", function () {
      if (document.hidden) return;
      const currentSlot = getTargetMetalSlotMs(Date.now());
      const currentLastMetalClose = !currentSlot ? getLastMetalCloseSlotMs(Date.now()) : 0;
      const currentMcxSlot = getTargetMcxSlotMs(Date.now());
      const currentLastMcxClose = !currentMcxSlot ? getLastMcxCloseSlotMs(Date.now()) : 0;
      const currentBrentSlot = getTargetBrentSlotMs(Date.now());
      const currentLastBrentClose = !currentBrentSlot ? getLastBrentCloseSlotMs(Date.now()) : 0;
      if ((currentSlot && lastSlotStart !== currentSlot) || (!currentSlot && currentLastMetalClose > 0 && lastSlotStart < currentLastMetalClose) || (currentMcxSlot && lastMcxSlotStart !== currentMcxSlot) || (!currentMcxSlot && currentLastMcxClose > 0 && lastMcxSlotStart < currentLastMcxClose) || (currentBrentSlot && lastBrentSlotStart !== currentBrentSlot) || (!currentBrentSlot && currentLastBrentClose > 0 && lastBrentSlotStart < currentLastBrentClose)) {
        fetchMetals();
      } else {
        renderMetalButtons();
        scheduleNextMetalRefresh();
      }
    });
  })();

  // Market Mood by Stocks 360 AI (single-line link on Home -> dedicated market-mood.html page)
  (function initHomeAiMoodStrip() {
    const stripEl = document.getElementById("home-ai-mood-strip");
    const titleEl = document.getElementById("home-ai-mood-title");
    const tsEl = document.getElementById("home-ai-mood-timestamp");
    if (!stripEl || !tsEl) return;

    const CACHE_KEY = "stocks360_home_ai_mood_v23";
    const SLOT_MS = 30 * 60 * 1000;
    const OFFSET_15 = 15 * 60 * 1000;
    const API_URL = "https://stocks360-quotes.stocks360-app.workers.dev/api/market-ai-pulse";
    let lastCacheToken = "";
    let currentMoodData = null;
    let timerId = null;

    function getIstState(nowMs) {
      const ts = typeof nowMs === "number" ? nowMs : Date.now();
      try {
        const dt = new Date(ts);
        const parts = new Intl.DateTimeFormat("en-US", {
          timeZone: "Asia/Kolkata",
          weekday: "short",
          hour: "2-digit",
          minute: "2-digit",
          second: "2-digit",
          hour12: false,
          hourCycle: "h23"
        }).formatToParts(dt);
        const getVal = function (type) {
          const p = parts.find(function (x) { return x.type === type; });
          return p ? p.value : "";
        };
        const wd = getVal("weekday");
        const hrRaw = parseInt(getVal("hour"), 10);
        const hr = hrRaw === 24 ? 0 : hrRaw;
        const min = parseInt(getVal("minute"), 10);
        const sec = parseInt(getVal("second"), 10) || 0;
        if (!Number.isFinite(hr) || !Number.isFinite(min)) return null;
        const totalMins = hr * 60 + min;
        const isWeekend = wd === "Sat" || wd === "Sun";
        const isMorningHours = !isWeekend && totalMins >= 390 && totalMins < 555; // 06:30 AM - 09:14 AM IST
        const isMarketHours = !isWeekend && totalMins >= 555 && totalMins < 960; // 09:15 AM - 03:59 PM IST
        let backDays = 0;
        if (wd === "Sat") backDays = 1;
        else if (wd === "Sun") backDays = 2;
        else if (totalMins < 390) backDays = wd === "Mon" ? 3 : 1;
        const morningDateKey = new Intl.DateTimeFormat("en-CA", {
          timeZone: "Asia/Kolkata",
          year: "numeric",
          month: "2-digit",
          day: "2-digit"
        }).format(dt);
        const eodDateKey = new Intl.DateTimeFormat("en-CA", {
          timeZone: "Asia/Kolkata",
          year: "numeric",
          month: "2-digit",
          day: "2-digit"
        }).format(new Date(ts - backDays * 86400000));
        const eodPhase = (!isWeekend && totalMins >= 960 && totalMins < 1140) ? "close" : "final";
        const minMs = Date.parse(`${morningDateKey}T09:15:00+05:30`);
        const maxMs = Date.parse(`${morningDateKey}T15:45:00+05:30`);
        const rawSlotStart = Math.floor((ts - OFFSET_15) / SLOT_MS) * SLOT_MS + OFFSET_15;
        const slotStart = isMarketHours ? Math.min(maxMs, Math.max(minMs, rawSlotStart)) : Math.floor(ts / (15 * 60 * 1000)) * (15 * 60 * 1000);
        const cacheToken = isMorningHours
          ? `morning:${morningDateKey}`
          : (isMarketHours ? `intraday:${slotStart}` : `eod:${eodDateKey}:${eodPhase}`);
        return {
          isWeekend: isWeekend,
          totalMins: totalMins,
          sec: sec,
          isMorningHours: isMorningHours,
          isMarketHours: isMarketHours,
          slotStart: slotStart,
          cacheToken: cacheToken
        };
      } catch (_) {
        return null;
      }
    }

    function renderMood() {
      if (!currentMoodData) return;
      const isEod = currentMoodData.mode === "eod";
      const isMorning = currentMoodData.mode === "morning";
      const rawTs = currentMoodData.timestampLabel || currentMoodData.updatedIst || "";
      if (titleEl) {
        if (isMorning) {
          titleEl.textContent = currentMoodData.buttonLabel || "Market Outlook";
        } else if (isEod) {
          titleEl.textContent = currentMoodData.buttonLabel || "Market Snapshot";
        } else {
          titleEl.textContent = "Market Live";
        }
      }
      if (currentMoodData.timestampLabel) {
        tsEl.textContent = currentMoodData.timestampLabel;
      } else {
        tsEl.textContent = (isEod || isMorning) ? rawTs : (rawTs ? `Last updated at ${rawTs}` : "");
      }
    }

    function scheduleNextMoodTick() {
      if (timerId) {
        clearTimeout(timerId);
        timerId = null;
      }
      const now = Date.now();
      const st = getIstState(now);
      if (!st || st.isWeekend) return;
      if (st.totalMins < 390) {
        const secsToMorning = (391 - st.totalMins) * 60 - st.sec;
        timerId = setTimeout(fetchAiMood, Math.max(2000, secsToMorning * 1000 + 3000));
        return;
      }
      if (st.totalMins < 555) {
        const secsToOpen = (555 - st.totalMins) * 60 - st.sec;
        timerId = setTimeout(fetchAiMood, Math.max(2000, secsToOpen * 1000 + 3000));
        return;
      }
      if (st.totalMins < 960) {
        let nextMs = (Math.floor(now / SLOT_MS) + 1) * SLOT_MS;
        const secsToEod = (961 - st.totalMins) * 60 - st.sec;
        if (secsToEod > 0) {
          const eodAtMs = now + secsToEod * 1000;
          if (eodAtMs < nextMs) nextMs = eodAtMs;
        }
        timerId = setTimeout(fetchAiMood, Math.max(2000, nextMs - now + 3000));
        return;
      }
      if (st.totalMins < 1140) {
        const secsToFinalEod = (1141 - st.totalMins) * 60 - st.sec;
        timerId = setTimeout(fetchAiMood, Math.max(2000, secsToFinalEod * 1000 + 3000));
      }
    }

    async function fetchAiMood() {
      const now = Date.now();
      const st = getIstState(now);
      const token = st ? st.cacheToken : `intraday:${Math.floor(now / SLOT_MS) * SLOT_MS}`;
      if (currentMoodData && lastCacheToken === token) {
        renderMood();
        scheduleNextMoodTick();
        return;
      }
      try {
        const query = st && st.isMarketHours
          ? `?slot=${st.slotStart}`
          : (st && st.isMorningHours ? `?morning=${encodeURIComponent(token)}` : `?eod=${encodeURIComponent(token)}`);
        const res = await fetch(`${API_URL}${query}`, { cache: "no-store" });
        if (res.ok) {
          const data = await res.json();
          if (data && data.analysis) {
            currentMoodData = data;
            lastCacheToken = token;
            try {
              localStorage.setItem(CACHE_KEY, JSON.stringify({ cacheToken: token, data: data }));
            } catch (_) {}
            renderMood();
          }
        }
      } catch (_) {}
      scheduleNextMoodTick();
    }

    try {
      const cached = JSON.parse(localStorage.getItem(CACHE_KEY) || "null");
      const st = getIstState(Date.now());
      if (cached && cached.data && cached.data.analysis) {
        currentMoodData = cached.data;
        if (st && cached.cacheToken === st.cacheToken) {
          lastCacheToken = st.cacheToken;
        }
        renderMood();
      }
    } catch (_) {}

    fetchAiMood();
    document.addEventListener("visibilitychange", function () {
      if (!document.hidden) fetchAiMood();
    });
  })();
});
