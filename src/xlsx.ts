/** Reads the rows of an Excel file without any package. An .xlsx is a zip of XML files. */
import { inflateRawSync } from "node:zlib";

export function unzip(b: Buffer, most = 80_000_000): Map<string, () => string> {
  let end = b.length - 22;
  while (end >= 0 && b.readUInt32LE(end) !== 0x06054b50) end--;
  if (end < 0) throw new Error("not a zip file");
  const out = new Map<string, () => string>();
  for (let i = 0, at = b.readUInt32LE(end + 16), n = b.readUInt16LE(end + 10); i < n; i++) {
    if (b.readUInt32LE(at) !== 0x02014b50) throw new Error("damaged zip file");
    const way = b.readUInt16LE(at + 10), size = b.readUInt32LE(at + 20), name = b.readUInt16LE(at + 28), start = b.readUInt32LE(at + 42);
    out.set(b.toString("utf8", at + 46, at + 46 + name), () => {
      const from = start + 30 + b.readUInt16LE(start + 26) + b.readUInt16LE(start + 28), raw = b.subarray(from, from + size);
      return (way === 0 ? raw : inflateRawSync(raw, { maxOutputLength: most })).toString("utf8");
    });
    at += 46 + name + b.readUInt16LE(at + 30) + b.readUInt16LE(at + 32);
  }
  return out;
}
const plain = (s: string): string => s.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, "&");
const texts = (s: string): string => plain([...s.matchAll(/<t(?:\s[^>]*)?>([^<]*)<\/t>/g)].map(x => x[1]).join(""));

/** Every sheet, as rows of cells keyed by column letter. */
export function sheets(b: Buffer): Record<string, string>[][] {
  const z = unzip(b), shared = [...(z.get("xl/sharedStrings.xml")?.() ?? "").matchAll(/<si>(.*?)<\/si>/gs)].map(x => texts(x[1]!));
  return [...z.keys()].filter(k => /^xl\/worksheets\/sheet\d+\.xml$/.test(k)).sort().map(k => [...z.get(k)!().matchAll(/<row[\s>].*?<\/row>/gs)].map(row => {
    const cells: Record<string, string> = {};
    for (const [, head, body] of row[0].matchAll(/<c\s([^>]*[^/>])>(.*?)<\/c>/gs)) {
      const col = /r="([A-Z]+)\d+"/.exec(head!)?.[1], kind = /t="(\w+)"/.exec(head!)?.[1], v = /<v>([^<]*)<\/v>/.exec(body!)?.[1];
      if (col) cells[col] = kind === "s" ? shared[Number(v)] ?? "" : kind === "inlineStr" ? texts(body!) : plain(v ?? "");
    }
    return cells;
  }));
}
/** Excel counts days from the end of 1899. */
export const excelDay = (v: string): string => new Date(Math.round((Number(v) - 25569) * 864e5)).toISOString().slice(0, 10);
