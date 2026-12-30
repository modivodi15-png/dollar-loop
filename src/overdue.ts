/** Lists the figures no public source gives, which have gone longer without an update than they should. */
import { pathToFileURL } from "node:url";
import { partRows } from "./check.ts";
import { FIGURES } from "./sources.ts";
import { addDays, MODEL, read, str, today } from "./util.ts";
import type { Model } from "./types.ts";

/** Days a figure may stay without a new one. Yearly and one-off estimates get longer. */
const ALLOW: Record<string, number> = { "banking/china": 400, "banking/losses": 170, "refi/cre": 400, "refi/weak": 250, "refi/gap": 200, "aidebt/capex": 200, "aidebt/total": 250, "aidebt/cash": 170, "chinaexp/losses": 400, "geo/curbs": 250, "leverage/hedge": 250, "leverage/etf": 200, "demand/insolv": 200, "credit/bankrupt": 170, "credit/weekly": 21, "geo/hormuz": 30, "geo/strikes": 45 };
export const byHand = (m: Model): string[] => Object.keys(partRows(m)).filter(k => !Object.hasOwn(FIGURES, k));
export function overdue(m: Model): { id: string; name: string; asof: string }[] {
  const rows = partRows(m);
  return byHand(m).filter(k => str(rows[k]!.asof) < addDays(today(), -(ALLOW[k] ?? 75))).map(k => ({ id: k, name: str(rows[k]!.name), asof: str(rows[k]!.asof) })).sort((a, b) => a.asof < b.asof ? -1 : 1);
}
export function report(m: Model): string {
  const o = overdue(m), n = Object.keys(partRows(m)).length, h = byHand(m).length;
  return `### Figures to update by hand\n\n${n - h} of ${n} index parts update by themselves. ${h} have no free public source.\n\n` + (o.length ? "These are overdue. Use the \"Set a figure\" action to update one.\n\n| Part | Name | Last figure |\n|---|---|---|\n" + o.map(x => `| \`${x.id}\` | ${x.name} | ${x.asof} |`).join("\n") : "None is overdue.") + "\n";
}
if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) console.log(report(read<Model>(MODEL, {})));
