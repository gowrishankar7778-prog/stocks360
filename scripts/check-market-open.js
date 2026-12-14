#!/usr/bin/env node
/**
 * Market Open, Midnight-Rollover & Dataset Idempotency Gate for GitHub Actions Workflows
 * --------------------------------------------------------------------------------------
 * 1. Maintains and reads `data/market/nse-holidays.json` (official NSE CM trading holidays).
 * 2. Determines the target EOD trading session date in IST (Asia/Kolkata, UTC+5:30).
 *    - If a scheduled evening workflow is delayed by GitHub Actions past midnight IST
 *      (running between 00:00 and 08:59 AM IST before the 9:15 AM market open), it
 *      automatically evaluates the PREVIOUS IST calendar date as the target EOD session
 *      so Friday night delays into Saturday morning are never falsely skipped.
 * 3. Checks if the target session is a weekend (Saturday/Sunday) or an official NSE holiday.
 * 4. Optional `--workflow=stock|deals|mf` inspects the actual committed datasets so
 *    staggered backup crons skip in <1s once the target session's official exchange data
 *    is already synchronized.
 * 5. Writes `is_open=true|false`, `only_delivery=true|false`, `ist_date`, and `reason`
 *    to `$GITHUB_OUTPUT`.
 */

const fs = require('fs');
const path = require('path');

const ROOT_DIR = path.join(__dirname, '..');
const HOLIDAYS_FILE = path.join(ROOT_DIR, 'data', 'market', 'nse-holidays.json');
const SCREENER_INDEX_FILE = path.join(ROOT_DIR, 'js', 'screener-index.js');
const DEALS_FILE = path.join(ROOT_DIR, 'data', 'market', 'bulk-block-deals.json');
const MF_FILE = path.join(ROOT_DIR, 'data', 'mutual-funds', 'top-mutual-funds.json');
const NSE_HOLIDAY_API = 'https://www.nseindia.com/api/holiday-master?type=trading';

const MONTHS = {
  Jan: '01', Feb: '02', Mar: '03', Apr: '04', May: '05', Jun: '06',
  Jul: '07', Aug: '08', Sep: '09', Oct: '10', Nov: '11', Dec: '12'
};
const MONTH_NAMES_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

function parseNseDateToIso(tradingDate) {
  const parts = String(tradingDate || '').trim().split('-');
  if (parts.length !== 3) return null;
  const [dd, mon, yyyy] = parts;
  const mm = MONTHS[mon];
  if (!mm) return null;
  return `${yyyy}-${mm}-${dd.padStart(2, '0')}`;
}

function isoToDdMonYyyy(isoDate, upper = false) {
  const [yyyy, mm, dd] = String(isoDate || '').split('-');
  const mon = MONTH_NAMES_SHORT[Number(mm) - 1] || 'Jan';
  return `${dd}-${upper ? mon.toUpperCase() : mon}-${yyyy}`;
}

function getTargetEodSessionIst(overrideDate) {
  const dayNames = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
  if (overrideDate && /^\d{4}-\d{2}-\d{2}$/.test(overrideDate)) {
    const [y, m, d] = overrideDate.split('-').map(Number);
    const dt = new Date(Date.UTC(y, m - 1, d, 18, 0, 0));
    const dayOfWeek = dt.getUTCDay();
    return {
      isoDate: overrideDate,
      year: y,
      dayOfWeek,
      dayName: dayNames[dayOfWeek],
      istHour: 18,
      istMinute: 0,
      rolledBackFromEarlyMorning: false
    };
  }

  const now = new Date();
  const rawIstMs = now.getTime() + (5.5 * 60 * 60 * 1000);
  const rawIst = new Date(rawIstMs);
  const istHour = rawIst.getUTCHours();
  const istMinute = rawIst.getUTCMinutes();

  // Any EOD sync running between 00:00 and 08:59 AM IST is syncing the previous day's session
  const rolledBackFromEarlyMorning = istHour < 9;
  const targetIst = rolledBackFromEarlyMorning ? new Date(rawIstMs - 86400000) : rawIst;

  const year = targetIst.getUTCFullYear();
  const month = String(targetIst.getUTCMonth() + 1).padStart(2, '0');
  const day = String(targetIst.getUTCDate()).padStart(2, '0');
  const dayOfWeek = targetIst.getUTCDay();

  return {
    isoDate: `${year}-${month}-${day}`,
    year,
    dayOfWeek,
    dayName: dayNames[dayOfWeek],
    istHour,
    istMinute,
    rolledBackFromEarlyMorning
  };
}

async function syncHolidaysFromNse() {
  console.log(`Fetching official NSE trading holidays from ${NSE_HOLIDAY_API}...`);
  const res = await fetch(NSE_HOLIDAY_API, {
    headers: {
      'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
      'Accept': 'application/json, text/plain, */*',
      'Referer': 'https://www.nseindia.com/resources/exchange-communication-holidays'
    }
  });

  if (!res.ok) {
    throw new Error(`NSE Holiday API returned HTTP ${res.status}`);
  }

  const data = await res.json();
  const cmList = Array.isArray(data.CM) ? data.CM : [];
  if (cmList.length === 0) {
    throw new Error('NSE Holiday API returned empty CM (Equities) list');
  }

  const holidays = cmList
    .map((item) => {
      const isoDate = parseNseDateToIso(item.tradingDate);
      if (!isoDate) return null;
      return {
        date: isoDate,
        tradingDate: item.tradingDate,
        weekDay: item.weekDay,
        description: String(item.description || '').trim()
      };
    })
    .filter(Boolean);

  const years = [...new Set(holidays.map((h) => Number(h.date.slice(0, 4))))].sort();

  const payload = {
    source: 'NSE Official Trading Holiday Master (CM - Capital Market / Equities)',
    endpoint: NSE_HOLIDAY_API,
    years,
    updatedAt: new Date().toISOString(),
    count: holidays.length,
    holidays
  };

  fs.mkdirSync(path.dirname(HOLIDAYS_FILE), { recursive: true });
  fs.writeFileSync(HOLIDAYS_FILE, JSON.stringify(payload, null, 2) + '\n', 'utf8');
  console.log(`Saved ${holidays.length} NSE trading holidays to ${path.relative(process.cwd(), HOLIDAYS_FILE)}`);
  return payload;
}

function loadLocalHolidays() {
  if (!fs.existsSync(HOLIDAYS_FILE)) return null;
  try {
    return JSON.parse(fs.readFileSync(HOLIDAYS_FILE, 'utf8'));
  } catch (err) {
    console.warn(`Warning: Failed to parse ${HOLIDAYS_FILE}: ${err.message}`);
    return null;
  }
}

function checkWorkflowDatasetState(workflow, ist) {
  const targetIso = ist.isoDate;
  // After 6:28 PM IST (or on rolled-back early morning runs), NSE sec_bhavdata_full delivery should also be ready
  const deliveryWindowReached = ist.rolledBackFromEarlyMorning || (ist.istHour * 60 + ist.istMinute >= 18 * 60 + 28);

  if (workflow === 'stock') {
    try {
      if (!fs.existsSync(SCREENER_INDEX_FILE)) return { alreadySynced: false, onlyDelivery: false };
      const head = fs.readFileSync(SCREENER_INDEX_FILE, 'utf8').slice(0, 600);
      const bhavMatch = head.match(/bhav=(\d{4}-\d{2}-\d{2})/);
      const delivMatch = head.match(/delivery=(\d{4}-\d{2}-\d{2}|pending)/);
      const syncedBhav = bhavMatch ? bhavMatch[1] : '';
      const syncedDeliv = delivMatch ? delivMatch[1] : '';

      if (syncedBhav === targetIso) {
        let fiiDiiSynced = false;
        try {
          const mpPath = path.join(ROOT_DIR, 'data', 'market-pulse.json');
          if (fs.existsSync(mpPath)) {
            const mp = JSON.parse(fs.readFileSync(mpPath, 'utf8'));
            fiiDiiSynced = Boolean(mp && mp.fiiDiiLatest && mp.fiiDiiLatest.date === targetIso);
          }
        } catch (_) {}
        const fiiWindowReached = ist.rolledBackFromEarlyMorning || (ist.istHour * 60 + ist.istMinute >= 19 * 60);

        if ((!deliveryWindowReached || syncedDeliv === targetIso) && (!fiiWindowReached || fiiDiiSynced)) {
          return {
            alreadySynced: true,
            onlyDelivery: false,
            detail: `Stock Bhavcopy (${syncedBhav}), delivery (${syncedDeliv}) & FII/DII already synced`
          };
        }
        return {
          alreadySynced: false,
          onlyDelivery: true,
          detail: fiiDiiSynced
            ? `Bhavcopy (${syncedBhav}) already synced; running fast evening pass to capture official 6:25 PM NSE Delivery data`
            : `Bhavcopy (${syncedBhav}) & delivery synced; running fast pass to capture official NSE FII/DII data for ${targetIso}`
        };
      }
    } catch (_) {}
    return { alreadySynced: false, onlyDelivery: false };
  }

  if (workflow === 'deals') {
    try {
      if (!fs.existsSync(DEALS_FILE)) return { alreadySynced: false, onlyDelivery: false };
      const head = fs.readFileSync(DEALS_FILE, 'utf8').slice(0, 600);
      const expected = isoToDdMonYyyy(targetIso, true); // e.g. "30-NOV-2026"
      if (head.includes(`"latestTradeDate": "${expected}"`)) {
        const pulseFile = path.join(ROOT_DIR, 'data', 'market-pulse.json');
        let fiiSynced = false;
        try {
          if (fs.existsSync(pulseFile)) {
            const pulseHead = fs.readFileSync(pulseFile, 'utf8').slice(0, 600);
            fiiSynced = pulseHead.includes(`"date": "${targetIso}"`);
          }
        } catch (_) {}
        if (fiiSynced) {
          return {
            alreadySynced: true,
            onlyDelivery: false,
            detail: `NSE Bulk & Block Deals and FII/DII already synced for ${expected}`
          };
        }
      }
    } catch (_) {}
    return { alreadySynced: false, onlyDelivery: false };
  }

  if (workflow === 'mf') {
    try {
      if (!fs.existsSync(MF_FILE)) return { alreadySynced: false, onlyDelivery: false };
      const data = JSON.parse(fs.readFileSync(MF_FILE, 'utf8'));
      const funds = Array.isArray(data.funds) ? data.funds : [];
      if (funds.length > 50) {
        const expected = isoToDdMonYyyy(targetIso, false); // e.g. "30-Nov-2026"
        const sample = funds.slice(0, 200);
        const updatedCount = sample.filter((f) => f && f.navDate === expected).length;
        const ratio = updatedCount / sample.length;
        if (ratio >= 0.65) {
          return {
            alreadySynced: true,
            onlyDelivery: false,
            detail: `AMFI Mutual Fund NAVs already synced for ${expected} (${Math.round(ratio * 100)}% of flagship schemes at ${expected})`
          };
        }
      }
    } catch (_) {}
    return { alreadySynced: false, onlyDelivery: false };
  }

  return { alreadySynced: false, onlyDelivery: false };
}

function writeGithubOutput(key, value) {
  const outputPath = process.env.GITHUB_OUTPUT;
  if (outputPath) {
    fs.appendFileSync(outputPath, `${key}=${value}\n`, 'utf8');
  }
}

async function main() {
  const args = process.argv.slice(2);
  const doSync = args.includes('--sync');
  const dateArg = args.find((a) => a.startsWith('--date='));
  const overrideDate = dateArg ? dateArg.split('=')[1] : null;
  const wfArg = args.find((a) => a.startsWith('--workflow='));
  const workflow = wfArg ? wfArg.split('=')[1].trim() : null;

  if (doSync) {
    await syncHolidaysFromNse();
    if (!dateArg && args.length === 1) {
      return;
    }
  }

  const ist = getTargetEodSessionIst(overrideDate);
  if (ist.rolledBackFromEarlyMorning) {
    console.log(
      `Early-morning IST run (${String(ist.istHour).padStart(2, '0')}:${String(ist.istMinute).padStart(2, '0')} IST < 09:00 AM): ` +
      `evaluating previous EOD trading session ${ist.isoDate} (${ist.dayName}).`
    );
  }

  let holidayData = loadLocalHolidays();
  const coversYear = holidayData && Array.isArray(holidayData.years) && holidayData.years.includes(ist.year);
  if (!coversYear) {
    try {
      holidayData = await syncHolidaysFromNse();
    } catch (err) {
      console.warn(`Could not refresh NSE holiday list: ${err.message}. Falling back to local file if present.`);
    }
  }

  const isWeekend = ist.dayOfWeek === 0 || ist.dayOfWeek === 6;
  const holidays = Array.isArray(holidayData?.holidays) ? holidayData.holidays : [];
  const matchedHoliday = holidays.find((h) => h.date === ist.isoDate);

  const isManualDispatch = process.env.GITHUB_EVENT_NAME === 'workflow_dispatch';
  let isOpen = !isWeekend && !matchedHoliday;
  let onlyDelivery = false;
  let reason = 'Regular NSE/BSE trading day';

  if (isWeekend) {
    reason = `Weekend (${ist.dayName})`;
  } else if (matchedHoliday) {
    reason = `NSE Trading Holiday: ${matchedHoliday.description} (${matchedHoliday.tradingDate})`;
  }

  if (isOpen && workflow && !isManualDispatch) {
    const ds = checkWorkflowDatasetState(workflow, ist);
    if (ds.alreadySynced) {
      isOpen = false;
      reason = ds.detail;
    } else if (ds.onlyDelivery) {
      onlyDelivery = true;
      reason = ds.detail;
    }
  }

  console.log(`Target EOD Session: ${ist.isoDate} (${ist.dayName})`);
  console.log(`Execution Decision: ${isOpen ? (onlyDelivery ? 'OPEN (FAST DELIVERY PASS)' : 'OPEN') : 'SKIP'} — ${reason}`);

  if (!isOpen && isManualDispatch) {
    console.log('Manual workflow_dispatch detected: overriding gate so manual run proceeds.');
    isOpen = true;
    onlyDelivery = false;
  }

  writeGithubOutput('is_open', isOpen ? 'true' : 'false');
  writeGithubOutput('only_delivery', onlyDelivery ? 'true' : 'false');
  writeGithubOutput('reason', reason);
  writeGithubOutput('ist_date', ist.isoDate);
}

main().catch((err) => {
  console.error('Market check failed:', err);
  writeGithubOutput('is_open', 'true');
  writeGithubOutput('only_delivery', 'false');
  process.exit(0);
});
