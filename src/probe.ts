import { sheets } from "./xlsx.ts";
const H = { "User-Agent": "Mozilla/5.0 (compatible; Dollarloop/2.0; +https://dollarloop.pages.dev)" };
const J = async (u: string) => { const r = await fetch(u, { headers: H }); if (!r.ok) throw new Error(u + " " + r.status + " " + (await r.text()).slice(0, 200)); return r.json() as any; };
const go = async (n: string, f: () => Promise<void>) => { console.log("=== " + n); try { await f(); } catch (e) { console.log("FAILED", String(e).slice(0, 600)); } };
await go("tpu page", async () => {
  const h = await (await fetch("https://www.matteoiacoviello.com/tpu.htm", { headers: H })).text();
  console.log([...h.matchAll(/href="([^"]*\.(?:xlsx?|csv|dta)[^"]*)"/gi)].map(x => x[1]).join("\n"));
  for (const f of new Set([...h.matchAll(/href="([^"]*\.xlsx?)"/gi)].map(x => x[1]!))) {
    const r = await fetch(new URL(f, "https://www.matteoiacoviello.com/tpu.htm"), { headers: H }), b = Buffer.from(await r.arrayBuffer());
    console.log(f, r.status, b.length, b.subarray(0, 4).toString("hex"));
    if (b.subarray(0, 2).toString() !== "PK") continue;
    for (const s of sheets(b)) console.log(" sheet", s.length, JSON.stringify(s.slice(0, 2)), JSON.stringify(s.slice(-32)));
  }
});
await go("tgap", async () => {
  const base = "https://api.fiscaldata.treasury.gov/services/api/fiscal_service/v1/debt/mspd/mspd_table_3_market?";
  for (const day of ["2026-10-31", "2026-11-30"]) {
    const x = (await J(`${base}filter=record_date:eq:${day}&page[size]=10000`)).data as any[];
    if (day === "2026-10-31") console.log(JSON.stringify(x[0]), JSON.stringify(x.at(-30)));
    const end = `2027${day.slice(4)}`, near = x.filter(r => /^\d{4}/.test(r.maturity_date) && r.maturity_date <= end && Number(r.outstanding_amt) > 0);
    const by: Record<string, number[]> = {};
    for (const r of near) for (const k of [r.security_class1_desc, "ALL"]) { const a = by[k] ??= [0, 0, 0], w = Number(r.outstanding_amt), i = Number(r.interest_rate_pct), y = Number(r.yield_pct); a[0]! += w; a[1]! += w * (Number.isFinite(i) && i ? i : y || 0); a[2]! += w * (y || 0); }
    console.log(day, near.length, JSON.stringify(Object.fromEntries(Object.entries(by).map(([k, a]) => [k, [Math.round(a[0]!), a[1]! / a[0]!, a[2]! / a[0]!]]))));
  }
});
await go("sec", async () => {
  const C: [string, string, string][] = [["AMZN", "0001018724", "PaymentsToAcquireProductiveAssets"], ["GOOGL", "0001652044", "PaymentsToAcquirePropertyPlantAndEquipment"], ["META", "0001326801", "PaymentsToAcquirePropertyPlantAndEquipment"], ["MSFT", "0000789019", "PaymentsToAcquirePropertyPlantAndEquipment"], ["ORCL", "0001341439", "PaymentsToAcquirePropertyPlantAndEquipment"]];
  for (const [n, c, cap] of C) for (const t of [cap, "NetCashProvidedByUsedInOperatingActivities"]) {
    try { const d = await J(`https://data.sec.gov/api/xbrl/companyconcept/CIK${c}/us-gaap/${t}.json`); console.log(n, t, JSON.stringify(d.units.USD.filter((r: any) => r.end >= "2026-05-01").map((r: any) => [r.start, r.end, r.val / 1e9, r.form, r.filed]))); } catch (e) { console.log(n, t, String(e).slice(0, 300)); }
    await new Promise(r => setTimeout(r, 250));
  }
});
