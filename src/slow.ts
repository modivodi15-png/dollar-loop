/** Index parts whose sources change daily at most. Only the daily run asks for them, to go easy on the sources. Each value keeps its own date. */
import { getBytes, getJson, table } from "./net.ts";
import { FIGURES, fred, holdings } from "./sources.ts";
import { addDays, need, round, soon, today } from "./util.ts";
import { excelDay, sheets } from "./xlsx.ts";
import type { Dated } from "./types.ts";

const within = ([day, v]: Dated, lo: number, hi: number): Dated => { if (!soon(day) || !Number.isFinite(v) || v < lo || v > hi) throw new Error("not a believable figure"); return [day, v]; };

// ---------- trade policy uncertainty: Caldara, Iacoviello, Molligo, Prestipino and Raffo, CC BY
/** The newest 30-day average. Columns are found by name, in case the authors move them. */
export function parseTpu(book: Record<string, string>[][]): Dated {
  for (const rows of book) {
    const head = Object.entries(rows[0] ?? {}), day = head.find(x => x[1] === "DATE")?.[0], avg = head.find(x => x[1] === "TPUD_index_MA30")?.[0];
    if (!day || !avg) continue;
    const r = need(rows.slice(1).filter(x => x[day] && x[avg]).at(-1), "rows");
    return within([excelDay(r[day]!), round(Number(r[avg]))], 5, 3000);
  }
  throw new Error("no daily sheet");
}

// ---------- Treasury debt due within a year: today's rate for each remaining term, minus the rate it carries
const TERMS = [["1mo", 1], ["2mo", 2], ["3mo", 3], ["4mo", 4], ["6mo", 6], ["1yr", 12]] as const;
export function renewalGap(debt: Record<string, string>[], curve: Record<string, string>): number {
  const pts = TERMS.filter(([k]) => curve[k]).map(([k, n]) => [n, Number(curve[k])] as const), bill = Number(need(curve["3mo"] || null, "3-month rate")), day = need(debt[0]).record_date!, end = addDays(day, 365);
  if (pts.length < 4) throw new Error("curve incomplete");
  const rate = (months: number): number => {
    const i = pts.findIndex(p => months <= p[0]);
    if (i === 0) return pts[0]![1];
    if (i < 0) return pts.at(-1)![1];
    const [a, p] = pts[i - 1]!, [b, q] = pts[i]!;
    return p + (q - p) * (months - a) / (b - a);
  };
  let sum = 0, gap = 0;
  for (const r of debt) {
    const kind = r.security_class1_desc ?? "", size = Number(r.outstanding_amt);
    if (r.maturity_date! > end || /Inflation/.test(kind)) continue;   // inflation-linked debt pays a rate on another basis. It is about 2% of the total
    const own = /Floating/.test(kind) ? bill + Number(r.yield_pct) : Number(/Bills/.test(kind) ? r.yield_pct : r.interest_rate_pct);
    if (!Number.isFinite(own)) throw new Error("a security has no rate");
    sum += size; gap += size * (rate((Date.parse(r.maturity_date!) - Date.parse(day)) / 864e5 / 30.4375) - own);
  }
  if (sum < 5e6) throw new Error("file incomplete");   // $ millions
  return gap / sum;
}
async function treasuryGap(): Promise<Dated> {
  const curve = need((await table("us-treasury-yield-curve", "us-treasury-yield-curve")).filter(r => r["3mo"] && r["1yr"]).at(-1), "rows");
  return within([curve.date!, round(renewalGap(await holdings(), curve), 2)], -8, 8);
}

// ---------- big tech: capital spending as a share of the cash from operations, from filings with the US regulator
const BIG: [name: string, cik: string, spending: string][] = [["Amazon", "0001018724", "PaymentsToAcquireProductiveAssets"], ["Alphabet", "0001652044", "PaymentsToAcquirePropertyPlantAndEquipment"], ["Meta", "0001326801", "PaymentsToAcquirePropertyPlantAndEquipment"], ["Microsoft", "0000789019", "PaymentsToAcquirePropertyPlantAndEquipment"], ["Oracle", "0001341439", "PaymentsToAcquirePropertyPlantAndEquipment"]];
export interface Fact { start?: string; end: string; val: number; filed: string }
const daysIn = (a: string, b: string): number => (Date.parse(b) - Date.parse(a)) / 864e5 + 1;
/** Single quarters by their last day. Filings give sums since the start of the financial year, so the earlier sum is taken off. A later filing wins. */
export function quarters(facts: Fact[]): Record<string, number> {
  const sums: Record<string, number> = {}, out: Record<string, number> = {};
  for (const f of [...facts].sort((a, b) => a.filed < b.filed ? -1 : 1)) if (f.start) sums[`${f.start} ${f.end}`] = f.val;
  const all = Object.entries(sums).map(([k, v]) => ({ start: k.slice(0, 10), end: k.slice(11), v })), quarter = (n: number) => n >= 80 && n <= 100;
  for (const x of all) {
    if (quarter(daysIn(x.start, x.end))) { out[x.end] = x.v; continue; }
    const before = all.find(y => y.start === x.start && quarter(daysIn(y.end, x.end) - 1));
    if (before) out[x.end] ??= x.v - before.v;
  }
  return out;
}
/** The latest calendar quarter that all five have reported. A company whose quarter ends a month earlier counts with that one. */
export function cashShare(rows: { spent: Record<string, number>; earned: Record<string, number> }[]): Dated {
  const ends = [...new Set(rows.flatMap(r => Object.keys(r.spent)))].filter(d => /-(03-31|06-30|09-30|12-31)$/.test(d)).sort().reverse();
  for (const end of ends) {
    const found = rows.map(r => { const d = Object.keys(r.spent).filter(x => x <= end && x > addDays(end, -62) && x in r.earned).sort().at(-1); return d ? [r.spent[d]!, r.earned[d]!] as const : null; });
    if (found.some(x => !x)) continue;
    const spent = found.reduce((s, x) => s + x![0], 0), earned = found.reduce((s, x) => s + x![1], 0);
    if (earned <= 0) throw new Error("no cash earned");
    return [end, round(spent / earned * 100)];
  }
  throw new Error("no quarter that all have reported");
}
async function bigTech(): Promise<Dated> {
  const rows = [];
  for (const [, cik, spending] of BIG) {   // one at a time: the regulator asks for no more than ten requests a second
    const one = async (tag: string) => quarters((await getJson(`https://data.sec.gov/api/xbrl/companyconcept/CIK${cik}/us-gaap/${tag}.json`)).units.USD as Fact[]);
    rows.push({ spent: await one(spending), earned: await one("NetCashProvidedByUsedInOperatingActivities") });
  }
  return within(cashShare(rows), 10, 500);
}

// ---------- the Fed's own projection of its rate: the median of its officials, published four times a year for the end of each year
/** The rate they expect a year from a day. Between two year-ends it moves in a straight line, so it never jumps on a date without news. */
export function projected(rows: Dated[], day: string): Dated {
  const end = Object.fromEntries(rows.map(([d, v]) => [d.slice(0, 4), v])), y = +day.slice(0, 4), a = end[y], b = end[y + 1];
  if (a === undefined || b === undefined) throw new Error("no projection for a year ahead");
  const start = Date.UTC(y, 0, 1);
  return within([day, round(a + (b - a) * (Date.parse(day) - start) / (Date.UTC(y, 11, 31) - start), 2)], 0, 20);
}

export const SLOW: Record<string, () => Promise<Dated>> = {
  "geo/tpu": async () => parseTpu(sheets(await getBytes("https://www.matteoiacoviello.com/tpu_files/tpu_web_latest.xlsx"))),
  "refi/tgap": treasuryGap,
  "aidebt/cash": bigTech,
  dots: async () => projected(await fred("FEDTARMD", 800), today()),
};
/** Whether an index part updates by itself. */
export const byItself = (k: string): boolean => Object.hasOwn(FIGURES, k) || Object.hasOwn(SLOW, k);
