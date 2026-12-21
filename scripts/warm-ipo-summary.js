/**
 * Warms the Cloudflare Worker KV cache (/api/ipo-summary) with the latest
 * EOD Mainboard & SME IPO AI summary.
 * Intended to run after daily-deals-sync commits new EOD IPO disclosures.
 */
const fs = require("fs");
const path = require("path");
const StocksIpoTracker = require("../js/ipo-tracker.js");

const IPO_SUMMARY_API_URL =
  process.env.IPO_SUMMARY_API_URL ||
  "https://stocks360-quotes.stocks360-app.workers.dev/api/ipo-summary";

function readJsonSafe(relPath) {
  const fullPath = path.resolve(__dirname, "..", relPath);
  if (!fs.existsSync(fullPath)) return null;
  return JSON.parse(fs.readFileSync(fullPath, "utf8"));
}

async function main() {
  const ipoPayload = readJsonSafe("data/market/ipo-tracker.json");
  if (!ipoPayload) {
    console.log("No ipo-tracker.json found; skipping IPO AI summary warm.");
    return;
  }

  const signals = StocksIpoTracker.computeIpoSignals(ipoPayload);
  console.log(`Warming /api/ipo-summary for EOD=${signals.eodDateKey || "--"}...`);

  const res = await fetch(IPO_SUMMARY_API_URL, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      eodDateKey: signals.eodDateKey,
      force: true,
      notifyTelegram: true,
      signals
    })
  });

  if (!res.ok) {
    const bodyText = await res.text().catch(() => "");
    throw new Error(`HTTP ${res.status}: ${bodyText.slice(0, 240)}`);
  }

  const data = await res.json();
  console.log(
    `✓ IPO AI summary warmed (provider=${data.provider || "unknown"}, cached=${Boolean(data.cached)}, grounded=${data.newsGroundedCount || 0}): ${data.headline || "OK"}`
  );
}

main().catch((err) => {
  console.error("Warm IPO summary failed:", err && err.message ? err.message : err);
  process.exit(1);
});
