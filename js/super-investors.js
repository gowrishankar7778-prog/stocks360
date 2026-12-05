(function () {
  "use strict";

  const rootEl = document.getElementById("super-investors-root");
  if (!rootEl) return;

  const INITIAL_VISIBLE_COUNT = 8;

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
    if (h && h.activeInLatest && h.isNewEntry) {
      return `<span style="display:inline-block; padding:1px 6px; border-radius:4px; background:#eff6ff; color:#1d4ed8; font-size:0.74rem; font-weight:700;">New</span>`;
    }
    if (h && h.activeInLatest) {
      return `<span style="color:#64748b; font-weight:600;" title="Prior quarter shareholding history unavailable" aria-label="Prior quarter history unavailable">--</span>`;
    }
    return `<span style="display:inline-block; padding:1px 6px; border-radius:4px; background:#fef3c7; color:#92400e; font-size:0.74rem; font-weight:700;">&lt;1%</span>`;
  }

  let dataset = null;
  let activeInvestorId = null;
  let showAllInvestors = false;
  let currentMatches = [];
  let highlightedIndex = -1;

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
              ${inv.activeCount} active &ge;1% holdings &middot; Est. Value: <strong>&#8377; ${fmtInr(inv.totalEstValueCr)} Cr</strong>
            </p>
          </div>
          <div style="font-size:0.78rem; color:#64748b; font-weight:600; text-align:right;">
            <div>Filing Quarter: ${escapeHtml(dataset.latestFilingQuarter || "Latest")}</div>
            <div>Price Reference: ${escapeHtml(dataset.latestEodLabel || "Last Trading Day")}</div>
          </div>
        </div>

        <div class="table-responsive-wrapper" style="overflow-x:auto; border:1px solid #e2e8f0; border-radius:8px;">
          <table class="stocks360-data-table" aria-label="${escapeHtml(inv.name)} disclosed equity holdings" style="width:100%; border-collapse:collapse; font-size:0.86rem; min-width:760px;">
            <thead>
              <tr style="background:#f8fafc; border-bottom:1px solid #e2e8f0; color:#475569; font-size:0.75rem; text-transform:uppercase;">
                <th scope="col" style="padding:10px 12px; text-align:left;">Stock Name</th>
                <th scope="col" style="padding:10px 12px; text-align:right;">Latest Stake %</th>
                <th scope="col" style="padding:10px 12px; text-align:right;">QoQ Change</th>
                <th scope="col" style="padding:10px 12px; text-align:right;">Approx. Shares</th>
                <th scope="col" style="padding:10px 12px; text-align:right;">Est. Value (&#8377; Cr)</th>
                <th scope="col" style="padding:10px 12px; text-align:right;">Last Trading Day CMP (&#8377;)</th>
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
                      <div style="font-size:0.74rem; color:#64748b; font-weight:500;">${escapeHtml(h.symbol)}</div>
                    </td>
                    <td style="padding:10px 12px; text-align:right; font-weight:800; color:#0f172a; white-space:nowrap;">
                      ${h.activeInLatest && typeof h.latestStakePct === "number"
                        ? `${h.latestStakePct.toFixed(2)}%`
                        : "&lt; 1%"}
                      ${!h.activeInLatest && h.asOfQuarter
                        ? `<div style="font-size:0.7rem; color:#64748b; font-weight:500;">Last &ge;1%: ${escapeHtml(h.asOfQuarter)}${typeof h.lastDisclosedPct === "number" ? ` (${h.lastDisclosedPct.toFixed(2)}%)` : ""}</div>`
                        : ""}
                    </td>
                    <td style="padding:10px 12px; text-align:right; white-space:nowrap;">${fmtQoqBadge(h)}</td>
                    <td style="padding:10px 12px; text-align:right; color:#334155; font-weight:600; white-space:nowrap;">${fmtInt(h.approxShares)}</td>
                    <td style="padding:10px 12px; text-align:right; color:#0f172a; font-weight:700; white-space:nowrap;">${h.estValueCr !== null ? `&#8377; ${fmtInr(h.estValueCr)}` : "--"}</td>
                    <td style="padding:10px 12px; text-align:right; color:#0f172a; font-weight:700; white-space:nowrap;">${h.cmp !== null ? `&#8377; ${fmtInr(h.cmp)}` : "--"}</td>
                    <td style="padding:10px 12px; text-align:center; white-space:nowrap;">
                      <button type="button" class="si-10q-toggle-btn" data-target="${rowId}" data-stock-name="${escapeHtml(h.name)}" aria-label="View 10-quarter history for ${escapeHtml(h.name)}" aria-expanded="false" aria-controls="${rowId}" style="padding:5px 10px; font-size:0.76rem; font-weight:700; color:#1d4ed8; background:#eff6ff; border:1px solid #bfdbfe; border-radius:6px; cursor:pointer;">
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
                        <table aria-label="Rolling ${qs.length}-Quarter Stake History for ${escapeHtml(h.name)} (${escapeHtml(h.symbol)})" style="width:100%; border-collapse:collapse; font-size:0.8rem; background:#ffffff; border:1px solid #e2e8f0; border-radius:6px;">
                          <thead>
                            <tr style="background:#f1f5f9;">
                              ${qs.map((q) => `<th scope="col" style="padding:6px 10px; text-align:right; color:#475569; font-weight:700; white-space:nowrap;">${escapeHtml(q)}</th>`).join("")}
                            </tr>
                          </thead>
                          <tbody>
                            <tr>
                              ${hist.map((val) => `<td style="padding:7px 10px; text-align:right; font-weight:700; color:${val !== null && val >= 1 ? "#0f172a" : "#94a3b8"}; white-space:nowrap;">${val !== null ? `${val.toFixed(2)}%` : "--"}</td>`).join("")}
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
        <p style="margin:10px 0 0 0; font-size:0.76rem; color:#64748b;">
          Note: Est. Value and Approx. Shares are derived from the latest disclosed &ge;1% shareholding percentage multiplied by current Market Cap and Last Trading Day CMP. Holdings that dropped below 1% show &lt; 1% with no estimated rupee value.
        </p>
      </section>
    `;
  }

  function renderDirectorySection() {
    const dirEl = document.getElementById("si-directory-container");
    if (!dirEl || !dataset || !Array.isArray(dataset.investors)) return;

    const all = dataset.investors;
    const visibleList = showAllInvestors ? all : all.slice(0, INITIAL_VISIBLE_COUNT);
    const hasMore = all.length > INITIAL_VISIBLE_COUNT;

    dirEl.innerHTML = `
      <nav aria-label="Super Investors Directory" style="display:grid; grid-template-columns:repeat(auto-fit, minmax(220px, 1fr)); gap:10px;">
        ${visibleList.map((inv) => {
          const isSelected = activeInvestorId === inv.id;
          return `
            <a href="?investor=${encodeURIComponent(inv.id)}" class="si-investor-link" data-investor-id="${escapeHtml(inv.id)}" ${isSelected ? 'aria-current="true"' : ""} style="display:block; padding:11px 14px; border-radius:10px; border:1px solid ${isSelected ? "#2563eb" : "#e2e8f0"}; background:${isSelected ? "#eff6ff" : "#f8fafc"}; text-decoration:none; font-weight:800; font-size:0.94rem; color:${isSelected ? "#1d4ed8" : "#0f172a"};">
              ${escapeHtml(inv.name)}
            </a>
          `;
        }).join("")}
      </nav>
      ${hasMore ? `
        <div style="margin-top:14px;">
          <button type="button" id="btn-toggle-all-investors" aria-expanded="${showAllInvestors ? "true" : "false"}" style="padding:8px 16px; border-radius:8px; border:1px solid #cbd5e1; background:#ffffff; color:#0f172a; font-weight:700; font-size:0.86rem; cursor:pointer;">
            ${showAllInvestors ? "Show Fewer Investors" : "Show All Super Investors"}
          </button>
        </div>
      ` : ""}
    `;

    dirEl.querySelectorAll(".si-investor-link").forEach((link) => {
      link.addEventListener("click", (e) => {
        e.preventDefault();
        const id = link.getAttribute("data-investor-id");
        if (id) selectInvestor(id, true);
      });
    });

    const toggleBtn = document.getElementById("btn-toggle-all-investors");
    if (toggleBtn) {
      toggleBtn.addEventListener("click", () => {
        showAllInvestors = !showAllInvestors;
        renderDirectorySection();
        const newToggleBtn = document.getElementById("btn-toggle-all-investors");
        if (newToggleBtn) newToggleBtn.focus();
        const srEl = document.getElementById("super-investor-sr-status");
        if (srEl) {
          srEl.textContent = showAllInvestors
            ? `Showing all ${all.length} Super Investors.`
            : `Showing top ${Math.min(INITIAL_VISIBLE_COUNT, all.length)} Super Investors.`;
        }
      });
    }
  }

  function renderPortfolioSection(focusHeading) {
    const portEl = document.getElementById("si-portfolio-container");
    if (!portEl || !dataset || !Array.isArray(dataset.investors)) return;
    const activeInv = activeInvestorId
      ? (dataset.investors.find((i) => i.id === activeInvestorId) || null)
      : null;

    portEl.innerHTML = activeInv ? renderInvestorPortfolio(activeInv) : "";

    portEl.querySelectorAll(".si-10q-toggle-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        const targetId = btn.getAttribute("data-target");
        const stockName = btn.getAttribute("data-stock-name") || "this stock";
        const row = targetId ? document.getElementById(targetId) : null;
        if (!row) return;
        const expanded = btn.getAttribute("aria-expanded") === "true";
        const nextExpanded = !expanded;
        btn.setAttribute("aria-expanded", nextExpanded ? "true" : "false");
        btn.setAttribute("aria-label", `${nextExpanded ? "Hide" : "View"} 10-quarter history for ${stockName}`);
        btn.textContent = nextExpanded ? "Hide 10Q" : "View 10Q";
        row.hidden = !nextExpanded;
      });
    });

    if (focusHeading) {
      const heading = document.getElementById("investor-detail-heading");
      if (heading) heading.focus();
    }
  }

  function selectInvestor(id, focusHeading) {
    activeInvestorId = id;
    setInvestorInUrl(id);
    renderDirectorySection();
    renderPortfolioSection(focusHeading);
    const srEl = document.getElementById("super-investor-sr-status");
    const inv = dataset && Array.isArray(dataset.investors) ? dataset.investors.find((i) => i.id === id) : null;
    if (srEl && inv) {
      srEl.textContent = `Loaded ${inv.name} portfolio with ${inv.activeCount} active holdings.`;
    }
  }

  function findInvestorMatches(query) {
    if (!dataset || !Array.isArray(dataset.investors)) return [];
    const q = String(query || "").trim().toLowerCase();
    if (!q) return [];
    const starts = [];
    const contains = [];
    for (const inv of dataset.investors) {
      const nameLower = inv.name.toLowerCase();
      if (nameLower.startsWith(q)) {
        starts.push(inv);
      } else if (nameLower.includes(q)) {
        contains.push(inv);
      } else if (Array.isArray(inv.holdings) && inv.holdings.some((h) => h.symbol.toLowerCase().includes(q) || h.name.toLowerCase().includes(q))) {
        contains.push(inv);
      }
    }
    return starts.concat(contains).slice(0, 10);
  }

  function initShell() {
    rootEl.innerHTML = `
      <div role="note" style="margin-bottom:16px; padding:10px 14px; background:#fffbeb; border:1px solid #fde68a; border-radius:10px; color:#78350f; font-size:0.85rem; line-height:1.5;">
        <strong>Note:</strong> Holdings shown are from official quarterly exchange filings for shareholders holding 1% or more equity (stakes below 1% are not disclosed). Educational use only.
      </div>

      <section aria-labelledby="browse-investors-heading" style="background:#ffffff; border:1px solid #e2e8f0; border-radius:12px; padding:16px;">
        <h2 id="browse-investors-heading" style="margin:0 0 12px 0; font-size:1.05rem; color:#0f172a; font-weight:800;">Browse Super Investors</h2>
        <div style="margin-bottom:16px; position:relative;">
          <label for="super-investor-search" class="search-label" style="display:block; margin-bottom:8px; font-weight:700; color:#0f172a;">
            Search Super Investors
          </label>
          <input
            type="search"
            id="super-investor-search"
            placeholder="Type investor or stock name (e.g. Rekha, Kedia, Titan)..."
            aria-label="Search Super Investors"
            role="combobox"
            aria-autocomplete="list"
            aria-expanded="false"
            aria-controls="super-investor-suggestions"
            aria-activedescendant=""
            autocomplete="off"
            autocorrect="off"
            spellcheck="false"
            style="width:100%; padding:11px 14px; border:1px solid #cbd5e1; border-radius:8px; font-size:0.95rem;"
          >
          <ul id="super-investor-suggestions" role="listbox" hidden style="position:absolute; left:0; right:0; top:100%; z-index:40; margin:4px 0 0 0; padding:4px 0; list-style:none; background:#ffffff; border:1px solid #cbd5e1; border-radius:8px; box-shadow:0 8px 24px rgba(15,23,42,0.12); max-height:280px; overflow-y:auto;"></ul>
          <div id="super-investor-sr-status" class="sr-only" aria-live="polite" style="position:absolute; width:1px; height:1px; overflow:hidden; clip:rect(0,0,0,0); white-space:nowrap;"></div>
        </div>

        <div id="si-directory-container"></div>
      </section>

      <div id="si-portfolio-container"></div>
    `;

    const inputEl = document.getElementById("super-investor-search");
    const listEl = document.getElementById("super-investor-suggestions");
    const srEl = document.getElementById("super-investor-sr-status");

    function closeSuggestions() {
      highlightedIndex = -1;
      currentMatches = [];
      listEl.hidden = true;
      listEl.innerHTML = "";
      inputEl.setAttribute("aria-expanded", "false");
      inputEl.setAttribute("aria-activedescendant", "");
    }

    function updateHighlight(nextIdx) {
      const items = listEl.querySelectorAll('[role="option"]');
      if (items.length === 0) return;
      highlightedIndex = ((nextIdx % items.length) + items.length) % items.length;
      items.forEach((el, idx) => {
        const active = idx === highlightedIndex;
        el.setAttribute("aria-selected", active ? "true" : "false");
        el.style.background = active ? "#eff6ff" : "#ffffff";
        el.style.color = active ? "#1d4ed8" : "#0f172a";
      });
      const activeEl = items[highlightedIndex];
      if (activeEl) {
        inputEl.setAttribute("aria-activedescendant", activeEl.id);
        if (typeof activeEl.scrollIntoView === "function") {
          activeEl.scrollIntoView({ block: "nearest" });
        }
        if (srEl) srEl.textContent = activeEl.textContent.trim();
      }
    }

    function openSuggestions(matches) {
      currentMatches = matches;
      highlightedIndex = -1;
      if (!matches || matches.length === 0) {
        closeSuggestions();
        return;
      }
      listEl.innerHTML = matches.map((inv, idx) => `
        <li id="si-opt-${idx}" role="option" aria-selected="false" data-investor-id="${escapeHtml(inv.id)}" style="padding:10px 14px; cursor:pointer; font-weight:700; font-size:0.92rem; color:#0f172a; border-bottom:1px solid #f1f5f9;">
          ${escapeHtml(inv.name)}
        </li>
      `).join("");
      listEl.hidden = false;
      inputEl.setAttribute("aria-expanded", "true");
      if (srEl) srEl.textContent = `${matches.length} investor ${matches.length === 1 ? "match" : "matches"} available. Use Up and Down arrows to select.`;

      listEl.querySelectorAll('[role="option"]').forEach((opt, idx) => {
        const activateOption = (e) => {
          e.preventDefault();
          const id = opt.getAttribute("data-investor-id");
          inputEl.value = currentMatches[idx] ? currentMatches[idx].name : "";
          closeSuggestions();
          if (id) selectInvestor(id, true);
        };
        opt.addEventListener("mousedown", activateOption);
        opt.addEventListener("click", activateOption);
      });
    }

    inputEl.addEventListener("input", () => {
      const val = inputEl.value || "";
      if (!val.trim()) {
        closeSuggestions();
        return;
      }
      openSuggestions(findInvestorMatches(val));
    });

    inputEl.addEventListener("keydown", (e) => {
      if (e.key === "ArrowDown") {
        if (listEl.hidden) {
          const matches = findInvestorMatches(inputEl.value);
          if (matches.length > 0) openSuggestions(matches);
          else return;
        }
        e.preventDefault();
        updateHighlight(highlightedIndex + 1);
      } else if (e.key === "ArrowUp") {
        if (listEl.hidden) return;
        e.preventDefault();
        updateHighlight(highlightedIndex <= 0 ? currentMatches.length - 1 : highlightedIndex - 1);
      } else if (e.key === "Enter") {
        if (!listEl.hidden && currentMatches.length > 0) {
          e.preventDefault();
          const chosen = highlightedIndex >= 0 ? currentMatches[highlightedIndex] : currentMatches[0];
          if (chosen) {
            inputEl.value = chosen.name;
            closeSuggestions();
            selectInvestor(chosen.id, true);
          }
        }
      } else if (e.key === "Escape") {
        if (!listEl.hidden) {
          e.preventDefault();
          closeSuggestions();
        }
      }
    });

    document.addEventListener("click", (e) => {
      if (!inputEl.contains(e.target) && !listEl.contains(e.target)) {
        closeSuggestions();
      }
    });

    renderDirectorySection();
    renderPortfolioSection(false);
  }

  fetch(`data/superstar-portfolios.json?t=${Date.now()}`, { cache: "no-store" })
    .then((res) => {
      if (!res.ok) throw new Error("Failed to load Super Investors data");
      return res.json();
    })
    .then((data) => {
      dataset = data;
      const urlId = getInvestorFromUrl();
      if (urlId) activeInvestorId = urlId;
      initShell();
    })
    .catch(() => {
      rootEl.innerHTML = `<div style="padding:20px; background:#fef2f2; border:1px solid #fecaca; border-radius:10px; color:#991b1b;">Unable to load Super Investors portfolios right now. Please refresh and try again.</div>`;
    });
})();
