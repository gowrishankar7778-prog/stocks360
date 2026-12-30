/**
 * Stocks 360 - Official NSE Bulk & Block Deals Controller (deals.js)
 * Single Combo Box Filter: All | Net Buying | Net Selling | Only Buying | Only Selling
 * Dynamically updates table column headings and calculated rows for each option.
 */

const StocksDeals = (function () {
  const DEALS_URL = `data/market/bulk-block-deals.json?t=${Date.now()}`;
  const INSIDER_URL = `data/market/insider-trading.json?t=${Date.now()}`;
  const DEALS_SUMMARY_API_URL = "https://stocks360-quotes.stocks360-app.workers.dev/api/deals-summary";

  const DEAL_VIEW_OPTIONS = [
    { value: "ALL", label: "All" },
    { value: "NET_BUYING", label: "Net Buying" },
    { value: "NET_SELLING", label: "Net Selling" },
    { value: "ONLY_BUYING", label: "Only Buying" },
    { value: "ONLY_SELLING", label: "Only Selling" }
  ];

  function escapeHtml(str) {
    if (!str) return "";
    return String(str)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function formatNumber(n, digits = 0) {
    const val = Number(n);
    if (!isFinite(val)) return "--";
    return val.toLocaleString("en-IN", {
      minimumFractionDigits: digits,
      maximumFractionDigits: digits
    });
  }

  async function fetchDealsData() {
    try {
      const res = await fetch(DEALS_URL, { cache: "no-store" });
      if (!res.ok) return null;
      return await res.json();
    } catch (_) {
      return null;
    }
  }

  async function fetchInsiderData() {
    try {
      const res = await fetch(INSIDER_URL, { cache: "no-store" });
      if (!res.ok) return null;
      return await res.json();
    } catch (_) {
      return null;
    }
  }

  function computeNetDealsByStock(deals, mode) {
    const byStock = new Map();
    for (const d of deals || []) {
      const k = `${d.date}|${d.symbol}`;
      if (!byStock.has(k)) {
        byStock.set(k, {
          date: d.date,
          symbol: d.symbol,
          companyName: d.companyName,
          buyQty: 0,
          sellQty: 0,
          buyAmt: 0,
          sellAmt: 0
        });
      }
      const g = byStock.get(k);
      const qty = Number(d.quantity) || 0;
      const price = Number(d.price) || 0;
      const amt = price > 0 ? qty * price : ((Number(d.valueCr) || 0) * 10000000);
      if (d.side === "SELL") {
        g.sellQty += qty;
        g.sellAmt += amt;
      } else {
        g.buyQty += qty;
        g.buyAmt += amt;
      }
    }

    const rows = Array.from(byStock.values()).map((g) => {
      const netQty = g.buyQty - g.sellQty;
      const buyValueCr = Number((g.buyAmt / 10000000).toFixed(2));
      const sellValueCr = Number((g.sellAmt / 10000000).toFixed(2));
      const netValueCr = Number((buyValueCr - sellValueCr).toFixed(2));
      return {
        date: g.date,
        symbol: g.symbol,
        companyName: g.companyName,
        buyQty: g.buyQty,
        sellQty: g.sellQty,
        buyValueCr,
        sellValueCr,
        avgBuyPrice: g.buyQty > 0 ? Number((g.buyAmt / g.buyQty).toFixed(2)) : 0,
        avgSellPrice: g.sellQty > 0 ? Number((g.sellAmt / g.sellQty).toFixed(2)) : 0,
        netQty,
        netValueCr
      };
    });

    if (mode === "NET_BUYING") {
      return rows
        .filter((r) => r.netQty > 0 && r.netValueCr > 0)
        .sort((a, b) => b.netValueCr - a.netValueCr);
    }
    if (mode === "NET_SELLING") {
      return rows
        .filter((r) => r.netQty < 0 && r.netValueCr < 0)
        .sort((a, b) => Math.abs(b.netValueCr) - Math.abs(a.netValueCr));
    }
    return rows;
  }

  function renderDealsTableHeaders(mode) {
    const thL = "padding:12px 14px; font-size:0.78rem; text-transform:uppercase; letter-spacing:0.04em; font-weight:700; color:#475569; text-align:left; white-space:nowrap;";
    const thR = "padding:12px 14px; font-size:0.78rem; text-transform:uppercase; letter-spacing:0.04em; font-weight:700; color:#475569; text-align:right; white-space:nowrap;";

    if (mode === "NET_BUYING") {
      return `
        <tr style="background:#f8fafc; border-bottom:1px solid #cbd5e1;">
          <th style="${thL}">Date</th>
          <th style="${thL}">Symbol</th>
          <th style="${thL}">Company Name</th>
          <th style="${thR}">Total Buy Qty</th>
          <th style="${thR}">Total Sell Qty</th>
          <th style="${thR}">Net Buy Qty</th>
          <th style="${thR}">Avg Buy Price (₹)</th>
          <th style="${thR}">Buy Value (₹ Cr)</th>
          <th style="${thR}">Sell Value (₹ Cr)</th>
          <th style="${thR}">Net Buying Value (₹ Cr)</th>
        </tr>
      `;
    }
    if (mode === "NET_SELLING") {
      return `
        <tr style="background:#f8fafc; border-bottom:1px solid #cbd5e1;">
          <th style="${thL}">Date</th>
          <th style="${thL}">Symbol</th>
          <th style="${thL}">Company Name</th>
          <th style="${thR}">Total Sell Qty</th>
          <th style="${thR}">Total Buy Qty</th>
          <th style="${thR}">Net Sell Qty</th>
          <th style="${thR}">Avg Sell Price (₹)</th>
          <th style="${thR}">Sell Value (₹ Cr)</th>
          <th style="${thR}">Buy Value (₹ Cr)</th>
          <th style="${thR}">Net Selling Value (₹ Cr)</th>
        </tr>
      `;
    }
    if (mode === "ONLY_BUYING") {
      return `
        <tr style="background:#f8fafc; border-bottom:1px solid #cbd5e1;">
          <th style="${thL}">Date</th>
          <th style="${thL}">Symbol</th>
          <th style="${thL}">Company Name</th>
          <th style="${thL}">Buyer Name</th>
          <th style="${thL}">Deal Type</th>
          <th style="${thR}">Quantity Bought</th>
          <th style="${thR}">Buy Price (₹)</th>
          <th style="${thR}">Buy Value (₹ Cr)</th>
        </tr>
      `;
    }
    if (mode === "ONLY_SELLING") {
      return `
        <tr style="background:#f8fafc; border-bottom:1px solid #cbd5e1;">
          <th style="${thL}">Date</th>
          <th style="${thL}">Symbol</th>
          <th style="${thL}">Company Name</th>
          <th style="${thL}">Seller Name</th>
          <th style="${thL}">Deal Type</th>
          <th style="${thR}">Quantity Sold</th>
          <th style="${thR}">Sell Price (₹)</th>
          <th style="${thR}">Sell Value (₹ Cr)</th>
        </tr>
      `;
    }
    return `
      <tr style="background:#f8fafc; border-bottom:1px solid #cbd5e1;">
        <th style="${thL}">Date</th>
        <th style="${thL}">Symbol</th>
        <th style="${thL}">Company Name</th>
        <th style="${thL}">Client Name</th>
        <th style="${thL}">Deal Type</th>
        <th style="${thL}">Buy / Sell</th>
        <th style="${thR}">Quantity Traded</th>
        <th style="${thR}">Trade Price (₹)</th>
        <th style="${thR}">Deal Value (₹ Cr)</th>
      </tr>
    `;
  }

  function filterPureSideDeals(deals, targetSide) {
    const sideFlags = new Map();
    for (const d of deals || []) {
      const k = `${d.date}|${d.symbol}`;
      if (!sideFlags.has(k)) sideFlags.set(k, { buy: false, sell: false });
      const flags = sideFlags.get(k);
      if (d.side === "SELL") flags.sell = true;
      else if (d.side === "BUY") flags.buy = true;
    }
    return (deals || []).filter((d) => {
      const flags = sideFlags.get(`${d.date}|${d.symbol}`);
      if (!flags) return false;
      return targetSide === "BUY" ? (flags.buy && !flags.sell) : (flags.sell && !flags.buy);
    });
  }

  function buildDealsRowsHtml(deals, mode, maxRows = 500) {
    const td = "padding:11px 14px; font-size:0.88rem; color:#1e293b;";
    const tdNum = "padding:11px 14px; font-size:0.88rem; color:#0f172a; text-align:right; white-space:nowrap; font-variant-numeric:tabular-nums;";

    if (mode === "NET_BUYING" || mode === "NET_SELLING") {
      const netRows = computeNetDealsByStock(deals, mode).slice(0, maxRows);
      if (netRows.length === 0) {
        return `<tr><td colspan="10" style="padding:28px; text-align:center; color:#64748b;">No deals available for this filter.</td></tr>`;
      }
      const isBuy = mode === "NET_BUYING";
      const netColor = isBuy ? "#15803d" : "#b91c1c";
      const netBg = isBuy ? "#f0fdf4" : "#fef2f2";

      return netRows.map((r, idx) => {
        const bg = idx % 2 === 0 ? "#ffffff" : "#f8fafc";
        const firstQty = isBuy ? r.buyQty : r.sellQty;
        const secondQty = isBuy ? r.sellQty : r.buyQty;
        const avgPrice = isBuy ? r.avgBuyPrice : r.avgSellPrice;
        const firstVal = isBuy ? r.buyValueCr : r.sellValueCr;
        const secondVal = isBuy ? r.sellValueCr : r.buyValueCr;
        const signedQty = `${r.netQty >= 0 ? "+" : "-"}${formatNumber(Math.abs(r.netQty), 0)}`;
        const signedVal = `${r.netValueCr >= 0 ? "+" : "-"}₹ ${formatNumber(Math.abs(r.netValueCr), 2)} Cr`;

        return `
          <tr style="background:${bg}; border-bottom:1px solid #f1f5f9;">
            <td style="${td} color:#64748b; white-space:nowrap;">${escapeHtml(r.date)}</td>
            <td style="${td} white-space:nowrap;">
              <a href="index.html?symbol=${encodeURIComponent(r.symbol)}" style="color:#1d4ed8; font-weight:700; text-decoration:none;">${escapeHtml(r.symbol)}</a>
            </td>
            <td style="${td}">${escapeHtml(r.companyName)}</td>
            <td style="${tdNum} font-weight:600;">${formatNumber(firstQty, 0)}</td>
            <td style="${tdNum}">${formatNumber(secondQty, 0)}</td>
            <td style="${tdNum} font-weight:700; color:${netColor};">${signedQty}</td>
            <td style="${tdNum}">₹ ${formatNumber(avgPrice, 2)}</td>
            <td style="${tdNum}">₹ ${formatNumber(firstVal, 2)}</td>
            <td style="${tdNum}">₹ ${formatNumber(secondVal, 2)}</td>
            <td style="${tdNum} font-weight:800; color:${netColor}; background:${netBg};">${signedVal}</td>
          </tr>
        `;
      }).join("");
    }

    if (mode === "ONLY_BUYING" || mode === "ONLY_SELLING") {
      const targetSide = mode === "ONLY_BUYING" ? "BUY" : "SELL";
      const rows = filterPureSideDeals(deals, targetSide).slice(0, maxRows);
      if (rows.length === 0) {
        return `<tr><td colspan="8" style="padding:28px; text-align:center; color:#64748b;">No deals available for this filter.</td></tr>`;
      }
      const valColor = mode === "ONLY_BUYING" ? "#15803d" : "#b91c1c";
      return rows.map((d, idx) => {
        const bg = idx % 2 === 0 ? "#ffffff" : "#f8fafc";
        return `
          <tr style="background:${bg}; border-bottom:1px solid #f1f5f9;">
            <td style="${td} color:#64748b; white-space:nowrap;">${escapeHtml(d.date)}</td>
            <td style="${td} white-space:nowrap;">
              <a href="index.html?symbol=${encodeURIComponent(d.symbol)}" style="color:#1d4ed8; font-weight:700; text-decoration:none;">${escapeHtml(d.symbol)}</a>
            </td>
            <td style="${td}">${escapeHtml(d.companyName)}</td>
            <td style="${td}">${escapeHtml(d.clientName)}</td>
            <td style="${td} white-space:nowrap;">${escapeHtml(d.dealType || "BULK")}</td>
            <td style="${tdNum} font-weight:600;">${formatNumber(d.quantity, 0)}</td>
            <td style="${tdNum}">₹ ${formatNumber(d.price, 2)}</td>
            <td style="${tdNum} font-weight:700; color:${valColor};">₹ ${formatNumber(d.valueCr, 2)}</td>
          </tr>
        `;
      }).join("");
    }

    // Default: ALL
    const allRows = (deals || []).slice(0, maxRows);
    if (allRows.length === 0) {
      return `<tr><td colspan="9" style="padding:28px; text-align:center; color:#64748b;">No deals available.</td></tr>`;
    }
    return allRows.map((d, idx) => {
      const bg = idx % 2 === 0 ? "#ffffff" : "#f8fafc";
      const isBuy = d.side === "BUY";
      const sideBg = isBuy ? "#dcfce7" : "#fee2e2";
      const sideColor = isBuy ? "#15803d" : "#b91c1c";
      return `
        <tr style="background:${bg}; border-bottom:1px solid #f1f5f9;">
          <td style="${td} color:#64748b; white-space:nowrap;">${escapeHtml(d.date)}</td>
          <td style="${td} white-space:nowrap;">
            <a href="index.html?symbol=${encodeURIComponent(d.symbol)}" style="color:#1d4ed8; font-weight:700; text-decoration:none;">${escapeHtml(d.symbol)}</a>
          </td>
          <td style="${td}">${escapeHtml(d.companyName)}</td>
          <td style="${td}">${escapeHtml(d.clientName)}</td>
          <td style="${td} white-space:nowrap;">${escapeHtml(d.dealType || "BULK")}</td>
          <td style="${td} white-space:nowrap;">
            <span style="display:inline-block; font-size:0.75rem; font-weight:700; padding:3px 9px; border-radius:999px; background:${sideBg}; color:${sideColor};">${escapeHtml(d.side)}</span>
          </td>
          <td style="${tdNum} font-weight:600;">${formatNumber(d.quantity, 0)}</td>
          <td style="${tdNum}">₹ ${formatNumber(d.price, 2)}</td>
          <td style="${tdNum} font-weight:700;">₹ ${formatNumber(d.valueCr, 2)}</td>
        </tr>
      `;
    }).join("");
  }

  function getOptionLabel(mode) {
    const found = DEAL_VIEW_OPTIONS.find((opt) => opt.value === mode);
    return found ? found.label : "All";
  }

  function buildCollapsibleComboHtml(prefix, currentMode) {
    const activeLabel = getOptionLabel(currentMode);
    const labelId = `${prefix}-combo-label`;
    const btnId = `${prefix}-combo-btn`;
    const listId = `${prefix}-combo-listbox`;

    return `
      <div class="deals-combo-wrapper" id="${prefix}-combo-wrapper" style="position:relative; display:inline-block;">
        <button
          type="button"
          id="${btnId}"
          class="deals-combo-btn"
          aria-haspopup="listbox"
          aria-expanded="false"
          aria-controls="${listId}"
          aria-labelledby="${labelId} ${btnId}"
          style="min-width:190px; padding:9px 14px; border:1px solid #2563eb; border-radius:8px; font-weight:700; background:#ffffff; color:#1e3a8a; font-size:0.94rem; cursor:pointer; display:inline-flex; align-items:center; justify-content:space-between; gap:12px;"
        >
          <span id="${prefix}-combo-value-text">${escapeHtml(activeLabel)}</span>
        </button>
        <div
          id="${listId}"
          role="listbox"
          aria-labelledby="${labelId}"
          hidden
          style="position:absolute; top:calc(100% + 4px); left:0; min-width:100%; background:#ffffff; border:1px solid #cbd5e1; border-radius:8px; box-shadow:0 10px 24px rgba(15,23,42,0.14); z-index:200; padding:4px;"
        >
          ${DEAL_VIEW_OPTIONS.map((opt) => {
            const selected = opt.value === currentMode;
            return `
              <button
                type="button"
                role="option"
                id="${prefix}-option-${opt.value}"
                class="deals-combo-option"
                data-value="${opt.value}"
                aria-selected="${selected ? "true" : "false"}"
                style="display:block; width:100%; text-align:left; padding:9px 12px; border:none; border-radius:6px; font-size:0.9rem; font-weight:${selected ? "700" : "600"}; background:${selected ? "#eff6ff" : "#ffffff"}; color:${selected ? "#1d4ed8" : "#1e293b"}; cursor:pointer;"
              >
                ${escapeHtml(opt.label)}
              </button>
            `;
          }).join("")}
        </div>
      </div>
    `;
  }

  function bindCollapsibleCombo(prefix, initialMode, onSelectCallback) {
    let selectedMode = initialMode || "ALL";
    const btn = document.getElementById(`${prefix}-combo-btn`);
    const listbox = document.getElementById(`${prefix}-combo-listbox`);
    const valueTextEl = document.getElementById(`${prefix}-combo-value-text`);
    const wrapper = document.getElementById(`${prefix}-combo-wrapper`);
    if (!btn || !listbox) return null;

    // Guarantee initial collapsed state on mount
    listbox.hidden = true;
    btn.setAttribute("aria-expanded", "false");

    function getOptionEls() {
      const fromDom = typeof listbox.querySelectorAll === "function"
        ? Array.from(listbox.querySelectorAll(".deals-combo-option"))
        : [];
      if (fromDom.length > 0) return fromDom;
      return DEAL_VIEW_OPTIONS
        .map((opt) => document.getElementById(`${prefix}-option-${opt.value}`))
        .filter(Boolean);
    }

    function hasHiddenAttr(el) {
      return Boolean(el.hidden || (typeof el.hasAttribute === "function" && el.hasAttribute("hidden")));
    }

    function openCombo(focusIndex) {
      listbox.hidden = false;
      if (typeof listbox.removeAttribute === "function") listbox.removeAttribute("hidden");
      btn.setAttribute("aria-expanded", "true");
      const opts = getOptionEls();
      const targetIdx = typeof focusIndex === "number"
        ? focusIndex
        : Math.max(0, DEAL_VIEW_OPTIONS.findIndex((o) => o.value === selectedMode));
      const targetOpt = opts[targetIdx] || opts[0];
      if (targetOpt && typeof targetOpt.focus === "function") {
        targetOpt.focus();
      }
    }

    function collapseCombo(restoreFocus) {
      listbox.hidden = true;
      if (typeof listbox.setAttribute === "function") listbox.setAttribute("hidden", "");
      btn.setAttribute("aria-expanded", "false");
      if (restoreFocus && typeof btn.focus === "function") {
        btn.focus();
      }
    }

    function syncOptionStyles() {
      getOptionEls().forEach((optEl, idx) => {
        const val = optEl.getAttribute("data-value") || (DEAL_VIEW_OPTIONS[idx] && DEAL_VIEW_OPTIONS[idx].value);
        const isSel = val === selectedMode;
        optEl.setAttribute("aria-selected", isSel ? "true" : "false");
        if (optEl.style) {
          optEl.style.fontWeight = isSel ? "700" : "600";
          optEl.style.background = isSel ? "#eff6ff" : "#ffffff";
          optEl.style.color = isSel ? "#1d4ed8" : "#1e293b";
        }
      });
    }

    function selectOption(mode, restoreFocus = true) {
      const matched = DEAL_VIEW_OPTIONS.find((o) => o.value === mode);
      if (!matched) return;
      selectedMode = matched.value;
      if (valueTextEl) {
        valueTextEl.textContent = matched.label;
      }
      syncOptionStyles();
      collapseCombo(restoreFocus);
      if (typeof onSelectCallback === "function") {
        onSelectCallback(selectedMode);
      }
    }

    btn.addEventListener("click", function (e) {
      if (e && typeof e.stopPropagation === "function") e.stopPropagation();
      if (hasHiddenAttr(listbox)) {
        openCombo();
      } else {
        collapseCombo(false);
      }
    });

    btn.addEventListener("keydown", function (e) {
      if (e.key === "ArrowDown" || e.key === "Down") {
        e.preventDefault();
        openCombo();
      } else if (e.key === "ArrowUp" || e.key === "Up") {
        e.preventDefault();
        openCombo(DEAL_VIEW_OPTIONS.length - 1);
      } else if ((e.key === "Escape" || e.key === "Esc") && !hasHiddenAttr(listbox)) {
        e.preventDefault();
        collapseCombo(true);
      }
    });

    const optionEls = getOptionEls();
    optionEls.forEach((optEl, idx) => {
      const optVal = optEl.getAttribute("data-value") || (DEAL_VIEW_OPTIONS[idx] && DEAL_VIEW_OPTIONS[idx].value);
      optEl.addEventListener("click", function (e) {
        if (e && typeof e.stopPropagation === "function") e.stopPropagation();
        selectOption(optVal, true);
      });
      optEl.addEventListener("mouseenter", function () {
        if (optEl.style && optVal !== selectedMode) {
          optEl.style.background = "#f8fafc";
        }
      });
      optEl.addEventListener("mouseleave", function () {
        if (optEl.style && optVal !== selectedMode) {
          optEl.style.background = "#ffffff";
        }
      });
      optEl.addEventListener("keydown", function (e) {
        const opts = getOptionEls();
        if (e.key === "ArrowDown" || e.key === "Down") {
          e.preventDefault();
          const next = opts[(idx + 1) % opts.length];
          if (next && typeof next.focus === "function") next.focus();
        } else if (e.key === "ArrowUp" || e.key === "Up") {
          e.preventDefault();
          const prev = opts[(idx - 1 + opts.length) % opts.length];
          if (prev && typeof prev.focus === "function") prev.focus();
        } else if (e.key === "Home") {
          e.preventDefault();
          if (opts[0] && typeof opts[0].focus === "function") opts[0].focus();
        } else if (e.key === "End") {
          e.preventDefault();
          const last = opts[opts.length - 1];
          if (last && typeof last.focus === "function") last.focus();
        } else if (e.key === "Escape" || e.key === "Esc") {
          e.preventDefault();
          if (typeof e.stopPropagation === "function") e.stopPropagation();
          collapseCombo(true);
        } else if (e.key === "Tab") {
          collapseCombo(false);
        }
      });
    });

    document.addEventListener("click", function (e) {
      if (!hasHiddenAttr(listbox)) {
        if (!wrapper || (typeof wrapper.contains === "function" && !wrapper.contains(e.target))) {
          collapseCombo(false);
        }
      }
    });

    return { selectOption, openCombo, collapseCombo };
  }

  const MONTHS_ARR = ["JAN", "FEB", "MAR", "APR", "MAY", "JUN", "JUL", "AUG", "SEP", "OCT", "NOV", "DEC"];

  function nseDateToIso(nseDate) {
    const m = String(nseDate || "").trim().toUpperCase().match(/^(\d{1,2})-([A-Z]{3})-(\d{4})$/);
    if (!m) return "";
    const moIdx = MONTHS_ARR.indexOf(m[2]);
    if (moIdx < 0) return "";
    const dd = m[1].padStart(2, "0");
    const mm = String(moIdx + 1).padStart(2, "0");
    return `${m[3]}-${mm}-${dd}`;
  }

  function isoToNseDate(isoDate) {
    const m = String(isoDate || "").trim().match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (!m) return "";
    const moIdx = parseInt(m[2], 10) - 1;
    if (moIdx < 0 || moIdx > 11) return "";
    return `${m[3]}-${MONTHS_ARR[moIdx]}-${m[1]}`;
  }

  function buildTabPanelSkeleton(opts) {
    const {
      prefix,
      comboLabel,
      dateLabel,
      dateAriaLabel,
      tableRegionLabel,
      tableId,
      headId,
      bodyId,
      metaId,
      datePickerId,
      latestBtnId,
      allDatesBtnId,
      latestNseDate,
      minIsoDate,
      maxIsoDate,
      mode
    } = opts;

    return `
      <div style="margin-bottom:16px; display:flex; align-items:flex-start; justify-content:space-between; flex-wrap:wrap; gap:12px;">
        <div style="display:flex; flex-direction:column; gap:10px;">
          <div style="display:flex; align-items:center; gap:10px;">
            <span id="${prefix}-combo-label" style="font-size:0.9rem; font-weight:700; color:#334155; min-width:88px;">${escapeHtml(comboLabel)}</span>
            ${buildCollapsibleComboHtml(prefix, mode)}
          </div>
          <div style="display:flex; align-items:center; gap:10px; flex-wrap:wrap;">
            <label for="${datePickerId}" style="font-size:0.9rem; font-weight:700; color:#334155; min-width:88px;">${escapeHtml(dateLabel)}</label>
            <input
              type="date"
              id="${datePickerId}"
              value="${escapeHtml(maxIsoDate)}"
              ${minIsoDate ? `min="${escapeHtml(minIsoDate)}"` : ""}
              ${maxIsoDate ? `max="${escapeHtml(maxIsoDate)}"` : ""}
              aria-label="${escapeHtml(dateAriaLabel)}"
              style="padding:7px 12px; border:1px solid #cbd5e1; border-radius:8px; font-weight:600; color:#0f172a; background:#ffffff; font-size:0.9rem; cursor:pointer;"
            />
            <button type="button" id="${latestBtnId}" style="padding:7px 12px; border-radius:8px; border:1px solid #2563eb; background:#eff6ff; color:#1d4ed8; font-size:0.82rem; font-weight:700; cursor:pointer;">
              Latest (${escapeHtml(latestNseDate)})
            </button>
            <button type="button" id="${allDatesBtnId}" style="padding:7px 12px; border-radius:8px; border:1px solid #cbd5e1; background:#ffffff; color:#334155; font-size:0.82rem; font-weight:600; cursor:pointer;">
              All Stored Dates
            </button>
          </div>
        </div>
        <span id="${metaId}" style="font-size:0.84rem; color:#64748b; font-weight:600;"></span>
      </div>

      <div style="background:#ffffff; border:1px solid #e2e8f0; border-radius:12px; overflow:hidden; box-shadow:0 1px 3px rgba(15,23,42,0.04);">
        <div class="table-responsive-wrapper" style="overflow-x:auto;">
          <table id="${tableId}" class="stocks360-data-table" style="width:100%; border-collapse:collapse; font-size:0.88rem; min-width:860px;">
            <thead id="${headId}"></thead>
            <tbody id="${bodyId}"></tbody>
          </table>
        </div>
      </div>
    `;
  }

  function wireTabPanelController(opts, payload) {
    const {
      prefix,
      unitLabel,
      headId,
      bodyId,
      metaId,
      datePickerId,
      latestBtnId,
      allDatesBtnId,
      latestNseDate,
      maxIsoDate
    } = opts;

    let mode = "ALL";
    let selectedDate = latestNseDate;

    const datePickerEl = document.getElementById(datePickerId);
    const latestBtnEl = document.getElementById(latestBtnId);
    const allDatesBtnEl = document.getElementById(allDatesBtnId);

    function syncDateButtonStyles() {
      const isAll = selectedDate === "ALL_DATES";
      const isLatest = selectedDate === latestNseDate;
      if (latestBtnEl && latestBtnEl.style) {
        latestBtnEl.style.background = isLatest ? "#eff6ff" : "#ffffff";
        latestBtnEl.style.borderColor = isLatest ? "#2563eb" : "#cbd5e1";
        latestBtnEl.style.color = isLatest ? "#1d4ed8" : "#334155";
      }
      if (allDatesBtnEl && allDatesBtnEl.style) {
        allDatesBtnEl.style.background = isAll ? "#eff6ff" : "#ffffff";
        allDatesBtnEl.style.borderColor = isAll ? "#2563eb" : "#cbd5e1";
        allDatesBtnEl.style.color = isAll ? "#1d4ed8" : "#334155";
      }
    }

    function updateTable() {
      const thead = document.getElementById(headId);
      const tbody = document.getElementById(bodyId);
      const meta = document.getElementById(metaId);

      const activeDeals = selectedDate === "ALL_DATES"
        ? payload.deals
        : payload.deals.filter((d) => d.date === selectedDate);

      if (thead) thead.innerHTML = renderDealsTableHeaders(mode);
      if (tbody) tbody.innerHTML = buildDealsRowsHtml(activeDeals, mode, 500);
      if (meta) {
        meta.textContent = selectedDate === "ALL_DATES"
          ? `All Historical Dates (${activeDeals.length} ${unitLabel})`
          : `${selectedDate} (${activeDeals.length} ${unitLabel})`;
      }
      syncDateButtonStyles();
    }

    if (datePickerEl) {
      datePickerEl.addEventListener("change", function () {
        const pickedNse = isoToNseDate(datePickerEl.value);
        if (pickedNse) {
          selectedDate = pickedNse;
          updateTable();
        }
      });
    }
    if (latestBtnEl) {
      latestBtnEl.addEventListener("click", function () {
        selectedDate = latestNseDate;
        if (datePickerEl) datePickerEl.value = maxIsoDate;
        updateTable();
      });
    }
    if (allDatesBtnEl) {
      allDatesBtnEl.addEventListener("click", function () {
        selectedDate = "ALL_DATES";
        updateTable();
      });
    }

    bindCollapsibleCombo(prefix, mode, function (nextMode) {
      mode = nextMode;
      updateTable();
    });

    updateTable();
  }

  let dealsJsPdfPromise = null;
  function loadJsPdfForDeals() {
    if (window.jspdf && typeof window.jspdf.jsPDF === "function") {
      return Promise.resolve(window.jspdf.jsPDF);
    }
    if (dealsJsPdfPromise) return dealsJsPdfPromise;
    dealsJsPdfPromise = new Promise((resolve, reject) => {
      const script = document.createElement("script");
      script.src = "https://cdnjs.cloudflare.com/ajax/libs/jspdf/2.5.1/jspdf.umd.min.js";
      script.async = true;
      script.onload = () => {
        if (window.jspdf && typeof window.jspdf.jsPDF === "function") {
          resolve(window.jspdf.jsPDF);
        } else {
          dealsJsPdfPromise = null;
          reject(new Error("PDF library failed to initialize"));
        }
      };
      script.onerror = () => {
        dealsJsPdfPromise = null;
        reject(new Error("Could not load PDF generator"));
      };
      document.head.appendChild(script);
    });
    return dealsJsPdfPromise;
  }

  async function copyDealsTextToClipboard(text) {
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

  function formatDealsAiSummaryText(summary) {
    if (!summary) return "";
    const lines = [];
    lines.push("STOCKS 360 - AI BULK, BLOCK & INSIDER SUMMARY");
    if (summary.dealDate || summary.insiderDate) {
      lines.push(`EOD Coverage: Deals ${summary.dealDate || "--"} | Insider ${summary.insiderDate || "--"}`);
    }
    if (summary.headline) {
      lines.push(`Headline: ${summary.headline}`);
    }
    lines.push("");
    const addParagraphs = (title, val) => {
      const list = Array.isArray(val) ? val.filter(Boolean) : (val ? [String(val)] : []);
      if (!list.length) return;
      lines.push(`${title}:`);
      list.forEach((p) => {
        lines.push(p);
        lines.push("");
      });
    };
    addParagraphs("Net Buying & Accumulation", summary.buyingAnalysis || summary.buyingHighlights);
    addParagraphs("Net Selling & Distribution", summary.sellingAnalysis || summary.sellingHighlights);
    addParagraphs("Insider Trading (SEBI PIT)", summary.insiderAnalysis || summary.insiderHighlights);
    addParagraphs("Cross-Signal Overlaps & High-Churn Watch", summary.overlapsAndChurnAnalysis || summary.overlapsAndChurn);
    lines.push("Generated by Stocks 360 (stocks360.in) — Educational & research summary from official NSE disclosures only; not investment advice.");
    return lines.join("\n");
  }

  async function downloadDealsAiSummaryPdf(summary) {
    const JsPDF = await loadJsPdfForDeals();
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

    writeWrapped("STOCKS 360 · AI BULK, BLOCK & INSIDER SUMMARY", 9, "bold", [29, 78, 216], 4);
    writeWrapped(summary.headline || "Institutional & Insider Flow Summary", 15, "bold", [15, 23, 42], 4);
    writeWrapped(`EOD Coverage: Deals ${summary.dealDate || "--"} · Insider ${summary.insiderDate || "--"}`, 9.5, "normal", [100, 116, 139], 10);

    const writeParagraphSection = (heading, val) => {
      const list = Array.isArray(val) ? val.filter(Boolean) : (val ? [String(val)] : []);
      if (!list.length) return;
      ensureSpace(24);
      writeWrapped(heading, 11, "bold", [15, 23, 42], 4);
      list.forEach((item) => writeWrapped(item, 10, "normal", [51, 65, 85], 6));
      y += 4;
    };

    writeParagraphSection("Net Buying & Accumulation", summary.buyingAnalysis || summary.buyingHighlights);
    writeParagraphSection("Net Selling & Distribution", summary.sellingAnalysis || summary.sellingHighlights);
    writeParagraphSection("Insider Trading (SEBI PIT)", summary.insiderAnalysis || summary.insiderHighlights);
    writeParagraphSection("Cross-Signal Overlaps & High-Churn Watch", summary.overlapsAndChurnAnalysis || summary.overlapsAndChurn);

    ensureSpace(24);
    writeWrapped("Disclaimer: AI-generated factual flow summary from official NSE disclosures for educational & research purposes only.", 8.5, "italic", [100, 116, 139], 0);

    const safeDate = String(summary.dealDate || summary.insiderDate || "Latest").replace(/[^a-zA-Z0-9_-]+/g, "-");
    doc.save(`Stocks360-Deals-Insider-AI-Summary-${safeDate}.pdf`);
  }

  function renderDealsAiSummaryMarkup(summary) {
    const renderParagraphBlock = (title, val, accentColor) => {
      const list = Array.isArray(val) ? val.filter(Boolean) : (val ? [String(val)] : []);
      if (!list.length) return "";
      return `
        <div style="padding:14px 16px; background:#f8fafc; border:1px solid #e2e8f0; border-left:3px solid ${accentColor}; border-radius:8px;">
          <strong style="display:block; margin:0 0 8px 0; font-size:0.94rem; font-weight:800; color:#0f172a;">${escapeHtml(title)}</strong>
          <div style="display:flex; flex-direction:column; gap:8px; color:#334155; font-size:0.9rem; line-height:1.65;">
            ${list.map((item) => `<p style="margin:0;">${escapeHtml(item)}</p>`).join("")}
          </div>
        </div>
      `;
    };

    return `
      <div style="display:flex; flex-direction:column; gap:12px;">
        <div>
          <div style="font-size:1.02rem; font-weight:800; color:#0f172a; line-height:1.4;">
            ${escapeHtml(summary.headline || "Daily Institutional & Insider Flow Summary")}
          </div>
          <div style="font-size:0.78rem; color:#64748b; margin-top:4px;">
            Deals EOD: ${escapeHtml(summary.dealDate || "--")} &middot; Insider EOD: ${escapeHtml(summary.insiderDate || "--")}
          </div>
        </div>
        <div style="display:flex; flex-direction:column; gap:12px;">
          ${renderParagraphBlock("Net Buying & Accumulation", summary.buyingAnalysis || summary.buyingHighlights, "#16a34a")}
          ${renderParagraphBlock("Net Selling & Distribution", summary.sellingAnalysis || summary.sellingHighlights, "#dc2626")}
          ${renderParagraphBlock("Insider Trading (SEBI PIT)", summary.insiderAnalysis || summary.insiderHighlights, "#2563eb")}
          ${renderParagraphBlock("Cross-Signal Overlaps & High-Churn Watch", summary.overlapsAndChurnAnalysis || summary.overlapsAndChurn, "#d97706")}
        </div>
        <p style="margin:0; font-size:0.76rem; color:#64748b;">
          Factual flow summary generated from official NSE Bulk/Block &amp; SEBI PIT disclosures for educational purposes only (not investment advice).
        </p>
      </div>
    `;
  }

  function buildDealsAiSummaryCardHtml() {
    return `
      <div id="deals-ai-summary-card">
        <button type="button" id="btn-deals-ai-toggle" aria-expanded="false" aria-controls="deals-ai-body" style="padding:8px 16px; border-radius:8px; border:1px solid #0f172a; background:#0f172a; color:#ffffff; font-weight:700; font-size:0.86rem; cursor:pointer;">
          Show AI Summary
        </button>
        <div id="deals-ai-body" hidden style="margin-top:12px; padding:14px 16px 16px 16px; background:#ffffff; border:1px solid #cbd5e1; border-radius:12px; box-shadow:0 1px 3px rgba(15,23,42,0.05);">
          <div id="deals-ai-actions" hidden style="display:flex; align-items:center; flex-wrap:wrap; gap:8px; margin-bottom:14px;">
            <button type="button" id="btn-deals-ai-listen" style="padding:6px 12px; border-radius:7px; border:1px solid #cbd5e1; background:#f8fafc; color:#0f172a; font-weight:700; font-size:0.82rem; cursor:pointer;">
              Listen
            </button>
            <button type="button" id="btn-deals-ai-copy" style="padding:6px 12px; border-radius:7px; border:1px solid #cbd5e1; background:#f8fafc; color:#0f172a; font-weight:700; font-size:0.82rem; cursor:pointer;">
              Copy AI Summary
            </button>
            <button type="button" id="btn-deals-ai-pdf" style="padding:6px 12px; border-radius:7px; border:1px solid #cbd5e1; background:#f8fafc; color:#0f172a; font-weight:700; font-size:0.82rem; cursor:pointer;">
              Download PDF
            </button>
            <span id="deals-ai-action-status" role="status" aria-live="polite" style="font-size:0.8rem; color:#475569; margin-left:4px;"></span>
          </div>
          <div id="deals-ai-content" style="color:#475569; font-size:0.9rem;">
            Expand to load today's AI summary of institutional deals and insider disclosures.
          </div>
        </div>
      </div>
    `;
  }

  function bindDealsAiSummaryController(payload, insiderPayload) {
    const toggleBtn = document.getElementById("btn-deals-ai-toggle");
    const bodyEl = document.getElementById("deals-ai-body");
    const actionsEl = document.getElementById("deals-ai-actions");
    const contentEl = document.getElementById("deals-ai-content");
    const listenBtn = document.getElementById("btn-deals-ai-listen");
    const copyBtn = document.getElementById("btn-deals-ai-copy");
    const pdfBtn = document.getElementById("btn-deals-ai-pdf");
    const statusEl = document.getElementById("deals-ai-action-status");

    if (!toggleBtn || !bodyEl || !contentEl) return;

    let cachedSummary = null;
    let loadingPromise = null;
    let isSpeaking = false;

    function stopDealsSpeech() {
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

      contentEl.innerHTML = `<div style="padding:10px 0; color:#475569; font-weight:600;">Generating AI institutional &amp; insider flow summary...</div>`;
      loadingPromise = (async () => {
        const signals = computeConvictionSignals(payload, insiderPayload);
        const res = await fetch(DEALS_SUMMARY_API_URL, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            dealDate: signals.dealDate,
            insiderDate: signals.insiderDate,
            signals
          })
        });
        if (!res.ok) {
          throw new Error(`Summary request failed (${res.status})`);
        }
        const data = await res.json();
        if (!data || !data.headline) {
          throw new Error("Invalid summary payload");
        }
        cachedSummary = data;
        return data;
      })();

      try {
        const summary = await loadingPromise;
        contentEl.innerHTML = renderDealsAiSummaryMarkup(summary);
        if (actionsEl) {
          actionsEl.hidden = false;
          if (typeof actionsEl.removeAttribute === "function") actionsEl.removeAttribute("hidden");
        }
        return summary;
      } catch (err) {
        loadingPromise = null;
        contentEl.innerHTML = `<div style="padding:10px 12px; background:#fef2f2; border:1px solid #fecaca; border-radius:8px; color:#b91c1c; font-size:0.86rem;">Unable to load AI summary right now (${escapeHtml(err && err.message ? err.message : "Network error")}).</div>`;
        return null;
      }
    }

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
            if (p.get("summary") === "1" || h === "#deals-ai-summary-card" || h === "#deals-ai-summary-slot") {
              const cardEl = document.getElementById("deals-ai-summary-card") || toggleBtn;
              if (cardEl && typeof cardEl.scrollIntoView === "function") {
                cardEl.scrollIntoView({ behavior: "smooth", block: "start" });
              }
              if (typeof toggleBtn.focus === "function") toggleBtn.focus();
            }
          }
        });
      } else {
        stopDealsSpeech();
      }
    });

    if (typeof window !== "undefined") {
      const p = new URLSearchParams(window.location.search || "");
      const h = String(window.location.hash || "").toLowerCase();
      if (p.get("summary") === "1" || h === "#deals-ai-summary-card" || h === "#deals-ai-summary-slot") {
        if (bodyEl.hidden) toggleBtn.click();
        setTimeout(() => {
          const cardEl = document.getElementById("deals-ai-summary-card") || toggleBtn;
          if (cardEl && typeof cardEl.scrollIntoView === "function") {
            cardEl.scrollIntoView({ behavior: "smooth", block: "start" });
          }
          if (typeof toggleBtn.focus === "function") toggleBtn.focus();
        }, 200);
      }
    }

    if (listenBtn) {
      listenBtn.addEventListener("click", function onDealsListenClick() {
        if (!cachedSummary) return;
        const scriptText = cachedSummary.spokenScript || formatDealsAiSummaryText(cachedSummary);
        if (typeof StocksAudioEngine !== "undefined" && typeof StocksAudioEngine.mountInlinePlayer === "function") {
          listenBtn.removeEventListener("click", onDealsListenClick);
          StocksAudioEngine.mountInlinePlayer(
            listenBtn,
            { id: "deals-ai-" + Date.now(), title: "", content: scriptText },
            { idPrefix: "deals-ai-inline", insertAfterEl: listenBtn.parentElement }
          );
          listenBtn.click();
          return;
        }
        if (isSpeaking) {
          stopDealsSpeech();
          if (statusEl) statusEl.textContent = "Audio stopped.";
          return;
        }
        if (typeof window === "undefined" || !("speechSynthesis" in window)) {
          if (statusEl) statusEl.textContent = "Audio playback is not supported in this browser.";
          return;
        }
        if (typeof StocksAudioEngine !== "undefined" && typeof StocksAudioEngine.stopActivePlayer === "function") {
          StocksAudioEngine.stopActivePlayer();
        }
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
          stopDealsSpeech();
        }
      });
    }

    if (copyBtn) {
      copyBtn.addEventListener("click", async () => {
        if (!cachedSummary) return;
        try {
          await copyDealsTextToClipboard(formatDealsAiSummaryText(cachedSummary));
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
          await downloadDealsAiSummaryPdf(cachedSummary);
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

  function renderFullDealsPage(root, payload, insiderPayload) {
    if (!payload || !Array.isArray(payload.deals)) {
      root.innerHTML = `<div style="padding:24px; background:#ffffff; border:1px solid #e2e8f0; border-radius:12px; color:#64748b;">Official NSE Bulk &amp; Block Deals data is temporarily unavailable.</div>`;
      return;
    }

    const availableIsoDates = Array.from(new Set(payload.deals.map((d) => nseDateToIso(d.date)).filter(Boolean))).sort();
    const minIsoDate = availableIsoDates[0] || "";
    const latestNseDate = payload.latestTradeDate || (payload.deals[0] && payload.deals[0].date) || "";
    const maxIsoDate = nseDateToIso(latestNseDate) || (availableIsoDates[availableIsoDates.length - 1] || "");

    const dealsOpts = {
      prefix: "deals-conviction",
      comboLabel: "Deal View:",
      dateLabel: "Deal Date:",
      dateAriaLabel: "Select historical deal date",
      tableRegionLabel: "NSE Bulk and Block Deals Table",
      tableId: "deals-data-table",
      headId: "deals-table-head",
      bodyId: "deals-table-body",
      metaId: "deals-match-meta",
      datePickerId: "deals-date-picker",
      latestBtnId: "btn-deals-latest-date",
      allDatesBtnId: "btn-deals-all-dates",
      unitLabel: "deals",
      latestNseDate,
      minIsoDate,
      maxIsoDate,
      mode: "ALL"
    };

    const hasInsider = insiderPayload && Array.isArray(insiderPayload.deals) && insiderPayload.deals.length > 0;
    const insIsoDates = hasInsider ? Array.from(new Set(insiderPayload.deals.map((d) => nseDateToIso(d.date)).filter(Boolean))).sort() : [];
    const insLatestDate = hasInsider ? (insiderPayload.latestTradeDate || (insiderPayload.deals[0] && insiderPayload.deals[0].date) || "") : "";
    const insMaxIso = nseDateToIso(insLatestDate) || (insIsoDates[insIsoDates.length - 1] || "");

    const insiderOpts = {
      prefix: "insider-conviction",
      comboLabel: "Insider View:",
      dateLabel: "Disclosure Date:",
      dateAriaLabel: "Select historical insider trading date",
      tableRegionLabel: "NSE SEBI PIT Insider Trading Table",
      tableId: "insider-data-table",
      headId: "insider-table-head",
      bodyId: "insider-table-body",
      metaId: "insider-match-meta",
      datePickerId: "insider-date-picker",
      latestBtnId: "btn-insider-latest-date",
      allDatesBtnId: "btn-insider-all-dates",
      unitLabel: "trades",
      latestNseDate: insLatestDate,
      minIsoDate: insIsoDates[0] || "",
      maxIsoDate: insMaxIso,
      mode: "ALL"
    };

    const summarySlot = document.getElementById("deals-ai-summary-slot");
    const summaryHtml = buildDealsAiSummaryCardHtml(latestNseDate, insLatestDate);
    if (summarySlot) {
      summarySlot.innerHTML = summaryHtml;
    }

    root.innerHTML = `
      ${summarySlot ? "" : summaryHtml}
      <div role="tablist" aria-label="Market Activity Tabs" style="display:flex; gap:10px; flex-wrap:wrap; margin-bottom:18px; border-bottom:1px solid #e2e8f0; padding-bottom:12px;">
        <button type="button" role="tab" id="tab-btn-deals" aria-selected="true" aria-controls="tab-panel-deals" style="padding:9px 18px; border-radius:8px; border:1px solid #0f172a; background:#0f172a; color:#ffffff; font-weight:700; font-size:0.92rem; cursor:pointer;">
          Bulk &amp; Block Deals
        </button>
        <button type="button" role="tab" id="tab-btn-insider" aria-selected="false" aria-controls="tab-panel-insider" style="padding:9px 18px; border-radius:8px; border:1px solid #cbd5e1; background:#ffffff; color:#334155; font-weight:700; font-size:0.92rem; cursor:pointer;">
          Insider
        </button>
      </div>

      <div id="tab-panel-deals" role="tabpanel" aria-labelledby="tab-btn-deals">
        ${buildTabPanelSkeleton(dealsOpts)}
      </div>

      <div id="tab-panel-insider" role="tabpanel" aria-labelledby="tab-btn-insider" hidden>
        ${
          hasInsider
            ? buildTabPanelSkeleton(insiderOpts)
            : `<div style="padding:24px; background:#ffffff; border:1px solid #e2e8f0; border-radius:12px; color:#64748b;">Official NSE SEBI PIT Insider Trading disclosures are not yet available.</div>`
        }
      </div>
    `;

    wireTabPanelController(dealsOpts, payload);
    if (hasInsider) {
      wireTabPanelController(insiderOpts, insiderPayload);
    }
    bindDealsAiSummaryController(payload, insiderPayload);

    const tabDealsBtn = document.getElementById("tab-btn-deals");
    const tabInsiderBtn = document.getElementById("tab-btn-insider");
    const panelDeals = document.getElementById("tab-panel-deals");
    const panelInsider = document.getElementById("tab-panel-insider");

    function switchTab(tabName) {
      const showInsider = tabName === "insider";
      if (panelDeals) {
        panelDeals.hidden = showInsider;
        if (!showInsider && typeof panelDeals.removeAttribute === "function") panelDeals.removeAttribute("hidden");
      }
      if (panelInsider) {
        panelInsider.hidden = !showInsider;
        if (showInsider && typeof panelInsider.removeAttribute === "function") panelInsider.removeAttribute("hidden");
      }
      if (tabDealsBtn) {
        tabDealsBtn.setAttribute("aria-selected", !showInsider ? "true" : "false");
        if (tabDealsBtn.style) {
          tabDealsBtn.style.background = !showInsider ? "#0f172a" : "#ffffff";
          tabDealsBtn.style.color = !showInsider ? "#ffffff" : "#334155";
          tabDealsBtn.style.borderColor = !showInsider ? "#0f172a" : "#cbd5e1";
        }
      }
      if (tabInsiderBtn) {
        tabInsiderBtn.setAttribute("aria-selected", showInsider ? "true" : "false");
        if (tabInsiderBtn.style) {
          tabInsiderBtn.style.background = showInsider ? "#0f172a" : "#ffffff";
          tabInsiderBtn.style.color = showInsider ? "#ffffff" : "#334155";
          tabInsiderBtn.style.borderColor = showInsider ? "#0f172a" : "#cbd5e1";
        }
      }
    }

    if (tabDealsBtn) tabDealsBtn.addEventListener("click", () => switchTab("deals"));
    if (tabInsiderBtn) tabInsiderBtn.addEventListener("click", () => switchTab("insider"));
    switchTab("deals");
  }

  function renderScreenerDealsPreview(root, payload) {
    if (!payload || !Array.isArray(payload.deals) || payload.deals.length === 0) return;

    const latestNseDate = payload.latestTradeDate || (payload.deals[0] && payload.deals[0].date) || "";
    const latestDeals = latestNseDate
      ? payload.deals.filter((d) => d.date === latestNseDate)
      : payload.deals;

    let previewMode = "ALL";

    root.innerHTML = `
      <div style="background:#ffffff; border:1px solid #e2e8f0; border-radius:12px; box-shadow:0 1px 3px rgba(15,23,42,0.04);">
        <div style="padding:12px 16px; display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:10px;">
          <div style="display:flex; align-items:center; gap:10px; flex-wrap:wrap;">
            <strong id="screener-deals-conviction-combo-label" style="font-size:1.02rem; color:#0f172a;">Bulk &amp; Block Deals</strong>
            ${buildCollapsibleComboHtml("screener-deals-conviction", previewMode)}
          </div>
          <div style="display:flex; gap:8px; align-items:center;">
            <button type="button" id="btn-toggle-screener-deals" class="btn-secondary" aria-expanded="false" aria-controls="screener-deals-collapse" style="font-size:0.84rem; padding:7px 14px;">
              Show Deals
            </button>
            <a href="deals.html" class="btn-primary" style="font-size:0.84rem; padding:7px 14px; text-decoration:none;">
              View Full Table &rarr;
            </a>
          </div>
        </div>

        <div id="screener-deals-collapse" hidden style="border-top:1px solid #e2e8f0; overflow-x:auto;">
          <table class="stocks360-data-table" style="width:100%; border-collapse:collapse; font-size:0.85rem; min-width:820px;">
            <thead id="screener-deals-head"></thead>
            <tbody id="screener-deals-body"></tbody>
          </table>
        </div>
      </div>
    `;

    function updatePreviewTable() {
      const thead = document.getElementById("screener-deals-head");
      const tbody = document.getElementById("screener-deals-body");
      if (thead) thead.innerHTML = renderDealsTableHeaders(previewMode);
      if (tbody) tbody.innerHTML = buildDealsRowsHtml(latestDeals, previewMode, 10);
    }

    const toggleBtn = document.getElementById("btn-toggle-screener-deals");
    const box = document.getElementById("screener-deals-collapse");

    bindCollapsibleCombo("screener-deals-conviction", previewMode, function (nextMode) {
      previewMode = nextMode;
      updatePreviewTable();
      if (box && box.hidden) {
        box.hidden = false;
        if (typeof box.removeAttribute === "function") box.removeAttribute("hidden");
        if (toggleBtn) {
          toggleBtn.setAttribute("aria-expanded", "true");
          toggleBtn.textContent = "Hide Deals";
        }
      }
    });

    if (toggleBtn && box) {
      toggleBtn.addEventListener("click", () => {
        const isHidden = box.hidden;
        box.hidden = !isHidden;
        toggleBtn.setAttribute("aria-expanded", isHidden ? "true" : "false");
        toggleBtn.textContent = isHidden ? "Hide Deals" : "Show Deals";
      });
    }

    updatePreviewTable();
  }

  async function init() {
    const pageRoot = document.getElementById("deals-page-root");
    const previewRoot = document.getElementById("screener-deals-preview-root");
    if (!pageRoot && !previewRoot) return;

    const [payload, insiderPayload] = await Promise.all([
      fetchDealsData(),
      pageRoot ? fetchInsiderData() : Promise.resolve(null)
    ]);
    if (pageRoot) renderFullDealsPage(pageRoot, payload, insiderPayload);
    if (previewRoot) renderScreenerDealsPreview(previewRoot, payload);
  }

  const INSTITUTIONAL_CLIENT_RX = /\b(MUTUAL FUND|MF|FUND|FII|FPI|INVESTORS?|CAPITAL|PARTNERS|ASSET MANAGEMENT|INSURANCE|LIFE|PENSION|SOVEREIGN|GOLDMAN|MORGAN STANLEY|NOMURA|BLACKROCK|VANGUARD|GQG|FIDELITY|MOTILAL|HDFC|ICICI|SBI|NIPPON|KOTAK|AXIS|ADITYA BIRLA|QUANT|MIRAE|DSP|FRANKLIN|INVESCO|TATA|BAJAJ|NORGES|GOVERNMENT OF SINGAPORE|CITIGROUP|UBS|BNP|HSBC|J\.?P\.? MORGAN|SOCIETE GENERALE|BOFA|MERRILL)\b/i;
  const PROP_DESK_RX = /\b(GRAVITON|QE SECURITIES|NK SECURITIES|ALPHAGREP|CITADEL SECURITIES|TOWER RESEARCH|JAINAM BROKING|SETU SECURITIES|MANSI SHARE|BP EQUITIES|SMART HORIZON|KIFS|H\.?R\.?T\.?|HRT)\b/i;
  const INSIDER_OPEN_MARKET_RX = /\bmarket\s*(purchase|sale)\b/i;
  const INSIDER_PROMOTER_DIR_RX = /\b(promoter|director|kmp|key managerial)\b/i;

  function computeDealAmountRs(d) {
    const qty = Number(d && d.quantity) || 0;
    const price = Number(d && d.price) || 0;
    if (price > 0 && qty > 0) return qty * price;
    return (Number(d && d.valueCr) || 0) * 10000000;
  }

  function computeConvictionSignals(dealsPayload, insiderPayload, targetDate) {
    const allDeals = Array.isArray(dealsPayload && dealsPayload.deals) ? dealsPayload.deals : [];
    const allInsider = Array.isArray(insiderPayload && insiderPayload.deals) ? insiderPayload.deals : [];
    const refDate = targetDate || (dealsPayload && dealsPayload.latestTradeDate) || (allDeals[0] && allDeals[0].date) || "";
    const insiderRefDate = (insiderPayload && insiderPayload.latestTradeDate) || (allInsider[0] && allInsider[0].date) || refDate;

    const dayDeals = refDate ? allDeals.filter((d) => d && d.date === refDate) : allDeals;

    // Detect same-day intraday flippers (same clientName buying & selling same symbol on refDate)
    const clientSidesBySym = new Map();
    for (const d of dayDeals) {
      const sym = String(d.symbol || "").toUpperCase();
      const cli = String(d.clientName || "").trim().toUpperCase();
      if (!sym || !cli) continue;
      const ck = `${sym}|${cli}`;
      if (!clientSidesBySym.has(ck)) clientSidesBySym.set(ck, { buy: false, sell: false });
      const fl = clientSidesBySym.get(ck);
      if (d.side === "SELL") fl.sell = true;
      else if (d.side === "BUY") fl.buy = true;
    }

    const bySym = new Map();
    let totalDayBuyAmt = 0;
    let totalDaySellAmt = 0;
    let totalInstBuyAmt = 0;
    let totalChurnAmt = 0;

    for (const d of dayDeals) {
      const sym = String(d.symbol || "").trim().toUpperCase();
      if (!sym) continue;
      const cliRaw = String(d.clientName || "").trim();
      const cliUpper = cliRaw.toUpperCase();
      const ck = `${sym}|${cliUpper}`;
      const fl = clientSidesBySym.get(ck);
      const isSameDayFlip = Boolean(fl && fl.buy && fl.sell);
      const isPropDesk = PROP_DESK_RX.test(cliUpper);
      const isInstitutional = !isSameDayFlip && !isPropDesk && INSTITUTIONAL_CLIENT_RX.test(cliUpper);
      const amt = computeDealAmountRs(d);
      const qty = Number(d.quantity) || 0;

      if (!bySym.has(sym)) {
        bySym.set(sym, {
          symbol: sym,
          companyName: d.companyName || sym,
          buyQty: 0,
          sellQty: 0,
          buyAmt: 0,
          sellAmt: 0,
          instBuyAmt: 0,
          instSellAmt: 0,
          flipAmt: 0,
          buyers: new Set(),
          sellers: new Set(),
          instBuyers: new Set(),
          instSellers: new Set(),
          flipClients: new Set(),
          dealTypes: new Set()
        });
      }
      const g = bySym.get(sym);
      if (d.dealType) g.dealTypes.add(String(d.dealType).toUpperCase());

      if (isSameDayFlip || isPropDesk) {
        g.flipAmt += amt;
        totalChurnAmt += amt;
        if (cliRaw) g.flipClients.add(cliRaw);
      }
      if (d.side === "SELL") {
        g.sellQty += qty;
        g.sellAmt += amt;
        totalDaySellAmt += amt;
        if (cliRaw) g.sellers.add(cliRaw);
        if (isInstitutional) {
          g.instSellAmt += amt;
          g.instSellers.add(cliRaw);
        }
      } else {
        g.buyQty += qty;
        g.buyAmt += amt;
        totalDayBuyAmt += amt;
        if (cliRaw) g.buyers.add(cliRaw);
        if (isInstitutional) {
          g.instBuyAmt += amt;
          totalInstBuyAmt += amt;
          g.instBuyers.add(cliRaw);
        }
      }
    }

    // Historical multi-day net buying count across stored dates (excluding refDate)
    const histNetBySymDate = new Map();
    for (const d of allDeals) {
      if (!d || !d.symbol || !d.date || d.date === refDate) continue;
      const sym = String(d.symbol).toUpperCase();
      const k = `${sym}|${d.date}`;
      const amt = computeDealAmountRs(d);
      histNetBySymDate.set(k, (histNetBySymDate.get(k) || 0) + (d.side === "SELL" ? -amt : amt));
    }
    const repeatBuyDaysBySym = new Map();
    for (const [k, net] of histNetBySymDate.entries()) {
      if (net > 0) {
        const sym = k.split("|")[0];
        repeatBuyDaysBySym.set(sym, (repeatBuyDaysBySym.get(sym) || 0) + 1);
      }
    }

    const toCr = (rs) => Number((rs / 10000000).toFixed(2));
    const stockSignals = Array.from(bySym.values()).map((g) => {
      const buyCr = toCr(g.buyAmt);
      const sellCr = toCr(g.sellAmt);
      const netCr = Number((buyCr - sellCr).toFixed(2));
      const grossCr = Number((buyCr + sellCr).toFixed(2));
      const netShareRatio = grossCr > 0 ? Number((Math.abs(netCr) / grossCr).toFixed(2)) : 0;
      const avgBuyPrice = g.buyQty > 0 ? Number((g.buyAmt / g.buyQty).toFixed(2)) : 0;
      const avgSellPrice = g.sellQty > 0 ? Number((g.sellAmt / g.sellQty).toFixed(2)) : 0;
      const repeatBuyDays = repeatBuyDaysBySym.get(g.symbol) || 0;

      let bucket = "BALANCED";
      if (buyCr > 0 && sellCr === 0) bucket = "PURE_BUY";
      else if (sellCr > 0 && buyCr === 0) bucket = "PURE_SELL";
      else if (grossCr >= 5 && netShareRatio < 0.25) bucket = "CHURN";
      else if (netCr > 0 && netShareRatio >= 0.25) bucket = "NET_BUY";
      else if (netCr < 0 && netShareRatio >= 0.25) bucket = "NET_SELL";

      return {
        symbol: g.symbol,
        companyName: g.companyName,
        bucket,
        buyCr,
        sellCr,
        netCr,
        grossCr,
        avgBuyPrice,
        avgSellPrice,
        instBuyCr: toCr(g.instBuyAmt),
        instSellCr: toCr(g.instSellAmt),
        flipCr: toCr(g.flipAmt),
        repeatBuyDays,
        buyers: Array.from(g.buyers).slice(0, 6),
        sellers: Array.from(g.sellers).slice(0, 6),
        instBuyers: Array.from(g.instBuyers).slice(0, 6),
        instSellers: Array.from(g.instSellers).slice(0, 6),
        flipClients: Array.from(g.flipClients).slice(0, 4),
        dealTypes: Array.from(g.dealTypes)
      };
    });

    const pureOrNetBuys = stockSignals
      .filter((s) => s.bucket === "PURE_BUY" || s.bucket === "NET_BUY")
      .sort((a, b) => (b.netCr + b.instBuyCr * 0.5) - (a.netCr + a.instBuyCr * 0.5));
    const pureOrNetSells = stockSignals
      .filter((s) => s.bucket === "PURE_SELL" || s.bucket === "NET_SELL")
      .sort((a, b) => Math.abs(b.netCr) - Math.abs(a.netCr));
    const churnWatch = stockSignals
      .filter((s) => s.bucket === "CHURN" || s.flipCr >= 10)
      .sort((a, b) => (b.flipCr || b.grossCr) - (a.flipCr || a.grossCr));

    // Insider Trading (SEBI PIT): separate open-market Promoter/Director trades vs ESOP/Gift/Transfers
    const dayInsider = insiderRefDate ? allInsider.filter((d) => d && d.date === insiderRefDate) : allInsider;
    const insiderBySym = new Map();
    let insiderOpenBuyCr = 0;
    let insiderOpenSellCr = 0;
    let insiderNonMarketCount = 0;

    for (const d of dayInsider) {
      const sym = String(d.symbol || "").trim().toUpperCase();
      if (!sym) continue;
      const modeStr = String(d.mode || d.dealType || "");
      const catStr = String(d.category || "");
      const isOpenMarket = INSIDER_OPEN_MARKET_RX.test(modeStr);
      if (!isOpenMarket) {
        insiderNonMarketCount += 1;
        continue;
      }
      const amt = computeDealAmountRs(d);
      const isPromoterOrDir = INSIDER_PROMOTER_DIR_RX.test(catStr);
      if (!insiderBySym.has(sym)) {
        insiderBySym.set(sym, {
          symbol: sym,
          companyName: d.companyName || sym,
          buyCr: 0,
          sellCr: 0,
          promoterDirBuyCr: 0,
          promoterDirSellCr: 0,
          buyers: new Set(),
          sellers: new Set(),
          maxPostPct: null
        });
      }
      const g = insiderBySym.get(sym);
      if (typeof d.postPct === "number" && Number.isFinite(d.postPct)) {
        g.maxPostPct = g.maxPostPct == null ? d.postPct : Math.max(g.maxPostPct, d.postPct);
      }
      if (d.side === "SELL") {
        g.sellCr += amt / 10000000;
        insiderOpenSellCr += amt / 10000000;
        if (isPromoterOrDir) g.promoterDirSellCr += amt / 10000000;
        if (d.clientName) g.sellers.add(`${d.clientName}${catStr ? ` (${catStr})` : ""}`);
      } else {
        g.buyCr += amt / 10000000;
        insiderOpenBuyCr += amt / 10000000;
        if (isPromoterOrDir) g.promoterDirBuyCr += amt / 10000000;
        if (d.clientName) g.buyers.add(`${d.clientName}${catStr ? ` (${catStr})` : ""}`);
      }
    }

    const insiderList = Array.from(insiderBySym.values()).map((g) => ({
      symbol: g.symbol,
      companyName: g.companyName,
      buyCr: Number(g.buyCr.toFixed(2)),
      sellCr: Number(g.sellCr.toFixed(2)),
      netCr: Number((g.buyCr - g.sellCr).toFixed(2)),
      promoterDirBuyCr: Number(g.promoterDirBuyCr.toFixed(2)),
      promoterDirSellCr: Number(g.promoterDirSellCr.toFixed(2)),
      buyers: Array.from(g.buyers).slice(0, 5),
      sellers: Array.from(g.sellers).slice(0, 5),
      maxPostPct: g.maxPostPct
    }));

    const insiderBuys = insiderList
      .filter((x) => x.netCr > 0)
      .sort((a, b) => (b.promoterDirBuyCr + b.buyCr) - (a.promoterDirBuyCr + a.buyCr));
    const insiderSells = insiderList
      .filter((x) => x.netCr < 0)
      .sort((a, b) => Math.abs(b.netCr) - Math.abs(a.netCr));

    // Cross-signal overlap: Bulk/Block Buying + Insider Open-Market Buying (across recent 7 stored dates)
    const bulkBuySet = new Set(pureOrNetBuys.map((s) => s.symbol));
    const recentInsiderBuySyms = new Map();
    for (const d of allInsider) {
      if (!d || !d.symbol || d.side !== "BUY") continue;
      if (!INSIDER_OPEN_MARKET_RX.test(String(d.mode || d.dealType || ""))) continue;
      const sym = String(d.symbol).toUpperCase();
      if (!bulkBuySet.has(sym)) continue;
      const amtCr = computeDealAmountRs(d) / 10000000;
      recentInsiderBuySyms.set(sym, Number(((recentInsiderBuySyms.get(sym) || 0) + amtCr).toFixed(2)));
    }
    const crossSignalOverlaps = pureOrNetBuys
      .filter((s) => recentInsiderBuySyms.has(s.symbol))
      .map((s) => ({
        symbol: s.symbol,
        companyName: s.companyName,
        bulkNetBuyCr: s.netCr,
        insiderBuyCr: recentInsiderBuySyms.get(s.symbol),
        instBuyers: s.instBuyers
      }));

    return {
      dealDate: refDate,
      insiderDate: insiderRefDate,
      totals: {
        dealsCount: dayDeals.length,
        stocksCount: stockSignals.length,
        buyCr: toCr(totalDayBuyAmt),
        sellCr: toCr(totalDaySellAmt),
        netCr: Number((toCr(totalDayBuyAmt) - toCr(totalDaySellAmt)).toFixed(2)),
        instBuyCr: toCr(totalInstBuyAmt),
        churnCr: toCr(totalChurnAmt),
        insiderOpenBuyCr: Number(insiderOpenBuyCr.toFixed(2)),
        insiderOpenSellCr: Number(insiderOpenSellCr.toFixed(2)),
        insiderNonMarketCount
      },
      topAccumulation: pureOrNetBuys.slice(0, 8),
      topDistribution: pureOrNetSells.slice(0, 8),
      insiderBuys: insiderBuys.slice(0, 8),
      insiderSells: insiderSells.slice(0, 8),
      crossSignalOverlaps: crossSignalOverlaps.slice(0, 6),
      churnWatch: churnWatch.slice(0, 6)
    };
  }

  if (typeof document !== "undefined") {
    document.addEventListener("DOMContentLoaded", init);
  }
  return { init, computeNetDealsByStock, filterPureSideDeals, renderDealsTableHeaders, renderFullDealsPage, renderScreenerDealsPreview, computeConvictionSignals };
})();

if (typeof module !== "undefined" && module.exports) {
  module.exports = StocksDeals;
}
if (typeof window !== "undefined") {
  window.StocksDeals = StocksDeals;
}
