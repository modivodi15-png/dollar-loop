import { readFileSync, renameSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

export const ROOT = fileURLToPath(new URL("..", import.meta.url));
export const MODEL = ROOT + "data/model.json", LIVE = ROOT + "live.json", ALERTS = ROOT + "alerts.json";

// ---------- dates, always as YYYY-MM-DD text
const DAY = 864e5;
export const DATE = /^20\d\d-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;
export const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
export const iso = (t: number | Date): string => new Date(t).toISOString().slice(0, 10);
export const stamp = (t: number | Date = Date.now()): string => new Date(t).toISOString().slice(0, 19) + "Z";
/** Today in India, where the site's owner is. */
export const today = (): string => new Date(Date.now() + 5.5 * 36e5).toISOString().slice(0, 10);
export const addDays = (d: string, n: number): string => iso(Date.parse(d) + n * DAY);
/** The same day some months earlier, or that month's last day. */
export function ago(d: string, months = 1): string {
  const [y, m, day] = d.split("-").map(Number) as [number, number, number], first = Date.UTC(y, m - 1 - months, 1), t = new Date(first);
  return iso(Date.UTC(t.getUTCFullYear(), t.getUTCMonth(), Math.min(day, new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth() + 1, 0)).getUTCDate())));
}
/** A month given by its first day becomes its last day, but never later than today. */
export function monthEnd(d: string): string {
  if (d.length === 10 && !d.endsWith("-01")) return d;
  const end = iso(Date.UTC(+d.slice(0, 4), +d.slice(5, 7), 0)), now = today();
  return end < now ? end : now;
}
export const soon = (d: unknown): d is string => typeof d === "string" && DATE.test(d) && d <= addDays(today(), 1);
/** 8:30 in a city, as UTC, with summer time taken into account. */
export function zoned(day: string, clock: string, zone: string): string {
  const guess = Date.parse(`${day}T${clock}:00Z`);
  const shown = new Intl.DateTimeFormat("sv-SE", { timeZone: zone, dateStyle: "short", timeStyle: "medium" }).format(guess);
  return stamp(guess - (Date.parse(shown.replace(" ", "T") + "Z") - guess));
}

// ---------- numbers and text
export const number = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
export const round = (v: number, n = 0): number => +v.toFixed(n) + 0;
export const need = <T>(v: T | undefined | null, what = "a value"): T => { if (v === undefined || v === null || Number.isNaN(v)) throw new Error("missing " + what); return v; };
export const clean = (s: unknown, n: number): string => String(s ?? "").replace(/[\x00-\x1f\x7f\u200b-\u200f\u202a-\u202e\u2066-\u2069]/g, " ").slice(0, n).trim();
export const str = (v: unknown): string => typeof v === "string" ? v : "";

// ---------- files
export function read<T>(path: string, or: T): T { try { return JSON.parse(readFileSync(path, "utf8")) as T; } catch { return or; } }
export function write(path: string, x: unknown, space?: number): void { writeFileSync(path + ".tmp", JSON.stringify(x, null, space)); renameSync(path + ".tmp", path); }

/** Runs jobs side by side, a few at a time, and keeps their order. */
export async function pool<T, R>(items: T[], size: number, fn: (x: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length); let next = 0;
  await Promise.all(Array.from({ length: Math.min(size, items.length) }, async () => { while (next < items.length) { const i = next++; out[i] = await fn(items[i]!); } }));
  return out;
}
export const why = (e: unknown): string => e instanceof Error ? (e as Error & { short?: string }).short ?? e.name : "error";   // never the message, which could hold an address with a key
