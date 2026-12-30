/** Checks. Nothing reaches the site unless it passes. */
import { addDays, DATE, number, soon, today } from "./util.ts";
import type { Model, Row } from "./types.ts";

export const INDEXES = ["banking", "refi", "aidebt", "demand", "geo", "leverage", "market", "credit", "auctions", "chinaexp"];
/** Lowest, highest, and largest believable jump as a share. */
export const RANGE: Record<string, [number, number, number]> = {
  dxy: [60, 180, .06], usdjpy: [50, 400, .08], usdinr: [40, 250, .06], oil: [5, 400, .25], hy: [1, 30, .4], claims: [80, 8000, .4], u: [1, 30, .4], cpi: [-20, 60, 1], core: [-20, 60, 1],
  services: [-20, 60, 1], ff: [-1, 25, .5], dots: [0, 20, .5], y10: [-1, 25, .2], spx: [500, 60000, .15], btc: [1000, 5_000_000, .35], gold: [200, 60000, .12], nifty: [2000, 400000, .12],
};
export const URL_OK = /^https:\/\/[A-Za-z0-9.-]+\.[a-z]{2,}(\/[^\s<>"'`\\]*)?$/, ID = /^[\w.-]{1,80}$/;
const SECRET = /api_key=|\bgh[pousr]_\w{20}|github_pat_|\bsk-[\w-]{16}|\bAKIA[0-9A-Z]{12}|BEGIN [A-Z ]*PRIVATE KEY|[A-Za-z]:\\Users\\|\/home\/\w+\/|[\w.+-]+@[\w-]+\.\w{2,}/;
const PART = ["name", "now", "lo", "hi", "w", "order", "asof"];
export const NEED: Record<string, string[]> = {
  evidence: ["n", "title"], readings: ["date", "dxy", "oil", "hy", "ff", "core", "u", "cpi", "y10", "spx", "btc"], watch: ["name", "now", "trig"], events: ["date", "title", "kind"],
  countries: ["name", "factory"], ratings: ["date", "company"], failures: ["country", "chg"], signs: ["name", "order"], politics: ["name"], calendar: ["name", "country", "day"],
  ...Object.fromEntries(INDEXES.map(c => [c, PART])),
};
const words = (s: string): Set<string> => new Set(s.split(" "));
const TEXTS = words("id name title note means unit pre src url asof date quarter verdict who company agency country kind month period what why tag day key basis");
const NUMBERS = words("now lo hi w order n dec trig lim dxy oil hy ff dots core u cpi y10 spx btc gold inr nifty factory chg count gdp fx eq hr hry rr rp yc yl ir iy fell minority protest violence down pol def exp act prev proj");

export const partRows = (m: Model): Record<string, Row> => Object.fromEntries(INDEXES.flatMap(c => (Array.isArray(m[c]) ? m[c] : []).filter(r => r && typeof r === "object").map(r => [`${c}/${r.id}`, r])));

/** Problems in a model file. An empty list means it is safe to publish. */
export function check(m: Model): string[] {
  if (!m || typeof m !== "object" || !Object.values(m).every(Array.isArray)) return ["not a model file"];
  const parts = partRows(m), bad: string[] = [];
  if (!Object.keys(parts).length) return ["not a model file"];
  for (const [c, needs] of Object.entries(NEED)) {
    const rows = m[c], ids = new Set<string>();
    if (!rows?.length) { bad.push(`${c}: missing`); continue; }
    for (const r of rows) {
      const me = String((c === "readings" ? r?.date : r?.id) ?? ""), at = `${c}/${me}`;
      if (!ID.test(me) || ids.has(me)) { bad.push(at + ": bad or repeated id"); continue; }
      ids.add(me);
      for (const k of needs) if (r[k] === undefined || r[k] === null || r[k] === "") bad.push(`${at}: no ${k}`);
      for (const [k, v] of Object.entries(r)) {
        if (typeof v === "string") {
          if (v.length > 1200 || SECRET.test(v) || /[\x00-\x08\x0e-\x1f\u202a-\u202e]/.test(v)) bad.push(`${at}: ${k} has text that shouldn't be published`);
          if (k.endsWith("url") && v && !URL_OK.test(v)) bad.push(`${at}: ${k} is not a https link`);
          if (k === "day" && (!DATE.test(v) || v > addDays(today(), 120))) bad.push(`${at}: day is not a date`);
          if (k === "at" && !/^20\d\d-\d\d-\d\dT\d\d:\d\d:00Z$/.test(v)) bad.push(`${at}: at is not a time`);
          if ((k === "date" || k === "asof") && !soon(v)) bad.push(`${at}: ${k} is not a past date`);
          if (NUMBERS.has(k)) bad.push(`${at}: ${k} is not a number`);
        } else if (typeof v === "number") { if (!Number.isFinite(v) || TEXTS.has(k)) bad.push(`${at}: ${k} has the wrong type`); }
        else if (typeof v === "boolean") { if (TEXTS.has(k) || NUMBERS.has(k)) bad.push(`${at}: ${k} has the wrong type`); }
        else if (k === "moves" && Array.isArray(v)) { for (const x of v) if (!x || !(x.p === "ff" || x.p in parts) || !number(x.from) || !number(x.to)) bad.push(at + ": bad move"); }
        else if (k === "effects" && v && !Array.isArray(v) && typeof v === "object") { for (const [a, b] of Object.entries(v)) if (!/^\w{1,20}$/.test(a) || !number(b)) bad.push(at + ": bad effect"); }
        else bad.push(`${at}: ${k} has the wrong type`);
      }
      if (c === "readings") for (const [k, [lo, hi]] of Object.entries(RANGE)) { const v = r[k]; if (number(v) && (v < lo || v > hi)) bad.push(`${at}: ${k} is out of range`); }
    }
  }
  return bad;
}
