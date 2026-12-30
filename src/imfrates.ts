/** Past central bank rates from the IMF's International Financial Statistics, through DBnomics, which republishes them under the IMF's terms.
    DBnomics stopped updating this dataset in August 2025, so it is fetched by hand with `npm run imf-rates`, not on every daily run, and serves only past years:
    a place's rate is taken from here only where no other source has any figure for it. Saved as data/imf-rates.json: place, then year, then the December rate. */
import { BY_TWO } from "./codes.ts";
import { getJson } from "./net.ts";
import { read, ROOT, write } from "./util.ts";

export const IMF_RATES = ROOT + "data/imf-rates.json", IMF_LINK = "https://db.nomics.world/IMF/IFS";
const API = "https://api.db.nomics.world/v22/series/IMF/IFS/M..FPOLM_PA?observations=1&limit=1000";
/** Singapore steers its currency, not a rate, and Bangladesh's series is another instrument than its policy rate. */
const SKIP = new Set(["SGP", "BGD"]);
export type ImfRates = Record<string, Record<string, number>>;

/** December figures for each place, from DBnomics' reply. */
export function parseImf(reply: { series?: { docs?: { dimensions?: { REF_AREA?: string }; period?: string[]; value?: unknown[] }[] } }): ImfRates {
  const out: ImfRates = {};
  for (const s of reply?.series?.docs ?? []) {
    const id = BY_TWO[s.dimensions?.REF_AREA ?? ""];
    if (!id || SKIP.has(id)) continue;
    (s.period ?? []).forEach((p, i) => {
      const v = s.value?.[i];
      if (/^\d{4}-12$/.test(p) && typeof v === "number" && Number.isFinite(v) && v >= 0 && v < 200) (out[id] ??= {})[p.slice(0, 4)] = v;
    });
  }
  return out;
}
export const imfRates = (): ImfRates => read<ImfRates>(IMF_RATES, {});

if (process.argv[1]?.replace(/\\/g, "/").endsWith("src/imfrates.ts")) {   // run by hand, not when imported
  const got = parseImf(await getJson(API)), was = imfRates();
  if (Object.keys(got).length < Object.keys(was).length * .9 || Object.keys(got).length < 50) throw new Error("too few places: the saved file stays");
  write(IMF_RATES, got);
  console.log(`Saved December rates for ${Object.keys(got).length} places.`);
}
