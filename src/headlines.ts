/** Live headlines: title, source and link only. */
import { get } from "./net.ts";
import { URL_OK } from "./check.ts";
import { clean, pool, stamp, why } from "./util.ts";
import type { Headline } from "./types.ts";

export const FEEDS: Record<string, string> = {
  "Federal Reserve": "https://www.federalreserve.gov/feeds/press_all.xml",
  "ECB": "https://www.ecb.europa.eu/rss/press.html",
  "BBC Business": "https://feeds.bbci.co.uk/news/business/rss.xml",
  "BBC World": "https://feeds.bbci.co.uk/news/world/rss.xml",
  "Al Jazeera": "https://www.aljazeera.com/xml/rss/all.xml",
  "The Guardian": "https://www.theguardian.com/uk/business/rss",
  "CNBC": "https://www.cnbc.com/id/100003114/device/rss/rss.html",
  "Economic Times": "https://economictimes.indiatimes.com/markets/rssfeeds/1977021501.cms",
};
const LINKS: Record<string, string> = {
  "Federal Reserve": "federalreserve.gov",
  "ECB": "europa.eu",
  "BBC Business": "bbc.co.uk bbc.com",
  "BBC World": "bbc.co.uk bbc.com",
  "Al Jazeera": "aljazeera.com",
  "The Guardian": "theguardian.com",
  "CNBC": "cnbc.com",
  "Economic Times": "indiatimes.com",
};
const WORDS: [string, RegExp][] = [
  ["geo", /tariff|trade (war|deal|talks)|sanction|air ?strikes?|missile|military|hormuz|blockade|ceasefire|troops|invasion/i],
  ["bank", /\bbank(s|ing)? (fail|collapse|run|rescue|losses)|discount window|\bfdic\b|repo (market|facility)/i],
  ["aidebt", /data cent(re|er)|nvidia|openai|hyperscaler|\bai (chip|spending|boom|bubble|stocks|firms?)/i],
  ["refi", /refinanc|default(s|ed)?\b|bankrupt|private credit|bond yields|treasury (yields|auction)|\bimf\b/i],
  ["auct", /treasury (auction|sale)|bond auction|treasur(y|ies) (yield|demand)/i],
  ["lev", /margin debt|hedge fund|short[- ]sell|\byen\b|carry trade/i],
  ["mkt", /stock market|wall street|shares (fall|slump|plunge|rise|surge)|interest rates?|rate (hike|rise|cut)|federal open market|inflation|layoffs|job cuts|recession/i],
  ["demand", /\bexports?\b|factory|manufactur|oil (price|demand)|copper|china'?s economy|\bgdp\b/i],
];

/** A headline may only link to its own publisher. */
export function goodLink(src: string, link: string): boolean {
  if (!URL_OK.test(link)) return false;
  const host = new URL(link).hostname;
  return (LINKS[src] ?? "").split(" ").some(d => d && (host === d || host.endsWith("." + d)));
}
const NAMED: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };
const code = (n: number): string => n > 31 && n < 0x110000 && !(n >= 0xd800 && n < 0xe000) ? String.fromCodePoint(n) : " ";
/** The text of one tag inside an item, plain or CDATA. */
function inside(item: string, tag: string): string {
  const raw = new RegExp(`<${tag}(?:\\s[^>]*)?>([\\s\\S]*?)</${tag}>`).exec(item)?.[1] ?? "", cd = /^\s*<!\[CDATA\[([\s\S]*?)\]\]>\s*$/.exec(raw);
  return cd ? cd[1]! : raw.replace(/&(?:#(\d+)|#x([0-9a-f]+)|(\w+));/gi, (all, dec, hex, name) => dec ? code(+dec) : hex ? code(parseInt(hex, 16)) : NAMED[name] ?? all);
}
export function parseFeed(src: string, x: string): Headline[] {
  if (/<!DOCTYPE/i.test(x.slice(0, 2000)) || /<!ENTITY/i.test(x)) throw new Error("unsafe feed");
  const items = x.match(/<item[\s>][\s\S]*?<\/item>/g);
  if (!items && !/<channel[\s>]/.test(x)) throw new Error("not a feed");
  return (items ?? []).flatMap(it => {
    const title = clean(inside(it, "title"), 160), url = clean(inside(it, "link"), 400).replace("http://", "https://").split("?")[0]!.split("#")[0]!;   // no tracking codes
    const tag = WORDS.find(([, w]) => w.test(title))?.[0], t = Date.parse(inside(it, "pubDate").trim());
    return tag && goodLink(src, url) && !Number.isNaN(t) ? [{ title, url, src, tag, at: stamp(t) }] : [];
  });
}
/** The last three days. If one publisher doesn't answer, its earlier headlines stay until they are too old. */
export async function headlines(errs: string[], before: Headline[]): Promise<Headline[]> {
  const found = (await pool(Object.keys(FEEDS), 4, async src => {
    try { return parseFeed(src, await get(FEEDS[src]!, 3_000_000)); }
    catch (e) { errs.push(`${src} headlines: ${why(e)}`); return before.filter(h => h.src === src); }
  })).flat();
  const lo = stamp(Date.now() - 3 * 864e5), hi = stamp(Date.now() + 9e5), seen = new Set<string>(), out: Headline[] = [];
  for (const h of found.sort((a, b) => a.at < b.at ? 1 : a.at > b.at ? -1 : 0)) {
    const key = h.title.toLowerCase().replace(/[^\p{L}\p{N}_]+/gu, " ").trim();
    if (h.at < lo || h.at > hi || seen.has(key) || seen.has(h.url)) continue;
    seen.add(key).add(h.url); out.push(h);
  }
  return out.slice(0, 40);
}
