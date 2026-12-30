import { table } from "./net.ts";
const H = { "User-Agent": "Mozilla/5.0 (compatible; Dollarloop/2.0; +https://dollarloop.pages.dev)" };
const curve = await table("us-treasury-yield-curve", "us-treasury-yield-curve");
console.log("=== tgap");
const base = "https://api.fiscaldata.treasury.gov/services/api/fiscal_service/v1/debt/mspd/mspd_table_3_market?";
for (const day of ["2026-08-31", "2026-09-30", "2026-10-31", "2026-11-30"]) {
  const x = ((await (await fetch(`${base}filter=record_date:eq:${day}&page[size]=10000`, { headers: H })).json()) as any).data as any[];
  const end = new Date(Date.parse(day) + 365 * 864e5).toISOString().slice(0, 10), near = x.filter(r => /^\d{4}/.test(r.maturity_date) && r.maturity_date <= end && Number(r.outstanding_amt) > 0);
  if (day === "2026-10-31") console.log(JSON.stringify([...new Set(near.map(r => r.security_class1_desc))]), JSON.stringify(near.find(r => /Float/.test(r.security_class1_desc))), JSON.stringify(near.find(r => /Bill/.test(r.security_class1_desc))));
  for (const cd of [day, "2026-11-13", "2026-12-28"]) {
    const c = curve.filter(r => r.date! <= cd && r["3mo"]).at(-1)!, pts = ([["1mo", 1], ["2mo", 2], ["3mo", 3], ["4mo", 4], ["6mo", 6], ["1yr", 12]] as const).filter(([k]) => c[k]).map(([k, n]) => [n, Number(c[k])] as const);
    const at = (mo: number) => { if (mo <= pts[0]![0]) return pts[0]![1]; for (let i = 1; i < pts.length; i++) if (mo <= pts[i]![0]) { const [a, p] = pts[i - 1]!, [b, q] = pts[i]!; return p + (q - p) * (mo - a) / (b - a); } return pts.at(-1)![1]; };
    let w = 0, old = 0, now = 0, w2 = 0, o2 = 0, n2 = 0;
    for (const r of near) {
      const a = Number(r.outstanding_amt), k = r.security_class1_desc, tips = /Inflation/.test(k), y = at((Date.parse(r.maturity_date) - Date.parse(day)) / 864e5 / 30.4375);
      const carry = /Bill/.test(k) ? Number(r.yield_pct) : /Float/.test(k) ? Number(c["3mo"]) + (Number(r.interest_rate_pct) || Number(r.yield_pct)) : Number(r.interest_rate_pct);
      w += a; old += a * carry; now += a * (tips ? 1.5 : y); if (!tips) { w2 += a; o2 += a * carry; n2 += a * y; }
    }
    console.log(day, "curve", c.date, "with TIPS", (old / w).toFixed(3), (now / w).toFixed(3), ((now - old) / w).toFixed(3), "| without", (o2 / w2).toFixed(3), (n2 / w2).toFixed(3), ((n2 - o2) / w2).toFixed(3), JSON.stringify(pts));
  }
}
