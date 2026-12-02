/**
 * Stocks 360 - US Stocks Search & Market Snapshot (Phase 2)
 * - Automatic America/New_York DST-aware market hours (09:30 - 16:15 ET, Mon-Fri)
 * - 10,000+ SEC EDGAR ticker autocomplete + Day-1 direct ticker lookup
 * - Single-active-table US Market Snapshot (Indices, Sectors, Gainers, Losers, 52W High/Low)
 */
(function () {
  const WORKER_BASE = "https://stocks360-quotes.stocks360-app.workers.dev";
  const SLOT_MS = 15 * 60 * 1000;

  const US_BENCHMARKS = [
    { symbol: "^GSPC", label: "S&P 500" },
    { symbol: "^IXIC", label: "NASDAQ Composite" },
    { symbol: "^DJI", label: "Dow Jones Industrial" },
    { symbol: "^VIX", label: "CBOE VIX" }
  ];

  const US_INDICES = [
    { symbol: "^GSPC", name: "S&P 500" },
    { symbol: "^NDX", name: "NASDAQ 100" },
    { symbol: "^IXIC", name: "NASDAQ Composite" },
    { symbol: "^DJI", name: "Dow Jones Industrial Average" },
    { symbol: "^RUT", name: "Russell 2000" },
    { symbol: "^VIX", name: "CBOE Volatility Index (VIX)" }
  ];

  const US_SECTORS = [
    { symbol: "XLK", name: "Technology (XLK)" },
    { symbol: "XLF", name: "Financials (XLF)" },
    { symbol: "XLV", name: "Healthcare (XLV)" },
    { symbol: "XLY", name: "Consumer Discretionary (XLY)" },
    { symbol: "XLP", name: "Consumer Staples (XLP)" },
    { symbol: "XLE", name: "Energy (XLE)" },
    { symbol: "XLI", name: "Industrials (XLI)" },
    { symbol: "XLC", name: "Communication Services (XLC)" },
    { symbol: "XLU", name: "Utilities (XLU)" },
    { symbol: "XLRE", name: "Real Estate (XLRE)" },
    { symbol: "XLB", name: "Materials (XLB)" }
  ];

  const US_MOVER_UNIVERSE = [
    "AAPL", "MSFT", "NVDA", "AMZN", "GOOGL", "META", "TSLA", "BRK-B",
    "AVGO", "LLY", "JPM", "V", "WMT", "MA", "UNH", "XOM",
    "COST", "PG", "JNJ", "HD", "ORCL", "NFLX", "AMD", "CRM", "KO"
  ];

  const SNAPSHOT_LINKS = [
    { id: "us-indices", label: "US Indices" },
    { id: "us-sectors", label: "US Sectors" },
    { id: "us-gainers", label: "Top Gainers" },
    { id: "us-losers", label: "Top Losers" },
    { id: "us-high52", label: "52-Week High" },
    { id: "us-low52", label: "52-Week Low" }
  ];

  let usTickers = [];
  let activeSegId = null;
  let lastOpenedSegId = null;
  let activeSuggestIdx = -1;
  let currentMatches = [];

  function esc(str) {
    return String(str == null ? "" : str)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function announceA11y(text) {
    try {
      if (typeof window !== "undefined" && typeof window.speakText === "function" && localStorage.getItem("stocks360_special_a11y") === "true") {
        window.speakText(text, true);
      }
    } catch (_) {}
  }

  function fmtUsd(v) {
    if (typeof v !== "number" || !Number.isFinite(v)) return "--";
    return "$" + v.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  }

  function fmtNum(v) {
    if (typeof v !== "number" || !Number.isFinite(v)) return "--";
    return v.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  }

  function fmtPct(v) {
    if (typeof v !== "number" || !Number.isFinite(v)) return "--";
    return (v >= 0 ? "+" : "") + v.toFixed(2) + "%";
  }

  // Automatic America/New_York DST-aware clock (09:30 - 16:15 ET, Mon-Fri)
  function getNyClock(nowMs) {
    try {
      const dt = new Date(nowMs || Date.now());
      const parts = new Intl.DateTimeFormat("en-US", {
        timeZone: "America/New_York",
        weekday: "short",
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
        hour: "2-digit",
        minute: "2-digit",
        hour12: false,
        hourCycle: "h23"
      }).formatToParts(dt);
      const getVal = (t) => (parts.find((p) => p.type === t) || {}).value || "";
      const wd = getVal("weekday");
      const hrRaw = parseInt(getVal("hour"), 10);
      const hr = hrRaw === 24 ? 0 : hrRaw;
      const min = parseInt(getVal("minute"), 10);
      return {
        weekday: wd,
        year: parseInt(getVal("year"), 10),
        month: parseInt(getVal("month"), 10),
        day: parseInt(getVal("day"), 10),
        isWeekend: wd === "Sat" || wd === "Sun",
        totalMins: hr * 60 + min
      };
    } catch (_) {
      return null;
    }
  }

  function getUsSlotMs() {
    const now = Date.now();
    const ny = getNyClock(now);
    if (!ny || ny.isWeekend) return null;
    if (ny.totalMins < 570 || ny.totalMins > 975) return null; // Outside 09:30 - 16:15 ET
    return Math.floor(now / SLOT_MS) * SLOT_MS;
  }

  function isUsMarketHours() {
    const ny = getNyClock(Date.now());
    if (!ny || ny.isWeekend) return false;
    return ny.totalMins >= 570 && ny.totalMins <= 960; // 09:30 to 16:00 ET
  }

  function formatUsEtTimestamp(marketTimeSec, fallbackTs) {
    const raw = (typeof marketTimeSec === "number" && Number.isFinite(marketTimeSec) && marketTimeSec > 0)
      ? (marketTimeSec < 1e12 ? marketTimeSec * 1000 : marketTimeSec)
      : (fallbackTs || getUsSlotMs() || Date.now());
    return new Date(raw).toLocaleTimeString("en-US", {
      timeZone: "America/New_York",
      hour: "2-digit",
      minute: "2-digit"
    });
  }

  function getLastUsClosingDateStr(marketTimeSec) {
    if (typeof marketTimeSec === "number" && Number.isFinite(marketTimeSec) && marketTimeSec > 0) {
      const ms = marketTimeSec < 1e12 ? marketTimeSec * 1000 : marketTimeSec;
      return new Intl.DateTimeFormat("en-GB", {
        timeZone: "America/New_York",
        day: "2-digit",
        month: "2-digit",
        year: "numeric"
      }).format(new Date(ms)).replace(/\//g, "");
    }
    const ny = getNyClock(Date.now());
    if (!ny) return "";
    // Construct UTC noon for NY's current calendar date, then roll back if pre-market or weekend
    const d = new Date(Date.UTC(ny.year, ny.month - 1, ny.day, 12, 0, 0));
    let rollbackDays = 0;
    if (ny.weekday === "Sat") rollbackDays = 1;
    else if (ny.weekday === "Sun") rollbackDays = 2;
    else if (ny.totalMins < 570) rollbackDays = ny.weekday === "Mon" ? 3 : 1; // Before 09:30 ET: show prior session
    if (rollbackDays > 0) d.setUTCDate(d.getUTCDate() - rollbackDays);
    const dd = String(d.getUTCDate()).padStart(2, "0");
    const mm = String(d.getUTCMonth() + 1).padStart(2, "0");
    const yyyy = d.getUTCFullYear();
    return `${dd}${mm}${yyyy}`;
  }

  function updateHeaderClock(customTs, marketTimeSec) {
    const headingEl = document.getElementById("us-snapshot-main-heading") || document.getElementById("page-heading");
    const hintEl = document.getElementById("us-market-hint");
    const slot = getUsSlotMs();
    if (slot) {
      const etStr = formatUsEtTimestamp(marketTimeSec, customTs || slot);
      if (headingEl) headingEl.textContent = `US Market Snapshot as of ${etStr} ET`;
      if (hintEl) hintEl.textContent = `15-Minute Delayed Quotes • ${etStr} ET`;
    } else {
      const dStr = getLastUsClosingDateStr(marketTimeSec);
      if (headingEl) headingEl.textContent = `US Closing Market Snapshot as on ${dStr}`;
      if (hintEl) hintEl.textContent = `NASDAQ & NYSE • As on ${dStr}`;
    }
  }

  async function fetchBatchQuotes(symbols, exchange) {
    const slot = getUsSlotMs();
    const slotParam = slot ? `&slot=${slot}` : "";
    const url = `${WORKER_BASE}/quotes?symbols=${encodeURIComponent(symbols.join(","))}&exchange=${encodeURIComponent(exchange)}${slotParam}`;
    const res = await fetch(url, { cache: "no-store" });
    if (!res.ok) return {};
    const j = await res.json();
    return (j && j.quotes) || {};
  }

  async function loadBenchmarks() {
    const sec = document.getElementById("us-benchmarks-section");
    if (!sec) return;
    sec.innerHTML = `<div style="padding:16px; background:#ffffff; border:1px solid #e2e8f0; border-radius:12px; color:#64748b;">Loading US Benchmark Indices...</div>`;
    try {
      const quotes = await fetchBatchQuotes(US_BENCHMARKS.map((b) => b.symbol), "INDEX");
      const spQuote = quotes["^GSPC"];
      if (spQuote && spQuote.marketTime) updateHeaderClock(null, spQuote.marketTime);
      const cards = US_BENCHMARKS.map((b) => {
        const q = quotes[b.symbol];
        const val = q ? fmtNum(q.cmp) : "--";
        const pct = q ? fmtPct(q.dayChangePct) : "--";
        const up = q && q.dayChangePct >= 0;
        const col = q ? (up ? "#16a34a" : "#dc2626") : "#64748b";
        return `
          <div style="background:#f8fafc; border:1px solid #e2e8f0; border-radius:10px; padding:12px 14px;">
            <div style="font-size:0.78rem; font-weight:700; color:#475569;">${esc(b.label)}</div>
            <div style="display:flex; align-items:baseline; justify-content:space-between; gap:8px; margin-top:4px;">
              <strong style="font-size:1.12rem; color:#0f172a;">${val}</strong>
              <span style="font-size:0.84rem; font-weight:800; color:${col};">${pct}</span>
            </div>
          </div>
        `;
      }).join("");

      const benchBadge = isUsMarketHours()
        ? `Market Hours • ${formatUsEtTimestamp(spQuote && spQuote.marketTime)} ET • 15-min delayed`
        : `Closing Snapshot • ${getLastUsClosingDateStr(spQuote && spQuote.marketTime)}`;

      sec.innerHTML = `
        <div style="background:#ffffff; border:1px solid #e2e8f0; border-radius:12px; padding:14px 16px; box-shadow:0 2px 8px rgba(15,23,42,0.04);">
          <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:8px; margin-bottom:10px;">
            <h2 style="margin:0; font-size:1.1rem; color:#0f172a; font-weight:800;">US Benchmark Indices</h2>
            <span style="font-size:0.78rem; color:#64748b; font-weight:600;">${esc(benchBadge)}</span>
          </div>
          <div style="display:grid; grid-template-columns:repeat(auto-fit, minmax(200px, 1fr)); gap:10px;">
            ${cards}
          </div>
        </div>
      `;
    } catch (_) {
      sec.innerHTML = `<div style="padding:16px; background:#ffffff; border:1px solid #e2e8f0; border-radius:12px; color:#64748b;">US Benchmark Indices unavailable right now.</div>`;
    }
  }

  function renderSnapshotLinks() {
    const el = document.getElementById("us-snapshot-links");
    if (!el) return;
    el.innerHTML = SNAPSHOT_LINKS.map((seg) => {
      const sel = activeSegId === seg.id;
      return `
        <a
          href="#us-snapshot-panel"
          id="us-seg-link-${seg.id}"
          class="us-snapshot-link"
          data-seg="${seg.id}"
          aria-controls="us-snapshot-panel"
          aria-expanded="${sel ? "true" : "false"}"
          style="display:inline-flex; align-items:center; padding:8px 14px; border-radius:8px; font-size:0.88rem; font-weight:700; text-decoration:none; border:1px solid ${sel ? "#2563eb" : "#cbd5e1"}; background:${sel ? "#2563eb" : "#ffffff"}; color:${sel ? "#ffffff" : "#1e293b"};"
        >
          ${esc(seg.label)}
        </a>
      `;
    }).join("");

    el.querySelectorAll(".us-snapshot-link").forEach((a) => {
      a.addEventListener("click", function (e) {
        e.preventDefault();
        openUsSegment(this.getAttribute("data-seg"), true);
      });
    });
  }

  function closeUsSegment(restoreFocus) {
    const panel = document.getElementById("us-snapshot-panel");
    const prev = lastOpenedSegId;
    activeSegId = null;
    if (panel) {
      panel.hidden = true;
      panel.innerHTML = "";
    }
    renderSnapshotLinks();
    if (restoreFocus && prev) {
      const btn = document.getElementById("us-seg-link-" + prev);
      if (btn && typeof btn.focus === "function") btn.focus();
    }
    announceA11y("Closed US market table.");
  }

  async function openUsSegment(segId, shouldScroll) {
    const panel = document.getElementById("us-snapshot-panel");
    if (!panel || !segId) return;
    activeSegId = segId;
    lastOpenedSegId = segId;
    renderSnapshotLinks();

    const meta = SNAPSHOT_LINKS.find((s) => s.id === segId);
    const title = meta ? meta.label : segId;
    panel.hidden = false;
    panel.innerHTML = `<div style="padding:18px; background:#ffffff; border:1px solid #e2e8f0; border-radius:12px; color:#64748b;">Loading ${esc(title)}...</div>`;

    if (shouldScroll) {
      const topEl = document.getElementById("us-snapshot-links-section") || panel;
      if (typeof topEl.scrollIntoView === "function") topEl.scrollIntoView({ behavior: "smooth", block: "start" });
    }

    try {
      let rowsHtml = "";
      let colsHtml = "";
      let subtitle = "15-min delayed";

      if (segId === "us-indices") {
        const quotes = await fetchBatchQuotes(US_INDICES.map((i) => i.symbol), "INDEX");
        colsHtml = `
          <th scope="col" style="padding:10px 14px; text-align:left;">Index</th>
          <th scope="col" style="padding:10px 14px; text-align:right;">Last</th>
          <th scope="col" style="padding:10px 14px; text-align:right;">Change %</th>
          <th scope="col" style="padding:10px 14px; text-align:right;">Day High / Low</th>
        `;
        rowsHtml = US_INDICES.map((idx) => {
          const q = quotes[idx.symbol];
          const chgCol = q && q.dayChangePct >= 0 ? "#16a34a" : "#dc2626";
          return `
            <tr style="border-bottom:1px solid #f1f5f9;">
              <td style="padding:10px 14px; font-weight:700; color:#0f172a;">${esc(idx.name)}</td>
              <td style="padding:10px 14px; text-align:right; font-weight:700;">${q ? fmtNum(q.cmp) : "--"}</td>
              <td style="padding:10px 14px; text-align:right; font-weight:800; color:${chgCol};">${q ? fmtPct(q.dayChangePct) : "--"}</td>
              <td style="padding:10px 14px; text-align:right; color:#475569;">${q ? `${fmtNum(q.dayHigh)} / ${fmtNum(q.dayLow)}` : "--"}</td>
            </tr>
          `;
        }).join("");
      } else if (segId === "us-sectors") {
        const quotes = await fetchBatchQuotes(US_SECTORS.map((s) => s.symbol), "US");
        colsHtml = `
          <th scope="col" style="padding:10px 14px; text-align:left;">Sector ETF</th>
          <th scope="col" style="padding:10px 14px; text-align:right;">Last ($)</th>
          <th scope="col" style="padding:10px 14px; text-align:right;">Change %</th>
          <th scope="col" style="padding:10px 14px; text-align:right;">52W High / Low</th>
        `;
        const sorted = US_SECTORS.map((s) => ({ ...s, q: quotes[s.symbol] }))
          .sort((a, b) => ((b.q && b.q.dayChangePct) || -999) - ((a.q && a.q.dayChangePct) || -999));
        rowsHtml = sorted.map(({ name, q }) => {
          const chgCol = q && q.dayChangePct >= 0 ? "#16a34a" : "#dc2626";
          return `
            <tr style="border-bottom:1px solid #f1f5f9;">
              <td style="padding:10px 14px; font-weight:700; color:#0f172a;">${esc(name)}</td>
              <td style="padding:10px 14px; text-align:right; font-weight:700;">${q ? fmtUsd(q.cmp) : "--"}</td>
              <td style="padding:10px 14px; text-align:right; font-weight:800; color:${chgCol};">${q ? fmtPct(q.dayChangePct) : "--"}</td>
              <td style="padding:10px 14px; text-align:right; color:#475569;">${q && q.high52 ? `${fmtUsd(q.high52)} / ${fmtUsd(q.low52)}` : "--"}</td>
            </tr>
          `;
        }).join("");
      } else {
        const quotes = await fetchBatchQuotes(US_MOVER_UNIVERSE, "US");
        let list = Object.values(quotes).filter((q) => q && typeof q.cmp === "number");
        if (segId === "us-gainers") {
          list = list.filter((q) => q.dayChangePct > 0).sort((a, b) => b.dayChangePct - a.dayChangePct).slice(0, 15);
          subtitle = "Large-Cap US Leaders (15-min delayed)";
        } else if (segId === "us-losers") {
          list = list.filter((q) => q.dayChangePct < 0).sort((a, b) => a.dayChangePct - b.dayChangePct).slice(0, 15);
          subtitle = "Large-Cap US Leaders (15-min delayed)";
        } else if (segId === "us-high52") {
          list = list.filter((q) => q.high52 && q.cmp >= q.high52 * 0.96).sort((a, b) => (b.cmp / b.high52) - (a.cmp / a.high52)).slice(0, 15);
          subtitle = "Near 52-Week High";
        } else if (segId === "us-low52") {
          list = list.filter((q) => q.low52 && q.cmp <= q.low52 * 1.08).sort((a, b) => (a.cmp / a.low52) - (b.cmp / b.low52)).slice(0, 15);
          subtitle = "Near 52-Week Low";
        }
        colsHtml = `
          <th scope="col" style="padding:10px 14px; text-align:left;">Ticker</th>
          <th scope="col" style="padding:10px 14px; text-align:right;">Price ($)</th>
          <th scope="col" style="padding:10px 14px; text-align:right;">Change %</th>
          <th scope="col" style="padding:10px 14px; text-align:right;">52W Range</th>
        `;
        rowsHtml = list.length
          ? list.map((q) => {
              const chgCol = q.dayChangePct >= 0 ? "#16a34a" : "#dc2626";
              return `
                <tr style="border-bottom:1px solid #f1f5f9;">
                  <td style="padding:10px 14px;"><a href="#us-company-result" class="us-row-pick" data-sym="${esc(q.symbol)}" style="font-weight:800; color:#1d4ed8; text-decoration:none;">${esc(q.symbol)}</a></td>
                  <td style="padding:10px 14px; text-align:right; font-weight:700;">${fmtUsd(q.cmp)}</td>
                  <td style="padding:10px 14px; text-align:right; font-weight:800; color:${chgCol};">${fmtPct(q.dayChangePct)}</td>
                  <td style="padding:10px 14px; text-align:right; color:#475569;">${q.high52 ? `${fmtUsd(q.low52)} - ${fmtUsd(q.high52)}` : "--"}</td>
                </tr>
              `;
            }).join("")
          : `<tr><td colspan="4" style="padding:18px; text-align:center; color:#64748b;">No qualifying US stocks right now.</td></tr>`;
      }

      if (activeSegId !== segId) return;
      panel.innerHTML = `
        <div style="background:#ffffff; border:1px solid #e2e8f0; border-radius:12px; overflow:hidden; box-shadow:0 2px 10px rgba(15,23,42,0.05);">
          <div style="padding:14px 16px; border-bottom:1px solid #e2e8f0; background:#f8fafc; display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:10px;">
            <div>
              <h2 id="us-snapshot-heading" tabindex="-1" style="margin:0; font-size:1.15rem; color:#0f172a; font-weight:800;">${esc(title)}</h2>
              <p style="margin:3px 0 0 0; font-size:0.8rem; color:#64748b;">${esc(subtitle)}</p>
            </div>
            <button type="button" id="btn-close-us-seg" aria-label="Close ${esc(title)} table" style="padding:7px 14px; border-radius:7px; border:1px solid #0f172a; background:#0f172a; color:#ffffff; font-weight:700; font-size:0.82rem; cursor:pointer;">
              Close Table
            </button>
          </div>
          <div class="table-responsive-wrapper" tabindex="0" role="region" aria-label="${esc(title)} Table" style="overflow-x:auto;">
            <table class="stocks360-data-table" style="width:100%; border-collapse:collapse; font-size:0.88rem; min-width:520px;">
              <thead>
                <tr style="background:#f8fafc; border-bottom:1px solid #e2e8f0; color:#475569; font-size:0.76rem; text-transform:uppercase;">
                  ${colsHtml}
                </tr>
              </thead>
              <tbody>${rowsHtml}</tbody>
            </table>
          </div>
        </div>
      `;
      const closeBtn = document.getElementById("btn-close-us-seg");
      if (closeBtn) closeBtn.addEventListener("click", () => closeUsSegment(true));
      panel.querySelectorAll(".us-row-pick").forEach((a) => {
        a.addEventListener("click", function (e) {
          e.preventDefault();
          openUsCompanyPreview(this.getAttribute("data-sym"));
        });
      });
      const h = document.getElementById("us-snapshot-heading");
      if (h && shouldScroll && typeof h.focus === "function") h.focus({ preventScroll: true });
    } catch (_) {
      panel.innerHTML = `<div style="padding:18px; background:#ffffff; border:1px solid #e2e8f0; border-radius:12px; color:#dc2626;">Unable to load ${esc(title)} right now.</div>`;
    }
  }

  async function loadUsTickers() {
    try {
      const res = await fetch(`${WORKER_BASE}/api/us-tickers`);
      if (!res.ok) throw new Error("Failed");
      const j = await res.json();
      usTickers = Array.isArray(j.tickers) ? j.tickers : [];
    } catch (_) {}
  }

  function closeSuggestions() {
    const listEl = document.getElementById("us-stock-suggestions");
    const inputEl = document.getElementById("us-stock-search");
    if (listEl) {
      listEl.hidden = true;
      listEl.innerHTML = "";
    }
    if (inputEl) inputEl.setAttribute("aria-expanded", "false");
    activeSuggestIdx = -1;
  }

  function updateSuggestionHighlight() {
    const listEl = document.getElementById("us-stock-suggestions");
    if (!listEl) return;
    const items = listEl.querySelectorAll(".stock-suggest-item");
    items.forEach((el, idx) => {
      if (idx === activeSuggestIdx) {
        el.style.background = "#eff6ff";
        el.style.borderLeft = "4px solid #2563eb";
        el.setAttribute("aria-selected", "true");
        if (typeof el.scrollIntoView === "function") el.scrollIntoView({ block: "nearest" });
      } else {
        el.style.background = "#ffffff";
        el.style.borderLeft = "4px solid transparent";
        el.setAttribute("aria-selected", "false");
      }
    });
  }

  function renderSuggestions(query) {
    const listEl = document.getElementById("us-stock-suggestions");
    const inputEl = document.getElementById("us-stock-search");
    if (!listEl || !inputEl) return;
    const q = String(query || "").trim().toLowerCase();
    if (!q) {
      closeSuggestions();
      return;
    }

    const exact = [];
    const prefix = [];
    const partial = [];
    for (let i = 0; i < usTickers.length; i++) {
      const t = usTickers[i];
      const sl = t.s.toLowerCase();
      const nl = t.n.toLowerCase();
      if (sl === q) exact.push(t);
      else if (sl.startsWith(q) || nl.startsWith(q)) prefix.push(t);
      else if (sl.includes(q) || nl.includes(q)) partial.push(t);
      if (exact.length + prefix.length + partial.length >= 25) break;
    }
    currentMatches = [...exact, ...prefix, ...partial].slice(0, 6);
    if (currentMatches.length === 0) {
      closeSuggestions();
      return;
    }

    listEl.innerHTML = currentMatches.map((m, idx) => `
      <div class="stock-suggest-item" data-idx="${idx}" data-sym="${esc(m.s)}" role="option" aria-selected="false" style="padding:10px 14px; border-bottom:1px solid #f1f5f9; border-left:4px solid transparent; cursor:pointer; display:flex; justify-content:space-between; align-items:center; transition:background 0.15s, border-left 0.15s;">
        <div>
          <span style="font-weight:700; color:#2563eb; font-size:0.95rem; margin-right:8px;">${esc(m.s)}</span>
          <span style="font-size:0.9rem; color:#1e293b;">${esc(m.n)}</span>
        </div>
        <div style="font-size:0.75rem; color:#2563eb; font-weight:700;">US Stock</div>
      </div>
    `).join("");
    listEl.hidden = false;
    inputEl.setAttribute("aria-expanded", "true");
    activeSuggestIdx = -1;

    listEl.querySelectorAll(".stock-suggest-item").forEach((item) => {
      item.addEventListener("mouseenter", function () {
        const idx = parseInt(this.getAttribute("data-idx"), 10);
        if (!isNaN(idx)) {
          activeSuggestIdx = idx;
          updateSuggestionHighlight();
        }
      });
      item.addEventListener("mousedown", function (e) {
        e.preventDefault();
        openUsCompanyPreview(this.getAttribute("data-sym"));
      });
    });
  }

  function fmtLargeUsd(v) {
    if (typeof v !== "number" || !Number.isFinite(v)) return "--";
    const abs = Math.abs(v);
    const sign = v < 0 ? "-" : "";
    if (abs >= 1e12) return sign + "$" + (abs / 1e12).toFixed(2) + "T";
    if (abs >= 1e9) return sign + "$" + (abs / 1e9).toFixed(2) + "B";
    if (abs >= 1e6) return sign + "$" + (abs / 1e6).toFixed(2) + "M";
    return sign + "$" + abs.toLocaleString("en-US", { maximumFractionDigits: 0 });
  }

  function fmtVol(v) {
    if (typeof v !== "number" || !Number.isFinite(v)) return "--";
    if (v >= 1e9) return (v / 1e9).toFixed(2) + "B";
    if (v >= 1e6) return (v / 1e6).toFixed(2) + "M";
    if (v >= 1e3) return (v / 1e3).toFixed(1) + "K";
    return v.toLocaleString("en-US");
  }

  function renderMetricTile(label, value, sub) {
    return `
      <div style="background:#f8fafc; border:1px solid #e2e8f0; border-radius:8px; padding:11px 12px;">
        <div style="font-size:0.74rem; color:#64748b; font-weight:600;">${esc(label)}</div>
        <strong style="display:block; font-size:0.98rem; color:#0f172a; margin-top:3px;">${esc(value)}</strong>
        ${sub ? `<span style="display:block; font-size:0.72rem; color:#475569; margin-top:2px;">${esc(sub)}</span>` : ""}
      </div>
    `;
  }

  function renderReturnTile(label, pctVal) {
    const hasVal = typeof pctVal === "number" && Number.isFinite(pctVal);
    const up = hasVal && pctVal >= 0;
    const col = hasVal ? (up ? "#16a34a" : "#dc2626") : "#64748b";
    return `
      <div style="background:#f8fafc; border:1px solid #e2e8f0; border-radius:8px; padding:10px 12px; text-align:center;">
        <div style="font-size:0.74rem; color:#64748b; font-weight:700;">${esc(label)}</div>
        <strong style="display:block; font-size:0.98rem; color:${col}; margin-top:3px;">${hasVal ? fmtPct(pctVal) : "--"}</strong>
      </div>
    `;
  }

  function renderPriceChartSvg(series, daysCount) {
    if (!Array.isArray(series) || series.length < 2) {
      return `<div style="padding:18px; color:#64748b; font-size:0.86rem;">Chart history unavailable.</div>`;
    }
    const pts = daysCount && series.length > daysCount ? series.slice(-daysCount) : series;
    const vals = pts.map((p) => p.c);
    const minV = Math.min(...vals);
    const maxV = Math.max(...vals);
    const span = maxV - minV || 1;
    const w = 680;
    const h = 180;
    const padX = 10;
    const padY = 14;
    const innerW = w - padX * 2;
    const innerH = h - padY * 2;

    const coords = pts.map((p, idx) => {
      const x = padX + (idx / (pts.length - 1)) * innerW;
      const y = padY + (1 - (p.c - minV) / span) * innerH;
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    });
    const first = pts[0];
    const last = pts[pts.length - 1];
    const up = last.c >= first.c;
    const stroke = up ? "#16a34a" : "#dc2626";
    const fill = up ? "rgba(22, 163, 74, 0.12)" : "rgba(220, 38, 38, 0.12)";
    const areaPts = `${padX},${h - padY} ${coords.join(" ")} ${w - padX},${h - padY}`;
    const startDt = new Date(first.t * 1000).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "2-digit" });
    const endDt = new Date(last.t * 1000).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "2-digit" });
    const chgPct = first.c > 0 ? ((last.c - first.c) / first.c) * 100 : 0;

    return `
      <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:8px; margin-bottom:6px; font-size:0.8rem; color:#475569; font-weight:600;">
        <span>${esc(startDt)} (${fmtUsd(first.c)}) → ${esc(endDt)} (${fmtUsd(last.c)})</span>
        <span style="font-weight:800; color:${stroke};">Period: ${fmtPct(chgPct)} • Low ${fmtUsd(minV)} / High ${fmtUsd(maxV)}</span>
      </div>
      <svg viewBox="0 0 ${w} ${h}" role="img" aria-label="US Stock Price History Chart" style="width:100%; height:180px; display:block;">
        <polygon points="${areaPts}" fill="${fill}" />
        <polyline points="${coords.join(" ")}" fill="none" stroke="${stroke}" stroke-width="2.4" stroke-linejoin="round" stroke-linecap="round" />
      </svg>
    `;
  }

  function setupOverviewChart(series) {
    const host = document.getElementById("us-price-chart-canvas");
    const btns = Array.from(document.querySelectorAll(".us-chart-range-btn"));
    if (!host || !btns.length) return;

    function selectRange(btn) {
      const days = parseInt(btn.getAttribute("data-days"), 10) || 252;
      btns.forEach((b) => {
        const active = b === btn;
        b.classList.toggle("active", active);
        b.setAttribute("aria-pressed", active ? "true" : "false");
        b.style.background = active ? "#2563eb" : "#ffffff";
        b.style.color = active ? "#ffffff" : "#1e293b";
        b.style.borderColor = active ? "#1d4ed8" : "#cbd5e1";
      });
      host.innerHTML = renderPriceChartSvg(series, days);
    }

    btns.forEach((btn) => btn.addEventListener("click", () => selectRange(btn)));
  }

  function renderOverviewTab(d) {
    const q = d.quote || {};
    const f = d.fundamentals || {};
    const ret = d.returns || {};
    const chartSeries = Array.isArray(d.chart) ? d.chart : [];
    const mcapStr = typeof f.marketCapM === "number" ? fmtLargeUsd(f.marketCapM * 1e6) : "--";

    const rangeTiles = [
      renderMetricTile("Day Open", fmtUsd(q.dayOpen)),
      renderMetricTile("Previous Close", fmtUsd(q.prevClose)),
      renderMetricTile("Day Range", q.dayHigh != null ? `${fmtUsd(q.dayLow)} - ${fmtUsd(q.dayHigh)}` : "--"),
      renderMetricTile("52-Week Range", q.high52 != null ? `${fmtUsd(q.low52)} - ${fmtUsd(q.high52)}` : "--"),
      renderMetricTile("Volume", fmtVol(q.volume)),
      renderMetricTile("10D Avg Volume", fmtVol(q.avgVol10))
    ].join("");

    const returnTiles = [
      renderReturnTile("1 Week", ret.ret1W),
      renderReturnTile("1 Month", ret.ret1M),
      renderReturnTile("3 Months", ret.ret3M),
      renderReturnTile("6 Months", ret.ret6M),
      renderReturnTile("YTD", ret.retYTD),
      renderReturnTile("1 Year", ret.ret1Y)
    ].join("");

    const tiles = [
      renderMetricTile("Market Cap", mcapStr),
      renderMetricTile("P/E (TTM)", f.peTTM != null ? Number(f.peTTM).toFixed(2) : "--"),
      renderMetricTile("Forward P/E", f.forwardPE != null ? Number(f.forwardPE).toFixed(2) : "--"),
      renderMetricTile("P/B (Annual)", f.pbAnnual != null ? Number(f.pbAnnual).toFixed(2) : "--"),
      renderMetricTile("P/S (TTM)", f.psTTM != null ? Number(f.psTTM).toFixed(2) : "--"),
      renderMetricTile("EPS (TTM)", f.epsTTM != null ? fmtUsd(Number(f.epsTTM)) : "--"),
      renderMetricTile("ROE (TTM)", f.roeTTM != null ? Number(f.roeTTM).toFixed(2) + "%" : "--"),
      renderMetricTile("ROA (TTM)", f.roaTTM != null ? Number(f.roaTTM).toFixed(2) + "%" : "--"),
      renderMetricTile("Gross Margin", f.grossMarginTTM != null ? Number(f.grossMarginTTM).toFixed(2) + "%" : "--"),
      renderMetricTile("Operating Margin", f.operatingMarginTTM != null ? Number(f.operatingMarginTTM).toFixed(2) + "%" : "--"),
      renderMetricTile("Net Margin", f.netMarginTTM != null ? Number(f.netMarginTTM).toFixed(2) + "%" : "--"),
      renderMetricTile("Debt / Equity", f.debtToEquity != null ? Number(f.debtToEquity).toFixed(2) : "--"),
      renderMetricTile("Current Ratio", f.currentRatioQ != null ? Number(f.currentRatioQ).toFixed(2) : "--"),
      renderMetricTile("Dividend Yield", f.dividendYieldPct != null ? Number(f.dividendYieldPct).toFixed(2) + "%" : "--"),
      renderMetricTile("Beta", f.beta != null ? Number(f.beta).toFixed(2) : "--"),
      renderMetricTile("IPO Date", d.ipo || "--")
    ].join("");

    return `
      <h3 style="margin:0 0 12px 0; font-size:1.05rem; color:#0f172a; font-weight:800;">Price Performance</h3>
      <div style="display:grid; grid-template-columns:repeat(auto-fit, minmax(170px, 1fr)); gap:10px; margin-bottom:14px;">
        ${rangeTiles}
      </div>
      <div style="display:grid; grid-template-columns:repeat(auto-fit, minmax(110px, 1fr)); gap:8px; margin-bottom:16px;">
        ${returnTiles}
      </div>
      <div style="background:#f8fafc; border:1px solid #e2e8f0; border-radius:10px; padding:14px; margin-bottom:22px;">
        <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:8px; margin-bottom:10px;">
          <strong style="font-size:0.9rem; color:#0f172a;">Price History Chart</strong>
          <div style="display:flex; gap:6px; flex-wrap:wrap;" role="group" aria-label="Chart timeframe">
            <button type="button" class="us-chart-range-btn" data-days="22" aria-pressed="false" style="padding:4px 10px; border-radius:6px; border:1px solid #cbd5e1; background:#ffffff; color:#1e293b; font-size:0.78rem; font-weight:700; cursor:pointer;">1M</button>
            <button type="button" class="us-chart-range-btn" data-days="64" aria-pressed="false" style="padding:4px 10px; border-radius:6px; border:1px solid #cbd5e1; background:#ffffff; color:#1e293b; font-size:0.78rem; font-weight:700; cursor:pointer;">3M</button>
            <button type="button" class="us-chart-range-btn" data-days="127" aria-pressed="false" style="padding:4px 10px; border-radius:6px; border:1px solid #cbd5e1; background:#ffffff; color:#1e293b; font-size:0.78rem; font-weight:700; cursor:pointer;">6M</button>
            <button type="button" class="us-chart-range-btn active" data-days="252" aria-pressed="true" style="padding:4px 10px; border-radius:6px; border:1px solid #1d4ed8; background:#2563eb; color:#ffffff; font-size:0.78rem; font-weight:700; cursor:pointer;">1Y</button>
          </div>
        </div>
        <div id="us-price-chart-canvas">${renderPriceChartSvg(chartSeries, 252)}</div>
      </div>
      <h3 style="margin:0 0 12px 0; font-size:1.05rem; color:#0f172a; font-weight:800;">Fundamentals</h3>
      <div style="display:grid; grid-template-columns:repeat(auto-fit, minmax(150px, 1fr)); gap:10px;">
        ${tiles}
      </div>
    `;
  }

  function renderTechnicalsTab(d) {
    const t = d.technicals || {};
    const cmp = d.quote && typeof d.quote.cmp === "number" ? d.quote.cmp : null;
    const rsi = typeof t.rsi14 === "number" ? t.rsi14 : null;
    let rsiLabel = "Neutral";
    let rsiBg = "#f1f5f9";
    let rsiCol = "#334155";
    if (rsi != null && rsi >= 70) {
      rsiLabel = "Overbought (>= 70)";
      rsiBg = "#fef2f2";
      rsiCol = "#dc2626";
    } else if (rsi != null && rsi <= 30) {
      rsiLabel = "Oversold (<= 30)";
      rsiBg = "#f0fdf4";
      rsiCol = "#16a34a";
    }

    const maList = [
      { label: "SMA 20", val: t.sma20 },
      { label: "SMA 50", val: t.sma50 },
      { label: "SMA 200", val: t.sma200 },
      { label: "EMA 20", val: t.ema20 },
      { label: "EMA 50", val: t.ema50 },
      { label: "EMA 200", val: t.ema200 }
    ];

    const maRows = maList.map((m) => {
      const hasVal = typeof m.val === "number" && Number.isFinite(m.val);
      let signal = "--";
      let sigCol = "#64748b";
      if (hasVal && cmp != null && m.val > 0) {
        const diffPct = ((cmp - m.val) / m.val) * 100;
        const above = diffPct >= 0;
        signal = `${above ? "Above" : "Below"} (${fmtPct(diffPct)})`;
        sigCol = above ? "#16a34a" : "#dc2626";
      }
      return `
        <tr style="border-bottom:1px solid #f1f5f9;">
          <td style="padding:10px 14px; font-weight:700; color:#0f172a;">${esc(m.label)}</td>
          <td style="padding:10px 14px; text-align:right; font-weight:700;">${hasVal ? fmtUsd(m.val) : "--"}</td>
          <td style="padding:10px 14px; text-align:right; font-weight:700; color:${sigCol};">${esc(signal)}</td>
        </tr>
      `;
    }).join("");

    const crossText = t.goldenCross === true ? "Golden Cross (SMA 50 > SMA 200)" : (t.goldenCross === false ? "Bearish (SMA 50 < SMA 200)" : "--");
    const crossCol = t.goldenCross === true ? "#16a34a" : (t.goldenCross === false ? "#dc2626" : "#64748b");

    const macdBull = typeof t.macdHist === "number" ? t.macdHist >= 0 : null;
    const macdSub = (typeof t.macdSignal === "number" && typeof t.macdHist === "number")
      ? `Signal: ${t.macdSignal.toFixed(2)} • Hist: ${t.macdHist >= 0 ? "+" : ""}${t.macdHist.toFixed(2)}`
      : "";

    let bbPosText = "--";
    if (typeof t.bbUpper === "number" && typeof t.bbLower === "number") {
      bbPosText = `${fmtUsd(t.bbLower)} – ${fmtUsd(t.bbUpper)}`;
    }
    let bbBadge = "";
    if (cmp != null && typeof t.bbUpper === "number" && typeof t.bbLower === "number") {
      bbBadge = cmp > t.bbUpper ? "Above Upper Band" : (cmp < t.bbLower ? "Below Lower Band" : "Inside Bands");
    }

    const atrPct = (cmp != null && cmp > 0 && typeof t.atr14 === "number")
      ? ` (${((t.atr14 / cmp) * 100).toFixed(2)}% daily range)`
      : "";

    const h52 = d.quote && typeof d.quote.high52 === "number" ? d.quote.high52 : null;
    const l52 = d.quote && typeof d.quote.low52 === "number" ? d.quote.low52 : null;
    let pos52Html = "";
    if (cmp != null && h52 != null && l52 != null && h52 > l52) {
      const pctPos = Math.max(0, Math.min(100, ((cmp - l52) / (h52 - l52)) * 100));
      pos52Html = `
        <div style="background:#f8fafc; border:1px solid #e2e8f0; border-radius:8px; padding:12px 14px; margin-bottom:18px;">
          <div style="display:flex; justify-content:space-between; font-size:0.78rem; color:#475569; font-weight:700; margin-bottom:6px;">
            <span>52W Low: ${fmtUsd(l52)}</span>
            <span>52-Week Position: ${pctPos.toFixed(0)}%</span>
            <span>52W High: ${fmtUsd(h52)}</span>
          </div>
          <div style="height:8px; background:#e2e8f0; border-radius:999px; overflow:hidden;">
            <div style="width:${pctPos.toFixed(1)}%; height:100%; background:#2563eb; border-radius:999px;"></div>
          </div>
        </div>
      `;
    }

    const pv = t.pivotPoints || null;
    let pivotHtml = "";
    if (pv && typeof pv.p === "number") {
      const pvLevels = [
        { label: "Resistance 3 (R3)", val: pv.r3, col: "#dc2626" },
        { label: "Resistance 2 (R2)", val: pv.r2, col: "#dc2626" },
        { label: "Resistance 1 (R1)", val: pv.r1, col: "#dc2626" },
        { label: "Pivot Point (P)", val: pv.p, col: "#2563eb" },
        { label: "Support 1 (S1)", val: pv.s1, col: "#16a34a" },
        { label: "Support 2 (S2)", val: pv.s2, col: "#16a34a" },
        { label: "Support 3 (S3)", val: pv.s3, col: "#16a34a" }
      ];
      const pvRows = pvLevels.map((lv) => {
        const diff = (cmp != null && lv.val > 0) ? (((cmp - lv.val) / lv.val) * 100) : null;
        const diffStr = diff != null ? `${diff >= 0 ? "Above" : "Below"} (${fmtPct(diff)})` : "--";
        return `
          <tr style="border-bottom:1px solid #f1f5f9;">
            <td style="padding:10px 14px; font-weight:700; color:${lv.col};">${esc(lv.label)}</td>
            <td style="padding:10px 14px; text-align:right; font-weight:700;">${fmtUsd(lv.val)}</td>
            <td style="padding:10px 14px; text-align:right; color:#475569; font-weight:600;">${esc(diffStr)}</td>
          </tr>
        `;
      }).join("");

      pivotHtml = `
        <h3 style="margin:20px 0 10px 0; font-size:1.05rem; color:#0f172a; font-weight:800;">Classic Pivot Points</h3>
        <div class="table-responsive-wrapper" tabindex="0" role="region" aria-label="Classic Pivot Points Table" style="overflow-x:auto; border:1px solid #e2e8f0; border-radius:10px;">
          <table class="stocks360-data-table" style="width:100%; border-collapse:collapse; font-size:0.88rem; min-width:420px;">
            <thead>
              <tr style="background:#f8fafc; border-bottom:1px solid #e2e8f0; color:#475569; font-size:0.76rem; text-transform:uppercase;">
                <th scope="col" style="padding:10px 14px; text-align:left;">Level</th>
                <th scope="col" style="padding:10px 14px; text-align:right;">Price ($)</th>
                <th scope="col" style="padding:10px 14px; text-align:right;">Price vs Level</th>
              </tr>
            </thead>
            <tbody>${pvRows}</tbody>
          </table>
        </div>
      `;
    }

    return `
      <div style="display:grid; grid-template-columns:repeat(auto-fit, minmax(200px, 1fr)); gap:12px; margin-bottom:16px;">
        <div style="background:#f8fafc; border:1px solid #e2e8f0; border-radius:8px; padding:12px 14px;">
          <div style="font-size:0.75rem; color:#64748b; font-weight:600;">RSI (14-Day)</div>
          <div style="display:flex; align-items:center; justify-content:space-between; gap:8px; margin-top:4px;">
            <strong style="font-size:1.25rem; color:#0f172a;">${rsi != null ? rsi.toFixed(2) : "--"}</strong>
            <span style="font-size:0.75rem; font-weight:700; padding:3px 8px; border-radius:9999px; background:${rsiBg}; color:${rsiCol};">${esc(rsiLabel)}</span>
          </div>
        </div>
        <div style="background:#f8fafc; border:1px solid #e2e8f0; border-radius:8px; padding:12px 14px;">
          <div style="font-size:0.75rem; color:#64748b; font-weight:600;">MACD (12, 26, 9)</div>
          <strong style="display:block; font-size:1.25rem; color:${macdBull === true ? "#16a34a" : (macdBull === false ? "#dc2626" : "#0f172a")}; margin-top:4px;">${typeof t.macdLine === "number" ? t.macdLine.toFixed(2) : "--"}</strong>
          ${macdSub ? `<span style="display:block; font-size:0.72rem; color:#475569; margin-top:2px;">${esc(macdSub)}</span>` : ""}
        </div>
        <div style="background:#f8fafc; border:1px solid #e2e8f0; border-radius:8px; padding:12px 14px;">
          <div style="font-size:0.75rem; color:#64748b; font-weight:600;">Bollinger Bands (20, 2)</div>
          <strong style="display:block; font-size:0.98rem; color:#0f172a; margin-top:5px;">${esc(bbPosText)}</strong>
          ${bbBadge ? `<span style="display:block; font-size:0.72rem; color:#475569; margin-top:2px;">${esc(bbBadge)}</span>` : ""}
        </div>
        <div style="background:#f8fafc; border:1px solid #e2e8f0; border-radius:8px; padding:12px 14px;">
          <div style="font-size:0.75rem; color:#64748b; font-weight:600;">ATR (14-Day Volatility)</div>
          <strong style="display:block; font-size:1.1rem; color:#0f172a; margin-top:5px;">${typeof t.atr14 === "number" ? fmtUsd(t.atr14) : "--"}</strong>
          ${atrPct ? `<span style="display:block; font-size:0.72rem; color:#475569; margin-top:2px;">${esc(atrPct)}</span>` : ""}
        </div>
        <div style="background:#f8fafc; border:1px solid #e2e8f0; border-radius:8px; padding:12px 14px;">
          <div style="font-size:0.75rem; color:#64748b; font-weight:600;">Long-Term Trend</div>
          <strong style="display:block; font-size:0.95rem; color:${crossCol}; margin-top:6px;">${esc(crossText)}</strong>
        </div>
      </div>
      ${pos52Html}
      <div class="table-responsive-wrapper" tabindex="0" role="region" aria-label="Moving Averages Table" style="overflow-x:auto; border:1px solid #e2e8f0; border-radius:10px;">
        <table class="stocks360-data-table" style="width:100%; border-collapse:collapse; font-size:0.88rem; min-width:420px;">
          <thead>
            <tr style="background:#f8fafc; border-bottom:1px solid #e2e8f0; color:#475569; font-size:0.76rem; text-transform:uppercase;">
              <th scope="col" style="padding:10px 14px; text-align:left;">Moving Average</th>
              <th scope="col" style="padding:10px 14px; text-align:right;">Value ($)</th>
              <th scope="col" style="padding:10px 14px; text-align:right;">Price vs MA</th>
            </tr>
          </thead>
          <tbody>${maRows}</tbody>
        </table>
      </div>
      ${pivotHtml}
    `;
  }

  function renderNewsTab(d) {
    const items = Array.isArray(d.news) ? d.news : [];
    if (!items.length) {
      return `<p style="color:#64748b; margin:0;">No recent company news found for ${esc(d.symbol)}.</p>`;
    }
    return `
      <div style="display:flex; flex-direction:column; gap:12px;">
        ${items.map((n) => {
          const dtStr = n.datetime ? new Date(n.datetime * 1000).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" }) : "";
          return `
            <article style="background:#f8fafc; border:1px solid #e2e8f0; border-radius:10px; padding:14px 16px;">
              <div style="font-size:0.75rem; color:#64748b; font-weight:700; margin-bottom:4px;">
                ${esc(n.source || "News")}${dtStr ? " • " + esc(dtStr) : ""}
              </div>
              <h3 style="margin:0 0 6px 0; font-size:0.98rem; line-height:1.35;">
                ${n.url ? `<a href="${esc(n.url)}" target="_blank" rel="noopener noreferrer" style="color:#1d4ed8; text-decoration:none; font-weight:700;">${esc(n.headline)}</a>` : esc(n.headline)}
              </h3>
              ${n.summary ? `<p style="margin:0; font-size:0.85rem; color:#475569; line-height:1.45;">${esc(n.summary)}</p>` : ""}
            </article>
          `;
        }).join("")}
      </div>
    `;
  }

  function buildFinancialStatementTable(title, seriesList, periodLabelFn, currencyCode, maxCols) {
    const activeSeries = seriesList.filter((s) => Array.isArray(s.items) && s.items.length > 0);
    if (!activeSeries.length) return "";
    const colsMap = new Map();
    activeSeries.forEach((s) => {
      s.items.forEach((it) => {
        const key = periodLabelFn(it);
        if (key && !colsMap.has(key)) colsMap.set(key, it.end || "");
      });
    });
    const cols = Array.from(colsMap.entries())
      .sort((a, b) => String(b[1]).localeCompare(String(a[1])))
      .slice(0, maxCols || 6)
      .map((entry) => entry[0]);
    if (!cols.length) return "";
    const ccy = currencyCode || "USD";

    const rowsHtml = activeSeries.map((s) => {
      const byPeriod = new Map();
      s.items.forEach((it) => {
        byPeriod.set(periodLabelFn(it), it.val);
      });
      const cells = cols.map((c) => {
        const val = byPeriod.get(c);
        const formatted = s.isEps ? fmtUsd(val) : fmtLargeUsd(val);
        return `<td style="padding:10px 12px; text-align:right; font-weight:600;">${esc(formatted)}</td>`;
      }).join("");
      return `
        <tr style="border-bottom:1px solid #f1f5f9;">
          <td style="padding:10px 12px; font-weight:700; color:#0f172a; white-space:nowrap;">${esc(s.label)}</td>
          ${cells}
        </tr>
      `;
    }).join("");

    return `
      <div style="margin-bottom:20px;">
        <h3 style="margin:0 0 10px 0; font-size:1.05rem; color:#0f172a; font-weight:800;">${esc(title)}</h3>
        <div class="table-responsive-wrapper" tabindex="0" role="region" aria-label="${esc(title)}" style="overflow-x:auto; border:1px solid #e2e8f0; border-radius:10px;">
          <table class="stocks360-data-table" style="width:100%; border-collapse:collapse; font-size:0.86rem; min-width:520px;">
            <thead>
              <tr style="background:#f8fafc; border-bottom:1px solid #e2e8f0; color:#475569; font-size:0.75rem; text-transform:uppercase;">
                <th scope="col" style="padding:10px 12px; text-align:left;">Line Item (${esc(ccy)})</th>
                ${cols.map((c) => `<th scope="col" style="padding:10px 12px; text-align:right;">${esc(c)}</th>`).join("")}
              </tr>
            </thead>
            <tbody>${rowsHtml}</tbody>
          </table>
        </div>
      </div>
    `;
  }

  async function loadUsFinancialsTab(sym, container) {
    if (!container || container.getAttribute("data-loaded") === sym) return;
    container.innerHTML = `<div style="padding:14px; color:#64748b;">Loading financial statements for ${esc(sym)}...</div>`;
    try {
      const match = usTickers.find((t) => t.s === sym);
      const cikParam = match && match.c ? `&cik=${encodeURIComponent(match.c)}` : "";
      const res = await fetch(`${WORKER_BASE}/api/us-financials?symbol=${encodeURIComponent(sym)}${cikParam}`);
      if (!res.ok) throw new Error("Unavailable");
      const fin = await res.json();
      const ann = fin.annual || {};
      const qtr = fin.quarterly || {};
      const ccy = fin.currency || "USD";
      const annLabel = (it) => (it.fy ? `FY${it.fy}` : (it.end || "").slice(0, 4));
      const qtrLabel = (it) => (it.fy && it.fp ? `${it.fp} ${it.fy}` : (it.end || ""));

      const incomeAnnualHtml = buildFinancialStatementTable(
        "Annual Income Statement",
        [
          { label: "Revenue", items: ann.revenue },
          { label: "Gross Profit", items: ann.grossProfit },
          { label: "Operating Income", items: ann.operatingIncome },
          { label: "Net Income", items: ann.netIncome },
          { label: "Diluted EPS", items: ann.eps, isEps: true }
        ],
        annLabel,
        ccy
      );

      const qtrHtml = buildFinancialStatementTable(
        "Quarterly Results",
        [
          { label: "Revenue", items: qtr.revenue },
          { label: "Gross Profit", items: qtr.grossProfit },
          { label: "Operating Income", items: qtr.operatingIncome },
          { label: "Net Income", items: qtr.netIncome },
          { label: "Diluted EPS", items: qtr.eps, isEps: true }
        ],
        qtrLabel,
        ccy
      );

      const balanceHtml = buildFinancialStatementTable(
        "Annual Balance Sheet",
        [
          { label: "Cash & Equivalents", items: ann.cash },
          { label: "Total Assets", items: ann.assets },
          { label: "Total Liabilities", items: ann.liabilities },
          { label: "Total Debt", items: ann.debt },
          { label: "Stockholders' Equity", items: ann.equity }
        ],
        annLabel,
        ccy
      );

      const cashFlowHtml = buildFinancialStatementTable(
        "Annual Cash Flow Statement",
        [
          { label: "Operating Cash Flow", items: ann.operatingCashFlow },
          { label: "Capital Expenditure", items: ann.capex },
          { label: "Free Cash Flow", items: ann.freeCashFlow }
        ],
        annLabel,
        ccy
      );

      const combined = `${incomeAnnualHtml}${qtrHtml}${balanceHtml}${cashFlowHtml}`;
      container.setAttribute("data-loaded", sym);
      container.innerHTML = combined
        ? combined
        : `<p style="color:#64748b; margin:0;">No financial statements are available for ${esc(sym)} (common for ETFs or non-reporting funds).</p>`;
    } catch (_) {
      container.innerHTML = `<p style="color:#dc2626; margin:0;">Unable to load financials for ${esc(sym)} right now.</p>`;
    }
  }

  async function loadUsPeersTab(sym, container) {
    if (!container || container.getAttribute("data-loaded") === sym) return;
    container.innerHTML = `<div style="padding:14px; color:#64748b;">Loading peer comparison for ${esc(sym)}...</div>`;
    try {
      const slot = getUsSlotMs();
      const slotParam = slot ? `&slot=${slot}` : "";
      const res = await fetch(`${WORKER_BASE}/api/us-peers?symbol=${encodeURIComponent(sym)}${slotParam}`);
      if (!res.ok) throw new Error("Unavailable");
      const data = await res.json();
      const peers = Array.isArray(data.peers) ? data.peers : [];
      container.setAttribute("data-loaded", sym);

      if (!peers.length) {
        container.innerHTML = `<p style="color:#64748b; margin:0;">No peer companies are available for ${esc(sym)}.</p>`;
        return;
      }

      const nameMap = new Map(usTickers.map((t) => [t.s, t.n]));
      const rowsHtml = peers.map((p) => {
        const up = (p.dayChangePct || 0) >= 0;
        const chgCol = up ? "#16a34a" : "#dc2626";
        const cname = nameMap.get(p.symbol) || p.symbol;
        const range52 = (typeof p.high52 === "number" && typeof p.low52 === "number")
          ? `${fmtUsd(p.low52)} - ${fmtUsd(p.high52)}`
          : "--";
        return `
          <tr style="border-bottom:1px solid #f1f5f9;">
            <td style="padding:10px 14px;"><a href="#us-company-result" class="us-peer-pick" data-sym="${esc(p.symbol)}" style="font-weight:800; color:#1d4ed8; text-decoration:none;">${esc(p.symbol)}</a></td>
            <td style="padding:10px 14px; font-weight:600; color:#0f172a;">${esc(cname)}</td>
            <td style="padding:10px 14px; text-align:right; font-weight:700;">${fmtUsd(p.cmp)}</td>
            <td style="padding:10px 14px; text-align:right; font-weight:800; color:${chgCol};">${fmtPct(p.dayChangePct)}</td>
            <td style="padding:10px 14px; text-align:right; color:#475569;">${esc(range52)}</td>
          </tr>
        `;
      }).join("");

      container.innerHTML = `
        <h3 style="margin:0 0 10px 0; font-size:1.05rem; color:#0f172a; font-weight:800;">Industry Peer Comparison</h3>
        <div class="table-responsive-wrapper" tabindex="0" role="region" aria-label="US Peer Comparison Table" style="overflow-x:auto; border:1px solid #e2e8f0; border-radius:10px;">
          <table class="stocks360-data-table" style="width:100%; border-collapse:collapse; font-size:0.88rem; min-width:540px;">
            <thead>
              <tr style="background:#f8fafc; border-bottom:1px solid #e2e8f0; color:#475569; font-size:0.76rem; text-transform:uppercase;">
                <th scope="col" style="padding:10px 14px; text-align:left;">Ticker</th>
                <th scope="col" style="padding:10px 14px; text-align:left;">Company</th>
                <th scope="col" style="padding:10px 14px; text-align:right;">Price ($)</th>
                <th scope="col" style="padding:10px 14px; text-align:right;">Change %</th>
                <th scope="col" style="padding:10px 14px; text-align:right;">52W Range</th>
              </tr>
            </thead>
            <tbody>${rowsHtml}</tbody>
          </table>
        </div>
      `;

      container.querySelectorAll(".us-peer-pick").forEach((a) => {
        a.addEventListener("click", function (e) {
          e.preventDefault();
          openUsCompanyPreview(this.getAttribute("data-sym"));
        });
      });
    } catch (_) {
      container.innerHTML = `<p style="color:#dc2626; margin:0;">Unable to load peers for ${esc(sym)} right now.</p>`;
    }
  }

  function setupCompanyTabs(sym) {
    const tabBtns = Array.from(document.querySelectorAll("#us-company-tabs .company-tab-btn"));
    const tabPanels = Array.from(document.querySelectorAll("#us-company-result .company-tab-panel"));
    if (!tabBtns.length) return;

    function activateTab(btn, shouldFocus) {
      const targetId = btn.getAttribute("aria-controls");
      tabBtns.forEach((b) => {
        const active = b === btn;
        b.classList.toggle("active", active);
        b.setAttribute("aria-selected", active ? "true" : "false");
        b.setAttribute("tabindex", active ? "0" : "-1");
      });
      tabPanels.forEach((p) => {
        p.hidden = p.id !== targetId;
      });
      if (targetId === "us-panel-financials") {
        loadUsFinancialsTab(sym, document.getElementById("us-panel-financials"));
      } else if (targetId === "us-panel-peers") {
        loadUsPeersTab(sym, document.getElementById("us-panel-peers"));
      }
      if (shouldFocus && typeof btn.focus === "function") btn.focus();
    }

    tabBtns.forEach((btn, idx) => {
      btn.addEventListener("click", () => activateTab(btn, false));
      btn.addEventListener("keydown", (e) => {
        let nextIdx = -1;
        if (e.key === "ArrowRight") nextIdx = (idx + 1) % tabBtns.length;
        else if (e.key === "ArrowLeft") nextIdx = (idx - 1 + tabBtns.length) % tabBtns.length;
        else if (e.key === "Home") nextIdx = 0;
        else if (e.key === "End") nextIdx = tabBtns.length - 1;
        if (nextIdx >= 0) {
          e.preventDefault();
          activateTab(tabBtns[nextIdx], true);
        }
      });
    });
  }

  // Phase 3: Full Tabbed US Company Analysis UI
  async function openUsCompanyPreview(rawSym) {
    const sym = String(rawSym || "").trim().toUpperCase();
    if (!sym) return;
    closeSuggestions();

    try {
      const url = new URL(window.location.href);
      url.searchParams.set("symbol", sym);
      window.history.replaceState({}, "", url.toString());
    } catch (_) {}

    const snapHeadSec = document.getElementById("us-snapshot-header-section");
    const benchSec = document.getElementById("us-benchmarks-section");
    const linksSec = document.getElementById("us-snapshot-links-section");
    const snapPanel = document.getElementById("us-snapshot-panel");
    const resEl = document.getElementById("us-company-result");
    if (!resEl) return;

    if (snapHeadSec) snapHeadSec.hidden = true;
    if (benchSec) benchSec.hidden = true;
    if (linksSec) linksSec.hidden = true;
    if (snapPanel) snapPanel.hidden = true;
    resEl.hidden = false;
    resEl.innerHTML = `<div style="padding:20px; background:#ffffff; border:1px solid #e2e8f0; border-radius:12px; color:#64748b;">Loading ${esc(sym)}...</div>`;

    try {
      const slot = getUsSlotMs();
      const slotParam = slot ? `&slot=${slot}` : "";
      const stockRes = await fetch(`${WORKER_BASE}/api/us-stock?symbol=${encodeURIComponent(sym)}${slotParam}`, { cache: "no-store" });
      if (!stockRes.ok) throw new Error("Not found");
      const d = await stockRes.json();
      const q = d.quote || {};
      const up = (q.dayChangePct || 0) >= 0;
      const chgDollar = typeof q.dayChange === "number"
        ? `${q.dayChange >= 0 ? "+" : "-"}$${Math.abs(q.dayChange).toFixed(2)} `
        : "";
      const chgLabel = up ? "Day Gain" : "Day Loss";
      const sessionText = isUsMarketHours()
        ? `(Session: Market Hours • ${formatUsEtTimestamp(q.marketTime)} ET • 15-min delayed)`
        : `(Session: Closing Price as on ${getLastUsClosingDateStr(q.marketTime)})`;

      resEl.innerHTML = `
        <div style="background:#ffffff; border:1px solid #e2e8f0; border-radius:12px; padding:22px; box-shadow:0 2px 10px rgba(15,23,42,0.05);">
          <div style="margin-bottom:14px;">
            <button type="button" id="btn-back-us-search" class="nav-back-btn" style="cursor:pointer;">
              <span aria-hidden="true">&#8592;</span> Go Back to US Stocks
            </button>
          </div>
          <div style="display:flex; justify-content:space-between; align-items:flex-start; flex-wrap:wrap; gap:14px; margin-bottom:18px;">
            <div>
              <div style="display:flex; align-items:center; gap:8px; flex-wrap:wrap;">
                <span class="badge badge-success" style="font-size:0.75rem; background:#1d4ed8; color:#ffffff; padding:3px 8px; border-radius:4px; font-weight:700;">${esc(d.exchange || "US")}: ${esc(d.symbol)}</span>
                <span style="font-size:0.85rem; color:#64748b; font-weight:600;">${esc(d.sector || "")}</span>
              </div>
              <h2 id="us-company-heading" tabindex="-1" style="margin:8px 0 4px 0; font-size:1.65rem; color:#0f172a; font-weight:800;">${esc(d.name)}</h2>
              <div style="display:flex; align-items:baseline; gap:12px; margin-top:6px; flex-wrap:wrap;">
                <span style="font-size:2rem; font-weight:800; color:#0f172a;">${fmtUsd(q.cmp)}</span>
                <span style="font-size:0.98rem; font-weight:700; padding:4px 10px; border-radius:6px; background:${up ? "#f0fdf4" : "#fef2f2"}; color:${up ? "#16a34a" : "#dc2626"}; border:1px solid ${up ? "#bbf7d0" : "#fecaca"};">
                  ${esc(chgDollar)}(${fmtPct(q.dayChangePct)}) ${esc(chgLabel)}
                </span>
                <span style="font-size:0.82rem; color:#64748b; font-weight:600;">${esc(sessionText)}</span>
              </div>
            </div>
            ${d.website ? `<a href="${esc(d.website)}" target="_blank" rel="noopener noreferrer" style="font-size:0.86rem; color:#2563eb; font-weight:700; text-decoration:none; padding:9px 14px; border-radius:8px; background:#eff6ff; border:1px solid #bfdbfe;">Company Website</a>` : ""}
          </div>

          <div class="company-tabs-bar" id="us-company-tabs">
            <div class="company-tabs-track" role="tablist" aria-label="US Company Analysis Sections">
              <button type="button" role="tab" class="company-tab-btn active" id="us-tab-overview" aria-selected="true" aria-controls="us-panel-overview" tabindex="0">Overview</button>
              <button type="button" role="tab" class="company-tab-btn" id="us-tab-financials" aria-selected="false" aria-controls="us-panel-financials" tabindex="-1">Financials</button>
              <button type="button" role="tab" class="company-tab-btn" id="us-tab-technicals" aria-selected="false" aria-controls="us-panel-technicals" tabindex="-1">Technicals</button>
              <button type="button" role="tab" class="company-tab-btn" id="us-tab-peers" aria-selected="false" aria-controls="us-panel-peers" tabindex="-1">Peers</button>
              <button type="button" role="tab" class="company-tab-btn" id="us-tab-news" aria-selected="false" aria-controls="us-panel-news" tabindex="-1">News</button>
            </div>
          </div>

          <section role="tabpanel" id="us-panel-overview" class="company-tab-panel" aria-labelledby="us-tab-overview" tabindex="0">
            ${renderOverviewTab(d)}
          </section>
          <section role="tabpanel" id="us-panel-financials" class="company-tab-panel" aria-labelledby="us-tab-financials" tabindex="0" hidden></section>
          <section role="tabpanel" id="us-panel-technicals" class="company-tab-panel" aria-labelledby="us-tab-technicals" tabindex="0" hidden>
            ${renderTechnicalsTab(d)}
          </section>
          <section role="tabpanel" id="us-panel-peers" class="company-tab-panel" aria-labelledby="us-tab-peers" tabindex="0" hidden></section>
          <section role="tabpanel" id="us-panel-news" class="company-tab-panel" aria-labelledby="us-tab-news" tabindex="0" hidden>
            ${renderNewsTab(d)}
          </section>
        </div>
      `;
      const backBtn = document.getElementById("btn-back-us-search");
      if (backBtn) backBtn.addEventListener("click", closeUsCompanyView);
      setupCompanyTabs(d.symbol || sym);
      setupOverviewChart(Array.isArray(d.chart) ? d.chart : []);
      const ch = document.getElementById("us-company-heading");
      if (ch && typeof ch.focus === "function") ch.focus();
      announceA11y(`Loaded US company analysis for ${d.name || sym}.`);
    } catch (_) {
      resEl.innerHTML = `
        <div style="padding:20px; background:#ffffff; border:1px solid #e2e8f0; border-radius:12px;">
          <p style="margin:0 0 12px 0; color:#dc2626; font-weight:700;">Could not load data for "${esc(sym)}". Check the ticker symbol and retry.</p>
          <button type="button" id="btn-back-us-search" class="nav-back-btn" style="cursor:pointer;">Go Back to US Stocks</button>
        </div>
      `;
      const backBtn = document.getElementById("btn-back-us-search");
      if (backBtn) backBtn.addEventListener("click", closeUsCompanyView);
    }
  }

  function closeUsCompanyView() {
    try {
      const url = new URL(window.location.href);
      url.searchParams.delete("symbol");
      window.history.replaceState({}, "", url.toString());
    } catch (_) {}

    const searchSec = document.getElementById("us-search-section");
    const snapHeadSec = document.getElementById("us-snapshot-header-section");
    const benchSec = document.getElementById("us-benchmarks-section");
    const linksSec = document.getElementById("us-snapshot-links-section");
    const resEl = document.getElementById("us-company-result");
    const inputEl = document.getElementById("us-stock-search");
    if (resEl) {
      resEl.hidden = true;
      resEl.innerHTML = "";
    }
    if (searchSec) searchSec.hidden = false;
    if (snapHeadSec) snapHeadSec.hidden = false;
    if (benchSec) benchSec.hidden = false;
    if (linksSec) linksSec.hidden = false;
    if (inputEl) {
      inputEl.value = "";
      inputEl.focus();
    }
  }

  let originalTypedQuery = "";

  function selectUsSuggestion(sym) {
    if (!sym) return;
    originalTypedQuery = "";
    const inputEl = document.getElementById("us-stock-search");
    if (inputEl) {
      inputEl.value = "";
      if (typeof inputEl.blur === "function") inputEl.blur();
    }
    closeSuggestions();
    openUsCompanyPreview(sym);
  }

  function init() {
    updateHeaderClock();
    loadBenchmarks();
    renderSnapshotLinks();
    loadUsTickers();

    let hasInitialSym = false;
    try {
      const params = new URLSearchParams(window.location.search);
      const initialSym = params.get("symbol");
      if (initialSym && initialSym.trim()) {
        hasInitialSym = true;
        openUsCompanyPreview(initialSym.trim());
      }
    } catch (_) {}

    const inputEl = document.getElementById("us-stock-search");
    const listEl = document.getElementById("us-stock-suggestions");
    if (inputEl) {
      if (!hasInitialSym && typeof inputEl.focus === "function") {
        inputEl.focus();
      }

      inputEl.addEventListener("input", function () {
        originalTypedQuery = this.value;
        const resEl = document.getElementById("us-company-result");
        if (this.value && this.value.trim().length > 0 && resEl && !resEl.hidden) {
          resEl.hidden = true;
          const snapHeadSec = document.getElementById("us-snapshot-header-section");
          const benchSec = document.getElementById("us-benchmarks-section");
          const linksSec = document.getElementById("us-snapshot-links-section");
          if (snapHeadSec) snapHeadSec.hidden = false;
          if (benchSec) benchSec.hidden = false;
          if (linksSec) linksSec.hidden = false;
        }
        renderSuggestions(this.value);
      });

      inputEl.addEventListener("focus", function () {
        if (this.value && this.value.trim().length > 0) {
          renderSuggestions(this.value);
        }
      });

      inputEl.addEventListener("keydown", function (e) {
        const isOpen = listEl && !listEl.hidden && currentMatches.length > 0;
        if (e.key === "ArrowDown") {
          e.preventDefault();
          if (!isOpen) {
            renderSuggestions(this.value);
            if (currentMatches.length > 0) {
              activeSuggestIdx = 0;
              updateSuggestionHighlight();
              this.value = currentMatches[0].s;
            }
            return;
          }
          activeSuggestIdx = (activeSuggestIdx + 1) % currentMatches.length;
          updateSuggestionHighlight();
          if (currentMatches[activeSuggestIdx]) this.value = currentMatches[activeSuggestIdx].s;
        } else if (e.key === "ArrowUp") {
          if (!isOpen) return;
          e.preventDefault();
          activeSuggestIdx = (activeSuggestIdx - 1 + currentMatches.length) % currentMatches.length;
          updateSuggestionHighlight();
          if (currentMatches[activeSuggestIdx]) this.value = currentMatches[activeSuggestIdx].s;
        } else if (e.key === "Enter") {
          e.preventDefault();
          if (isOpen && activeSuggestIdx >= 0 && currentMatches[activeSuggestIdx]) {
            selectUsSuggestion(currentMatches[activeSuggestIdx].s);
          } else if (this.value.trim()) {
            selectUsSuggestion(this.value.trim());
          }
        } else if (e.key === "Escape") {
          closeSuggestions();
          if (originalTypedQuery) this.value = originalTypedQuery;
        }
      });

      document.addEventListener("click", (e) => {
        if (listEl && !inputEl.contains(e.target) && !listEl.contains(e.target)) {
          closeSuggestions();
        }
      });
    }

    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape") {
        const isDropdownOpen = listEl && !listEl.hidden;
        if (isDropdownOpen) {
          closeSuggestions();
          return;
        }
        const resEl = document.getElementById("us-company-result");
        if (resEl && !resEl.hidden) {
          closeUsCompanyView();
        } else if (activeSegId) {
          closeUsSegment(true);
        }
      }
    });
  }

  if (typeof document !== "undefined") {
    if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
    else init();
  }
})();
