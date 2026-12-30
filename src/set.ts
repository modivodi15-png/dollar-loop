/** Sets one index part by hand: node src/set.ts credit/private 5.6 2026-12-31. On GitHub, the "Set a figure" action runs this. */
import { partRows } from "./check.ts";
import { FIGURES } from "./sources.ts";
import { stopIfBad } from "./live.ts";
import { MODEL, number, read, soon, str, today, write } from "./util.ts";
import type { Model } from "./types.ts";

const [id = process.env.PART ?? "", value = process.env.VALUE ?? "", day = process.env.DAY || today()] = process.argv.slice(2).map(x => x.trim());
const m = read<Model>(MODEL, {}), rows = partRows(m), r = Object.hasOwn(rows, id.trim()) ? rows[id.trim()] : undefined, v = value.trim() ? Number(value) : NaN;
const stop = (why: string): never => { console.error("Nothing was changed. " + why); process.exit(1); };
if (!r) stop(`There is no index part called "${id}". Choose one of: ${Object.keys(rows).filter(k => !Object.hasOwn(FIGURES, k)).join(", ")}`);
if (Object.hasOwn(FIGURES, id.trim())) stop("This part updates by itself.");
if (!number(v)) stop("The value should be a plain number, such as 5.6.");
if (!soon(day) || day > today()) stop("The date should be a past day, such as 2026-12-31.");
if (day < str(r!.asof)) stop(`The figure already there is newer (${r!.asof}).`);
const lo = Math.min(Number(r!.lo), Number(r!.hi)), hi = Math.max(Number(r!.lo), Number(r!.hi)), from = Number(r!.now);
if (v < lo - 2 * (hi - lo) || v > hi + 2 * (hi - lo)) stop(`${v} is far outside the usual ${lo} to ${hi}. Check the unit (${str(r!.unit).trim() || "none"}).`);
r!.now = v; r!.asof = day;
if (Math.abs(v - from) >= (hi - lo) * .02) {
  const at = `${day}-${id.trim().replace("/", "-")}`, list = m.events ??= [];
  m.events = [...list.filter(e => e.id !== at), { id: at, date: day, kind: "data", title: `${r!.name}: ${str(r!.pre)}${from} to ${str(r!.pre)}${v}${str(r!.unit)}`, note: "Updated by hand from a published figure.", moves: [{ p: id.trim(), from, to: v }] }];
}
stopIfBad(m, "The new figure");
write(MODEL, m, 1);
console.log(`${r!.name}: ${from} to ${v}, as of ${day}`);
