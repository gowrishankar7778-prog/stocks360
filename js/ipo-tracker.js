/**
 * Stocks 360 - NSE Mainboard & SME IPO Tracker (ipo-tracker.js)
 * Tabbed WCAG AAA View: Open IPOs (Default) | Upcoming IPOs | Recently Listed IPOs
 * Features official NSE IPO research panels (lot size, category subscription, RHP/Ratios links, registrar/BRLMs)
 * and interactive search + board filters on Recently Listed IPOs.
 */
(function () {
  let activeTab = "open";
  let selectedResearchSymbol = null;
  let lastResearchTriggerId = null;
  let pastSearchQuery = "";
  let pastBoardFilter = "ALL";
  let pastShowAll = false;
  let escapeBound = false;

  function esc(str) {
    return String(str == null ? "" : str)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function fmtPrice(v) {
    if (typeof v !== "number" || !Number.isFinite(v)) return "--";
    return "₹ " + v.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  }

  function fmtIntRs(v) {
    if (typeof v !== "number" || !Number.isFinite(v)) return "--";
    return "₹ " + Math.round(v).toLocaleString("en-IN");
  }

  function fmtCr(v) {
    if (typeof v !== "number" || !Number.isFinite(v) || v <= 0) return "--";
    return "₹ " + v.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + " Cr";
  }

  function fmtPct(v) {
    if (typeof v !== "number" || !Number.isFinite(v)) return "--";
    return (v >= 0 ? "+" : "") + v.toFixed(2) + "%";
  }

  function fmtShares(v) {
    if (typeof v !== "number" || !Number.isFinite(v)) return "--";
    return Math.round(v).toLocaleString("en-IN");
  }

  function formatBoardLabel(val) {
    const clean = String(val || "Equity").trim();
    if (/^EQ$/i.test(clean) || /^Equity$/i.test(clean)) return "Mainboard (EQ)";
    if (/^SME$/i.test(clean)) return "SME";
    return clean;
  }

  function parseIpoDate(dateStr) {
    const m = String(dateStr || "").trim().match(/^(\d{1,2})[-/\s]([A-Za-z]{3})[-/\s](\d{2,4})$/);
    if (!m) return null;
    const months = {
      JAN: 0, FEB: 1, MAR: 2, APR: 3, MAY: 4, JUN: 5,
      JUL: 6, AUG: 7, SEP: 8, OCT: 9, NOV: 10, DEC: 11
    };
    const yr = m[3].length === 2 ? 2000 + Number(m[3]) : Number(m[3]);
    const mo = months[m[2].toUpperCase()];
    if (mo === undefined) return null;
    const dt = new Date(Date.UTC(yr, mo, Number(m[1])));
    return Number.isFinite(dt.getTime()) ? dt : null;
  }

  function getSixMonthListedIpos(pastRows, refIso) {
    let ref = refIso ? new Date(refIso) : new Date();
    if (!Number.isFinite(ref.getTime())) ref = new Date();
    const cutoff = new Date(Date.UTC(ref.getUTCFullYear(), ref.getUTCMonth() - 6, ref.getUTCDate()));
    return (pastRows || []).filter((r) => {
      if (!r) return false;
      const dt = parseIpoDate(r.listingDate);
      return Boolean(dt && dt.getTime() >= cutoff.getTime());
    });
  }

  function formatUpdatedHint(iso, liveIso) {
    try {
      if (liveIso) {
        const ld = new Date(liveIso);
        if (Number.isFinite(ld.getTime())) {
          const dateFmt = ld.toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric", timeZone: "Asia/Kolkata" });
          const timeFmt = ld.toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit", hour12: true, timeZone: "Asia/Kolkata" });
          return `Official NSE IPO Disclosures • Live Subscription: ${dateFmt}, ${timeFmt} IST (15m)`;
        }
      }
      if (!iso) return "Official NSE IPO Disclosures";
      const d = new Date(iso);
      if (!Number.isFinite(d.getTime())) return "Official NSE IPO Disclosures";
      const fmt = d.toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric", timeZone: "Asia/Kolkata" });
      return `Official NSE IPO Disclosures • Updated ${fmt}`;
    } catch (_) {
      return "Official NSE IPO Disclosures";
    }
  }

  function announceA11y(text) {
    try {
      const statusEl = typeof document !== "undefined" ? document.getElementById("ipo-a11y-status") : null;
      if (statusEl) {
        statusEl.textContent = "";
        setTimeout(() => { statusEl.textContent = text; }, 20);
      }
      if (
        typeof window !== "undefined" &&
        typeof window.speakText === "function" &&
        typeof localStorage !== "undefined" &&
        localStorage.getItem("stocks360_special_a11y") === "true"
      ) {
        window.speakText(text, true);
      }
    } catch (_) {}
  }

  function isEquityIpoRow(r) {
    if (!r) return false;
    const st = String(r.securityType || "").trim().toUpperCase();
    const sr = String(r.series || "").trim().toUpperCase();
    const nm = String(r.companyName || r.company || "").trim();
    if (st === "DEBT" || st === "NCD" || st === "BOND" || sr === "DEBT" || sr === "NCD") return false;
    if (/\b(?:NCD|Zero Coupon NCD|Bond|Bonds|Debenture|Debentures)\b/i.test(nm)) return false;
    return true;
  }

  function getTodayIstUtcMs() {
    const nowIst = new Date(Date.now() + 330 * 60 * 1000);
    return Date.UTC(nowIst.getUTCFullYear(), nowIst.getUTCMonth(), nowIst.getUTCDate());
  }

  function filterEquityPayload(raw) {
    if (!raw || typeof raw !== "object") return null;
    if (!raw._equityFiltered) {
      raw.openIpos = Array.isArray(raw.openIpos) ? raw.openIpos.filter(isEquityIpoRow) : [];
      raw.upcomingIpos = Array.isArray(raw.upcomingIpos) ? raw.upcomingIpos.filter(isEquityIpoRow) : [];
      raw.pastIpos = Array.isArray(raw.pastIpos) ? raw.pastIpos.filter(isEquityIpoRow) : [];

      const todayMs = getTodayIstUtcMs();
      const stillUpcoming = [];
      for (const up of raw.upcomingIpos) {
        const startDt = parseIpoDate(up.issueStartDate);
        const endDt = parseIpoDate(up.issueEndDate);
        if (startDt && startDt.getTime() <= todayMs && (!endDt || endDt.getTime() >= todayMs)) {
          const upSym = String(up.symbol || "").toUpperCase();
          const alreadyOpen = raw.openIpos.some((o) => o && String(o.symbol || "").toUpperCase() === upSym);
          if (!alreadyOpen) {
            raw.openIpos.push(up);
          }
        } else {
          stillUpcoming.push(up);
        }
      }
      raw.upcomingIpos = stillUpcoming;
      raw._equityFiltered = true;
    }
    return raw;
  }

  function getData() {
    if (typeof STOCKS_IPO_DATA !== "undefined" && STOCKS_IPO_DATA) return filterEquityPayload(STOCKS_IPO_DATA);
    const raw = (typeof window !== "undefined" && (window.STOCKS_IPO_DATA || window.StocksIpoData)) || null;
    return filterEquityPayload(raw);
  }

  function findItemInActiveTab(sym) {
    const data = getData();
    if (!data || !sym) return null;
    const upper = String(sym).toUpperCase();
    const list =
      activeTab === "upcoming"
        ? (Array.isArray(data.upcomingIpos) ? data.upcomingIpos : [])
        : activeTab === "open"
          ? (Array.isArray(data.openIpos) ? data.openIpos : [])
          : [];
    const hit = list.find((r) => r && String(r.symbol || "").toUpperCase() === upper);
    if (hit) return hit;
    const all = ([]).concat(
      Array.isArray(data.openIpos) ? data.openIpos : [],
      Array.isArray(data.upcomingIpos) ? data.upcomingIpos : []
    );
    return all.find((r) => r && String(r.symbol || "").toUpperCase() === upper) || null;
  }

  function buildKvCard(label, value) {
    return `
      <div style="background:#f8fafc; border:1px solid #e2e8f0; border-radius:8px; padding:10px 12px;">
        <dt style="font-size:0.74rem; text-transform:uppercase; letter-spacing:0.03em; color:#475569; font-weight:700; margin-bottom:4px;">${esc(label)}</dt>
        <dd style="margin:0; font-size:0.88rem; color:#0f172a; font-weight:700; line-height:1.45;">${esc(value || "--")}</dd>
      </div>
    `;
  }

  const IPO_DEEP_SUMMARY_API_URL = "https://stocks360-quotes.stocks360-app.workers.dev/api/ipo-deep-summary";
  const deepIpoCache = new Map();

  function renderDeepIpoMarkup(d) {
    if (!d) return "";
    const strengths = Array.isArray(d.strengths) ? d.strengths : [];
    const risks = Array.isArray(d.risks) ? d.risks : [];
    const sizeTxt = d.issueSizeCr ? `₹${Number(d.issueSizeCr).toLocaleString("en-IN", { maximumFractionDigits: 2 })} Cr` : "--";
    const splitTxt = d.freshIssueCr != null || d.ofsCr != null
      ? ` (Fresh: ₹${d.freshIssueCr || 0} Cr${d.freshIssuePct != null ? ` / ${d.freshIssuePct}%` : ""}, OFS: ₹${d.ofsCr || 0} Cr${d.ofsPct != null ? ` / ${d.ofsPct}%` : ""})`
      : "";
    return `
      <div style="font-size:0.95rem; font-weight:800; color:#0f172a; line-height:1.45; margin-bottom:10px;">${esc(d.headline || "")}</div>
      <div style="font-size:0.78rem; color:#475569; font-weight:600; margin-bottom:12px;">
        ${esc(d.board || "IPO")} &middot; Price: ${esc(d.issuePrice || "--")} &middot; Size: ${esc(sizeTxt + splitTxt)}${d.minInvestment ? ` &middot; Min: ${esc(fmtIntRs(d.minInvestment))}` : ""}
      </div>
      ${d.businessOverview ? `<div style="margin-bottom:10px;"><strong style="color:#0f172a; font-size:0.84rem;">Business Overview:</strong><p style="margin:4px 0 0 0; font-size:0.86rem; color:#1e293b; line-height:1.55;">${esc(d.businessOverview)}</p></div>` : ""}
      ${d.financialSnapshot ? `<div style="margin-bottom:10px;"><strong style="color:#0f172a; font-size:0.84rem;">Financial Snapshot (RHP):</strong><p style="margin:4px 0 0 0; font-size:0.86rem; color:#1e293b; line-height:1.55;">${esc(d.financialSnapshot)}</p></div>` : ""}
      ${d.issueDetails ? `<div style="margin-bottom:10px;"><strong style="color:#0f172a; font-size:0.84rem;">Issue Structure &amp; Objects:</strong><p style="margin:4px 0 0 0; font-size:0.86rem; color:#1e293b; line-height:1.55;">${esc(d.issueDetails)}</p></div>` : ""}
      ${d.peerValuation ? `<div style="margin-bottom:10px;"><strong style="color:#0f172a; font-size:0.84rem;">Peer Valuation:</strong><p style="margin:4px 0 0 0; font-size:0.86rem; color:#1e293b; line-height:1.55;">${esc(d.peerValuation)}</p></div>` : ""}
      ${strengths.length ? `<div style="margin-bottom:10px;"><strong style="color:#166534; font-size:0.84rem;">Key Strengths:</strong><ul style="margin:4px 0 0 18px; padding:0; font-size:0.85rem; color:#1e293b; line-height:1.5;">${strengths.map((s) => `<li style="margin-bottom:4px;">${esc(s)}</li>`).join("")}</ul></div>` : ""}
      ${risks.length ? `<div style="margin-bottom:6px;"><strong style="color:#b91c1c; font-size:0.84rem;">Key Risks:</strong><ul style="margin:4px 0 0 18px; padding:0; font-size:0.85rem; color:#1e293b; line-height:1.5;">${risks.map((s) => `<li style="margin-bottom:4px;">${esc(s)}</li>`).join("")}</ul></div>` : ""}
      <div style="margin-top:10px; font-size:0.74rem; color:#64748b;">Educational RHP research summary by Stocks 360 AI. Not investment advice.</div>
    `;
  }

  function wireDeepIpoPanel(item) {
    const sym = item && item.symbol ? String(item.symbol).trim().toUpperCase() : "";
    const btn = document.getElementById("btn-ipo-deep-ai");
    const body = document.getElementById("ipo-deep-ai-body");
    const content = document.getElementById("ipo-deep-ai-content");
    const actions = document.getElementById("ipo-deep-ai-actions");
    const statusEl = document.getElementById("ipo-deep-ai-status");
    const listenBtn = document.getElementById("btn-ipo-deep-listen");
    const copyBtn = document.getElementById("btn-ipo-deep-copy");
    if (!sym || !btn || !body || !content) return;

    let isSpeakingDeep = false;
    let activeDeepObj = deepIpoCache.get(sym) || null;

    const loadDeep = async () => {
      if (deepIpoCache.has(sym)) return deepIpoCache.get(sym);
      content.innerHTML = `<div style="color:#475569; font-weight:600; font-size:0.86rem;">Loading institutional Deep IPO research for ${esc(item.companyName || sym)}...</div>`;
      try {
        let res = await fetch(`${IPO_DEEP_SUMMARY_API_URL}?symbol=${encodeURIComponent(sym)}`);
        if (!res.ok) {
          res = await fetch(IPO_DEEP_SUMMARY_API_URL, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ symbol: sym, ipo: item })
          });
        }
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const payload = await res.json();
        if (!payload || !payload.headline) throw new Error("Invalid deep summary");
        deepIpoCache.set(sym, payload);
        activeDeepObj = payload;
        return payload;
      } catch (err) {
        content.innerHTML = `<div style="color:#b91c1c; font-size:0.85rem;">Unable to load Deep IPO research (${esc(err && err.message ? err.message : "Network error")}).</div>`;
        return null;
      }
    };

    btn.addEventListener("click", async () => {
      const expanded = btn.getAttribute("aria-expanded") === "true";
      const next = !expanded;
      btn.setAttribute("aria-expanded", next ? "true" : "false");
      btn.textContent = next ? "Hide Deep AI IPO Research" : "Deep AI IPO Research";
      body.hidden = !next;
      if (!next) {
        body.setAttribute("hidden", "");
        if (isSpeakingDeep && typeof window.speechSynthesis !== "undefined") window.speechSynthesis.cancel();
        return;
      }
      body.removeAttribute("hidden");
      const loaded = await loadDeep();
      if (loaded) {
        content.innerHTML = renderDeepIpoMarkup(loaded);
        if (actions) {
          actions.hidden = false;
          actions.removeAttribute("hidden");
        }
      }
    });

    if (copyBtn) {
      copyBtn.addEventListener("click", async () => {
        if (!activeDeepObj) return;
        await copyIpoTextToClipboard(activeDeepObj.spokenScript || activeDeepObj.headline || "");
        if (statusEl) statusEl.textContent = "Copied!";
        setTimeout(() => { if (statusEl) statusEl.textContent = ""; }, 2000);
      });
    }

    if (listenBtn && typeof window !== "undefined" && "speechSynthesis" in window) {
      listenBtn.addEventListener("click", () => {
        if (!activeDeepObj || !activeDeepObj.spokenScript) return;
        if (isSpeakingDeep) {
          window.speechSynthesis.cancel();
          isSpeakingDeep = false;
          listenBtn.textContent = "Listen";
          return;
        }
        window.speechSynthesis.cancel();
        const u = new SpeechSynthesisUtterance(activeDeepObj.spokenScript);
        u.lang = "en-IN";
        u.rate = 0.96;
        u.onend = () => { isSpeakingDeep = false; listenBtn.textContent = "Listen"; };
        u.onerror = () => { isSpeakingDeep = false; listenBtn.textContent = "Listen"; };
        isSpeakingDeep = true;
        listenBtn.textContent = "Stop Audio";
        window.speechSynthesis.speak(u);
      });
    }
  }

  function renderResearchDetailPanel(item) {
    if (!item) return "";
    const r = item.research || {};
    const lotSize = item.lotSize != null ? item.lotSize : r.lotSize;
    const minInv = item.minInvestment != null ? item.minInvestment : r.minInvestment;
    const lotSummary = r.bidLotText || (lotSize ? `${lotSize} Equity Shares` : "--");
    const minInvText = minInv ? `${fmtIntRs(minInv)}${lotSize ? ` (${lotSize} shares at upper band)` : ""}` : "--";
    const sizeText = item.issueSizeCr
      ? `${fmtCr(item.issueSizeCr)}${item.issueSizeText && item.issueSizeText !== "--" ? ` (${item.issueSizeText})` : ""}`
      : (item.issueSizeText || "--");

    const kvItems = [
      ["Issue Type", r.issueType || "--"],
      ["Board / Series", formatBoardLabel(item.series)],
      ["Bidding Period", `${item.issueStartDate || "--"} to ${item.issueEndDate || "--"}`],
      ["Price Band", item.issuePrice || "--"],
      ["Face Value", r.faceValue || "--"],
      ["Tick Size", r.tickSize || "--"],
      ["Bid Lot", lotSummary],
      ["Est. Min Retail Investment", minInvText],
      ["Est. Issue Size", sizeText],
      r.discount ? ["Employee / Retail Discount", r.discount] : null,
      ["Max Retail Investment", r.maxRetailAmount || "--"],
      r.maxEmployeeAmount ? ["Max Employee Limit", r.maxEmployeeAmount] : null,
      r.maxShareholderAmount ? ["Max Shareholder Limit", r.maxShareholderAmount] : null,
      ["IPO Market Timings", r.marketTimings || "--"],
      ["UPI Mandate Cut-Off", r.upiCutoff || "--"]
    ].filter(Boolean);

    const subRows = Array.isArray(r.subscription)
      ? r.subscription.filter((row) => row && ((row.offeredShares || 0) > 0 || (row.bidShares || 0) > 0 || (row.times != null && row.times >= 0)))
      : [];

    const subscriptionHtml = subRows.length > 0
      ? `
        <div style="margin-top:20px;">
          <h4 style="margin:0 0 10px 0; font-size:0.98rem; color:#0f172a; font-weight:800;">Category-Wise Subscription Status</h4>
          <div class="table-responsive-wrapper" style="overflow-x:auto; border:1px solid #e2e8f0; border-radius:8px;">
            <table class="stocks360-data-table" style="width:100%; border-collapse:collapse; font-size:0.86rem; min-width:540px;">
              <caption class="visually-hidden">Category-Wise Subscription Status for ${esc(item.companyName)}</caption>
              <thead>
                <tr style="background:#f8fafc; border-bottom:1px solid #e2e8f0; color:#475569; font-size:0.75rem; text-transform:uppercase;">
                  <th scope="col" style="padding:9px 12px; text-align:left;">Investor Category</th>
                  <th scope="col" style="padding:9px 12px; text-align:right;">Shares Offered</th>
                  <th scope="col" style="padding:9px 12px; text-align:right;">Shares Bid</th>
                  <th scope="col" style="padding:9px 12px; text-align:right;">Subscription (x)</th>
                </tr>
              </thead>
              <tbody>
                ${subRows
                  .map((row, idx) => {
                    const isMajor = /^(total|1|2|2\.1|2\.2|3|4)$/i.test(String(row.srNo || "").trim()) || /^total$/i.test(row.category);
                    const bg = /^total$/i.test(row.category) ? "#eff6ff" : idx % 2 === 0 ? "#ffffff" : "#f8fafc";
                    const weight = isMajor ? "800" : "500";
                    const timesText = typeof row.times === "number" ? `${row.times.toFixed(2)}x` : "--";
                    const timesColor = typeof row.times === "number" && row.times >= 1 ? "#15803d" : "#334155";
                    return `
                      <tr style="background:${bg}; border-bottom:1px solid #f1f5f9;">
                        <td style="padding:8px 12px; color:#0f172a; font-weight:${weight};">${esc(row.category)}</td>
                        <td style="padding:8px 12px; text-align:right; color:#334155; font-weight:${weight}; white-space:nowrap;">${row.offeredShares != null ? fmtShares(row.offeredShares) : "--"}</td>
                        <td style="padding:8px 12px; text-align:right; color:#0f172a; font-weight:${weight}; white-space:nowrap;">${row.bidShares != null ? fmtShares(row.bidShares) : "--"}</td>
                        <td style="padding:8px 12px; text-align:right; color:${timesColor}; font-weight:800; white-space:nowrap;">${timesText}</td>
                      </tr>
                    `;
                  })
                  .join("")}
              </tbody>
            </table>
          </div>
        </div>
      `
      : "";

    const docLinks = Array.isArray(r.documents) ? r.documents : [];
    const docHtml = `
      <div style="margin-top:20px;">
        <h4 style="margin:0 0 10px 0; font-size:0.98rem; color:#0f172a; font-weight:800;">NSE IPO Documents</h4>
        <div style="display:flex; flex-wrap:wrap; gap:8px;">
          ${docLinks
            .map(
              (doc) => `
              <a href="${esc(doc.url)}" target="_blank" rel="noopener noreferrer" style="display:inline-flex; align-items:center; gap:6px; padding:8px 12px; border-radius:7px; border:1px solid #bfdbfe; background:#eff6ff; color:#1d4ed8; font-weight:700; font-size:0.84rem; text-decoration:none;">
                ${esc(doc.label)}
              </a>
            `
            )
            .join("")}
          <a href="https://www.nseindia.com/market-data/all-upcoming-issues-ipo" target="_blank" rel="noopener noreferrer" style="display:inline-flex; align-items:center; gap:6px; padding:8px 12px; border-radius:7px; border:1px solid #cbd5e1; background:#f8fafc; color:#0f172a; font-weight:700; font-size:0.84rem; text-decoration:none;">
            NSE IPO Portal
          </a>
        </div>
      </div>
    `;

    return `
      <section id="ipo-research-detail-panel" aria-labelledby="ipo-research-heading" tabindex="-1" style="margin-top:20px; border-top:2px solid #0f172a; background:#ffffff; padding:20px;">
        <div style="display:flex; justify-content:space-between; align-items:flex-start; flex-wrap:wrap; gap:12px; margin-bottom:16px;">
          <div>
            <h3 id="ipo-research-heading" style="margin:0; font-size:1.15rem; color:#0f172a; font-weight:800;">
              ${esc(item.companyName)}${item.symbol ? ` (${esc(item.symbol)})` : ""} — IPO Details
            </h3>
            <p style="margin:4px 0 0 0; font-size:0.82rem; color:#475569;">Press Esc or select Close Research Details to return to the IPO list.</p>
          </div>
          <button type="button" id="btn-close-ipo-research" style="padding:8px 14px; border-radius:7px; border:1px solid #0f172a; background:#0f172a; color:#ffffff; font-weight:700; font-size:0.85rem; cursor:pointer;">
            Close Research Details
          </button>
        </div>

        <div style="margin-bottom:18px; padding:12px 14px; background:#f8fafc; border:1px solid #cbd5e1; border-radius:10px;">
          <button type="button" id="btn-ipo-deep-ai" aria-expanded="false" aria-controls="ipo-deep-ai-body" style="padding:8px 14px; border-radius:8px; border:1px solid #1e3a8a; background:#1e3a8a; color:#ffffff; font-weight:700; font-size:0.85rem; cursor:pointer;">
            Deep AI IPO Research
          </button>
          <div id="ipo-deep-ai-body" hidden style="margin-top:12px; padding-top:12px; border-top:1px solid #e2e8f0;">
            <div id="ipo-deep-ai-actions" hidden style="display:flex; align-items:center; gap:8px; margin-bottom:10px;">
              <button type="button" id="btn-ipo-deep-listen" style="padding:6px 12px; border-radius:6px; border:1px solid #cbd5e1; background:#ffffff; color:#0f172a; font-weight:700; font-size:0.8rem; cursor:pointer;">Listen</button>
              <button type="button" id="btn-ipo-deep-copy" style="padding:6px 12px; border-radius:6px; border:1px solid #cbd5e1; background:#ffffff; color:#0f172a; font-weight:700; font-size:0.8rem; cursor:pointer;">Copy</button>
              <span id="ipo-deep-ai-status" aria-live="polite" style="font-size:0.8rem; color:#475569; font-weight:600;"></span>
            </div>
            <div id="ipo-deep-ai-content"></div>
          </div>
        </div>

        <div>
          <h4 style="margin:0 0 10px 0; font-size:0.98rem; color:#0f172a; font-weight:800;">Issue Overview &amp; Application Rules</h4>
          <dl style="display:grid; grid-template-columns:repeat(auto-fit, minmax(210px, 1fr)); gap:10px; margin:0;">
            ${kvItems.map(([k, v]) => buildKvCard(k, v)).join("")}
          </dl>
          ${r.issueStructure ? `<p style="margin:12px 0 0 0; padding:10px 12px; background:#f8fafc; border:1px solid #e2e8f0; border-radius:8px; font-size:0.85rem; color:#1e293b; line-height:1.5;"><strong>Offer Structure:</strong> ${esc(r.issueStructure)}</p>` : ""}
        </div>

        ${subscriptionHtml}

        <div style="margin-top:20px;">
          <h4 style="margin:0 0 10px 0; font-size:0.98rem; color:#0f172a; font-weight:800;">Lead Managers, Sponsor Bank &amp; Registrar</h4>
          <dl style="display:grid; grid-template-columns:repeat(auto-fit, minmax(240px, 1fr)); gap:10px; margin:0;">
            ${buildKvCard("Book Running Lead Managers", r.leadManagers)}
            ${buildKvCard("Sponsor Bank", r.sponsorBank)}
            ${buildKvCard("Registrar", r.registrarName)}
            ${buildKvCard("Registrar Contact", r.registrarContact)}
          </dl>
          ${r.registrarAddress ? `<p style="margin:10px 0 0 0; font-size:0.82rem; color:#475569;"><strong>Registrar Address:</strong> ${esc(r.registrarAddress)}</p>` : ""}
        </div>

        ${docHtml}
      </section>
    `;
  }

  function renderCurrentOrUpcomingTable(rows, emptyMsg, regionLabel, isOpenTab) {
    const colCount = isOpenTab ? 8 : 7;
    const bodyHtml =
      rows.length > 0
        ? rows
            .map((r, idx) => {
              const bg = idx % 2 === 0 ? "#ffffff" : "#f8fafc";
              const sym = r.symbol ? String(r.symbol).toUpperCase() : "";
              const nameCell = sym
                ? `<a href="index.html?symbol=${encodeURIComponent(sym)}" style="font-weight:800; color:#1d4ed8; text-decoration:none;">${esc(r.companyName)}</a><div style="font-size:0.76rem; color:#475569; font-weight:700;">${esc(sym)}</div>`
                : `<strong style="color:#0f172a;">${esc(r.companyName)}</strong>`;

              const lotVal = r.lotSize != null ? r.lotSize : r.research && r.research.lotSize;
              const minInv = r.minInvestment != null ? r.minInvestment : r.research && r.research.minInvestment;
              const lotHtml = lotVal
                ? `<div style="font-weight:700; color:#0f172a;">${esc(String(lotVal))} Shares</div>${minInv ? `<div style="font-size:0.76rem; color:#475569;">Min ${esc(fmtIntRs(minInv))}</div>` : ""}`
                : `<span style="color:#64748b;">--</span>`;

              const sizeHtml = r.issueSizeCr
                ? `<div style="font-weight:700; color:#0f172a;">${esc(fmtCr(r.issueSizeCr))}</div><div style="font-size:0.76rem; color:#475569;">${esc(r.issueSizeText)}</div>`
                : `<span style="color:#334155;">${esc(r.issueSizeText || "--")}</span>`;

              const subTimes = typeof r.totalSubscriptionTimes === "number" ? r.totalSubscriptionTimes : null;
              const subColor = subTimes != null && subTimes >= 1 ? "#15803d" : "#334155";
              const subCell = isOpenTab
                ? `<td style="padding:11px 12px; text-align:right; font-weight:800; color:${subColor}; white-space:nowrap;">${subTimes != null ? `${subTimes.toFixed(2)}x` : "--"}</td>`
                : "";

              const isExpanded = Boolean(sym && selectedResearchSymbol === sym);
              const hasResearch = Boolean(sym && (r.research || lotVal || r.series));
              const researchBtn = hasResearch
                ? `<button type="button" id="btn-ipo-research-${esc(sym)}" class="ipo-research-btn" data-ipo-symbol="${esc(sym)}" aria-expanded="${isExpanded ? "true" : "false"}" aria-controls="ipo-research-detail-panel" style="padding:6px 11px; border-radius:6px; border:1px solid ${isExpanded ? "#0f172a" : "#1d4ed8"}; background:${isExpanded ? "#0f172a" : "#eff6ff"}; color:${isExpanded ? "#ffffff" : "#1d4ed8"}; font-weight:700; font-size:0.8rem; cursor:pointer; white-space:nowrap;">${isExpanded ? "Hide Research" : "View Research Details"}</button>`
                : `<span style="color:#64748b;">--</span>`;

              return `
                <tr style="background:${bg}; border-bottom:1px solid #f1f5f9;">
                  <td style="padding:11px 12px;">${nameCell}</td>
                  <td style="padding:11px 12px; color:#334155; white-space:nowrap;">${esc(formatBoardLabel(r.series))}</td>
                  <td style="padding:11px 12px; color:#0f172a; white-space:nowrap;">
                    <div>${esc(r.issueStartDate)}</div>
                    <div style="font-size:0.76rem; color:#475569;">to ${esc(r.issueEndDate)}</div>
                  </td>
                  <td style="padding:11px 12px; font-weight:700; color:#0f172a; white-space:nowrap;">${esc(r.issuePrice)}</td>
                  <td style="padding:11px 12px; white-space:nowrap;">${lotHtml}</td>
                  <td style="padding:11px 12px; text-align:right; white-space:nowrap;">${sizeHtml}</td>
                  ${subCell}
                  <td style="padding:11px 12px; text-align:right; white-space:nowrap;">${researchBtn}</td>
                </tr>
              `;
            })
            .join("")
        : `<tr><td colspan="${colCount}" style="padding:24px; text-align:center; color:#64748b;">${esc(emptyMsg)}</td></tr>`;

    const selectedItem = selectedResearchSymbol
      ? rows.find((r) => r && String(r.symbol || "").toUpperCase() === selectedResearchSymbol)
      : null;

    return `
      <div class="table-responsive-wrapper" style="overflow-x:auto;">
        <table class="stocks360-data-table" style="width:100%; border-collapse:collapse; font-size:0.87rem; min-width:860px;">
          <caption class="visually-hidden">${esc(regionLabel)}</caption>
          <thead>
            <tr style="background:#f8fafc; border-bottom:1px solid #e2e8f0; color:#475569; font-size:0.75rem; text-transform:uppercase;">
              <th scope="col" style="padding:10px 12px; text-align:left;">Company</th>
              <th scope="col" style="padding:10px 12px; text-align:left;">Board</th>
              <th scope="col" style="padding:10px 12px; text-align:left;">Open – Close</th>
              <th scope="col" style="padding:10px 12px; text-align:left;">Price Band</th>
              <th scope="col" style="padding:10px 12px; text-align:left;">Lot &amp; Min Invest</th>
              <th scope="col" style="padding:10px 12px; text-align:right;">Issue Size</th>
              ${isOpenTab ? `<th scope="col" style="padding:10px 12px; text-align:right;">Subscription</th>` : ""}
              <th scope="col" style="padding:10px 12px; text-align:right;">Research</th>
            </tr>
          </thead>
          <tbody>${bodyHtml}</tbody>
        </table>
      </div>
      ${selectedItem ? renderResearchDetailPanel(selectedItem) : ""}
    `;
  }

  function filterPastRows(rows) {
    const q = pastSearchQuery.trim().toLowerCase();
    return (rows || []).filter((r) => {
      if (!r) return false;
      const board = String(r.securityType || "EQ").toUpperCase();
      if (pastBoardFilter === "MAINBOARD" && board === "SME") return false;
      if (pastBoardFilter === "SME" && board !== "SME") return false;
      if (q) {
        const hay = `${r.symbol || ""} ${r.companyName || ""} ${r.sector || ""}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }

  function buildPastRowsHtml(visibleRows) {
    if (!visibleRows || visibleRows.length === 0) {
      return `<tr><td colspan="8" style="padding:24px; text-align:center; color:#64748b;">No matching recently listed IPO records found.</td></tr>`;
    }
    return visibleRows
      .map((r, idx) => {
        const bg = idx % 2 === 0 ? "#ffffff" : "#f8fafc";
        const gainColor = r.gainPct == null ? "#475569" : r.gainPct >= 0 ? "#15803d" : "#b91c1c";
        const symHtml = r.symbol
          ? `<a href="index.html?symbol=${encodeURIComponent(r.symbol)}" style="font-weight:800; color:#1d4ed8; text-decoration:none;">${esc(r.symbol)}</a>`
          : "--";
        const subMeta = [r.companyName, r.sector].filter(Boolean).join(" • ");
        const bidPeriod = r.ipoStartDate && r.ipoStartDate !== "--"
          ? `<div style="font-size:0.74rem; color:#475569;">Bid: ${esc(r.ipoStartDate)} – ${esc(r.ipoEndDate || "--")}</div>`
          : "";
        const priceBandSub = r.priceRange && r.priceRange !== "--"
          ? `<div style="font-size:0.74rem; color:#475569;">Band: ${esc(r.priceRange)}</div>`
          : "";
        const mcapText = typeof r.marketCapCr === "number" && r.marketCapCr > 0
          ? "₹ " + Math.round(r.marketCapCr).toLocaleString("en-IN")
          : "--";
        const peText = typeof r.pe === "number" && r.pe > 0 ? r.pe.toFixed(2) : "--";

        return `
          <tr style="background:${bg}; border-bottom:1px solid #f1f5f9;">
            <td style="padding:10px 12px;">
              ${symHtml}
              <div style="font-size:0.78rem; color:#475569;">${esc(subMeta)}</div>
            </td>
            <td style="padding:10px 12px; color:#334155; white-space:nowrap;">${esc(formatBoardLabel(r.securityType))}</td>
            <td style="padding:10px 12px; color:#0f172a; white-space:nowrap;">
              <div>${esc(r.listingDate)}</div>
              ${bidPeriod}
            </td>
            <td style="padding:10px 12px; text-align:right; color:#0f172a; font-weight:700; white-space:nowrap;">
              <div>${fmtPrice(r.issuePrice)}</div>
              ${priceBandSub}
            </td>
            <td style="padding:10px 12px; text-align:right; color:#0f172a; font-weight:700; white-space:nowrap;">${fmtPrice(r.cmp)}</td>
            <td style="padding:10px 12px; text-align:right; font-weight:800; color:${gainColor}; white-space:nowrap;">${fmtPct(r.gainPct)}</td>
            <td style="padding:10px 12px; text-align:right; color:#0f172a; font-weight:600; white-space:nowrap;">${mcapText}</td>
            <td style="padding:10px 12px; text-align:right; color:#334155; font-weight:600; white-space:nowrap;">${peText}</td>
          </tr>
        `;
      })
      .join("");
  }

  function buildMoreWrapHtml(allPastRows, recentSixMonthRows) {
    if (!allPastRows || !recentSixMonthRows || allPastRows.length <= recentSixMonthRows.length) {
      return "";
    }
    if (pastShowAll) {
      return `<a href="#recent-listed-ipos" id="btn-ipo-past-show-all" style="display:inline-block; padding:8px 16px; border-radius:7px; border:1px solid #0f172a; background:#ffffff; color:#0f172a; font-weight:700; font-size:0.86rem; text-decoration:none;">Show Last 6 Months Only (${recentSixMonthRows.length})</a>`;
    }
    return `<a href="#all-listed-ipos" id="btn-ipo-past-show-all" style="display:inline-block; padding:8px 16px; border-radius:7px; border:1px solid #0f172a; background:#ffffff; color:#0f172a; font-weight:700; font-size:0.86rem; text-decoration:none;">View All Listed IPOs (${allPastRows.length})</a>`;
  }

  function buildPastCountText(filteredLen, baseLen, isAllMode) {
    return isAllMode
      ? `Showing ${filteredLen} of ${baseLen} all-time listed IPOs`
      : `Showing ${filteredLen} of ${baseLen} IPOs listed in the last 6 months`;
  }

  function updatePastTableBodyOnly(allPastRows, recentSixMonthRows) {
    const baseRows = pastShowAll ? allPastRows : recentSixMonthRows;
    const filtered = filterPastRows(baseRows);

    const tbody = typeof document !== "undefined" ? document.getElementById("ipo-past-tbody") : null;
    if (tbody) tbody.innerHTML = buildPastRowsHtml(filtered);

    const countEl = typeof document !== "undefined" ? document.getElementById("ipo-past-count") : null;
    if (countEl) {
      countEl.textContent = buildPastCountText(filtered.length, baseRows.length, pastShowAll);
    }

    const moreWrap = typeof document !== "undefined" ? document.getElementById("ipo-past-more-wrap") : null;
    if (moreWrap) {
      moreWrap.innerHTML = buildMoreWrapHtml(allPastRows, recentSixMonthRows);
      const moreLink = typeof document !== "undefined" ? document.getElementById("btn-ipo-past-show-all") : null;
      if (moreLink) {
        moreLink.addEventListener("click", function (e) {
          if (e && typeof e.preventDefault === "function") e.preventDefault();
          toggleShowAllPast();
        });
      }
    }
  }

  function renderPastTable(allPastRows, recentSixMonthRows) {
    const baseRows = pastShowAll ? allPastRows : recentSixMonthRows;
    const filtered = filterPastRows(baseRows);
    const boards = [
      { id: "ALL", label: "All Boards" },
      { id: "MAINBOARD", label: "Mainboard" },
      { id: "SME", label: "SME" }
    ];

    return `
      <div style="padding:14px 16px; border-bottom:1px solid #e2e8f0; background:#ffffff; display:flex; flex-wrap:wrap; gap:12px; align-items:flex-end; justify-content:space-between;">
        <div style="flex:1; min-width:220px;">
          <label for="ipo-past-search" style="display:block; font-size:0.8rem; font-weight:700; color:#334155; margin-bottom:4px;">Search Recently Listed IPOs</label>
          <input type="search" id="ipo-past-search" value="${esc(pastSearchQuery)}" placeholder="Search by symbol, company, or sector..." style="width:100%; max-width:340px; padding:8px 11px; border:1px solid #cbd5e1; border-radius:7px; font-size:0.88rem; color:#0f172a;">
        </div>
        <div role="group" aria-label="Filter by Board" style="display:flex; gap:8px; flex-wrap:wrap;">
          ${boards
            .map((b) => {
              const pressed = pastBoardFilter === b.id;
              return `<button type="button" class="ipo-past-board-btn" data-board="${b.id}" aria-pressed="${pressed ? "true" : "false"}" style="padding:7px 13px; border-radius:7px; border:1px solid ${pressed ? "#0f172a" : "#cbd5e1"}; background:${pressed ? "#0f172a" : "#ffffff"}; color:${pressed ? "#ffffff" : "#334155"}; font-weight:700; font-size:0.84rem; cursor:pointer;">${esc(b.label)}</button>`;
            })
            .join("")}
        </div>
      </div>
      <div style="padding:8px 16px; background:#f8fafc; border-bottom:1px solid #e2e8f0;">
        <p id="ipo-past-count" style="margin:0; font-size:0.8rem; color:#475569; font-weight:600;">
          ${esc(buildPastCountText(filtered.length, baseRows.length, pastShowAll))}
        </p>
      </div>
      <div class="table-responsive-wrapper" style="overflow-x:auto;">
        <table class="stocks360-data-table" style="width:100%; border-collapse:collapse; font-size:0.87rem; min-width:860px;">
          <caption class="visually-hidden">Recently Listed IPOs Performance</caption>
          <thead>
            <tr style="background:#f8fafc; border-bottom:1px solid #e2e8f0; color:#475569; font-size:0.75rem; text-transform:uppercase;">
              <th scope="col" style="padding:10px 12px; text-align:left;">Company</th>
              <th scope="col" style="padding:10px 12px; text-align:left;">Board</th>
              <th scope="col" style="padding:10px 12px; text-align:left;">Listing Date</th>
              <th scope="col" style="padding:10px 12px; text-align:right;">Issue Price</th>
              <th scope="col" style="padding:10px 12px; text-align:right;">Current CMP</th>
              <th scope="col" style="padding:10px 12px; text-align:right;">Gain / Loss %</th>
              <th scope="col" style="padding:10px 12px; text-align:right;">Market Cap (₹ Cr)</th>
              <th scope="col" style="padding:10px 12px; text-align:right;">P/E</th>
            </tr>
          </thead>
          <tbody id="ipo-past-tbody">${buildPastRowsHtml(filtered)}</tbody>
        </table>
      </div>
      <div id="ipo-past-more-wrap" style="padding:14px 16px; text-align:center; background:#f8fafc; border-top:1px solid #e2e8f0;">
        ${buildMoreWrapHtml(allPastRows, recentSixMonthRows)}
      </div>
    `;
  }

  function toggleShowAllPast(forceVal) {
    pastShowAll = typeof forceVal === "boolean" ? forceVal : !pastShowAll;
    renderIpoView("past");
    const data = getData();
    const allCount = data && Array.isArray(data.pastIpos) ? data.pastIpos.length : 0;
    announceA11y(pastShowAll ? `Showing all ${allCount} listed IPOs.` : "Showing IPOs listed in the last 6 months.");
  }

  function openResearchDetail(sym, triggerId) {
    const upper = String(sym || "").trim().toUpperCase();
    if (!upper) return;
    if (selectedResearchSymbol === upper) {
      closeResearchDetail();
      return;
    }
    const item = findItemInActiveTab(upper);
    selectedResearchSymbol = upper;
    lastResearchTriggerId = triggerId || `btn-ipo-research-${upper}`;
    renderIpoView(activeTab);

    const panel = typeof document !== "undefined" ? document.getElementById("ipo-research-detail-panel") : null;
    if (panel) {
      if (typeof panel.scrollIntoView === "function") panel.scrollIntoView({ behavior: "smooth", block: "nearest" });
      if (typeof panel.focus === "function") panel.focus();
    }
    if (item) {
      announceA11y(`Opened official NSE IPO research details for ${item.companyName}. Press Escape to close.`);
    }
  }

  function closeResearchDetail() {
    if (!selectedResearchSymbol) return;
    const returnId = lastResearchTriggerId || `btn-ipo-research-${selectedResearchSymbol}`;
    selectedResearchSymbol = null;
    lastResearchTriggerId = null;
    renderIpoView(activeTab);

    const btn = typeof document !== "undefined" ? document.getElementById(returnId) : null;
    if (btn && typeof btn.focus === "function") btn.focus();
    announceA11y("Closed IPO research details.");
  }

  function renderIpoView(tabName) {
    const nextTab = tabName || "open";
    if (nextTab !== activeTab) {
      selectedResearchSymbol = null;
      lastResearchTriggerId = null;
    }
    activeTab = nextTab;

    const root = typeof document !== "undefined" ? document.getElementById("ipo-tracker-root") : null;
    const data = getData();
    if (!root) return;

    const hintEl = typeof document !== "undefined" ? document.getElementById("ipo-updated-hint") : null;
    if (hintEl && data && (data.liveUpdatedAt || data.updatedAt)) {
      hintEl.textContent = formatUpdatedHint(data.updatedAt, data.liveUpdatedAt);
    }

    if (!data) {
      root.innerHTML = `<div style="padding:24px; background:#ffffff; border:1px solid #e2e8f0; border-radius:12px; color:#64748b;">IPO data is currently unavailable.</div>`;
      return;
    }

    const openRows = Array.isArray(data.openIpos) ? data.openIpos : [];
    const upcomingRows = Array.isArray(data.upcomingIpos) ? data.upcomingIpos : [];
    const pastRows = Array.isArray(data.pastIpos) ? data.pastIpos : [];
    const recentSixMonthRows = getSixMonthListedIpos(pastRows, data.updatedAt);

    const tabs = [
      { id: "open", label: `Open IPOs ${openRows.length}` },
      { id: "upcoming", label: `Upcoming IPOs ${upcomingRows.length}` },
      { id: "past", label: `Recently Listed IPOs ${recentSixMonthRows.length}` }
    ];

    let panelHtml = "";
    let panelTitle = "";
    if (activeTab === "upcoming") {
      panelTitle = "Upcoming NSE IPOs";
      panelHtml = renderCurrentOrUpcomingTable(upcomingRows, "No upcoming IPOs scheduled on NSE right now.", panelTitle, false);
    } else if (activeTab === "past") {
      panelTitle = "Recently Listed IPOs Performance";
      panelHtml = renderPastTable(pastRows, recentSixMonthRows);
    } else {
      panelTitle = "Open / Live NSE IPOs";
      panelHtml = renderCurrentOrUpcomingTable(openRows, "No IPO issues are currently open on NSE.", panelTitle, true);
    }

    root.innerHTML = `
      <nav aria-label="IPO Categories" style="display:flex; gap:10px; flex-wrap:wrap; margin-bottom:18px; border-bottom:1px solid #e2e8f0; padding-bottom:12px;">
        ${tabs
          .map((t) => {
            const isSel = activeTab === t.id;
            return `
              <a
                href="#ipo-${t.id}"
                id="ipo-tab-${t.id}"
                aria-controls="ipo-panel-box"
                ${isSel ? 'aria-current="true"' : ""}
                data-tab="${t.id}"
                style="display:inline-block; padding:9px 16px; border-radius:8px; border:1px solid ${isSel ? "#0f172a" : "#cbd5e1"}; background:${isSel ? "#0f172a" : "#ffffff"}; color:${isSel ? "#ffffff" : "#334155"}; font-weight:700; font-size:0.9rem; text-decoration:none; cursor:pointer;"
              >
                ${esc(t.label)}
              </a>
            `;
          })
          .join("")}
      </nav>

      <div id="ipo-panel-box" aria-labelledby="ipo-section-heading" style="background:#ffffff; border:1px solid #e2e8f0; border-radius:12px; overflow:hidden; box-shadow:0 2px 8px rgba(15,23,42,0.04);">
        <div style="padding:14px 16px; border-bottom:1px solid #e2e8f0; background:#f8fafc;">
          <h2 id="ipo-section-heading" tabindex="-1" style="margin:0; font-size:1.12rem; color:#0f172a; font-weight:800;">${esc(panelTitle)}</h2>
        </div>
        ${panelHtml}
      </div>
    `;

    if (typeof root.querySelectorAll === "function") {
      root.querySelectorAll("[data-tab]").forEach((linkEl) => {
        linkEl.addEventListener("click", function (e) {
          if (e && typeof e.preventDefault === "function") e.preventDefault();
          const next = this.getAttribute("data-tab");
          renderIpoView(next);
          const nextTabEl = typeof document !== "undefined" ? document.getElementById(`ipo-tab-${next}`) : null;
          if (nextTabEl && typeof nextTabEl.focus === "function") nextTabEl.focus();
          const spoken = next === "past" ? "recently listed IPOs" : `${next} IPOs`;
          announceA11y(`Showing ${spoken}.`);
        });
      });

      root.querySelectorAll(".ipo-research-btn").forEach((btn) => {
        btn.addEventListener("click", function () {
          const sym = this.getAttribute("data-ipo-symbol");
          openResearchDetail(sym, this.id);
        });
      });

      root.querySelectorAll(".ipo-past-board-btn").forEach((btn) => {
        btn.addEventListener("click", function () {
          const b = this.getAttribute("data-board") || "ALL";
          pastBoardFilter = b;
          root.querySelectorAll(".ipo-past-board-btn").forEach((other) => {
            const on = (other.getAttribute("data-board") || "ALL") === b;
            other.setAttribute("aria-pressed", on ? "true" : "false");
            other.style.background = on ? "#0f172a" : "#ffffff";
            other.style.color = on ? "#ffffff" : "#334155";
            other.style.borderColor = on ? "#0f172a" : "#cbd5e1";
          });
          updatePastTableBodyOnly(pastRows, recentSixMonthRows);
          announceA11y(`Filtered recently listed IPOs by ${b}.`);
        });
      });
    }

    if (typeof document !== "undefined" && selectedResearchSymbol) {
      const selItem = findItemInActiveTab(selectedResearchSymbol);
      if (selItem) wireDeepIpoPanel(selItem);
    }

    const closeBtn = typeof document !== "undefined" ? document.getElementById("btn-close-ipo-research") : null;
    if (closeBtn) {
      closeBtn.addEventListener("click", closeResearchDetail);
    }

    const pastSearch = typeof document !== "undefined" ? document.getElementById("ipo-past-search") : null;
    if (pastSearch) {
      pastSearch.addEventListener("input", function () {
        pastSearchQuery = this.value || "";
        updatePastTableBodyOnly(pastRows, recentSixMonthRows);
      });
    }

    const showAllLink = typeof document !== "undefined" ? document.getElementById("btn-ipo-past-show-all") : null;
    if (showAllLink) {
      showAllLink.addEventListener("click", function (e) {
        if (e && typeof e.preventDefault === "function") e.preventDefault();
        toggleShowAllPast();
      });
    }

    if (!escapeBound && typeof document !== "undefined" && typeof document.addEventListener === "function") {
      escapeBound = true;
      document.addEventListener("keydown", function (e) {
        if ((e.key === "Escape" || e.key === "Esc") && selectedResearchSymbol) {
          e.preventDefault();
          closeResearchDetail();
        }
      });
    }
  }

  const IPO_LIVE_ENDPOINT = "https://stocks360-quotes.stocks360-app.workers.dev/api/ipo-live";
  const IPO_SLOT_MS = 15 * 60 * 1000;
  let lastIpoSlotFetched = 0;
  let ipoRefreshTimerId = null;

  function getTargetIpoSlotMs(nowMs) {
    const IST_OFFSET = 19800000;
    const ist = new Date(nowMs + IST_OFFSET);
    const day = ist.getUTCDay();
    const mins = ist.getUTCHours() * 60 + ist.getUTCMinutes();
    const isWeekday = day >= 1 && day <= 5;
    if (isWeekday && mins >= 585 && mins <= 1050) {
      return Math.floor(nowMs / IPO_SLOT_MS) * IPO_SLOT_MS;
    }
    const d = new Date(ist.getTime());
    if (isWeekday && mins < 585) {
      d.setUTCDate(d.getUTCDate() - 1);
    }
    while (d.getUTCDay() === 0 || d.getUTCDay() === 6) {
      d.setUTCDate(d.getUTCDate() - 1);
    }
    d.setUTCHours(17, 30, 0, 0);
    return d.getTime() - IST_OFFSET;
  }

  function normCompanyKey(name) {
    return String(name || "").toLowerCase().replace(/[^a-z0-9]/g, "");
  }

  function mergeLiveIpoPayload(payload) {
    const data = getData();
    if (!data || !payload || !Array.isArray(payload.items)) return;

    // Never let an older live/stale snapshot overwrite fresher EOD data from update-ipo-tracker.js
    const eodMs = data.updatedAt ? Date.parse(data.updatedAt) : NaN;
    const liveMs = payload.updatedAt ? Date.parse(payload.updatedAt) : NaN;
    if (Number.isFinite(eodMs) && Number.isFinite(liveMs) && eodMs > liveMs) {
      return;
    }

    if (!Array.isArray(data.openIpos)) data.openIpos = [];
    const pastRows = Array.isArray(data.pastIpos) ? data.pastIpos : [];

    payload.items.forEach((live) => {
      if (!live || (!live.symbol && !live.companyName)) return;
      const liveSym = String(live.symbol || "").toUpperCase();
      const liveKey = normCompanyKey(live.companyName);

      // Skip if this issue has already moved to Listed/Past IPOs in EOD data
      const alreadyPast = pastRows.some((p) => {
        if (!p) return false;
        const pSym = String(p.symbol || "").toUpperCase();
        if (liveSym && pSym && liveSym === pSym) return true;
        return liveKey && normCompanyKey(p.companyName) === liveKey;
      });
      if (alreadyPast) return;

      const target = data.openIpos.find((existing) => {
        if (!existing) return false;
        const exSym = String(existing.symbol || "").toUpperCase();
        if (liveSym && exSym && liveSym === exSym) return true;
        return liveKey && normCompanyKey(existing.companyName) === liveKey;
      });

      if (target) {
        if (live.sharesOffered != null && live.sharesOffered >= 100) target.sharesOffered = live.sharesOffered;
        if (live.sharesBid != null && (live.sharesBid >= 100 || !target.sharesBid)) target.sharesBid = live.sharesBid;
        if (live.totalSubscriptionTimes != null) target.totalSubscriptionTimes = live.totalSubscriptionTimes;
        if (live.status) target.status = live.status;
        if (Array.isArray(live.subscription) && live.subscription.length > 0) {
          if (!target.research || typeof target.research !== "object") target.research = {};
          target.research.subscription = live.subscription;
        }
      } else {
        data.openIpos.push({
          symbol: liveSym,
          companyName: live.companyName,
          series: live.series || "Equity",
          issueStartDate: live.issueStartDate || "--",
          issueEndDate: live.issueEndDate || "--",
          issuePrice: live.issuePrice || "--",
          issueSizeText: live.sharesOffered ? fmtShares(live.sharesOffered) + " Shares" : "--",
          status: live.status || "Active",
          sharesOffered: live.sharesOffered,
          sharesBid: live.sharesBid,
          totalSubscriptionTimes: live.totalSubscriptionTimes,
          research: Array.isArray(live.subscription) ? { subscription: live.subscription } : null
        });
        // If it transitioned from Upcoming to Open today, remove duplicate from Upcoming tab
        if (Array.isArray(data.upcomingIpos)) {
          data.upcomingIpos = data.upcomingIpos.filter((u) => {
            if (!u) return false;
            const uSym = String(u.symbol || "").toUpperCase();
            if (liveSym && uSym && liveSym === uSym) return false;
            return !(liveKey && normCompanyKey(u.companyName) === liveKey);
          });
        }
      }
    });

    data.liveUpdatedAt = payload.slotStart || payload.updatedAt || Date.now();
    renderIpoView(activeTab);
  }

  function fetchLiveIpoSubscription(forceSlotMs) {
    if (typeof fetch !== "function") return;
    const slotMs = forceSlotMs || getTargetIpoSlotMs(Date.now());
    const slot = Math.floor(slotMs / IPO_SLOT_MS);
    if (slot === lastIpoSlotFetched) return;
    lastIpoSlotFetched = slot;

    fetch(`${IPO_LIVE_ENDPOINT}?slot=${slot}`)
      .then((res) => (res.ok ? res.json() : null))
      .then((payload) => {
        if (payload && Array.isArray(payload.items)) {
          mergeLiveIpoPayload(payload);
        }
      })
      .catch(() => {});
  }

  function scheduleNextIpoRefresh() {
    if (ipoRefreshTimerId) {
      clearTimeout(ipoRefreshTimerId);
      ipoRefreshTimerId = null;
    }
    const now = Date.now();
    const nextSlotBoundary = (Math.floor(now / IPO_SLOT_MS) + 1) * IPO_SLOT_MS + 4000;
    const delay = Math.max(15000, nextSlotBoundary - now);
    ipoRefreshTimerId = setTimeout(() => {
      fetchLiveIpoSubscription();
      scheduleNextIpoRefresh();
    }, delay);
  }

  const IPO_SUMMARY_API_URL = "https://stocks360-quotes.stocks360-app.workers.dev/api/ipo-summary";

  let ipoJsPdfPromise = null;
  function loadJsPdfForIpo() {
    if (window.jspdf && typeof window.jspdf.jsPDF === "function") {
      return Promise.resolve(window.jspdf.jsPDF);
    }
    if (ipoJsPdfPromise) return ipoJsPdfPromise;
    ipoJsPdfPromise = new Promise((resolve, reject) => {
      const script = document.createElement("script");
      script.src = "https://cdnjs.cloudflare.com/ajax/libs/jspdf/2.5.1/jspdf.umd.min.js";
      script.async = true;
      script.onload = () => {
        if (window.jspdf && typeof window.jspdf.jsPDF === "function") {
          resolve(window.jspdf.jsPDF);
        } else {
          ipoJsPdfPromise = null;
          reject(new Error("PDF library failed to initialize"));
        }
      };
      script.onerror = () => {
        ipoJsPdfPromise = null;
        reject(new Error("Could not load PDF generator"));
      };
      document.head.appendChild(script);
    });
    return ipoJsPdfPromise;
  }

  async function copyIpoTextToClipboard(text) {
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

  function formatIpoAiSummaryText(summary) {
    if (!summary) return "";
    const lines = [];
    lines.push("STOCKS 360 - AI MAINBOARD & SME IPO SUMMARY");
    if (summary.eodDateKey) lines.push(`EOD Date: ${summary.eodDateKey}`);
    if (summary.headline) lines.push(`Headline: ${summary.headline}`);
    lines.push("");
    const addParagraphs = (title, itemsOrStr) => {
      const list = Array.isArray(itemsOrStr)
        ? itemsOrStr.filter(Boolean)
        : (itemsOrStr ? [String(itemsOrStr)] : []);
      if (!list.length) return;
      lines.push(`${title}:`);
      list.forEach((p) => {
        lines.push(p);
        lines.push("");
      });
    };
    addParagraphs("Open IPOs", summary.openAnalysis || summary.openHighlights);
    addParagraphs("Upcoming IPOs", summary.upcomingAnalysis || summary.upcomingHighlights);
    addParagraphs("Recent Listing Performance", summary.listingOverview || summary.listingScorecard);
    lines.push("Generated by Stocks 360 (stocks360.in) — Educational & research summary from official NSE disclosures only; not investment advice.");
    return lines.join("\n");
  }

  async function downloadIpoAiSummaryPdf(summary) {
    const JsPDF = await loadJsPdfForIpo();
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

    writeWrapped("STOCKS 360 · AI MAINBOARD & SME IPO SUMMARY", 9, "bold", [29, 78, 216], 4);
    writeWrapped(summary.headline || "NSE Mainboard & SME IPO Summary", 15, "bold", [15, 23, 42], 4);
    if (summary.eodDateKey) {
      writeWrapped(`EOD Date: ${summary.eodDateKey}`, 9.5, "normal", [100, 116, 139], 10);
    }

    const writeParagraphSection = (heading, itemsOrStr) => {
      const list = Array.isArray(itemsOrStr)
        ? itemsOrStr.filter(Boolean)
        : (itemsOrStr ? [String(itemsOrStr)] : []);
      if (!list.length) return;
      ensureSpace(24);
      writeWrapped(heading, 11, "bold", [15, 23, 42], 4);
      list.forEach((item) => writeWrapped(item, 10, "normal", [51, 65, 85], 6));
      y += 4;
    };

    writeParagraphSection("Open IPOs", summary.openAnalysis || summary.openHighlights);
    writeParagraphSection("Upcoming IPOs", summary.upcomingAnalysis || summary.upcomingHighlights);
    writeParagraphSection("Recent Listing Performance", summary.listingOverview || summary.listingScorecard);

    ensureSpace(24);
    writeWrapped("Disclaimer: AI-generated factual summary from official NSE IPO disclosures for educational & research purposes only.", 8.5, "italic", [100, 116, 139], 0);

    const safeDate = String(summary.eodDateKey || "Latest").replace(/[^a-zA-Z0-9_-]+/g, "-");
    doc.save(`Stocks360-IPO-AI-Summary-${safeDate}.pdf`);
  }

  function renderIpoAiSummaryMarkup(summary) {
    const renderParagraphBlock = (title, itemsOrStr, accentColor) => {
      const list = Array.isArray(itemsOrStr)
        ? itemsOrStr.filter(Boolean)
        : (itemsOrStr ? [String(itemsOrStr)] : []);
      if (!list.length) return "";
      return `
        <div style="padding:14px 16px; background:#f8fafc; border:1px solid #e2e8f0; border-left:3px solid ${accentColor}; border-radius:8px;">
          <strong style="display:block; margin:0 0 10px 0; font-size:0.95rem; font-weight:800; color:#0f172a;">${esc(title)}</strong>
          <div style="display:flex; flex-direction:column; gap:10px; color:#334155; font-size:0.9rem; line-height:1.65;">
            ${list.map((p) => `<p style="margin:0;">${esc(p)}</p>`).join("")}
          </div>
        </div>
      `;
    };

    return `
      <div style="display:flex; flex-direction:column; gap:14px;">
        <div>
          <div style="font-size:1.04rem; font-weight:800; color:#0f172a; line-height:1.45;">
            ${esc(summary.headline || "Daily Mainboard & SME IPO Summary")}
          </div>
          <div style="font-size:0.78rem; color:#64748b; margin-top:4px;">
            EOD Coverage: ${esc(summary.eodDateKey || "--")}
          </div>
        </div>
        <div style="display:flex; flex-direction:column; gap:12px;">
          ${renderParagraphBlock("Open IPOs", summary.openAnalysis || summary.openHighlights, "#16a34a")}
          ${renderParagraphBlock("Upcoming IPOs", summary.upcomingAnalysis || summary.upcomingHighlights, "#2563eb")}
          ${renderParagraphBlock("Recent Listing Performance", summary.listingOverview || summary.listingScorecard, "#d97706")}
        </div>
        <p style="margin:0; font-size:0.76rem; color:#64748b;">
          Factual summary generated from official NSE IPO disclosures for educational purposes only (not investment advice).
        </p>
      </div>
    `;
  }

  function initIpoAiSummaryCard() {
    const slot = document.getElementById("ipo-ai-summary-slot");
    if (!slot) return;

    const data = getData() || {};
    const openCount = Array.isArray(data.openIpos) ? data.openIpos.length : 0;
    const upcomingCount = Array.isArray(data.upcomingIpos) ? data.upcomingIpos.length : 0;

    slot.innerHTML = `
      <div id="ipo-ai-summary-card">
        <button type="button" id="btn-ipo-ai-toggle" aria-expanded="false" aria-controls="ipo-ai-body" style="padding:8px 16px; border-radius:8px; border:1px solid #0f172a; background:#0f172a; color:#ffffff; font-weight:700; font-size:0.86rem; cursor:pointer;">
          Show AI Summary
        </button>
        <div id="ipo-ai-body" hidden style="margin-top:12px; padding:14px 16px 16px 16px; background:#ffffff; border:1px solid #cbd5e1; border-radius:12px; box-shadow:0 1px 3px rgba(15,23,42,0.05);">
          <div id="ipo-ai-actions" hidden style="display:flex; align-items:center; flex-wrap:wrap; gap:8px; margin-bottom:14px;">
            <button type="button" id="btn-ipo-ai-listen" style="padding:6px 12px; border-radius:7px; border:1px solid #cbd5e1; background:#f8fafc; color:#0f172a; font-weight:700; font-size:0.82rem; cursor:pointer;">
              Listen
            </button>
            <button type="button" id="btn-ipo-ai-copy" style="padding:6px 12px; border-radius:7px; border:1px solid #cbd5e1; background:#f8fafc; color:#0f172a; font-weight:700; font-size:0.82rem; cursor:pointer;">
              Copy AI Summary
            </button>
            <button type="button" id="btn-ipo-ai-pdf" style="padding:6px 12px; border-radius:7px; border:1px solid #cbd5e1; background:#f8fafc; color:#0f172a; font-weight:700; font-size:0.82rem; cursor:pointer;">
              Download PDF
            </button>
            <span id="ipo-ai-action-status" role="status" aria-live="polite" style="font-size:0.8rem; color:#475569; margin-left:4px;"></span>
          </div>
          <div id="ipo-ai-content" style="color:#475569; font-size:0.9rem;">
            Expand to load today's AI summary of Open, Upcoming, and Recently Listed IPOs.
          </div>
        </div>
      </div>
    `;

    const toggleBtn = document.getElementById("btn-ipo-ai-toggle");
    const bodyEl = document.getElementById("ipo-ai-body");
    const actionsEl = document.getElementById("ipo-ai-actions");
    const contentEl = document.getElementById("ipo-ai-content");
    const listenBtn = document.getElementById("btn-ipo-ai-listen");
    const copyBtn = document.getElementById("btn-ipo-ai-copy");
    const pdfBtn = document.getElementById("btn-ipo-ai-pdf");
    const statusEl = document.getElementById("ipo-ai-action-status");

    let cachedSummary = null;
    let loadingPromise = null;
    let isSpeaking = false;

    function stopIpoSpeech() {
      if (typeof StocksAudioEngine !== "undefined" && typeof StocksAudioEngine.stopSimpleSpeech === "function") {
        StocksAudioEngine.stopSimpleSpeech();
      } else if (typeof window !== "undefined" && "speechSynthesis" in window) {
        try {
          window.speechSynthesis.cancel();
        } catch (_) {}
      }
      isSpeaking = false;
      if (listenBtn) listenBtn.textContent = "Listen";
    }

    async function loadSummary() {
      if (cachedSummary) return cachedSummary;
      if (loadingPromise) return loadingPromise;

      contentEl.innerHTML = `<div style="padding:10px 0; color:#475569; font-weight:600;">Generating AI Mainboard &amp; SME IPO summary...</div>`;
      loadingPromise = (async () => {
        const eodData = getData() || data;
        const signals = computeIpoSignals(eodData);
        const res = await fetch(IPO_SUMMARY_API_URL, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            eodDateKey: signals.eodDateKey,
            signals
          })
        });
        if (!res.ok) throw new Error(`Summary request failed (${res.status})`);
        const payload = await res.json();
        if (!payload || !payload.headline) throw new Error("Invalid IPO summary payload");
        cachedSummary = payload;
        return payload;
      })();

      try {
        const summary = await loadingPromise;
        contentEl.innerHTML = renderIpoAiSummaryMarkup(summary);
        if (actionsEl) {
          actionsEl.hidden = false;
          if (typeof actionsEl.removeAttribute === "function") actionsEl.removeAttribute("hidden");
        }
        return summary;
      } catch (err) {
        loadingPromise = null;
        contentEl.innerHTML = `<div style="padding:10px 12px; background:#fef2f2; border:1px solid #fecaca; border-radius:8px; color:#b91c1c; font-size:0.86rem;">Unable to load AI summary right now (${esc(err && err.message ? err.message : "Network error")}).</div>`;
        return null;
      }
    }

    if (toggleBtn && bodyEl) {
      toggleBtn.addEventListener("click", () => {
        const willExpand = bodyEl.hidden;
        bodyEl.hidden = !willExpand;
        if (willExpand && typeof bodyEl.removeAttribute === "function") {
          bodyEl.removeAttribute("hidden");
        }
        toggleBtn.setAttribute("aria-expanded", willExpand ? "true" : "false");
        toggleBtn.textContent = willExpand ? "Hide AI Summary" : "Show AI Summary";
        if (willExpand) {
          loadSummary().then(() => {
            if (typeof window !== "undefined") {
              const p = new URLSearchParams(window.location.search || "");
              const h = String(window.location.hash || "").toLowerCase();
              if (p.get("summary") === "1" || h === "#ipo-ai-summary-slot" || h === "#ipo-ai-summary-card") {
                const cardEl = document.getElementById("ipo-ai-summary-card") || slot;
                if (cardEl && typeof cardEl.scrollIntoView === "function") {
                  cardEl.scrollIntoView({ behavior: "smooth", block: "start" });
                }
                if (typeof toggleBtn.focus === "function") toggleBtn.focus();
              }
            }
          });
        } else {
          stopIpoSpeech();
        }
      });

      if (typeof window !== "undefined") {
        const p = new URLSearchParams(window.location.search || "");
        const h = String(window.location.hash || "").toLowerCase();
        if (p.get("summary") === "1" || h === "#ipo-ai-summary-slot" || h === "#ipo-ai-summary-card") {
          if (bodyEl.hidden) toggleBtn.click();
          setTimeout(() => {
            const cardEl = document.getElementById("ipo-ai-summary-card") || slot;
            if (cardEl && typeof cardEl.scrollIntoView === "function") {
              cardEl.scrollIntoView({ behavior: "smooth", block: "start" });
            }
            if (typeof toggleBtn.focus === "function") toggleBtn.focus();
          }, 160);
        }
      }
    }

    if (listenBtn) {
      listenBtn.addEventListener("click", () => {
        if (!cachedSummary) return;
        if (isSpeaking) {
          stopIpoSpeech();
          if (statusEl) statusEl.textContent = "Audio stopped.";
          return;
        }
        if (typeof window === "undefined" || !("speechSynthesis" in window)) {
          if (statusEl) statusEl.textContent = "Audio playback is not supported in this browser.";
          return;
        }
        const scriptText = cachedSummary.spokenScript || formatIpoAiSummaryText(cachedSummary);
        if (typeof StocksAudioEngine !== "undefined" && typeof StocksAudioEngine.speakTextNatural === "function") {
          isSpeaking = true;
          listenBtn.textContent = "Stop Listening";
          if (statusEl) statusEl.textContent = "Playing AI summary...";
          StocksAudioEngine.speakTextNatural(scriptText, {
            lang: "en-IN",
            onEnd: () => {
              isSpeaking = false;
              listenBtn.textContent = "Listen";
              if (statusEl) statusEl.textContent = "";
            },
            onError: () => {
              isSpeaking = false;
              listenBtn.textContent = "Listen";
            }
          });
          return;
        }
        try {
          window.speechSynthesis.cancel();
          const utterance = new SpeechSynthesisUtterance(scriptText);
          const voices = window.speechSynthesis.getVoices() || [];
          const preferred = voices.find((v) => /en-IN/i.test(v.lang)) || voices.find((v) => /^en/i.test(v.lang));
          if (preferred) utterance.voice = preferred;
          utterance.lang = (preferred && preferred.lang) || "en-IN";
          utterance.rate = 1.0;
          utterance.onend = () => {
            isSpeaking = false;
            listenBtn.textContent = "Listen";
            if (statusEl) statusEl.textContent = "";
          };
          utterance.onerror = () => {
            isSpeaking = false;
            listenBtn.textContent = "Listen";
          };
          isSpeaking = true;
          listenBtn.textContent = "Stop Listening";
          if (statusEl) statusEl.textContent = "Playing AI summary...";
          window.speechSynthesis.speak(utterance);
        } catch (_) {
          stopIpoSpeech();
        }
      });
    }

    if (copyBtn) {
      copyBtn.addEventListener("click", async () => {
        if (!cachedSummary) return;
        try {
          await copyIpoTextToClipboard(formatIpoAiSummaryText(cachedSummary));
          copyBtn.textContent = "Copied!";
          if (statusEl) statusEl.textContent = "Summary copied to clipboard.";
          setTimeout(() => {
            copyBtn.textContent = "Copy AI Summary";
            if (statusEl) statusEl.textContent = "";
          }, 2200);
        } catch (_) {
          if (statusEl) statusEl.textContent = "Copy failed. Please try manually.";
        }
      });
    }

    if (pdfBtn) {
      pdfBtn.addEventListener("click", async () => {
        if (!cachedSummary) return;
        const origText = pdfBtn.textContent;
        pdfBtn.disabled = true;
        pdfBtn.textContent = "Preparing PDF...";
        if (statusEl) statusEl.textContent = "Generating PDF...";
        try {
          await downloadIpoAiSummaryPdf(cachedSummary);
          if (statusEl) statusEl.textContent = "PDF downloaded.";
          setTimeout(() => {
            if (statusEl) statusEl.textContent = "";
          }, 2500);
        } catch (_) {
          if (statusEl) statusEl.textContent = "Could not generate PDF.";
        } finally {
          pdfBtn.disabled = false;
          pdfBtn.textContent = origText;
        }
      });
    }
  }

  function init() {
    let initialTab = "open";
    let deepSym = "";
    let autoDeep = false;
    try {
      const params = new URLSearchParams(window.location.search);
      const qSym = (params.get("ipo") || "").trim().toUpperCase();
      autoDeep = params.get("deep") === "1";
      if (qSym) {
        const d = getData() || {};
        const inOpen = (d.openIpos || []).some((x) => String(x.symbol || "").toUpperCase() === qSym);
        const inUp = (d.upcomingIpos || []).some((x) => String(x.symbol || "").toUpperCase() === qSym);
        if (inUp && !inOpen) initialTab = "upcoming";
        if (inOpen || inUp) deepSym = qSym;
      }
    } catch (_) {}

    renderIpoView(initialTab);
    initIpoAiSummaryCard();
    if (deepSym) {
      openResearchDetail(deepSym);
      if (autoDeep) {
        const deepBtn = document.getElementById("btn-ipo-deep-ai");
        if (deepBtn) deepBtn.click();
      }
    }
    fetchLiveIpoSubscription();
    scheduleNextIpoRefresh();
    if (typeof document !== "undefined" && typeof document.addEventListener === "function") {
      document.addEventListener("visibilitychange", () => {
        if (!document.hidden) fetchLiveIpoSubscription();
      });
    }
  }

  function extractCategoryTimes(subscriptionRows, pattern) {
    if (!Array.isArray(subscriptionRows)) return null;
    const row = subscriptionRows.find((r) => r && pattern.test(String(r.category || "")));
    if (!row || typeof row.times !== "number" || !Number.isFinite(row.times)) return null;
    return Number(row.times.toFixed(2));
  }

  function summarizeIssueStructure(structureText) {
    const raw = String(structureText || "").replace(/\s+/g, " ").trim();
    if (!raw) return "";
    const hasFresh = /fresh\s+issue/i.test(raw);
    const hasOfs = /offer\s+for\s+sale|\bOFS\b/i.test(raw);
    let tag = "";
    if (hasFresh && hasOfs) tag = "Fresh Issue + Offer for Sale";
    else if (hasFresh) tag = "Pure Fresh Issue";
    else if (hasOfs) tag = "Pure Offer for Sale";
    const clipped = raw.length > 220 ? raw.slice(0, 217) + "..." : raw;
    return tag ? `${tag} (${clipped})` : clipped;
  }

  function computeIpoSignals(ipoPayload) {
    const src = ipoPayload || {};
    const openRaw = Array.isArray(src.openIpos) ? src.openIpos : [];
    const upcomingRaw = Array.isArray(src.upcomingIpos) ? src.upcomingIpos : [];
    const pastRaw = Array.isArray(src.pastIpos) ? src.pastIpos : [];

    const toIstDateKey = (iso) => {
      try {
        const d = iso ? new Date(iso) : new Date();
        if (!Number.isFinite(d.getTime())) return "";
        // Compute the last completed IST trading EOD date (Mon-Fri >= 15:30 IST).
        // Delayed overnight GitHub Actions runs (00:00-15:29 IST) belong to the prior trading day's EOD.
        const ist = new Date(d.getTime() + 19800000);
        const day = ist.getUTCDay();
        const mins = ist.getUTCHours() * 60 + ist.getUTCMinutes();
        let backDays = 0;
        if (day === 0) backDays = 2;
        else if (day === 6) backDays = 1;
        else if (mins < 930) backDays = day === 1 ? 3 : 1;
        const eod = new Date(ist.getTime() - backDays * 86400000);
        return eod.toISOString().slice(0, 10);
      } catch (_) {
        return "";
      }
    };

    const mapActiveIssue = (item, includeSub) => {
      const res = item && item.research ? item.research : {};
      const sub = Array.isArray(res.subscription) ? res.subscription : [];
      const out = {
        symbol: String(item.symbol || "").trim(),
        companyName: String(item.companyName || "").trim(),
        board: formatBoardLabel(item.series),
        issueStartDate: item.issueStartDate || "",
        issueEndDate: item.issueEndDate || "",
        issuePrice: item.issuePrice || "",
        upperPrice: typeof item.upperPrice === "number" ? item.upperPrice : null,
        issueSizeCr: typeof item.issueSizeCr === "number" ? Number(item.issueSizeCr.toFixed(2)) : null,
        lotSize: typeof item.lotSize === "number" ? item.lotSize : (typeof res.lotSize === "number" ? res.lotSize : null),
        minInvestment: typeof item.minInvestment === "number" ? item.minInvestment : (typeof res.minInvestment === "number" ? res.minInvestment : null),
        issueStructure: summarizeIssueStructure(res.issueStructure)
      };
      if (includeSub) {
        out.totalSubscriptionTimes = typeof item.totalSubscriptionTimes === "number"
          ? Number(item.totalSubscriptionTimes.toFixed(2))
          : null;
        out.qibTimes = extractCategoryTimes(sub, /qualified institutional|\bQIB\b/i);
        out.niiTimes = extractCategoryTimes(sub, /non institutional|\bNII\b|\bHNI\b/i);
        out.retailTimes = extractCategoryTimes(sub, /retail individual|\bRII\b|\bRetail\b/i);
      }
      return out;
    };

    const openIpos = openRaw.map((x) => mapActiveIssue(x, true));
    const upcomingIpos = upcomingRaw.map((x) => mapActiveIssue(x, false));

    const recentListings = pastRaw
      .map((r) => {
        if (!r || !r.symbol) return null;
        const dt = parseIpoDate(r.listingDate);
        const ip = Number(r.issuePrice);
        if (!dt || !Number.isFinite(ip) || ip <= 0) return null;
        const cmpVal = Number(r.cmp);
        const hasCmp = Number.isFinite(cmpVal) && cmpVal > 0;
        const computedGain = hasCmp ? Number((((cmpVal - ip) / ip) * 100).toFixed(2)) : null;
        const lp = Number(r.listingPrice);
        return {
          _ts: dt.getTime(),
          symbol: String(r.symbol).trim(),
          companyName: String(r.companyName || "").trim(),
          board: formatBoardLabel(r.series),
          listingDate: r.listingDate,
          issuePrice: Number(ip.toFixed(2)),
          listingPrice: Number.isFinite(lp) && lp > 0 ? Number(lp.toFixed(2)) : null,
          listingGainPct: typeof r.listingGainPct === "number" ? Number(r.listingGainPct.toFixed(2)) : null,
          cmp: hasCmp ? Number(cmpVal.toFixed(2)) : null,
          currentGainPct: typeof r.currentGainPct === "number" ? Number(r.currentGainPct.toFixed(2)) : computedGain
        };
      })
      .filter(Boolean)
      .sort((a, b) => b._ts - a._ts)
      .slice(0, 8)
      .map(({ _ts, ...rest }) => rest);

    const sumSize = (arr) =>
      Number(arr.reduce((acc, x) => acc + (typeof x.issueSizeCr === "number" ? x.issueSizeCr : 0), 0).toFixed(2));

    return {
      updatedAt: src.updatedAt || "",
      eodDateKey: toIstDateKey(src.updatedAt),
      totals: {
        openCount: openIpos.length,
        upcomingCount: upcomingIpos.length,
        recentListingCount: recentListings.length,
        openTotalSizeCr: sumSize(openIpos),
        upcomingTotalSizeCr: sumSize(upcomingIpos)
      },
      openIpos,
      upcomingIpos,
      recentListings
    };
  }

  const publicApi = { renderIpoView, openResearchDetail, closeResearchDetail, toggleShowAllPast, computeIpoSignals };

  if (typeof window !== "undefined") {
    window.StocksIpoTracker = publicApi;
  }
  if (typeof module !== "undefined" && module.exports) {
    module.exports = publicApi;
  }

  if (typeof document !== "undefined") {
    if (document.readyState === "loading") {
      document.addEventListener("DOMContentLoaded", init);
    } else {
      init();
    }
  }
})();
