/** Where every automatic figure comes from. Each value keeps its own date. */
import { get, getJson, HttpError, table } from "./net.ts";
import { addDays, ago, iso, monthEnd, need, round, soon, today } from "./util.ts";
import type { Dated, Fig, Series } from "./types.ts";

const KEY = (process.env.FRED_KEY ?? "").trim();
export const fredKey = (): string => /^[0-9a-z]{32}$/.test(KEY) ? KEY : "";
export const FRED_NOTICE = "This product uses the FRED\u00ae API but is not endorsed or certified by the Federal Reserve Bank of St. Louis.";
const asNumber = (x: string | undefined): number => { if (!/^-?(\d+\.?\d*|\.\d+)$/.test(x ?? "")) throw new Error("not a number"); return Number(x); };
const last = <T>(r: T[]): T => need(r.at(-1), "rows");

// ---------- FRED. One refusal is enough: don't keep asking until the next run
let down = false;
export async function fredCheck(): Promise<string> {
  down = false;
  try { await fred("DGS10"); return ""; } catch (e) {
    down = true;
    return fredKey() && e instanceof HttpError && [400, 401, 403].includes(e.status) ? "FRED did not accept the key." : "FRED refused, so other public sources were used where they exist.";
  }
}
export async function fred(series: string, days = 30): Promise<Dated[]> {
  if (down) throw new Error("FRED is down");
  const since = addDays(today(), -days), key = fredKey();
  const rows: [string, string][] = key
    ? (await getJson(`https://api.stlouisfed.org/fred/series/observations?series_id=${series}&api_key=${key}&file_type=json&observation_start=${since}`)).observations.map((o: any) => [o.date, o.value])
    : (await get(`https://fred.stlouisfed.org/graph/fredgraph.csv?id=${series}&cosd=${since}`)).trim().split(/\r?\n/).slice(1).map(x => x.split(",") as [string, string]);
  const out = rows.filter(r => /^-?\d*\.?\d+$/.test(r[1] ?? "")).map((r): Dated => [r[0], Number(r[1])]);
  if (!out.length) throw new Error("no rows");
  return out;
}
const series = async (s: string, days: number): Promise<Series> => Object.fromEntries(await fred(s, days));
const newestDay = (s: Series): string => need(Object.keys(s).sort().at(-1), "rows");

/** Change on a year earlier, %. */
async function yoy(s: string): Promise<Dated> { const r = await series(s, 800), d = newestDay(r); return [d, round((r[d]! / need(r[ago(d, 12)]) - 1) * 100, 1)]; }
/** The same for every month that has a year before it. */
export const yearly = (r: Series): Series => Object.fromEntries(Object.entries(r).filter(([d]) => r[ago(d, 12)]).map(([d, v]) => [d, round((v / r[ago(d, 12)]! - 1) * 100, 1)]));
async function bls(s: string): Promise<Dated> {
  const rows = (await getJson(`https://api.bls.gov/publicAPI/v1/timeseries/data/${s}`)).Results.series[0].data as { year: string; period: string; value: string }[];
  const v: Series = {};
  for (const r of rows) if (/^M(0[1-9]|1[0-2])$/.test(r.period) && /^[\d.]+$/.test(r.value)) v[`${r.year}-${r.period.slice(1)}-01`] = Number(r.value);
  const d = newestDay(v);
  return [d, round((v[d]! / need(v[ago(d, 12)]) - 1) * 100, 1)];
}

// ---------- currencies
const PAIRS: Series = { EUR: .576, JPY: .136, GBP: .119, CAD: .091, SEK: .042, CHF: .036 };   // the Dollar Index's published weights
export const dollarIndex = (r: Series): number => Object.entries(PAIRS).reduce((v, [k, w]) => v * need(r[k], k) ** w, 50.14348112);
const whole = (r: Series): boolean => Object.keys(PAIRS).every(k => k in r);
const FX = "https://api.frankfurter.dev/v1/", SIX = Object.keys(PAIRS).join(",");
export async function currencies(): Promise<Record<string, Dated>> {
  const x = await getJson(`${FX}latest?base=USD&symbols=${SIX},INR`), r = x.rates as Series;
  return { dxy: [x.date, round(dollarIndex(r), 2)], usdjpy: [x.date, round(need(r.JPY), 1)], usdinr: [x.date, round(need(r.INR), 2)] };
}
/** The Dollar Index at each month end since December 2023, worked out from exchange rates. */
export async function dollarHistory(): Promise<Dated[]> {
  const days = (await getJson(`${FX}2023-12-20..?base=USD&symbols=${SIX}`)).rates as Record<string, Series>, ends: Record<string, Dated> = {};
  for (const d of Object.keys(days).sort()) if (whole(days[d]!)) ends[d.slice(0, 7)] = [d, round(dollarIndex(days[d]!), 1)];
  const out = Object.values(ends).filter(x => soon(x[0]) && x[1] >= 60 && x[1] <= 180);
  if (out.length < 24) throw new Error("history too short");
  return out;
}
export async function pastCurrencies(): Promise<Record<string, Series>> {
  const days = (await getJson(`${FX}${addDays(today(), -75)}..?base=USD&symbols=${SIX},INR`)).rates as Record<string, Series>, dxy: Series = {}, inr: Series = {}, usdjpy: Series = {};
  for (const [d, r] of Object.entries(days)) { if (whole(r)) dxy[d] = round(dollarIndex(r), 2); if (r.INR) inr[d] = r.INR; if (r.JPY) usdjpy[d] = round(r.JPY, 1); }
  return { dxy, inr, usdjpy };
}

// ---------- other market sources
const NYFED = "https://markets.newyorkfed.org/api/";
const middle = (r: any): number => (Number(r.targetRateFrom) + Number(r.targetRateTo)) / 2;
/** Largest one-day use of the Fed's repo facility in the last 30 days, $bn. */
async function nyfedRepo(): Promise<Dated> {
  const ops = (await getJson(`${NYFED}rp/results/search.json?startDate=${addDays(today(), -30)}&endDate=${today()}&operationTypes=Repo`)).repo.operations as any[], days: Series = {};
  for (const o of ops) days[o.operationDate] = (days[o.operationDate] ?? 0) + Number(o.totalAmtAccepted || 0);
  return [newestDay(days), round(Math.max(...Object.values(days)) / 1e9, 1)];
}
/** Daily closes on Coinbase. PAXG is a token for one ounce of gold held in London, so it follows the gold price closely. */
async function closes(product: string): Promise<Series> {
  const rows = await getJson(`https://api.exchange.coinbase.com/products/${product}/candles?granularity=86400`) as number[][];
  return Object.fromEntries(rows.slice(0, 75).map(r => [iso(r[0]! * 1000), Number(r[4])]));
}
const newestOf = (s: Series, n: number): Dated => { const d = newestDay(s); return [d, round(s[d]!, n)]; };
/** Nifty 50 from the exchange's own daily file: the latest trading day in the past week. */
export async function nifty(): Promise<Dated> {
  for (let i = 0; i < 8; i++) {
    const d = addDays(today(), -i), week = new Date(d).getUTCDay();
    if (week === 0 || week === 6) continue;
    try {
      const line = (await get(`https://archives.nseindia.com/content/indices/ind_close_all_${d.slice(8)}${d.slice(5, 7)}${d.slice(0, 4)}.csv`)).split(/\r?\n/).find(x => /^"?Nifty 50"?,/i.test(x));
      const c = need(line).replaceAll('"', "").split(",");
      if (c[1] !== `${d.slice(8)}-${d.slice(5, 7)}-${d.slice(0, 4)}`) throw new Error("wrong day");
      return [d, asNumber(c[5])];
    } catch (e) { if (!(e instanceof HttpError && e.status === 404)) throw e; }   // no file means a holiday, or not out yet
  }
  throw new Error("no recent file");
}

// ---------- index parts from public data files
async function newest(repo: string, name: string, day: string, value: string, digits: number): Promise<Dated> {
  const r = last((await table(repo, name)).filter(x => x[value]));
  return [monthEnd(r[day]!), round(asNumber(r[value]), digits)];
}
async function bankFailures(): Promise<Dated> {
  const since = addDays(today(), -365), sum = (await table("us-bank-failures", "us-bank-failures")).filter(r => r.date! > since).reduce((s, r) => s + Number(r.total_assets_usd || 0), 0);
  return [today(), round(Math.max(.1, sum / 1e9), 1)];
}
async function yenBets(): Promise<Dated> {
  const r = need((await table("commitments-of-traders", "latest")).find(x => x.market === "Japanese yen"));
  return [r.date!, round(Math.max(0, asNumber(r.speculators_short) - asNumber(r.speculators_long)) / 1000)];
}
/** Each Treasury note or bond sale against the average of that maturity's last 12, then the mean of the last seven sales. */
export async function auction(col: string, ratio: boolean): Promise<Dated> {
  const rows = (await table("us-treasury-auctions", "auctions")).filter(r => ["Note", "Bond"].includes(r.type!) && r.test_auction === "no" && r.bid_to_cover && r.auction_date! >= "2023");
  const past: Record<string, number[]> = {}, diffs: number[] = [];
  rows.sort((a, b) => a.auction_date! < b.auction_date! ? -1 : a.auction_date! > b.auction_date! ? 1 : 0);
  for (const r of rows) {
    const v = asNumber(r[col]), p = past[r.original_term!] ??= [];
    if (p.length >= 12) { const avg = p.slice(-12).reduce((a, b) => a + b) / 12; diffs.push(ratio ? (v / avg - 1) * 100 : v - avg); }
    p.push(v);
  }
  return [last(rows).auction_date!, round(diffs.slice(-7).reduce((a, b) => a + b) / 7, 1)];
}
/** Four-week average of jobless claims against the same weeks a year earlier, %. */
async function claimsYear(): Promise<Dated> {
  let r: Series;
  try { r = await series("IC4WSA", 420); }
  catch { r = Object.fromEntries((await table("us-jobless-claims", "us-jobless-claims")).filter(x => x.initial_claims_sa_4wk).slice(-60).map(x => [x.week_ending!, asNumber(x.initial_claims_sa_4wk)])); }
  const d = newestDay(r);
  return [d, round((r[d]! / need(r[addDays(d, -364)]) - 1) * 100, 1)];
}
/** Every marketable Treasury security at the end of the latest month. Amounts are in $ millions. */
export async function holdings(): Promise<Record<string, string>[]> {
  const base = "https://api.fiscaldata.treasury.gov/services/api/fiscal_service/v1/debt/mspd/mspd_table_3_market?";
  const day = (await getJson(base + "fields=record_date&sort=-record_date&page[size]=1")).data[0].record_date as string;
  if (!soon(day)) throw new Error("bad date");
  const x = await getJson(`${base}fields=record_date,maturity_date,outstanding_amt,security_class1_desc,interest_rate_pct,yield_pct&filter=record_date:eq:${day}&page[size]=10000`);
  if (x.meta?.["total-pages"] > 1) throw new Error("too many rows");
  const rows = (x.data as Record<string, string>[]).filter(r => /^\d{4}-\d\d-\d\d$/.test(r.maturity_date ?? "") && Number(r.outstanding_amt) > 0);
  if (rows.length < 200 || rows.reduce((s, r) => s + Number(r.outstanding_amt), 0) < 20e6) throw new Error("file incomplete");
  return rows;
}
/** Share of marketable Treasury debt that falls due within a year, %. */
export async function dueSoon(): Promise<Dated> {
  const rows = await holdings(), day = rows[0]!.record_date!, end = addDays(day, 365);
  const all = rows.reduce((s, r) => s + Number(r.outstanding_amt), 0), near = rows.filter(r => r.maturity_date! <= end).reduce((s, r) => s + Number(r.outstanding_amt), 0);
  return [day, round(near / all * 100, 1)];
}

type Source = () => Promise<Dated>;
export const PARTS: Record<string, Source> = {
  "auctions/bids": () => auction("bid_to_cover", true),
  "auctions/outside": () => auction("indirect_bidders_pct", false),
  "auctions/dealers": () => auction("primary_dealers_pct", false),
  "banking/failures": bankFailures,
  "leverage/yen": yenBets,
  "leverage/cape": () => newest("s-and-p-500", "data", "Date", "PE10", 1),
  "geo/gpr": () => newest("geopolitical-risk-index", "recent", "month", "index", 0),
  "credit/ccc": async () => last(await fred("BAMLH0A3HYC")),
  "credit/late": () => newest("us-loan-delinquency-rates", "delinquency", "quarter", "business_pct", 2),
  "credit/property": () => newest("us-loan-delinquency-rates", "delinquency", "quarter", "commercial_property_pct", 2),
  "market/fsi": () => newest("financial-stress-index", "daily", "date", "index", 2),
  "market/ebp": () => newest("us-corporate-bond-spread", "monthly", "month", "excess_bond_premium_pct", 2),
  "market/vix": () => newest("finance-vix", "vix-daily", "DATE", "CLOSE", 1),
  "market/slo": () => newest("us-bank-lending-standards", "quarterly", "survey", "tighter_businesses", 1),
  "market/claims": claimsYear,
  "market/delinq": () => newest("us-loan-delinquency-rates", "delinquency", "quarter", "all_loans_pct", 2),
  "refi/tsy": dueSoon,
};
/** Everything the half-hourly run asks for. The first source that answers is used. */
export const FIGURES: Record<string, Source[]> = {
  oil: [async () => last(await fred("DCOILBRENTEU")), () => newest("oil-prices", "brent-daily", "Date", "Price", 2)],
  hy: [async () => last(await fred("BAMLH0A0HYM2"))],
  claims: [async () => { const r = last(await fred("ICSA", 60)); return [r[0], round(r[1] / 1000)]; },
    async () => { const r = last((await table("us-jobless-claims", "us-jobless-claims")).filter(x => x.initial_claims_sa)); return [r.week_ending!, round(asNumber(r.initial_claims_sa) / 1000)]; }],
  u: [async () => last(await fred("UNRATE", 150)), () => newest("us-fed-funds-rate", "monthly", "date", "unemployment_rate", 1)],
  cpi: [() => yoy("CPIAUCNS"), () => newest("us-fed-funds-rate", "monthly", "date", "cpi_inflation_pct", 1)],
  core: [() => yoy("CPILFENS"), () => bls("CUUR0000SA0L1E")],
  services: [() => yoy("CUUR0000SASLE"), () => bls("CUUR0000SASLE")],
  ff: [async () => { const hi = last(await fred("DFEDTARU")), lo = last(await fred("DFEDTARL")); return [hi[0], (hi[1] + lo[1]) / 2]; },
    async () => { const r = (await getJson(NYFED + "rates/unsecured/effr/last/1.json")).refRates[0]; return [r.effectiveDate, middle(r)]; }],
  y10: [async () => last(await fred("DGS10")), () => newest("us-treasury-yield-curve", "us-treasury-yield-curve", "date", "10yr", 2)],
  spx: [async () => last(await fred("SP500"))],
  btc: [async () => { const r = last(await fred("CBBTCUSD")); return [r[0], round(r[1])]; }, async () => [today(), round(Number((await getJson("https://api.coinbase.com/v2/prices/BTC-USD/spot")).data.amount))]],
  gold: [async () => newestOf(await closes("PAXG-USD"), 0)],
  nifty: [nifty],
  "banking/repo": [async () => { const r = await fred("RPONTTLD", 30); return [last(r)[0], round(Math.max(...r.map(x => x[1])), 1)]; }, nyfedRepo],
  "banking/window": [async () => { const r = last(await fred("WLCFLPCL", 45)); return [r[0], round(r[1] / 1000, 1)]; }],
  "banking/sofr": [async () => {
    const floor = await series("IORB", 30), r = (await fred("SOFR", 30)).filter(x => x[0] in floor).slice(-5).map((x): Dated => [x[0], (x[1] - floor[x[0]]!) * 100]);
    return [last(r)[0], round(r.reduce((s, x) => s + x[1], 0) / r.length, 1)];
  }],
  ...Object.fromEntries(Object.entries(PARTS).map(([k, f]) => [k, [f]])),
};

// ---------- earlier values, for the figure blocks and their lines
const weeks = async (col: string): Promise<Series> => Object.fromEntries((await table("us-fuel-stocks", "weekly")).slice(-9).filter(x => x[col]).map(x => [x.week!, asNumber(x[col])]));
export const PAST: Record<string, () => Promise<Series>> = {
  ff: async () => Object.fromEntries((await getJson(`${NYFED}rates/unsecured/effr/search.json?startDate=${addDays(today(), -75)}&endDate=${today()}`)).refRates.map((r: any) => [r.effectiveDate, middle(r)])),
  y10: async () => Object.fromEntries((await table("us-treasury-yield-curve", "us-treasury-yield-curve")).slice(-60).filter(r => r["10yr"]).map(r => [r.date!, asNumber(r["10yr"])])),
  btc: () => closes("BTC-USD"), gold: () => closes("PAXG-USD"),
  hy: () => series("BAMLH0A0HYM2", 75), spx: () => series("SP500", 75), oil: () => series("DCOILBRENTEU", 75),
  // for the signals under Closest to alarm
  claims: async () => Object.fromEntries((await fred("ICSA", 75)).map(([d, v]) => [d, round(v / 1000)])), u: () => series("UNRATE", 200),
  core: async () => yearly(await series("CPILFENS", 600)), services: async () => yearly(await series("CUUR0000SASLE", 600)),
  crude: () => weeks("crude_oil_commercial"), distillate: () => weeks("diesel_and_heating_oil"),
};

// ---------- the latest US releases
/** A weekly oil stock, million barrels, against four weeks earlier. */
async function stock(col: string): Promise<Fig> {
  const r = Object.fromEntries((await table("us-fuel-stocks", "weekly")).slice(-12).filter(x => x[col]).map(x => [x.week!, asNumber(x[col])])), d = newestDay(r);
  return [d, r[d]!, need(r[addDays(d, -28)])];
}
/** Latest value and the one before it. */
async function level(s: string, days = 200, div = 1): Promise<Fig> { const r = await fred(s, days); return [last(r)[0], last(r)[1] / div, need(r.at(-2))[1] / div]; }
/** Change on a year earlier, %, and change on the month before, %, seasonally adjusted. */
async function pace(year: string, month = year): Promise<Fig> {
  const y = await series(year, 500), m = month === year ? y : await series(month, 500), d = newestDay(y);
  if (d !== newestDay(m)) throw new Error("months differ");
  return [d, (y[d]! / need(y[ago(d, 12)]) - 1) * 100, (m[d]! / need(m[ago(d)]) - 1) * 100];
}
/** id: source, lowest, highest. */
export const FIGS: Record<string, [() => Promise<Fig>, number, number]> = {
  crude: [() => stock("crude_oil_commercial"), 100, 900], distillate: [() => stock("diesel_and_heating_oil"), 20, 400],
  cpi: [() => pace("CPIAUCNS", "CPIAUCSL"), -20, 60], core: [() => pace("CPILFENS", "CPILFESL"), -20, 60], pce: [() => pace("PCEPILFE"), -20, 60],
  ppi: [async () => { try { return await pace("WPUFD4", "PPIFIS"); } catch { return pace("PPIFIS"); } }, -40, 90], pay: [() => pace("CES0500000003"), -20, 60], output: [() => pace("INDPRO"), -50, 50],
  jobs: [async () => { const r = await fred("PAYEMS", 200), v = (i: number) => need(r.at(i))[1]; return [last(r)[0], v(-1) - v(-2), v(-2) - v(-3)]; }, -30000, 10000],
  u: [async () => {
    try { return await level("UNRATE"); }
    catch { const r = (await table("us-fed-funds-rate", "monthly")).filter(x => x.unemployment_rate); return [last(r).date!, asNumber(last(r).unemployment_rate), asNumber(r.at(-2)?.unemployment_rate)]; }
  }, 1, 30],
  claims: [async () => {
    let r: Series;
    try { r = await series("ICSA", 75); }
    catch { r = Object.fromEntries((await table("us-jobless-claims", "us-jobless-claims")).slice(-12).filter(x => x.initial_claims_sa).map(x => [x.week_ending!, asNumber(x.initial_claims_sa)])); }
    const d = newestDay(r);
    return [d, r[d]! / 1000, need(r[addDays(d, -28)]) / 1000];
  }, 80, 8000],
  openings: [() => level("JTSJOL", 200, 1000), 1, 30], retail: [() => level("RSAFS", 200, 1000), 200, 3000], gdp: [() => level("A191RL1Q225SBEA", 500), -60, 60],
};
