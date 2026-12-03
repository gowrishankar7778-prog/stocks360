(function () {
  "use strict";

  const rootEl = document.getElementById("super-investors-root");
  if (!rootEl) return;

  function escapeHtml(str) {
    return String(str || "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function fmtInr(val) {
    if (typeof val !== "number" || !Number.isFinite(val)) return "--";
    return val.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  }

  function fmtInt(val) {
    if (typeof val !== "number" || !Number.isFinite(val)) return "--";
    return val.toLocaleString("en-IN");
  }

  function fmtQoqBadge(h) {
    const q = h && typeof h.qoqChange === "number" ? h.qoqChange : null;
    if (q !== null) {
      const color = q > 0 ? "#15803d" : (q < 0 ? "#b91c1c" : "#64748b");
      const sign = q > 0 ? "+" : "";
      return `<span style="color:${color}; font-weight:700;">${sign}${q.toFixed(2)}%</span>`;
    }
    if (h && h.activeInLatest) {
      return `<span style="display:inline-block; padding:1px 6px; border-radius:4px; background:#eff6ff; color:#1d4ed8; font-size:0.74rem; font-weight:700;">New</span>`;
    }
    return `<span style="display:inline-block; padding:1px 6px; border-radius:4px; background:#fef3c7; color:#92400e; font-size:0.74rem; font-weight:700;">&lt;1%</span>`;
  }

  let dataset = null;
  let activeInvestorId = null;
  let searchQuery = "";

  function getInvestorFromUrl() {
    try {
      const params = new URLSearchParams(window.location.search);
      return params.get("investor") || "";
    } catch (_) {
      return "";
    }
  }

  function setInvestorInUrl(id) {
    try {
      const url = new URL(window.location.href);
      if (id) url.searchParams.set("investor", id);
      else url.searchParams.delete("investor");
      window.history.replaceState({}, "", url.toString());
    } catch (_) {}
  }

  function renderInvestorPortfolio(inv) {
    if (!inv) return "";
    const holdings = Array.isArray(inv.holdings) ? inv.holdings : [];
    const eodText = dataset && dataset.latestEodLabel ? ` (${dataset.latestEodLabel})` : "";

    return `
      <section id="super-investor-detail" aria-labelledby="investor-detail-heading" style="margin-top:20px; background:#ffffff; border:1px solid #e2e8f0; border-radius:12px; padding:18px;">
        <div style="display:flex; justify-content:space-between; align-items:flex-start; flex-wrap:wrap; gap:12px; margin-bottom:14px; padding-bottom:12px; border-bottom:1px solid #e2e8f0;">
          <div>
            <h2 id="investor-detail-heading" tabindex="-1" style="margin:0; font-size:1.3rem; color:#0f172a; font-weight:800;">
              ${escapeHtml(inv.name)}
            </h2>
            <p style="margin:4px 0 0 0; font-size:0.86rem; color:#475569;">
              ${escapeHtml(inv.tag)} &middot; ${inv.activeCount} active &ge;1% holdings &middot; Est. Value: <strong>&#8377; ${fmtInr(inv.totalEstValueCr)} Cr</strong>
            </p>
          </div>
          <div style="font-size:0.78rem; color:#64748b; font-weight:600; text-align:right;">
            <div>Filing Quarter: ${escapeHtml(dataset.latestFilingQuarter || "Latest")}</div>
            <div>Last EOD CMP${escapeHtml(eodText)}</div>
          </div>
        </div>

        <div class="table-responsive-wrapper" tabindex="0" role="region" aria-label="${escapeHtml(inv.name)} disclosed portfolio holdings" style="overflow-x:auto; border:1px solid #e2e8f0; border-radius:8px;">
          <table class="stocks360-data-table" style="width:100%; border-collapse:collapse; font-size:0.86rem; min-width:760px;">
            <thead>
              <tr style="background:#f8fafc; border-bottom:1px solid #e2e8f0; color:#475569; font-size:0.75rem; text-transform:uppercase;">
                <th scope="col" style="padding:10px 12px; text-align:left;">Stock Name</th>
                <th scope="col" style="padding:10px 12px; text-align:right;">Latest Stake %</th>
                <th scope="col" style="padding:10px 12px; text-align:right;">QoQ Change</th>
                <th scope="col" style="padding:10px 12px; text-align:right;">Approx. Shares</th>
                <th scope="col" style="padding:10px 12px; text-align:right;">Est. Value (&#8377; Cr)</th>
                <th scope="col" style="padding:10px 12px; text-align:right;">Last EOD CMP (&#8377;)</th>
                <th scope="col" style="padding:10px 12px; text-align:center;">10Q History</th>
              </tr>
            </thead>
            <tbody>
              ${holdings.map((h, idx) => {
                const bg = idx % 2 === 0 ? "#ffffff" : "#f8fafc";
                const rowId = `si-10q-${escapeHtml(inv.id)}-${escapeHtml(h.symbol)}`;
                const qs = Array.isArray(h.quarters) ? h.quarters : [];
                const hist = Array.isArray(h.history) ? h.history : [];
                return `
                  <tr style="background:${bg}; border-bottom:1px solid #f1f5f9;">
                    <td style="padding:10px 12px; font-weight:700;">
                      <a href="index.html?symbol=${encodeURIComponent(h.symbol)}" style="color:#1d4ed8; text-decoration:underline;">
                        ${escapeHtml(h.name)}
                      </a>
                      <div style="font-size:0.74rem; color:#64748b; font-weight:500;">${escapeHtml(h.symbol)} &middot; ${escapeHtml(h.sector)}</div>
                    </td>
                    <td style="padding:10px 12px; text-align:right; font-weight:800; color:#0f172a; white-space:nowrap;">
                      ${typeof h.latestStakePct === "number" ? `${h.latestStakePct.toFixed(2)}%` : "--"}
                      ${!h.activeInLatest && h.asOfQuarter ? `<div style="font-size:0.7rem; color:#64748b; font-weight:500;">Last &ge;1%: ${escapeHtml(h.asOfQuarter)}</div>` : ""}
                    </td>
                    <td style="padding:10px 12px; text-align:right; white-space:nowrap;">${fmtQoqBadge(h)}</td>
                    <td style="padding:10px 12px; text-align:right; color:#334155; font-weight:600; white-space:nowrap;">${fmtInt(h.approxShares)}</td>
                    <td style="padding:10px 12px; text-align:right; color:#0f172a; font-weight:700; white-space:nowrap;">${h.estValueCr !== null ? `&#8377; ${fmtInr(h.estValueCr)}` : "--"}</td>
                    <td style="padding:10px 12px; text-align:right; color:#0f172a; font-weight:700; white-space:nowrap;">${h.cmp !== null ? `&#8377; ${fmtInr(h.cmp)}` : "--"}</td>
                    <td style="padding:10px 12px; text-align:center; white-space:nowrap;">
                      <button type="button" class="si-10q-toggle-btn" data-target="${rowId}" aria-expanded="false" aria-controls="${rowId}" style="padding:5px 10px; font-size:0.76rem; font-weight:700; color:#1d4ed8; background:#eff6ff; border:1px solid #bfdbfe; border-radius:6px; cursor:pointer;">
                        View 10Q
                      </button>
                    </td>
                  </tr>
                  <tr id="${rowId}" hidden style="background:#f8fafc; border-bottom:1px solid #e2e8f0;">
                    <td colspan="7" style="padding:12px 14px;">
                      <div style="font-size:0.78rem; font-weight:700; color:#334155; margin-bottom:8px;">
                        Rolling ${qs.length}-Quarter Stake History &mdash; ${escapeHtml(h.name)} (${escapeHtml(h.symbol)})
                      </div>
                      <div style="overflow-x:auto;">
                        <table style="width:100%; border-collapse:collapse; font-size:0.8rem; background:#ffffff; border:1px solid #e2e8f0; border-radius:6px;">
                          <thead>
                            <tr style="background:#f1f5f9;">
                              ${qs.map((q) => `<th scope="col" style="padding:6px 10px; text-align:right; color:#475569; font-weight:700; white-space:nowrap;">${escapeHtml(q)}</th>`).join("")}
                            </tr>
                          </thead>
                          <tbody>
                            <tr>
                              ${hist.map((val) => `<td style="padding:7px 10px; text-align:right; font-weight:700; color:${val !== null && val >= 1 ? "#0f172a" : "#94a3b8"}; white-space:nowrap;">${val !== null ? `${val.toFixed(2)}%` : "&lt;1% / --"}</td>`).join("")}
                            </tr>
                          </tbody>
                        </table>
                      </div>
                    </td>
                  </tr>
                `;
              }).join("")}
            </tbody>
          </table>
        </div>
      </section>
    `;
  }

  function renderPage() {
    if (!dataset || !Array.isArray(dataset.investors)) return;

    const q = searchQuery.trim().toLowerCase();
    const filtered = dataset.investors.filter((inv) => {
      if (!q) return true;
      if (inv.name.toLowerCase().includes(q) || (inv.tag && inv.tag.toLowerCase().includes(q))) return true;
      return Array.isArray(inv.holdings) && inv.holdings.some((h) => h.name.toLowerCase().includes(q) || h.symbol.toLowerCase().includes(q));
    });

    const activeInv = dataset.investors.find((i) => i.id === activeInvestorId) || filtered[0] || dataset.investors[0] || null;
    if (activeInv) activeInvestorId = activeInv.id;

    rootEl.innerHTML = `
      <div role="note" style="margin-bottom:16px; padding:12px 16px; background:#fffbeb; border:1px solid #fde68a; border-radius:10px; color:#78350f; font-size:0.85rem; line-height:1.55;">
        <strong>1% Disclosure Disclaimer:</strong> ${escapeHtml(dataset.disclaimer)}
      </div>

      <div style="background:#ffffff; border:1px solid #e2e8f0; border-radius:12px; padding:16px;">
        <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:10px; margin-bottom:14px;">
          <h2 style="margin:0; font-size:1.08rem; font-weight:800; color:#0f172a;">
            Select a Super Investor (${filtered.length})
          </h2>
          <input type="search" id="super-investor-filter" value="${escapeHtml(searchQuery)}" placeholder="Filter investor or stock (e.g. Kedia, Titan)..." aria-label="Filter super investors or stocks" style="padding:8px 12px; border:1px solid #cbd5e1; border-radius:8px; font-size:0.86rem; min-width:250px;">
        </div>

        <nav aria-label="Super Investors Directory" style="display:grid; grid-template-columns:repeat(auto-fit, minmax(220px, 1fr)); gap:10px;">
          ${filtered.map((inv) => {
            const isSelected = activeInv && inv.id === activeInv.id;
            return `
              <a href="?investor=${encodeURIComponent(inv.id)}" class="si-investor-link" data-investor-id="${escapeHtml(inv.id)}" ${isSelected ? 'aria-current="true"' : ""} style="display:block; padding:11px 14px; border-radius:10px; border:1px solid ${isSelected ? "#2563eb" : "#e2e8f0"}; background:${isSelected ? "#eff6ff" : "#f8fafc"}; text-decoration:none; color:#0f172a;">
                <div style="font-weight:800; font-size:0.94rem; color:${isSelected ? "#1d4ed8" : "#0f172a"};">${escapeHtml(inv.name)}</div>
                <div style="font-size:0.76rem; color:#475569; margin-top:2px;">${inv.activeCount} stocks &ge;1% &middot; &#8377; ${fmtInr(inv.totalEstValueCr)} Cr</div>
              </a>
            `;
          }).join("")}
        </nav>
      </div>

      ${renderInvestorPortfolio(activeInv)}
    `;

    const filterInput = document.getElementById("super-investor-filter");
    if (filterInput) {
      filterInput.addEventListener("input", (e) => {
        searchQuery = e.target.value || "";
        renderPage();
        const nextInput = document.getElementById("super-investor-filter");
        if (nextInput) {
          nextInput.focus();
          nextInput.setSelectionRange(nextInput.value.length, nextInput.value.length);
        }
      });
    }

    rootEl.querySelectorAll(".si-investor-link").forEach((link) => {
      link.addEventListener("click", (e) => {
        e.preventDefault();
        const id = link.getAttribute("data-investor-id");
        if (!id) return;
        activeInvestorId = id;
        setInvestorInUrl(id);
        renderPage();
        const heading = document.getElementById("investor-detail-heading");
        if (heading) heading.focus();
      });
    });

    rootEl.querySelectorAll(".si-10q-toggle-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        const targetId = btn.getAttribute("data-target");
        const row = targetId ? document.getElementById(targetId) : null;
        if (!row) return;
        const expanded = btn.getAttribute("aria-expanded") === "true";
        btn.setAttribute("aria-expanded", expanded ? "false" : "true");
        btn.textContent = expanded ? "View 10Q" : "Hide 10Q";
        row.hidden = expanded;
      });
    });
  }

  fetch("data/superstar-portfolios.json?v=100")
    .then((res) => {
      if (!res.ok) throw new Error("Failed to load Super Investors data");
      return res.json();
    })
    .then((data) => {
      dataset = data;
      const urlId = getInvestorFromUrl();
      if (urlId) activeInvestorId = urlId;
      renderPage();
    })
    .catch(() => {
      rootEl.innerHTML = `<div style="padding:20px; background:#fef2f2; border:1px solid #fecaca; border-radius:10px; color:#991b1b;">Unable to load Super Investors portfolios right now. Please refresh and try again.</div>`;
    });
})();
