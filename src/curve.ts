/** The US yield curve for the Reverse test page, saved in data/curve.json:
    - gap: the 3-month Treasury bill rate minus the 10-year yield, monthly averages in hundredths of a point since April 1953. Above zero means the curve is flipped.
    - rec: US recessions, first and last month.
    - now, then: the whole curve on the latest day and about a year before, in %. */
import { fred } from "./sources.ts";
import { billYield } from "./recession.ts";
import { addDays, ago, need, read, ROOT, round, soon, write } from "./util.ts";
import type { Dated } from "./types.ts";

export const CURVE = ROOT + "data/curve.json";
export const TERMS = [["DGS3MO", "3 months"], ["DGS1", "1 year"], ["DGS2", "2 years"], ["DGS5", "5 years"], ["DGS10", "10 years"], ["DGS30", "30 years"]] as const;
export interface Day { d: string; v: number[] }
export interface Curve { from: string; gap: number[]; rec: [string, string][]; terms: string[]; now: Day; then: Day }

/** Unbroken months from the first both series have. */
export function gaps(ten: Dated[], bill: Dated[]): { from: string; gap: number[] } {
  const y = Object.fromEntries(ten), b = Object.fromEntries(bill), months = Object.keys(y).filter(m => m in b).sort(), from = need(months[0], "month");
  const gap = months.map((m, i) => { if (i && ago(m, 1) !== months[i - 1]) throw new Error("missing month"); return Math.round((billYield(b[m]!) - y[m]!) * 100); });
  if (gap.some(g => Math.abs(g) > 800)) throw new Error("not believable");
  return { from: from.slice(0, 7), gap };
}
/** Runs of months marked 1. */
export function recessions(flag: Dated[]): [string, string][] {
  const out: [string, string][] = []; let was = 0;
  for (const [d, v] of flag) { const m = d.slice(0, 7); if (v === 1) { if (was) out.at(-1)![1] = m; else out.push([m, m]); } was = v; }
  return out;
}
/** The latest day every length has, and the last such day at least a year earlier. */
export function days(rows: Dated[][]): { now: Day; then: Day } {
  const all = rows.map(r => Object.fromEntries(r)), shared = Object.keys(all[0]!).filter(d => all.every(a => d in a)).sort(), last = need(shared.at(-1), "day");
  const yearAgo = `${+last.slice(0, 4) - 1}${last.slice(4)}`, then = need(shared.filter(d => d <= yearAgo).at(-1), "day a year ago");
  if (then < addDays(yearAgo, -14)) throw new Error("missing day a year ago");
  const at = (d: string): Day => ({ d, v: all.map(a => round(a[d]!, 2)) }), out = { now: at(last), then: at(then) };
  if ([...out.now.v, ...out.then.v].some(v => v < -2 || v > 20)) throw new Error("not believable");
  return out;
}
/** New figures never replace a longer or later history. */
export function keepBetter(was: Curve | null, is: Curve): Curve {
  if (!soon(is.now.d) || was && (is.from !== was.from || is.gap.length < was.gap.length || is.rec.length < was.rec.length || is.now.d < was.now.d)) throw new Error("older than the saved figures");
  return is;
}
export async function updateCurve(): Promise<void> {
  const [ten, bill, flag, ...rows] = await Promise.all([fred("GS10", 30_000), fred("TB3MS", 30_000), fred("USREC", 30_000), ...TERMS.map(([id]) => fred(id, 400))]);
  write(CURVE, keepBetter(read<Curve | null>(CURVE, null), { ...gaps(ten!, bill!), rec: recessions(flag!), terms: TERMS.map(t => t[1]), ...days(rows) }));
}
