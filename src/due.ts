/** What has to be looked up by hand or by Claude today: only figures the backend can't get, and only when a new one can be out. */
import { pathToFileURL } from "node:url";
import { partRows } from "./check.ts";
import { byHand } from "./overdue.ts";
import { addDays, MODEL, number, read, ROOT, str, today } from "./util.ts";
import type { Model, Row } from "./types.ts";

export const LOOKED = ROOT + "data/looked.json";
/** Days from a figure's date until the next one can be published. Days to wait after a look that found nothing: 7, or less for quick ones. */
const NEXT: Record<string, number> = { "geo/hormuz": 1, "geo/strikes": 7, "geo/tpu": 7, "geo/tariff": 21, "credit/weekly": 7, "credit/coreweave": 7, "aidebt/price": 7, "aidebt/chips": 30, "demand/factory": 33, "demand/exports": 38, "demand/cement": 46, "demand/cuworld": 80, "demand/cuchina": 80,
  "demand/oil": 30, "leverage/margin": 48, "chinaexp/carprice": 49, "chinaexp/steelprice": 49, "chinaexp/aishare": 49, "chinaexp/chipval": 49, "chinaexp/autoprofit": 57, "banking/losses": 145, "aidebt/cash": 122, "refi/tgap": 40, "refi/gap": 45, "refi/weak": 150, "aidebt/capex": 150,
  "aidebt/total": 150, "aidebt/issue": 40, "banking/china": 300, "refi/cre": 350, "geo/curbs": 165, "leverage/etf": 100, "leverage/hedge": 200, "credit/bankrupt": 120, "demand/insolv": 120, "chinaexp/losses": 300 };
const WAIT: Record<string, number> = { "geo/hormuz": 1 };
export interface Due { parts: { id: string; name: string; now: number; asof: string; unit: string; about: string }[]; results: string[]; soon: string[]; countries: string[]; tables: string[] }

export function due(m: Model, looked: Record<string, string>, day = today()): Due {
  const rows = partRows(m), rested = (k: string, n: number) => !looked[k] || looked[k] <= addDays(day, -n), last = new Date(day).getUTCDay() === 6, dom = +day.slice(8);
  const cal = m.calendar ?? [], when = (r: Row) => `${r.id} (${r.name}${r.period ? ", " + r.period : ""})`;
  return {
    parts: byHand(m).filter(k => str(rows[k]!.asof) <= addDays(day, -(NEXT[k] ?? 35)) && rested(k, WAIT[k] ?? 7)).map(k => ({ id: k, name: str(rows[k]!.name), now: Number(rows[k]!.now), asof: str(rows[k]!.asof), unit: str(rows[k]!.unit), about: str(rows[k]!.means) })),
    results: cal.filter(r => !number(r.act) && r.unit !== undefined && str(r.day) < day && str(r.day) >= addDays(day, -10)).map(when),
    soon: cal.filter(r => !number(r.exp) && r.unit !== undefined && str(r.day) >= day && str(r.day) <= addDays(day, 8)).map(when),
    countries: last ? [...(m.politics ?? [])].sort((a, b) => str(a.asof).localeCompare(str(b.asof))).slice(0, 10).map(r => `${r.id} (${r.name}, checked ${r.asof})`) : [],
    tables: [dom <= 7 && rested("countries", 7) ? "countries: factory surveys by country" : "", dom >= 8 && dom <= 14 && rested("failures", 20) ? "failures: business failures by country" : "", dom >= 20 && dom <= 26 && rested("distress", 7) ? "watch/distress: distressed share of US existing home sales (NAR)" : ""].filter(Boolean),
  };
}
if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) console.log(JSON.stringify(due(read<Model>(MODEL, {}), read(LOOKED, {})), null, 1));
