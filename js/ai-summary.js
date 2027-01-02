/**
 * Dedicated Reader Page for Watchlist Filings (?type=filing&uid=...)
 * and Deep IPO Research (?type=ipo&symbol=...).
 */
(function () {
  const WORKER_BASE = "https://stocks360-quotes.stocks360-app.workers.dev";

  function esc(str) {
    return String(str == null ? "" : str)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function renderError(root, title, msg) {
    root.innerHTML = `
      <h1 id="page-heading" tabindex="-1" style="font-size:1.5rem; color:#0f172a; margin:0 0 10px 0; font-weight:800;">${esc(title)}</h1>
      <p style="margin:0 0 16px 0; color:#b91c1c; font-weight:600;">${esc(msg)}</p>
      <a href="index.html" style="display:inline-block; padding:8px 14px; border-radius:8px; background:#0f172a; color:#ffffff; text-decoration:none; font-weight:700; font-size:0.86rem;">Return to Home</a>
    `;
  }

  function attachSpeechAndCopy(btnListen, btnCopy, statusEl, speechText, copyText) {
    let speaking = false;
    function stopSpeech() {
      if (typeof StocksAudioEngine !== "undefined" && typeof StocksAudioEngine.stopSimpleSpeech === "function") {
        StocksAudioEngine.stopSimpleSpeech();
      } else if ("speechSynthesis" in window) {
        try { window.speechSynthesis.cancel(); } catch (_) {}
      }
      speaking = false;
      if (btnListen) btnListen.textContent = "Listen";
    }

    if (btnListen) {
      btnListen.addEventListener("click", () => {
        if (speaking) {
          stopSpeech();
          if (statusEl) statusEl.textContent = "Audio stopped.";
          return;
        }
        if (typeof StocksAudioEngine !== "undefined" && typeof StocksAudioEngine.speakTextNatural === "function") {
          speaking = true;
          btnListen.textContent = "Stop Listening";
          if (statusEl) statusEl.textContent = "Playing AI summary...";
          StocksAudioEngine.speakTextNatural(speechText, {
            lang: "en-IN",
            onEnd: () => {
              speaking = false;
              btnListen.textContent = "Listen";
              if (statusEl) statusEl.textContent = "";
            },
            onError: () => {
              speaking = false;
              btnListen.textContent = "Listen";
            }
          });
        } else if ("speechSynthesis" in window) {
          window.speechSynthesis.cancel();
          const u = new SpeechSynthesisUtterance(speechText);
          u.lang = "en-IN";
          u.onend = () => { speaking = false; btnListen.textContent = "Listen"; };
          speaking = true;
          btnListen.textContent = "Stop Listening";
          window.speechSynthesis.speak(u);
        }
      });
    }

    if (btnCopy) {
      btnCopy.addEventListener("click", () => {
        const done = () => {
          btnCopy.textContent = "Copied!";
          if (statusEl) statusEl.textContent = "Summary copied to clipboard.";
          setTimeout(() => { btnCopy.textContent = "Copy AI Summary"; }, 1800);
        };
        if (navigator.clipboard && navigator.clipboard.writeText) {
          navigator.clipboard.writeText(copyText).then(done).catch(() => {});
        }
      });
    }
  }

  function renderFilingSummary(root, data) {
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

    const companyHref = data.exchange === "BSE" && data.bseCode
      ? `index.html?symbol=${encodeURIComponent(data.bseCode)}&exchange=BSE`
      : `index.html?symbol=${encodeURIComponent(data.symbol || "")}`;

    const bullets = Array.isArray(data.bullets) ? data.bullets : [];
    const bulletsHtml = bullets
      .map((b) => `<li style="margin-bottom:8px;">${esc(String(b || "").replace(/^[•\-–]\s*/, ""))}</li>`)
      .join("");
    const parasHtml = String(data.fullSummary || "")
      .split(/\n+/)
      .map((p) => p.trim())
      .filter(Boolean)
      .map((p) => `<p style="margin:0 0 14px 0; color:#1e293b; line-height:1.7;">${esc(p)}</p>`)
      .join("");

    document.title = `${data.symbol || "Filing"} — ${catLabel} | Stocks 360 AI`;
    root.innerHTML = `
      <div style="display:flex; flex-wrap:wrap; align-items:center; gap:8px; margin-bottom:10px;">
        <span style="background:#dbeafe; color:#1e40af; font-weight:800; font-size:0.8rem; padding:4px 10px; border-radius:999px;">${esc(catLabel)}</span>
        <span style="background:#f1f5f9; color:#0f172a; font-weight:700; font-size:0.8rem; padding:4px 10px; border-radius:999px;">Impact: ${esc(data.impact || "Medium")}</span>
        ${data.announcedAt ? `<span style="color:#475569; font-size:0.84rem; font-weight:600;">Filed: ${esc(data.announcedAt)}</span>` : ""}
      </div>
      <h1 id="page-heading" tabindex="-1" style="font-size:clamp(1.35rem,2.1vw,1.8rem); color:#0f172a; margin:0 0 8px 0; font-weight:800;">
        ${esc(data.company || data.symbol)} (${esc(data.symbol || "")})
      </h1>
      <p style="margin:0 0 10px 0; font-size:1.05rem; font-weight:700; color:#0f172a; line-height:1.45;">${esc(data.headline || "")}</p>
      ${metaParts.length ? `<div style="font-size:0.84rem; color:#475569; font-weight:600; margin-bottom:14px;">${esc(metaParts.join("  ·  "))}</div>` : ""}
      <div style="display:flex; flex-wrap:wrap; align-items:center; gap:8px; margin-bottom:18px;">
        <button type="button" id="btn-ai-copy" style="padding:7px 14px; border-radius:7px; border:1px solid #cbd5e1; background:#f8fafc; color:#0f172a; font-weight:700; font-size:0.84rem; cursor:pointer;">Copy AI Summary</button>
        <button type="button" id="btn-ai-listen" style="padding:7px 14px; border-radius:7px; border:1px solid #bae6fd; background:#f0f9ff; color:#0369a1; font-weight:700; font-size:0.84rem; cursor:pointer;">Listen</button>
        ${data.pdfUrl ? `<a href="${esc(data.pdfUrl)}" target="_blank" rel="noopener noreferrer" style="padding:7px 14px; border-radius:7px; background:#0f172a; color:#ffffff; font-weight:700; font-size:0.84rem; text-decoration:none;">Official PDF ↗</a>` : ""}
        <a href="${esc(companyHref)}" style="padding:7px 14px; border-radius:7px; border:1px solid #1d4ed8; background:#eff6ff; color:#1d4ed8; font-weight:700; font-size:0.84rem; text-decoration:none;">Open Full Company Dashboard →</a>
        <span id="ai-action-status" role="status" aria-live="polite" style="font-size:0.82rem; color:#475569;"></span>
      </div>
      ${bulletsHtml ? `<h2 style="font-size:1.05rem; color:#0f172a; margin:0 0 8px 0;">Key Highlights</h2><ul style="margin:0 0 18px 20px; padding:0; color:#0f172a; font-size:0.95rem;">${bulletsHtml}</ul>` : ""}
      <h2 style="font-size:1.05rem; color:#0f172a; margin:0 0 8px 0; border-top:1px solid #e2e8f0; padding-top:14px;">Detailed Filing Analysis</h2>
      <div>${parasHtml}</div>
    `;

    const fullText = [
      `${data.company || data.symbol} (${data.symbol}) — ${catLabel}`,
      data.headline || "",
      ...bullets.map((b) => String(b || "").replace(/^[•\-–]\s*/, "")),
      "",
      data.fullSummary || ""
    ].filter(Boolean).join("\n");

    attachSpeechAndCopy(
      document.getElementById("btn-ai-listen"),
      document.getElementById("btn-ai-copy"),
      document.getElementById("ai-action-status"),
      fullText,
      fullText
    );
    const h1 = document.getElementById("page-heading");
    if (h1) h1.focus();
  }

  function formatIstTimestamp(iso) {
    try {
      const dt = iso ? new Date(iso) : null;
      if (!dt || !Number.isFinite(dt.getTime())) return "";
      const datePart = dt.toLocaleDateString("en-IN", { timeZone: "Asia/Kolkata", day: "2-digit", month: "short", year: "numeric" });
      const timePart = dt.toLocaleTimeString("en-IN", { timeZone: "Asia/Kolkata", hour: "2-digit", minute: "2-digit", hour12: true }).toUpperCase();
      return `${datePart}, ${timePart} IST`;
    } catch (_) {
      return "";
    }
  }

  function renderMfSummary(root, d, liveMetrics) {
    document.title = `${d.schemeName || "Mutual Fund"} AI Summary - Stocks 360`;
    const lastUpdatedStr = formatIstTimestamp(d.generatedAt) || d.istDateKey || "";
    const liveNav = liveMetrics && typeof liveMetrics.latestNav === "number" ? liveMetrics.latestNav : null;
    const liveDate = liveMetrics && liveMetrics.latestDate ? String(liveMetrics.latestDate) : "";
    const facts = [
      ["AUM", d.aum],
      ["Direct TER", d.expenseRatioDirect],
      ["Regular TER", d.expenseRatioRegular],
      ["Exit Load", d.exitLoad],
      ["Benchmark", d.benchmark],
      ["Fund Manager(s)", d.fundManagers]
    ];
    const listHtml = (arr) => (Array.isArray(arr) && arr.length > 0)
      ? `<ul style="margin:6px 0 0 18px; padding:0; color:#334155; font-size:0.95rem; line-height:1.6;">${arr.map((x) => `<li>${esc(String(x))}</li>`).join("")}</ul>`
      : `<p style="margin:6px 0 0 0; color:#64748b; font-size:0.9rem;">Not verified</p>`;

    const holdingsRows = (Array.isArray(d.topHoldings) ? d.topHoldings : []).slice(0, 10).map((item, idx) => {
      let name = "", weight = "--";
      if (item && typeof item === "object") {
        name = String(item.name || item.holding || item.stock || "").trim();
        weight = String(item.weight || item.allocation || item.pct || "--").trim();
      } else {
        const s = String(item || "").trim();
        const m = s.match(/^(.*?)\s*\(([^)]+)\)\s*$/);
        if (m) { name = m[1].trim(); weight = m[2].trim(); } else { name = s; }
      }
      return `<tr style="border-bottom:1px solid #e2e8f0;"><td style="padding:8px 10px; color:#64748b;">${idx + 1}</td><td style="padding:8px 10px; color:#0f172a; font-weight:600;">${esc(name)}</td><td style="padding:8px 10px; text-align:right; color:#1e293b; font-weight:600;">${esc(weight)}</td></tr>`;
    }).join("");

    const holdingsHtml = holdingsRows
      ? `<div style="overflow-x:auto; margin-top:8px;"><table style="width:100%; border-collapse:collapse; font-size:0.92rem;"><thead><tr style="background:#f1f5f9; border-bottom:1px solid #cbd5e1; text-align:left;"><th scope="col" style="padding:8px 10px; color:#1e293b; width:46px;">No.</th><th scope="col" style="padding:8px 10px; color:#1e293b;">Holding</th><th scope="col" style="padding:8px 10px; color:#1e293b; text-align:right;">Weight</th></tr></thead><tbody>${holdingsRows}</tbody></table></div>`
      : `<p style="margin:6px 0 0 0; color:#64748b; font-size:0.9rem;">Not verified</p>`;

    const hasRecentUpdates = Boolean(
      d.recentUpdates &&
      String(d.recentUpdates).trim().length > 0 &&
      !/^(no major recent|no recent|not verified|none|n\/a|--|\.)/i.test(String(d.recentUpdates).trim())
    );

    root.innerHTML = `
      <div style="display:flex; flex-wrap:wrap; justify-content:space-between; align-items:flex-start; gap:12px; margin-bottom:14px;">
        <div>
          <span style="display:inline-block; font-size:0.78rem; font-weight:700; color:#1d4ed8; text-transform:uppercase; margin-bottom:4px;">${esc(d.category || "Mutual Fund")} &bull; ${esc(d.fundHouse || "")}</span>
          <h1 id="page-heading" tabindex="-1" style="font-size:clamp(1.35rem,2.2vw,1.8rem); color:#0f172a; margin:0; font-weight:800;">${esc(d.schemeName || "Mutual Fund AI Summary")}</h1>
          <p style="margin:6px 0 0 0; font-size:0.84rem; color:#64748b;">
            ${lastUpdatedStr ? `Last updated on: ${esc(lastUpdatedStr)}` : ""}${liveNav !== null ? `${lastUpdatedStr ? " &bull; " : ""}Latest NAV${liveDate ? ` (${esc(liveDate)})` : ""}: ₹ ${liveNav.toFixed(4)}` : ""}
          </p>
        </div>
        <div style="display:flex; gap:8px; flex-wrap:wrap;">
          <button type="button" id="mf-page-listen" style="cursor:pointer; font-size:0.86rem; font-weight:700; color:#1d4ed8; background:#eff6ff; border:1px solid #bfdbfe; border-radius:8px; padding:8px 14px;">Listen</button>
          <button type="button" id="mf-page-copy" style="cursor:pointer; font-size:0.86rem; font-weight:700; color:#0f172a; background:#f8fafc; border:1px solid #cbd5e1; border-radius:8px; padding:8px 14px;">Copy AI Summary</button>
        </div>
      </div>
      <div id="mf-page-status" aria-live="polite" style="font-size:0.84rem; color:#475569; margin-bottom:8px;"></div>
      <h2 style="font-size:1.1rem; color:#1e293b; margin:0 0 14px 0; font-weight:700;">${esc(d.headline || "")}</h2>
      <div style="display:grid; grid-template-columns:repeat(auto-fit, minmax(170px, 1fr)); gap:10px; margin-bottom:18px;">
        ${facts.map(([k, v]) => `<div style="background:#f8fafc; border:1px solid #e2e8f0; border-radius:8px; padding:10px 12px;"><span style="display:block; font-size:0.75rem; color:#64748b; font-weight:600; text-transform:uppercase;">${esc(k)}</span><strong style="display:block; font-size:0.95rem; color:#0f172a; margin-top:3px;">${esc(v || "Not verified")}</strong></div>`).join("")}
      </div>
      <div style="display:grid; gap:16px;">
        <section><h2 style="font-size:1.05rem; color:#0f172a; margin:0 0 4px 0;">Executive Summary</h2><p style="margin:0; color:#334155; font-size:0.96rem; line-height:1.65;">${esc(d.executiveSummary || "")}</p></section>
        <section><h2 style="font-size:1.05rem; color:#0f172a; margin:0 0 4px 0;">Investment Strategy</h2><p style="margin:0; color:#334155; font-size:0.96rem; line-height:1.65;">${esc(d.investmentStrategy || "Not verified")}</p></section>
        <section><h2 style="font-size:1.05rem; color:#0f172a; margin:0 0 4px 0;">Performance &amp; Risk Analysis (AMFI Verified)</h2><p style="margin:0; color:#334155; font-size:0.96rem; line-height:1.65;">${esc(d.performanceAndRiskAnalysis || "")}</p></section>
        <section style="background:#f8fafc; border:1px solid #e2e8f0; border-radius:10px; padding:14px 16px;"><h2 style="font-size:1.05rem; color:#0f172a; margin:0;">Top 10 Holdings (Latest Disclosure)</h2>${holdingsHtml}</section>
        <section style="background:#f8fafc; border:1px solid #e2e8f0; border-radius:10px; padding:14px 16px;"><h2 style="font-size:1.05rem; color:#0f172a; margin:0;">Top Sectors</h2>${listHtml(d.topSectors)}</section>
        <div style="display:grid; grid-template-columns:repeat(auto-fit, minmax(220px, 1fr)); gap:12px;">
          <section style="background:#f0fdf4; border:1px solid #bbf7d0; border-radius:10px; padding:14px 16px;"><h2 style="font-size:1rem; color:#166534; margin:0;">Key Strengths</h2>${listHtml(d.strengths)}</section>
          <section style="background:#fef2f2; border:1px solid #fecaca; border-radius:10px; padding:14px 16px;"><h2 style="font-size:1rem; color:#991b1b; margin:0;">Risks &amp; Watchouts</h2>${listHtml(d.risksAndWatchouts)}</section>
        </div>
        <section><h2 style="font-size:1.05rem; color:#0f172a; margin:0 0 4px 0;">Suitability</h2><p style="margin:0; color:#334155; font-size:0.95rem; line-height:1.6;">${esc(d.suitability || "Not verified")}</p></section>
        ${hasRecentUpdates ? `<section><h2 style="font-size:1.05rem; color:#0f172a; margin:0 0 4px 0;">Recent Updates</h2><p style="margin:0; color:#334155; font-size:0.95rem; line-height:1.6;">${esc(d.recentUpdates)}</p></section>` : ""}
      </div>
      <p style="margin:18px 0 0 0; font-size:0.8rem; color:#64748b;">Educational research only; not SEBI investment advice.</p>
    `;

    const plain = [
      `${d.schemeName || "Mutual Fund"} AI Summary`,
      d.headline || "",
      `AUM: ${d.aum || "Not verified"}. Direct Expense Ratio: ${d.expenseRatioDirect || "Not verified"}. Regular Expense Ratio: ${d.expenseRatioRegular || "Not verified"}. Exit Load: ${d.exitLoad || "Not verified"}. Benchmark: ${d.benchmark || "Not verified"}. Fund Manager: ${d.fundManagers || "Not verified"}.`,
      d.executiveSummary || "",
      d.investmentStrategy || "",
      d.performanceAndRiskAnalysis || "",
      Array.isArray(d.topHoldings) && d.topHoldings.length ? `Top Holdings: ${d.topHoldings.map((h) => (typeof h === "object" && h ? `${h.name || ""} (${h.weight || "Not verified"})` : String(h))).join(", ")}.` : "",
      Array.isArray(d.topSectors) && d.topSectors.length ? `Top Sectors: ${d.topSectors.join(", ")}.` : "",
      Array.isArray(d.strengths) && d.strengths.length ? `Strengths: ${d.strengths.join(". ")}.` : "",
      Array.isArray(d.risksAndWatchouts) && d.risksAndWatchouts.length ? `Risks: ${d.risksAndWatchouts.join(". ")}.` : "",
      d.suitability || "",
      hasRecentUpdates ? `Recent Updates: ${d.recentUpdates}` : ""
    ].filter(Boolean).join(" ");

    attachSpeechAndCopy(
      document.getElementById("mf-page-listen"),
      document.getElementById("mf-page-copy"),
      document.getElementById("mf-page-status"),
      plain,
      plain
    );
  }

  function renderDeepIpoSummary(root, data) {
    const sizeStr = data.issueSizeCr ? `₹${Number(data.issueSizeCr).toLocaleString("en-IN")} Cr` : "--";
    const minStr = data.minInvestment ? `₹${Number(data.minInvestment).toLocaleString("en-IN")}` : "--";
    const metaParts = [
      data.issuePrice ? `Price Band: ${data.issuePrice}` : "",
      `Issue Size: ${sizeStr}`,
      data.lotSize ? `Lot: ${data.lotSize} shares (Min: ${minStr})` : "",
      data.issueStartDate ? `Dates: ${data.issueStartDate} to ${data.issueEndDate || "--"}` : ""
    ].filter(Boolean);

    const bullets = Array.isArray(data.bullets) ? data.bullets : [];
    const bulletsHtml = bullets
      .map((b) => `<li style="margin-bottom:8px;">${esc(String(b || "").replace(/^[•\-–]\s*/, ""))}</li>`)
      .join("");

    const sectionBlock = (title, body) => {
      if (!body || (Array.isArray(body) && body.length === 0)) return "";
      const html = Array.isArray(body)
        ? `<ul style="margin:0 0 14px 20px; padding:0; color:#1e293b;">${body.map((x) => `<li style="margin-bottom:6px;">${esc(x)}</li>`).join("")}</ul>`
        : `<p style="margin:0 0 14px 0; color:#1e293b; line-height:1.7;">${esc(body)}</p>`;
      return `<h2 style="font-size:1.05rem; color:#0f172a; margin:14px 0 8px 0; border-top:1px solid #e2e8f0; padding-top:12px;">${esc(title)}</h2>${html}`;
    };

    document.title = `${data.symbol || "IPO"} — Deep IPO Research | Stocks 360 AI`;
    root.innerHTML = `
      <div style="display:flex; flex-wrap:wrap; align-items:center; gap:8px; margin-bottom:10px;">
        <span style="background:#dbeafe; color:#1e40af; font-weight:800; font-size:0.8rem; padding:4px 10px; border-radius:999px;">Deep IPO Research</span>
        ${data.board ? `<span style="background:#f1f5f9; color:#0f172a; font-weight:700; font-size:0.8rem; padding:4px 10px; border-radius:999px;">${esc(data.board)}</span>` : ""}
      </div>
      <h1 id="page-heading" tabindex="-1" style="font-size:clamp(1.35rem,2.1vw,1.8rem); color:#0f172a; margin:0 0 8px 0; font-weight:800;">
        ${esc(data.companyName || data.symbol)} (${esc(data.symbol || "")})
      </h1>
      <p style="margin:0 0 10px 0; font-size:1.05rem; font-weight:700; color:#0f172a; line-height:1.45;">${esc(data.headline || "")}</p>
      ${metaParts.length ? `<div style="font-size:0.84rem; color:#475569; font-weight:600; margin-bottom:14px;">${esc(metaParts.join("  ·  "))}</div>` : ""}
      <div style="display:flex; flex-wrap:wrap; align-items:center; gap:8px; margin-bottom:18px;">
        <button type="button" id="btn-ai-listen" style="padding:7px 14px; border-radius:7px; border:1px solid #cbd5e1; background:#f8fafc; color:#0f172a; font-weight:700; font-size:0.84rem; cursor:pointer;">Listen</button>
        <button type="button" id="btn-ai-copy" style="padding:7px 14px; border-radius:7px; border:1px solid #cbd5e1; background:#f8fafc; color:#0f172a; font-weight:700; font-size:0.84rem; cursor:pointer;">Copy Summary</button>
        <a href="ipo.html?ipo=${encodeURIComponent(data.symbol || "")}&deep=1" style="padding:7px 14px; border-radius:7px; border:1px solid #1d4ed8; background:#eff6ff; color:#1d4ed8; font-weight:700; font-size:0.84rem; text-decoration:none;">Open IPO Tracker →</a>
        <span id="ai-action-status" role="status" aria-live="polite" style="font-size:0.82rem; color:#475569;"></span>
      </div>
      ${bulletsHtml ? `<h2 style="font-size:1.05rem; color:#0f172a; margin:0 0 8px 0;">Key Takeaways</h2><ul style="margin:0 0 16px 20px; padding:0; color:#0f172a; font-size:0.95rem;">${bulletsHtml}</ul>` : ""}
      ${sectionBlock("Business Overview", data.businessOverview)}
      ${sectionBlock("Issue Details & Objects of the Issue", data.issueDetails || data.objectsOfIssue)}
      ${sectionBlock("Financials & Valuation", data.financialsAnalysis || data.financialSnapshot)}
      ${sectionBlock("Peer Comparison & Valuation", data.peerValuation || data.peerComparison)}
      ${sectionBlock("Key Strengths", data.strengths)}
      ${sectionBlock("Key Risks", data.keyRisks || data.risks)}
    `;

    const spoken = data.spokenScript || [data.companyName, data.headline, ...bullets, data.businessOverview].filter(Boolean).join(". ");
    attachSpeechAndCopy(
      document.getElementById("btn-ai-listen"),
      document.getElementById("btn-ai-copy"),
      document.getElementById("ai-action-status"),
      spoken,
      spoken
    );
    const h1 = document.getElementById("page-heading");
    if (h1) h1.focus();
  }

  async function init() {
    const root = document.getElementById("ai-summary-root");
    if (!root) return;
    const p = new URLSearchParams(window.location.search || "");
    const type = (p.get("type") || "").trim().toLowerCase();
    const uid = (p.get("uid") || "").trim();
    const sym = (p.get("symbol") || "").trim().toUpperCase();

    if (type === "filing" && uid) {
      try {
        const res = await fetch(`${WORKER_BASE}/api/filing-summary?uid=${encodeURIComponent(uid)}`);
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const data = await res.json();
        renderFilingSummary(root, data);
      } catch (err) {
        renderError(root, "Filing AI Summary Unavailable", `Could not load filing summary (${err && err.message ? err.message : "Error"}).`);
      }
      return;
    }

    if (type === "ipo" && sym) {
      try {
        let res = await fetch(`${WORKER_BASE}/api/ipo-deep-summary?symbol=${encodeURIComponent(sym)}`);
        if (res.status === 404 && typeof STOCKS_IPO_DATA !== "undefined" && STOCKS_IPO_DATA) {
          const pool = [
            ...(STOCKS_IPO_DATA.openIpos || []),
            ...(STOCKS_IPO_DATA.upcomingIpos || []),
            ...(STOCKS_IPO_DATA.pastIpos || [])
          ];
          const found = pool.find((x) => x && String(x.symbol || "").toUpperCase() === sym);
          if (found) {
            res = await fetch(`${WORKER_BASE}/api/ipo-deep-summary`, {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ symbol: sym, ipo: found })
            });
          }
        }
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const data = await res.json();
        renderDeepIpoSummary(root, data);
      } catch (err) {
        renderError(root, "Deep IPO Research Unavailable", `Could not load Deep IPO summary for ${sym} (${err && err.message ? err.message : "Error"}).`);
      }
      return;
    }

    if (type === "mf" && (p.get("code") || p.get("scheme"))) {
      const code = String(p.get("code") || p.get("scheme") || "").trim();
      const qName = String(p.get("name") || "").trim();
      const qAmc = String(p.get("amc") || "").trim();
      const qCat = String(p.get("cat") || "").trim();
      let ctx = null;
      try {
        const rawCtx = localStorage.getItem("mf_ai_ctx_" + code);
        if (rawCtx) ctx = JSON.parse(rawCtx);
      } catch (_) {}

      const backEl = document.getElementById("ai-back-home");
      if (backEl) {
        backEl.href = `mutual-funds.html?scheme=${encodeURIComponent(code)}`;
        backEl.innerHTML = `<span aria-hidden="true">&#8592;</span> Back to Mutual Fund`;
      }

      try {
        const payload = {
          schemeCode: code,
          schemeName: (ctx && ctx.schemeName) || qName || code,
          fundHouse: (ctx && ctx.fundHouse) || qAmc || "",
          category: (ctx && ctx.category) || qCat || "",
          planName: (ctx && ctx.planName) || "",
          deterministicMetrics: (ctx && ctx.deterministicMetrics) || {}
        };
        const res = await fetch(`${WORKER_BASE}/api/mf-deep-summary`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload)
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok || !data || !data.headline) {
          throw new Error((data && data.error) || `HTTP ${res.status}`);
        }
        renderMfSummary(root, data, (ctx && ctx.deterministicMetrics) || null);
      } catch (err) {
        renderError(root, "Mutual Fund AI Summary Unavailable", `Could not load AI summary (${err && err.message ? err.message : "Error"}).`);
      }
      return;
    }

    renderError(root, "Invalid Summary Link", "Missing summary type or identifier in URL.");
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }
})();
