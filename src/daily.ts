/** Once a day: saves the live figures in data/model.json, and updates the calendar and the crisis map. No person or AI is needed.
    The saved file also keeps the project active: GitHub stops the timers of a public project after 60 days without a change. */
import { appendFileSync } from "node:fs";
import { updateCalendar } from "./calendar.ts";
import { check } from "./check.ts";
import { noteChanges, payload, savedState, stopIfBad, vet } from "./live.ts";
import { SLOW } from "./slow.ts";
import { ongoing, type State } from "./tell.ts";
import { report } from "./overdue.ts";
import { carryOn } from "./site.ts";
import { LIVE, MODEL, pool, read, ROOT, stamp, str, why, write } from "./util.ts";
import { CHECKED, updateWorld, workforce, type Checked } from "./world.ts";
import { gapReport, MAP, shapes, updateAtlas, type Atlas } from "./atlas.ts";
import { updateDebt } from "./debt.ts";
import { updateRecession } from "./recession.ts";
import { updateCurve } from "./curve.ts";
import { updateFlags } from "./flags.ts";
import { homesNote, updateHomes } from "./homes.ts";
import { updateViolence, violenceNote } from "./violence.ts";
import type { Dated, Model } from "./types.ts";

const STATE = ROOT + "data/daily.json", FROM_HOUR = 1;   // 01:00 UTC is 06:30 in India, after US markets have closed
const old = read<State>(STATE, {}), now = new Date(), slot = new Date(now.getTime() - FROM_HOUR * 36e5).toISOString().slice(0, 10);
if (process.argv.includes("--if-due") && old.at && new Date(Date.parse(old.at) - FROM_HOUR * 36e5).toISOString().slice(0, 10) >= slot) { console.log("Already done today."); process.exit(0); }

if (process.env.GITHUB_REPOSITORY) await carryOn("live.json", LIVE);
const was = read<Model>(MODEL, {});
stopIfBad(was, "data/model.json");
const errs: string[] = [], live = savedState(was), slow: Record<string, Dated> = {};
await pool(Object.entries(SLOW), 3, async ([k, f]) => { try { slow[k] = await f(); } catch (e) { errs.push(`${k}: ${why(e)}`); } });
if (Object.keys(slow).length) console.log("Slow figures:", JSON.stringify(slow));
vet(slow, live, errs, was); noteChanges(live, slow, was); Object.assign(live.values, slow);
const m = payload(was, live);
for (const k of ["blocks", "dxyhist", "headlines"]) delete m[k];   // worked out again on every run
for (const w of m.watch ?? []) { delete w.was; delete w.wasday; }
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
const known = read<Checked>(CHECKED, { fx: {}, ir: {} });
let checked = known;
await part("politics", async () => { const w = await updateWorld(m.politics!, errs, shapes().name, known); checked = w.checked; return w.rows; });
await part("signs", async () => { const s = structuredClone(m.signs!); for (const [name, f] of Object.entries({ workforce, debt: updateDebt, recession: updateRecession })) try { await f(s); } catch (e) { errs.push(`sign, ${name}: ${why(e)}`); } return s; });
let gaps = "";
try { gaps = gapReport(await updateAtlas(errs)); } catch (e) { errs.push(`map figures kept as they were: ${e instanceof Error ? e.message.slice(0, 80).replace(/https?:\S+/g, "") : "error"}`); }
try { gaps += "\n" + await updateFlags((read<Atlas | null>(MAP, null)?.now ?? 2026) - 1, errs); } catch (e) { errs.push(`flag history kept as it was: ${e instanceof Error ? e.message.slice(0, 80).replace(/https?:\S+/g, "") : "error"}`); }

try { gaps += "\n" + homesNote(await updateHomes(errs)); } catch (e) { errs.push(`house price layers kept as they were: ${why(e)}`); }
try { gaps += "\n" + violenceNote(await updateViolence(errs)); } catch (e) { errs.push(`conflict deaths kept as they were: ${why(e)}`); }
try { await updateCurve(); } catch (e) { errs.push(`yield curve kept as it was: ${why(e)}`); }

stopIfBad(m, "The updated data");
write(MODEL, m, 1);
write(CHECKED, checked);
const half = read<{ errors?: unknown }>(LIVE, {}).errors, seen = [...errs, ...(Array.isArray(half) ? half.filter(x => typeof x === "string") : [])];
write(STATE, { at: stamp(now), problems: errs, since: ongoing(old.since, seen) }, 1);
const news = m.events!.length - was.events!.length, text = `Saved. Latest reading ${str(m.readings[0]!.date)}, ${news} new events, ${m.calendar!.length} calendar rows, ${m.politics!.length} countries.${errs.length ? "\nProblems: " + errs.join("; ") : ""}`;
console.log(text + "\n" + gaps);
if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${text}\n\n${report(m)}\n${gaps}`);
