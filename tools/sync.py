"""Rebuilds data/model.json from files saved by the Claude update: python tools/sync.py events=FILE market=FILE ..."""
import json, sys
from pathlib import Path

p = Path(__file__).resolve().parent.parent / "data" / "model.json"
m = json.loads(p.read_text(encoding="utf-8"))
for a in sys.argv[1:]:
    name, path = a.split("=", 1)
    if name not in m or name in ("headlines", "status"):
        sys.exit(f"Unknown collection: {name}")
    rows = [json.loads(x) for x in Path(path).read_text(encoding="utf-8").splitlines() if x.startswith("{") and '"data"' in x]
    rows = [{**r["data"], "id": r["id"]} for r in rows if isinstance(r.get("data"), dict) and "id" in r]
    if len(rows) < len(m[name]) * .8:
        sys.exit(f"{name}: only {len(rows)} rows, was {len(m[name])}. Nothing was changed.")
    m[name] = rows
p.write_text(json.dumps(m, ensure_ascii=False, indent=1), encoding="utf-8")
print({k: len(v) for k, v in m.items()})
