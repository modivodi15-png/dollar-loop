/** Saves looked-up figures from a file: node src/add.ts found.json. Everything passes the same checks as the rest, or nothing is saved.
    The file: { parts: [{id, value, day, means?, src?, url?}], rows: {calendar: [...], events: [...]}, remove: {calendar: [ids]}, looked: [ids] } */
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { partRows } from "./check.ts";
import { LOOKED } from "./due.ts";
import { stopIfBad } from "./live.ts";
import { FIGURES } from "./sources.ts";
import { MODEL, number, read, soon, str, today, write } from "./util.ts";
import type { Model, Row, Value } from "./types.ts";

interface Part { id: string; value: number; day: string; means?: string; src?: string; url?: string }
export interface Found { parts?: Part[]; rows?: Record<string, Record<string, Value | null>[]>; remove?: Record<string, string[]>; looked?: string[] }
/** Collections that may change here. New ones may be added to a log, but a line already in it stays. */
const OPEN = ["calendar", "politics", "failures", "countries", "watch"], LOG = ["events", "ratings", "evidence"];

export function setPart(m: Model, x: Part): string {
  const r = Object.hasOwn(partRows(m), x.id) ? partRows(m)[x.id] : undefined;
  if (!r) throw new Error(`there is no index part called "${x.id}"`);
  if (Object.hasOwn(FIGURES, x.id)) throw new Error(`${x.id} updates by itself`);
  if (!number(x.value)) throw new Error(`${x.id}: the value should be a plain number, such as 5.6`);
  if (!soon(x.day) || x.day > today()) throw new Error(`${x.id}: the date should be a past day, such as 2026-12-31`);
  if (x.day < str(r.asof)) throw new Error(`${x.id}: the figure already there is newer (${r.asof})`);
  const lo = Math.min(Number(r.lo), Number(r.hi)), hi = Math.max(Number(r.lo), Number(r.hi)), from = Number(r.now);
  if (x.value < Math.min(lo - 2 * (hi - lo), from) || x.value > Math.max(hi + 2 * (hi - lo), from)) throw new Error(`${x.id}: ${x.value} is far outside the usual ${lo} to ${hi}`);
  r.now = x.value; r.asof = x.day;
  if (x.means) r.means = x.means;
  if (Math.abs(x.value - from) >= (hi - lo) * .02) {
    const id = `${x.day}-${x.id.replace("/", "-")}`;
    m.events = [...(m.events ?? []).filter(e => e.id !== id), { id, date: x.day, kind: "data", title: `${r.name}: ${str(r.pre)}${from} to ${str(r.pre)}${x.value}${str(r.unit)}`, note: "Updated from a published figure.", ...(x.src && x.url ? { src: x.src, url: x.url } : {}), moves: [{ p: x.id, from, to: x.value }] }];
  }
  return `${r.name}: ${from} to ${x.value}, as of ${x.day}`;
}
export function apply(m: Model, f: Found): string[] {
  const said: string[] = [];
  for (const k of Object.keys(f)) if (!["parts", "rows", "remove", "looked"].includes(k)) throw new Error(`unknown field ${k}`);
  for (const x of f.parts ?? []) said.push(setPart(m, x));
  for (const [c, rows] of Object.entries(f.rows ?? {})) {
    if (![...OPEN, ...LOG].includes(c)) throw new Error(`${c} can't be changed here`);
    const list = m[c] ??= [];
    for (const x of rows) {
      const old = list.find(r => r.id === x.id);
      if (old && LOG.includes(c)) throw new Error(`${c}/${x.id} is already there`);
      if (!old && c === "watch") throw new Error(`there is no signal called ${x.id}`);
      if (old && c === "calendar" && number(old.act) && number(x.exp) && x.exp !== old.exp) throw new Error(`${x.id}: a forecast can't change after the result`);
      const row: Row = old ?? {};
      for (const [k, v] of Object.entries(x)) if (v === null) delete row[k]; else row[k] = v;
      if (!old) list.push(row);
    }
    said.push(`${c}: ${rows.length}`);
  }
  for (const [c, ids] of Object.entries(f.remove ?? {})) {
    if (c !== "calendar" || ids.length > 20) throw new Error("only calendar rows can be removed, 20 at most");
    m.calendar = m.calendar!.filter(r => !ids.includes(str(r.id)));
  }
  return said;
}
if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  try {
    const f = JSON.parse(readFileSync(process.argv[2] ?? "", "utf8")) as Found, m = read<Model>(MODEL, {}), looked = read<Record<string, string>>(LOOKED, {});
    stopIfBad(m, "data/model.json");
    const said = apply(m, f);
    stopIfBad(m, "The new data");
    for (const id of [...(f.looked ?? []), ...(f.parts ?? []).map(p => p.id)]) looked[id] = today();
    write(MODEL, m, 1); write(LOOKED, looked, 1);
    console.log(["Saved.", ...said].join("\n"));
  } catch (e) { console.error("Nothing was changed. " + (e instanceof Error ? e.message : e)); process.exit(1); }
}
