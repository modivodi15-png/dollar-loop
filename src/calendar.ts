/** The economic calendar: official release dates, model estimates and results. Economists' forecasts aren't fetched: the free feeds don't allow a public site to show them. */
import { get, getJson } from "./net.ts";
import { fred } from "./sources.ts";
import { addDays, ago, iso, MONTHS, number, read, ROOT, round, soon, stamp, str, today, why, zoned } from "./util.ts";
import type { Fig, Row } from "./types.ts";

const NY = "America/New_York", YEAR = "Change on a year earlier", MONTH = "Change on the month before";
type Kind = { name: string; hi: number; clock: string; unit?: string; dec?: number; plus?: number; basis?: string; lag?: number };
/** US releases the site follows. lag: how many months back the figures go. */
const US: Record<string, Kind> = {
  jobs: { name: "Jobs added (nonfarm payrolls)", hi: 1, clock: "08:30", unit: "k", dec: 0, plus: 1 }, u: { name: "Unemployment rate", hi: 1, clock: "08:30", unit: "%", dec: 1 },
  pay: { name: "Hourly pay", hi: 0, clock: "08:30", unit: "%", dec: 1, basis: YEAR }, claims: { name: "Weekly jobless claims", hi: 0, clock: "08:30", unit: "k", dec: 0 },
  cpi: { name: "Inflation (CPI)", hi: 1, clock: "08:30", unit: "%", dec: 1, basis: YEAR }, core: { name: "Core inflation (CPI)", hi: 1, clock: "08:30", unit: "%", dec: 1, basis: YEAR },
  pce: { name: "Core PCE inflation", hi: 1, clock: "08:30", unit: "%", dec: 1, basis: YEAR }, ppi: { name: "Producer prices (PPI)", hi: 1, clock: "08:30", unit: "%", dec: 1, basis: YEAR },
  openings: { name: "Job openings (JOLTS)", hi: 1, clock: "10:00", unit: "m", dec: 2, lag: 2 }, retail: { name: "Retail sales", hi: 1, clock: "08:30", unit: "%", dec: 1, basis: MONTH },
  output: { name: "Industrial output", hi: 0, clock: "09:15", unit: "%", dec: 1, basis: MONTH }, gdp: { name: "GDP growth", hi: 1, clock: "08:30", unit: "%", dec: 1, basis: "Annual rate" },
};
export const KEYS = Object.keys(US);
const QUARTERS = ["First", "Second", "Third", "Fourth"];

// ---------- periods
/** The first day of the period a release covers, or the week's last day for claims. */
export function periodStart(r: Row): string {
  const p = str(r.period), day = str(r.day), y = +day.slice(0, 4), w = /^Week to (\d{1,2}) (\w+)$/.exec(p), past = (m: number, d = 1) => { const t = iso(Date.UTC(y, m, d)); return t > day ? iso(Date.UTC(y - 1, m, d)) : t; };
  if (w) { const m = MONTHS.indexOf(w[2]!); return m < 0 ? "" : past(m, +w[1]!); }
  const m = MONTHS.indexOf(p), q = QUARTERS.findIndex(q => p === q + " quarter");
  return m >= 0 ? past(m) : q >= 0 ? past(q * 3) : "";
}
const monthName = (day: string, lag = 1): string => MONTHS[+ago(day.slice(0, 8) + "01", lag).slice(5, 7) - 1]!;
const quarterName = (day: string): string => QUARTERS[Math.floor((+ago(day.slice(0, 8) + "01", 3).slice(5, 7) - 1) / 3)]! + " quarter";

/** The figure as the calendar shows it. */
function shown(key: string, f: Fig): number { const v = key === "retail" ? (f[1] / f[2] - 1) * 100 : key === "output" ? f[2] : f[1]; return round(v, US[key]!.dec); }

/** Adds results that are out, and the previous figure for what comes next. Never touches a result that is already there. */
export function fillResults(rows: Row[], figs: Record<string, Fig>, looked: string): void {
  for (const r of rows) {
    const key = str(r.key), f = figs[key];
    if (r.country !== "US" || number(r.act) || !f || !US[key]) continue;
    const start = periodStart(r);
    if (!start) continue;
    // GDP is revised twice for the same quarter, so wait until the new estimate must be in
    const out = Date.parse(str(r.at) || str(r.day) + "T20:00:00Z") + (key === "gdp" ? 6 : .1) * 36e5;
    if (f[0] === start && looked && Date.parse(looked) > out) {
      r.act = shown(key, f); delete r.proj;
      if (/early forecast|date (not|is)/i.test(str(r.note))) delete r.note;
      if (str(r.src) && !str(r.src).includes("FRED")) r.src = number(r.exp) ? `Forecast from ${r.src}, result from FRED` : "FRED";
      if (!number(r.exp)) r.url = "https://fred.stlouisfed.org";
    } else if (f[0] < start || key === "gdp" && f[0] === start) r.prev = shown(key, f);
  }
}

// ---------- release dates
const base = (day: string, id: string, name: string, hi: number, at: string, src: string, url: string): Row => ({ id: `${day}-us-${id}`, day, country: "US", name, hi, at, src, url });
function usRow(key: string, day: string, src: string, url: string, clock?: string): Row {
  const k = US[key]!, r = base(day, key, k.name, k.hi, zoned(day, clock ?? k.clock, NY), src, url);
  r.key = key; r.unit = k.unit!; r.dec = k.dec!; r.period = key === "gdp" ? quarterName(day) : monthName(day, k.lag);
  if (key === "gdp") r.name += `, ${["first", "second", "third"][(+day.slice(5, 7) - 1) % 3]} estimate`;
  if (k.plus) r.plus = 1;
  if (k.basis) r.basis = k.basis;
  return r;
}
const BLS: Record<string, string[]> = { "Employment Situation": ["jobs", "u", "pay"], "Consumer Price Index": ["cpi", "core"], "Producer Price Index": ["ppi"], "Job Openings and Labor Turnover Survey": ["openings"], "Employment Cost Index": ["eci"] };
export function parseBls(text: string): Row[] {
  const url = "https://www.bls.gov/schedule/news_release/", out: Row[] = [];
  for (const e of text.replace(/\r?\n[ \t]/g, "").split("BEGIN:VEVENT").slice(1)) {
    const d = /DTSTART[^:]*:(\d{4})(\d\d)(\d\d)T(\d\d)(\d\d)/.exec(e), keys = BLS[/SUMMARY:([^\r\n]*)/.exec(e)?.[1]?.trim() ?? ""];
    if (!d || !keys) continue;
    const day = `${d[1]}-${d[2]}-${d[3]}`, clock = `${d[4]}:${d[5]}`;
    for (const k of keys) out.push(k === "eci" ? { ...base(day, "eci", "Employment costs (ECI)", 0, zoned(day, clock, NY), "US Labor Department", url), period: quarterName(day) } : usRow(k, day, "US Labor Department", url, clock));
  }
  if (!out.length) throw new Error("no releases found");
  return out;
}
export function parseBea(x: any): Row[] {
  const out: Row[] = [], url = "https://www.bea.gov/news/schedule";
  for (const [name, key] of [["Gross Domestic Product", "gdp"], ["Personal Income and Outlays", "pce"]] as const) for (const t of x[name]?.release_dates ?? []) {
    const ms = Date.parse(t); if (Number.isNaN(ms)) continue;
    const r = usRow(key, iso(ms), "US Bureau of Economic Analysis", url); r.at = stamp(ms).slice(0, 17) + "00Z"; out.push(r);
  }
  if (!out.length) throw new Error("no releases found");
  return out;
}
/** Dates that are published once a year, kept in data/schedule.json. */
export function fixed(s: Schedule): Row[] {
  const out: Row[] = [];
  for (const k of ["retail", "output"] as const) for (const d of s[k].days) out.push(usRow(k, d, s[k].src, s[k].url));
  for (const [c, b] of Object.entries(s.banks)) for (const d of b.days) {
    const r: Row = { id: `${d}-${c.toLowerCase()}-rate`, day: d, country: c, name: b.name, hi: 1, src: b.src, url: b.url };
    if (b.clock && b.zone) r.at = zoned(d, b.clock, b.zone);
    out.push(r);
    if (c === "US") { const day = addDays(d, 21); out.push({ ...base(day, "minutes", "Fed minutes", 1, zoned(day, "14:00", NY), b.src, b.url), period: `Meeting that ended on ${+d.slice(8)} ${MONTHS[+d.slice(5, 7) - 1]}` }); }
  }
  return out;
}
interface Dates { days: string[]; src: string; url: string }
export interface Schedule { retail: Dates; output: Dates; banks: Record<string, Dates & { name: string; clock?: string; zone?: string }> }
/** Jobless claims come out on Thursdays, or on Wednesday when Thursday is a holiday. */
export function claimsDays(from: string, n = 5): Row[] {
  const out: Row[] = [];
  for (let i = 0; out.length < n; i++) {
    const d = addDays(from, i), t = new Date(d), md = d.slice(5);
    if (t.getUTCDay() !== 4) continue;
    const off = ["01-01", "06-19", "07-04", "11-11", "12-25"].includes(md) || md.startsWith("11-") && t.getUTCDate() > 21 && t.getUTCDate() < 29, sat = addDays(d, -5), day = off ? addDays(d, -1) : d;
    if (day < from) continue;
    const r = usRow("claims", day, "US Labor Department", "https://www.dol.gov/ui/data.pdf"); r.period = `Week to ${+sat.slice(8)} ${MONTHS[+sat.slice(5, 7) - 1]}`; out.push(r);
  }
  return out;
}

// ---------- model estimates by the Cleveland and Atlanta Feds
export function parseNowcast(html: string): { month: string; cpi?: number; core?: number; pce?: number }[] {
  const at = html.search(/year-over-year percent change/i), t = at < 0 ? "" : /<table[\s\S]*?<\/table>/i.exec(html.slice(at))?.[0] ?? "";
  const out = (t.match(/<tr[\s\S]*?<\/tr>/gi) ?? []).flatMap(tr => {
    const c = (tr.match(/<t[dh][\s\S]*?<\/t[dh]>/gi) ?? []).map(x => x.replace(/<[^>]+>|&nbsp;/g, " ").trim()), m = /^([A-Z][a-z]+) (20\d\d)$/.exec(c[0] ?? ""), n = m ? MONTHS.indexOf(m[1]!) : -1;
    if (n < 0 || c.length < 5) return [];
    const v = (i: number) => /^-?\d{1,2}\.\d+$/.test(c[i]!) ? round(Number(c[i]), 1) : undefined;
    return [{ month: iso(Date.UTC(+m![2]!, n, 1)), cpi: v(1), core: v(2), pce: v(4) }];
  });
  if (!out.length) throw new Error("no table found");
  return out;
}

// ---------- putting it together
const kind = (r: Row): string => str(r.id).slice(11);
const OFFICIAL = /^(US|Federal Reserve|European Central|Bank of|Census)/;
/** Merges rows from a source into the list. What is already known is kept, a moved release moves, and results are never overwritten. */
export function merge(rows: Row[], add: Row[], now = today()): Row[] {
  const end = addDays(now, 45), list = [...rows];
  for (const r of add) {
    const day = str(r.day);
    if (day < addDays(now, -1) || day > end) continue;
    const near = (a: string, n: number) => Math.abs(Date.parse(a) - Date.parse(day)) <= n * 864e5;
    const old = list.find(x => x.id === r.id) ?? list.find(x => kind(x) === kind(r) && (r.key !== "gdp" || x.name === r.name) && (x.period || r.period ? x.period === r.period && near(str(x.day), 40) : near(str(x.day), 6)));
    if (!old) { list.push({ ...r }); continue; }
    if (number(old.act)) continue;
    if (old.day !== day && !list.some(x => x !== old && x.id === r.id)) { old.day = day; old.id = r.id!; if (r.at) old.at = r.at; else delete old.at; }
    if (r.at) old.at = r.at;
    if (/date (not yet confirmed|is an estimate)/i.test(str(old.note)) && OFFICIAL.test(str(r.src))) delete old.note;
    for (const k of ["unit", "dec", "basis", "plus", "period", "key"]) if (old[k] === undefined && r[k] !== undefined) old[k] = r[k];
    if (number(r.prev) && !number(old.prev) && old.unit === r.unit && old.basis === r.basis) old.prev = r.prev;
    if (number(r.exp) && Date.parse(str(old.at) || day + "T23:00:00Z") > Date.now() && old.unit === r.unit && old.basis === r.basis) { old.exp = r.exp; old.src = r.src!; old.url = r.url!; if (/early forecast/i.test(str(old.note))) delete old.note; }
  }
  return list;
}
/** Leaves out what is over 45 days old, except the latest result of each US figure. */
export function prune(rows: Row[], now = today()): Row[] {
  const keep = new Set(KEYS.map(k => rows.filter(r => r.key === k && number(r.act)).sort((a, b) => str(a.day).localeCompare(str(b.day))).at(-1)?.id));
  return rows.filter(r => str(r.day) >= addDays(now, -45) || keep.has(r.id)).sort((a, b) => str(a.day).localeCompare(str(b.day)) || str(a.at || "9").localeCompare(str(b.at || "9")) || str(a.id).localeCompare(str(b.id)));
}

export async function updateCalendar(rows: Row[], figs: Record<string, Fig>, looked: string, errs: string[]): Promise<Row[]> {
  let list = rows.map(r => ({ ...r }));
  const ask = async (name: string, f: () => Promise<Row[]>) => { try { list = merge(list, await f()); } catch (e) { errs.push(`calendar, ${name}: ${why(e)}`); } };
  await ask("yearly dates", async () => { const s = read<Schedule | null>(ROOT + "data/schedule.json", null); if (!s) throw new Error("missing"); return fixed(s); });
  await ask("BLS dates", async () => parseBls(await get("https://www.bls.gov/schedule/news_release/bls.ics")));
  await ask("BEA dates", async () => parseBea(await getJson("https://apps.bea.gov/API/signup/release_dates.json")));
  await ask("claims dates", async () => claimsDays(today()));
  fillResults(list, figs, looked);
  const next = (r: Row) => !number(r.act) && soon(periodStart(r)) && str(r.day) >= today();
  try {
    for (const n of parseNowcast(await get("https://www.clevelandfed.org/indicators-and-data/inflation-nowcasting"))) for (const k of ["cpi", "core", "pce"] as const)
      for (const r of list) if (r.key === k && next(r) && periodStart(r) === n.month && n[k] !== undefined) { r.proj = n[k]; if (!number(r.exp)) { r.src = "Cleveland Fed estimate"; r.url = "https://www.clevelandfed.org/indicators-and-data/inflation-nowcasting"; } }
  } catch (e) { errs.push("calendar, Cleveland Fed: " + why(e)); }
  try {
    const [q, v] = (await fred("GDPNOW", 200)).at(-1)!;
    for (const r of list) if (r.key === "gdp" && /first estimate/.test(str(r.name)) && next(r) && periodStart(r) === q && v > -60 && v < 60) { r.proj = round(v, 1); if (!number(r.exp)) { r.src = "Atlanta Fed GDPNow"; r.url = "https://www.atlantafed.org/cqer/research/gdpnow"; } }
  } catch (e) { errs.push("calendar, Atlanta Fed: " + why(e)); }
  return prune(list);
}
