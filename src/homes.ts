/** The map's two house price layers, latest quarter only:
    - prices: the change over a year in home prices, after and before inflation, from the Bank for International Settlements (about 57 countries).
    - price to income: home prices against household income, as a share of the country's long-run average, from the OECD (about 37 countries).
      Where the OECD publishes that share itself we use its figure (o). Elsewhere we work it out from its price-to-income index over all the quarters it has (c), only with 15 years or more.
    A source that fails, or gives far fewer countries than last time, keeps last time's figures. */
import { BY_TWO, PLACES } from "./codes.ts";
import { csv, get, getBytes } from "./net.ts";
import { iso, read, ROOT, round, stamp, write } from "./util.ts";
import { unzip } from "./xlsx.ts";

export const HOMES = ROOT + "data/homes.json";
export const BIS_SPP = "https://data.bis.org/static/bulk/WS_SPP_csv_col.zip";
export const OECD_HP = "https://sdmx.oecd.org/public/rest/data/OECD.ECO.MPD,DSD_AN_HOUSE_PRICES@DF_HOUSE_PRICES,1.0/.Q.HPI_YDH+HPI_YDH_AVG.?format=csvfile";
export const HOME_LINKS = { bis: "https://data.bis.org/topics/RPP", oecd: "https://data-explorer.oecd.org/vis?df[ds]=dsDisseminateFinalDMZ&df[id]=DSD_AN_HOUSE_PRICES%40DF_HOUSE_PRICES&df[ag]=OECD.ECO.MPD" };
/** q quarter as 2026-Q3; ry, ny change on a year after and before inflation, in %. */
export interface Price { q: string; ry: number; ny?: number }
/** v price to income as % of the long-run average; src o OECD's own figure, c worked out here; since: the first year in the average. */
export interface Ratio { q: string; v: number; src: "o" | "c"; since: string }
export interface Homes { at: string; prices: Record<string, Price>; ratio: Record<string, Ratio> }

const ids = new Set(PLACES.map(p => p.id));
const qn = (q: string): number => +q.slice(0, 4) * 4 + +q.slice(6) - 1;
const quarterOf = (day: string): string => `${day.slice(0, 4)}-Q${Math.floor((+day.slice(5, 7) - 1) / 3) + 1}`;
/** Not older than this many quarters before the current one. */
const fresh = (q: string, most: number, now: string): boolean => qn(quarterOf(now)) - qn(q) <= most;

/** The BIS file has one row for each series and a column for each quarter since 1927. */
export function parseSpp(text: string, now = iso(Date.now())): Record<string, Price> {
  const rows = csv(text), out: Record<string, Price> = {};
  if (!rows[0] || !("REF_AREA" in rows[0]) || !("UNIT_MEASURE" in rows[0])) throw new Error("the BIS file has changed");
  const quarters = Object.keys(rows[0]).filter(k => /^\d{4}-Q[1-4]$/.test(k)).sort();
  const pick = (value: string) => Object.fromEntries(rows.filter(r => r.FREQ === "Q" && r.VALUE === value && r.UNIT_MEASURE === "771").map(r => [r.REF_AREA!, r]));
  const real = pick("R"), nominal = pick("N");
  for (const [two, r] of Object.entries(real)) {
    const id = BY_TWO[two], q = quarters.filter(k => r[k] !== "" && Number.isFinite(Number(r[k]))).at(-1);
    if (!id || !q || !fresh(q, 6, now)) continue;
    const ny = Number(nominal[two]?.[q] ?? NaN);
    out[id] = { q, ry: round(Number(r[q]), 1), ...(nominal[two]?.[q] && Number.isFinite(ny) ? { ny: round(ny, 1) } : {}) };
  }
  return out;
}

/** The OECD's quarterly price-to-income index and its own share of the long-run average. */
export function parseOecd(text: string, now = iso(Date.now())): Record<string, Ratio> {
  const index: Record<string, Record<string, number>> = {}, own: Record<string, Record<string, number>> = {}, out: Record<string, Ratio> = {};
  for (const r of csv(text)) {
    const v = Number(r.OBS_VALUE), id = r.REF_AREA ?? "", q = r.TIME_PERIOD ?? "";
    if (r.FREQ !== "Q" || !ids.has(id) || !/^\d{4}-Q[1-4]$/.test(q) || r.OBS_VALUE === "" || !Number.isFinite(v) || v <= 0) continue;
    if (r.MEASURE === "HPI_YDH") (index[id] ??= {})[q] = v;
    else if (r.MEASURE === "HPI_YDH_AVG") (own[id] ??= {})[q] = v;
  }
  for (const id of new Set([...Object.keys(index), ...Object.keys(own)])) {
    const o = own[id] ?? {}, s = index[id] ?? {}, oq = Object.keys(o).sort(), sq = Object.keys(s).sort(), last = oq.at(-1);
    if (last && fresh(last, 8, now)) { out[id] = { q: last, v: round(o[last]!, 1), src: "o", since: oq[0]!.slice(0, 4) }; continue; }
    const q = sq.at(-1);
    if (!q || !fresh(q, 8, now) || sq.length < 60) continue;
    const avg = sq.reduce((a, k) => a + s[k]!, 0) / sq.length;
    out[id] = { q, v: round(s[q]! / avg * 100, 1), src: "c", since: sq[0]!.slice(0, 4) };
  }
  return out;
}

/** Fetches both, keeps last time's figures for a source that fails, and saves data/homes.json. */
export async function updateHomes(errs: string[]): Promise<Homes> {
  const was = read<Homes>(HOMES, { at: "", prices: {}, ratio: {} });
  const [p, r] = await Promise.allSettled([
    (async () => { const z = unzip(await getBytes(BIS_SPP), 50_000_000), name = [...z.keys()].find(k => k.endsWith(".csv")); return parseSpp(z.get(name ?? "")!()); })(),
    get(OECD_HP, 20_000_000).then(t => parseOecd(t))]);
  const keep = <T>(got: PromiseSettledResult<Record<string, T>>, old: Record<string, T>, least: number, name: string): Record<string, T> => {
    const n = got.status === "fulfilled" ? Object.keys(got.value).length : 0;
    if (got.status === "fulfilled" && n >= least && n >= Object.keys(old).length * .6) return got.value;
    errs.push(`map, ${name}: ${got.status === "rejected" ? "not available" : `only ${n} countries`}, kept the last figures`);
    return old;
  };
  const out: Homes = { at: stamp(), prices: keep(p, was.prices, 30, "BIS home prices"), ratio: keep(r, was.ratio, 15, "OECD price to income") };
  write(HOMES, out, 1);
  return out;
}

/** For the run's summary. */
export const homesNote = (h: Homes): string => `House price layers: prices ${Object.keys(h.prices).length} countries, price to income ${Object.keys(h.ratio).length} (${Object.values(h.ratio).filter(x => x.src === "o").length} OECD's own figure).`;

if (process.argv[1]?.endsWith("homes.ts")) { const errs: string[] = [], h = await updateHomes(errs); console.log(homesNote(h), errs.join("; ")); }
