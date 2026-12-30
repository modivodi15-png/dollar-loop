"""Fetches headlines and public market figures, and writes public/data.json. Runs on GitHub every hour. Needs only Python."""
import csv, datetime as dt, io, json, os, re, threading, time
import urllib.error, urllib.request
import xml.etree.ElementTree as ET
from concurrent.futures import ThreadPoolExecutor
from email.utils import parsedate_to_datetime
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
MODEL, LIVE, OUT = ROOT / "data" / "model.json", ROOT / "public" / "live.json", ROOT / "public" / "data.json"
SITE = os.environ.get("SITE", "")
lock = threading.Lock()


def today():
    return dt.date.today().isoformat()


def clean(s, n):
    return re.sub(r"[\x00-\x1f\x7f]", " ", str(s or ""))[:n].strip()


# ---------- live market data ----------
def get(url):
    req = urllib.request.Request(url, headers={"User-Agent": "dollar-loop/1.0"})
    with urllib.request.urlopen(req, timeout=25) as r:
        return r.read(6_000_000).decode("utf-8")


class Refused(Exception):
    pass


fred_down = threading.Event()   # one refusal is enough: don't keep asking until the next check


FRED_NOTICE = "This product uses the FRED\u00ae API but is not endorsed or certified by the Federal Reserve Bank of St. Louis."


def fred_key():
    """An optional free key from FRED, kept as a GitHub secret. Never printed."""
    return os.environ.get("FRED_KEY", "").strip()


def fred(series, days=30):
    if fred_down.is_set():
        raise Refused(series)
    since = (dt.date.today() - dt.timedelta(days=days)).isoformat()
    key = fred_key()
    if key:
        obs = json.loads(get(f"https://api.stlouisfed.org/fred/series/observations?series_id={series}&api_key={key}&file_type=json&observation_start={since}"))["observations"]
        rows = [[o["date"], o["value"]] for o in obs]
    else:
        rows = list(csv.reader(io.StringIO(get(f"https://fred.stlouisfed.org/graph/fredgraph.csv?id={series}&cosd={since}"))))[1:]
    rows = [(r[0], float(r[1])) for r in rows if len(r) > 1 and re.fullmatch(r"-?\d+(\.\d+)?", r[1])]
    if not rows:
        raise ValueError("no rows for " + series)
    return rows


def yoy(series):
    rows = dict(fred(series, 800))
    last = max(rows)
    y, rest = last.split("-", 1)
    return last, round((rows[last] / rows[f"{int(y) - 1}-{rest}"] - 1) * 100, 1)


def fx():
    x = json.loads(get("https://api.frankfurter.dev/v1/latest?base=USD&symbols=EUR,JPY,GBP,CAD,SEK,CHF,INR"))
    r = x["rates"]
    dxy = 50.14348112 * r["EUR"] ** .576 * r["JPY"] ** .136 * r["GBP"] ** .119 * r["CAD"] ** .091 * r["SEK"] ** .042 * r["CHF"] ** .036
    return {"dxy": (x["date"], round(dxy, 2)), "usdjpy": (x["date"], round(r["JPY"], 1)), "usdinr": (x["date"], round(r["INR"], 2))}


# Copies on GitHub for when FRED refuses this computer. They run a few days behind, and only newer figures are used.
BACKUP = {
    "oil": lambda: newest("oil-prices", "brent-daily", "Date", "Price", 2),
    "y10": lambda: newest("us-treasury-yield-curve", "us-treasury-yield-curve", "date", "10yr", 2),
    "u": lambda: newest("us-fed-funds-rate", "monthly", "date", "unemployment_rate", 1),
    "cpi": lambda: newest("us-fed-funds-rate", "monthly", "date", "cpi_inflation_pct", 1),
}


def pull():
    """Each value keeps its own date. One failed source never stops the others."""
    got, errs = {}, []
    jobs = []
    def take(name, fn):
        jobs.append((name, fn))
    def ask(job):
        try:
            return job[0], job[1](), None
        except Exception as e:
            if job[0] in BACKUP:
                try:
                    return job[0], BACKUP[job[0]](), None
                except Exception:
                    pass
            return job[0], None, type(e).__name__
    fred_down.clear()
    why = ""
    try:
        fred("DGS10")
    except urllib.error.HTTPError as e:
        fred_down.set()
        why = "FRED did not accept the key in fred-key.txt. Check it for typing mistakes. " if fred_key() and e.code in (400, 401, 403) else ""
    except Exception:
        fred_down.set()
    take("currencies", fx)
    take("oil", lambda: fred("DCOILBRENTEU")[-1])
    take("hy", lambda: fred("BAMLH0A0HYM2")[-1])
    take("claims", lambda: (lambda r: (r[0], round(r[1] / 1000)))(fred("ICSA", 60)[-1]))
    take("u", lambda: fred("UNRATE", 150)[-1])
    take("cpi", lambda: yoy("CPIAUCNS"))
    take("core", lambda: yoy("CPILFENS"))
    take("ff", lambda: (lambda hi, lo: (hi[0], (hi[1] + lo[1]) / 2))(fred("DFEDTARU")[-1], fred("DFEDTARL")[-1]))
    take("repo", lambda: (lambda r: (r[-1][0], round(max(x[1] for x in r), 1)))(fred("RPONTTLD", 30)))
    take("window", lambda: (lambda r: (r[0], round(r[1] / 1000, 1)))(fred("WLCFLPCL", 45)[-1]))
    def spread():
        iorb = dict(fred("IORB", 30))
        r = [(d, (v - iorb[d]) * 100) for d, v in fred("SOFR", 30) if d in iorb][-5:]
        return r[-1][0], round(sum(x[1] for x in r) / len(r), 1)
    take("sofr", spread)
    take("y10", lambda: fred("DGS10")[-1])
    take("spx", lambda: fred("SP500")[-1])
    take("btc", lambda: fred("CBBTCUSD")[-1])
    for part, fn in PARTS.items():
        take(part, fn)
    with ThreadPoolExecutor(8) as pool:   # ask the sources side by side, so a slow one doesn't hold up the rest
        for name, val, err in pool.map(ask, jobs):
            if err:
                errs.append(f"{name}: {err}")
            elif name == "currencies":
                got.update(val)
            else:
                got["banking/" + name if name in ("repo", "window", "sofr") else name] = val
    was = read(LIVE, {})
    old, log = was.get("values", {}), was.get("log", [])
    note_changes(old, got, log)
    old.update({k: list(v) for k, v in got.items()})
    heads = headlines(errs) or was.get("headlines", [])
    write(LIVE, {"checked": dt.datetime.now().isoformat(timespec="minutes"), "values": old, "errors": errs, "log": log[-400:], "headlines": heads})
    print(time.strftime("%H:%M"), "market data checked.", ((why or "FRED refused, so copies were used where they exist. ") if fred_down.is_set() else "") + "Could not get " + "; ".join(errs) if errs else "All sources answered.")


# ---------- index parts from public data files on GitHub, refreshed by their owners
def table(repo, name):
    return list(csv.DictReader(io.StringIO(get(f"https://raw.githubusercontent.com/datasets/{repo}/main/data/{name}.csv"))))


def newest(repo, name, day, value, digits):
    r = [x for x in table(repo, name) if x.get(value) not in (None, "")][-1]
    return month_end(r[day]), round(float(r[value]), digits)


def month_end(d):
    if len(d) == 10 and not d.endswith("-01"):
        return d
    y, m = int(d[:4]), int(d[5:7])
    return min(dt.date(y + m // 12, m % 12 + 1, 1) - dt.timedelta(days=1), dt.date.today()).isoformat()


def bank_failures():
    rows = table("us-bank-failures", "us-bank-failures")
    since = (dt.date.today() - dt.timedelta(days=365)).isoformat()
    return today(), round(max(.1, sum(float(r["total_assets_usd"] or 0) for r in rows if r["date"] > since) / 1e9), 1)


def yen_bets():
    r = next(x for x in table("commitments-of-traders", "latest") if x["market"] == "Japanese yen")
    return r["date"], round(max(0, float(r["speculators_short"]) - float(r["speculators_long"])) / 1000)


sales = {"t": 0.0, "v": None}
sales_lock = threading.Lock()


def auction(part):
    """Each Treasury note or bond sale against the average of that maturity's last 12, then the mean of the last seven sales."""
    with sales_lock:   # one download serves all three parts, at most every six hours
        if time.time() - sales["t"] > 6 * 3600:
            rows = [r for r in table("us-treasury-auctions", "auctions") if r["type"] in ("Note", "Bond") and r["test_auction"] == "no" and r["bid_to_cover"] and r["auction_date"] >= "2023"]
            out = {}
            for name, col, ratio in (("bids", "bid_to_cover", True), ("outside", "indirect_bidders_pct", False), ("dealers", "primary_dealers_pct", False)):
                past, diffs = {}, []
                for r in sorted(rows, key=lambda r: r["auction_date"]):
                    v, p = float(r[col]), past.setdefault(r["original_term"], [])
                    if len(p) >= 12:
                        avg = sum(p[-12:]) / 12
                        diffs.append((v / avg - 1) * 100 if ratio else v - avg)
                    p.append(v)
                out[name] = max(r["auction_date"] for r in rows), round(sum(diffs[-7:]) / 7, 1)
            sales.update(t=time.time(), v=out)
    return sales["v"][part]


PARTS = {
    "auctions/bids": lambda: auction("bids"),
    "auctions/outside": lambda: auction("outside"),
    "auctions/dealers": lambda: auction("dealers"),
    "banking/failures": bank_failures,
    "leverage/yen": yen_bets,
    "leverage/cape": lambda: newest("s-and-p-500", "data", "Date", "PE10", 1),
    "geo/gpr": lambda: newest("geopolitical-risk-index", "recent", "month", "index", 0),
    "credit/late": lambda: newest("us-loan-delinquency-rates", "delinquency", "quarter", "business_pct", 2),
    "credit/property": lambda: newest("us-loan-delinquency-rates", "delinquency", "quarter", "commercial_property_pct", 2),
    "market/fsi": lambda: newest("financial-stress-index", "daily", "date", "index", 2),
    "market/ebp": lambda: newest("us-corporate-bond-spread", "monthly", "month", "excess_bond_premium_pct", 2),
    "market/vix": lambda: newest("finance-vix", "vix-daily", "DATE", "CLOSE", 1),
    "market/slo": lambda: newest("us-bank-lending-standards", "quarterly", "survey", "tighter_businesses", 1),
}


def part_rows(m):
    return {f"{c}/{r['id']}": r for c in ("banking", "refi", "aidebt", "demand", "geo", "leverage", "market", "credit", "auctions", "chinaexp") for r in m.get(c, [])}


def note_changes(old, got, log):
    """Write a dated line in the news log whenever a published figure moves enough to matter."""
    rows = part_rows(read(MODEL, {}))
    for k, (day, v) in got.items():
        r = rows.get(k)
        if not r:
            continue
        prev = old[k][1] if k in old and old[k][0] >= r.get("asof", "") else r["now"]
        if day <= max(r.get("asof", ""), old.get(k, [""])[0]) or abs(v - prev) < abs(r["hi"] - r["lo"]) * .02:
            if k in old and day > old[k][0]:
                got[k] = (day, prev)  # keep the logged value until the change is worth a line
            continue
        log.append({"id": f"{day}-{k.replace('/', '-')}", "date": day, "kind": "data", "title": f"{r['name']}: {prev:g} to {v:g}{r.get('unit', '')}",
                    "note": "Updated automatically from published data.", "moves": [{"p": k, "from": prev, "to": v}]})


# ---------- live headlines: title, source and link only
FEEDS = {"Federal Reserve": "https://www.federalreserve.gov/feeds/press_all.xml", "ECB": "https://www.ecb.europa.eu/rss/press.html",
         "BBC Business": "https://feeds.bbci.co.uk/news/business/rss.xml", "BBC World": "https://feeds.bbci.co.uk/news/world/rss.xml",
         "Al Jazeera": "https://www.aljazeera.com/xml/rss/all.xml",
         "The Guardian": "https://www.theguardian.com/uk/business/rss", "CNBC": "https://www.cnbc.com/id/100003114/device/rss/rss.html",
         "Economic Times": "https://economictimes.indiatimes.com/markets/rssfeeds/1977021501.cms"}
WORDS = [("geo", r"tariff|trade (war|deal|talks)|sanction|air ?strikes?|missile|military|hormuz|blockade|ceasefire|troops|invasion"),
         ("bank", r"\bbank(s|ing)? (fail|collapse|run|rescue|losses)|discount window|\bfdic\b|repo (market|facility)"),
         ("aidebt", r"data cent(re|er)|nvidia|openai|hyperscaler|\bai (chip|spending|boom|bubble|stocks|firms?)"),
         ("refi", r"refinanc|default(s|ed)?\b|bankrupt|private credit|bond yields|treasury (yields|auction)|\bimf\b"),
         ("auct", r"treasury (auction|sale)|bond auction|treasur(y|ies) (yield|demand)"),
         ("lev", r"margin debt|hedge fund|short[- ]sell|\byen\b|carry trade"),
         ("mkt", r"stock market|wall street|shares (fall|slump|plunge|rise|surge)|interest rates?|rate (hike|rise|cut)|federal open market|inflation|layoffs|job cuts|recession"),
         ("demand", r"\bexports?\b|factory|manufactur|oil (price|demand)|copper|china'?s economy|\bgdp\b")]


def headlines(errs):
    out, seen = [], set()
    for src, url in FEEDS.items():
        try:
            x = get(url)
            if "<!DOCTYPE" in x[:2000].upper() or "<!ENTITY" in x.upper():
                raise ValueError("unsafe feed")
            for it in ET.fromstring(x.encode("utf-8")).iter("item"):
                title, link = clean(it.findtext("title"), 160), clean(it.findtext("link"), 400).replace("http://", "https://", 1)
                tag = next((k for k, w in WORDS if re.search(w, title, re.I)), None)
                if not tag or not link.startswith("https://") or title.lower() in seen:
                    continue
                when = parsedate_to_datetime(it.findtext("pubDate")).astimezone()
                if (dt.datetime.now().astimezone() - when).days > 3:
                    continue
                seen.add(title.lower())
                out.append((when, {"title": title, "url": link, "src": src, "tag": tag, "time": when.strftime("%d %b, %H:%M").lstrip("0")}))
        except Exception as e:
            errs.append(f"{src} headlines: {type(e).__name__}")
    return [h for _, h in sorted(out, key=lambda x: x[0], reverse=True)[:40]]


def read(path, default):
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return default


def write(path, obj):
    tmp = path.with_suffix(".tmp")
    tmp.write_text(json.dumps(obj), encoding="utf-8")
    os.replace(tmp, path)


MONTHLY = {"u", "cpi", "core"}


def payload():
    """The model file, with any market value that is newer than its last reading."""
    m = read(MODEL, {"evidence": [], "readings": [], "watch": []})
    saved = read(LIVE, {})
    live = saved.get("values", {})
    reads = sorted(m["readings"], key=lambda r: r["date"], reverse=True)
    if reads and live:
        last, new = reads[0], dict(reads[0])
        newest = last["date"]
        for k in ("dxy", "oil", "hy", "ff", "y10", "spx", "btc"):
            if k in live and live[k][0] >= last["date"]:
                new[k] = live[k][1]
                newest = max(newest, live[k][0])
        month = (dt.date.fromisoformat(last["date"]).replace(day=1) - dt.timedelta(days=1)).isoformat()[:7]
        for k in MONTHLY:
            if k in live and live[k][0][:7] >= month:
                new[k] = live[k][1]
        if new != last:
            new["date"] = newest
            if newest == last["date"]:
                reads[0] = new
            else:
                reads.insert(0, new)
        if "usdinr" in live and live["usdinr"][0] >= last["date"]:
            reads[0]["inr"] = live["usdinr"][1]
        cur = reads[0]
        ids = {"dxy": "dxy", "oil": "brent", "hy": "hy", "u": "unemp", "core": "core"}
        for w in m["watch"]:
            for k, i in ids.items():
                if w["id"] == i:
                    w["now"] = cur[k]
            if w["id"] in ("claims", "usdjpy", "usdinr") and w["id"] in live and live[w["id"]][0] >= w.get("asof", ""):
                w["now"] = live[w["id"]][1]
    m["readings"] = reads
    for k, r in part_rows(m).items():
        if k in live and live[k][0] > r.get("asof", ""):
            r["asof"], r["now"] = live[k]
    known = {(e["date"], x["p"]) for e in m.get("events", []) for x in e.get("moves", [])}
    m["events"] = m.get("events", []) + [e for e in saved.get("log", []) if (e["date"], e["moves"][0]["p"]) not in known]
    m["headlines"] = saved.get("headlines", [])
    return m


if __name__ == "__main__":
    if SITE:   # carry on from the figures and headlines of the last run
        try:
            LIVE.write_text(get(SITE + "live.json"), encoding="utf-8")
        except Exception as e:
            print("No earlier figures:", type(e).__name__)
    pull()
    m = payload()
    now = dt.datetime.now(dt.timezone.utc).isoformat(timespec="seconds")
    m["status"] = [{"id": "headlines", "at": now}]
    write(OUT, m)
    print(len(m["headlines"]), "headlines from", sorted({h["src"] for h in m["headlines"]}))
