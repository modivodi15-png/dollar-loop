"""Runs on GitHub every hour: gets headlines and figures, checks everything, and builds the website in _site."""
import datetime as dt, hashlib, json, os, re, shutil, subprocess, sys, time, urllib.error, urllib.request
from pathlib import Path
import feed

ROOT = Path(__file__).resolve().parent.parent
PUBLIC, OUT = ROOT / "public", ROOT / "_site"
feed.MODEL, feed.LIVE = ROOT / "data" / "model.json", ROOT / "live.json"
ALERTS = ROOT / "alerts.json"
KEY = os.environ.get("FRED_KEY", "").strip()
feed.fred_key = lambda: KEY if re.fullmatch(r"[0-9a-z]{32}", KEY) else ""
CSP = ("default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; font-src 'self'; connect-src 'self'; manifest-src 'self'; img-src 'self' data:; "
       "base-uri 'none'; form-action 'none'")


def carry_on(name, path):
    """Fetch a file of the last run from the site. If it exists but can't be read, stop: the site then stays as it was."""
    owner, repo = os.environ["GITHUB_REPOSITORY"].split("/")
    url = f"https://{owner}.github.io/{repo}/{name}?{int(time.time())}"
    for n in range(4):
        try:
            with urllib.request.urlopen(url, timeout=25) as r:
                path.write_bytes(r.read(3_000_000))
                return
        except urllib.error.HTTPError as e:
            if e.code == 404:
                return print("First run: no earlier", name)
        except OSError:
            pass
        time.sleep(5 * (n + 1))
    sys.exit(f"{name} of the last run couldn't be read. The site stays as it was.")


def stop_if_bad(m, what):
    bad = feed.check(m)
    if bad:
        sys.exit(f"{what} failed its checks, so the site stays as it was:\n  " + "\n  ".join(bad[:20]))


def build(m):
    shutil.rmtree(OUT, ignore_errors=True)
    shutil.copytree(PUBLIC, OUT)
    feed.write(OUT / "data.json", m)
    shutil.copy(feed.LIVE, OUT / "live.json")
    subprocess.run(["node", str(PUBLIC / "changes.js"), str(OUT / "data.json"), str(ALERTS)], check=True, timeout=300)   # lists what changed since the last run
    shutil.copy(ALERTS, OUT / "alerts.json")
    page = (OUT / "index.html").read_text(encoding="utf-8")
    if re.search(r"<script(?![^>]*\ssrc=)", page) or re.search(r"\son\w+\s*=\s*[\"']", page):
        sys.exit("index.html has a script inside the page, which the security policy blocks.")
    stamp = lambda f: hashlib.sha256((PUBLIC / f).read_bytes()).hexdigest()[:10]
    page = re.sub(r'<script src="([\w.]+)"', lambda x: f'<script src="{x[1]}?v={stamp(x[1])}"', page)   # old and new files never mix
    page = page.replace('<meta charset="utf-8">', f'<meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="{CSP}"><meta name="referrer" content="no-referrer">', 1)
    if feed.fred_key():
        page = page.replace("</main>", f'<p style="font-size:12px;opacity:.75;margin:16px 4px">{feed.FRED_NOTICE}</p></main>', 1)
    (OUT / "index.html").write_text(page, encoding="utf-8")
    js = (OUT / "app.js").read_text(encoding="utf-8")
    (OUT / "app.js").write_text(js.replace('"world.js"', f'"world.js?v={stamp("world.js")}"'), encoding="utf-8")


if __name__ == "__main__":
    stop_if_bad(feed.read(feed.MODEL, {}), "data/model.json")
    if os.environ.get("GITHUB_REPOSITORY"):
        carry_on("live.json", feed.LIVE)
        carry_on("alerts.json", ALERTS)
    feed.pull()
    m = feed.payload()
    stop_if_bad(m, "The updated data")
    m["status"] = [{"id": "headlines", "at": dt.datetime.now(dt.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")}]
    build(m)
    new = json.loads(Path(str(ALERTS) + ".new").read_text(encoding="utf-8"))
    if new and os.environ.get("GITHUB_OUTPUT"):   # handed to the job that sends phone alerts once the site is live
        with open(os.environ["GITHUB_OUTPUT"], "a", encoding="utf-8") as f:
            f.write("changes=" + json.dumps(new[:40]) + "\n")
    print(len(m["headlines"]), "headlines from", sorted({h["src"] for h in m["headlines"]}))
