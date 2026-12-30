/** Once a day: saves the live figures in data/model.json, and updates the calendar and the crisis map. No person or AI is needed.
    The saved file also keeps the project active: GitHub stops the timers of a public project after 60 days without a change. */
import { appendFileSync } from "node:fs";
import { updateCalendar } from "./calendar.ts";
import { check } from "./check.ts";
import { payload, savedState, stopIfBad } from "./live.ts";
import { report } from "./overdue.ts";
import { carryOn } from "./site.ts";
import { LIVE, MODEL, read, ROOT, stamp, str, why, write } from "./util.ts";
import { updateWorld, workforce } from "./world.ts";
import { gapReport, MAP, updateAtlas, type Atlas } from "./atlas.ts";
import { updateFlags } from "./flags.ts";
import type { Model } from "./types.ts";

const STATE = ROOT + "data/daily.json", FROM_HOUR = 1;   // 01:00 UTC is 06:30 in India, after US markets have closed
const old = read<{ at?: string }>(STATE, {}), now = new Date(), slot = new Date(now.getTime() - FROM_HOUR * 36e5).toISOString().slice(0, 10);
if (process.argv.includes("--if-due") && old.at && new Date(Date.parse(old.at) - FROM_HOUR * 36e5).toISOString().slice(0, 10) >= slot) { console.log("Already done today."); process.exit(0); }

if (process.env.GITHUB_REPOSITORY) await carryOn("live.json", LIVE);
const was = read<Model>(MODEL, {});
stopIfBad(was, "data/model.json");
const errs: string[] = [], live = savedState(was), m = payload(was, live);
for (const k of ["blocks", "dxyhist", "headlines"]) delete m[k];   // worked out again on every run
m.readings = m.readings!.slice(0, 500);

/** One part that comes out wrong never stops the others: it keeps yesterday's rows. */
async function part(name: string, make: () => Promise<Model[string]>): Promise<void> {
  try {
    const rows = await make(), bad = check({ ...m, [name]: rows });
    if (bad.length) throw new Error(errs.push(`${name} failed its checks: ${bad.slice(0, 5).join("; ")}`) + "");
    if (rows.length < was[name]!.length * .6) throw new Error(errs.push(`${name}: only ${rows.length} rows, was ${was[name]!.length}`) + "");
    m[name] = rows;
  } catch (e) { if (!errs.some(x => x.startsWith(name))) errs.push(`${name}: ${why(e)}`); }
}
await part("calendar", () => updateCalendar(m.calendar!, live.figs, live.looked, errs));
await part("politics", () => updateWorld(m.politics!, errs));
await part("signs", async () => { const s = structuredClone(m.signs!); await workforce(s); return s; });
let gaps = "";
try { gaps = gapReport(await updateAtlas()); } catch (e) { errs.push(`map figures kept as they were: ${e instanceof Error ? e.message.slice(0, 80).replace(/https?:\S+/g, "") : "error"}`); }
try { gaps += "\n" + await updateFlags((read<Atlas | null>(MAP, null)?.now ?? 2026) - 1); } catch (e) { errs.push(`flag history kept as it was: ${e instanceof Error ? e.message.slice(0, 80).replace(/https?:\S+/g, "") : "error"}`); }

stopIfBad(m, "The updated data");
write(MODEL, m, 1);
write(STATE, { at: stamp(now), problems: errs }, 1);
const news = m.events!.length - was.events!.length, text = `Saved. Latest reading ${str(m.readings[0]!.date)}, ${news} new events, ${m.calendar!.length} calendar rows, ${m.politics!.length} countries.${errs.length ? "\nProblems: " + errs.join("; ") : ""}`;
console.log(text + "\n" + gaps);
if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${text}\n\n${report(m)}\n${gaps}`);
