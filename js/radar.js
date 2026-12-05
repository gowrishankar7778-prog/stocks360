/**
 * Stocks 360 - Daily 5-Pillar Quantitative Radar Controller
 * Renders all filtered stocks from data/daily-radar.json in a comprehensive,
 * screen-reader accessible table with zero fabricated numbers.
 */
(function () {
  const rootEl = document.getElementById("radar-root");
  const srEl = document.getElementById("radar-sr-status");
  if (!rootEl) return;

  function escapeHtml(str) {
    return String(str || "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function fmtInr(val, decimals = 2) {
    if (typeof val !== "number" || !Number.isFinite(val)) return "--";
    return val.toLocaleString("en-IN", { minimumFractionDigits: decimals, maximumFractionDigits: decimals });
  }

  function fmtSignedPct(val) {
    if (typeof val !== "number" || !Number.isFinite(val)) return "--";
    const sign = val > 0 ? "+" : "";
    const color = val > 0 ? "#15803d" : (val < 0 ? "#b91c1c" : "#475569");
    return `<span style="color:${color}; font-weight:700;">${sign}${val.toFixed(2)}%</span>`;
  }

  function renderPage(data) {
    const stocks = Array.isArray(data.stocks) ? data.stocks : [];
    const rules = Array.isArray(data.rulesSummary) ? data.rulesSummary : [];
    const lastLabel = data.lastTradingLabel || "Last Trading Day";

    rootEl.innerHTML = `
      <div role="note" style="margin-bottom:16px; padding:12px 16px; background:#fffbeb; border:1px solid #fde68a; border-radius:10px; color:#78350f; font-size:0.86rem; line-height:1.5;">
        <strong>Educational Screening Output:</strong> Found <strong>${stocks.length}</strong> NSE stocks passing all 5 Quantitative Pillars out of <strong>${Number(data.totalScanned || 0).toLocaleString("en-IN")}</strong> stocks scanned (${escapeHtml(lastLabel)}).
      </div>

      <section aria-labelledby="radar-rules-heading" style="background:#ffffff; border:1px solid #e2e8f0; border-radius:12px; padding:16px; margin-bottom:20px;">
        <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:10px;">
          <h2 id="radar-rules-heading" style="margin:0; font-size:1.05rem; color:#0f172a; font-weight:800;">
            5-Pillar Screening Criteria
          </h2>
          <button type="button" id="radar-toggle-rules-btn" aria-expanded="false" aria-controls="radar-rules-list" style="padding:6px 12px; font-size:0.82rem; font-weight:700; color:#1d4ed8; background:#eff6ff; border:1px solid #bfdbfe; border-radius:8px; cursor:pointer;">
            View Screening Rules
          </button>
        </div>
        <ul id="radar-rules-list" hidden style="margin:12px 0 0 0; padding-left:20px; font-size:0.86rem; color:#334155; line-height:1.6;">
          ${rules.map((r) => `<li>${escapeHtml(r)}</li>`).join("")}
        </ul>
      </section>

      <section aria-labelledby="radar-table-heading" style="background:#ffffff; border:1px solid #e2e8f0; border-radius:12px; padding:18px;">
        <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:12px; margin-bottom:14px;">
          <div>
            <h2 id="radar-table-heading" style="margin:0; font-size:1.2rem; color:#0f172a; font-weight:800;">
              Passed Stocks (${stocks.length})
            </h2>
            <p style="margin:4px 0 0 0; font-size:0.82rem; color:#64748b;">
              Price Reference: ${escapeHtml(lastLabel)} | Sorted by Overall QVT Score
            </p>
          </div>
        </div>

        ${stocks.length === 0 ? `
          <div style="padding:20px; background:#f8fafc; border:1px solid #e2e8f0; border-radius:8px; color:#475569;">
            No stocks passed all 5 quantitative pillars in the latest scan.
          </div>
        ` : `
          <div class="table-responsive-wrapper" style="overflow-x:auto; border:1px solid #e2e8f0; border-radius:8px;">
            <table id="radar-results-table" class="stocks360-data-table" aria-label="Daily 5-Pillar Quantitative Radar Stocks" style="width:100%; border-collapse:collapse; font-size:0.84rem; min-width:1120px;">
              <thead>
                <tr style="background:#f8fafc; border-bottom:1px solid #e2e8f0; color:#475569; font-size:0.74rem; text-transform:uppercase;">
                  <th scope="col" style="padding:10px 10px; text-align:center;">#</th>
                  <th scope="col" style="padding:10px 12px; text-align:left;">Stock Name</th>
                  <th scope="col" style="padding:10px 12px; text-align:right;">CMP (&#8377;)</th>
                  <th scope="col" style="padding:10px 12px; text-align:right;">1D Chg</th>
                  <th scope="col" style="padding:10px 12px; text-align:right;">MCap (&#8377; Cr)</th>
                  <th scope="col" style="padding:10px 12px; text-align:center;">QVT (Q / V / T)</th>
                  <th scope="col" style="padding:10px 12px; text-align:right;">ROE / ROCE</th>
                  <th scope="col" style="padding:10px 12px; text-align:right;">P/E</th>
                  <th scope="col" style="padding:10px 12px; text-align:right;">RSI (14D)</th>
                  <th scope="col" style="padding:10px 12px; text-align:right;">Delivery %</th>
                  <th scope="col" style="padding:10px 12px; text-align:right;">Support (20 / 50 DMA)</th>
                  <th scope="col" style="padding:10px 12px; text-align:right;">1.5x ATR Band</th>
                  <th scope="col" style="padding:10px 12px; text-align:right;">52W High</th>
                  <th scope="col" style="padding:10px 12px; text-align:center;">Notes</th>
                </tr>
              </thead>
              <tbody>
                ${stocks.map((s, idx) => {
                  const bg = idx % 2 === 0 ? "#ffffff" : "#f8fafc";
                  const noteId = `radar-note-${escapeHtml(s.symbol)}`;
                  const roceStr = typeof s.rocePct === "number" ? ` / ${s.rocePct.toFixed(1)}%` : "";
                  const supportStr = s.sma20 ? `Rs ${fmtInr(s.sma20, 1)} / Rs ${fmtInr(s.dma50, 1)}` : `Rs ${fmtInr(s.dma50, 1)}`;
                  const atrStr = s.atrBandRs !== null ? `+- Rs ${fmtInr(s.atrBandRs)}` : "--";
                  const high52Str = s.high52 !== null ? `Rs ${fmtInr(s.high52)}` : "--";
                  return `
                    <tr style="background:${bg}; border-bottom:1px solid #f1f5f9;">
                      <td style="padding:10px 10px; text-align:center; font-weight:700; color:#64748b;">${idx + 1}</td>
                      <th scope="row" style="padding:10px 12px; text-align:left; font-weight:700;">
                        <a href="index.html?symbol=${encodeURIComponent(s.symbol)}" style="color:#1d4ed8; text-decoration:underline;">
                          ${escapeHtml(s.name)}
                        </a>
                        <div style="font-size:0.74rem; color:#64748b; font-weight:500;">
                          ${escapeHtml(s.symbol)} | ${escapeHtml(s.sector)}
                        </div>
                      </th>
                      <td style="padding:10px 12px; text-align:right; font-weight:800; color:#0f172a; white-space:nowrap;">&#8377; ${fmtInr(s.cmp)}</td>
                      <td style="padding:10px 12px; text-align:right; white-space:nowrap;">${fmtSignedPct(s.dayChangePct)}</td>
                      <td style="padding:10px 12px; text-align:right; color:#334155; font-weight:600; white-space:nowrap;">${Number(s.marketCapCr).toLocaleString("en-IN")}</td>
                      <td style="padding:10px 12px; text-align:center; white-space:nowrap;">
                        <strong style="color:#15803d;">${s.qvtOverall}</strong>
                        <span style="font-size:0.74rem; color:#64748b;">(${s.qvtQuality} / ${s.qvtValue} / ${s.qvtTrend})</span>
                      </td>
                      <td style="padding:10px 12px; text-align:right; color:#0f172a; font-weight:600; white-space:nowrap;">${s.roePct.toFixed(1)}%${roceStr}</td>
                      <td style="padding:10px 12px; text-align:right; color:#0f172a; font-weight:600; white-space:nowrap;">${s.pe.toFixed(1)}</td>
                      <td style="padding:10px 12px; text-align:right; color:#334155; font-weight:600; white-space:nowrap;">${s.rsi14.toFixed(1)}</td>
                      <td style="padding:10px 12px; text-align:right; color:#0f172a; font-weight:700; white-space:nowrap;">
                        ${s.deliveryPct.toFixed(1)}%
                        <div style="font-size:0.7rem; color:#64748b; font-weight:500;">20D Avg: ${s.deliveryAvg20d.toFixed(1)}%</div>
                      </td>
                      <td style="padding:10px 12px; text-align:right; color:#334155; font-weight:600; white-space:nowrap;">${escapeHtml(supportStr)}</td>
                      <td style="padding:10px 12px; text-align:right; color:#334155; font-weight:600; white-space:nowrap;">${escapeHtml(atrStr)}</td>
                      <td style="padding:10px 12px; text-align:right; color:#0f172a; font-weight:600; white-space:nowrap;">
                        ${escapeHtml(high52Str)}
                        ${s.dist52WHighPct !== null ? `<div style="font-size:0.7rem; color:#64748b; font-weight:500;">${s.dist52WHighPct}% away</div>` : ""}
                      </td>
                      <td style="padding:10px 12px; text-align:center; white-space:nowrap;">
                        <button type="button" class="radar-note-toggle-btn" data-target="${noteId}" data-stock-name="${escapeHtml(s.name)}" aria-label="View screening notes for ${escapeHtml(s.name)}" aria-expanded="false" aria-controls="${noteId}" style="padding:5px 10px; font-size:0.76rem; font-weight:700; color:#1d4ed8; background:#eff6ff; border:1px solid #bfdbfe; border-radius:6px; cursor:pointer;">
                          View Notes
                        </button>
                      </td>
                    </tr>
                    <tr id="${noteId}" hidden style="background:#f8fafc; border-bottom:1px solid #e2e8f0;">
                      <td colspan="14" style="padding:12px 16px;">
                        <div style="font-size:0.82rem; font-weight:700; color:#0f172a; margin-bottom:6px;">
                          Why ${escapeHtml(s.name)} (${escapeHtml(s.symbol)}) Passed All 5 Pillars
                        </div>
                        <ul style="margin:0; padding-left:18px; font-size:0.82rem; color:#334155; line-height:1.55;">
                          ${(s.whyItPassed || []).map((w) => `<li>${escapeHtml(w)}</li>`).join("")}
                        </ul>
                      </td>
                    </tr>
                  `;
                }).join("")}
              </tbody>
            </table>
          </div>
        `}
      </section>
    `;

    const rulesBtn = document.getElementById("radar-toggle-rules-btn");
    const rulesList = document.getElementById("radar-rules-list");
    if (rulesBtn && rulesList) {
      rulesBtn.addEventListener("click", () => {
        const nextExpanded = rulesBtn.getAttribute("aria-expanded") !== "true";
        rulesBtn.setAttribute("aria-expanded", nextExpanded ? "true" : "false");
        rulesBtn.textContent = nextExpanded ? "Hide Screening Rules" : "View Screening Rules";
        rulesList.hidden = !nextExpanded;
      });
    }

    rootEl.querySelectorAll(".radar-note-toggle-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        const targetId = btn.getAttribute("data-target");
        const stockName = btn.getAttribute("data-stock-name") || "this stock";
        const row = targetId ? document.getElementById(targetId) : null;
        if (!row) return;
        const nextExpanded = btn.getAttribute("aria-expanded") !== "true";
        btn.setAttribute("aria-expanded", nextExpanded ? "true" : "false");
        btn.setAttribute("aria-label", `${nextExpanded ? "Hide" : "View"} screening notes for ${stockName}`);
        btn.textContent = nextExpanded ? "Hide Notes" : "View Notes";
        row.hidden = !nextExpanded;
      });
    });

    if (srEl) {
      srEl.textContent = `Loaded Daily Quantitative Radar with ${stocks.length} stocks passing all 5 pillars.`;
    }
  }

  fetch(`data/daily-radar.json?t=${Date.now()}`, { cache: "no-store" })
    .then((res) => {
      if (!res.ok) throw new Error("Failed to load Quantitative Radar data");
      return res.json();
    })
    .then(renderPage)
    .catch(() => {
      rootEl.innerHTML = `<div style="padding:20px; background:#fef2f2; border:1px solid #fecaca; border-radius:10px; color:#991b1b;">Unable to load Daily Quantitative Radar right now. Please refresh and try again.</div>`;
    });
})();
