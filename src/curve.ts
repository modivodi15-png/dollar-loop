/** The US yield curve page, saved in data/curve.json:
    - gap: the 3-month Treasury bill rate minus the 10-year yield, monthly averages in hundredths of a point since April 1953. Above zero means the curve is flipped.
    - two: the same for the 2-year yield, since June 1976.
    - rec: US recessions, first and last month.
    - snaps: the whole curve on the latest day, and about a month, three months and a year before, in %.
    - more: related rates, each on its latest day and about a month and a year before. */
import { fred } from "./sources.ts";
import { billYield } from "./recession.ts";
import { addDays, ago, need, pool, read, ROOT, round, soon, write } from "./util.ts";
import type { Dated } from "./types.ts";

export const CURVE = ROOT + "data/curve.json";
export const TERMS = [["DGS1MO", "1 month"], ["DGS3MO", "3 months"], ["DGS6MO", "6 months"], ["DGS1", "1 year"], ["DGS2", "2 years"], ["DGS3", "3 years"], ["DGS5", "5 years"], ["DGS7", "7 years"], ["DGS10", "10 years"], ["DGS20", "20 years"], ["DGS30", "30 years"]] as const;
/** fed: top of the Fed's range. real: 10-year yield after inflation. infl: inflation that markets expect over 10 years. term: extra pay for holding 10 years (Fed estimate). home: 30-year mortgage. */
export const MORE = { fed: "DFEDTARU", real: "DFII10", infl: "T10YIE", term: "THREEFYTP10", home: "MORTGAGE30US" } as const;
export interface Day { d: string; v: number[] }
export interface Months { from: string; gap: number[] }
export interface Curve extends Months { two: Months; rec: [string, string][]; terms: string[]; snaps: Day[]; more: Record<string, Dated[]> }

/** Short rate minus long rate, in unbroken months from the first both have. */
export function gaps(long: Dated[], short: Dated[], as: (v: number) => number = v => v): Months {
  const y = Object.fromEntries(long), b = Object.fromEntries(short), months = Object.keys(y).filter(m => m in b).sort(), from = need(months[0], "month");
  const gap = months.map((m, i) => { if (i && ago(m, 1) !== months[i - 1]) throw new Error("missing month"); return Math.round((as(b[m]!) - y[m]!) * 100) + 0; });
  if (gap.some(g => Math.abs(g) > 800)) throw new Error("not believable");
  return { from: from.slice(0, 7), gap };
}
/** Runs of months marked 1. */
export function recessions(flag: Dated[]): [string, string][] {
  const out: [string, string][] = []; let was = 0;
  for (const [d, v] of flag) { const m = d.slice(0, 7); if (v === 1) { if (was) out.at(-1)![1] = m; else out.push([m, m]); } was = v; }
  return out;
}
/** The last day in the list on or before the one asked for, but not much before it. */
function near(list: string[], day: string): string {
  const d = need(list.filter(x => x <= day).at(-1), "earlier day");
  if (d < addDays(day, -14)) throw new Error("missing earlier day");
  return d;
}
/** The latest day every length has, and the last such days a month, three months and a year before. */
export function days(rows: Dated[][]): Day[] {
  const all = rows.map(r => Object.fromEntries(r)), shared = Object.keys(all[0]!).filter(d => all.every(a => d in a)).sort(), last = need(shared.at(-1), "day");
  const out = [last, ...[1, 3, 12].map(n => near(shared, ago(last, n)))].map(d => ({ d, v: all.map(a => round(a[d]!, 2)) }));
  if (out.some(s => s.v.some(v => v < -2 || v > 20))) throw new Error("not believable");
  return out;
}
/** The latest figure, and those about a month and a year before. */
export function thrice(rows: Dated[]): Dated[] {
  const x = Object.fromEntries(rows), list = Object.keys(x).sort(), last = need(list.at(-1), "day");
  if (Math.abs(x[last]!) > 25) throw new Error("not believable");
  return [last, near(list, ago(last, 1)), near(list, ago(last, 12))].map((d): Dated => [d, round(x[d]!, 2)]);
}
/** New figures never replace a longer or later history. */
export function keepBetter(was: Curve | null, is: Curve): Curve {
  const [a, b] = [was?.snaps?.[0], is.snaps[0]!];
  if (!soon(b.d) || was && (is.from !== was.from || is.gap.length < was.gap.length || is.two.from !== was.two.from || is.two.gap.length < was.two.gap.length || is.rec.length < was.rec.length || a && b.d < a.d)) throw new Error("older than the saved figures");
  return is;
}
export async function updateCurve(): Promise<void> {
  const long = ["GS10", "TB3MS", "GS2", "USREC"], short = [...TERMS.map(t => t[0]), ...Object.values(MORE)];
  const rows = await pool([...long, ...short], 4, id => fred(id, long.includes(id) ? 30_000 : 420)), at = Object.fromEntries([...long, ...short].map((id, i) => [id, need(rows[i], id)]));
  const start = "1953-04", rec = recessions(at.USREC!).filter(r => r[1] >= start);
  write(CURVE, keepBetter(read<Curve | null>(CURVE, null), { ...gaps(at.GS10!, at.TB3MS!, billYield), two: gaps(at.GS10!, at.GS2!), rec, terms: TERMS.map(t => t[1]), snaps: days(TERMS.map(t => at[t[0]]!)), more: Object.fromEntries(Object.entries(MORE).map(([k, id]) => [k, thrice(at[id]!)])) }));
}
