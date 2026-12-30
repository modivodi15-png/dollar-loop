import assert from "node:assert/strict";
import { test } from "node:test";
import { claimsDays, fillResults, fixed, merge, parseBea, parseBls, parseNowcast, periodStart, prune, type Schedule } from "../src/calendar.ts";
import { apply } from "../src/add.ts";
import { check } from "../src/check.ts";
import { due } from "../src/due.ts";
import { goodLink, parseFeed } from "../src/headlines.ts";
import { noteChanges, payload, vet } from "../src/live.ts";
import { allowed, csv } from "../src/net.ts";
import { addDays, ago, MODEL, monthEnd, read, ROOT, today, zoned } from "../src/util.ts";
import { tidy } from "../src/world.ts";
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
