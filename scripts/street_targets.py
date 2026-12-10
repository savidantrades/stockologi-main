"""Wall Street consensus price targets for every scored company in the directory.

For each ticker: consensus, low and high target plus buy / hold / sell counts (Nasdaq analyst data),
and the last close (Yahoo Finance daily bars, Stooq fallback, same as the Sleeper Score).
Upside = consensus target / last close - 1. Both numbers are dated so pages can say "as of".

Input:  JSON from `wrangler d1 execute --json --command "SELECT ticker FROM sleeper_scores WHERE status = 'scored'"`
Output: out/targets.sql (D1 upsert), out/targets.json

Run: python3 scripts/street_targets.py --tickers scored.json [--limit N]
"""
import json, sys, time
from concurrent.futures import ThreadPoolExecutor
from datetime import date
from pathlib import Path

import requests

sys.path.insert(0, str(Path(__file__).resolve().parent))
from sleeper_score import bars  # same price source as the Sleeper Score

OUT = Path(__file__).resolve().parent / "out"
WEB = requests.Session()
WEB.headers.update({"User-Agent": "Mozilla/5.0", "Accept": "application/json"})  # Nasdaq hangs on bot style agents


def target(t):
    for i in range(3):
        try:
            r = WEB.get(f"https://api.nasdaq.com/api/analyst/{t.replace('.', '-')}/targetprice", timeout=30)
            if r.status_code == 200:
                d = (r.json() or {}).get("data") or {}
                c = d.get("consensusOverview") or {}
                if c.get("priceTarget"):
                    return {"target": round(float(c["priceTarget"]), 2), "low": round(float(c.get("lowPriceTarget") or 0), 2),
                            "high": round(float(c.get("highPriceTarget") or 0), 2), "buy": int(c.get("buy") or 0),
                            "hold": int(c.get("hold") or 0), "sell": int(c.get("sell") or 0)}
                return None
        except (requests.RequestException, ValueError, TypeError):
            pass
        time.sleep(2 * (i + 1))
    return None


def one(t):
    tg = target(t)
    time.sleep(0.25)
    if not tg or tg["buy"] + tg["hold"] + tg["sell"] == 0:
        return None
    b = bars(t)
    if not b:
        return None
    d, close, _ = b[-1]
    if not close or close <= 0:
        return None
    return {"ticker": t, **tg, "price": round(close, 2), "price_asof": d.isoformat(),
            "analysts": tg["buy"] + tg["hold"] + tg["sell"], "upside": round((tg["target"] / close - 1) * 100, 1)}


def main():
    src = sys.argv[sys.argv.index("--tickers") + 1]
    limit = int(sys.argv[sys.argv.index("--limit") + 1]) if "--limit" in sys.argv else None
    data = json.loads(Path(src).read_text())
    tickers = sorted({r["ticker"] for b in data for r in (b.get("results") or [])})[:limit]
    print(f"{len(tickers)} tickers", file=sys.stderr)

    with ThreadPoolExecutor(4) as ex:
        rows = [r for r in ex.map(one, tickers) if r]
    print(f"{len(rows)} with analyst targets", file=sys.stderr)
    if not limit and len(rows) < 50:
        sys.exit(f"Only {len(rows)} targets. Nasdaq is probably blocking the runner. Keeping last week's targets.")

    OUT.mkdir(exist_ok=True)
    asof = date.today().isoformat()
    (OUT / "targets.json").write_text(json.dumps(rows, indent=1))
    q = lambda v: "NULL" if v is None else (str(v) if isinstance(v, (int, float)) else "'" + str(v).replace("'", "''") + "'")
    sql = ["CREATE TABLE IF NOT EXISTS targets (ticker TEXT PRIMARY KEY, asof TEXT, price REAL, price_asof TEXT, target REAL, "
           "low REAL, high REAL, buy INTEGER, hold INTEGER, sell INTEGER, analysts INTEGER, upside REAL);"]
    for r in rows:
        sql.append("INSERT OR REPLACE INTO targets VALUES (" + ", ".join(q(x) for x in [
            r["ticker"], asof, r["price"], r["price_asof"], r["target"], r["low"], r["high"],
            r["buy"], r["hold"], r["sell"], r["analysts"], r["upside"]]) + ");")
    sql.append(f"DELETE FROM targets WHERE asof <> {q(asof)};")
    (OUT / "targets.sql").write_text("\n".join(sql) + "\n")


if __name__ == "__main__":
    main()
