/** Fetching: https only, only from these hosts, also after a redirect. */
const HOSTS = new Set(["api.stlouisfed.org", "fred.stlouisfed.org", "api.frankfurter.dev", "raw.githubusercontent.com", "markets.newyorkfed.org", "api.bls.gov", "www.bls.gov",
  "api.coinbase.com", "api.exchange.coinbase.com", "www.federalreserve.gov", "www.ecb.europa.eu", "feeds.bbci.co.uk", "www.aljazeera.com", "www.theguardian.com", "www.cnbc.com",
  "economictimes.indiatimes.com", "archives.nseindia.com", "api.fiscaldata.treasury.gov", "apps.bea.gov", "www.clevelandfed.org", "data.sec.gov", "www.matteoiacoviello.com",
  "data.bis.org", "unstats.un.org", "stat.unido.org", "sdmx.oecd.org", "service.moea.gov.tw", "bank.gov.ua", "cpx.cbc.gov.tw", "api.db.nomics.world", "ucdp.uu.se", "api.worldbank.org"]);
const LARGE = new Set(["data.bis.org", "service.moea.gov.tw", "bank.gov.ua", "ucdp.uu.se"]);   // big files on slow servers get more time

export function allowed(url: string): URL {
  const u = new URL(url);
  if (u.protocol !== "https:" || !HOSTS.has(u.hostname) || u.port || u.username) throw new Error("address not allowed");
  return u;
}

export class HttpError extends Error { status: number; short: string; constructor(status: number) { super("HTTP " + status); this.status = status; this.short = "HTTP " + status; } }

export type Getter = (url: string, most?: number, accept?: string) => Promise<string>;
async function bytes(url: string, most = 40_000_000, accept = "*/*"): Promise<Buffer> {
  let at = allowed(url);
  for (let hop = 0; hop < 5; hop++) {
    const r = await fetch(at, { redirect: "manual", signal: AbortSignal.timeout(LARGE.has(at.hostname) ? 100_000 : 25_000), headers: { "User-Agent": "Mozilla/5.0 (compatible; Dollarloop/2.0; +https://dollarloop.pages.dev)", Accept: accept } });
    if (r.status >= 300 && r.status < 400) {
      const to = allowed(new URL(r.headers.get("location") ?? "", at).href);
      await r.body?.cancel();
      if (to.hostname !== at.hostname && at.searchParams.has("api_key")) throw new Error("address not allowed");   // a key never follows a redirect elsewhere
      at = to; continue;
    }
    if (!r.ok) { await r.body?.cancel(); throw new HttpError(r.status); }
    const parts: Uint8Array[] = []; let size = 0;
    for await (const chunk of (r.body ?? []) as unknown as AsyncIterable<Uint8Array>) { size += chunk.length; if (size > most) throw new Error("file too large"); parts.push(chunk); }
    return Buffer.concat(parts);
  }
  throw new Error("too many redirects");
}
const direct: Getter = async (url, most, accept) => (await bytes(url, most, accept)).toString("utf8");
/** A file that isn't text, such as a spreadsheet. */
export const getBytes = (url: string): Promise<Buffer> => bytes(url, 10_000_000);
let getter: Getter = direct;
/** Tests replace the network with files. */
export const useGetter = (g: Getter | null): void => { getter = g ?? direct; };
export const get: Getter = (url, most, accept) => { allowed(url); return getter(url, most, accept); };
export const getJson = async (url: string): Promise<any> => JSON.parse(await get(url));

/** Reads CSV, including quoted cells, into one object for each row. */
export function csv(text: string): Record<string, string>[] {
  const rows: string[][] = []; let row: string[] = [], cell = "", quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i]!;
    if (quoted) { if (c === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else quoted = false; } else cell += c; }
    else if (c === '"') quoted = true;
    else if (c === ",") { row.push(cell); cell = ""; }
    else if (c === "\n") { row.push(cell); rows.push(row); row = []; cell = ""; }
    else if (c !== "\r") cell += c;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  const head = (rows.shift() ?? []).map(h => h.replace(/^\ufeff/, "").trim());
  return rows.filter(r => r.length > 1).map(r => Object.fromEntries(head.map((h, i) => [h, r[i] ?? ""])));
}
const files = new Map<string, Promise<Record<string, string>[]>>();   // one download serves every figure that needs the file
export function table(repo: string, name: string): Promise<Record<string, string>[]> {
  const url = `https://raw.githubusercontent.com/datasets/${repo}/main/data/${name}.csv`;
  let f = files.get(url);
  if (!f) { f = get(url).then(csv); f.catch(() => files.delete(url)); files.set(url, f); }
  return f;
}
