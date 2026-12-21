"""Wall Street consensus price targets for every scored company in the directory.

For each ticker: consensus, low and high target plus buy / hold / sell counts (Nasdaq analyst data),
and the last close (Yahoo Finance daily bars, Stooq fallback, same as the Sleeper Score).
Upside = consensus target / last close - 1. Both numbers are dated so pages can say "as of".

Input:  JSON from `wrangler d1 execute --json --command "SELECT ticker FROM sleeper_scores WHERE status = 'scored'"`
Output: out/targets.sql (D1 upsert), out/targets.json

If Nasdaq stops answering, the last targets are kept and only prices move, so a block can't hang the run.

Run: python3 scripts/street_targets.py --tickers scored.json [--previous targets_prev.json] [--limit N]
"""
import json, sys, time
from concurrent.futures import ThreadPoolExecutor
from datetime import date
from pathlib import Path
from threading import Lock

import requests

sys.path.insert(0, str(Path(__file__).resolve().parent))
from sleeper_score import bars  # same price source as the Sleeper Score

OUT = Path(__file__).resolve().parent / "out"
WEB = requests.Session()
WEB.headers.update({"User-Agent": "Mozilla/5.0", "Accept": "application/json"})  # Nasdaq hangs on bot style agents


DOWN = "down"            # Nasdaq did not answer, as opposed to "no analysts cover this one"
GIVE_UP_AFTER = 20       # this many no-answers in a row and Nasdaq is treated as down
BUDGET = 30 * 60         # seconds for the whole run
KEEP_DAYS = 35           # a reused target older than this is dropped
START = time.monotonic()
_misses, _lock = 0, Lock()


def nasdaq_down():
    return _misses >= GIVE_UP_AFTER


def out_of_time():
    return time.monotonic() - START > BUDGET


def miss(yes):
    global _misses
    with _lock:
        if not nasdaq_down():  # once down, stay down
            _misses = _misses + 1 if yes else 0


def target(t):
    """Consensus dict, None when there is no coverage, DOWN when Nasdaq did not answer."""
    for i in range(2):
        if nasdaq_down() or out_of_time():
            return DOWN
        try:
            r = WEB.get(f"https://api.nasdaq.com/api/analyst/{t.replace('.', '-')}/targetprice", timeout=(5, 12))
            if r.status_code in (200, 404):
                d = ((r.json() or {}).get("data") or {}) if r.status_code == 200 else {}
                c = d.get("consensusOverview") or {}
                miss(False)
                if not c.get("priceTarget"):
                    return None
                return {"target": round(float(c["priceTarget"]), 2), "low": round(float(c.get("lowPriceTarget") or 0), 2),
                        "high": round(float(c.get("highPriceTarget") or 0), 2), "buy": int(c.get("buy") or 0),
                        "hold": int(c.get("hold") or 0), "sell": int(c.get("sell") or 0)}
        except (requests.RequestException, ValueError, TypeError):
            pass
        time.sleep(2 * (i + 1))
    miss(True)
    return DOWN


def one(t, prev, today):
    tg, asof = target(t), today.isoformat()
    if tg == DOWN:  # reuse the last target we have, against today's price
        p = prev.get(t)
        if not p or not p.get("asof") or (today - date.fromisoformat(p["asof"])).days > KEEP_DAYS:
            return None
        tg, asof = {k: p[k] for k in ("target", "low", "high", "buy", "hold", "sell")}, p["asof"]
    else:
        time.sleep(0.25)
    if not tg or tg["buy"] + tg["hold"] + tg["sell"] == 0:
        return None
    b = [] if out_of_time() else bars(t)
    if b and b[-1][1] > 0:
        price, price_asof = round(b[-1][1], 2), b[-1][0].isoformat()
    elif prev.get(t) and prev[t].get("price"):
        price, price_asof = prev[t]["price"], prev[t]["price_asof"]
    else:
        return None
    return {"ticker": t, "asof": asof, **tg, "price": price, "price_asof": price_asof,
            "analysts": tg["buy"] + tg["hold"] + tg["sell"], "upside": round((tg["target"] / price - 1) * 100, 1)}


def load(path):
    return [r for b in json.loads(Path(path).read_text()) for r in (b.get("results") or [])]


def main():
    arg = lambda k: sys.argv[sys.argv.index(k) + 1] if k in sys.argv else None
    limit = int(arg("--limit")) if arg("--limit") else None
    tickers = sorted({r["ticker"] for r in load(arg("--tickers"))})[:limit]
    prev = {r["ticker"]: r for r in load(arg("--previous"))} if arg("--previous") else {}
    today = date.today()
    print(f"{len(tickers)} tickers, {len(prev)} previous targets", file=sys.stderr)

    with ThreadPoolExecutor(4) as ex:
        rows = [r for r in ex.map(lambda t: one(t, prev, today), tickers) if r]
    fresh = sum(r["asof"] == today.isoformat() for r in rows)
    newest = max((r["price_asof"] for r in rows), default=None)
    print(f"{fresh} fresh targets, {len(rows) - fresh} reused, prices up to {newest}", file=sys.stderr)
    if nasdaq_down():
        print("::warning::Nasdaq is not answering. Kept the last targets and refreshed prices only.")
    if not limit and len(rows) < 50:
        sys.exit(f"Only {len(rows)} targets. Leaving the table as it is.")

    OUT.mkdir(exist_ok=True)
    (OUT / "targets.json").write_text(json.dumps(rows, indent=1))
    q = lambda v: "NULL" if v is None else (str(v) if isinstance(v, (int, float)) else "'" + str(v).replace("'", "''") + "'")
    sql = ["CREATE TABLE IF NOT EXISTS targets (ticker TEXT PRIMARY KEY, asof TEXT, price REAL, price_asof TEXT, target REAL, "
           "low REAL, high REAL, buy INTEGER, hold INTEGER, sell INTEGER, analysts INTEGER, upside REAL);",
           "DELETE FROM targets;"]
    for r in rows:
        sql.append("INSERT OR REPLACE INTO targets VALUES (" + ", ".join(q(x) for x in [
            r["ticker"], r["asof"], r["price"], r["price_asof"], r["target"], r["low"], r["high"],
            r["buy"], r["hold"], r["sell"], r["analysts"], r["upside"]]) + ");")
    (OUT / "targets.sql").write_text("\n".join(sql) + "\n")


if __name__ == "__main__":
    main()
