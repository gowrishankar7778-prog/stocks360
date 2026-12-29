// market-mood.js
// Renders the dedicated Market Mood / Outlook / EOD Snapshot page from /api/market-ai-pulse

document.addEventListener("DOMContentLoaded", function () {
  const API_URL = "https://stocks360-quotes.stocks360-app.workers.dev/api/market-ai-pulse";
  const CACHE_KEY = "stocks360_home_ai_mood_v24";
  const SLOT_MS = 30 * 60 * 1000;
  const OFFSET_15 = 15 * 60 * 1000;
  function getAnchoredIntradaySlot(tsMs) {
    return Math.floor((tsMs - OFFSET_15) / SLOT_MS) * SLOT_MS + OFFSET_15;
  }

  const titleEl = document.getElementById("mm-page-title");
  const tsEl = document.getElementById("mm-timestamp");
  const badgeEl = document.getElementById("mm-mood-badge");
  const copyBtnEl = document.getElementById("mm-copy-btn");
  const copyStatusEl = document.getElementById("mm-copy-status");
  const viewNoteEl = document.getElementById("mm-view-note");
  const liveFeedEl = document.getElementById("mm-live-feed");
  const singleArticleEl = document.getElementById("mm-single-article");
  const bylineEl = document.getElementById("mm-byline");
  const headlineEl = document.getElementById("mm-headline");
  const requestedView = (new URLSearchParams(window.location.search).get("view") || "").toLowerCase();
  let latestData = null;

  if (titleEl && (window.location.hash === "#mm-dispatch" || document.referrer.indexOf("index.html") !== -1)) {
    setTimeout(function () {
      try {
        titleEl.focus();
        titleEl.scrollIntoView({ behavior: "smooth", block: "start" });
      } catch (_) {}
    }, 60);
  }
  const bodyEl = document.getElementById("mm-article-body");
  const globalSecEl = document.getElementById("mm-global-section");
  const globalGridEl = document.getElementById("mm-global-grid");
  const watchSecEl = document.getElementById("mm-stocks-watch-section");
  const watchListEl = document.getElementById("mm-stocks-watch-list");
  const indicesSectorsSecEl = document.getElementById("mm-indices-sectors-section");
  const moversSecEl = document.getElementById("mm-movers-section");
  const breadthEl = document.getElementById("mm-breadth-label");
  const indicesBodyEl = document.getElementById("mm-indices-body");
  const sectorsBodyEl = document.getElementById("mm-sectors-body");
  const gainersListEl = document.getElementById("mm-gainers-list");
  const losersListEl = document.getElementById("mm-losers-list");
  const commSecEl = document.getElementById("mm-commodities-section");
  const commGridEl = document.getElementById("mm-commodities-grid");
  const filingsListEl = document.getElementById("mm-filings-list");

  function esc(str) {
    return String(str || "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function fmtPct(v) {
    if (typeof v !== "number" || !Number.isFinite(v)) return "N/A";
    return `${v >= 0 ? "+" : ""}${v.toFixed(2)}%`;
  }

  function pctColor(v) {
    if (typeof v !== "number" || !Number.isFinite(v)) return "#475569";
    return v >= 0 ? "#15803d" : "#b91c1c";
  }

  function fmtVal(v, decimals) {
    if (typeof v !== "number" || !Number.isFinite(v)) return "N/A";
    if (decimals === 2) return v.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    return Math.round(v).toLocaleString("en-IN");
  }

  function getMoodBadgeColors(mood) {
    const m = String(mood || "").toLowerCase();
    if (/bullish|constructive/.test(m)) return { bg: "#f0fdf4", color: "#15803d", border: "#bbf7d0" };
    if (/bearish|cautious/.test(m)) return { bg: "#fef2f2", color: "#b91c1c", border: "#fecaca" };
    return { bg: "#fffbeb", color: "#b45309", border: "#fde68a" };
  }

  function getIstQuery() {
    const now = Date.now();
    try {
      const dt = new Date(now);
      const parts = new Intl.DateTimeFormat("en-US", {
        timeZone: "Asia/Kolkata",
        weekday: "short",
        hour: "2-digit",
        minute: "2-digit",
        hour12: false,
        hourCycle: "h23"
      }).formatToParts(dt);
      const gv = function (t) {
        const p = parts.find(function (x) { return x.type === t; });
        return p ? p.value : "";
      };
      const wd = gv("weekday");
      const hrRaw = parseInt(gv("hour"), 10);
      const hr = hrRaw === 24 ? 0 : hrRaw;
      const min = parseInt(gv("minute"), 10) || 0;
      const totalMins = hr * 60 + min;
      const isWeekend = wd === "Sat" || wd === "Sun";
      if (!isWeekend && totalMins >= 390 && totalMins < 555) {
        const d = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(dt);
        return { token: `morning:${d}`, query: `?morning=${encodeURIComponent(d)}` };
      }
      if (!isWeekend && totalMins >= 555 && totalMins < 960) {
        const d = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(dt);
        const minMs = Date.parse(`${d}T09:15:00+05:30`);
        const maxMs = Date.parse(`${d}T15:45:00+05:30`);
        const slot = Math.min(maxMs, Math.max(minMs, getAnchoredIntradaySlot(now)));
        return { token: `intraday:${slot}`, query: `?slot=${slot}` };
      }
      let back = 0;
      if (wd === "Sat") back = 1;
      else if (wd === "Sun") back = 2;
      else if (totalMins < 390) back = wd === "Mon" ? 3 : 1;
      const eodPhase = (!isWeekend && totalMins >= 960 && totalMins < 1140) ? "close" : "final";
      const eodDate = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date(now - back * 86400000));
      return { token: `eod:${eodDate}:${eodPhase}`, query: `?eod=${encodeURIComponent(`${eodDate}:${eodPhase}`)}` };
    } catch (_) {
      const slot = Math.floor(now / SLOT_MS) * SLOT_MS;
      return { token: `intraday:${slot}`, query: `?slot=${slot}` };
    }
  }

  function getCopyLabel(mode) {
    if (mode === "morning") return "Copy Market Outlook";
    if (mode === "eod") return "Copy Market Snapshot";
    return "Copy Market Live";
  }

  function buildCopyText(data) {
    if (!data) return "";
    const lines = [];
    lines.push(`${data.buttonLabel || "Market Mood"} | ${data.timestampLabel || data.updatedIst || ""}`);
    if (data.mode === "morning" || data.mode === "eod") {
      lines.push("Reviewed by Meenugula Gowrishankar");
    }
    lines.push(`Mood: ${data.mood || "Range-Bound"}`);
    if (data.headline) lines.push("", data.headline);
    if (data.analysis) lines.push("", String(data.analysis).trim());

    const md = data.marketData || {};
    if (data.mode === "morning" && Array.isArray(md.globalCues) && md.globalCues.length > 0) {
      lines.push("", "Overnight Global & GIFT Nifty Cues:");
      md.globalCues.forEach(function (c) {
        lines.push(`- ${c.name}: ${fmtVal(c.last, 0)} (${fmtPct(c.changePct)})`);
      });
    }
    if (Array.isArray(data.stocksToWatch) && data.stocksToWatch.length > 0) {
      lines.push("", "Stocks to Watch:");
      data.stocksToWatch.forEach(function (w) {
        lines.push(`- ${w.symbol}: ${w.note}`);
      });
    }
    if (data.mode !== "morning" && Array.isArray(md.indices) && md.indices.length > 0) {
      const b = md.breadth && md.breadth.adv != null && md.breadth.dec != null
        ? ` (Nifty 50 Breadth: ${md.breadth.adv} Advances / ${md.breadth.dec} Declines)`
        : "";
      lines.push("", `Indian Indices (NSE & BSE)${b}:`);
      md.indices.slice().sort(function (a, b2) { return (Number(b2.changePct) || 0) - (Number(a.changePct) || 0); }).forEach(function (ix) {
        const isVix = String(ix.name || "").toUpperCase() === "INDIA VIX";
        lines.push(`- ${ix.name}: ${fmtVal(ix.last, isVix ? 2 : 0)} (${fmtPct(ix.changePct)})`);
      });
    }
    if (data.mode !== "morning" && Array.isArray(md.sectors) && md.sectors.length > 0) {
      lines.push("", "Sectoral Gainers & Laggards:");
      md.sectors.forEach(function (s) {
        lines.push(`- ${s.name}: ${fmtPct(s.changePct)}`);
      });
    }
    if (data.mode !== "morning" && Array.isArray(md.stockGainers) && md.stockGainers.length > 0) {
      lines.push("", "Top 5 Gainers:");
      md.stockGainers.forEach(function (s) {
        lines.push(`- ${s.symbol}: Rs ${fmtVal(s.last, 2)} (${fmtPct(s.changePct)})`);
      });
    }
    if (data.mode !== "morning" && Array.isArray(md.stockLosers) && md.stockLosers.length > 0) {
      lines.push("", "Top 5 Losers:");
      md.stockLosers.forEach(function (s) {
        lines.push(`- ${s.symbol}: Rs ${fmtVal(s.last, 2)} (${fmtPct(s.changePct)})`);
      });
    }
    if (data.mode !== "morning" && Array.isArray(md.commoditiesFx) && md.commoditiesFx.length > 0) {
      lines.push("", "Commodities & USD/INR:");
      md.commoditiesFx.forEach(function (c) {
        const valStr = typeof c.last === "number" ? `${c.unit}${c.last.toFixed(2)}` : "N/A";
        lines.push(`- ${c.name}: ${valStr} (${fmtPct(c.changePct)})`);
      });
    }
    if (Array.isArray(data.filings) && data.filings.length > 0) {
      lines.push("", "Recent Market Filings (NSE):");
      data.filings.forEach(function (f) {
        lines.push(`- ${f.symbol}: ${f.summary}`);
      });
    }
    return lines.join("\n");
  }

  function formatAnalysisParagraphs(rawText) {
    const lines = String(rawText || "")
      .split(/\r?\n+/)
      .map(function (p) { return p.trim(); })
      .filter(Boolean);
    const out = [];
    lines.forEach(function (block) {
      if (block.length <= 450) {
        out.push(block);
        return;
      }
      const sentences = block.split(/(?<=[.!?])\s+(?=[A-Z0-9])/);
      let chunk = "";
      sentences.forEach(function (s) {
        const next = chunk ? chunk + " " + s : s;
        if (chunk && next.length > 420) {
          out.push(chunk);
          chunk = s;
        } else {
          chunk = next;
        }
      });
      if (chunk) out.push(chunk);
    });
    return out;
  }

  function renderData(data) {
    if (!data) return;
    latestData = data;
    if (titleEl) titleEl.textContent = data.buttonLabel || "Powered by Stocks 360 AI Market Tracking Desk";
    if (tsEl) tsEl.textContent = data.timestampLabel || data.updatedIst || "";
    if (copyBtnEl) copyBtnEl.textContent = getCopyLabel(data.mode);
    if (badgeEl) {
      const palette = getMoodBadgeColors(data.mood);
      badgeEl.textContent = data.mood || "Range-Bound";
      badgeEl.style.background = palette.bg;
      badgeEl.style.color = palette.color;
      badgeEl.style.borderColor = palette.border;
    }

    if (viewNoteEl) {
      if (requestedView === "live" && data.mode !== "intraday") {
        viewNoteEl.textContent = "Stock Market Live updates every 30 minutes from 09:15 AM to 03:45 PM IST on NSE trading days (excluding weekends & market holidays). Showing the latest Market Snapshot below.";
        viewNoteEl.hidden = false;
      } else if (requestedView === "outlook" && data.mode !== "morning") {
        viewNoteEl.textContent = "Morning Market Outlook publishes at 06:30 AM IST on trading days. Showing the latest market briefing below.";
        viewNoteEl.hidden = false;
      } else {
        viewNoteEl.hidden = true;
      }
    }

    const isLiveFeedActive = data.mode === "intraday" && Array.isArray(data.liveFeed) && data.liveFeed.length > 0;
    if (liveFeedEl && singleArticleEl) {
      if (isLiveFeedActive) {
        liveFeedEl.hidden = false;
        liveFeedEl.style.display = "flex";
        singleArticleEl.hidden = true;
        liveFeedEl.innerHTML = data.liveFeed.map(function (item) {
          const palette = getMoodBadgeColors(item.mood);
          const paras = formatAnalysisParagraphs(item.analysis);
          return `<article style="padding:16px 18px; background:#f8fafc; border:1px solid #e2e8f0; border-radius:12px;">
            <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:8px; margin-bottom:10px;">
              <h2 style="margin:0; font-size:1.05rem; font-weight:800; color:#0f172a;">${esc(item.updatedIst || "Live Update")}</h2>
              <span style="font-size:0.78rem; font-weight:700; padding:3px 10px; border-radius:999px; background:${palette.bg}; color:${palette.color}; border:1px solid ${palette.border};">${esc(item.mood || "Range-Bound")}</span>
            </div>
            ${item.headline ? `<p style="margin:0 0 10px 0; font-size:1.02rem; font-weight:700; color:#0f172a; line-height:1.4; overflow-wrap:break-word;">${esc(item.headline)}</p>` : ""}
            <div style="display:flex; flex-direction:column; gap:10px; font-size:0.96rem; color:#1e293b; line-height:1.7; overflow-wrap:break-word;">
              ${paras.map(function (p) { return `<p style="margin:0; overflow-wrap:break-word;">${esc(p)}</p>`; }).join("")}
            </div>
          </article>`;
        }).join("");
      } else {
        liveFeedEl.hidden = true;
        liveFeedEl.style.display = "none";
        liveFeedEl.innerHTML = "";
        singleArticleEl.hidden = false;
      }
    }

    if (bylineEl) {
      bylineEl.hidden = !(data.mode === "morning" || data.mode === "eod");
    }
    if (headlineEl) {
      headlineEl.textContent = data.headline || "";
      headlineEl.hidden = !data.headline;
    }
    if (bodyEl) {
      const paragraphs = formatAnalysisParagraphs(data.analysis);
      bodyEl.innerHTML = paragraphs.map(function (p) {
        return `<p style="margin:0; overflow-wrap:break-word;">${esc(p)}</p>`;
      }).join("");
    }

    const md = data.marketData || {};
    const isMorning = data.mode === "morning";
    if (globalSecEl) {
      globalSecEl.hidden = true;
      globalSecEl.style.display = "none";
    }

    if (watchSecEl && watchListEl) {
      const watchItems = Array.isArray(data.stocksToWatch) ? data.stocksToWatch : [];
      if (watchItems.length > 0) {
        watchSecEl.hidden = false;
        watchListEl.innerHTML = watchItems.map(function (w) {
          return `<div style="padding:10px 12px; background:#f8fafc; border:1px solid #e2e8f0; border-radius:10px;">
            <h3 style="margin:0 0 4px 0; font-size:0.95rem;"><a href="index.html?symbol=${encodeURIComponent(w.symbol)}" style="color:#1d4ed8; text-decoration:none;">${esc(w.symbol)}</a></h3>
            <p style="margin:0; font-size:0.88rem; color:#1e293b; line-height:1.5;">${esc(w.note)}</p>
          </div>`;
        }).join("");
      } else {
        watchSecEl.hidden = true;
      }
    }

    if (indicesSectorsSecEl) {
      indicesSectorsSecEl.hidden = isMorning;
      indicesSectorsSecEl.style.display = isMorning ? "none" : "grid";
    }
    if (breadthEl && md.breadth && md.breadth.adv != null && md.breadth.dec != null) {
      breadthEl.textContent = `Nifty 50 Breadth: ${md.breadth.adv} Advances / ${md.breadth.dec} Declines`;
    }

    if (indicesBodyEl) {
      const indices = Array.isArray(md.indices) ? md.indices : [];
      const sortedIndices = indices.slice().sort(function (a, b) {
        return (Number(b.changePct) || 0) - (Number(a.changePct) || 0);
      });
      indicesBodyEl.innerHTML = sortedIndices.map(function (ix) {
        const isVix = String(ix.name || "").toUpperCase() === "INDIA VIX";
        return `<tr style="border-bottom:1px solid #f1f5f9;">
          <td style="padding:7px 4px; font-weight:700; color:#0f172a;">${esc(ix.name)}</td>
          <td style="padding:7px 4px; text-align:right; color:#334155;">${fmtVal(ix.last, isVix ? 2 : 0)}</td>
          <td style="padding:7px 4px; text-align:right; font-weight:700; color:${pctColor(ix.changePct)};">${fmtPct(ix.changePct)}</td>
        </tr>`;
      }).join("") || `<tr><td colspan="3" style="padding:8px 4px; color:#64748b;">Index data unavailable.</td></tr>`;
    }

    if (sectorsBodyEl) {
      const sectors = Array.isArray(md.sectors) ? md.sectors : [];
      sectorsBodyEl.innerHTML = sectors.map(function (sec) {
        return `<tr style="border-bottom:1px solid #f1f5f9;">
          <td style="padding:7px 4px; font-weight:700; color:#0f172a;">${esc(sec.name)}</td>
          <td style="padding:7px 4px; text-align:right; font-weight:700; color:${pctColor(sec.changePct)};">${fmtPct(sec.changePct)}</td>
        </tr>`;
      }).join("") || `<tr><td colspan="2" style="padding:8px 4px; color:#64748b;">Sector data unavailable.</td></tr>`;
    }

    function renderMovers(listEl, rows) {
      if (!listEl) return;
      const items = Array.isArray(rows) ? rows : [];
      listEl.innerHTML = items.map(function (s) {
        const sym = esc(s.symbol);
        const price = s.last != null ? `Rs ${fmtVal(s.last, 2)}` : "";
        return `<li>
          <a href="index.html?symbol=${encodeURIComponent(s.symbol)}" style="font-weight:800; color:#1d4ed8; text-decoration:none;">${sym}</a>
          ${price ? `<span style="color:#475569; margin-left:6px;">${price}</span>` : ""}
          <strong style="color:${pctColor(s.changePct)}; margin-left:6px;">${fmtPct(s.changePct)}</strong>
        </li>`;
      }).join("") || `<li style="color:#64748b;">No mover data available.</li>`;
    }
    const hasGainers = Array.isArray(md.stockGainers) && md.stockGainers.length > 0;
    const hasLosers = Array.isArray(md.stockLosers) && md.stockLosers.length > 0;
    if (moversSecEl) {
      const showMovers = !isMorning && (hasGainers || hasLosers);
      moversSecEl.hidden = !showMovers;
      moversSecEl.style.display = showMovers ? "grid" : "none";
    }
    renderMovers(gainersListEl, md.stockGainers);
    renderMovers(losersListEl, md.stockLosers);

    if (commSecEl && commGridEl) {
      const commList = !isMorning && Array.isArray(md.commoditiesFx) ? md.commoditiesFx : [];
      if (commList.length > 0) {
        commSecEl.hidden = false;
        commSecEl.style.display = "block";
        commGridEl.innerHTML = commList.map(function (c) {
          const valStr = typeof c.last === "number" ? `${esc(c.unit)}${c.last.toFixed(2)}` : "N/A";
          return `<div style="padding:10px 12px; background:#f8fafc; border:1px solid #e2e8f0; border-radius:10px;">
            <div style="font-size:0.8rem; font-weight:700; color:#475569;">${esc(c.name)}</div>
            <div style="font-size:1rem; font-weight:800; color:#0f172a; margin-top:2px;">${valStr} <span style="font-size:0.86rem; color:${pctColor(c.changePct)};">${fmtPct(c.changePct)}</span></div>
          </div>`;
        }).join("");
      } else {
        commSecEl.hidden = true;
        commSecEl.style.display = "none";
      }
    }

    if (filingsListEl) {
      const filings = Array.isArray(data.filings) ? data.filings : [];
      const filingsSec = filingsListEl.closest("section");
      if (isMorning || filings.length === 0) {
        if (filingsSec) filingsSec.hidden = true;
        filingsListEl.innerHTML = "";
      } else {
        if (filingsSec) filingsSec.hidden = false;
        filingsListEl.innerHTML = filings.map(function (f) {
          return `<li>
            <a href="index.html?symbol=${encodeURIComponent(f.symbol)}" style="font-weight:800; color:#1d4ed8; text-decoration:none;">${esc(f.symbol)}</a>: ${esc(f.summary)}
          </li>`;
        }).join("");
      }
    }
  }

  if (copyBtnEl) {
    copyBtnEl.addEventListener("click", async function () {
      const txt = buildCopyText(latestData);
      if (!txt) return;
      let copied = false;
      try {
        if (navigator.clipboard && typeof navigator.clipboard.writeText === "function") {
          await navigator.clipboard.writeText(txt);
          copied = true;
        }
      } catch (_) {}
      if (!copied) {
        try {
          const ta = document.createElement("textarea");
          ta.value = txt;
          ta.setAttribute("readonly", "");
          ta.style.position = "fixed";
          ta.style.opacity = "0";
          document.body.appendChild(ta);
          ta.select();
          copied = document.execCommand("copy");
          document.body.removeChild(ta);
        } catch (_) {}
      }
      if (copyStatusEl) {
        copyStatusEl.textContent = copied ? "Copied to clipboard" : "Copy failed";
        setTimeout(function () {
          if (copyStatusEl) copyStatusEl.textContent = "";
        }, 3000);
      }
    });
  }

  try {
    const cached = JSON.parse(localStorage.getItem(CACHE_KEY) || "null");
    if (cached && cached.data && cached.data.analysis) {
      renderData(cached.data);
    }
  } catch (_) {}

  const st = getIstQuery();
  fetch(`${API_URL}${st.query}`, { cache: "no-store" })
    .then(function (res) { return res.ok ? res.json() : null; })
    .then(function (data) {
      if (data && data.analysis) {
        try {
          localStorage.setItem(CACHE_KEY, JSON.stringify({ cacheToken: st.token, data: data }));
        } catch (_) {}
        renderData(data);
      }
    })
    .catch(function () {});
});
