/** Yearly growth for every country from the United Nations' national accounts. It fills years the IMF leaves out, such as Cuba and North Korea. */
import { BY_UN } from "./codes.ts";
import { getBytes } from "./net.ts";
import { need } from "./util.ts";
import { sheets } from "./xlsx.ts";

const FILE = "https://unstats.un.org/unsd/amaapi/api/file/16";
export function parseGrowth(all: Record<string, string>[][]): Record<string, string>[] {
  const rows = need(all.find(s => s.some(r => r.A === "CountryID")), "the UN growth table"), top = rows.findIndex(r => r.A === "CountryID");
  const years = Object.entries(rows[top]!).filter(([, v]) => /^(19|20)\d\d$/.test(v)), out: Record<string, string>[] = [];
  for (const r of rows.slice(top + 1)) {
    const id = BY_UN[(r.A ?? "").padStart(3, "0")];
    if (id && r.C === "Gross Domestic Product (GDP)") for (const [col, year] of years) if (r[col]) out.push({ iso3: id, year, growth: r[col]! });
  }
  if (new Set(out.map(r => r.iso3)).size < 150) throw new Error("the UN growth table has too few countries");
  return out;
}
export const unGrowth = async (): Promise<Record<string, string>[]> => parseGrowth(sheets(await getBytes(FILE)));
