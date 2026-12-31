/** Warning signs of a US recession, for the reverse test. All use whole months:
    - flip: the 3-month Treasury bill rate minus the 10-year yield, as the New York Fed works it out.
    - pair: how many of two are on, the curve flipped in any of the last 12 months, and the extra risk premium on company bonds above zero.
    - permits, filings: the average of the last three months against the same months a year before, %. */
import { table } from "./net.ts";
import { fred } from "./sources.ts";
import { addDays, ago, need, round, soon, str } from "./util.ts";
import type { Dated, Row } from "./types.ts";

/** A bill's rate is quoted at a discount. This turns it into a yield that can be compared with a bond's. */
export const billYield = (d: number): number => 365 * d / (360 - 91 * d / 100);
const endOf = (month: string): string => addDays(ago(month, -1), -1);
/** Weekly figures as monthly averages, without a last month that still has weeks to come. */
export function monthly(weeks: Dated[]): Dated[] {
  const by: Record<string, number[]> = {};
  for (const [d, v] of weeks) (by[d.slice(0, 7) + "-01"] ??= []).push(v);
  const end = need(weeks.at(-1), "weeks")[0], next = addDays(end, 7);
  if (next.slice(0, 7) === end.slice(0, 7)) delete by[end.slice(0, 7) + "-01"];
  return Object.entries(by).map(([m, v]): Dated => [m, v.reduce((a, b) => a + b) / v.length]);
}
/** The latest month, and its three-month average against a year before, %. */
function onYear(rows: Dated[]): { d: string; v: number; now: number } {
  const x = Object.fromEntries(rows), d = need(Object.keys(x).sort().at(-1), "month");
  const mean = (m: string): number => [0, 1, 2].reduce((s, k) => s + need(x[ago(m, k)], "month"), 0) / 3;
  const now = mean(d), v = round((now / mean(ago(d, 12)) - 1) * 100, 1);
  if (Math.abs(v) > 95 && v < 0 || v > 3000) throw new Error("not believable");
  return { d, v, now };
}
/** Everything is dated by the first day of its month. */
export function recessionSigns(signs: Row[], tenYear: Dated[], bill: Dated[], permits: Dated[], claims: Dated[], premium: Dated[]): void {
  const y = Object.fromEntries(tenYear), b = Object.fromEntries(bill), p = Object.fromEntries(premium);
  const gap = (m: string): number => billYield(need(b[m], "bill rate")) - need(y[m], "10-year yield");
  const say = (id: string, month: string, v: number, note: string): void => {
    const s = need(signs.find(x => x.id === id), id), end = endOf(month);
    if (!soon(end) || end < str(s.asof)) return;
    s.now = v; s.asof = end; s.note = note;
  };
  const d = need(Object.keys(y).filter(m => m in b).sort().at(-1), "month"), both = need(Object.keys(p).filter(m => m in y && m in b).sort().at(-1), "month");
  const now = round(gap(d), 2), nerves = need(p[both]), flipped = Array.from({ length: 12 }, (_, k) => gap(ago(both, k))).some(g => g > 0);
  if (Math.abs(now) > 8 || Math.abs(nerves) > 8) throw new Error("not believable");
  const h = onYear(permits), c = onYear(claims);
  say("flip", d, now, "The 3-month rate minus the 10-year yield, on average over the month.");
  say("pair", both, Number(flipped) + Number(nerves > 0), `The curve ${flipped ? "was" : "hasn't been"} flipped in the last 12 months. The extra risk premium is ${nerves > 0 ? "above" : "not above"} zero, at ${nerves.toFixed(2).replace("-", "−")} points.`);
  say("permits", h.d, h.v, `About ${(Math.round(h.now / 10) / 100).toFixed(2)} million a year, on average over three months.`);
  say("filings", c.d, c.v, `About ${Math.round(c.now / 1000)},000 a week, on average over three months.`);
}
export async function updateRecession(signs: Row[]): Promise<void> {
  const [ten, bill, permits, weeks, bonds] = await Promise.all([fred("GS10", 900), fred("TB3MS", 900), fred("PERMIT", 900), fred("ICSA", 900), table("us-corporate-bond-spread", "monthly")]);
  recessionSigns(signs, ten, bill, permits, monthly(weeks), bonds.filter(r => /^-?\d*\.?\d+$/.test(r.excess_bond_premium_pct ?? "")).map((r): Dated => [str(r.month), Number(r.excess_bond_premium_pct)]));
}
