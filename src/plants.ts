/** Factory output outside Eurostat's area: the United Nations' industry agency (UNIDO), the OECD, and Taiwan's economy ministry.
    Every series becomes a 12-month average, so months and quarters, adjusted for the season or not, can be read the same way. A country's figures always come from one source. */
import { csv, get } from "./net.ts";
import { addDays, iso, number, pool, why } from "./util.ts";
import type { Series } from "./types.ts";

const UNIDO = "https://stat.unido.org/portal/", OECD = "https://sdmx.oecd.org/public/rest/data/OECD.SDD.STES,DSD_STES@DF_INDSERV,4.3/.M.PRVM.IX.C.Y...?startPeriod=1995-01&format=csvfile", TAIWAN = "https://service.moea.gov.tw/EE520/opendata/d.csv";
export interface Plant { src: string; avg: Series }   // month as 2026-11, then the average of the 12 months to it. src: u UNIDO, o OECD, t Taiwan
export type Plants = Record<string, Plant>;

const count = (m: string): number => +m.slice(0, 4) * 12 + +m.slice(5) - 1, name = (n: number): string => `${Math.floor(n / 12)}-${String(n % 12 + 1).padStart(2, "0")}`;
/** The average of the last 12 months, or 4 quarters, wherever none is missing. Quarters carry their last month. */
export function yearly(s: Series, step: 1 | 3): Series {
  const out: Series = {};
  for (const m of Object.keys(s)) {
    let sum = 0, n = 0;
    for (let k = count(m), i = 0; i < 12; i += step) { const v = s[name(k - i)]; if (v !== undefined) { sum += v; n++; } }
    if (n === 12 / step) out[m] = sum / n;
  }
  return out;
}
const last = (s: Series): string => Object.keys(s).sort().at(-1) ?? "";

/** One UNIDO reply: months or quarters, whichever reach further, and seasonally adjusted (53) before not adjusted (52). */
export function parseUnido(text: string, ids: Record<string, string>): Plants {
  const series = JSON.parse(text)?.data?.dataSets?.[0]?.series ?? {}, out: Plants = {};
  for (const kind of ["53", "52"]) for (const [key, s] of Object.entries(series) as [string, { observations: Record<string, unknown[]> }][]) {
    const [code, k] = key.split("."), id = ids[code!], months: Series = {}, quarters: Series = {};
    if (!id || k !== kind) continue;
    for (const [t, o] of Object.entries(s.observations)) {
      const v = Array.isArray(o[0]) ? o[0][0] : o[0], m = /^(\d{4}) ([MQ])(\d\d?)$/.exec(t);
      if (m && number(v) && v > 0) (m[2] === "M" ? months : quarters)[`${m[1]}-${String(+m[3]! * (m[2] === "M" ? 1 : 3)).padStart(2, "0")}`] = v;
    }
    const a = yearly(months, 1), b = yearly(quarters, 3), avg = last(a) >= last(b) ? a : b;
    if (last(avg) > last(out[id]?.avg ?? {})) out[id] = { src: "u", avg };
  }
  return out;
}
export function parseOecd(text: string): Plants {
  const all: Record<string, Series> = {}, out: Plants = {};
  for (const r of csv(text)) if (r.REF_AREA?.length === 3 && Number(r.OBS_VALUE) > 0) (all[r.REF_AREA] ??= {})[r.TIME_PERIOD!] = Number(r.OBS_VALUE);
  for (const [id, s] of Object.entries(all)) out[id] = { src: "o", avg: yearly(s, 1) };
  return out;
}
/** Taiwan counts years from 1911, and code C is manufacturing. */
export function parseTaiwan(text: string): Plants {
  const s: Series = {};
  for (const line of text.split(/\r?\n/)) { const c = line.split(","); if (c[1]?.trim() === "C" && /^\d{5}$/.test(c[3] ?? "") && Number(c[4]) > 0) s[`${+c[3]!.slice(0, 3) + 1911}-${c[3]!.slice(3)}`] = Number(c[4]); }
  return Object.keys(s).length > 24 ? { TWN: { src: "t", avg: yearly(s, 1) } } : {};
}
/** Picks one source for each country: the freshest, and for a tie UNIDO, which counts factories the same way everywhere. */
export function choose(sets: Plants[]): Plants {
  const out: Plants = {};
  for (const set of sets) for (const [id, p] of Object.entries(set)) if (Object.keys(p.avg).length > 24 / 3 && (!out[id] || last(p.avg) > name(count(last(out[id]!.avg)) + 3))) out[id] = p;
  return out;
}

/** missed: groups of countries that could not be read. */
async function unido(): Promise<{ got: Plants; missed: number }> {
  const list = JSON.parse(await get(UNIDO + "dataset/getDataset/IIP")).countries as { iso3: string; c: string }[], ids = Object.fromEntries(list.filter(x => /^\d{3}$/.test(x.c)).map(x => [x.c, x.iso3])), codes = Object.keys(ids);
  const groups = Array.from({ length: Math.ceil(codes.length / 3) }, (_, i) => codes.slice(i * 3, i * 3 + 3)), end = new Date().getUTCFullYear();   // three countries at most in one call, and the end has to be a quarter or it leaves quarters out
  let failed = 0, reason = "";
  const got = await pool(groups, 4, async g => {
    if (failed > 3) return {};   // the site is refusing: stop asking
    try { return parseUnido(await get(`${UNIDO}sdmx/data/UNIDO/IIP/latest/${g.join("+")}.*.C?startPeriod=1995-M01&endPeriod=${end}-Q4`, undefined, "application/vnd.sdmx.data+json;version=2.0.0"), ids); } catch (e) { failed++; reason = why(e); return {}; }
  });
  if (failed > 3) throw new Error(reason);
  return { got: Object.assign({}, ...got) as Plants, missed: failed };
}
let kept: Promise<{ plants: Plants; problems: string[] }> | undefined;
export const plants = (): Promise<{ plants: Plants; problems: string[] }> => kept ??= (async () => {
  let missed = 0;
  const r = await Promise.allSettled([unido().then(u => { missed = u.missed; return u.got; }), get(OECD).then(parseOecd), get(TAIWAN).then(parseTaiwan)]), names = ["UNIDO", "OECD", "Taiwan"], least = [60, 20, 1];
  const good = r.map((x, i) => x.status === "fulfilled" && Object.keys(x.value).length >= least[i]! ? x.value : null);
  return { plants: choose(good.filter(x => x !== null)), problems: [...names.flatMap((n, i) => good[i] ? [] : [`map, ${n} factories: not available (${r[i]!.status === "rejected" ? why((r[i] as PromiseRejectedResult).reason) : "too few countries"})`]), ...(good[0] && missed ? [`map, UNIDO factories: ${missed} groups of countries not available`] : [])] };
})();
/** Below its best 12 months of the years before, and against a year earlier. */
export function slump(avg: Series, month: string, from: string): { ir: number; iy: number; ipeak: string } | undefined {
  const now = avg[month], old = avg[`${+month.slice(0, 4) - 1}${month.slice(4)}`];
  if (!now || !old) return undefined;
  const top = Object.keys(avg).filter(m => m >= from && m <= month).reduce((a, b) => avg[b]! > avg[a]! ? b : a, month);
  return { ir: (now / avg[top]! - 1) * 100, iy: (now / old - 1) * 100, ipeak: top.slice(0, 4) };
}
export const newest = (avg: Series, now = iso(Date.now())): string | undefined => { const m = last(avg); return m && m >= addDays(now, -365).slice(0, 7) ? m : undefined; };
