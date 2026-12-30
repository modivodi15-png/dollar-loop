"""Sends new changes to the ntfy app. The topic is a GitHub secret: whoever knows it could send alerts, so it is never printed."""
import json, os, re, sys, time, urllib.error, urllib.request
from urllib.parse import urlencode

TOPIC = os.environ.get("NTFY_TOPIC", "").strip()
owner, repo = os.environ.get("GITHUB_REPOSITORY", "owner/repo").split("/")
SITE = f"https://{owner}.github.io/{repo}/"


def messages(rows, test):
    out = []
    if test:
        out.append({"title": "Dollarloop alerts are connected", "message": "You'll hear when the odds, an index or the crisis map changes.", "click": SITE})
    first = rows if len(rows) <= 4 else rows[:3]   # the list is already in order of importance
    for x in first:
        to = x["to"] if re.fullmatch(r"[a-z]+(/[A-Za-z]+){0,2}", x["to"]) else "overview"
        out.append({"title": x["t"], "message": x["d"] or x["g"], "click": SITE + "?" + urlencode({"to": to, "k": x["at"] + x["t"]}), "priority": 4 if x.get("big") else 3})
    if len(rows) > 4:
        rest = rows[3:]
        out.append({"title": f"{len(rest)} more changes in Dollarloop", "message": "\n".join(x["t"] for x in rest[:5]), "click": SITE + "?to=changes", "priority": 2})
    return out


def send(m):
    body = json.dumps({"topic": TOPIC, "icon": SITE + "icon-192.png", **m}).encode()
    for wait in (5, 20, 40, 0):
        try:
            with urllib.request.urlopen(urllib.request.Request("https://ntfy.sh/", data=body, headers={"Content-Type": "application/json"}), timeout=20):
                return True
        except urllib.error.HTTPError as e:
            why = str(e.code)
            if e.code not in (429, 500, 502, 503, 504):
                break
        except OSError as e:
            why = type(e).__name__
        time.sleep(wait)
    print("Not sent:", why)
    return False


if __name__ == "__main__":
    if not TOPIC:
        sys.exit(print("No ntfy topic is set, so no phone alerts were sent."))
    if not re.fullmatch(r"[\w-]{20,64}", TOPIC):
        sys.exit("The NTFY_TOPIC secret should be 20 to 64 letters, digits, dashes or underscores.")
    todo = messages(json.loads(os.environ.get("CHANGES") or "[]"), os.environ.get("TEST") == "true")
    done = sum(send(m) for m in todo)
    print(done, "of", len(todo), "alerts sent.")
    sys.exit(0 if done == len(todo) else 1)
