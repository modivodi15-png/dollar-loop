import assert from "node:assert/strict";
import { test } from "node:test";
import { claimsDays, fillResults, fixed, merge, parseBea, parseBls, parseNowcast, periodStart, prune, type Schedule } from "../src/calendar.ts";
import { apply } from "../src/add.ts";
import { check } from "../src/check.ts";
import { compare, grade, make, MAP, shapes, type Atlas, type Sources } from "../src/atlas.ts";
import { compareFlags, FLAGS, keepLast, makeFlags, PARTS, type Flags } from "../src/flags.ts";
import { PLACES } from "../src/codes.ts";
import { extraRate, parseCbc, parseNbu } from "../src/banks.ts";
import { parseImf } from "../src/imfrates.ts";
import { parseOecd, parseSpp } from "../src/homes.ts";
import { changeTo, latest, parseBis, parseTreasury } from "../src/currencies.ts";
import { debtSigns } from "../src/debt.ts";
import { CURVE, days, gaps, keepBetter, recessions, thrice, type Curve } from "../src/curve.ts";
import { billYield, monthly, recessionSigns } from "../src/recession.ts";
import { due } from "../src/due.ts";
import { parseGrowth } from "../src/growth.ts";
import { goodLink, parseFeed } from "../src/headlines.ts";
import { noteChanges, payload, vet } from "../src/live.ts";
import { allowed, csv } from "../src/net.ts";
import { addDays, ago, MODEL, monthEnd, read, ROOT, today, zoned } from "../src/util.ts";
import { choose, parseTaiwan, parseUnido, slump, yearly } from "../src/plants.ts";
import { cashShare, parseTpu, projected, quarters, renewalGap } from "../src/slow.ts";
import { yearly as overYear } from "../src/sources.ts";
import { lasting, ongoing, text } from "../src/tell.ts";
import { tidy } from "../src/world.ts";
import { count, deadly, parsePeople, plan, rates, uncounted } from "../src/violence.ts";
import { sheets } from "../src/xlsx.ts";
import { DatabaseSync } from "node:sqlite";
import { deflateRawSync } from "node:zlib";
import alerts from "../alerts/worker.ts";
import type { Live, Model, Row } from "../src/types.ts";

const model = (): Model => read<Model>(MODEL, {});
const empty = (x: Partial<Live> = {}): Live => ({ past: {}, figs: {}, looked: "", hist: [], values: {}, held: {}, log: [], headlines: [], ...x });

test("dates", () => {
  assert.equal(ago("2027-03-31"), "2027-02-28"); assert.equal(ago("2027-01-15", 12), "2026-01-15"); assert.equal(monthEnd("2026-02-01"), "2026-02-28");
  assert.equal(zoned("2027-01-13", "08:30", "America/New_York"), "2027-01-13T13:30:00Z"); assert.equal(zoned("2027-07-13", "08:30", "America/New_York"), "2027-07-13T12:30:00Z");
});
test("only known https addresses are fetched", () => {
  allowed("https://fred.stlouisfed.org/x");
  for (const u of ["http://fred.stlouisfed.org/", "https://evil.com/", "https://fred.stlouisfed.org.evil.com/", "https://a@fred.stlouisfed.org/", "https://fred.stlouisfed.org:8443/"]) assert.throws(() => allowed(u));
});
test("csv with quotes", () => assert.deepEqual(csv('a,b\n"x, ""y""",2\n3,\n'), [{ a: 'x, "y"', b: "2" }, { a: "3", b: "" }]));

test("the model file passes, and a damaged one doesn't", () => {
  assert.deepEqual(check(model()), []);
  const bad = (f: (m: Model) => void) => { const m = model(); f(m); return check(m).length > 0; };
  assert.ok(bad(m => { m.events = []; })); assert.ok(bad(m => { m.credit![0]!.now = "5"; })); assert.ok(bad(m => { m.credit![0]!.now = NaN; }));
  assert.ok(bad(m => { m.events![0]!.url = "javascript:alert(1)"; })); assert.ok(bad(m => { m.events![0]!.note = "someone@example.com"; }));
  assert.ok(bad(m => { m.events![1]!.id = m.events![0]!.id!; })); assert.ok(bad(m => { m.readings![0]!.dxy = 500; })); assert.ok(bad(m => { m.readings![0]!.date = "2099-01-01"; }));
});

test("headlines link only to their own publisher", () => {
  assert.ok(goodLink("CNBC", "https://www.cnbc.com/a")); assert.ok(!goodLink("CNBC", "https://cnbc.com.evil.com/a")); assert.ok(!goodLink("CNBC", "https://notcnbc.com/a"));
  const item = (t: string, l: string) => `<item><title>${t}</title><link>${l}</link><pubDate>Wed, 30 Dec 2026 05:00:00 GMT</pubDate></item>`;
  const r = parseFeed("CNBC", `<rss><channel>${item("<![CDATA[Tariffs & trade war]]>", "https://www.cnbc.com/a?x=1")}${item("Fed&#8217;s inflation &amp; jobs", "https://www.cnbc.com/b")}${item("Cat show", "https://www.cnbc.com/c")}${item("Tariffs", "https://evil.com/")}</channel></rss>`);
  assert.deepEqual(r.map(x => [x.title, x.url]), [["Tariffs & trade war", "https://www.cnbc.com/a"], ["Fed’s inflation & jobs", "https://www.cnbc.com/b"]]);
  assert.throws(() => parseFeed("CNBC", '<!DOCTYPE x [<!ENTITY a "b">]><rss></rss>'));
});

test("unbelievable figures are dropped, and large jumps wait a day", () => {
  const d = today(), y = addDays(d, -1), was = empty({ values: { oil: [addDays(d, -2), 90], spx: [addDays(d, -2), 7000] } }), errs: string[] = [];
  const got: Live["values"] = { oil: [y, 40], spx: [y, -5], btc: [y, 48000] };
  vet(got, was, errs); assert.deepEqual(Object.keys(got), ["btc"]); assert.equal(errs.length, 2);
  const next: Live["values"] = { oil: [d, 41] }; vet(next, was, errs); assert.equal(next.oil?.[1], 41); assert.equal(was.held.oil, undefined);
  const older: Live["values"] = { spx: [addDays(d, -9), 7001] }; vet(older, was, errs); assert.deepEqual(older, {});
});
test("a change is logged once, and small moves add up", () => {
  const m = model(), r = m.market!.find(x => x.id === "vix")!, d = today(); r.asof = addDays(d, -3); r.now = 15;
  const was = empty({ values: { "market/vix": [addDays(d, -3), 15] } }), got: Live["values"] = { "market/vix": [addDays(d, -2), 15.3] };
  noteChanges(was, got, m); assert.equal(was.log.length, 0); assert.equal(got["market/vix"]![1], 15); Object.assign(was.values, got);
  const g2: Live["values"] = { "market/vix": [addDays(d, -1), 15.6] }; noteChanges(was, g2, m); noteChanges(was, g2, m);
  assert.equal(was.log.length, 1); assert.deepEqual(was.log[0]!.moves, [{ p: "market/vix", from: 15, to: 15.6 }]);
});
test("a slow source still gets through after the reading was saved", () => {
  const m = model(), r = m.readings![0]!, day = String(r.date), day1 = addDays(day, 1);
  for (const k of ["dxy", "oil"]) r["d_" + k] = day;   // the saved data may already hold a figure with an older date of its own
  // Brent comes out days late: its own date decides, not the date of the reading
  const live = empty({ values: { dxy: [day1, 107], oil: [addDays(day, -5), 95] } }), a = payload(m, live);
  assert.equal(a.readings![0]!.dxy, 107); assert.equal(a.readings![0]!.oil, r.oil); assert.equal(a.readings![0]!.d_oil, day);
  const b = payload(a, empty({ values: { dxy: [addDays(day, 5), 107.2], oil: [day1, 91] } }));
  assert.equal(b.readings![0]!.oil, 91); assert.match(String(b.watch!.find(w => w.id === "brent")!.means), new RegExp(`${+day1.slice(8)} \\w+ reading\\.$`));
});

test("periods", () => {
  assert.equal(periodStart({ day: "2027-01-13", period: "December" }), "2026-12-01"); assert.equal(periodStart({ day: "2027-01-28", period: "Fourth quarter" }), "2026-10-01");
  assert.equal(periodStart({ day: "2026-12-31", period: "Week to 26 December" }), "2026-12-26"); assert.equal(periodStart({ day: "2027-01-06", period: "Meeting" }), "");
});
test("official release dates", () => {
  const e = (s: string, d: string) => `BEGIN:VEVENT\r\nDTSTART;TZID=US-Eastern:${d}\r\nSUMMARY:${s}\r\nEND:VEVENT\r\n`;
  const r = parseBls(e("Consumer Price Index", "20270113T083000") + e("Real Earnings", "20270113T083000") + e("Job Openings and Labor Turnover Survey", "20270105T100000"));
  assert.deepEqual(r.map(x => [x.id, x.at, x.period]), [["2027-01-13-us-cpi", "2027-01-13T13:30:00Z", "December"], ["2027-01-13-us-core", "2027-01-13T13:30:00Z", "December"], ["2027-01-05-us-openings", "2027-01-05T15:00:00Z", "November"]]);
  assert.throws(() => parseBls("<html>"));
  const g = parseBea({ "Gross Domestic Product": { release_dates: ["2027-01-28T13:30:00+00:00", "2027-02-25T13:30:00+00:00", "2027-03-31T12:30:00+00:00"] } });
  assert.deepEqual(g.map(x => x.name), ["GDP growth, first estimate", "GDP growth, second estimate", "GDP growth, third estimate"]); assert.ok(g.every(x => x.period === "Fourth quarter"));
  const m = merge([g[0]!], [g[1]!], "2027-01-20"); assert.equal(m.length, 2);   // the estimates of one quarter stay apart
  assert.ok(fixed(read<Schedule>(ROOT + "data/schedule.json", null as never)).length > 50);
  assert.equal(claimsDays("2027-11-22", 1)[0]!.day, "2027-11-24");   // Thanksgiving moves it to Wednesday
});
test("a released result is never overwritten, and forecasts stop at the release", () => {
  const day = addDays(today(), -1), r: Row = { id: `${day}-us-cpi`, day, at: day + "T00:30:00Z", country: "US", name: "x", key: "cpi", unit: "%", dec: 1, exp: 3.7, act: 3.7, basis: "Change on a year earlier", period: "December" };
  assert.deepEqual(merge([r], [{ ...r, exp: 9, act: undefined }]), [r]);
  const waiting = { ...r }; delete waiting.act; assert.equal(merge([waiting], [{ ...waiting, exp: 9 }])[0]!.exp, 3.7);
});
test("results wait for the release and the right month", () => {
  const row = (): Row => ({ id: "2027-01-13-us-cpi", day: "2027-01-13", at: "2027-01-13T13:30:00Z", country: "US", key: "cpi", period: "December", unit: "%", dec: 1, proj: 3.4, src: "Cleveland Fed estimate" });
  const a = row(); fillResults([a], { cpi: ["2026-11-01", 3.7, .1] }, "2027-01-13T15:00:00Z"); assert.equal(a.act, undefined); assert.equal(a.prev, 3.7);
  const b = row(); fillResults([b], { cpi: ["2026-12-01", 3.42, .1] }, "2027-01-13T15:00:00Z"); assert.equal(b.act, 3.4); assert.equal(b.proj, undefined); assert.equal(b.src, "FRED");
});
test("old calendar rows go, but the latest result stays", () => {
  const rows = ["2026-09-01", "2026-10-01"].map((day): Row => ({ id: day + "-us-cpi", day, key: "cpi", act: 3 }));
  assert.deepEqual(prune(rows, "2027-01-20").map(r => r.day), ["2026-10-01"]);
});
test("the Cleveland Fed's table", () => {
  const t = (c: string[]) => `<tr>${c.map(x => `<td>${x}</td>`).join("")}</tr>`;
  assert.deepEqual(parseNowcast(`<table><caption>Inflation, month-over-month percent change</caption>${t(["December 2026", "9", "9", "9", "9", "12/29"])}</table><table><caption>Inflation, year-over-year percent change</caption>${t(["December 2026", "3.40", "2.93", "3.57", "3.38", "12/29"])}${t(["November 2026", "", "", "3.60", "3.36", "12/29"])}</table>`),
    [{ month: "2026-12-01", cpi: 3.4, core: 2.9, pce: 3.4 }, { month: "2026-11-01", cpi: undefined, core: undefined, pce: 3.4 }]);
});
test("signs nobody has checked lately run out", () => {
  const r: Row = { id: "XXX", name: "X", asof: "2026-08-01", fell: 1, protest: 1, violence: 1, minority: 1, def: 1, dnote: "a", durl: "b" };
  tidy(r, "2026-12-30"); assert.deepEqual([r.protest, r.violence, r.def, r.pol], [0, undefined, 1, undefined]);
  tidy(r, "2027-03-01"); assert.deepEqual([r.def, r.pol, r.fell], [undefined, 0, 1]);
});

test("figures looked up by hand or by Claude pass the same checks", () => {
  const d = today(), m = model(), r = m.credit!.find(x => x.id === "private")!; r.asof = addDays(d, -40); r.now = 5.8;
  const n = m.events!.length;
  apply(m, { parts: [{ id: "credit/private", value: 6.2, day: addDays(d, -9), url: "https://example.com/a", src: "Fitch" }] });
  assert.equal(r.now, 6.2); assert.equal(m.events!.length, n + 1); assert.deepEqual(m.events!.at(-1)!.moves, [{ p: "credit/private", from: 5.8, to: 6.2 }]);
  const no = (x: object) => assert.throws(() => apply(model(), x));
  no({ parts: [{ id: "market/vix", value: 20, day: d }] }); no({ parts: [{ id: "credit/private", value: 600, day: d }] }); no({ parts: [{ id: "credit/private", value: 6, day: "2020-01-01" }] });
  no({ rows: { readings: [{ id: d }] } }); no({ rows: { events: [{ id: String(m.events![0]!.id), title: "changed" }] } }); no({ remove: { events: ["x"] } }); no({ other: 1 });
  apply(m, { rows: { politics: [{ id: "FRA", fx: null }] } }); assert.equal(m.politics!.find(x => x.id === "FRA")!.fx, undefined);
});
test("a figure is due only when a new one can be out and nobody has just looked", () => {
  const m = model(), r = m.credit!.find(x => x.id === "private")!; r.asof = "2026-11-30";
  const has = (day: string, looked = {}) => due(m, looked, day).parts.some(x => x.id === "credit/private");
  assert.equal(has("2026-12-20"), false); assert.equal(has("2027-01-15"), true); assert.equal(has("2027-01-15", { "credit/private": "2027-01-13" }), false); assert.equal(has("2027-01-22", { "credit/private": "2027-01-13" }), true);
});

test("map grades follow the rule on the page", () => {
  assert.equal(grade([null, null, null, null, null]), "."); assert.equal(grade([null, null, null, null, 6]), "3"); assert.equal(grade([2, 3, 50, -2, 0]), "0"); assert.equal(grade([0, 9.9, 99, -9, .24]), "0");
  assert.equal(grade([-.1, 3, 50, -2, 0]), "1"); assert.equal(grade([-2, 20, null, null, null]), "3"); assert.equal(grade([-1, 10, 100, -5, 0]), "2"); assert.equal(grade([1, 1, 120, -5, null]), "1");
});
test("map gaps are filled only from a source that matches, are marked, and are never guessed", () => {
  const w = (iso3: string, year: number, g: string, p: string, d: string, b: string) => ({ iso3, year: String(year), weo_vintage: "2026-10", gdp_growth: g, inflation: p, gov_debt: d, gov_balance: b });
  const weo = [2001, 2002, 2003, 2004].flatMap(y => [w("AAA", y, "1", "2", "50", "-1"), w("BBB", y, "1", "2", "50", "-1")]).concat([w("AAA", 2005, "1", "", "", "-1"), w("BBB", 2005, "1", "", "", "-1"), w("COG", 1996, "1", "1", "0", "1")]);
  const cpi = (c: string, v: string) => [2001, 2002, 2003, 2004, 2005].map(y => ({ "Country Code": c, Year: String(y), Inflation: v }));
  const s: Sources = { weo, prices: [...cpi("AAA", "2.3"), ...cpi("BBB", "30")], debt: [], oecd: [], un: [2001, 2002, 2003, 2004, 2005, 2007].map(y => ({ iso3: "AAA", year: String(y), growth: "1.4" })), gdp: [{ "Country Code": "AAA", Year: "2005", Value: "1000000000" }],
    defaults: [{ country_code: "AAA", year: "2005", debt_in_default_usd_million: "20", some_amounts_unknown: "false" }, { country_code: "AAA", year: "2006", debt_in_default_usd_million: "", some_amounts_unknown: "true" }] };
  const a = make(s, ["AAA", "BBB", "COG"]), at = (c: string, y: number) => [a.vals[c]!.split(";")[y - 1995], a.by[c]!.split(";")[y - 1995]];
  assert.deepEqual(at("AAA", 2005), ["1,2.3,50,-1,2", "iwcid"]);   // a match fills prices, debt is carried forward
  assert.deepEqual(at("BBB", 2005), ["1,2,50,-1,", "iccin"]);      // a source that disagrees is not used
  assert.equal(at("AAA", 2006)[1]![4], "u"); assert.equal(at("AAA", 2008)[0], ",,,,"); assert.deepEqual([at("AAA", 2007)[0]!.split(",")[0], at("AAA", 2007)[1]![0]], ["1.4", "s"]); assert.equal(at("COG", 1996)[0], "1,1,,1,");
});
test("the saved map is whole, and a damaged update is refused", () => {
  const a = read<Atlas | null>(MAP, null)!, names = Object.keys(shapes().name), copy = () => structuredClone(a);
  assert.equal(Object.keys(a.lv).length, names.length); assert.equal(a.share.length, a.to - a.from + 1);
  for (const c of names) { assert.equal(a.lv[c]!.length, a.to - a.from + 1); assert.equal(a.by[c]!.split(";").length, a.lv[c]!.length); a.vals[c]!.split(";").forEach((t, i) => { const v = t.split(",").map(x => x === "" ? null : +x); assert.equal(v.length, 5); assert.equal(grade(v), a.lv[c]![i]); }); }
  assert.deepEqual(compare(a, copy()).lost, a.lost);
  const one = copy(), t = one.vals.FRA!.split(";"); t[0] = "," + t[0]!.split(",").slice(1).join(","); one.vals.FRA = t.join(";"); assert.ok(compare(a, one).lost.includes("FRA 1995 growth"));
  const gone = copy(); for (const c of names.slice(0, 20)) gone.vals[c] = gone.vals[c]!.replace(/[^,;]+/g, ""); assert.throws(() => compare(a, gone));
  const old = copy(); old.now--; assert.throws(() => compare(a, old));
});

test("past warning flags: December to December, with the euro from each country's own start", () => {
  const rate = (country_code: string, date: string, v: string) => ({ country_code, date, rate: v }), cash = (Country: string, y: number, v: string) => ({ Country, Date: y + "-12-01", "Exchange rate": v });
  const home = (v: [string, string][]) => v.map(([date, price]) => ({ country_code: "GR", date, price }));
  const f = makeFlags({ rates: [rate("GR", "2000-12-29", "4.75"), rate("XM", "2000-12-31", "4.75"), rate("XM", "2001-12-31", "3.25"), rate("GR", "1999-12-31", "9.75"), rate("GB", "2000-06-01", "6")], yields: [], factories: [],
    money: [cash("Greece", 1999, "300"), cash("Greece", 2000, "375"), cash("Euro", 2000, "1.10"), cash("Euro", 2001, "1.12"), cash("Venezuela", 2017, "10"), cash("Venezuela", 2018, "350")],
    index: home([["1991-12-31", "500"], ["1998-12-31", "200"], ["2000-12-31", "150"]]), real: home([["2000-12-31", "-4"]]), nominal: home([["2000-12-31", "-1"]]) }, { GRC: "Greece", GBR: "United Kingdom", VEN: "Venezuela" }, 2018);
  const row = (y: number, c = "GRC") => Object.fromEntries((f[y]?.[c] ?? "").split(",").map((x, i) => [PARTS[i], x]));
  assert.equal(row(2000).rr, "-5"); assert.equal(row(2001).rr, "-1.5"); assert.equal(row(2000).fx, "-20"); assert.equal(row(2001).fx, "-1.8");
  assert.equal(row(2000).hr, "-25"); assert.equal(row(2000).hpeak, "1998");   // a peak nine years back doesn't count
  assert.equal(f[2000]!.GBR, undefined); assert.equal(f[2018]!.VEN, undefined);
});
test("currencies: one source for both ends, and a fall of more than half needs a second source", () => {
  const month = (y: number, m = "12") => `${y}-${m}`, head = "FREQ,Frequency,REF_AREA,COLLECTION,TITLE,2023-12,2024,2024-12,2024-12-31,2025-12";
  const bis = parseBis([head, 'M,Monthly,EG,E,"Pound, end",50,1,50,9,60', "M,Monthly,EG,A,Average,1,1,1,1,1", "D,Daily,EG,E,Day,2,2,2,2,2", "M,Monthly,SY,E,Pound,10,1,10,1,100", "M,Monthly,NG,E,Naira,10,1,10,1,100", "M,Monthly,CH,E,Franc,1,1,1,1,0.8", "M,Monthly,ZZ,E,None,1,1,1,1,1"].join("\n"));
  const t = (name: string, day: string, v: string, from = day) => ({ record_date: day, effective_date: from, country_currency_desc: name, exchange_rate: v });
  const treasury = parseTreasury([t("Nigeria-Naira", "2024-12-31", "10"), t("Nigeria-Naira", "2025-12-31", "95"), t("Iraq-Dinar", "2024-12-31", "1000"), t("Iraq-Dinar", "2025-12-31", "1250"), t("Iraq-Dinar", "2025-12-31", "9", "2026-01-15"), t("Iran-Rial", "2024-12-31", "42000"), t("Iran-Rial", "2025-12-31", "1000000"), t("Egypt-Pound", "2023-12-31", "20")], { NGA: "Nigeria", IRQ: "Iraq", IRN: "Iran", EGY: "Egypt" });
  const c = { bis, treasury }, at = (id: string, y = 2025) => { const r = changeTo(c, id, month(y)); return r && [Math.round(r.v), r.src]; };
  assert.deepEqual(bis.EGY, { "2023-12": 50, "2024-12": 50, "2025-12": 60 });
  assert.deepEqual(at("EGY"), [-17, "b"]); assert.deepEqual(at("NGA"), [-90, "b"]); assert.deepEqual(at("IRQ"), [-20, "t"]); assert.deepEqual(at("LIE"), [25, "b"]);
  assert.equal(at("SYR"), undefined);   // no second source
  assert.equal(at("IRN"), undefined); assert.equal(at("PRK"), undefined);
  assert.deepEqual(at("ECU"), [0, "d"]); assert.equal(at("ECU", 2000), undefined);
  assert.equal(latest(c, "EGY", "2026-02-01")!.day, "2025-12-31"); assert.equal(latest(c, "EGY", "2026-09-01"), undefined);   // too old
});
test("factories: months and quarters become 12-month averages, and one source serves a country", () => {
  const obs = (f: (i: number) => [string, number]) => Object.fromEntries(Array.from({ length: 48 }, (_, i) => { const [k, v] = f(i); return [k, [[v]]]; }));
  const text = JSON.stringify({ data: { dataSets: [{ series: { "392.53.C.NA": { observations: { ...obs(i => [`${2018 + Math.floor(i / 12)} M${String(i % 12 + 1).padStart(2, "0")}`, i < 24 ? 100 : 85 - i / 100]), "2019": [[1]] } }, "036.52.C.NA": { observations: Object.fromEntries(Array.from({ length: 16 }, (_, i) => [`${2018 + Math.floor(i / 4)} Q${i % 4 + 1}`, [[100 + i]]])) } } }] } });
  const u = parseUnido(text, { "392": "JPN", "036": "AUS" }), s = slump(u.JPN!.avg, "2021-12", "2017-12")!;
  assert.ok(s.ir < -15 && s.ir > -16 && s.iy < 0); assert.equal(s.ipeak, "2018"); assert.equal(u.AUS!.avg["2021-12"], 113.5); assert.equal(u.AUS!.avg["2018-09"], undefined);
  assert.equal(yearly({ "2020-01": 1 }, 1)["2020-01"], undefined);
  assert.equal(choose([u, { JPN: { src: "o", avg: { ...u.JPN!.avg, "2022-02": 1 } } }]).JPN!.src, "u"); assert.equal(choose([u, { JPN: { src: "o", avg: { ...u.JPN!.avg, "2022-06": 1 } } }]).JPN!.src, "o");
  const tw = parseTaiwan("\uFEFF" + Array.from({ length: 25 }, (_, i) => `x,C,y,${String(112 + Math.floor(i / 12))}${String(i % 12 + 1).padStart(2, "0")},100,`).join("\n"));
  assert.equal(tw.TWN!.avg["2025-01"], 100);
});
test("the UN growth table is read by country number", () => {
  const row = (n: string, k = "Gross Domestic Product (GDP)") => ({ A: n, B: "x", C: k, D: "1.5", E: "-2" }), top = { A: "CountryID", B: "Country", C: "IndicatorName", D: "1994", E: "2024" };
  assert.throws(() => parseGrowth([[top, row("4")]]));
  const all = parseGrowth([[{ A: "Title" }, top, ...PLACES.map(p => row(String(+p.un))), row("4", "Exports")]]);
  assert.equal(all.length, 398); assert.deepEqual(all[1], { iso3: "ABW", year: "2024", growth: "-2" });
  assert.deepEqual(PLACES.map(p => p.id).sort(), Object.keys(shapes().name).sort());
});
test("the Fed's projection is read a year ahead, without jumps, and reaches the forecasts", () => {
  const rows: [string, number][] = [["2025-01-01", 4.1], ["2026-01-01", 4.6], ["2027-01-01", 4.1]];
  assert.deepEqual(projected(rows, "2025-12-31"), ["2025-12-31", 4.6]); assert.deepEqual(projected(rows, "2026-01-01"), ["2026-01-01", 4.6]); assert.equal(projected(rows, "2026-07-02")[1], 4.35);
  assert.throws(() => projected(rows, "2024-02-01"));
  const m = read<Model>(MODEL, {}), day = String(m.readings![0]!.date), n = m.readings!.length, live = { past: {}, figs: {}, looked: "", hist: [], values: { dots: [day, 3.9] }, held: {}, log: [], headlines: [] } as unknown as Live;
  Object.assign(m.readings![0]!, { dots: 4.6, d_dots: day });   // the saved projection can be a day newer than its reading, so the test sets its own
  const out = payload(m, live); assert.equal(out.readings![0]!.dots, 3.9); assert.equal(out.readings!.length, n); assert.deepEqual(check({ ...m, readings: out.readings! }), []);
  live.values.dots = [addDays(day, -1), 3.9]; assert.equal(payload(m, live).readings![0]!.dots, 4.6);   // an older one never replaces it
});
test("the saved flag history is whole and matches known years", () => {
  const f = read<Flags | null>(FLAGS, null)!, row = (y: number, c: string) => Object.fromEntries((f[y]?.[c] ?? "").split(",").map((x, i) => [PARTS[i], x === "" ? NaN : +x]));
  compareFlags(f, f); assert.throws(() => compareFlags(f, Object.fromEntries(Object.entries(f).map(([y, r]) => [y, Object.fromEntries(Object.entries(r).slice(0, 26))]))));
  assert.ok(row(2008, "USA").hy! <= -5); assert.ok(row(2022, "GBR").rr! >= 3); assert.ok(row(2022, "JPN").fx! <= -10); assert.ok(row(1997, "KOR").fx! < -40); assert.ok(row(2011, "ITA").yc! >= .75); assert.ok(row(2009, "DEU").ir! < -10);
});

test("a source that fails keeps its last figures and leaves the rest free to change", () => {
  const row = (x: Partial<Record<typeof PARTS[number], number>>) => PARTS.map(p => x[p] ?? "").join(",");
  const was: Flags = { 2024: { IND: row({ rr: 1, ir: -8, iy: -2, ipeak: 2018 }), DEU: row({ ir: -9, iy: -3, ipeak: 2017 }), PER: row({ ir: -5, iy: 1, ipeak: 2019 }) }, 2025: { IND: row({ rr: 2, ir: -7, iy: 1, ipeak: 2018 }) } };
  const now: Flags = { 2024: { IND: row({ rr: 1.5 }), DEU: row({ ir: -10, iy: -4, ipeak: 2017 }) }, 2025: { IND: row({ rr: 2.5, ir: -1, iy: 9, ipeak: 2020 }), DEU: row({ ir: -11, iy: -1, ipeak: 2017 }) } };
  assert.deepEqual(keepLast(was, now, {}), now); assert.deepEqual(keepLast(null, now, { factories: "all" }), now);
  const some = keepLast(was, now, { factories: "some" });
  assert.equal(some[2024]!.IND, row({ rr: 1.5, ir: -8, iy: -2, ipeak: 2018 })); assert.equal(some[2025]!.IND, row({ rr: 2.5, ir: -7, iy: 1, ipeak: 2018 }));   // all its years from the saved source, never a mix
  assert.equal(some[2024]!.PER, was[2024]!.PER); assert.equal(some[2025]!.DEU, now[2025]!.DEU);
  const all = keepLast(was, now, { factories: "all" });
  assert.equal(all[2024]!.DEU, was[2024]!.DEU); assert.equal(all[2025]!.DEU, undefined); assert.equal(all[2024]!.IND, some[2024]!.IND);
  const f = read<Flags | null>(FLAGS, null)!, bare = Object.fromEntries(Object.entries(f).map(([y, r]) => [y, Object.fromEntries(Object.entries(r).map(([c, t]) => [c, t.split(",").map((x, i) => i > 9 ? "" : x).join(",")]))]));
  assert.throws(() => compareFlags(f, bare), /too many figures lost/); assert.deepEqual(compareFlags(f, keepLast(f, bare, { factories: "some" })), f);
});

test("a spreadsheet is read without a package", () => {
  const files = { "xl/sharedStrings.xml": "<sst><si><t>DATE</t></si><si><r><t>TPUD_index</t></r><r><t>_MA30</t></r></si></sst>",
    "xl/worksheets/sheet1.xml": '<worksheet><sheetData><row r="1"><c r="A1" t="s"><v>0</v></c><c r="F1" t="s"><v>1</v></c></row><row r="2"><c r="A2" s="1"><v>46363</v></c><c r="B2"/><c r="F2"><v>193.859</v></c></row><row r="3"><c r="A3"><v>46364</v></c></row></sheetData></worksheet>' };
  const parts: Buffer[] = [], list: Buffer[] = []; let at = 0;
  for (const [name, body] of Object.entries(files)) {
    const n = Buffer.from(name), d = deflateRawSync(body), h = Buffer.alloc(30), c = Buffer.alloc(46);
    h.writeUInt32LE(0x04034b50, 0); h.writeUInt16LE(n.length, 26); c.writeUInt32LE(0x02014b50, 0); c.writeUInt16LE(8, 10); c.writeUInt32LE(d.length, 20); c.writeUInt16LE(n.length, 28); c.writeUInt32LE(at, 42);
    parts.push(h, n, d); list.push(c, n); at += 30 + n.length + d.length;
  }
  const end = Buffer.alloc(22); end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(2, 10); end.writeUInt32LE(at, 16);
  assert.deepEqual(parseTpu(sheets(Buffer.concat([...parts, ...list, end]))), ["2026-12-07", 194]);
  assert.throws(() => sheets(Buffer.from("<html>not a spreadsheet, but a page</html>"))); assert.throws(() => parseTpu([[{ A: "OTHER" }]]));
});
test("big tech's share uses single quarters, also where filings give sums", () => {
  const f = (start: string, end: string, val: number, filed = end) => ({ start, end, val, filed });
  assert.deepEqual(quarters([f("2026-01-01", "2026-06-30", 80), f("2026-01-01", "2026-09-30", 131)]), { "2026-09-30": 51 });
  assert.deepEqual(quarters([f("2026-07-01", "2026-09-30", 39), f("2026-07-01", "2026-09-30", 40, "2027-01-30")]), { "2026-09-30": 40 });
  const a = { spent: { "2026-09-30": 60, "2026-12-31": 90 }, earned: { "2026-09-30": 50, "2026-12-31": 50 } }, late = { spent: { "2026-08-31": 20, "2026-11-30": 30 }, earned: { "2026-08-31": 30, "2026-11-30": 6 } }, not = { spent: { "2026-09-30": 40 }, earned: { "2026-09-30": 20 } };
  assert.deepEqual(cashShare([a, late, not]), ["2026-09-30", 120]); assert.deepEqual(cashShare([a, late]), ["2026-12-31", 214]);
});
test("extra interest on renewed Treasury debt", () => {
  const r = (kind: string, maturity_date: string, amt: number, rate: string, y: string) => ({ record_date: "2026-11-30", security_class1_desc: kind, maturity_date, outstanding_amt: String(amt), interest_rate_pct: rate, yield_pct: y });
  const c = { "1mo": "4", "2mo": "4", "3mo": "4", "4mo": "4", "6mo": "4", "1yr": "5" };
  const debt = [r("Notes", "2027-01-31", 4e6, "2", "2.1"), r("Bills Maturity Value", "2027-01-31", 4e6, "null", "3"), r("Floating Rate Notes", "2027-01-31", 2e6, "null", "0"), r("Inflation-Protected Securities", "2027-01-31", 9e6, "0.1", "0.1"), r("Notes", "2029-01-31", 9e6, "1", "1")];
  assert.ok(Math.abs(renewalGap(debt, c) - 1.2) < 1e-9); assert.throws(() => renewalGap([r("Notes", "2027-01-31", 9e6, "null", "null")], c));
});
test("a source is reported only after failing two days in a row", () => {
  const a = ongoing(undefined, ["geo/tpu: HTTP 404"], "2026-12-30"); assert.equal(lasting({ since: a }, "2026-12-30").length, 0);
  const b = ongoing(a, ["geo/tpu: HTTP 500", "oil: HTTP 403"], "2026-12-31"); assert.deepEqual(lasting({ since: b }, "2026-12-31"), [["geo/tpu", ["2026-12-30", "HTTP 500"]]]);
  assert.deepEqual(ongoing(b, [], "2027-01-01"), {}); assert.ok(!text([["x", ["2026-12-30", "@someone <b>|"]]]).includes("@someone"));
});

test("central bank rates: national feeds, and places on another's money take its rate from the year they joined", () => {
  const nbu = parseNbu([{ dt: "20251230", id_api: "KEY_PolicyRate", value: 15.5 }, { dt: "20261230", id_api: "KEY_PolicyRate", value: 16.5 }, { dt: "20261230", id_api: "KEY_RateOvernightCD", value: 14.5 }, { dt: "2026", id_api: "KEY_PolicyRate", value: 1 }]);
  assert.deepEqual(nbu, { "2025-12-30": 15.5, "2026-12-30": 16.5 });
  const cbc = parseCbc({ data: { dataSets: [["2024M02", "2.00", "2.375", "4.25"], ["2025M12", "2.00"], ["2026M11", "2.25"], ["2026M12", "9"], ["bad", "1"]] } }, "2026-12-31");
  assert.deepEqual(cbc, { "2024-02-29": 2, "2025-12-31": 2, "2026-11-30": 2.25, "2026-12-31": 9 });
  assert.deepEqual(parseCbc({ data: { dataSets: [["2026M12", "9"]] } }, "2026-12-30"), {});   // a month that hasn't ended
  const bis = { XM: { "2026-12-21": 2.5 }, US: { "2026-12-21": 4.125 }, HK: { "2026-12-17": 4.5 } }, own = { UKR: nbu };
  assert.equal(extraRate("SLV", bis, own, 2026)?.src, "f"); assert.equal(extraRate("SLV", bis, own, 2001), undefined);   // dollar from 2001, its first full year 2002
  assert.equal(extraRate("MNE", bis, own, 2026)?.src, "e"); assert.equal(extraRate("HKG", bis, own, 2026)?.src, "b"); assert.equal(extraRate("UKR", bis, own, 2026)?.s, nbu);
  assert.equal(extraRate("TWN", bis, own, 2026), undefined); assert.equal(extraRate("FRA", bis, own, 2026), undefined);
  const rate = (country_code: string, date: string, v: string) => ({ country_code, date, rate: v });
  const f = makeFlags({ rates: [rate("US", "2021-12-31", "0.125"), rate("US", "2022-12-30", "4.375"), rate("XM", "2022-12-30", "2.5")], yields: [], money: [], index: [], real: [], nominal: [], factories: [], banks: { UKR: { "2021-12-31": 9, "2022-12-31": 25 } } },
    { PAN: "Panama", UKR: "Ukraine", AND: "Andorra" }, 2022);
  const rr = (c: string) => (f[2022]?.[c] ?? "").split(",")[0];
  assert.equal(rr("PAN"), "4.25"); assert.equal(rr("UKR"), "16"); assert.equal(rr("AND"), "");   // Andorra: no euro rate a year earlier
});
test("past IMF rates: December only, and used only where no other source has any figure", () => {
  const imf = parseImf({ series: { docs: [{ dimensions: { REF_AREA: "GH" }, period: ["2021-11", "2021-12", "2022-12"], value: [9, 14.5, 27] }, { dimensions: { REF_AREA: "SG" }, period: ["2022-12"], value: [3] }, { dimensions: { REF_AREA: "US" }, period: ["2021-12", "2022-12"], value: [0, 9] }] } });
  assert.deepEqual(imf.GHA, { 2021: 14.5, 2022: 27 }); assert.equal(imf.SGP, undefined);
  const rate = (country_code: string, date: string, v: string) => ({ country_code, date, rate: v });
  const f = makeFlags({ rates: [rate("US", "2021-12-31", "0.125"), rate("US", "2022-12-30", "4.375")], yields: [], money: [], index: [], real: [], nominal: [], factories: [], imf }, { GHA: "Ghana", USA: "United States" }, 2022);
  assert.equal(f[2022]!.GHA!.split(",")[0], "12.5"); assert.equal(f[2022]!.USA!.split(",")[0], "4.25");   // the US keeps the BIS figure, not the IMF's
});

test("house price layers: BIS yearly change after and before inflation, and price to income against the long-run average", () => {
  const spp = "FREQ,REF_AREA,VALUE,UNIT_MEASURE,2025-Q4,2026-Q1,2026-Q2,2026-Q3\nQ,CA,R,771,1,2,-3,-5.94\nQ,CA,N,771,1,2,-1,-3.04\nQ,CA,R,628,100,99,98,97\nQ,XM,R,771,1,1,1,1\nQ,JP,R,771,1,,,\nQ,DE,R,771,1,2,3,\n";
  assert.deepEqual(parseSpp(spp, "2027-12-31"), { CAN: { q: "2026-Q3", ry: -5.9, ny: -3 }, DEU: { q: "2026-Q2", ry: 3 } });   // Japan's last figure is too old; the euro area isn't a country
  const row = (id: string, m: string, q: string, v: number | string) => `X,${id},Q,${m},IX,${q},${v}`;
  const long = Array.from({ length: 60 }, (_, i) => row("POL", "HPI_YDH", `${2011 + Math.floor(i / 4)}-Q${i % 4 + 1}`, i === 59 ? 160 : 100)).join("\n");
  const oecd = ["DATAFLOW,REF_AREA,FREQ,MEASURE,UNIT_MEASURE,TIME_PERIOD,OBS_VALUE", row("CAN", "HPI_YDH_AVG", "2026-Q2", 137.71), row("CAN", "HPI_YDH", "2026-Q2", 120), row("ISL", "HPI_YDH_AVG", "2019-Q4", 115), row("EA", "HPI_YDH_AVG", "2026-Q2", 109),
    long, row("HUN", "HPI_YDH", "2026-Q2", 120)].join("\n");
  assert.deepEqual(parseOecd(oecd, "2026-12-31"), { CAN: { q: "2026-Q2", v: 137.7, src: "o", since: "2026" }, POL: { q: "2025-Q4", v: 158.4, src: "c", since: "2011" } });   // too old, not a country, and too short a history are left out
});

test("closest to alarm: each signal gets its value a month earlier, or none", () => {
  const w = (live: Partial<Live>, id: string) => { const m = read<Model>(MODEL, {}); for (const x of m.watch!) x.was = 999; const x = payload(m, empty(live)).watch!.find(x => x.id === id)!; return [x.was, x.wasday]; };
  const sat = addDays(today(), -5), r = read<Model>(MODEL, {}).readings!.sort((a, b) => String(b.date).localeCompare(String(a.date)))[0]!, d = String(r.d_core), v = Number(r.core), none = [undefined, undefined];
  assert.deepEqual(w({ values: { claims: [sat, 185] }, past: { claims: { [addDays(sat, -28)]: 191, [sat]: 185 } } }, "claims"), [191, addDays(sat, -28)]);
  assert.deepEqual(w({ values: { core: [d, v] }, past: { core: { [ago(d)]: 2.7, [ago(d, 2)]: 2.6 } } }, "core"), [2.7, ago(d)]);
  assert.deepEqual(w({ values: { core: [d, v] }, past: { core: { [ago(d, 2)]: 2.6 } } }, "core"), [2.6, ago(d, 2)]);   // a missing month: the one before it
  assert.deepEqual(w({ values: { core: [d, v] }, past: { core: { [ago(d, 6)]: 2.6 } } }, "core"), none);   // too old
  assert.deepEqual(w({ values: { claims: [addDays(today(), -60), 185] }, past: { claims: { [addDays(today(), -88)]: 191 } } }, "claims"), none);   // not the figure shown
  assert.deepEqual(overYear({ "2025-01-01": 100, "2026-01-01": 103, "2026-02-01": 104 }), { "2026-01-01": 3 });
});

test("deadly conflict: which files to read, each event once, and Gaza apart from Israel", () => {
  assert.deepEqual(plan("GEDEvent_v26_01_26_09.csv GEDEvent_v26_0_10.csv GEDevent_v26_0_11.xlsx GEDEvent_v26_0_11.csv"), { to: "2026-11", files: ["25_01_25_12", "26_01_26_09", "26_0_10", "26_0_11"] });
  assert.deepEqual(plan("GEDEvent_v26_01_26_12.csv"), { to: "2026-12", files: ["26_01_26_12"] });
  assert.deepEqual(plan("GEDEvent_v27_0_1.csv GEDEvent_v26_01_26_12.csv"), { to: "2027-01", files: ["26_01_26_12", "27_0_1"] });
  assert.throws(() => plan("nothing here"));
  const head = "id,country_id,adm_1,date_end,best\n", a = head + "1,625,Darfur,2025-11-30 00:00,900\n2,625,Darfur,2025-12-01 00:00,40\n3,666,Gaza Strip,2026-01-05 00:00,30\n4,666,Haifa district,2026-01-05 00:00,2\n5,369,,2026-02-01 00:00,7\n", b = head + "5,369,,2026-02-01 00:00,9\n6,369,,2026-12-02 00:00,50\n7,100,,2026-03-01 00:00,0\n";
  assert.deepEqual(count([a, b], "2026-11"), { SDN: 40, WBG: 30, ISR: 2, UKR: 9 });   // before the window, after it, and the older copy of an event are left out
  assert.throws(() => count([head + "1,9999,,2026-02-01,3\n"], "2026-11"), /unknown UCDP country 9999/);
  assert.throws(() => count(["a,b\n1,2\n"], "2026-11"), /has changed/);
  assert.deepEqual(rates({ SDN: 40 }, { SDN: 8_000_000 }), { SDN: [40, 5] });
  assert.deepEqual([deadly([25, 5]), deadly([24, 90]), deadly([600, 4.9]), deadly(undefined)], [true, false, false, false]);
  assert.deepEqual(uncounted(), ["ABW", "HKG", "MAC", "PRI"]);
  assert.throws(() => parsePeople([{}, []]), /too few/);
});

test("debt signs: latest shared quarter against three years before, and never an older or odd figure", () => {
  const blank = (): Row[] => ["credit", "burden", "boom"].map(id => ({ id, asof: "2026-01-01" })), rate = (a: number, b: number): [string, number][] => ["04", "05", "06"].flatMap(m => [["2023-" + m + "-01", a], ["2026-" + m + "-01", b]] as [string, number][]);
  const s = blank();
  debtSigns(s, [["2023-04-01", 150], ["2026-04-01", 140]], rate(3, 5), [["2023-04-01", 100], ["2026-04-01", 110], ["2026-07-01", 120]]);
  assert.deepEqual(s.map(r => [r.now, r.asof]), [[-10, "2026-06-30"], [2.5, "2026-06-30"], [1, "2026-06-30"]]);
  const up = blank();
  debtSigns(up, [["2023-04-01", 140], ["2026-04-01", 150]], rate(5, 3), [["2023-04-01", 100], ["2026-04-01", 110]]);
  assert.deepEqual(up.map(r => r.now), [10, -2.5, 2]);
  const kept = blank().map(r => ({ ...r, asof: "2026-09-30", now: 7 }));
  debtSigns(kept, [["2023-04-01", 150], ["2026-04-01", 140]], rate(3, 5), [["2023-04-01", 100], ["2026-04-01", 110]]);
  assert.ok(kept.every(r => r.now === 7));
  assert.throws(() => debtSigns(blank(), [["2023-04-01", 150], ["2026-04-01", 14]], rate(3, 5), [["2023-04-01", 100], ["2026-04-01", 110]]));
  assert.throws(() => debtSigns(blank(), [["2026-04-01", 140]], rate(3, 5), [["2026-04-01", 110]]));
});

test("recession signs: whole months only, both halves of the pair, and never an older figure", () => {
  const months = (n: number, f: (i: number) => number): [string, number][] => Array.from({ length: n }, (_, i) => [new Date(Date.UTC(2025, 5 + i, 1)).toISOString().slice(0, 10), f(i)]);
  const blank = (asof = "2026-01-01"): Row[] => ["flip", "pair", "permits", "filings"].map(id => ({ id, asof, now: 9 })), at = (s: Row[]): unknown[] => s.map(r => r.now);
  assert.equal(billYield(4.12).toFixed(4), "4.2212");
  assert.deepEqual(monthly([["2026-10-31", 4], ["2026-11-07", 1], ["2026-11-28", 3], ["2026-12-05", 9]]), [["2026-10-01", 4], ["2026-11-01", 2]]);
  assert.deepEqual(monthly([["2026-12-19", 4], ["2026-12-26", 6]]), [["2026-12-01", 5]]);
  const ten = months(18, () => 4), low = months(18, () => 3), calm = months(18, () => -.1), scared = months(18, () => .1), flat = months(18, () => 200000), fall = months(18, i => i > 14 ? 80 : 100), rise = months(18, i => i > 14 ? 220000 : 200000);
  const a = blank(); recessionSigns(a, ten, low, fall, rise, calm);
  assert.deepEqual(at(a), [-0.94, 0, -20, 10]); assert.ok(a.every(r => r.asof === "2026-11-30"));
  const once = (k: number): [string, number][] => months(18, i => i === k ? 5 : 3), b = blank(), c = blank();
  recessionSigns(b, ten, once(6), fall, flat, scared); assert.deepEqual(at(b), [-0.94, 2, -20, 0]);
  recessionSigns(c, ten, once(5), fall, flat, scared); assert.equal(c[1]!.now, 1);
  const kept = blank("2026-12-31"); recessionSigns(kept, ten, low, fall, rise, calm); assert.deepEqual(at(kept), [9, 9, 9, 9]);
  assert.throws(() => recessionSigns(blank(), ten, low, fall.filter(r => r[0] !== "2026-10-01"), rise, calm));
});

test("yield curve: unbroken months, whole days, and never a shorter or older history", () => {
  assert.deepEqual(gaps([["2026-01-01", 4], ["2026-02-01", 4], ["2026-03-01", 4]], [["2026-01-01", 4.12], ["2026-02-01", 3]], billYield), { from: "2026-01", gap: [22, -94] });
  assert.deepEqual(gaps([["2026-01-01", 4]], [["2026-01-01", 4.5]]), { from: "2026-01", gap: [50] });
  assert.throws(() => gaps([["2026-01-01", 4], ["2026-03-01", 4]], [["2026-01-01", 4], ["2026-03-01", 4]]));
  assert.throws(() => gaps([["2026-01-01", 4]], [["2026-01-01", 40]]));
  assert.deepEqual(recessions([["2020-02-01", 0], ["2020-03-01", 1], ["2020-04-01", 1], ["2020-05-01", 0], ["2026-11-01", 1]]), [["2020-03", "2020-04"], ["2026-11", "2026-11"]]);
  const at = (v: number): [string, number][] => [["2025-12-26", v], ["2026-09-25", v + 1], ["2026-11-27", v + 2], ["2026-12-28", v + 3]];
  assert.deepEqual(days([[...at(1), ["2026-12-29", 9]], at(2)]), [{ d: "2026-12-28", v: [4, 5] }, { d: "2026-11-27", v: [3, 4] }, { d: "2026-09-25", v: [2, 3] }, { d: "2025-12-26", v: [1, 2] }]);
  assert.throws(() => days([at(1).slice(1)])); assert.throws(() => days([at(30)]));
  assert.deepEqual(thrice(at(1)), [["2026-12-28", 4], ["2026-11-27", 3], ["2025-12-26", 1]]);
  const saved = read<Curve | null>(CURVE, null)!, older = saved.snaps.map(s => ({ ...s, d: "2026-01-05" }));
  assert.equal(saved.from, "1953-04"); assert.equal(saved.two.from, "1976-06"); assert.ok(saved.gap.length >= 884 && saved.two.gap.length >= 606 && saved.rec.length >= 11);
  assert.equal(saved.snaps.length, 4); assert.ok(saved.snaps.every(s => s.v.length === saved.terms.length));
  assert.equal(keepBetter(saved, saved), saved); assert.throws(() => keepBetter(saved, { ...saved, gap: saved.gap.slice(1) })); assert.throws(() => keepBetter(saved, { ...saved, snaps: older }));
});
test("reverse test: which signs helped, by the page's own rule", () => {
  const signs = read<any>(ROOT + "data/model.json", null).signs as any[], by = (want: boolean | null) => signs.filter(s => { const [a, b] = s.oldhit != null ? [s.oldhit, s.oldmiss] : [s.hit, s.miss]; return (a == null ? null : a >= 1.5 * b) === want; }).map(s => s.id).sort();
  assert.deepEqual(by(true), ["boom", "burden", "credit", "curve", "ff", "filings", "flip", "late", "nerves", "pair", "permits"]);
  assert.deepEqual(by(false), ["claims", "core", "exports", "factory", "fsi", "gap", "hy", "part", "slo"]);
  assert.deepEqual(by(null), ["cash", "private"]);
});
test("the Refresh button: one run for everyone, the daily part once an hour, and a failed start can be tried again", async () => {
  const sql = new DatabaseSync(":memory:"), runs: any[] = [], real = globalThis.fetch, clock = Date.now;
  const prepare = (q: string): any => { let a: any[] = []; const s = { bind: (...x: any[]) => { a = x; return s; }, first: async () => sql.prepare(q).get(...a) ?? null, all: async () => ({ results: sql.prepare(q).all(...a) }), run: async () => sql.prepare(q).run(...a) }; return s; };
  const env: any = { GH_KEY: "test", DB: { prepare, batch: async (x: any[]) => { for (const s of x) await s.run(); } } };
  let now = Date.parse("2027-01-03T10:00:00Z"), code = 204;
  const press = async (origin = "https://modivodi15-png.github.io") => { const r = await alerts.fetch(new Request("https://x.test/refresh", { method: "POST", headers: { Origin: origin }, body: "{}" }), env); return { ...await r.json() as any, code: r.status }; };
  try {
    Date.now = () => now;
    globalThis.fetch = async (_: any, o: any) => { runs.push(JSON.parse(o.body)); return new Response(null, { status: code }); };
    assert.equal((await press("https://elsewhere.test")).code, 403); assert.equal(runs.length, 0);
    code = 500; assert.equal((await press()).code, 502);
    code = 204; runs.length = 0;
    const two = await Promise.all([press(), press()]);
    assert.deepEqual(runs, [{ ref: "main", inputs: { again: "true" } }]); assert.deepEqual(two.map(x => x.joined).sort(), [false, true]); assert.ok(two.every(x => x.at === "2027-01-03T10:00:00.000Z"));
    now += 2 * 60_000; await alerts.scheduled({ scheduledTime: Date.parse("2027-01-03T10:02:00Z") }, env);
    assert.deepEqual(await press(), { code: 200, at: "2027-01-03T10:00:00.000Z", full: true, joined: true }); assert.equal(runs.length, 1);
    now += 4 * 60_000; assert.equal((await press()).full, false); assert.deepEqual(runs[1], { ref: "main" });
    now += 60 * 60_000; assert.equal((await press()).full, true); assert.equal(runs.length, 3);
    sql.prepare("UPDATE state SET v=? WHERE k='asked'").run(JSON.stringify("2027-01-03T12:10:00.000Z"));
    const timer = async (t: string) => { runs.length = 0; await alerts.scheduled({ scheduledTime: Date.parse(t) }, env); return runs.filter(x => x.ref).length; };
    globalThis.fetch = async (u: any, o: any) => { if (!String(u).includes("api.github.com")) return new Response("", { status: 404 }); runs.push(JSON.parse(o.body)); return new Response(null, { status: 204 }); };
    assert.equal(await timer("2027-01-03T12:12:00Z"), 0); assert.equal(await timer("2027-01-03T12:42:00Z"), 1);
    delete env.GH_KEY; assert.equal((await press()).code, 503);
  } finally { globalThis.fetch = real; Date.now = clock; }
});
