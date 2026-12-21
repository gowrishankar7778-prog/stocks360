/**
 * Warms the Cloudflare Worker KV cache (/api/deals-summary) with the latest
 * EOD Bulk/Block Deals + SEBI PIT Insider Trading AI summary.
 * Intended to run after daily-deals-sync commits new EOD disclosures.
 */
const fs = require("fs");
const path = require("path");
const StocksDeals = require("../js/deals.js");

const DEALS_SUMMARY_API_URL =
  process.env.DEALS_SUMMARY_API_URL ||
  "https://stocks360-quotes.stocks360-app.workers.dev/api/deals-summary";

function readJsonSafe(relPath) {
  const fullPath = path.resolve(__dirname, "..", relPath);
  if (!fs.existsSync(fullPath)) return null;
  return JSON.parse(fs.readFileSync(fullPath, "utf8"));
}

async function main() {
  const dealsPayload = readJsonSafe("data/market/bulk-block-deals.json");
  const insiderPayload = readJsonSafe("data/market/insider-trading.json");

  if (!dealsPayload || !Array.isArray(dealsPayload.deals) || dealsPayload.deals.length === 0) {
    console.log("No deals payload found; skipping deals AI summary warm.");
    return;
  }

  const signals = StocksDeals.computeConvictionSignals(dealsPayload, insiderPayload);
  console.log(
    `Warming /api/deals-summary for Deals=${signals.dealDate || "--"} Insider=${signals.insiderDate || "--"}...`
  );

  const res = await fetch(DEALS_SUMMARY_API_URL, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      dealDate: signals.dealDate,
      insiderDate: signals.insiderDate,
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
    `✓ Deals AI summary warmed (provider=${data.provider || "unknown"}, cached=${Boolean(data.cached)}): ${data.headline || "OK"}`
  );
}

main().catch((err) => {
  console.error("Warm deals summary failed:", err && err.message ? err.message : err);
  process.exit(1);
});
