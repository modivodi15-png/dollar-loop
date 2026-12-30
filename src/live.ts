/** The half-hourly part: gets figures, holds back unbelievable ones, logs changes, and lays the result over data/model.json. */
import { check, partRows, RANGE, ID } from "./check.ts";
import { FEEDS, goodLink, headlines } from "./headlines.ts";
import { currencies, dollarHistory, FIGS, FIGURES, fredCheck, PAST, pastCurrencies } from "./sources.ts";
import { fillResults } from "./calendar.ts";
import { addDays, ago, LIVE, MODEL, MONTHS, number, pool, read, ROOT, round, soon, stamp, str, today, why, write } from "./util.ts";
import type { Dated, Fig, Headline, Live, LogEvent, Model, Move, Row, Series } from "./types.ts";

export const MARKET = ["dxy", "ff", "y10", "hy", "oil", "gold", "btc", "spx", "nifty", "inr"];
const loadModel = (): Model => read<Model>(MODEL, {});
const dict = (x: unknown): [string, any][] => x && typeof x === "object" && !Array.isArray(x) ? Object.entries(x) : [];
const goodDated = (v: any): v is Dated => Array.isArray(v) && v.length === 2 && soon(v[0]) && number(v[1]);

// ---------- what the last run left. That file is public, so nothing in it is trusted without a look
const goodFigs = (x: unknown): Record<string, Fig> => Object.fromEntries(dict(x).filter(([k, v]) => {
  const f = Object.hasOwn(FIGS, k) ? FIGS[k] : undefined;
  return f && Array.isArray(v) && v.length === 3 && soon(v[0]) && number(v[1]) && number(v[2]) && v[1] >= f[1] && v[1] <= f[2];
}));
const goodPast = (x: unknown): Record<string, Series> => Object.fromEntries(dict(x).filter(([k]) => [...MARKET, "crude", "distillate", "usdjpy", "claims", "u", "core", "services"].includes(k)).map(([k, r]) => [k, Object.fromEntries(dict(r).filter(([d, v]) => soon(d) && number(v) && v > 0))]));
const goodMoves = (x: unknown, rows: Record<string, Row>): x is Move[] => Array.isArray(x) && x.length > 0 && x.every(q => q && (q.p === "ff" || Object.hasOwn(rows, q.p)) && number(q.from) && number(q.to));
export function savedState(model = loadModel()): Live {
  const x = read<any>(LIVE, {}) ?? {}, rows = partRows(model), dated = (o: unknown) => Object.fromEntries(dict(o).filter(([k, v]) => /^[\w/]{1,40}$/.test(k) && goodDated(v)));
  return {
    past: goodPast(x.past), figs: goodFigs(x.figs), looked: /^20\d\d-\d\d-\d\dT\d\d:\d\d:\d\d(Z|\+00:00)$/.test(str(x.looked)) ? x.looked : "",
    hist: (Array.isArray(x.hist) ? x.hist : []).filter((h: any) => goodDated(h) && h[1] >= 60 && h[1] <= 180),
    values: dated(x.values), held: dated(x.held),
    log: (Array.isArray(x.log) ? x.log : []).filter((e: any) => e && soon(e.date) && typeof e.title === "string" && ID.test(String(e.id ?? "")) && goodMoves(e.moves, rows)),
    headlines: (Array.isArray(x.headlines) ? x.headlines : []).filter((h: any): h is Headline => h && Object.hasOwn(FEEDS, h.src) && typeof h.title === "string" && /^20\d\d-\d\d-\d\dT[\d:]{8}Z$/.test(str(h.at)) && goodLink(h.src, str(h.url))),
  };
}

/** Largest believable step for parts whose file could change shape, in their own units. */
const STEP: Record<string, number> = { "refi/tsy": 3, "credit/ccc": 5 };
/** Drops impossible figures. Holds back a very large jump until a later day's figure confirms it. */
export function vet(got: Record<string, Dated>, was: Live, errs: string[], model = loadModel()): void {
  const rows = partRows(model);
  for (const [k, [day, v]] of Object.entries(got)) {
    const r = RANGE[k], row = rows[k], old = was.values[k] ?? (row && number(row.now) ? [str(row.asof), row.now] as Dated : undefined);
    let lo = -1e6, hi = 1e6, step = 0, problem = "";
    if (r) { [lo, hi] = r; if (was.values[k]) step = r[2] * Math.max(Math.abs(was.values[k][1]), 2); }
    else if (row) { const [a, b] = [Number(row.lo), Number(row.hi)].sort((p, q) => p - q) as [number, number]; lo = a - 10 * (b - a); hi = b + 10 * (b - a); step = STEP[k] ?? 0; }
    if (!soon(day) || !number(v) || v < lo || v > hi) problem = "not a believable figure";
    else if (step && old && Math.abs(v - old[1]) > step) {
      const first = was.held[k] ??= [day, v];
      if (first[0] < day && Math.abs(v - first[1]) <= (r ? r[2] * Math.max(Math.abs(first[1]), 2) : step)) delete was.held[k];
      else problem = "large jump, waiting for a second day";
    } else delete was.held[k];
    if (!problem && was.values[k] && day < was.values[k][0]) { delete got[k]; continue; }   // a backup source can lag: never step back in time
    if (problem) { delete got[k]; errs.push(`${k}: ${problem}`); }
  }
}

/** Writes a dated line in the news log whenever a published figure moves enough to matter. */
export function noteChanges(was: Live, got: Record<string, Dated>, model = loadModel()): void {
  const rows = partRows(model), g = (v: number) => String(+v.toPrecision(6));
  const add = (id: string, day: string, title: string, note: string, move: Move) => { was.log = [...was.log.filter(e => e.id !== id), { id, date: day, kind: "data", title, note, moves: [move] } satisfies LogEvent]; };
  for (const [k, [day, v]] of Object.entries(got)) {
    const old = was.values[k];
    if (k === "ff" && old && day > old[0] && Math.abs(v - old[1]) > .01) add(`${day}-ff`, day, `The Fed ${v > old[1] ? "raises" : "cuts"} rates to ${(v - .125).toFixed(2)}% to ${(v + .125).toFixed(2)}%`, "Middle of the Fed's target range. Updated automatically from published data.", { p: "ff", from: old[1], to: v });
    const r = rows[k];
    if (!r) continue;
    const asof = str(r.asof), prev = old && old[0] >= asof ? old[1] : Number(r.now), seen = old && old[0] > asof ? old[0] : asof;
    if (day <= seen || Math.abs(v - prev) < Math.abs(Number(r.hi) - Number(r.lo)) * .02) {
      if (old && day > old[0]) got[k] = [day, prev];   // keep the logged value until the change is worth a line
      else if (!old && day > asof) got[k] = [day, prev];
      continue;
    }
    add(`${day}-${k.replace("/", "-")}`, day, `${r.name}: ${str(r.pre)}${g(prev)} to ${str(r.pre)}${g(v)}${str(r.unit)}`, "Updated automatically from published data.", { p: k, from: prev, to: v });
  }
}

/** Past values and US releases, at most every 100 minutes, to go easy on FRED. A source that doesn't answer keeps its last ones. */
async function lookBack(was: Live, errs: string[]): Promise<Pick<Live, "past" | "figs" | "looked">> {
  if (was.looked && was.past.gold && was.past.oil && Date.now() - Date.parse(was.looked) < 6e6) return was;
  const past = { ...was.past }, figs = { ...was.figs };
  const jobs: [string, () => Promise<void>][] = [["currencies a month earlier", async () => { Object.assign(past, await pastCurrencies()); }],
    ...Object.entries(PAST).map(([k, f]): [string, () => Promise<void>] => [k + " a month earlier", async () => { past[k] = await f(); }]),
    ...Object.entries(FIGS).map(([k, [f]]): [string, () => Promise<void>] => ["US data, " + k, async () => { const v = await f(); figs[k] = [v[0], round(v[1], 3), round(v[2], 3)]; }])];
  await pool(jobs, 6, async ([name, f]) => { try { await f(); } catch (e) { errs.push(`${name}: ${why(e)}`); } });
  return { past, figs: goodFigs(figs), looked: stamp() };
}

/** Asks every source. One that fails never stops the others. */
export async function pull(): Promise<string[]> {
  const errs: string[] = [], got: Record<string, Dated> = {}, model = loadModel(), was = savedState(model), note = await fredCheck();
  await pool([...Object.entries(FIGURES), ["currencies", null] as const], 8, async ([k, sources]) => {
    const tried: string[] = [];
    if (!sources) { try { Object.assign(got, await currencies()); } catch (e) { errs.push("currencies: " + why(e)); } return; }
    for (const f of sources) { try { got[k] = await f(); return; } catch (e) { tried.push(why(e)); } }
    errs.push(`${k}: ${tried.join(", then ")}`);
  });
  vet(got, was, errs, model);
  noteChanges(was, got, model);
  Object.assign(was.values, got);
  try { was.hist = await dollarHistory(); } catch (e) { errs.push("dollar history: " + why(e)); }
  const back = await lookBack(was, errs), heads = await headlines(errs, was.headlines);
  write(LIVE, { past: goodPast(back.past), figs: back.figs, looked: back.looked, hist: was.hist, checked: stamp(), values: was.values, held: was.held, errors: errs, log: was.log.slice(-400), headlines: heads });
  console.log("Data checked.", note, errs.length ? "Problems: " + errs.join("; ") : "All sources answered.");
  return errs;
}

// ---------- laying the live figures over the model file
/** The day a figure in a reading belongs to. Readings made by the daily run keep one for each figure, in d_oil and so on. */
export const dayOf = (r: Row, k: string): string => str(r["d_" + k]) || str(r.date);
const longDay = (d: string): string => `${+d.slice(8)} ${MONTHS[+d.slice(5, 7) - 1]}`;
const readingNote = (means: unknown, label: string): string => str(means).replace(/(\d{1,2} )?(January|February|March|April|May|June|July|August|September|October|November|December) reading\.$/, label + " reading.");
/** Some explanations name a sale or a count that goes out of date. These replace them once a newer figure arrives. */
const MEANS: Record<string, (v: number, day: string) => string> = {
  "auctions/bids": (_, d) => `Dollars bid for each dollar sold, over the last seven note and bond sales, against the past year. The latest sale was on ${longDay(d)}.`,
  "auctions/outside": () => "This group includes foreign central banks and US funds. Averaged over the last seven note and bond sales.",
  "banking/failures": () => "Five banks failed in 2023, worth $549bn.",
  "leverage/yen": v => v ? "Contracts betting against the yen, minus those betting on it. In July 2026 it was 163k." : "Traders now hold more contracts betting on the yen than against it. In July 2026, 163k more were against it.",
  "refi/tgap": () => "At today's rates, against what it pays now. Leaves out inflation-linked debt.",
  "aidebt/cash": () => "Amazon, Alphabet, Meta, Microsoft and Oracle in the latest quarter, from their filings. Above 100%, they must borrow or use savings.",
  "geo/tpu": () => "How often US and UK newspapers write about it: 100 means 1 article in 100. Data by Caldara, Iacoviello and others, matteoiacoviello.com/tpu.htm.",
  "refi/tsy": () => "Marketable debt only. Most is short-term bills that already pay close to today's rates.",
};

/** The last value on or up to a week before a day. */
function before(rows: Series, day: string): Dated | null {
  const near = Object.keys(rows).filter(d => d >= addDays(day, -7) && d <= day).sort().at(-1);
  return near ? [near, rows[near]!] : null;
}
/** Gives each signal under Closest to alarm its value a month earlier. One without a match of its own kind gets none. */
function monthAgo(m: Model, live: Live): void {
  const block: Record<string, string> = { dxy: "dxy", brent: "oil", hy: "hy", usdinr: "inr" }, own: Record<string, string> = { usdjpy: "usdjpy", claims: "claims", unemp: "u", core: "core", services: "services" };
  for (const w of m.watch ?? []) {
    delete w.was; delete w.wasday;   // saved by an earlier run
    const id = str(w.id), b = m.blocks?.find(b => b.id === block[id]), v = live.values[own[id] ?? ""];
    const rows = live.past[own[id] ?? ""] ?? {}, hit = b ? [str(b.from), b.was as number] as Dated : !v || v[1] !== w.now ? null
      : id === "claims" ? before(rows, addDays(v[0], -28)) : before(rows, ago(v[0])) ?? before(rows, ago(v[0], 2));   // claims: four weeks, as in the US figures. A month can be missing: then the one before
    if (hit) [w.wasday, w.was] = hit;
  }
}
/** The value a month before the one shown, and the latest US releases. */
function blocks(m: Model, last: Row, live: Live): Row[] {
  const cur = m.readings![0]!, day = str(cur.date), old = goodPast(read(ROOT + "data/history.json", {})), out: Record<string, unknown>[] = [];
  for (const k of MARKET) {
    const now = cur[k];
    if (!number(now)) continue;
    const auto = live.values[k]?.[1] === now && Object.keys(live.past[k] ?? {}).length > 9;
    // Brent and gold come from other sources than the older saved values, so each is only set against its own kind
    if ((k === "oil" || k === "gold") && !auto && now !== last[k]) continue;
    const rows: Series = (k === "oil" || k === "gold") && auto ? live.past[k]! : { ...old[k], ...Object.fromEntries(m.readings!.filter(r => number(r[k]) && dayOf(r, k) < day).map(r => [dayOf(r, k), r[k] as number])), ...(k === "oil" || k === "gold" ? {} : live.past[k]) };
    const hit = before(rows, ago(day));
    if (hit) out.push({ id: k, was: hit[1], from: hit[0], line: [...Object.keys(rows).filter(d => d >= hit[0] && d < day).sort().map(d => rows[d]!), now] });
  }
  for (const [k, v] of Object.entries(live.figs)) out.push({ id: "us-" + k, asof: v[0], now: v[1], was: v[2], line: Object.entries(live.past[k] ?? {}).sort(([a], [b]) => a < b ? -1 : 1).map(x => x[1]) });
  return out as Row[];
}

const DAILY: Record<string, string> = { dxy: "dxy", oil: "oil", hy: "hy", ff: "ff", y10: "y10", spx: "spx", btc: "btc", gold: "gold", nifty: "nifty", inr: "usdinr" }, MONTHLY = ["u", "cpi", "core"];
/** Lays newer figures over the model. Used for the site, and by the daily run to save them. */
export function payload(model = loadModel(), live = savedState(model)): Model {
  const m = structuredClone(model), v = live.values, reads = (m.readings ??= []).sort((a, b) => str(b.date).localeCompare(str(a.date))), base = reads[0];
  if (base) {
    const cur: Row = { ...base }; let newest = str(base.date), changed = false;
    const put = (k: string, [d, x]: Dated) => { cur[k] = x; cur["d_" + k] = d; changed ||= x !== base[k]; };
    for (const [k, from] of Object.entries(DAILY)) { const x = v[from]; if (x && x[0] >= dayOf(base, k)) { put(k, x); if (k !== "btc" && k !== "gold" && x[0] > newest) newest = x[0]; } }   // these two also trade at weekends
    const month = ago(str(base.date).slice(0, 8) + "01").slice(0, 7);
    for (const k of MONTHLY) { const x = v[k], own = str(base["d_" + k]); if (x && (own ? x[0] >= own : x[0].slice(0, 7) >= month)) put(k, x); }
    if (v.dots && v.dots[0] >= str(base.d_dots)) put("dots", v.dots);   // the Fed's projection, which the forecasts lean on
    if (changed) {
      for (const k of Object.keys(DAILY)) if (number(cur[k])) cur["d_" + k] ??= str(base.date);   // a figure carried over keeps its own day, so the next one isn't missed
      if (newest > str(base.date)) cur.note = "Latest published figures, updated automatically. Each has its own date.";
      cur.date = newest; delete cur.id; cur.id = newest;
      if (newest === base.date) reads[0] = cur; else reads.unshift(cur);
    }
    const now = reads[0]!, tell = (id: string, x: unknown, label: string) => { const w = m.watch?.find(w => w.id === id); if (w && number(x)) { w.now = x; if (label) w.means = readingNote(w.means, label); } };
    for (const [k, id] of [["dxy", "dxy"], ["oil", "brent"], ["hy", "hy"]] as const) tell(id, now[k], now["d_" + k] ? longDay(dayOf(now, k)) : "");
    for (const [k, id] of [["u", "unemp"], ["core", "core"]] as const) tell(id, now[k], now["d_" + k] ? MONTHS[+dayOf(now, k).slice(5, 7) - 1]! : "");
    for (const k of ["claims", "usdjpy", "usdinr"]) if (v[k] && v[k][0] >= addDays(today(), -14)) tell(k, v[k][1], longDay(v[k][0]));
    if (v.services && v.services[0] >= ago(today(), 4)) tell("services", v.services[1], MONTHS[+v.services[0].slice(5, 7) - 1]!);
  }
  for (const [k, r] of Object.entries(partRows(m))) {
    const x = v[k];
    if (!x || x[0] <= str(r.asof)) continue;
    [r.asof, r.now] = x;
    if (MEANS[k]) r.means = MEANS[k](x[1], x[0]);
  }
  const known = new Set((m.events ??= []).flatMap(e => [String(e.id), ...((e.moves as Move[] | undefined) ?? []).map(x => `${e.date} ${x.p}`)]));
  m.events.push(...live.log.filter(e => !known.has(e.id) && !known.has(`${e.date} ${e.moves[0]!.p}`)) as unknown as Row[]);
  if (m.calendar) fillResults(m.calendar, live.figs, live.looked);
  m.blocks = base ? blocks(m, base, live) : [];
  monthAgo(m, live);
  m.dxyhist = live.hist.map(([id, x]) => ({ id, v: x }));
  m.headlines = live.headlines as unknown as Row[];
  return m;
}
export function stopIfBad(m: Model, what: string): void {
  const bad = check(m);
  if (bad.length) { console.error(`${what} failed its checks, so nothing was changed:\n  ` + bad.slice(0, 20).join("\n  ")); process.exit(1); }
}
