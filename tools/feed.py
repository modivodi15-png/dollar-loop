"""Dollarloop data: fetches public figures and headlines, and checks them before anything is published.

Used by tools/update.py on GitHub and by server.py on a laptop. Needs only Python 3.9 or later.
"""
import csv, datetime as dt, io, json, math, os, re, threading, time
import urllib.error, urllib.request
import xml.etree.ElementTree as ET
from concurrent.futures import ThreadPoolExecutor
from email.utils import parsedate_to_datetime
from pathlib import Path
from urllib.parse import urlparse

MODEL = LIVE = Path("unset")   # the program that uses this module sets both
fred_key = lambda: ""          # and this: returns a FRED key, or nothing. Never printed or published.
FRED_NOTICE = "This product uses the FRED\u00ae API but is not endorsed or certified by the Federal Reserve Bank of St. Louis."


def today():
    return dt.date.today().isoformat()


def clean(s, n):
    return re.sub(r"[\x00-\x1f\x7f\u200b-\u200f\u202a-\u202e\u2066-\u2069]", " ", str(s or ""))[:n].strip()


# ---------- fetching: https only, only from these hosts, also after a redirect
HOSTS = {"api.stlouisfed.org", "fred.stlouisfed.org", "api.frankfurter.dev", "raw.githubusercontent.com", "markets.newyorkfed.org", "api.bls.gov",
         "api.coinbase.com", "api.exchange.coinbase.com", "www.federalreserve.gov", "www.ecb.europa.eu", "feeds.bbci.co.uk", "www.aljazeera.com", "www.theguardian.com",
         "www.cnbc.com", "economictimes.indiatimes.com"}


def allowed(url):
    u = urlparse(url)
    if u.scheme != "https" or u.hostname not in HOSTS or u.port not in (None, 443) or u.username:
        raise ValueError("address not allowed")


class Redirects(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        allowed(newurl)
        if urlparse(newurl).hostname != urlparse(req.full_url).hostname and "api_key" in req.full_url:
            raise ValueError("address not allowed")
        return super().redirect_request(req, fp, code, msg, headers, newurl)


web = urllib.request.build_opener(Redirects)


def get(url, most=8_000_000):
    allowed(url)
    with web.open(urllib.request.Request(url, headers={"User-Agent": "Dollarloop/1.0"}), timeout=25) as r:
        body = r.read(most + 1)
    if len(body) > most:
        raise ValueError("file too large")
    return body.decode("utf-8")


class Refused(Exception):
    pass


fred_down = threading.Event()   # one refusal is enough: don't keep asking until the next check


def fred(series, days=30):
    if fred_down.is_set():
        raise Refused(series)
    since = (dt.date.today() - dt.timedelta(days=days)).isoformat()
    key = fred_key()
    if key:   # the key travels in the address, so an error is passed on by its type only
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


PAIRS = {"EUR": .576, "JPY": .136, "GBP": .119, "CAD": .091, "SEK": .042, "CHF": .036}   # the Dollar Index's published weights


def dollar_index(r):
    v = 50.14348112
    for k, w in PAIRS.items():
        v *= float(r[k]) ** w
    return v


def fx():
    x = json.loads(get("https://api.frankfurter.dev/v1/latest?base=USD&symbols=EUR,JPY,GBP,CAD,SEK,CHF,INR"))
    r = x["rates"]
    return {"dxy": (x["date"], round(dollar_index(r), 2)), "usdjpy": (x["date"], round(r["JPY"], 1)), "usdinr": (x["date"], round(r["INR"], 2))}


def dollar_history():
    """The Dollar Index at each month end since December 2023, worked out from exchange rates."""
    days = json.loads(get("https://api.frankfurter.dev/v1/2023-12-20..?base=USD&symbols=" + ",".join(PAIRS)))["rates"]
    ends = {d[:7]: [d, round(dollar_index(r), 1)] for d, r in sorted(days.items()) if all(k in r for k in PAIRS)}
    out = [x for x in ends.values() if soon(x[0]) and 60 <= x[1] <= 180]
    if len(out) < 24:
        raise ValueError("history too short")
    return out


# Copies on GitHub for when FRED refuses this computer. They run a few days behind, and only newer figures are used.
BACKUP = {
    "oil": lambda: newest("oil-prices", "brent-daily", "Date", "Price", 2),
    "y10": lambda: newest("us-treasury-yield-curve", "us-treasury-yield-curve", "date", "10yr", 2),
    "u": lambda: newest("us-fed-funds-rate", "monthly", "date", "unemployment_rate", 1),
    "cpi": lambda: newest("us-fed-funds-rate", "monthly", "date", "cpi_inflation_pct", 1),
    "claims": lambda: (lambda r: (r["week_ending"], round(float(r["initial_claims_sa"]) / 1000)))([x for x in table("us-jobless-claims", "us-jobless-claims") if x["initial_claims_sa"]][-1]),
    "core": lambda: bls("CUUR0000SA0L1E"),
    "ff": lambda: nyfed_target(),
    "repo": lambda: nyfed_repo(),
    "btc": lambda: (today(), round(float(json.loads(get("https://api.coinbase.com/v2/prices/BTC-USD/spot"))["data"]["amount"]))),
}


def bls(series):
    """Change on a year earlier, %, from the Bureau of Labor Statistics."""
    rows = json.loads(get(f"https://api.bls.gov/publicAPI/v1/timeseries/data/{series}"))["Results"]["series"][0]["data"]
    v = {(int(r["year"]), int(r["period"][1:])): float(r["value"]) for r in rows if re.fullmatch(r"M(0[1-9]|1[0-2])", r["period"]) and re.fullmatch(r"[\d.]+", r["value"])}
    y, m = max(v)
    return f"{y}-{m:02d}-01", round((v[y, m] / v[y - 1, m] - 1) * 100, 1)


def nyfed_target():
    r = json.loads(get("https://markets.newyorkfed.org/api/rates/unsecured/effr/last/1.json"))["refRates"][0]
    return r["effectiveDate"], (float(r["targetRateFrom"]) + float(r["targetRateTo"])) / 2


def nyfed_repo():
    """Largest one-day use of the Fed's repo facility in the last 30 days, $bn."""
    since = (dt.date.today() - dt.timedelta(days=30)).isoformat()
    ops = json.loads(get(f"https://markets.newyorkfed.org/api/rp/results/search.json?startDate={since}&endDate={today()}&operationTypes=Repo"))["repo"]["operations"]
    days = {}
    for o in ops:
        days[o["operationDate"]] = days.get(o["operationDate"], 0) + float(o.get("totalAmtAccepted") or 0)
    return max(days), round(max(days.values()) / 1e9, 1)


# ---------- a month earlier: past values for the figure blocks, and the latest US data releases
def ago(d, months=1):
    """The same day of an earlier month, or that month's last day."""
    d = dt.date.fromisoformat(d)
    y, m = divmod(d.year * 12 + d.month - 1 - months, 12)
    return dt.date(y, m + 1, min(d.day, (dt.date(y + (m + 1) // 12, (m + 1) % 12 + 1, 1) - dt.timedelta(days=1)).day)).isoformat()


def before(rows, day, slack=7):
    """The last value on or up to a week before a day, as [date, value], or None."""
    near = [d for d in rows if (dt.date.fromisoformat(day) - dt.timedelta(days=slack)).isoformat() <= d <= day]
    return [max(near), rows[max(near)]] if near else None


def past_fx():
    since = (dt.date.today() - dt.timedelta(days=75)).isoformat()
    days = json.loads(get(f"https://api.frankfurter.dev/v1/{since}..?base=USD&symbols=" + ",".join([*PAIRS, "INR"])))["rates"]
    return {"dxy": {d: round(dollar_index(r), 2) for d, r in days.items() if all(k in r for k in PAIRS)}, "inr": {d: r["INR"] for d, r in days.items() if "INR" in r}}


def past_target():
    since = (dt.date.today() - dt.timedelta(days=75)).isoformat()
    rows = json.loads(get(f"https://markets.newyorkfed.org/api/rates/unsecured/effr/search.json?startDate={since}&endDate={today()}"))["refRates"]
    return {r["effectiveDate"]: (float(r["targetRateFrom"]) + float(r["targetRateTo"])) / 2 for r in rows}


def past_yield():
    return {r["date"]: float(r["10yr"]) for r in table("us-treasury-yield-curve", "us-treasury-yield-curve")[-60:] if r["10yr"]}


def past_btc():
    return {dt.datetime.fromtimestamp(r[0], dt.timezone.utc).date().isoformat(): float(r[4]) for r in json.loads(get("https://api.exchange.coinbase.com/products/BTC-USD/candles?granularity=86400"))[:75]}


PAST = {"ff": past_target, "y10": past_yield, "btc": past_btc, "hy": lambda: dict(fred("BAMLH0A0HYM2", 75)), "spx": lambda: dict(fred("SP500", 75))}


def weeks(col):
    return {x["week"]: float(x[col]) for x in table("us-fuel-stocks", "weekly")[-9:] if x[col]}


PAST.update(crude=lambda: weeks("crude_oil_commercial"), distillate=lambda: weeks("diesel_and_heating_oil"))


def pick(name, col):
    """A weekly oil stock, million barrels, against four weeks earlier."""
    r = [(x["week"], float(x[col])) for x in table("us-fuel-stocks", name)[-12:] if x[col]]
    d, v = r[-1]
    return d, v, dict(r)[(dt.date.fromisoformat(d) - dt.timedelta(days=28)).isoformat()]


def level(series, days=200, div=1):
    """Latest value and the one before it."""
    r = fred(series, days)
    return r[-1][0], r[-1][1] / div, r[-2][1] / div


def pace(year_series, month_series=None):
    """Change on a year earlier, %, and change on the month before, %, seasonally adjusted."""
    y, m = dict(fred(year_series, 500)), dict(fred(month_series or year_series, 500))
    d = max(y)
    if d != max(m):
        raise ValueError("months differ")
    return d, (y[d] / y[ago(d, 12)] - 1) * 100, (m[d] / m[ago(d)] - 1) * 100


def jobs():
    r = fred("PAYEMS", 200)
    return r[-1][0], r[-1][1] - r[-2][1], r[-2][1] - r[-3][1]


def claims():
    try:
        r = dict(fred("ICSA", 75))
    except Exception:
        r = {x["week_ending"]: float(x["initial_claims_sa"]) for x in table("us-jobless-claims", "us-jobless-claims")[-12:] if x["initial_claims_sa"]}
    d = max(r)
    return d, r[d] / 1000, r[(dt.date.fromisoformat(d) - dt.timedelta(days=28)).isoformat()] / 1000


def jobless():
    try:
        return level("UNRATE")
    except Exception:
        r = [x for x in table("us-fed-funds-rate", "monthly") if x["unemployment_rate"]]
        return r[-1]["date"], float(r[-1]["unemployment_rate"]), float(r[-2]["unemployment_rate"])


# id: (source, lowest, highest). Each gives a date, the figure, and either the earlier figure or, for the four price and pay rates and output, the change on the month.
FIGS = {
    "crude": (lambda: pick("weekly", "crude_oil_commercial"), 100, 900), "distillate": (lambda: pick("weekly", "diesel_and_heating_oil"), 20, 400),
    "cpi": (lambda: pace("CPIAUCNS", "CPIAUCSL"), -20, 60), "core": (lambda: pace("CPILFENS", "CPILFESL"), -20, 60), "pce": (lambda: pace("PCEPILFE"), -20, 60),
    "ppi": (lambda: pace("PPIFIS"), -40, 90), "pay": (lambda: pace("CES0500000003"), -20, 60), "output": (lambda: pace("INDPRO"), -50, 50),
    "jobs": (jobs, -30000, 10000), "u": (jobless, 1, 30), "claims": (claims, 80, 8000), "openings": (lambda: level("JTSJOL", 200, 1000), 1, 30),
    "retail": (lambda: level("RSAFS", 200, 1000), 200, 3000), "gdp": (lambda: level("A191RL1Q225SBEA", 500), -60, 60),
}


def look_back(was, errs):
    """Past values and US releases. A source that doesn't answer keeps its last ones. Asked at most every 100 minutes, to go easy on FRED."""
    past, figs, at = was["past"], was["figs"], was["looked"]
    if at and "crude" in past and (dt.datetime.now(dt.timezone.utc) - dt.datetime.fromisoformat(at)).total_seconds() < 6000:
        return past, figs, at
    def ask(job):
        kind, k, fn = job
        try:
            return kind, k, fn(), None
        except Exception as e:
            return kind, k, None, f"{k} a month earlier: {type(e).__name__}" if kind == "past" else f"US data, {k}: {type(e).__name__}"
    todo = [("fx", "currencies", past_fx)] + [("past", k, f) for k, f in PAST.items()] + [("fig", k, f[0]) for k, f in FIGS.items()]
    with ThreadPoolExecutor(6) as pool:
        for kind, k, val, err in pool.map(ask, todo):
            if err:
                errs.append(err)
            elif kind == "fig":
                figs[k] = [val[0], round(val[1], 3), round(val[2], 3)]
            else:
                past.update(val if kind == "fx" else {k: val})
    return past, good_figs(figs), dt.datetime.now(dt.timezone.utc).isoformat(timespec="seconds")


def good_figs(x):
    return {k: v for k, v in x.items() if k in FIGS and isinstance(v, list) and len(v) == 3 and soon(v[0]) and number(v[1]) and number(v[2]) and FIGS[k][1] <= v[1] <= FIGS[k][2]} if isinstance(x, dict) else {}


def good_past(x):
    return {k: {d: v for d, v in r.items() if soon(d) and number(v) and v > 0} for k, r in x.items() if k in (*MARKET, "crude", "distillate") and isinstance(r, dict)} if isinstance(x, dict) else {}


MARKET = ("dxy", "ff", "y10", "hy", "oil", "gold", "btc", "spx", "nifty", "inr")


def blocks(m, last, live):
    """What the figure blocks need: the value a month before the one shown, and the latest US releases."""
    cur, old, out = m["readings"][0], good_past(read(MODEL.with_name("history.json"), {})), []
    for k in MARKET:
        rows = {**old.get(k, {}), **{r["date"]: r[k] for r in m["readings"] if number(r.get(k)) and r["date"] < cur["date"]}, **live["past"].get(k, {})}
        hit = before(rows, ago(cur["date"]))
        if hit and number(cur.get(k)) and not (k == "oil" and cur[k] != last[k]):   # Brent's past values are futures, so they aren't set against a spot price
            line = [v for d, v in sorted(rows.items()) if hit[0] <= d < cur["date"]] + [cur[k]]
            out.append({"id": k, "was": hit[1], "from": hit[0], "line": line})
    return out + [{"id": "us-" + k, "asof": v[0], "now": v[1], "was": v[2], "line": [x for _, x in sorted(live["past"].get(k, {}).items())]} for k, v in live["figs"].items()]


# ---------- checks. Nothing reaches the site unless it passes.
RANGE = {"dxy": (60, 180, .06), "usdjpy": (50, 400, .08), "usdinr": (40, 250, .06), "oil": (5, 400, .25), "hy": (1, 30, .4), "claims": (80, 8000, .4), "u": (1, 30, .4),
         "cpi": (-20, 60, 1), "core": (-20, 60, 1), "ff": (-1, 25, .5), "y10": (-1, 25, .2), "spx": (500, 60000, .15), "btc": (1000, 5_000_000, .35)}   # lowest, highest, largest believable jump
DATE = re.compile(r"20\d\d-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])")


def number(v):
    return isinstance(v, (int, float)) and not isinstance(v, bool) and math.isfinite(v)


def soon(d):
    return isinstance(d, str) and DATE.fullmatch(d) and d <= (dt.date.today() + dt.timedelta(days=1)).isoformat()


def vet(got, old, held, errs):
    """Drop impossible figures. Hold back a very large jump until a later day's figure confirms it."""
    rows = part_rows(read(MODEL, {}))
    for k, (day, v) in list(got.items()):
        why = ""
        if k in RANGE:
            lo, hi, step = RANGE[k]
        elif k in rows:
            a, b = sorted((float(rows[k]["lo"]), float(rows[k]["hi"])))
            lo, hi, step = a - 10 * (b - a), b + 10 * (b - a), None
        else:
            lo, hi, step = -1e6, 1e6, None
        if not soon(day) or not number(v) or not lo <= v <= hi:
            why = "not a believable figure"
        elif step and k in old and abs(v - old[k][1]) > step * max(abs(old[k][1]), 2):
            first = held.setdefault(k, [day, v])
            if first[0] < day and abs(v - first[1]) <= step * max(abs(first[1]), 2):
                held.pop(k)
            else:
                why = "large jump, waiting for a second day"
        else:
            held.pop(k, None)
        if why:
            got.pop(k)
            errs.append(f"{k}: {why}")


TEXT, URL, ID = 1200, re.compile(r"https://[A-Za-z0-9.-]+\.[a-z]{2,}(/[^\s<>\"'`\\]*)?"), re.compile(r"[\w.-]{1,80}")
SECRET = re.compile(r"api_key=|\bgh[pousr]_\w{20}|github_pat_|\bsk-[\w-]{16}|\bAKIA[0-9A-Z]{12}|BEGIN [A-Z ]*PRIVATE KEY|[A-Za-z]:\\Users\\|/home/\w+/|[\w.+-]+@[\w-]+\.\w{2,}")
NEED = {"evidence": ("n", "title"), "readings": ("date", "dxy", "oil", "hy", "ff", "core", "u", "cpi", "y10", "spx", "btc"), "watch": ("name", "now", "trig"), "events": ("date", "title", "kind"),
        "countries": ("name", "factory"), "ratings": ("date", "company"), "failures": ("country", "chg"), "signs": ("name", "order"), "politics": ("name",), "calendar": ("name", "country", "day"),
        **{c: ("name", "now", "lo", "hi", "w", "order", "asof") for c in ("banking", "leverage", "refi", "aidebt", "demand", "geo", "market", "credit", "auctions", "chinaexp")}}
TEXTS = {"id", "name", "title", "note", "means", "unit", "pre", "src", "url", "asof", "date", "quarter", "verdict", "who", "company", "agency", "country", "kind", "month", "period", "what", "why", "tag", "day", "key", "basis"}
NUMBERS = {"now", "lo", "hi", "w", "order", "n", "dec", "trig", "lim", "dxy", "oil", "hy", "ff", "core", "u", "cpi", "y10", "spx", "btc", "gold", "inr", "nifty", "factory", "chg", "count",
           "gdp", "fx", "eq", "hr", "hy", "hry", "rr", "rp", "yc", "yl", "ir", "iy", "fell", "minority", "protest", "down", "pol", "def", "exp", "act", "prev", "proj", "hi"}


def check(m):
    """Problems in a model file, as a list. An empty list means it is safe to publish."""
    bad, parts = [], part_rows(m) if isinstance(m, dict) and all(isinstance(v, list) for v in m.values()) else {}
    if not parts:
        return ["not a model file"]
    for c, need in NEED.items():
        rows, ids = m.get(c), set()
        if not isinstance(rows, list) or not rows:
            bad.append(f"{c}: missing")
            continue
        for r in rows:
            me = (r.get("date") if c == "readings" else r.get("id")) if isinstance(r, dict) else None
            at = f"{c}/{me}"
            if not ID.fullmatch(str(me or "")) or me in ids:
                bad.append(at + ": bad or repeated id")
                continue
            ids.add(me)
            bad += [f"{at}: no {k}" for k in need if r.get(k) in (None, "")]
            for k, v in r.items():
                if isinstance(v, str):
                    if len(v) > TEXT or SECRET.search(v) or re.search(r"[\x00-\x08\x0e-\x1f\u202a-\u202e]", v):
                        bad.append(f"{at}: {k} has text that shouldn't be published")
                    if k.endswith("url") and v and not URL.fullmatch(v):
                        bad.append(f"{at}: {k} is not a https link")
                    if k == "day" and (not DATE.fullmatch(v) or v > (dt.date.today() + dt.timedelta(days=120)).isoformat()):
                        bad.append(f"{at}: {k} is not a date")
                    if k == "at" and not re.fullmatch(r"20\d\d-\d\d-\d\dT\d\d:\d\d:00Z", v):
                        bad.append(f"{at}: {k} is not a time")
                    if k in ("date", "asof") and not soon(v):
                        bad.append(f"{at}: {k} is not a past date")
                    if k in NUMBERS and k not in TEXTS:
                        bad.append(f"{at}: {k} is not a number")
                elif isinstance(v, (int, float)):
                    if not math.isfinite(v) or k in TEXTS:
                        bad.append(f"{at}: {k} has the wrong type")
                elif k == "moves" and isinstance(v, list):
                    bad += [f"{at}: bad move" for x in v if not isinstance(x, dict) or not (x.get("p") == "ff" or x.get("p") in parts) or not number(x.get("from")) or not number(x.get("to"))]
                elif k == "effects" and isinstance(v, dict):
                    bad += [f"{at}: bad effect" for a, b in v.items() if not re.fullmatch(r"\w{1,20}", a) or not number(b)]
                else:
                    bad.append(f"{at}: {k} has the wrong type")
            if c == "readings":
                bad += [f"{at}: {k} is out of range" for k, x in RANGE.items() if k in r and number(r[k]) and not x[0] <= r[k] <= x[1]]
    return bad


def saved_state():
    """The last run's figures. The file is public, so nothing in it is trusted without a look."""
    x = read(LIVE, {})
    x = x if isinstance(x, dict) else {}
    pairs = lambda d: {k: v for k, v in d.items() if isinstance(v, list) and len(v) == 2 and soon(v[0]) and number(v[1])} if isinstance(d, dict) else {}
    rows = part_rows(read(MODEL, {}))
    log = [e for e in x.get("log", []) if isinstance(e, dict) and soon(e.get("date")) and isinstance(e.get("title"), str) and ID.fullmatch(str(e.get("id", ""))) and
           isinstance(e.get("moves"), list) and e["moves"] and all(isinstance(q, dict) and q.get("p") in rows and number(q.get("from")) and number(q.get("to")) for q in e["moves"])]
    heads = [h for h in x.get("headlines", []) if isinstance(h, dict) and h.get("src") in FEEDS and isinstance(h.get("title"), str) and h.get("at") and good_link(h["src"], str(h.get("url")))]
    hist = [h for h in x.get("hist", []) if isinstance(h, list) and len(h) == 2 and soon(h[0]) and number(h[1]) and 60 <= h[1] <= 180]
    at = x.get("looked")
    at = at if isinstance(at, str) and re.fullmatch(r"20\d\d-\d\d-\d\dT\d\d:\d\d:\d\d\+00:00", at) else ""
    return {"past": good_past(x.get("past")), "figs": good_figs(x.get("figs")), "looked": at, "hist": hist, "values": pairs(x.get("values")), "held": pairs(x.get("held")), "log": log, "headlines": heads}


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
                except Exception as e2:
                    return job[0], None, f"{type(e).__name__}, then {type(e2).__name__}"
            return job[0], None, type(e).__name__
    fred_down.clear()
    why = ""
    try:
        fred("DGS10")
    except urllib.error.HTTPError as e:
        fred_down.set()
        why = "FRED did not accept the key. Check it for typing mistakes. " if fred_key() and e.code in (400, 401, 403) else ""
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
    was = saved_state()
    old, log, held = was["values"], was["log"], was["held"]
    vet(got, old, held, errs)
    note_changes(old, got, log)
    old.update({k: list(v) for k, v in got.items()})
    try:
        hist = dollar_history()
    except Exception as e:
        hist = was["hist"]
        errs.append(f"dollar history: {type(e).__name__}")
    past, figs, looked = look_back(was, errs)
    write(LIVE, {"past": good_past(past), "figs": figs, "looked": looked, "hist": hist, "checked": dt.datetime.now().isoformat(timespec="minutes"), "values": old, "held": held, "errors": errs, "log": log[-400:], "headlines": headlines(errs, was["headlines"])})
    print(time.strftime("%H:%M"), "Data checked.", (why or "FRED refused, so other public sources were used where they exist. ") if fred_down.is_set() else "", "Problems: " + "; ".join(errs) if errs else "All sources answered.")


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
    return {f"{c}/{r.get('id')}": r for c in ("banking", "refi", "aidebt", "demand", "geo", "leverage", "market", "credit", "auctions", "chinaexp") for r in m.get(c, []) if isinstance(r, dict)}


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
LINKS = {"Federal Reserve": "federalreserve.gov", "ECB": "europa.eu", "BBC Business": "bbc.co.uk bbc.com", "BBC World": "bbc.co.uk bbc.com", "Al Jazeera": "aljazeera.com",
         "The Guardian": "theguardian.com", "CNBC": "cnbc.com", "Economic Times": "indiatimes.com"}
WORDS = [("geo", r"tariff|trade (war|deal|talks)|sanction|air ?strikes?|missile|military|hormuz|blockade|ceasefire|troops|invasion"),
         ("bank", r"\bbank(s|ing)? (fail|collapse|run|rescue|losses)|discount window|\bfdic\b|repo (market|facility)"),
         ("aidebt", r"data cent(re|er)|nvidia|openai|hyperscaler|\bai (chip|spending|boom|bubble|stocks|firms?)"),
         ("refi", r"refinanc|default(s|ed)?\b|bankrupt|private credit|bond yields|treasury (yields|auction)|\bimf\b"),
         ("auct", r"treasury (auction|sale)|bond auction|treasur(y|ies) (yield|demand)"),
         ("lev", r"margin debt|hedge fund|short[- ]sell|\byen\b|carry trade"),
         ("mkt", r"stock market|wall street|shares (fall|slump|plunge|rise|surge)|interest rates?|rate (hike|rise|cut)|federal open market|inflation|layoffs|job cuts|recession"),
         ("demand", r"\bexports?\b|factory|manufactur|oil (price|demand)|copper|china'?s economy|\bgdp\b")]


def good_link(src, link):
    """A headline may only link to its own publisher."""
    host = urlparse(link).hostname or ""
    return bool(URL.fullmatch(link)) and any(host == d or host.endswith("." + d) for d in LINKS.get(src, "").split())


def one_feed(src):
    x = get(FEEDS[src], 3_000_000)
    if "<!DOCTYPE" in x[:2000].upper() or "<!ENTITY" in x.upper():
        raise ValueError("unsafe feed")
    out = []
    for it in ET.fromstring(x.encode("utf-8")).iter("item"):
        title = clean(it.findtext("title"), 160)
        link = clean(it.findtext("link"), 400).replace("http://", "https://", 1).split("?")[0].split("#")[0]   # no tracking codes
        tag = next((k for k, w in WORDS if re.search(w, title, re.I)), None)
        if not tag or not good_link(src, link):
            continue
        try:
            when = parsedate_to_datetime(it.findtext("pubDate"))
        except (TypeError, ValueError):
            continue
        when = when if when.tzinfo else when.replace(tzinfo=dt.timezone.utc)
        out.append({"title": title, "url": link, "src": src, "tag": tag, "at": when.astimezone(dt.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")})
    return out


def headlines(errs, before):
    """The last three days. If one publisher doesn't answer, its earlier headlines stay until they are too old."""
    found = []
    def ask(src):
        try:
            return one_feed(src), None
        except Exception as e:
            return [h for h in before if h["src"] == src], f"{src} headlines: {type(e).__name__}"
    with ThreadPoolExecutor(4) as pool:
        for rows, err in pool.map(ask, FEEDS):
            found += rows
            if err:
                errs.append(err)
    now = dt.datetime.now(dt.timezone.utc)
    lo, hi = ((now + dt.timedelta(minutes=m)).strftime("%Y-%m-%dT%H:%M:%SZ") for m in (-4320, 15))
    out, seen = [], set()
    for h in sorted(found, key=lambda h: h["at"], reverse=True):
        key = re.sub(r"\W+", " ", h["title"].lower()).strip()
        if lo <= h["at"] <= hi and key not in seen and h["url"] not in seen:
            seen |= {key, h["url"]}
            out.append(h)
    return out[:40]


def read(path, default):
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return default


def write(path, obj):
    tmp = path.with_suffix(".tmp")
    tmp.write_text(json.dumps(obj, ensure_ascii=False, separators=(",", ":"), allow_nan=False), encoding="utf-8")
    os.replace(tmp, path)


MONTHLY = {"u", "cpi", "core"}


def payload():
    """The model file, with any market value that is newer than its last reading."""
    m = read(MODEL, {"evidence": [], "readings": [], "watch": []})
    saved = saved_state()
    live = saved["values"]
    reads = sorted(m["readings"], key=lambda r: r["date"], reverse=True)
    base = reads[0] if reads else {}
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
            if w["id"] in ("claims", "usdjpy", "usdinr") and w["id"] in live and live[w["id"]][0] >= (dt.date.today() - dt.timedelta(days=14)).isoformat():
                w["now"] = live[w["id"]][1]
    m["readings"] = reads
    for k, r in part_rows(m).items():
        if k in live and live[k][0] > r.get("asof", ""):
            r["asof"], r["now"] = live[k]
    known = {(e["date"], x["p"]) for e in m.get("events", []) for x in e.get("moves", [])}
    m["events"] = m.get("events", []) + [e for e in saved.get("log", []) if (e["date"], e["moves"][0]["p"]) not in known]
    m["blocks"] = blocks(m, base, saved) if reads else []
    m["dxyhist"] = [{"id": d, "v": v} for d, v in saved["hist"]]
    m["headlines"] = saved["headlines"]
    return m
