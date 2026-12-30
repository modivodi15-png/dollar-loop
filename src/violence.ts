/** Deaths in armed conflict over the latest 12 months, for the map's "Deadly conflict" flag. From the Uppsala Conflict Data Program's candidate events (CC BY 4.0), which come out monthly and are provisional.
    They cover wars, fighting between armed groups, and attacks on civilians, and count people where they died. Ordinary crime is left out.
    The big files are only fetched when the downloads page lists a newer month. A source that fails keeps last time's figures. */
import { PLACES } from "./codes.ts";
import { csv, get, getJson } from "./net.ts";
import { need, read, ROOT, round, stamp, write } from "./util.ts";

export const VIOLENCE = ROOT + "data/violence.json";
const PAGE = "https://ucdp.uu.se/downloads/", FILE = PAGE + "candidateged/GEDEvent_v", PEOPLE = "https://api.worldbank.org/v2/country/all/indicator/SP.POP.TOTL?format=json&mrnev=1&per_page=400";
/** dead: country to deaths and deaths per million people. Only places with deaths are listed. none: places UCDP doesn't count on their own. */
export interface Violence { at: string; from: string; to: string; dead: Record<string, [number, number]>; none: string[]; link: string }

/** UCDP's country numbers. */
const NUMBERS = "USA2 CAN20 BHS31 CUB40 HTI41 DOM42 JAM51 TTO52 BRB53 DMA54 GRD55 LCA56 VCT57 ATG58 KNA60 MEX70 BLZ80 GTM90 HND91 SLV92 NIC93 CRI94 PAN95 COL100 VEN101 GUY110 SUR115 ECU130 PER135 BRA140 BOL145 PRY150 CHL155 ARG160 URY165 " +
  "GBR200 IRL205 NLD210 BEL211 LUX212 FRA220 LIE223 CHE225 ESP230 AND232 PRT235 DEU260 POL290 AUT305 HUN310 CZE316 SVK317 ITA325 SMR331 MLT338 ALB339 MNE341 MKD343 HRV344 SRB345 BIH346 UVK347 SVN349 GRC350 CYP352 BGR355 MDA359 ROU360 RUS365 EST366 LVA367 LTU368 UKR369 BLR370 ARM371 GEO372 AZE373 FIN375 SWE380 NOR385 DNK390 ISL395 " +
  "CPV402 STP403 GNB404 GNQ411 GMB420 MLI432 SEN433 BEN434 MRT435 NER436 CIV437 GIN438 BFA439 LBR450 SLE451 GHA452 TGO461 CMR471 NGA475 GAB481 CAF482 TCD483 COG484 COD490 UGA500 KEN501 TZA510 BDI516 RWA517 SOM520 DJI522 ETH530 ERI531 AGO540 MOZ541 ZMB551 ZWE552 MWI553 ZAF560 NAM565 LSO570 BWA571 SWZ572 MDG580 COM581 MUS590 SYC591 " +
  "MAR600 DZA615 TUN616 LBY620 SDN625 SSD626 IRN630 TUR640 IRQ645 EGY651 SYR652 LBN660 JOR663 ISR666 SAU670 YEM678 KWT690 BHR692 QAT694 ARE696 OMN698 AFG700 TKM701 TJK702 KGZ703 UZB704 KAZ705 CHN710 MNG712 TWN713 PRK731 KOR732 JPN740 IND750 BTN760 PAK770 BGD771 MMR775 LKA780 MDV781 NPL790 THA800 KHM811 LAO812 VNM816 MYS820 SGP830 BRN835 PHL840 IDN850 TLS860 " +
  "AUS900 PNG910 NZL920 VUT935 SLB940 FJI950 KIR970 NRU971 TON972 TUV973 MHL983 PLW986 FSM987 WSM990";
const BY_NUMBER: Record<string, string> = Object.fromEntries(NUMBERS.split(" ").map(x => [x.slice(3), x.slice(0, 3)]));
/** Places on the map that UCDP counts inside another country. Gaza and the West Bank are filed under Israel, but each event names them, so they are split off. */
export const uncounted = (): string[] => { const has = new Set([...Object.values(BY_NUMBER), "PSE", "WBG"]); return PLACES.map(p => p.id).filter(id => !has.has(id)); };
const EXTRA_PEOPLE: Record<string, number> = { TWN: 23_300_000 };   // not in the World Bank's list. Taiwan's own count, 2025

const add = (month: string, n: number): string => { const d = new Date(month + "-15T00:00:00Z"); d.setUTCMonth(d.getUTCMonth() + n); return d.toISOString().slice(0, 7); };
/** The newest month on the downloads page, and the files that cover the 12 months up to it: the longest file of each year, then the single months after it. */
export function plan(page: string): { to: string; files: string[] } {
  const single = new Set<string>(), long = new Set<string>();
  for (const [, y, m] of page.matchAll(/GEDEvent_v(\d\d)_0_(\d{1,2})\.csv/gi)) if (+m! >= 1 && +m! <= 12) single.add(`20${y}-${m!.padStart(2, "0")}`);
  for (const [, y, z, m] of page.matchAll(/GEDEvent_v(\d\d)_01_(\d\d)_(\d\d)\.csv/gi)) if (y === z && +m! >= 1 && +m! <= 12) long.add(`20${y}-${m}`);
  const to = need([...single, ...long].sort().at(-1), "a candidate file"), year = to.slice(0, 4), whole = [...long].filter(x => x.startsWith(year)).sort().at(-1), yy = year.slice(2), before = String(+yy - 1).padStart(2, "0"), files: string[] = [];
  if (!to.endsWith("-12")) files.push(`${before}_01_${before}_12`);
  if (whole) files.push(`${yy}_01_${yy}_${whole.slice(5)}`);
  for (let m = whole ? +whole.slice(5) + 1 : 1; m <= +to.slice(5); m++) files.push(`${yy}_0_${m}`);
  return { to, files };
}
/** Adds up deaths by country for events that ended in the 12 months. An event can be in two files: the later file wins. */
export function count(files: string[], to: string): Record<string, number> {
  const from = add(to, -11), seen = new Map<string, [string, number]>(), lost = new Set<string>();
  for (const text of files) {
    const rows = csv(text);
    if (!rows[0] || !["id", "country_id", "adm_1", "date_end", "best"].every(k => k in rows[0]!)) throw new Error("the UCDP file has changed");
    for (const r of rows) {
      const month = r.date_end!.slice(0, 7), n = Number(r.best);
      if (!r.id || !/^\d{4}-\d\d$/.test(month) || !Number.isInteger(n) || n < 0) throw new Error("the UCDP file has changed");
      seen.delete(r.id);
      if (month < from || month > to) continue;
      const id = r.country_id === "666" && /^(gaza|west bank)/i.test(r.adm_1!) ? "WBG" : BY_NUMBER[r.country_id!];
      if (id) seen.set(r.id, [id, n]); else if (n) lost.add(r.country_id!);
    }
  }
  if (lost.size) throw new Error("unknown UCDP country " + [...lost].join(", "));
  const out: Record<string, number> = {};
  for (const [id, n] of seen.values()) if (n) out[id] = (out[id] ?? 0) + n;
  return out;
}
/** Latest population for each place, from the World Bank. */
export function parsePeople(x: any): Record<string, number> {
  const out: Record<string, number> = { ...EXTRA_PEOPLE }, ids = new Set(PLACES.map(p => p.id)), other: Record<string, string> = { XKX: "UVK", PSE: "WBG" };
  for (const r of Array.isArray(x?.[1]) ? x[1] : []) { const id = other[r?.countryiso3code] ?? r?.countryiso3code; if (ids.has(id) && Number(r.value) > 0) out[id] = Number(r.value); }
  if (Object.keys(out).length < 180) throw new Error("too few populations");
  return out;
}
export function rates(deaths: Record<string, number>, people: Record<string, number>): Violence["dead"] {
  return Object.fromEntries(Object.entries(deaths).sort(([a], [b]) => a < b ? -1 : 1).map(([id, n]) => [id, [n, round(n / need(people[id], "population of " + id) * 1e6, 1)]]));
}

export async function updateViolence(errs: string[], again = false): Promise<Violence> {
  const was = read<Violence>(VIOLENCE, { at: "", from: "", to: "", dead: {}, none: [], link: PAGE });
  try {
    const { to, files } = plan(await get(PAGE));
    if (to <= was.to && !again) return was;
    const people = parsePeople(await getJson(PEOPLE)), texts: string[] = [];
    for (const f of files) texts.push(await get(`${FILE}${f}.csv`));   // one at a time: the server is slow
    const dead = rates(count(texts, to), people), n = Object.keys(dead).length;
    if (n < 30 || n < Object.keys(was.dead).length * .6) throw new Error(`only ${n} countries`);
    const out: Violence = { at: stamp(), from: add(to, -11), to, dead, none: uncounted(), link: PAGE };
    write(VIOLENCE, out, 1);
    return out;
  } catch (e) { errs.push(`map, UCDP conflict deaths: ${e instanceof Error ? e.message.slice(0, 80).replace(/https?:\S+/g, "") : "error"}, kept the last figures`); return was; }
}
/** The flag's limits. The page has the same ones in public/app.js. */
export const deadly = (x?: [number, number]): boolean => !!x && x[0] >= 25 && x[1] >= 5;
export const violenceNote = (v: Violence): string => `Deadly conflict: ${Object.values(v.dead).filter(deadly).length} countries flagged, ${Object.keys(v.dead).length} with deaths, ${v.from} to ${v.to}.`;

if (process.argv[1]?.endsWith("violence.ts")) { const errs: string[] = [], v = await updateViolence(errs, process.argv.includes("--again")); console.log(violenceNote(v), errs.join("; ")); }
