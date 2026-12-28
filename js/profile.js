/**
 * Stocks 360 - User Profile Controller (profile.js)
 * 3 WAI-ARIA Tabs: Watchlist (Stocks + Mutual Funds) | Screeners | Subscription
 */
(function () {
  const ENABLE_PUBLIC_SUBSCRIPTION = false;
  const ADMIN_SUBSCRIPTION_EMAILS = ["gowrishankar7778@gmail.com"];
  const profileShardCache = new Map();
  const newsShardCache = new Map();
  let mfDatasetCache = null;
  let activeProfileTab = "watchlist";
  let wlFilingsLoadedForKey = "";
  let wlFilingsItems = [];
  let wlFilingsVisible = 15;

  function canViewSubscriptionTab(user) {
    if (ENABLE_PUBLIC_SUBSCRIPTION) return true;
    try {
      const params = new URLSearchParams(window.location.search);
      const preview = params.get("preview");
      if (preview === "1" || preview === "subscription") return true;
    } catch (_) {}
    const email = user && user.email ? String(user.email).trim().toLowerCase() : "";
    return Boolean(email && ADMIN_SUBSCRIPTION_EMAILS.includes(email));
  }

  function esc(str) {
    if (str == null) return "";
    return String(str)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function fmtNum(v, digits = 2) {
    const n = Number(v);
    if (!Number.isFinite(n)) return "--";
    return n.toLocaleString("en-IN", { minimumFractionDigits: digits, maximumFractionDigits: digits });
  }

  function fmtDate(ts) {
    if (!ts) return "--";
    try {
      return new Date(ts).toLocaleDateString("en-IN", {
        day: "2-digit",
        month: "short",
        year: "numeric"
      });
    } catch (_) {
      return "--";
    }
  }

  function getShardKey(symbol) {
    const first = String(symbol || "").trim().charAt(0).toUpperCase();
    return /^[A-Z]$/.test(first) ? first : "0-9";
  }

  async function fetchCompanyProfile(symbol) {
    const sym = String(symbol || "").trim().toUpperCase();
    if (!sym) return null;
    const key = getShardKey(sym);
    if (!profileShardCache.has(key)) {
      profileShardCache.set(
        key,
        fetch(`data/profiles/${key}.json`, { cache: "no-store" })
          .then((r) => (r.ok ? r.json() : null))
          .catch(() => null)
      );
    }
    const shard = await profileShardCache.get(key);
    return shard && shard[sym] ? shard[sym] : null;
  }

  function extractLastQuarterPat(profile) {
    if (!profile) return null;
    if (Array.isArray(profile.quarterlyResults) && profile.quarterlyResults.length > 0) {
      const latest = profile.quarterlyResults[profile.quarterlyResults.length - 1];
      if (latest && latest.netProfit != null && latest.netProfit !== "") {
        return { value: String(latest.netProfit).trim(), period: String(latest.period || "").trim() };
      }
    }
    if (profile.quarterlyResults && Array.isArray(profile.quarterlyResults.rows)) {
      const rows = profile.quarterlyResults.rows;
      const patRow = rows.find((r) => {
        const lbl = String((r && (r.label || r.metric || r[0])) || "").toLowerCase();
        return lbl.includes("net profit") || lbl === "pat" || lbl.includes("profit after tax");
      });
      if (!patRow) return null;
      if (Array.isArray(patRow.values) && patRow.values.length > 0) {
        return { value: String(patRow.values[patRow.values.length - 1]), period: "" };
      }
      if (Array.isArray(patRow) && patRow.length > 1) {
        return { value: String(patRow[patRow.length - 1]), period: "" };
      }
    }
    return null;
  }

  async function loadMfDataset() {
    if (mfDatasetCache) return mfDatasetCache;
    try {
      const res = await fetch(`data/mutual-funds/top-mutual-funds.json?t=${Date.now()}`, { cache: "no-store" });
      if (!res.ok) return [];
      const data = await res.json();
      mfDatasetCache = Array.isArray(data.funds) ? data.funds : [];
      return mfDatasetCache;
    } catch (_) {
      return [];
    }
  }

  function activateProfileTab(tabName) {
    const allBtns = Array.from(document.querySelectorAll("#profile-tabs [role='tab']"));
    const panels = {
      watchlist: document.getElementById("profile-panel-watchlist"),
      screeners: document.getElementById("profile-panel-screeners"),
      subscription: document.getElementById("profile-panel-subscription")
    };
    const targetBtn = allBtns.find((b) => b.getAttribute("data-tab") === tabName);
    const safeTab = targetBtn && !targetBtn.hidden ? tabName : "watchlist";
    activeProfileTab = safeTab;

    allBtns.forEach((btn) => {
      const active = btn.getAttribute("data-tab") === safeTab && !btn.hidden;
      btn.classList.toggle("active", active);
      btn.setAttribute("aria-selected", active ? "true" : "false");
      btn.setAttribute("tabindex", active ? "0" : "-1");
    });
    Object.entries(panels).forEach(([key, panel]) => {
      if (!panel) return;
      const show = key === safeTab;
      panel.hidden = !show;
      if (show) panel.removeAttribute("hidden");
      else panel.setAttribute("hidden", "");
    });
  }

  function setupTabs() {
    const tabBtns = Array.from(document.querySelectorAll("#profile-tabs [role='tab']"));

    tabBtns.forEach((btn) => {
      btn.addEventListener("click", () => {
        if (!btn.hidden) activateProfileTab(btn.getAttribute("data-tab"));
      });
      btn.addEventListener("keydown", (e) => {
        if (e.altKey || e.ctrlKey || e.metaKey) return;
        const visibleBtns = tabBtns.filter((b) => !b.hidden);
        const visIdx = visibleBtns.indexOf(btn);
        if (visIdx === -1 || visibleBtns.length === 0) return;
        if (e.key === "ArrowRight") {
          e.preventDefault();
          const next = visibleBtns[(visIdx + 1) % visibleBtns.length];
          next.focus();
          activateProfileTab(next.getAttribute("data-tab"));
        } else if (e.key === "ArrowLeft") {
          e.preventDefault();
          const prev = visibleBtns[(visIdx - 1 + visibleBtns.length) % visibleBtns.length];
          prev.focus();
          activateProfileTab(prev.getAttribute("data-tab"));
        }
      });
    });

    activateProfileTab("watchlist");
  }

  async function renderWatchedStocks(stocks) {
    const container = document.getElementById("profile-stocks-container");
    if (!container) return;

    if (!Array.isArray(stocks) || stocks.length === 0) {
      container.innerHTML = `<div style="padding:16px; background:#f8fafc; border:1px solid #e2e8f0; border-radius:10px; color:#475569; font-size:0.92rem;">No stocks in your watchlist yet. Open any stock from <a href="index.html" style="color:#2563eb; font-weight:700;">Stock Search</a> and click <strong>+ Add to Watchlist</strong>.</div>`;
      return;
    }

    const indexList = typeof STOCKS_SCREENER_DATASET !== "undefined" && Array.isArray(STOCKS_SCREENER_DATASET)
      ? STOCKS_SCREENER_DATASET
      : [];
    const indexMap = new Map();
    indexList.forEach((item) => {
      if (item && item.symbol) indexMap.set(String(item.symbol).toUpperCase(), item);
      if (item && item.bseCode) indexMap.set(String(item.bseCode).toUpperCase(), item);
    });

    const thL = "padding:11px 12px; font-size:0.76rem; text-transform:uppercase; letter-spacing:0.04em; font-weight:700; color:#475569; text-align:left; white-space:nowrap;";
    const thR = "padding:11px 12px; font-size:0.76rem; text-transform:uppercase; letter-spacing:0.04em; font-weight:700; color:#475569; text-align:right; white-space:nowrap;";

    const rowsHtml = stocks.map((w) => {
      const sym = String(w.symbol || "").toUpperCase();
      const idxItem = indexMap.get(sym) || {};
      const roeVal = idxItem.roePct != null ? idxItem.roePct : idxItem.roe;
      const roceVal = idxItem.rocePct != null ? idxItem.rocePct : idxItem.roce;
      const roe = roeVal != null ? `${fmtNum(roeVal)}%` : "--";
      const roce = roceVal != null ? `${fmtNum(roceVal)}%` : "--";
      const rsi = idxItem.rsi14 != null ? fmtNum(idxItem.rsi14, 1) : "--";
      const ema50 = idxItem.ema50 != null ? `₹ ${fmtNum(idxItem.ema50)}` : "--";
      const ema200 = idxItem.ema200 != null ? `₹ ${fmtNum(idxItem.ema200)}` : "--";

      return `
        <tr style="border-bottom:1px solid #e2e8f0;">
          <td style="padding:11px 12px;">
            <a href="index.html?symbol=${encodeURIComponent(sym)}" style="color:#1d4ed8; font-weight:700; text-decoration:none;">
              ${esc(w.name || idxItem.name || sym)}
            </a>
            <div style="font-size:0.76rem; color:#64748b;">${esc(sym)}</div>
          </td>
          <td style="padding:11px 12px; text-align:right; color:#0f172a; white-space:nowrap;">${roe}</td>
          <td style="padding:11px 12px; text-align:right; color:#0f172a; white-space:nowrap;">${roce}</td>
          <td data-pat-sym="${esc(sym)}" style="padding:11px 12px; text-align:right; color:#0f172a; white-space:nowrap;">Loading...</td>
          <td style="padding:11px 12px; text-align:right; color:#0f172a; white-space:nowrap;">${rsi}</td>
          <td style="padding:11px 12px; text-align:right; color:#0f172a; white-space:nowrap;">${ema50}</td>
          <td style="padding:11px 12px; text-align:right; color:#0f172a; white-space:nowrap;">${ema200}</td>
          <td style="padding:11px 12px; text-align:right;">
            <button type="button" class="profile-remove-stock" data-symbol="${esc(sym)}" style="background:#fef2f2; color:#b91c1c; border:1px solid #fecaca; border-radius:6px; padding:4px 10px; font-size:0.78rem; font-weight:700; cursor:pointer;">Remove</button>
          </td>
        </tr>
      `;
    }).join("");

    container.innerHTML = `
      <div style="overflow-x:auto; border:1px solid #e2e8f0; border-radius:10px; background:#ffffff;">
        <table style="width:100%; border-collapse:collapse; font-size:0.88rem;">
          <caption class="sr-only">Watched Stocks</caption>
          <thead style="background:#f8fafc; border-bottom:1px solid #cbd5e1;">
            <tr>
              <th scope="col" style="${thL}">Company Name</th>
              <th scope="col" style="${thR}">ROE</th>
              <th scope="col" style="${thR}">ROCE</th>
              <th scope="col" style="${thR}">Last Qtr PAT (Cr)</th>
              <th scope="col" style="${thR}">RSI (14)</th>
              <th scope="col" style="${thR}">50-Day EMA</th>
              <th scope="col" style="${thR}">200-Day EMA</th>
              <th scope="col" style="${thR}">Action</th>
            </tr>
          </thead>
          <tbody>${rowsHtml}</tbody>
        </table>
      </div>
    `;

    container.querySelectorAll(".profile-remove-stock").forEach((btn) => {
      btn.addEventListener("click", () => {
        const sym = btn.getAttribute("data-symbol");
        if (typeof StocksAuth !== "undefined" && typeof StocksAuth.toggleStockWatchlist === "function") {
          StocksAuth.toggleStockWatchlist({ symbol: sym });
          renderAllSections();
        }
      });
    });

    // Hydrate Last Quarter PAT lazily from sharded profiles
    stocks.forEach(async (w) => {
      const sym = String(w.symbol || "").toUpperCase();
      const cell = container.querySelector(`[data-pat-sym="${sym}"]`);
      if (!cell) return;
      const prof = await fetchCompanyProfile(sym);
      const pat = extractLastQuarterPat(prof);
      if (pat && pat.value) {
        const cleanNum = Number(String(pat.value).replace(/,/g, ""));
        const valText = Number.isFinite(cleanNum) ? `₹ ${fmtNum(cleanNum, 0)}` : `₹ ${esc(pat.value)}`;
        cell.innerHTML = pat.period
          ? `<span>${valText}</span><div style="font-size:0.72rem; color:#64748b;">${esc(pat.period)}</div>`
          : valText;
      } else {
        cell.textContent = "--";
      }
    });
  }

  async function renderWatchedMutualFunds(mfs) {
    const container = document.getElementById("profile-mf-container");
    if (!container) return;

    if (!Array.isArray(mfs) || mfs.length === 0) {
      container.innerHTML = `<div style="padding:16px; background:#f8fafc; border:1px solid #e2e8f0; border-radius:10px; color:#475569; font-size:0.92rem;">No mutual funds in your watchlist yet. Open any scheme in <a href="mutual-funds.html" style="color:#2563eb; font-weight:700;">Mutual Funds</a> and click <strong>+ Add to Watchlist</strong>.</div>`;
      return;
    }

    const funds = await loadMfDataset();
    const fundMap = new Map();
    funds.forEach((f) => {
      if (f && f.schemeCode) fundMap.set(String(f.schemeCode), f);
      if (f && Array.isArray(f.plans)) {
        f.plans.forEach((p) => {
          if (p && p.schemeCode && !fundMap.has(String(p.schemeCode))) {
            fundMap.set(String(p.schemeCode), f);
          }
        });
      }
    });

    const thL = "padding:11px 12px; font-size:0.76rem; text-transform:uppercase; letter-spacing:0.04em; font-weight:700; color:#475569; text-align:left; white-space:nowrap;";
    const thR = "padding:11px 12px; font-size:0.76rem; text-transform:uppercase; letter-spacing:0.04em; font-weight:700; color:#475569; text-align:right; white-space:nowrap;";

    const rowsHtml = mfs.map((w) => {
      const code = String(w.schemeCode || "");
      const f = fundMap.get(code) || {};
      const navVal = f.nav != null ? `₹ ${Number(f.nav).toFixed(4)}` : "--";
      const navPct = typeof f.navChangePct === "number" ? ` (${f.navChangePct >= 0 ? "+" : ""}${f.navChangePct.toFixed(2)}%)` : "";
      const navDateHtml = f.navDate ? `<div style="font-size:0.72rem; color:#64748b; font-weight:400;">${esc(f.navDate)}</div>` : "";
      const risk = f.riskRatios || {};
      const stdDev = risk.stdDev != null ? fmtNum(risk.stdDev) : "--";
      const sortino = risk.sortino != null ? fmtNum(risk.sortino) : "--";
      const sharpe = risk.sharpe != null ? fmtNum(risk.sharpe) : "--";
      const cagrVal = f.returns && f.returns["3Y"] != null ? f.returns["3Y"] : f.return3Y;
      const cagr3y = cagrVal != null ? `${fmtNum(cagrVal)}%` : "--";

      return `
        <tr style="border-bottom:1px solid #e2e8f0;">
          <td style="padding:11px 12px;">
            <a href="mutual-funds.html?scheme=${encodeURIComponent(code)}" style="color:#1d4ed8; font-weight:700; text-decoration:none;">
              ${esc(w.shortName || f.shortName || w.name || f.name || code)}
            </a>
            <div style="font-size:0.76rem; color:#64748b;">${esc(f.category || w.category || "")}</div>
          </td>
          <td style="padding:11px 12px; text-align:right; font-weight:600; color:#0f172a; white-space:nowrap;">${navVal}${navPct}${navDateHtml}</td>
          <td style="padding:11px 12px; text-align:right; color:#0f172a; white-space:nowrap;">${stdDev}</td>
          <td style="padding:11px 12px; text-align:right; color:#0f172a; white-space:nowrap;">${sortino}</td>
          <td style="padding:11px 12px; text-align:right; color:#0f172a; white-space:nowrap;">${sharpe}</td>
          <td style="padding:11px 12px; text-align:right; color:#0f172a; white-space:nowrap;">${cagr3y}</td>
          <td style="padding:11px 12px; text-align:right;">
            <button type="button" class="profile-remove-mf" data-code="${esc(code)}" style="background:#fef2f2; color:#b91c1c; border:1px solid #fecaca; border-radius:6px; padding:4px 10px; font-size:0.78rem; font-weight:700; cursor:pointer;">Remove</button>
          </td>
        </tr>
      `;
    }).join("");

    container.innerHTML = `
      <div style="overflow-x:auto; border:1px solid #e2e8f0; border-radius:10px; background:#ffffff;">
        <table style="width:100%; border-collapse:collapse; font-size:0.88rem;">
          <caption class="sr-only">Watched Mutual Funds</caption>
          <thead style="background:#f8fafc; border-bottom:1px solid #cbd5e1;">
            <tr>
              <th scope="col" style="${thL}">Mutual Fund Name</th>
              <th scope="col" style="${thR}">Last NAV (% Var)</th>
              <th scope="col" style="${thR}">Std Dev</th>
              <th scope="col" style="${thR}">Sortino</th>
              <th scope="col" style="${thR}">Sharpe</th>
              <th scope="col" style="${thR}">3Y CAGR</th>
              <th scope="col" style="${thR}">Action</th>
            </tr>
          </thead>
          <tbody>${rowsHtml}</tbody>
        </table>
      </div>
    `;

    container.querySelectorAll(".profile-remove-mf").forEach((btn) => {
      btn.addEventListener("click", () => {
        const code = btn.getAttribute("data-code");
        if (typeof StocksAuth !== "undefined" && typeof StocksAuth.toggleMfWatchlist === "function") {
          StocksAuth.toggleMfWatchlist({ schemeCode: code });
          renderAllSections();
        }
      });
    });
  }

  async function renderSavedScreeners(user) {
    const container = document.getElementById("profile-screeners-container");
    if (!container) return;

    let allSaved = [];
    try {
      const raw = localStorage.getItem("stocks360_saved_screeners");
      allSaved = raw ? JSON.parse(raw) : [];
    } catch (_) {
      allSaved = [];
    }
    let mine = Array.isArray(allSaved)
      ? allSaved.filter((s) => s && (s.userId === user.uid || s.authorUid === user.uid || (!s.userId && s.author === user.displayName)))
      : [];

    if (typeof StocksFirebase !== "undefined" && StocksFirebase.isReady()) {
      try {
        const snap = await StocksFirebase.getDb().collection("screeners").where("userId", "==", user.uid).get();
        const remote = [];
        snap.forEach((doc) => {
          const d = doc.data();
          if (d) remote.push(d);
        });
        if (remote.length > 0) {
          const byId = new Map();
          mine.forEach((s) => { if (s && s.id) byId.set(s.id, s); });
          remote.forEach((s) => { if (s && s.id) byId.set(s.id, s); });
          mine = Array.from(byId.values());
        }
      } catch (_) {}
    }

    mine.sort((a, b) => Number(b.createdAt || 0) - Number(a.createdAt || 0));

    if (mine.length === 0) {
      container.innerHTML = `<div style="padding:16px; background:#f8fafc; border:1px solid #e2e8f0; border-radius:10px; color:#475569; font-size:0.92rem;">No saved screeners yet. Build and save a screen in <a href="screener.html" style="color:#2563eb; font-weight:700;">Screener</a> to see it here.</div>`;
      return;
    }

    const thL = "padding:11px 12px; font-size:0.76rem; text-transform:uppercase; letter-spacing:0.04em; font-weight:700; color:#475569; text-align:left; white-space:nowrap;";
    const thR = "padding:11px 12px; font-size:0.76rem; text-transform:uppercase; letter-spacing:0.04em; font-weight:700; color:#475569; text-align:right; white-space:nowrap;";

    const rowsHtml = mine.map((s) => `
      <tr style="border-bottom:1px solid #e2e8f0;">
        <td style="padding:11px 12px;">
          <a href="screener.html?screenId=${encodeURIComponent(s.id)}&from=profile" style="color:#1d4ed8; font-weight:700; text-decoration:none;">
            ${esc(s.name || "Untitled Screener")}
          </a>
        </td>
        <td style="padding:11px 12px; color:#334155;">${esc(s.description || "Custom screening strategy.")}</td>
        <td style="padding:11px 12px; white-space:nowrap;">
          <span style="padding:3px 9px; border-radius:999px; font-size:0.76rem; font-weight:700; background:${s.isPublic ? "#dcfce7" : "#f1f5f9"}; color:${s.isPublic ? "#166534" : "#334155"};">
            ${s.isPublic ? "Public" : "Private"}
          </span>
        </td>
        <td style="padding:11px 12px; text-align:right; white-space:nowrap;">
          <a href="screener.html?screenId=${encodeURIComponent(s.id)}&from=profile" style="color:#1d4ed8; font-weight:700; font-size:0.82rem; text-decoration:none; margin-right:10px;">Run</a>
          <button type="button" class="profile-delete-screener" data-screen-id="${esc(s.id)}" aria-label="Delete ${esc(s.name || "screener")}" style="background:#fef2f2; color:#b91c1c; border:1px solid #fecaca; border-radius:6px; padding:4px 10px; font-size:0.78rem; font-weight:700; cursor:pointer;">Delete</button>
        </td>
      </tr>
    `).join("");

    container.innerHTML = `
      <div style="overflow-x:auto; border:1px solid #e2e8f0; border-radius:10px; background:#ffffff;">
        <table style="width:100%; border-collapse:collapse; font-size:0.88rem;">
          <caption class="sr-only">Saved Screeners</caption>
          <thead style="background:#f8fafc; border-bottom:1px solid #cbd5e1;">
            <tr>
              <th scope="col" style="${thL}">Screener Name</th>
              <th scope="col" style="${thL}">Description</th>
              <th scope="col" style="${thL}">Visibility</th>
              <th scope="col" style="${thR}">Action</th>
            </tr>
          </thead>
          <tbody>${rowsHtml}</tbody>
        </table>
      </div>
    `;

    container.querySelectorAll(".profile-delete-screener").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const sid = btn.getAttribute("data-screen-id");
        if (!sid) return;
        btn.disabled = true;
        try {
          const cur = JSON.parse(localStorage.getItem("stocks360_saved_screeners") || "[]");
          if (Array.isArray(cur)) {
            localStorage.setItem(
              "stocks360_saved_screeners",
              JSON.stringify(cur.filter((item) => item && item.id !== sid))
            );
          }
        } catch (_) {}
        if (typeof StocksFirebase !== "undefined" && StocksFirebase.isReady()) {
          try {
            await StocksFirebase.getDb().collection("screeners").doc(sid).delete();
          } catch (_) {}
        }
        renderSavedScreeners(user);
      });
    });
  }

  function renderSubscription() {
    const container = document.getElementById("profile-subscription-container");
    if (!container) return;

    const sub = typeof StocksAuth !== "undefined" && typeof StocksAuth.getSubscription === "function"
      ? StocksAuth.getSubscription()
      : { planName: "Stocks 360 Free", costLabel: "₹0 / year", status: "Free Tier", activatedAt: null, endsAt: null };

    const thL = "padding:11px 12px; font-size:0.76rem; text-transform:uppercase; letter-spacing:0.04em; font-weight:700; color:#475569; text-align:left; white-space:nowrap;";
    const previewBanner = !ENABLE_PUBLIC_SUBSCRIPTION
      ? `<div role="note" style="margin-bottom:14px; padding:10px 14px; background:#fffbeb; border:1px solid #fde68a; border-radius:8px; color:#92400e; font-size:0.84rem; font-weight:600;">Private Preview: This Subscription tab is currently hidden from regular users until paid plans launch.</div>`
      : "";
    const features = Array.isArray(sub.features) && sub.features.length > 0
      ? sub.features
      : [
          "Stock & Mutual Fund Watchlists synced across devices",
          "Custom AI & Manual Stock Screeners (6,600+ stocks)",
          "AI Concall Summaries (Read, Copy, PDF & Voice)"
        ];

    container.innerHTML = `
      ${previewBanner}
      <div style="overflow-x:auto; border:1px solid #e2e8f0; border-radius:10px; background:#ffffff; margin-bottom:16px;">
        <table style="width:100%; border-collapse:collapse; font-size:0.9rem;">
          <caption class="sr-only">Subscription Details</caption>
          <thead style="background:#f8fafc; border-bottom:1px solid #cbd5e1;">
            <tr>
              <th scope="col" style="${thL}">Subscription &amp; Cost</th>
              <th scope="col" style="${thL}">Activated On</th>
              <th scope="col" style="${thL}">Ends On</th>
              <th scope="col" style="${thL}">Status</th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <td style="padding:12px; font-weight:700; color:#0f172a;">
                ${esc(sub.planName)} <span style="font-weight:600; color:#475569;">(${esc(sub.costLabel)})</span>
              </td>
              <td style="padding:12px; color:#334155;">${sub.activatedAt ? fmtDate(sub.activatedAt) : "Active"}</td>
              <td style="padding:12px; color:#334155;">${sub.endsAt ? fmtDate(sub.endsAt) : "No Expiry"}</td>
              <td style="padding:12px;">
                <span style="padding:3px 10px; border-radius:999px; font-size:0.78rem; font-weight:700; background:#eff6ff; color:#1d4ed8;">
                  ${esc(sub.status || "Free Tier")}
                </span>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
      <div style="padding:14px 16px; border:1px solid #e2e8f0; border-radius:10px; background:#f8fafc;">
        <h3 style="margin:0 0 8px 0; font-size:0.95rem; font-weight:700; color:#0f172a;">Included Plan Benefits</h3>
        <ul style="margin:0; padding-left:18px; color:#334155; font-size:0.88rem; line-height:1.6;">
          ${features.map((f) => `<li>${esc(f)}</li>`).join("")}
        </ul>
      </div>
    `;
  }

  function getNotifStorageKey(uid) {
    return `stocks360_notifications_${uid || "guest"}`;
  }

  function isNotifEnabled(user) {
    if (!user || !user.uid) return false;
    try {
      const saved = JSON.parse(localStorage.getItem(getNotifStorageKey(user.uid)) || "null");
      const permOk = typeof Notification === "undefined" || Notification.permission === "granted";
      return Boolean(saved && saved.enabled && permOk);
    } catch (_) {
      return false;
    }
  }

  function updateNotificationsBar(user) {
    const bar = document.getElementById("profile-notifications-bar");
    const btn = document.getElementById("btn-enable-notifications");
    const statusEl = document.getElementById("profile-notifications-status");
    if (!bar || !btn) return;

    const isAdmin = typeof StocksAuth !== "undefined" && typeof StocksAuth.isAdminUser === "function" && StocksAuth.isAdminUser();
    if (!user || !user.uid || !isAdmin) {
      bar.hidden = true;
      bar.setAttribute("hidden", "");
      return;
    }

    bar.hidden = false;
    bar.removeAttribute("hidden");

    const enabled = isNotifEnabled(user);
    btn.setAttribute("aria-pressed", enabled ? "true" : "false");
    btn.textContent = enabled ? "Notifications Enabled" : "Enable Notifications";
    btn.style.background = enabled ? "#166534" : "";
    btn.style.borderColor = enabled ? "#166534" : "";
    if (statusEl) {
      statusEl.textContent = enabled
        ? "Notifications are enabled for pre-open IPO Deep Summaries (7–8 PM IST) and material Watchlist alerts."
        : "Receive 7–8 PM pre-open IPO Deep Summaries and material Watchlist alerts.";
    }
    refreshTelegramStatus(user);
  }

  const WORKER_ORIGIN = "https://stocks360-quotes.stocks360-app.workers.dev";
  let telegramConnectedState = false;

  async function getFirebaseIdToken() {
    if (typeof firebase === "undefined" || !firebase.auth) return "";
    const cur = firebase.auth().currentUser;
    if (!cur || typeof cur.getIdToken !== "function") return "";
    try {
      return await cur.getIdToken();
    } catch (_) {
      return "";
    }
  }

  function applyTelegramUiState(connected, username, customMsg) {
    telegramConnectedState = Boolean(connected);
    const connBtn = document.getElementById("btn-connect-telegram");
    const testBtn = document.getElementById("btn-test-telegram");
    const tgStatus = document.getElementById("profile-telegram-status");
    if (connBtn) {
      connBtn.setAttribute("aria-pressed", connected ? "true" : "false");
      connBtn.textContent = connected ? "Telegram Connected (Disconnect)" : "Connect Telegram";
    }
    if (testBtn) {
      testBtn.hidden = !connected;
      if (connected) testBtn.removeAttribute("hidden");
      else testBtn.setAttribute("hidden", "");
    }
    if (tgStatus) {
      if (customMsg) {
        tgStatus.textContent = customMsg;
      } else {
        tgStatus.textContent = connected
          ? `Connected to @stocks360alertsbot${username ? ` (@${username})` : ""}.`
          : "Connect @stocks360alertsbot on Telegram for instant mobile & desktop alerts.";
      }
    }
  }

  async function refreshTelegramStatus(user) {
    const isAdmin = typeof StocksAuth !== "undefined" && typeof StocksAuth.isAdminUser === "function" && StocksAuth.isAdminUser();
    if (!user || !user.uid || !isAdmin) return;
    const idToken = await getFirebaseIdToken();
    if (!idToken) return;
    try {
      const res = await fetch(`${WORKER_ORIGIN}/api/telegram-status`, {
        headers: { Authorization: `Bearer ${idToken}` }
      });
      if (res.ok) {
        const data = await res.json();
        applyTelegramUiState(Boolean(data && data.connected), (data && data.username) || "");
      }
    } catch (_) {}
  }

  async function handleConnectTelegramClick() {
    const user = typeof StocksAuth !== "undefined" ? StocksAuth.getCurrentUser() : null;
    const isAdmin = typeof StocksAuth !== "undefined" && typeof StocksAuth.isAdminUser === "function" && StocksAuth.isAdminUser();
    if (!user || !user.uid || !isAdmin) return;
    const idToken = await getFirebaseIdToken();
    if (!idToken) return;

    const tgStatus = document.getElementById("profile-telegram-status");
    if (telegramConnectedState) {
      if (tgStatus) tgStatus.textContent = "Disconnecting Telegram...";
      const res = await fetch(`${WORKER_ORIGIN}/api/telegram-disconnect`, {
        method: "POST",
        headers: { Authorization: `Bearer ${idToken}` }
      }).catch(() => null);
      if (res && res.ok) {
        applyTelegramUiState(false, "", "Telegram disconnected.");
      }
      return;
    }

    if (tgStatus) tgStatus.textContent = "Generating one-time Telegram link...";
    try {
      const res = await fetch(`${WORKER_ORIGIN}/api/telegram-link-token`, {
        method: "POST",
        headers: { Authorization: `Bearer ${idToken}` }
      });
      const data = await res.json().catch(() => ({}));
      const linkUrl = data && (data.linkUrl || data.deepLink);
      if (res.ok && linkUrl) {
        window.open(linkUrl, "_blank", "noopener");
        if (tgStatus) {
          tgStatus.textContent = "Telegram opened — tap Start in @stocks360alertsbot, then return here.";
        }
      } else if (tgStatus) {
        tgStatus.textContent = data.error || "Could not generate Telegram link.";
      }
    } catch (_) {
      if (tgStatus) tgStatus.textContent = "Network error generating Telegram link.";
    }
  }

  async function handleTestTelegramClick() {
    const idToken = await getFirebaseIdToken();
    if (!idToken) return;
    const tgStatus = document.getElementById("profile-telegram-status");
    if (tgStatus) tgStatus.textContent = "Sending test alert to Telegram...";
    try {
      const res = await fetch(`${WORKER_ORIGIN}/api/telegram-test`, {
        method: "POST",
        headers: { Authorization: `Bearer ${idToken}` }
      });
      const data = await res.json().catch(() => ({}));
      if (tgStatus) {
        tgStatus.textContent = (res.ok && data.ok)
          ? "Test alert sent! Check @stocks360alertsbot in Telegram."
          : (data.error || "Failed to send test alert.");
      }
    } catch (_) {
      if (tgStatus) tgStatus.textContent = "Network error sending test alert.";
    }
  }

  async function handleEnableNotificationsClick() {
    const user = typeof StocksAuth !== "undefined" ? StocksAuth.getCurrentUser() : null;
    const isAdmin = typeof StocksAuth !== "undefined" && typeof StocksAuth.isAdminUser === "function" && StocksAuth.isAdminUser();
    if (!user || !user.uid || !isAdmin) return;

    const statusEl = document.getElementById("profile-notifications-status");
    const currentlyEnabled = isNotifEnabled(user);

    if (currentlyEnabled) {
      try {
        localStorage.setItem(getNotifStorageKey(user.uid), JSON.stringify({ enabled: false, updatedAt: Date.now() }));
      } catch (_) {}
      if (typeof StocksFirebase !== "undefined" && StocksFirebase.isReady()) {
        try {
          await StocksFirebase.getDb().collection("users").doc(user.uid).set(
            { notificationPrefs: { enabled: false, updatedAt: Date.now() } },
            { merge: true }
          );
        } catch (_) {}
      }
      updateNotificationsBar(user);
      return;
    }

    if (typeof Notification !== "undefined" && Notification.permission !== "granted") {
      try {
        const perm = await Notification.requestPermission();
        if (perm !== "granted") {
          if (statusEl) {
            statusEl.textContent = "Browser notification permission was blocked. Please allow notifications in your browser site settings.";
          }
          return;
        }
      } catch (_) {}
    }

    const prefs = {
      enabled: true,
      ipoPreOpenAlerts: true,
      watchlistAlerts: true,
      updatedAt: Date.now()
    };
    try {
      localStorage.setItem(getNotifStorageKey(user.uid), JSON.stringify(prefs));
    } catch (_) {}
    if (typeof StocksFirebase !== "undefined" && StocksFirebase.isReady()) {
      try {
        await StocksFirebase.getDb().collection("users").doc(user.uid).set(
          { notificationPrefs: prefs },
          { merge: true }
        );
      } catch (_) {}
    }
    updateNotificationsBar(user);
  }

  function renderAllSections() {
    const user = typeof StocksAuth !== "undefined" ? StocksAuth.getCurrentUser() : null;
    const heading = document.getElementById("page-heading");
    const gate = document.getElementById("profile-signin-gate");
    const root = document.getElementById("profile-content-root");

    if (!user || !user.uid) {
      if (heading) heading.textContent = "My Profile";
      if (gate) {
        gate.hidden = false;
        gate.removeAttribute("hidden");
      }
      if (root) {
        root.hidden = true;
        root.setAttribute("hidden", "");
      }
      return;
    }

    if (heading) heading.textContent = user.displayName || user.email || "Investor";
    if (gate) {
      gate.hidden = true;
      gate.setAttribute("hidden", "");
    }
    if (root) {
      root.hidden = false;
      root.removeAttribute("hidden");
    }

    const subTabBtn = document.getElementById("profile-tab-subscription");
    const allowSub = canViewSubscriptionTab(user);
    if (subTabBtn) {
      subTabBtn.hidden = !allowSub;
      if (allowSub) subTabBtn.removeAttribute("hidden");
      else subTabBtn.setAttribute("hidden", "");
    }
    if (!allowSub && activeProfileTab === "subscription") {
      activateProfileTab("watchlist");
    }
    updateNotificationsBar(user);

    const wl = StocksAuth.getWatchlist();
    renderWatchedStocks(wl.stocks);
    renderWatchedMutualFunds(wl.mutualFunds);
    wlFilingsLoadedForKey = "";
    const wlFilingsPanel = document.getElementById("wl-filings-panel");
    if (wlFilingsPanel && !wlFilingsPanel.hidden) {
      loadAndRenderWatchlistFilings(user, wl.stocks);
    }
    renderSavedScreeners(user);
    if (allowSub) {
      renderSubscription();
    } else {
      const subContainer = document.getElementById("profile-subscription-container");
      if (subContainer) subContainer.innerHTML = "";
    }
  }

  async function fetchNewsShard(symbol) {
    const key = getShardKey(symbol);
    if (!newsShardCache.has(key)) {
      newsShardCache.set(
        key,
        fetch(`data/news/${key}.json`, { cache: "no-store" })
          .then((r) => (r.ok ? r.json() : null))
          .catch(() => null)
      );
    }
    return newsShardCache.get(key);
  }

  function renderWatchlistFilingsTable() {
    const container = document.getElementById("profile-wl-filings-container");
    const statusEl = document.getElementById("profile-wl-filings-status");
    if (!container) return;

    if (!wlFilingsItems.length) {
      if (statusEl) statusEl.textContent = "No recent filings found for your watchlist stocks.";
      container.innerHTML = `<div style="padding:14px 16px; background:#f8fafc; border:1px solid #e2e8f0; border-radius:10px; color:#475569; font-size:0.9rem;">Add stocks to your watchlist to see their latest NSE &amp; BSE corporate filings and AI summaries here.</div>`;
      return;
    }

    const total = wlFilingsItems.length;
    const shownCount = Math.min(wlFilingsVisible, total);
    const slice = wlFilingsItems.slice(0, shownCount);
    if (statusEl) statusEl.textContent = `Showing ${shownCount} of ${total} watchlist filings.`;

    const rowsHtml = slice.map((item) => {
      const sym = String(item.symbol || "").trim().toUpperCase();
      const compLabel = item.company && item.company !== sym ? `${item.company} (${sym})` : sym;
      const stockHref = item.exchange === "BSE" && item.bseCode
        ? `index.html?symbol=${encodeURIComponent(item.bseCode)}&exchange=BSE`
        : `index.html?symbol=${encodeURIComponent(sym)}`;
      const aiHref = `ai-summary.html?type=filing&uid=${encodeURIComponent(item.uid || "")}`;
      return `
        <tr style="border-bottom:1px solid #e2e8f0;">
          <td style="padding:10px 12px; vertical-align:top;">
            <a href="${esc(stockHref)}" style="font-weight:700; color:#0f172a; text-decoration:none;">${esc(compLabel)}</a>
            <div style="font-size:0.8rem; color:#475569; margin-top:2px;">${esc(item.announcedAt || "")}${item.title ? ` — ${esc(item.title)}` : ""}</div>
          </td>
          <td style="padding:10px 12px; vertical-align:top; white-space:nowrap;">
            ${item.pdfUrl
              ? `<a href="${esc(item.pdfUrl)}" target="_blank" rel="noopener noreferrer" style="color:#1d4ed8; font-weight:700; font-size:0.85rem; text-decoration:underline;">Official PDF ↗</a>`
              : `<span style="color:#64748b; font-size:0.85rem;">--</span>`}
          </td>
          <td style="padding:10px 12px; vertical-align:top; white-space:nowrap;">
            <a href="${esc(aiHref)}" class="btn-secondary" style="display:inline-block; padding:6px 12px; font-size:0.82rem; font-weight:700; text-decoration:none; border-radius:6px;">AI Summary</a>
          </td>
        </tr>
      `;
    }).join("");

    const hasMore = shownCount < total;
    container.innerHTML = `
      <div class="table-responsive-wrapper" style="overflow-x:auto; background:#ffffff; border:1px solid #cbd5e1; border-radius:10px;">
        <table class="stocks360-data-table" style="width:100%; border-collapse:collapse; font-size:0.88rem;">
          <thead>
            <tr style="background:#f8fafc; border-bottom:1px solid #cbd5e1; color:#334155; text-align:left;">
              <th scope="col" style="padding:10px 12px;">Company Name</th>
              <th scope="col" style="padding:10px 12px;">Official Filing Link</th>
              <th scope="col" style="padding:10px 12px;">AI Summary</th>
            </tr>
          </thead>
          <tbody>${rowsHtml}</tbody>
        </table>
      </div>
      ${hasMore ? `
        <div style="margin-top:12px; display:flex; align-items:center; gap:12px;">
          <button type="button" id="btn-wl-filings-more" class="btn-secondary">
            See More (${shownCount} of ${total})
          </button>
        </div>
      ` : ""}
    `;

    const moreBtn = document.getElementById("btn-wl-filings-more");
    if (moreBtn) {
      moreBtn.addEventListener("click", () => {
        wlFilingsVisible += 15;
        renderWatchlistFilingsTable();
      });
    }
  }

  async function loadAndRenderWatchlistFilings(user, watchedStocks) {
    const statusEl = document.getElementById("profile-wl-filings-status");
    const container = document.getElementById("profile-wl-filings-container");
    const list = Array.isArray(watchedStocks) ? watchedStocks.map((s) => String(s || "").trim().toUpperCase()).filter(Boolean) : [];
    const cacheKey = `${(user && user.uid) || ""}:${list.join(",")}`;
    if (wlFilingsLoadedForKey === cacheKey && wlFilingsItems.length > 0) {
      renderWatchlistFilingsTable();
      return;
    }
    if (!list.length) {
      wlFilingsItems = [];
      wlFilingsLoadedForKey = cacheKey;
      renderWatchlistFilingsTable();
      return;
    }

    if (statusEl) statusEl.textContent = "Loading recent filings for your watchlist stocks...";
    if (container) container.innerHTML = "";

    const byKey = new Map();
    const dataset = typeof window !== "undefined" && Array.isArray(window.STOCKS_SCREENER_DATASET) ? window.STOCKS_SCREENER_DATASET : [];
    const nameMap = new Map();
    dataset.forEach((s) => {
      if (s && s.symbol) nameMap.set(String(s.symbol).toUpperCase(), s.name || s.symbol);
    });

    try {
      const token = user && typeof user.getIdToken === "function" ? await user.getIdToken() : "";
      if (token) {
        const res = await fetch(`https://stocks360-quotes.stocks360-app.workers.dev/api/watchlist-filings?symbols=${encodeURIComponent(list.join(","))}`, {
          headers: { Authorization: `Bearer ${token}` }
        });
        if (res.ok) {
          const data = await res.json();
          for (const f of (Array.isArray(data.filings) ? data.filings : [])) {
            if (!f || !f.uid) continue;
            const ts = Date.parse(f.announcedAt || f.savedAt || "") || 0;
            byKey.set(f.uid, { ...f, ts });
          }
        }
      }
    } catch (_) {}

    const shardPromises = Array.from(new Set(list.map(getShardKey))).map((k) => fetchNewsShard(k));
    const shards = await Promise.all(shardPromises);
    const shardByLetter = new Map();
    Array.from(new Set(list.map(getShardKey))).forEach((k, idx) => shardByLetter.set(k, shards[idx]));

    for (const sym of list) {
      const shard = shardByLetter.get(getShardKey(sym));
      const arr = shard && Array.isArray(shard[sym]) ? shard[sym] : [];
      for (const n of arr) {
        if (!n) continue;
        const uid = n.id ? `nse:${n.id}` : `nse:${sym}:${n.link || n.date}`;
        const pdf = String(n.link || "").trim();
        const existing = byKey.get(uid) || (pdf ? Array.from(byKey.values()).find((x) => x.pdfUrl === pdf) : null);
        if (!existing) {
          byKey.set(uid, {
            uid,
            symbol: sym,
            company: nameMap.get(sym) || sym,
            title: String(n.headline || "").trim(),
            category: String(n.category || "").trim(),
            exchange: "NSE",
            pdfUrl: pdf,
            announcedAt: String(n.date || "").trim(),
            ts: Number(n.ts) || 0
          });
        }
      }
    }

    wlFilingsItems = Array.from(byKey.values()).sort((a, b) => (b.ts || 0) - (a.ts || 0));
    wlFilingsVisible = 15;
    wlFilingsLoadedForKey = cacheKey;
    renderWatchlistFilingsTable();
  }

  function init() {
    setupTabs();
    const signInBtn = document.getElementById("btn-profile-signin");
    if (signInBtn) {
      signInBtn.addEventListener("click", () => {
        if (typeof StocksAuth !== "undefined") StocksAuth.showAuthModal("signin");
      });
    }
    const notifBtn = document.getElementById("btn-enable-notifications");
    if (notifBtn) {
      notifBtn.addEventListener("click", handleEnableNotificationsClick);
    }
    const tgBtn = document.getElementById("btn-connect-telegram");
    if (tgBtn) {
      tgBtn.addEventListener("click", handleConnectTelegramClick);
    }
    const tgTestBtn = document.getElementById("btn-test-telegram");
    if (tgTestBtn) {
      tgTestBtn.addEventListener("click", handleTestTelegramClick);
    }
    const wlFilingsToggle = document.getElementById("btn-toggle-wl-filings");
    const wlFilingsPanel = document.getElementById("wl-filings-panel");
    if (wlFilingsToggle && wlFilingsPanel) {
      const openFilingsPanel = () => {
        wlFilingsPanel.hidden = false;
        wlFilingsPanel.removeAttribute("hidden");
        wlFilingsToggle.setAttribute("aria-expanded", "true");
        const cur = typeof StocksAuth !== "undefined" ? StocksAuth.getCurrentUser() : null;
        const wl = typeof StocksAuth !== "undefined" ? StocksAuth.getWatchlist() : { stocks: [] };
        if (cur) loadAndRenderWatchlistFilings(cur, wl.stocks);
      };
      wlFilingsToggle.addEventListener("click", (e) => {
        e.preventDefault();
        const isClosed = wlFilingsPanel.hidden || wlFilingsPanel.hasAttribute("hidden");
        if (isClosed) {
          openFilingsPanel();
        } else {
          wlFilingsPanel.hidden = true;
          wlFilingsPanel.setAttribute("hidden", "");
          wlFilingsToggle.setAttribute("aria-expanded", "false");
        }
      });
      if (window.location.hash === "#wl-filings-panel" || window.location.hash === "#wl-filings-section") {
        openFilingsPanel();
      }
    }
    window.addEventListener("focus", () => {
      const cur = typeof StocksAuth !== "undefined" ? StocksAuth.getCurrentUser() : null;
      if (cur) refreshTelegramStatus(cur);
    });
    renderAllSections();
    if (typeof StocksAuth !== "undefined" && typeof StocksAuth.onAuthStateChanged === "function") {
      StocksAuth.onAuthStateChanged(() => renderAllSections());
    }
    window.addEventListener("stocks360:watchlist", renderAllSections);
    window.addEventListener("stocks360:subscription", renderAllSections);
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }
})();
