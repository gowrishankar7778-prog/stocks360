#!/usr/bin/env node
/**
 * Purges the Cloudflare edge cache for stocks360.in after a deployment.
 * Requires GitHub Secrets: CLOUDFLARE_ZONE_ID and CLOUDFLARE_API_TOKEN (Zone:Cache Purge:Edit).
 * If secrets are not configured yet, logs a clear notice and exits 0.
 */

async function main() {
  const zoneId = (process.env.CLOUDFLARE_ZONE_ID || '').trim();
  const apiToken = (process.env.CLOUDFLARE_API_TOKEN || '').trim();

  if (!zoneId || !apiToken) {
    console.log(
      'Notice: CLOUDFLARE_ZONE_ID / CLOUDFLARE_API_TOKEN not set; skipping Cloudflare edge cache purge.'
    );
    return;
  }

  const url = `https://api.cloudflare.com/client/v4/zones/${encodeURIComponent(zoneId)}/purge_cache`;
  const res = await fetch(url, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${apiToken}`,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({ purge_everything: true })
  });

  const data = await res.json().catch(() => null);
  if (!res.ok || !data || data.success !== true) {
    console.error('Cloudflare cache purge failed:', res.status, JSON.stringify(data));
    process.exit(1);
  }

  console.log('✓ Purged Cloudflare edge cache for zone:', zoneId);
}

main().catch((err) => {
  console.error('Cloudflare cache purge error:', err && err.message ? err.message : err);
  process.exit(1);
});
