/** The crisis map's warning flags for past years: rates, bond yields, currencies, home prices and European factories at the end of each year.
    The limits are the page's own, the same as for today. Politics and share prices have no free yearly source, so past years don't have them.
    A figure that can't be measured stays blank, which the page shows as not checked. */
import { FROM, shapes } from "./atlas.ts";
import { banks, extraRate, type Bag as Banks } from "./banks.ts";
import { changeTo, currencies, type Cash } from "./currencies.ts";
import { imfRates, type ImfRates } from "./imfrates.ts";
import { table } from "./net.ts";
import { plants, slump, type Plants } from "./plants.ts";
import { read, ROOT, round, why, write } from "./util.ts";
import { LANDS } from "./world.ts";

export const FLAGS = ROOT + "data/flags.json";
/** The order of the figures in a row. See src/world.ts for what each one means. */
export const PARTS = ["rr", "rp", "yc", "yl", "fx", "hr", "hry", "hy", "hpeak", "hdate", "ir", "iy", "ipeak"] as const;
type Rows = Record<string, string>[];
type Bag = Map<string, number>;   // place and day, then value
export interface FlagSources { rates: Rows; yields: Rows; money: Rows; index: Rows; real: Rows; nominal: Rows; factories: Rows; cash?: Cash; plants?: Plants; banks?: Banks; imf?: ImfRates }
export type Flags = Record<string, Record<string, string>>;   // year, then country, then its figures

/** First year with the euro. */
const EURO: Record<string, number> = { AUT: 1999, BEL: 1999, DEU: 1999, ESP: 1999, FIN: 1999, FRA: 1999, IRL: 1999, ITA: 1999, LUX: 1999, NLD: 1999, PRT: 1999, GRC: 2001, SVN: 2007, CYP: 2008, MLT: 2008, SVK: 2009, EST: 2011, LVA: 2014, LTU: 2015, HRV: 2023, BGR: 2026 };
const TWO: Record<string, string> = { ...Object.fromEntries(Object.entries(LANDS).map(([a, [b]]) => [b, a])), ARG: "AR", HKG: "HK", KWT: "KW", RUS: "RU", UKR: "UA", MNE: "ME" };
/** New money that replaced the old at another rate: the change over these years can't be measured from the file. */
const NEW_MONEY = new Set(["VEN2018", "VEN2021"]);
const bag = (rows: Rows, place: string, day: string, value: string): Bag => {
  const out: Bag = new Map();
  for (const r of rows) if (r[value] && Number.isFinite(Number(r[value]))) out.set(r[place]! + r[day]!, Number(r[value]));
  return out;
};
const diff = (a: number | undefined, b: number | undefined): number | undefined => a === undefined || b === undefined ? undefined : a - b;
const change = (a: number | undefined, b: number | undefined): number | undefined => a === undefined || !b ? undefined : (a / b - 1) * 100;

export function makeFlags(s: FlagSources, names: Record<string, string>, to: number): Flags {
  const rate = bag(s.rates, "country_code", "date", "rate"), bond = bag(s.yields, "iso3", "date", "long_term_rate"), cash = bag(s.money, "Country", "Date", "Exchange rate");
  const index = bag(s.index, "country_code", "date", "price"), real = bag(s.real, "country_code", "date", "price"), nominal = bag(s.nominal, "country_code", "date", "price"), plant = bag(s.factories, "country_code", "month", "manufacturing_12_month_average");
  /** The central bank's rate at the end of a year, no more than ten days old. */
  const own = s.banks ?? {}, bis: Banks = {};   // the BIS file again, by code, for the places in src/banks.ts
  for (const r of s.rates) if (r.rate && Number.isFinite(Number(r.rate))) (bis[r.country_code!] ??= {})[r.date!] = Number(r.rate);
  const imf = s.imf ?? {}, other = (c: string): boolean => !!EURO[c] || !!bis[TWO[c] ?? "-"] || [1995, 2002, 2026].some(y => extraRate(c, bis, own, y));
  const bank = (c: string, y: number): number | undefined => {
    if (!other(c)) return imf[c]?.[y];   // the IMF only where no other source has any figure, so both ends of a change come from one source
    const more = EURO[c] ? undefined : extraRate(c, bis, own, y), code = more ? undefined : y >= (EURO[c] ?? 9999) ? "XM" : TWO[c];
    for (let d = 31; d > 20; d--) { const day = `${y}-12-${d}`, v = code ? rate.get(code + day) : more?.s[day]; if (v !== undefined) return v; }
    return undefined;
  };
  const out: Flags = {}, index2 = new Set(s.factories.map(r => r.country_code));   // a country in Eurostat's file is never mixed with another source
  for (let y = FROM; y <= to; y++) {
    const all: Record<string, string> = out[y] = {};
    for (const [c, name] of Object.entries(names)) {
      const two = TWO[c] ?? "-", v: Partial<Record<typeof PARTS[number], number | string>> = {};
      const r = bank(c, y), rr = diff(r, bank(c, y - 1)); if (rr !== undefined) { v.rr = round(rr, 2); v.rp = round(r!, 2); }
      const b = bond.get(`${c}${y}-12-01`), yc = diff(b, bond.get(`${c}${y - 1}-12-01`)); if (yc !== undefined) { v.yc = round(yc, 2); v.yl = round(b!, 2); }
      const m = (who: string) => change(cash.get(`${who}${y - 1}-12-01`), cash.get(`${who}${y}-12-01`));   // units for one dollar, so the older rate goes on top
      const fx = NEW_MONEY.has(c + y) ? undefined : m(name) ?? (y >= (EURO[c] ?? 9999) ? m("Euro") : undefined) ?? (s.cash && c !== "USA" ? changeTo(s.cash, c, `${y}-12`)?.v : undefined); if (fx !== undefined && fx < 150) v.fx = round(fx, 1);
      const q = [`${y}-12-31`, `${y}-09-30`].find(d => index.has(two + d) && real.has(two + d) && nominal.has(two + d));
      if (q) {
        let top = 0, when = 0;   // the peak of the eight years before, as today's figures use the peak since 2018
        for (let p = y - 8; p <= y; p++) for (const d of ["03-31", "06-30", "09-30", "12-31"]) { const x = index.get(`${two}${p}-${d}`); if (x !== undefined && `${p}-${d}` <= q && x > top) { top = x; when = p; } }
        Object.assign(v, { hr: round(change(index.get(two + q), top)!, 1), hry: round(real.get(two + q)!, 1), hy: round(nominal.get(two + q)!, 1), hpeak: when, hdate: q });
      }
      const f = plant.get(`${two}${y}-12-01`), iy = change(f, plant.get(`${two}${y - 1}-12-01`));
      if (iy !== undefined) {
        let top = 0, when = 0;
        for (let k = (y - 9) * 12 + 11; k <= y * 12 + 11; k++) { const x = plant.get(`${two}${Math.floor(k / 12)}-${String(k % 12 + 1).padStart(2, "0")}-01`); if (x !== undefined && x > top) { top = x; when = Math.floor(k / 12); } }
        Object.assign(v, { ir: round(change(f, top)!, 1), iy: round(iy, 1), ipeak: when });
      }
      const p = index2.has(two) ? undefined : s.plants?.[c], low = p && slump(p.avg, `${y}-12`, `${y - 9}-12`);
      if (low) Object.assign(v, { ir: round(low.ir, 1), iy: round(low.iy, 1), ipeak: low.ipeak });
      if (Object.keys(v).length) all[c] = PARTS.map(k => v[k] ?? "").join(",");
    }
  }
  return out;
}

const filled = (f: Flags): number => Object.values(f).reduce((n, y) => n + Object.values(y).reduce((k, t) => k + t.split(",").filter(Boolean).length, 0), 0);
/** Throws if a new history looks damaged, so the saved one stays. */
export function compareFlags(was: Flags | null, f: Flags): Flags {
  const years = Object.keys(f);
  if (!years.length || years.some(y => Object.keys(f[y]!).length < 25)) throw new Error("a year has too few countries");
  for (const t of years.flatMap(y => Object.values(f[y]!))) {
    const v = t.split(",");
    if (v.length !== PARTS.length || v.some((x, i) => x !== "" && i !== 9 && !Number.isFinite(Number(x))) || Number(v[4]) < -100 || Number(v[5]) > 0 || Number(v[5]) < -95 || Number(v[10]) > 0 || Number(v[10]) < -95) throw new Error("a figure is out of range");
  }
  if (was && (years.length < Object.keys(was).length || filled(f) < filled(was) * .98)) throw new Error("too many figures lost");
  return f;
}
/** The figures that come from the same sources, by their place in a row. */
export const GROUPS = { rates: [0, 1], yields: [2, 3], currencies: [4], homes: [5, 6, 7, 8, 9], factories: [10, 11, 12] } as const;
export type Group = keyof typeof GROUPS;
/** Puts back the saved figures of a source that failed, so the rest can still be updated. "all": the group's main file failed, so every country keeps its saved figures.
    "some": a smaller source failed, so only countries that now have fewer figures do. A country keeps all its years or none, so its years never mix two sources. */
export function keepLast(was: Flags | null, f: Flags, down: Partial<Record<Group, "all" | "some">>): Flags {
  if (!was) return f;
  const out: Flags = structuredClone(f), cells = (x: Flags, y: string, c: string): string[] => x[y]?.[c]?.split(",") ?? PARTS.map(() => "");
  const places = new Set([was, f].flatMap(x => Object.values(x).flatMap(y => Object.keys(y))));
  for (const [g, how] of Object.entries(down) as [Group, "all" | "some"][]) for (const c of places) {
    const n = (x: Flags): number => Object.keys(x).reduce((k, y) => k + GROUPS[g].filter(i => cells(x, y, c)[i]).length, 0);
    if (how === "some" && n(f) >= n(was)) continue;
    for (const y of Object.keys(out)) {
      const row = cells(out, y, c), old = cells(was, y, c);
      for (const i of GROUPS[g]) row[i] = old[i] ?? "";
      if (row.some(Boolean)) out[y]![c] = row.join(","); else delete out[y]![c];
    }
  }
  return out;
}
export async function updateFlags(to: number, errs: string[]): Promise<string> {
  const more = await currencies(shapes().name), made = await plants(), bank = await banks();   // the daily run has already fetched all three, and listed their problems
  const down: Partial<Record<Group, "all" | "some">> = {};
  if (bank.problems.length) down.rates = "some";
  if (more.problems.length) down.currencies = "some";
  if (made.problems.length) down.factories = "some";
  const file = async (g: Group, repo: string, name: string): Promise<Rows> => {
    try { const rows = await table(repo, name); if (!rows.length) throw new Error("empty file"); return rows; }
    catch (e) { if (down[g] !== "all") errs.push(`flag history, ${g}: ${why(e)}, kept the last figures`); down[g] = "all"; return []; }
  };
  const [rates, yields, money, index, real, nominal, factories] = await Promise.all([file("rates", "central-bank-policy-rates", "daily"), file("yields", "long-term-interest-rates", "interest-rates-monthly"), file("currencies", "exchange-rates", "monthly"), file("homes", "house-prices-global", "real_index"), file("homes", "house-prices-global", "real_year"), file("homes", "house-prices-global", "nominal_year"), file("factories", "eu-industrial-production", "monthly")]);
  const was = read<Flags | null>(FLAGS, null), f = compareFlags(was, keepLast(was, makeFlags({ rates, yields, money, index, real, nominal, factories, cash: more.cash, plants: made.plants, banks: bank.own, imf: imfRates() }, shapes().name, to), down));
  write(FLAGS, f);
  const last = Object.values(f[to]!).map(t => t.split(","));
  return `Warning flags for past years: ${FROM} to ${to}. In ${to}, checked: ${[["central bank rates", 0], ["bond yields", 2], ["currencies", 4], ["home prices", 5], ["factories", 10]].map(([t, i]) => `${t} ${last.filter(v => v[i as number] !== "").length}`).join(", ")}.\n`;
}
