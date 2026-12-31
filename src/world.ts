/** The crisis map's measured signs: rates, bond yields, currencies, home prices and factories. Political signs aren't measured here; they only run out. */
import { extraRate, banks } from "./banks.ts";
import { currencies, latest, placeIds } from "./currencies.ts";
import { table } from "./net.ts";
import { newest, plants, slump } from "./plants.ts";
import { addDays, ago, iso, need, number, ROOT, round, soon, str, why } from "./util.ts";
import type { Row, Series } from "./types.ts";

const SRC = "https://github.com/datasets/";
/** Two-letter code: three-letter code and name. The countries already on the map, and the largest economies. */
export const LANDS: Record<string, [string, string]> = Object.fromEntries(("AL ALB Albania|AT AUT Austria|AU AUS Australia|BA BIH Bosnia and Herzegovina|BE BEL Belgium|BG BGR Bulgaria|BR BRA Brazil|CA CAN Canada|CH CHE Switzerland|CL CHL Chile|CN CHN China|CO COL Colombia|" +
  "CY CYP Cyprus|CZ CZE Czechia|DE DEU Germany|DK DNK Denmark|EE EST Estonia|ES ESP Spain|FI FIN Finland|FR FRA France|GB GBR United Kingdom|GR GRC Greece|HR HRV Croatia|HU HUN Hungary|ID IDN Indonesia|IE IRL Ireland|IL ISR Israel|IN IND India|IS ISL Iceland|IT ITA Italy|" +
  "JP JPN Japan|KR KOR South Korea|LT LTU Lithuania|LU LUX Luxembourg|LV LVA Latvia|MA MAR Morocco|MK MKD Macedonia|MT MLT Malta|MX MEX Mexico|MY MYS Malaysia|NL NLD Netherlands|NO NOR Norway|NZ NZL New Zealand|PE PER Peru|PH PHL Philippines|PL POL Poland|PT PRT Portugal|" +
  "RO ROU Romania|RS SRB Serbia|SA SAU Saudi Arabia|SE SWE Sweden|SG SGP Singapore|SI SVN Slovenia|SK SVK Slovakia|TH THA Thailand|TR TUR Türkiye|US USA United States|ZA ZAF South Africa").split("|").map(x => { const [a, b, ...n] = x.split(" "); return [a!, [b!, n.join(" ")]]; }));
const EURO = "AT BE BG CY DE EE ES FI FR GR HR IE IT LT LU LV MT NL PT SI SK".split(" ");
const MONEY: Record<string, string> = { Australia: "AU", Brazil: "BR", Canada: "CA", China: "CN", Denmark: "DK", India: "IN", Japan: "JP", Malaysia: "MY", Mexico: "MX", "New Zealand": "NZ", Norway: "NO", Singapore: "SG", "South Africa": "ZA", "South Korea": "KR", Sweden: "SE", Switzerland: "CH", Thailand: "TH", "United Kingdom": "GB" };

type Bag = Record<string, Series>;   // place, then day, then value
const bag = (rows: Record<string, string>[], place: string, day: string, value: string): Bag => {
  const out: Bag = {};
  for (const r of rows) if (r[value] && Number.isFinite(Number(r[value]))) (out[r[place]!] ??= {})[r[day]!] = Number(r[value]);
  return out;
};
const days = (s: Series): string[] => Object.keys(s).sort();
const lastDay = (s: Series): string => need(days(s).at(-1));
/** The last value on or before a day, not older than the slack. */
const at = (s: Series, day: string, slack = 10): number => s[need(days(s).filter(d => d <= day && d >= addDays(day, -slack)).at(-1))]!;

const clear = (r: Row, keys: string): void => { for (const k of keys.split(" ")) delete r[k]; };
type Find = (code: string) => Row | undefined;
/** Which source checked each country's central bank rate (see src/banks.ts), currency and factories: f the Fed, b BIS, t US Treasury, d uses the dollar; e Eurostat, u UNIDO, o OECD, t Taiwan. The page needs it to tell "not flagged" from "not checked". */
export interface Checked { fx: Record<string, string>; ir: Record<string, string>; rr?: Record<string, string> }
export const CHECKED = ROOT + "data/checked.json";
export const LINKS = { rr: { b: SRC + "central-bank-policy-rates", e: SRC + "central-bank-policy-rates", f: SRC + "central-bank-policy-rates", c: SRC + "central-bank-policy-rates", a: SRC + "central-bank-policy-rates", u: "https://bank.gov.ua/en/monetary", w: "https://www.cbc.gov.tw/en/" } as Record<string, string>, fx: { f: SRC + "exchange-rates", b: "https://data.bis.org/topics/XRU", t: "https://fiscaldata.treasury.gov/datasets/treasury-reporting-rates-exchange/treasury-reporting-rates-of-exchange", d: "" }, ir: { e: SRC + "eu-industrial-production", u: "https://stat.unido.org/", o: "https://data-explorer.oecd.org/", t: "https://service.moea.gov.tw/EE520/" } } as Record<keyof Checked, Record<string, string>>;

/** Change in the policy rate over 12 months: the BIS file, then the national banks and shared money in src/banks.ts. */
export async function rates(find: Find, place: (id: string) => Row, names: Record<string, string>, seen: Record<string, string>, errs: string[]): Promise<void> {
  const all = bag(await table("central-bank-policy-rates", "daily"), "country_code", "date", "rate"), more = await banks(), year = +iso(Date.now()).slice(0, 4);
  errs.push(...more.problems);
  const set = (r: Row, s: Series, src: string): void => {
    const d = lastDay(s);
    if (d < addDays(iso(Date.now()), -100)) return;
    if (d < str(r.rdate)) { seen[str(r.id)] = src; return; }   // the file lags for some countries: keep the newer figure
    try { r.rr = round(s[d]! - at(s, ago(d, 12)), 3); } catch { return; }
    r.rp = s[d]!; r.rdate = d; r.rurl = LINKS.rr[src] ?? LINKS.rr.b; seen[str(r.id)] = src;
  };
  for (const c of Object.keys(LANDS)) {
    const s = EURO.includes(c) ? all.XM : all[c], r = find(c);
    if (s && r) set(r, s, EURO.includes(c) ? "e" : "b");
  }
  const first = new Set(Object.values(LANDS).map(x => x[0]));
  for (const id of placeIds) {
    const x = first.has(id) || !names[id] ? undefined : extraRate(id, all, more.own, year);
    if (x) set(place(id), x.s, x.src);
  }
}
/** Change in the 10-year government bond yield over 12 months. */
export async function yields(find: Find): Promise<void> {
  const all = bag(await table("long-term-interest-rates", "interest-rates-monthly"), "iso3", "date", "long_term_rate");
  for (const [c, [id]] of Object.entries(LANDS)) {
    const s = all[id], r = find(c);
    if (!s || !r) continue;
    const d = lastDay(s), y = s[ago(d, 12)];
    if (d < ago(iso(Date.now()), 5) || y === undefined || d.slice(0, 7) < str(r.ydate)) continue;
    r.yc = round(s[d]! - y, 2); r.yl = round(s[d]!, 2); r.ydate = d.slice(0, 7); r.yurl = SRC + "long-term-interest-rates";
  }
}
/** Change in a currency's value against the dollar over 12 months. */
export async function money(find: Find, seen: Checked["fx"]): Promise<void> {
  const all = bag(await table("exchange-rates", "daily"), "Country", "Date", "Exchange rate");
  const each: [string, Series | undefined][] = [...Object.entries(MONEY).map(([n, c]): [string, Series | undefined] => [c, all[n]]), ...EURO.map((c): [string, Series | undefined] => [c, all.Euro])];
  for (const [c, s] of each) {
    const r = find(c);
    if (!s || !r) continue;
    const d = lastDay(s);
    if (d < addDays(iso(Date.now()), -45) || d < str(r.mdate) && number(r.fx)) continue;
    let v: number; try { v = round((at(s, ago(d, 12)) / s[d]! - 1) * 100, 1); } catch { continue; }
    seen[LANDS[c]![0]] = "f";
    if (v <= -8) { r.fx = v; r.mdate = d; r.murl = SRC + "exchange-rates"; }
    else if (number(r.fx)) { delete r.fx; if (!number(r.eq)) clear(r, "mdate murl"); }
  }
}
/** The same for the currencies that file doesn't have. */
export async function moreMoney(place: (id: string) => Row, names: Record<string, string>, seen: Checked["fx"], errs: string[]): Promise<void> {
  const { cash, problems } = await currencies(names);
  errs.push(...problems);
  for (const id of placeIds) {
    const c = seen[id] === "f" || id === "USA" ? undefined : latest(cash, id);
    if (!c) continue;
    seen[id] = c.src;
    const r = place(id), v = round(c.v, 1);
    if (c.day < str(r.mdate) && number(r.fx)) continue;   // a newer figure was looked up
    if (v <= -8) { r.fx = v; r.mdate = c.day; r.murl = LINKS.fx[c.src]!; }
    else if (number(r.fx)) { delete r.fx; if (!number(r.eq)) clear(r, "mdate murl"); }
  }
}
/** Home prices, after and before inflation. */
export async function homes(find: Find): Promise<void> {
  const [index, real, nominal] = await Promise.all(["real_index", "real_year", "nominal_year"].map(async n => bag(await table("house-prices-global", n), "country_code", "date", "price"))) as [Bag, Bag, Bag];
  for (const c of Object.keys(LANDS)) {
    const s = index[c], r = find(c);
    if (!s || !r) continue;
    const d = lastDay(s), hry = real[c]?.[d], hy = nominal[c]?.[d];
    if (d <= str(r.hdate) || hry === undefined || hy === undefined) continue;
    const top = days(s).filter(x => x >= "2018").reduce((a, b) => s[b]! > s[a]! ? b : a);
    Object.assign(r, { hr: round((s[d]! / s[top]! - 1) * 100, 1), hry: round(hry, 1), hy: round(hy, 1), hpeak: top.slice(0, 4), hdate: d, hurl: SRC + "house-prices-global" });
    clear(r, "hnom hcity");
  }
}
/** Factory output in Europe: a 12-month average against its peak. */
export async function factories(find: Find, seen: Checked["ir"]): Promise<void> {
  const all = bag(await table("eu-industrial-production", "monthly"), "country_code", "month", "manufacturing_12_month_average");
  for (const c of Object.keys(LANDS)) {
    const s = all[c], r = find(c);
    if (!s || !r) continue;
    const d = lastDay(s), y = s[ago(d, 12)], end = addDays(ago(d, -1), -1);
    if (y === undefined || end < str(r.idate) || d < ago(iso(Date.now()), 8)) continue;
    seen[LANDS[c]![0]] = "e";
    const top = days(s).filter(x => x >= "2017-12").reduce((a, b) => s[b]! > s[a]! ? b : a);
    Object.assign(r, { ir: round((s[d]! / s[top]! - 1) * 100, 1), iy: round((s[d]! / y - 1) * 100, 1), ipeak: top.slice(0, 4), idate: end, iurl: SRC + "eu-industrial-production" });
  }
}
/** The same outside Eurostat's area. */
export async function moreFactories(place: (id: string) => Row, names: Record<string, string>, seen: Checked["ir"], errs: string[]): Promise<void> {
  const got = await plants();
  errs.push(...got.problems);
  for (const [id, p] of Object.entries(got.plants)) {
    const m = newest(p.avg), s = m && names[id] && seen[id] !== "e" ? slump(p.avg, m, "2017-12") : undefined;
    if (!s) continue;
    seen[id] = p.src;
    Object.assign(place(id), { ir: round(s.ir, 1), iy: round(s.iy, 1), ipeak: s.ipeak, idate: addDays(ago(m + "-01", -1), -1), iurl: LINKS.ir[p.src]! });
  }
}

const ALWAYS_HOMES = ["AUS", "CAN", "GBR", "USA", "ARG"], v = (x: unknown, or: number): number => number(x) ? x : or;
/** Keeps figures only where they say something, and lets signs that nobody has checked lately run out. */
export function tidy(r: Row, now = iso(Date.now())): void {
  const asof = str(r.asof), older = (n: number) => asof < ago(now, n);
  if (older(3)) for (const k of ["protest", "violence"]) if (r[k] === 1) { if (k === "protest") r[k] = 0; else delete r[k]; }
  if (older(18) && r.fell === 1) r.fell = 0;
  if (older(6)) { if ("fell" in r) r.pol = 0; clear(r, "def dnote durl"); }   // pol 0: politics hasn't been checked lately
  if (number(r.fx) && str(r.mdate) < ago(now, 6)) delete r.fx;
  if (number(r.eq) && str(r.mdate) < ago(now, 6)) delete r.eq;
  if (!number(r.fx) && !number(r.eq)) clear(r, "mdate murl");
  if (v(r.rr, 0) < .75 && v(r.yc, 0) < .75 && r.def !== 1 && v(r.fx, 0) > -10) clear(r, "rr rp rdate rurl yc yl ydate yurl");
  if (v(r.hr, 0) > -10 && v(r.hy, 0) > -5 && !ALWAYS_HOMES.includes(str(r.id))) clear(r, "hr hry hy hpeak hdate hurl hnom hcity");
  if (v(r.ir, 0) > -7 || str(r.idate) < ago(now, 15)) clear(r, "ir iy ipeak idate iurl");
}

export async function updateWorld(rows: Row[], errs: string[], names: Record<string, string>, was: Checked): Promise<{ rows: Row[]; checked: Checked }> {
  const list = rows.map(r => ({ ...r })), fresh = new Map<string, Row>();
  const checked: Checked = { fx: {}, ir: {}, rr: {} }, place = (id: string, name = names[id] ?? id): Row => {
    let r = list.find(x => x.id === id) ?? fresh.get(id);
    if (!r) { r = { id, name, asof: iso(Date.now()), pol: 0 }; fresh.set(id, r); }
    return r;
  };
  const find: Find = c => place(...LANDS[c]!);
  const jobs: Record<string, () => Promise<void>> = { rates: () => rates(find, place, names, checked.rr!, errs), yields: () => yields(find), money: () => money(find, checked.fx), "more money": () => moreMoney(place, names, checked.fx, errs), homes: () => homes(find), factories: () => factories(find, checked.ir), "more factories": () => moreFactories(place, names, checked.ir, errs) };
  const part: Record<string, keyof Checked> = { rates: "rr", money: "fx", "more money": "fx", factories: "ir", "more factories": "ir" }, down = new Set<keyof Checked>();
  for (const [name, f] of Object.entries(jobs)) {
    const n = errs.length;
    try { await f(); } catch (e) { errs.push(`map, ${name}: ${why(e)}`); }
    if (errs.length > n && part[name]) down.add(part[name]);
  }
  for (const r of [...list, ...fresh.values()]) tidy(r);
  for (const k of down) checked[k] = { ...was[k], ...checked[k] };   // a source was down: its countries keep their saved figures, so they still count as checked
  for (const k of ["fx", "ir", "rr"] as const) if (Object.keys(checked[k] ?? {}).length < Object.keys(was[k] ?? {}).length * .6) checked[k] = was[k] ?? {};   // a file came back nearly empty
  return { rows: [...list, ...[...fresh.values()].filter(r => Object.keys(r).length > 4)].sort((a, b) => str(a.id).localeCompare(str(b.id))), checked };
}

/** Change on a year in the share of US adults in the workforce, for the reverse test. */
export async function workforce(signs: Row[]): Promise<void> {
  const rows = (await table("us-labor-force-participation", "participation-rate")).filter(r => r.age_group === "16 and over" && r.sex === "All" && r.participation_rate), s = Object.fromEntries(rows.map(r => [r.month!, Number(r.participation_rate)]));
  const d = lastDay(s), y = need(s[ago(d, 12)]), r = need(signs.find(x => x.id === "part")), end = addDays(ago(d, -1), -1);
  if (!soon(end) || end <= str(r.asof)) return;
  const now = round(s[d]! - y, 1);
  r.now = now; r.asof = end;
  r.note = `${now < 0 ? "Down" : now > 0 ? "Up" : "Unchanged"} from ${y.toFixed(1)}% to ${s[d]!.toFixed(1)}% in a year. A fall of 0.3 points or more counts. Falls of 0.7 points or more have mostly come after recessions.`;
}
