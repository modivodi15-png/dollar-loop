/** Currencies against the dollar for every country: month ends from the Bank for International Settlements, and quarter ends from the US Treasury where that has none.
    Both ends of a change always come from the same source. A move of more than half counts only if both sources show it, since it is often new money or a switch from an official to a market rate. */
import { BY_TWO, PLACES } from "./codes.ts";
import { getBytes, getJson } from "./net.ts";
import { addDays, iso, number } from "./util.ts";
import type { Series } from "./types.ts";
import { unzip } from "./xlsx.ts";

const BIS = "https://data.bis.org/static/bulk/WS_XRU_csv_col.zip", TREASURY = "https://api.fiscaldata.treasury.gov/services/api/fiscal_service/v1/accounting/od/rates_of_exchange";
type Bag = Record<string, Series>;   // place, then month as 2026-11, then units for one dollar
export interface Cash { bis: Bag; treasury: Bag }

/** Places that use another country's money, and the first full year they did. */
const SHARED: Record<string, [string, number]> = { LIE: ["CHE", 1995], KIR: ["AUS", 1995], NRU: ["AUS", 1995], TUV: ["AUS", 1995], WBG: ["ISR", 1995], AND: ["DEU", 2000], SMR: ["DEU", 2000], MNE: ["DEU", 2003], UVK: ["DEU", 2003] };
const DOLLAR: Record<string, number> = { PAN: 1995, PRI: 1995, MHL: 1995, FSM: 1995, PLW: 1995, ECU: 2001, TLS: 2001, SLV: 2002 };
/** The Treasury's names where they differ from the page's. */
const ALSO: Record<string, string> = Object.fromEntries(("Antigua & Barbuda=ATG|Bahamas=BHS|Bosnia=BIH|Burma=MMR|Cape Verde=CPV|Central African Republic=CAF|Congo=COG|Cote D'Ivoire=CIV|Czech Republic=CZE|Czechia=CZE|Democratic Republic Of Congo=COD|Dominican Republic=DOM|Equatorial Guinea=GNQ|Eswatini=SWZ|Swaziland=SWZ|Gambia=GMB|" +
  "Guinea Bissau=GNB|Hong Kong=HKG|Korea=KOR|Kyrgyzstan=KGZ|Laos=LAO|Marshall Islands=MHL|Micronesia=FSM|Myanmar=MMR|Republic Of North Macedonia=MKD|Macedonia Fyrom=MKD|Macedonia=MKD|Russia=RUS|Sao Tome & Principe=STP|Solomon Islands=SLB|Somali=SOM|South Sudan=SSD|St. Lucia=LCA|" +
  "Syria=SYR|Taiwan=TWN|Timor-Leste=TLS|East Timor=TLS|Trinidad & Tobago=TTO|Turkey=TUR|Western Samoa=WSM|Vietnam=VNM|United Kingdom=GBR|United Arab Emirates=ARE|Saudi Arabia=SAU|Papua New Guinea=PNG|New Zealand=NZL|South Africa=ZAF|Sri Lanka=LKA|Sierra Leone=SLE|Costa Rica=CRI|El Salvador=SLV|Burkina Faso=BFA").split("|").map(x => x.split("=")));

const cells = (line: string): string[] => [...line.matchAll(/(?:^|,)(?:"((?:[^"]|"")*)"|([^,]*))/g)].map(x => (x[1] ?? x[2] ?? "").replace(/""/g, '"'));
/** Reads only the month-end rows: the file has a column for every day since 1791. */
export function parseBis(text: string): Bag {
  const lines = text.split(/\r?\n/), head = cells(lines[0]!), at = (k: string) => { const i = head.indexOf(k); if (i < 0) throw new Error("the BIS file has changed"); return i; };
  const freq = at("FREQ"), area = at("REF_AREA"), kind = at("COLLECTION"), months = head.flatMap((h, i): [number, string][] => /^\d{4}-\d\d$/.test(h) && h >= "1994-12" ? [[i, h]] : []), out: Bag = {};
  for (const line of lines.slice(1)) {
    if (!/^"?M"?,/.test(line)) continue;
    const c = cells(line), id = BY_TWO[c[area]!];
    if (c[freq] !== "M" || c[kind] !== "E" || !id) continue;
    for (const [i, m] of months) { const v = Number(c[i]); if (v > 0 && Number.isFinite(v)) (out[id] ??= {})[m] = v; }
  }
  return out;
}
export function parseTreasury(rows: Record<string, string>[], names: Record<string, string>): Bag {
  const known: Record<string, string> = { ...Object.fromEntries(Object.entries(names).map(([id, n]) => [n.toLowerCase(), id])), ...Object.fromEntries(Object.entries(ALSO).map(([n, id]) => [n.toLowerCase(), id])) }, out: Bag = {};
  for (const r of rows) {
    const text = r.country_currency_desc ?? "", id = known[text.slice(0, text.lastIndexOf("-")).toLowerCase()], v = Number(r.exchange_rate), day = r.record_date ?? "";
    if (!id || !(v > 0) || r.effective_date !== day || /Chavito|Fuerte/.test(text)) continue;   // a rate changed during the quarter comes as an extra row with a later date
    (out[id] ??= {})[day.slice(0, 7)] = v;
  }
  return out;
}
const before = (m: string): string => `${+m.slice(0, 4) - 1}${m.slice(4)}`;
const move = (s: Series | undefined, m: string): number | undefined => { const now = s?.[m], old = s?.[before(m)]; return now && old ? (old / now - 1) * 100 : undefined; };
/** The quarter end in or before a month. */
const quarter = (m: string): string => { const n = Math.floor(+m.slice(5) / 3) * 3; return n ? `${m.slice(0, 5)}${String(n).padStart(2, "0")}` : `${+m.slice(0, 4) - 1}-12`; };

/** The change over the 12 months to a month, and where it is from: b BIS, t Treasury, d uses the dollar. */
export function changeTo(cash: Cash, place: string, month: string): { v: number; src: string } | undefined {
  const y = +month.slice(0, 4);
  if (y > (DOLLAR[place] ?? 9999)) return { v: 0, src: "d" };
  const other = SHARED[place], id = other && y > other[1] - (other[1] === 1995 ? 1 : 0) ? other[0] : place;
  const b = move(cash.bis[id], month), t = move(cash.treasury[id], quarter(month));
  if (b !== undefined) return Math.abs(b) <= 50 || month < "2002-03" || t !== undefined && Math.abs(t - b) <= 20 ? { v: b, src: "b" } : undefined;   // the Treasury's rates start in 2001
  const own = move(cash.treasury[id], month);
  return own !== undefined && Math.abs(own) <= 50 ? { v: own, src: "t" } : undefined;
}
/** The newest change for a place, if it isn't too old. */
export function latest(cash: Cash, place: string, now = iso(Date.now())): { v: number; src: string; day: string } | undefined {
  const id = SHARED[place]?.[0] ?? (DOLLAR[place] ? "CHE" : place);
  for (const [s, days] of [[cash.bis[id], 130], [cash.treasury[id], 200]] as const) {
    const m = Object.keys(s ?? {}).filter(m => m <= now.slice(0, 7)).sort().at(-1);
    if (!m) continue;
    const end = iso(Date.UTC(+m.slice(0, 4), +m.slice(5), 0)), day = end < now ? end : now;
    if (day < addDays(now, -days)) continue;
    const c = changeTo(cash, place, m);
    if (c && number(c.v)) return { ...c, day };
  }
  return undefined;
}

let kept: Promise<{ cash: Cash; problems: string[] }> | undefined;
/** Both sources, fetched once for a run. If one fails, the other still serves. */
export const currencies = (names: Record<string, string>): Promise<{ cash: Cash; problems: string[] }> => kept ??= (async () => {
  const ask = async (filter: string) => (await getJson(`${TREASURY}?fields=record_date,effective_date,country_currency_desc,exchange_rate&filter=${filter}&page%5Bsize%5D=10000`)).data as Record<string, string>[];
  const [b, t] = await Promise.allSettled([
    (async () => { const z = unzip(await getBytes(BIS), 200_000_000), name = [...z.keys()].find(k => k.endsWith(".csv")); return parseBis(z.get(name ?? "")!()); })(),
    Promise.all([ask("record_calendar_month:eq:12"), ask(`record_date:gte:${addDays(iso(Date.now()), -800)}`)]).then(x => parseTreasury(x.flat(), names))]);
  const problems: string[] = [], cash: Cash = { bis: {}, treasury: {} };
  if (b.status === "fulfilled" && Object.keys(b.value).length > 100) cash.bis = b.value; else problems.push("map, BIS currencies: not available");
  if (t.status === "fulfilled" && Object.keys(t.value).length > 100) cash.treasury = t.value; else problems.push("map, Treasury currencies: not available");
  if (problems.length > 1) kept = undefined;
  return { cash, problems };
})();
export const placeIds = PLACES.map(p => p.id);
