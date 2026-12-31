/** Signs of US debt building up, for the reverse test. All three compare the latest quarter with three years before:
    - credit: loans and bonds of companies and households, as % of the economy (Bank for International Settlements, from FRED).
    - burden: that debt times the 10-year Treasury rate, a rough yearly interest bill as % of the economy.
    - boom: how many of two are up, credit and home prices after inflation. */
import { fred } from "./sources.ts";
import { addDays, ago, need, round, soon, str } from "./util.ts";
import type { Dated, Row } from "./types.ts";

const move = (v: number, up: string, down: string): string => v > 0 ? up : v < 0 ? down : "Unchanged";
/** `credit` and `homes` are dated by the first day of a quarter, `rate` by the first day of a month. */
export function debtSigns(signs: Row[], credit: Dated[], rate: Dated[], homes: Dated[]): void {
  const c = Object.fromEntries(credit), h = Object.fromEntries(homes), r = Object.fromEntries(rate);
  const d = need(Object.keys(c).filter(q => q in h).sort().at(-1), "quarter"), was = ago(d, 36), end = addDays(ago(d, -3), -1);
  if (!soon(end)) return;
  const mean = (q: string): number => [0, 1, 2].reduce((s, k) => s + need(r[ago(q, -k)], "rate"), 0) / 3;
  const now = need(c[d]), before = need(c[was], "credit"), dc = round(now - before, 1), bill = now * mean(d) / 100, old = before * mean(was) / 100, db = round(bill - old, 1), dh = round((need(h[d]) / need(h[was], "homes") - 1) * 100, 1);
  if (now < 50 || now > 300 || before < 50 || before > 300 || Math.abs(dc) > 60 || Math.abs(dh) > 60) throw new Error("not believable");
  const say = (id: string, v: number, note: string): void => { const s = need(signs.find(x => x.id === id), id); if (end < str(s.asof)) return; s.now = v; s.asof = end; s.note = note; };
  say("credit", dc, `${move(dc, "Up", "Down")} from ${before.toFixed(1)}% to ${now.toFixed(1)}% of the economy in three years. It misses some lending by private credit funds.`);
  say("burden", db, `${move(db, "Up", "Down")} from about ${old.toFixed(1)}% to ${bill.toFixed(1)}% of the economy in three years. A rough bill: all private debt at the 10-year rate.`);
  say("boom", Number(dc > 0) + Number(dh > 0), `In three years, debt against the economy ${dc > 0 ? "rose" : dc < 0 ? "fell" : "moved"} ${Math.abs(dc).toFixed(1)} points and home prices after inflation ${dh > 0 ? "rose" : dh < 0 ? "fell" : "moved"} ${Math.abs(dh).toFixed(1)}%.`);
}
export async function updateDebt(signs: Row[]): Promise<void> {
  const [credit, rate, homes] = await Promise.all([fred("QUSPAM770A", 2000), fred("GS10", 2000), fred("QUSR628BIS", 2000)]);
  debtSigns(signs, credit, rate, homes);
}
