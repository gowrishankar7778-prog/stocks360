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
  let usdInrRate = null;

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

  function updateHeaderClock(customTs) {
    const headingEl = document.getElementById("page-heading");
    const hintEl = document.getElementById("us-market-hint");
    const slot = getUsSlotMs();
    if (slot) {
      const ts = customTs || slot;
      const etStr = new Date(ts).toLocaleTimeString("en-US", { timeZone: "America/New_York", hour: "2-digit", minute: "2-digit" });
      if (headingEl) headingEl.textContent = `US Market Snapshot as of ${etStr} ET`;
      if (hintEl) hintEl.textContent = `15-Minute Delayed Quotes • ${etStr} ET`;
    } else {
      const dStr = new Intl.DateTimeFormat("en-GB", {
        timeZone: "America/New_York",
        day: "2-digit",
        month: "2-digit",
        year: "numeric"
      }).format(new Date()).replace(/\//g, "-");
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

      sec.innerHTML = `
        <div style="background:#ffffff; border:1px solid #e2e8f0; border-radius:12px; padding:14px 16px; box-shadow:0 2px 8px rgba(15,23,42,0.04);">
          <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:8px; margin-bottom:10px;">
            <h2 style="margin:0; font-size:1.1rem; color:#0f172a; font-weight:800;">US Benchmark Indices</h2>
            <span style="font-size:0.78rem; color:#64748b; font-weight:600;">15-min delayed</span>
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
    const statusEl = document.getElementById("us-ticker-status");
    try {
      const res = await fetch(`${WORKER_BASE}/api/us-tickers`);
      if (!res.ok) throw new Error("Failed");
      const j = await res.json();
      usTickers = Array.isArray(j.tickers) ? j.tickers : [];
      if (statusEl) statusEl.textContent = "Search any NASDAQ or NYSE listed ticker (instant fallback for newly listed symbols).";
    } catch (_) {
      if (statusEl) statusEl.textContent = "Type any US ticker symbol (e.g. AAPL, NVDA, MSFT) and press Enter.";
    }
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
    currentMatches = [...exact, ...prefix, ...partial].slice(0, 12);
    if (currentMatches.length === 0) {
      closeSuggestions();
      return;
    }

    listEl.innerHTML = currentMatches.map((m, idx) => `
      <li role="option" data-idx="${idx}" data-sym="${esc(m.s)}" style="padding:10px 14px; cursor:pointer; border-bottom:1px solid #f1f5f9; display:flex; justify-content:space-between; gap:10px;">
        <span style="font-weight:700; color:#0f172a;">${esc(m.n)}</span>
        <span style="font-weight:800; color:#1d4ed8;">${esc(m.s)}</span>
      </li>
    `).join("");
    listEl.hidden = false;
    inputEl.setAttribute("aria-expanded", "true");
    activeSuggestIdx = -1;

    listEl.querySelectorAll("li").forEach((li) => {
      li.addEventListener("mousedown", function (e) {
        e.preventDefault();
        openUsCompanyPreview(this.getAttribute("data-sym"));
      });
    });
  }

  // Phase 2 lightweight preview (Phase 3 expands into full Tabbed Company Analysis UI)
  async function openUsCompanyPreview(rawSym) {
    const sym = String(rawSym || "").trim().toUpperCase();
    if (!sym) return;
    closeSuggestions();

    const searchSec = document.getElementById("us-search-section");
    const benchSec = document.getElementById("us-benchmarks-section");
    const linksSec = document.getElementById("us-snapshot-links-section");
    const snapPanel = document.getElementById("us-snapshot-panel");
    const resEl = document.getElementById("us-company-result");
    if (!resEl) return;

    if (searchSec) searchSec.hidden = true;
    if (benchSec) benchSec.hidden = true;
    if (linksSec) linksSec.hidden = true;
    if (snapPanel) snapPanel.hidden = true;
    resEl.hidden = false;
    resEl.innerHTML = `<div style="padding:20px; background:#ffffff; border:1px solid #e2e8f0; border-radius:12px; color:#64748b;">Loading ${esc(sym)}...</div>`;

    try {
      const [stockRes, fxRes] = await Promise.all([
        fetch(`${WORKER_BASE}/api/us-stock?symbol=${encodeURIComponent(sym)}`),
        usdInrRate ? Promise.resolve(null) : fetch(`${WORKER_BASE}/quote?symbol=INR%3DX&exchange=FX`).catch(() => null)
      ]);
      if (fxRes && fxRes.ok) {
        const fxJ = await fxRes.json();
        if (fxJ && typeof fxJ.cmp === "number") usdInrRate = fxJ.cmp;
      }
      if (!stockRes.ok) throw new Error("Not found");
      const d = await stockRes.json();
      const q = d.quote || {};
      const f = d.fundamentals || {};
      const up = (q.dayChangePct || 0) >= 0;
      const inrApprox = (usdInrRate && typeof q.cmp === "number")
        ? ` (≈ ₹${(q.cmp * usdInrRate).toLocaleString("en-IN", { maximumFractionDigits: 0 })})`
        : "";

      resEl.innerHTML = `
        <div style="background:#ffffff; border:1px solid #e2e8f0; border-radius:12px; padding:22px; box-shadow:0 2px 10px rgba(15,23,42,0.05);">
          <div style="margin-bottom:14px;">
            <button type="button" id="btn-back-us-search" class="nav-back-btn" style="cursor:pointer;">
              <span aria-hidden="true">&#8592;</span> Go Back to US Stocks
            </button>
          </div>
          <div style="display:flex; justify-content:space-between; align-items:flex-start; flex-wrap:wrap; gap:14px;">
            <div>
              <div style="display:flex; align-items:center; gap:8px; flex-wrap:wrap;">
                <span class="badge badge-success" style="font-size:0.75rem; background:#1d4ed8; color:#ffffff; padding:3px 8px; border-radius:4px; font-weight:700;">${esc(d.exchange || "US")}: ${esc(d.symbol)}</span>
                <span style="font-size:0.85rem; color:#64748b; font-weight:600;">${esc(d.sector || "")}</span>
              </div>
              <h2 id="us-company-heading" tabindex="-1" style="margin:8px 0 4px 0; font-size:1.65rem; color:#0f172a; font-weight:800;">${esc(d.name)}</h2>
              <div style="display:flex; align-items:baseline; gap:12px; margin-top:6px; flex-wrap:wrap;">
                <span style="font-size:2rem; font-weight:800; color:#0f172a;">${fmtUsd(q.cmp)}</span>
                <span style="font-size:0.9rem; color:#475569; font-weight:600;">${esc(inrApprox)}</span>
                <span style="font-size:0.98rem; font-weight:700; padding:4px 10px; border-radius:6px; background:${up ? "#f0fdf4" : "#fef2f2"}; color:${up ? "#16a34a" : "#dc2626"}; border:1px solid ${up ? "#bbf7d0" : "#fecaca"};">
                  ${fmtPct(q.dayChangePct)}
                </span>
              </div>
            </div>
            ${d.website ? `<a href="${esc(d.website)}" target="_blank" rel="noopener noreferrer" style="font-size:0.86rem; color:#2563eb; font-weight:700; text-decoration:none; padding:9px 14px; border-radius:8px; background:#eff6ff; border:1px solid #bfdbfe;">Company Website</a>` : ""}
          </div>
          <div style="display:grid; grid-template-columns:repeat(auto-fit, minmax(150px, 1fr)); gap:10px; margin-top:16px;">
            <div style="background:#f8fafc; border:1px solid #e2e8f0; border-radius:8px; padding:10px;"><div style="font-size:0.75rem; color:#64748b;">Market Cap</div><strong style="font-size:0.95rem;">${f.marketCapM ? "$" + (f.marketCapM / 1000).toFixed(2) + "B" : "--"}</strong></div>
            <div style="background:#f8fafc; border:1px solid #e2e8f0; border-radius:8px; padding:10px;"><div style="font-size:0.75rem; color:#64748b;">P/E (TTM)</div><strong style="font-size:0.95rem;">${f.peTTM ? Number(f.peTTM).toFixed(2) : "--"}</strong></div>
            <div style="background:#f8fafc; border:1px solid #e2e8f0; border-radius:8px; padding:10px;"><div style="font-size:0.75rem; color:#64748b;">ROE (TTM)</div><strong style="font-size:0.95rem;">${f.roeTTM != null ? Number(f.roeTTM).toFixed(2) + "%" : "--"}</strong></div>
            <div style="background:#f8fafc; border:1px solid #e2e8f0; border-radius:8px; padding:10px;"><div style="font-size:0.75rem; color:#64748b;">RSI (14)</div><strong style="font-size:0.95rem;">${d.technicals && d.technicals.rsi14 != null ? d.technicals.rsi14 : "--"}</strong></div>
          </div>
        </div>
      `;
      const backBtn = document.getElementById("btn-back-us-search");
      if (backBtn) backBtn.addEventListener("click", closeUsCompanyView);
      const ch = document.getElementById("us-company-heading");
      if (ch && typeof ch.focus === "function") ch.focus();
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
    const searchSec = document.getElementById("us-search-section");
    const benchSec = document.getElementById("us-benchmarks-section");
    const linksSec = document.getElementById("us-snapshot-links-section");
    const resEl = document.getElementById("us-company-result");
    const inputEl = document.getElementById("us-stock-search");
    if (resEl) {
      resEl.hidden = true;
      resEl.innerHTML = "";
    }
    if (searchSec) searchSec.hidden = false;
    if (benchSec) benchSec.hidden = false;
    if (linksSec) linksSec.hidden = false;
    if (inputEl) {
      inputEl.value = "";
      inputEl.focus();
    }
  }

  function init() {
    updateHeaderClock();
    loadBenchmarks();
    renderSnapshotLinks();
    loadUsTickers();

    const inputEl = document.getElementById("us-stock-search");
    if (inputEl) {
      inputEl.addEventListener("input", function () {
        renderSuggestions(this.value);
      });
      inputEl.addEventListener("keydown", function (e) {
        const listEl = document.getElementById("us-stock-suggestions");
        const items = listEl ? listEl.querySelectorAll("li") : [];
        if (e.key === "ArrowDown" && items.length > 0) {
          e.preventDefault();
          activeSuggestIdx = (activeSuggestIdx + 1) % items.length;
          items.forEach((li, i) => { li.style.background = i === activeSuggestIdx ? "#eff6ff" : "#ffffff"; });
        } else if (e.key === "ArrowUp" && items.length > 0) {
          e.preventDefault();
          activeSuggestIdx = (activeSuggestIdx - 1 + items.length) % items.length;
          items.forEach((li, i) => { li.style.background = i === activeSuggestIdx ? "#eff6ff" : "#ffffff"; });
        } else if (e.key === "Enter") {
          e.preventDefault();
          if (activeSuggestIdx >= 0 && currentMatches[activeSuggestIdx]) {
            openUsCompanyPreview(currentMatches[activeSuggestIdx].s);
          } else if (this.value.trim()) {
            openUsCompanyPreview(this.value.trim());
          }
        } else if (e.key === "Escape") {
          closeSuggestions();
        }
      });
    }

    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape") {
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
