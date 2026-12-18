#!/usr/bin/env node
"use strict";

/**
 * Pre-warms newly added Concall AI Summaries in Cloudflare KV
 * so the first user sees an instant cached response.
 */

const fs = require("fs");
const path = require("path");
const { execSync } = require("child_process");

const ROOT_DIR = path.join(__dirname, "..");
const CONCALLS_DIR = path.join(ROOT_DIR, "data", "concalls");
const WORKER_URL = "https://stocks360-quotes.stocks360-app.workers.dev/api/concall-summary";
const MAX_WARM = 15;

function getChangedConcallFiles() {
  try {
    const out = execSync("git diff --name-only HEAD~1 HEAD -- data/concalls/", { cwd: ROOT_DIR, encoding: "utf8" });
    return out
      .split(/\r?\n/)
      .map((s) => s.trim())
      .filter((s) => s.endsWith(".json"));
  } catch (_) {
    return [];
  }
}

function getTodayIsoIst() {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Kolkata",
    year: "numeric",
    month: "2-digit",
    day: "2-digit"
  }).format(new Date());
}

async function main() {
  const changedFiles = getChangedConcallFiles();
  if (changedFiles.length === 0) {
    console.log("No new concall shard changes in latest commit; skipping pre-warm.");
    return;
  }

  const todayIso = getTodayIsoIst();
  const candidates = [];

  for (const rel of changedFiles) {
    const full = path.join(ROOT_DIR, rel);
    if (!fs.existsSync(full)) continue;
    let shard;
    try { shard = JSON.parse(fs.readFileSync(full, "utf8")); } catch (_) { continue; }
    for (const [sym, entry] of Object.entries(shard || {})) {
      const list = Array.isArray(entry) ? entry : (entry && Array.isArray(entry.concalls) ? entry.concalls : []);
      if (list.length === 0) continue;
      const latest = list[0];
      if (!latest || !latest.pdfUrl) continue;
      const dt = String(latest.date || latest.sortDate || "").slice(0, 10);
      // Warm if dated today (or recent 3 days when newly added)
      if (!dt || dt >= todayIso || changedFiles.length <= 5) {
        candidates.push({
          symbol: sym,
          quarter: latest.quarter || latest.period || "Latest",
          pdfUrl: latest.pdfUrl,
          companyName: latest.companyName || (entry && entry.companyName) || sym
        });
      }
    }
  }

  const batch = candidates.slice(0, MAX_WARM);
  console.log(`Pre-warming ${batch.length} new concall AI summaries...`);
  let warmed = 0;
  for (const item of batch) {
    try {
      const res = await fetch(WORKER_URL, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(item),
        signal: AbortSignal.timeout(75000)
      });
      if (res.ok) {
        const j = await res.json().catch(() => ({}));
        warmed++;
        console.log(`  ✓ ${item.symbol} (${item.quarter}) — ${j.cached ? "already cached" : `warmed via ${j.provider || "AI"}`}`);
      } else {
        console.log(`  ! ${item.symbol} HTTP ${res.status}`);
      }
    } catch (err) {
      console.log(`  ! ${item.symbol} skipped: ${err.message}`);
    }
  }
  console.log(`Concall pre-warm complete (${warmed}/${batch.length}).`);
}

main().catch((err) => {
  console.error("Concall pre-warm notice:", err.message);
  process.exit(0);
});
