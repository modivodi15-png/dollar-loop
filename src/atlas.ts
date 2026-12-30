/** The crisis map's yearly figures and grades, 1995 to next year: refreshed, gaps filled where a free source has a like figure, and every remaining gap counted.
    A gap is never guessed. Each figure carries a one-letter mark that says where it came from:
    i IMF outlook, w World Bank, s United Nations, o OECD, g IMF Global Debt Database, k the same but central government only, c carried forward from the last IMF figure (two years at most),
    d default database, q the same but set against a GDP figure three to eight years old, p its last year carried forward, n country not in that database, u in default for an unknown amount, x amount known but no GDP to compare it with, - nothing found. */
import { readFileSync } from "node:fs";
import { unGrowth } from "./growth.ts";
import { table } from "./net.ts";
import { need, read, ROOT, round, why, write } from "./util.ts";

export const MAP = ROOT + "data/map.json", FROM = 1995;
export const FIELDS = ["growth", "prices", "debt", "balance", "default"] as const;
const LIMITS: [number, number][] = [[-100, 300], [-60, 1e10], [0, 2000], [-400, 400], [0, 5000]];
type Rows = Record<string, string>[];
type Bag = Map<string, number>;   // country and year, then value
export interface Sources { weo: Rows; defaults: Rows; gdp: Rows; prices: Rows; debt: Rows; oecd: Rows; un: Rows }
export interface Atlas {
  from: number; to: number; now: number; month: string; def: number;   // now: the first year that is an IMF estimate. def: the last year of the default database
  lv: Record<string, string>; vals: Record<string, string>; by: Record<string, string>; share: number[][];
  gaps: Record<string, number>; lost: string[];   // lost: figures an earlier run had and the sources no longer give
}

/** The other sources' codes for two places. */
const CODE: Record<string, string> = { WBG: "PSE", UVK: "XKX" };
const bag = (rows: Rows, place: string, year: string, value: string): Bag => {
  const out: Bag = new Map();
  for (const r of rows) if (r[value] && Number.isFinite(Number(r[value]))) out.set(r[place]! + r[year]!, Number(r[value]));
  return out;
};
const step = (x: number, l: [number, number, number]): number => x >= l[0] ? 3 : x >= l[1] ? 2 : x >= l[2] ? 1 : 0;

/** The rule on the page: the worst sign sets the grade, two verge signs make a crisis, and three strained ones make a verge. "." means no usable figures. */
export function grade([g, p, d, b, df]: (number | null)[]): string {
  const signs = [g == null ? 0 : step(-g, [5, 2, 1e-9]), p == null ? 0 : step(p, [40, 20, 10]), df == null ? 0 : step(df, [5, 1, .25]), d != null && b != null && d >= 100 && b <= -5 ? 1 : 0];
  let v = Math.max(...signs);
  if (g == null && p == null && d == null && b == null && !v) return ".";
  if (signs.filter(x => x === 2).length > 1) v = 3;
  if (v < 2 && signs.filter(x => x === 1).length > 2) v = 2;
  return String(v);
}
/** Whether a second source tracks the IMF closely enough for this country: the middle difference in the years both have. With under three such years there is nothing to compare. */
export function agrees(a: Bag, b: Bag, one: string, two: string, to: number, most: number): boolean {
  const d: number[] = [];
  for (let y = FROM; y <= to; y++) { const p = a.get(one + y), q = b.get(two + y); if (p !== undefined && q !== undefined) d.push(Math.abs(p - q)); }
  return d.length < 3 || d.sort((x, y) => x - y)[d.length >> 1]! <= most;
}

export function make(s: Sources, places: string[]): Atlas {
  const vintage = need(/^(20\d\d)-(\d\d)$/.exec(s.weo.map(r => r.weo_vintage ?? "").sort().at(-1) ?? ""), "the IMF edition"), now = +vintage[1]!, to = now + 1;
  const weo = s.weo.filter(r => r.weo_vintage === vintage[0]);
  const imf = ["gdp_growth", "inflation", "gov_debt", "gov_balance"].map(k => bag(weo, "iso3", "year", k));
  for (let y = 1980; y < 2000; y++) if (imf[2]!.get("COG" + y) === 0) imf[2]!.delete("COG" + y);   // the source says to read Congo's zeros as no figure
  const others: [string, Bag, number][][] = [[["s", bag(s.un, "iso3", "year", "growth"), 2]], [["w", bag(s.prices, "Country Code", "Year", "Inflation"), 2]],
    [["g", bag(s.debt, "iso3", "year", "general_government_debt"), 2], ["k", bag(s.debt, "iso3", "year", "central_government_debt"), 10]], [["o", bag(s.oecd, "country_code", "year", "net_lending_pct_gdp"), 2]]];
  const gdp = bag(s.gdp, "Country Code", "Year", "Value"), owed = new Map(s.defaults.map(r => [r.country_code! + r.year, r])), listed = new Set(s.defaults.map(r => r.country_code));
  const def = Math.min(now, Math.max(...s.defaults.map(r => +r.year!).filter(Number.isFinite)));
  /** GDP in dollars and its age in years. Places in conflict stop publishing it, so it may be up to eight years old. */
  const size = (c: string, y: number): [number, number] | undefined => { for (let n = 0; n < 9; n++) { const x = gdp.get(c + (y - n)); if (x) return [x, n]; } return undefined; };
  const a: Atlas = { from: FROM, to, now, month: vintage[2] === "04" ? "April" : vintage[2] === "10" ? "October" : "", def, lv: {}, vals: {}, by: {}, share: [], gaps: Object.fromEntries(FIELDS.map(f => [f, 0])), lost: [] };
  for (const c of places) {
    const c2 = CODE[c] ?? c, vals: string[] = [], by: string[] = [], use = others.map((l, k) => l.filter(([, b, most]) => agrees(imf[k]!, b, c, c2, to, most)));
    let lv = "";
    for (let y = FROM; y <= to; y++) {
      const v: (number | null)[] = []; let marks = "";
      for (let k = 0; k < 4; k++) {
        let x = imf[k]!.get(c + y), m = "i";
        if (x === undefined) for (const [mark, b] of use[k]!) { const z = b.get(c2 + y); if (z !== undefined) { x = round(z, 1); m = mark; break; } }
        for (let n = 1; n < 3 && x === undefined; n++) { x = imf[k]!.get(c + (y - n)); m = "c"; }
        v.push(x ?? null); marks += x === undefined ? "-" : m;
      }
      const at = Math.min(y, def), r = owed.get(c2 + at), money = r?.debt_in_default_usd_million, usd = Number(money || 0), g = size(c2, at);
      let share: number | null = null, m = listed.has(c2) ? "-" : "n";
      if (r) {
        if (!usd && r.some_amounts_unknown === "true") m = "u";
        else if (!usd) { share = 0; m = "d"; }
        else if (g) { share = round(usd * 1e6 / g[0] * 100, 2); m = g[1] > 2 ? "q" : "d"; }
        else m = "x";
      }
      if (m === "d" && y > def) m = "p";
      v.push(share); marks += m;
      v.forEach((x, k) => { const [lo, hi] = LIMITS[k]!; if (x !== null && (x < lo || x > hi)) { v[k] = null; marks = marks.slice(0, k) + "-" + marks.slice(k + 1); } });
      v.forEach((x, k) => { if (x === null) a.gaps[FIELDS[k]!]!++; });
      vals.push(v.map(x => x ?? "").join(",")); by.push(marks); lv += grade(v);
    }
    a.lv[c] = lv; a.vals[c] = vals.join(";"); a.by[c] = by.join(";");
  }
  for (let y = FROM; y <= to; y++) {
    const sum = [0, 0, 0, 0];
    for (const c of places) { const l = a.lv[c]![y - FROM]!, g = l === "." ? undefined : size(CODE[c] ?? c, Math.min(y, now - 1)); if (g) sum[+l]! += g[0]; }
    const all = sum.reduce((p, q) => p + q, 0);
    a.share.push(sum.map(x => round(x / all * 100, 1)));
  }
  return a;
}

const cells = (a: Atlas): Map<string, string> => new Map(Object.entries(a.vals).flatMap(([c, t]) => t.split(";").flatMap((y, i) => y.split(",").map((x, k): [string, string] => [`${c} ${a.from + i} ${FIELDS[k]}`, x]))));
/** Compares a new set with the saved one. Throws if it looks damaged, so the saved one stays. Otherwise notes which figures were lost. */
export function compare(was: Atlas | null, a: Atlas): Atlas {
  const have = cells(a), n = have.size, full = [...have.values()].filter(Boolean).length;
  if (n !== Object.keys(a.lv).length * (a.to - a.from + 1) * 5 || full < n * .8) throw new Error("too many gaps");
  for (const c of ["USA", "CHN", "IND", "DEU", "JPN", "GBR"]) if (a.by[c]?.split(";")[a.now - a.from]?.slice(0, 4) !== "iiii") throw new Error("a large country has a gap");
  if (!was) return a;
  if (a.now < was.now || a.to < was.to || a.def < was.def) throw new Error("older than the saved figures");
  const old = cells(was), before = [...old.values()].filter(Boolean).length, gone = [...old].filter(([k, v]) => v && !have.get(k)).map(([k]) => k);
  if (gone.length > before * .02) throw new Error("too many figures lost");
  let moved = 0; for (const c in was.lv) for (let i = 0; i < was.lv[c]!.length; i++) if (was.lv[c]![i] !== a.lv[c]?.[i]) moved++;
  if (moved > n / 5 * .1) throw new Error("too many grades changed");
  a.lost = [...new Set([...was.lost, ...gone])].filter(k => have.has(k) && !have.get(k)).sort();   // stays listed until it is back
  return a;
}

/** The shapes, names and dots, which never change by themselves. */
export const shapes = (): { name: Record<string, string> } & Record<string, unknown> => JSON.parse(readFileSync(ROOT + "public/world.js", "utf8").replace(/^window\.WORLD=/, "").replace(/;?\s*$/, ""));
/** Short text for the run's summary: the gaps by figure, the worst years, and anything newly missing. */
export function gapReport(a: Atlas): string {
  const all = Object.keys(a.lv).length, years = a.to - a.from + 1, i = a.now - a.from;
  const row = FIELDS.map((f, k) => {
    const per = Array.from({ length: years }, (_, y) => Object.values(a.vals).filter(t => t.split(";")[y]!.split(",")[k] === "").length), most = Math.max(...per);
    return `| ${f} | ${a.gaps[f]} of ${all * years} | ${per[i]} | ${most} in ${a.from + per.indexOf(most)} |`;
  });
  return `### Gaps on the crisis map\n\nIMF edition: ${a.month} ${a.now}. Defaults to ${a.def}.\n\n| Figure | Blank, all years | Blank in ${a.now} | Worst year |\n|---|---|---|---|\n${row.join("\n")}\n\n` + (a.lost.length ? `No longer given by the sources: ${a.lost.slice(0, 40).join("; ")}${a.lost.length > 40 ? ` and ${a.lost.length - 40} more` : ""}.` : "Nothing went missing since the last run.") + "\n";
}

/** The UN's figures already on the map, for a day when its site can't be reached. */
export const savedGrowth = (a: Atlas | null): Rows => Object.entries(a?.by ?? {}).flatMap(([iso3, t]) => t.split(";").flatMap((m, i) => m[0] === "s" ? [{ iso3, year: String(a!.from + i), growth: a!.vals[iso3]!.split(";")[i]!.split(",")[0]! }] : []));
export async function updateAtlas(errs: string[] = []): Promise<Atlas> {
  const saved = read<Atlas | null>(MAP, null), un = unGrowth().catch((e: unknown) => { errs.push(`map, UN growth: ${why(e)}`); return savedGrowth(saved); });
  const [weo, defaults, gdp, prices, debt, oecd] = await Promise.all([table("imf-world-economic-outlook", "weo-by-country"), table("sovereign-debt-defaults", "defaults-by-country"), table("gdp", "gdp"), table("inflation", "inflation-consumer"), table("global-debt", "debt-by-country"), table("oecd-government-debt", "general-government")]);
  const a = compare(saved, make({ weo, defaults, gdp, prices, debt, oecd, un: await un }, Object.keys(shapes().name).sort()));
  write(MAP, a);
  return a;
}
