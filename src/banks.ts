/** Central bank rates for places outside the Bank for International Settlements' list: the national banks of Ukraine and Taiwan, and the places that use another country's money and so take its central bank's rate.
    Every series is a day as 2026-12-30, then the rate in percent. Monthly figures carry the month's last day. */
import { getJson } from "./net.ts";
import { iso } from "./util.ts";
import type { Series } from "./types.ts";

const NBU = "https://bank.gov.ua/NBUStatService/v1/statdirectory/key?json", CBC = "https://cpx.cbc.gov.tw/API/DataAPI/Get?FileName=EG2AM01en";
export type Bag = Record<string, Series>;
/** Where a place's rate is from: b the BIS file under its own code, u Ukraine's national bank, w Taiwan's central bank,
    and for a place on another's money e the European Central Bank, f the Federal Reserve, c the Swiss National Bank, a the Reserve Bank of Australia. */
export const RATE_SRC: Record<string, string> = { XM: "e", US: "f", CH: "c", AU: "a" };
/** Places on another country's money: the BIS code of the central bank that sets their rate, and the first full year it did. */
export const SHARED_RATE: Record<string, [string, number]> = {
  AND: ["XM", 2002], SMR: ["XM", 2002], MNE: ["XM", 2002], UVK: ["XM", 2002], LIE: ["CH", 1995], KIR: ["AU", 1995], NRU: ["AU", 1995], TUV: ["AU", 1995],
  PAN: ["US", 1995], PRI: ["US", 1995], MHL: ["US", 1995], FSM: ["US", 1995], PLW: ["US", 1995], ECU: ["US", 2001], TLS: ["US", 2001], SLV: ["US", 2002],
};
/** Places in the BIS file that aren't in the map's first list of countries. */
export const MORE_BIS: Record<string, string> = { ARG: "AR", HKG: "HK", KWT: "KW", RUS: "RU" };
const OWN: Record<string, string> = { UKR: "u", TWN: "w" };

/** Ukraine's key policy rate, one value a day. */
export function parseNbu(rows: { dt?: string; id_api?: string; value?: number }[]): Series {
  const out: Series = {};
  for (const r of rows) if (r.id_api === "KEY_PolicyRate" && /^\d{8}$/.test(r.dt ?? "") && typeof r.value === "number" && Number.isFinite(r.value) && r.value >= 0 && r.value < 200)
    out[`${r.dt!.slice(0, 4)}-${r.dt!.slice(4, 6)}-${r.dt!.slice(6)}`] = r.value;
  return out;
}
/** Taiwan's discount rate, the first column of the table, one value a month. */
export function parseCbc(reply: { data?: { dataSets?: unknown[][] } }, now = iso(Date.now())): Series {
  const out: Series = {};
  for (const row of reply?.data?.dataSets ?? []) {
    const m = /^(\d{4})M(\d\d)$/.exec(String(row[0])), v = Number(row[1]);
    if (!m || !Number.isFinite(v) || v < 0 || v > 50) continue;
    const end = iso(Date.UTC(+m[1]!, +m[2]!, 0));
    if (end <= now) out[end] = v;
  }
  return out;
}

/** The series that sets a place's rate in a year, and where it is from, for places not in the first list. */
export function extraRate(id: string, bis: Bag, own: Bag, year: number): { s: Series; src: string } | undefined {
  if (OWN[id]) return own[id] ? { s: own[id]!, src: OWN[id]! } : undefined;
  if (MORE_BIS[id]) return bis[MORE_BIS[id]!] ? { s: bis[MORE_BIS[id]!]!, src: "b" } : undefined;
  const sh = SHARED_RATE[id];
  return sh && year >= sh[1] && bis[sh[0]] ? { s: bis[sh[0]]!, src: RATE_SRC[sh[0]]! } : undefined;
}

let kept: Promise<{ own: Bag; problems: string[] }> | undefined;
/** Both national feeds, fetched once for a run. One that fails leaves the other. */
export const banks = (): Promise<{ own: Bag; problems: string[] }> => kept ??= (async () => {
  const [u, w] = await Promise.allSettled([getJson(NBU).then(parseNbu), getJson(CBC).then(r => parseCbc(r))]), own: Bag = {}, problems: string[] = [];
  if (u.status === "fulfilled" && Object.keys(u.value).length > 1000) own.UKR = u.value; else problems.push("map, Ukraine's central bank rate: not available");
  if (w.status === "fulfilled" && Object.keys(w.value).length > 100) own.TWN = w.value; else problems.push("map, Taiwan's central bank rate: not available");
  if (problems.length > 1) kept = undefined;
  return { own, problems };
})();
