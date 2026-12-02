#!/usr/bin/env python3
"""
Stocks 360 - Daily US Stocks EOD & Rotating Fundamentals Sync
- Runs daily at 6:00 AM IST (00:30 UTC) via GitHub Actions (including Sunday)
- Step 1: Fetches latest US listed tickers from SEC EDGAR
- Step 2: Bulk-downloads 1Y OHLCV via yfinance for all tickers and computes
          EOD prices, multi-period returns, technicals, and All-US market movers
- Step 3: Updates Fundamentals & Ownership % for 1,000 companies per run (rotating cursor)
"""

import json
import math
import os
import time
import urllib.request
from datetime import datetime, timezone

import numpy as np
import pandas as pd
import yfinance as yf

ROOT_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT_DIR = os.path.join(ROOT_DIR, "data", "us")
EOD_PATH = os.path.join(OUT_DIR, "us-eod-snapshot.json")
FUND_PATH = os.path.join(OUT_DIR, "us-fundamentals.json")
STATE_PATH = os.path.join(OUT_DIR, "us-sync-state.json")

BATCH_SIZE_OHLCV = 400
FUNDAMENTALS_BATCH_SIZE = 1000


def safe_round(val, digits=2):
    if val is None:
        return None
    try:
        f = float(val)
        if not math.isfinite(f):
            return None
        return round(f, digits)
    except Exception:
        return None


def safe_pct(cur, prev):
    if cur is None or prev is None or prev <= 0:
        return None
    return safe_round(((cur - prev) / prev) * 100.0, 2)


def fetch_sec_tickers():
    url = "https://www.sec.gov/files/company_tickers.json"
    req = urllib.request.Request(
        url,
        headers={
            "User-Agent": "Stocks360/1.0 (contact@stocks360.app)",
            "Accept": "application/json",
        },
    )
    with urllib.request.urlopen(req, timeout=30) as resp:
        raw = json.loads(resp.read().decode("utf-8"))

    seen = set()
    tickers = []
    for item in raw.values():
        sym = str(item.get("ticker", "")).strip().upper().replace(".", "-")
        if not sym or sym in seen:
            continue
        seen.add(sym)
        tickers.append(
            {
                "symbol": sym,
                "name": str(item.get("title", "")).strip(),
                "cik": str(item.get("cik_str", "")).zfill(10),
            }
        )
    return tickers


def get_latest_sp500_trade_date():
    try:
        hist = yf.Ticker("^GSPC").history(period="5d", interval="1d")
        if hist is not None and not hist.empty:
            return hist.index[-1].strftime("%Y-%m-%d")
    except Exception:
        pass
    return None


def compute_technicals_from_df(df):
    closes = df["Close"].dropna()
    highs = df["High"].dropna()
    lows = df["Low"].dropna()
    vols = df["Volume"].dropna()

    if len(closes) < 2:
        return None

    c_arr = closes.to_numpy(dtype=float)
    cmp_val = float(c_arr[-1])
    prev_close = float(c_arr[-2])
    day_open = safe_round(df["Open"].iloc[-1])
    day_high = safe_round(df["High"].iloc[-1])
    day_low = safe_round(df["Low"].iloc[-1])
    vol_val = int(vols.iloc[-1]) if len(vols) else 0
    avg_vol10 = int(vols.tail(10).mean()) if len(vols) >= 1 else 0

    high52 = safe_round(highs.max()) if len(highs) else None
    low52 = safe_round(lows.min()) if len(lows) else None

    # Multi-period returns (approx trading days)
    ret_1w = safe_pct(cmp_val, float(c_arr[-6])) if len(c_arr) >= 6 else None
    ret_1m = safe_pct(cmp_val, float(c_arr[-22])) if len(c_arr) >= 22 else None
    ret_3m = safe_pct(cmp_val, float(c_arr[-64])) if len(c_arr) >= 64 else None
    ret_6m = safe_pct(cmp_val, float(c_arr[-127])) if len(c_arr) >= 127 else None
    ret_1y = safe_pct(cmp_val, float(c_arr[0])) if len(c_arr) >= 200 else None

    cur_year = closes.index[-1].year
    ytd_series = closes[closes.index.year == cur_year]
    ret_ytd = safe_pct(cmp_val, float(ytd_series.iloc[0])) if len(ytd_series) >= 2 else None

    # SMAs & EMAs
    sma20 = safe_round(closes.tail(20).mean()) if len(closes) >= 20 else None
    sma50 = safe_round(closes.tail(50).mean()) if len(closes) >= 50 else None
    sma200 = safe_round(closes.tail(200).mean()) if len(closes) >= 200 else None

    ema20 = safe_round(closes.ewm(span=20, adjust=False).mean().iloc[-1]) if len(closes) >= 20 else None
    ema50 = safe_round(closes.ewm(span=50, adjust=False).mean().iloc[-1]) if len(closes) >= 50 else None
    ema200 = safe_round(closes.ewm(span=200, adjust=False).mean().iloc[-1]) if len(closes) >= 200 else None

    # RSI (14)
    rsi14 = None
    if len(closes) >= 15:
        delta = closes.diff()
        gain = delta.clip(lower=0).rolling(14).mean()
        loss = (-delta.clip(upper=0)).rolling(14).mean()
        last_loss = float(loss.iloc[-1]) if pd.notna(loss.iloc[-1]) else 0.0
        last_gain = float(gain.iloc[-1]) if pd.notna(gain.iloc[-1]) else 0.0
        if last_loss == 0:
            rsi14 = 100.0
        else:
            rs = last_gain / last_loss
            rsi14 = safe_round(100.0 - (100.0 / (1.0 + rs)), 2)

    # MACD (12, 26, 9)
    macd_line = macd_signal = macd_hist = None
    if len(closes) >= 35:
        ema12 = closes.ewm(span=12, adjust=False).mean()
        ema26 = closes.ewm(span=26, adjust=False).mean()
        macd_series = ema12 - ema26
        sig_series = macd_series.ewm(span=9, adjust=False).mean()
        macd_line = safe_round(macd_series.iloc[-1], 2)
        macd_signal = safe_round(sig_series.iloc[-1], 2)
        macd_hist = safe_round(macd_series.iloc[-1] - sig_series.iloc[-1], 2)

    # Bollinger Bands (20, 2)
    bb_upper = bb_lower = None
    if len(closes) >= 20:
        std20 = float(closes.tail(20).std())
        if sma20 is not None and math.isfinite(std20):
            bb_upper = safe_round(sma20 + 2 * std20)
            bb_lower = safe_round(sma20 - 2 * std20)

    # ATR (14)
    atr14 = None
    if len(df) >= 15:
        tr1 = df["High"] - df["Low"]
        tr2 = (df["High"] - df["Close"].shift()).abs()
        tr3 = (df["Low"] - df["Close"].shift()).abs()
        tr = pd.concat([tr1, tr2, tr3], axis=1).max(axis=1)
        atr_val = tr.rolling(14).mean().iloc[-1]
        atr14 = safe_round(atr_val, 2)

    day_chg = safe_round(cmp_val - prev_close, 2)
    day_chg_pct = safe_pct(cmp_val, prev_close)

    return {
        "cmp": safe_round(cmp_val),
        "prevClose": safe_round(prev_close),
        "dayOpen": day_open,
        "dayHigh": day_high,
        "dayLow": day_low,
        "dayChange": day_chg,
        "dayChangePct": day_chg_pct,
        "volume": vol_val,
        "avgVol10": avg_vol10,
        "high52": high52,
        "low52": low52,
        "ret1W": ret_1w,
        "ret1M": ret_1m,
        "ret3M": ret_3m,
        "ret6M": ret_6m,
        "retYTD": ret_ytd,
        "ret1Y": ret_1y,
        "sma20": sma20,
        "sma50": sma50,
        "sma200": sma200,
        "ema20": ema20,
        "ema50": ema50,
        "ema200": ema200,
        "goldenCross": (sma50 > sma200) if (sma50 is not None and sma200 is not None) else None,
        "rsi14": rsi14,
        "macdLine": macd_line,
        "macdSignal": macd_signal,
        "macdHist": macd_hist,
        "bbUpper": bb_upper,
        "bbLower": bb_lower,
        "atr14": atr14,
    }


def sync_all_eod_ohlcv(tickers, latest_trade_date):
    existing = {}
    if os.path.exists(EOD_PATH):
        try:
            with open(EOD_PATH, "r", encoding="utf-8") as f:
                existing = json.load(f)
        except Exception:
            existing = {}

    if latest_trade_date and existing.get("lastTradingDate") == latest_trade_date and existing.get("count", 0) > 1000:
        print(f"EOD snapshot already synced for {latest_trade_date} ({existing.get('count')} stocks). Skipping bulk OHLCV.")
        return existing

    symbols = [t["symbol"] for t in tickers]
    stocks_out = {}
    total = len(symbols)
    print(f"Downloading 1Y OHLCV for {total} US tickers in batches of {BATCH_SIZE_OHLCV}...")

    for start in range(0, total, BATCH_SIZE_OHLCV):
        chunk = symbols[start : start + BATCH_SIZE_OHLCV]
        try:
            data = yf.download(
                tickers=chunk,
                period="1y",
                interval="1d",
                group_by="ticker",
                auto_adjust=False,
                threads=True,
                progress=False,
            )
            if data is None or data.empty:
                continue

            is_multi = isinstance(data.columns, pd.MultiIndex)
            for sym in chunk:
                try:
                    df = data[sym] if is_multi else data
                    if df is None or df.empty or "Close" not in df:
                        continue
                    metrics = compute_technicals_from_df(df)
                    if metrics and metrics["cmp"] is not None:
                        stocks_out[sym] = metrics
                except Exception:
                    continue
        except Exception as exc:
            print(f"Batch {start}-{start+len(chunk)} error: {exc}")
        time.sleep(0.5)

    # Pre-compute All-US market movers (filter liquid stocks: cmp >= $1 and avgVol10 >= 100,000)
    liquid = [
        {"symbol": sym, **m}
        for sym, m in stocks_out.items()
        if (m.get("cmp") or 0) >= 1.0 and (m.get("avgVol10") or 0) >= 100000 and m.get("dayChangePct") is not None
    ]

    gainers = sorted([x for x in liquid if x["dayChangePct"] > 0], key=lambda x: x["dayChangePct"], reverse=True)[:25]
    losers = sorted([x for x in liquid if x["dayChangePct"] < 0], key=lambda x: x["dayChangePct"])[:25]
    high52 = sorted(
        [x for x in liquid if x.get("high52") and x["cmp"] >= x["high52"] * 0.98],
        key=lambda x: x["cmp"] / x["high52"],
        reverse=True,
    )[:25]
    low52 = sorted(
        [x for x in liquid if x.get("low52") and x["cmp"] <= x["low52"] * 1.03],
        key=lambda x: x["cmp"] / x["low52"],
    )[:25]

    payload = {
        "lastTradingDate": latest_trade_date or datetime.now(timezone.utc).strftime("%Y-%m-%d"),
        "updatedAt": datetime.now(timezone.utc).isoformat(),
        "count": len(stocks_out),
        "movers": {
            "gainers": gainers,
            "losers": losers,
            "high52": high52,
            "low52": low52,
        },
        "stocks": stocks_out,
    }

    os.makedirs(OUT_DIR, exist_ok=True)
    with open(EOD_PATH, "w", encoding="utf-8") as f:
        json.dump(payload, f, separators=(",", ":"))
    print(f"Saved {len(stocks_out)} US EOD & technical records to {EOD_PATH}")
    return payload


def sync_fundamentals_batch(tickers):
    fund_data = {}
    if os.path.exists(FUND_PATH):
        try:
            with open(FUND_PATH, "r", encoding="utf-8") as f:
                fund_data = json.load(f).get("companies", {})
        except Exception:
            fund_data = {}

    state = {"nextOffset": 0}
    if os.path.exists(STATE_PATH):
        try:
            with open(STATE_PATH, "r", encoding="utf-8") as f:
                state = json.load(f)
        except Exception:
            state = {"nextOffset": 0}

    total = len(tickers)
    if total == 0:
        return

    offset = int(state.get("nextOffset", 0)) % total
    end = offset + FUNDAMENTALS_BATCH_SIZE
    if end <= total:
        batch = tickers[offset:end]
        next_offset = end % total
    else:
        batch = tickers[offset:] + tickers[: end - total]
        next_offset = end - total

    print(f"Syncing Fundamentals & Ownership batch: {len(batch)} companies (offset {offset} -> {next_offset} of {total})")
    now_iso = datetime.now(timezone.utc).strftime("%Y-%m-%d")
    updated = 0

    for idx, t in enumerate(batch):
        sym = t["symbol"]
        try:
            info = yf.Ticker(sym).info or {}
            if not info or (info.get("marketCap") is None and info.get("sector") is None):
                continue
            fund_data[sym] = {
                "name": info.get("longName") or info.get("shortName") or t["name"],
                "sector": info.get("sector") or "",
                "industry": info.get("industry") or "",
                "exchange": info.get("exchange") or "",
                "website": info.get("website") or "",
                "marketCap": info.get("marketCap"),
                "enterpriseValue": info.get("enterpriseValue"),
                "peTTM": safe_round(info.get("trailingPE"), 2),
                "forwardPE": safe_round(info.get("forwardPE"), 2),
                "pb": safe_round(info.get("priceToBook"), 2),
                "ps": safe_round(info.get("priceToSalesTrailing12Months"), 2),
                "evToEbitda": safe_round(info.get("enterpriseToEbitda"), 2),
                "epsTTM": safe_round(info.get("trailingEps"), 2),
                "roePct": safe_round((info.get("returnOnEquity") or 0) * 100, 2) if info.get("returnOnEquity") is not None else None,
                "roaPct": safe_round((info.get("returnOnAssets") or 0) * 100, 2) if info.get("returnOnAssets") is not None else None,
                "grossMarginPct": safe_round((info.get("grossMargins") or 0) * 100, 2) if info.get("grossMargins") is not None else None,
                "opMarginPct": safe_round((info.get("operatingMargins") or 0) * 100, 2) if info.get("operatingMargins") is not None else None,
                "netMarginPct": safe_round((info.get("profitMargins") or 0) * 100, 2) if info.get("profitMargins") is not None else None,
                "debtToEquity": safe_round(info.get("debtToEquity"), 2),
                "currentRatio": safe_round(info.get("currentRatio"), 2),
                "freeCashflow": info.get("freeCashflow"),
                "divYieldPct": safe_round((info.get("dividendYield") or 0) * 100, 2) if info.get("dividendYield") is not None else None,
                "beta": safe_round(info.get("beta"), 2),
                "targetMean": safe_round(info.get("targetMeanPrice"), 2),
                "recommendation": info.get("recommendationKey") or "",
                "insiderPct": safe_round((info.get("heldPercentInsiders") or 0) * 100, 2) if info.get("heldPercentInsiders") is not None else None,
                "instPct": safe_round((info.get("heldPercentInstitutions") or 0) * 100, 2) if info.get("heldPercentInstitutions") is not None else None,
                "updated": now_iso,
            }
            updated += 1
        except Exception:
            pass

        if (idx + 1) % 25 == 0:
            time.sleep(0.4)

    os.makedirs(OUT_DIR, exist_ok=True)
    with open(FUND_PATH, "w", encoding="utf-8") as f:
        json.dump(
            {
                "updatedAt": datetime.now(timezone.utc).isoformat(),
                "count": len(fund_data),
                "companies": fund_data,
            },
            f,
            separators=(",", ":"),
        )

    with open(STATE_PATH, "w", encoding="utf-8") as f:
        json.dump(
            {
                "nextOffset": next_offset,
                "totalTickers": total,
                "lastBatchCount": updated,
                "lastRunUtc": datetime.now(timezone.utc).isoformat(),
            },
            f,
            indent=2,
        )
    print(f"Updated {updated} fundamentals records (total stored: {len(fund_data)})")


def main():
    tickers = fetch_sec_tickers()
    print(f"Fetched {len(tickers)} US listed tickers from SEC EDGAR.")
    latest_trade_date = get_latest_sp500_trade_date()
    print(f"Latest S&P 500 trading date: {latest_trade_date}")

    sync_all_eod_ohlcv(tickers, latest_trade_date)
    sync_fundamentals_batch(tickers)


if __name__ == "__main__":
    main()
