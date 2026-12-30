/** Opens one issue in the project when a source has failed for two days in a row, keeps it up to date, and closes it when all is well. */
import { pathToFileURL } from "node:url";
import { addDays, clean, read, ROOT, today } from "./util.ts";

export interface State { at?: string; problems?: string[]; since?: Record<string, [day: string, what: string]> }
export const TITLE = "A Dollarloop source has stopped answering";
/** Each problem with the day it was first seen. The text before the colon names the source. One that is gone is dropped. */
export function ongoing(old: State["since"], problems: string[], day = today()): NonNullable<State["since"]> {
  const out: NonNullable<State["since"]> = {};
  for (const p of problems) {
    const at = p.indexOf(":"), name = clean(at > 0 ? p.slice(0, at) : p, 80), was = old && Object.hasOwn(old, name) ? old[name] : undefined;
    out[name] = [was?.[0] ?? day, clean(at > 0 ? p.slice(at + 1) : "", 200)];
  }
  return out;
}
export const lasting = (s: State, day = today()): [string, [string, string]][] => Object.entries(s.since ?? {}).filter(x => x[1][0] <= addDays(day, -1));
export function text(rows: [string, [string, string]][]): string {
  const cell = (s: string) => s.replace(/[|`<>@[\]\\]/g, " ");
  return `These have failed for at least two days in a row. The site keeps their last good figures and goes on running.\n\n| Source | Since | Problem |\n|---|---|---|\n${rows.map(([k, [day, what]]) => `| ${cell(k)} | ${day} | ${cell(what)} |`).join("\n")}\n\nThe source may be down, or may have changed its address or layout. This list is checked once a day, and the issue closes by itself when everything answers again.`;
}
interface Issue { number: number; title: string; body: string | null; user: { login: string }; pull_request?: unknown }
async function main(): Promise<void> {
  const repo = process.env.GITHUB_REPOSITORY ?? "", rows = lasting(read<State>(ROOT + "data/daily.json", {}));
  if (!repo || !process.env.TOKEN) { console.log(rows.length ? text(rows) : "No lasting problems."); return; }
  const api = async (path: string, method = "GET", body?: object): Promise<any> => {
    const r = await fetch(`https://api.github.com/repos/${repo}/issues${path}`, { method, signal: AbortSignal.timeout(25_000), headers: { Authorization: `Bearer ${process.env.TOKEN}`, Accept: "application/vnd.github+json" }, ...(body ? { body: JSON.stringify(body) } : {}) });
    if (!r.ok) throw new Error(`GitHub answered ${r.status}`);
    return r.json();
  };
  // only its own issue counts: anyone can open one with the same title in a public project
  const open = ((await api("?state=open&per_page=100&creator=github-actions%5Bbot%5D")) as Issue[]).find(x => !x.pull_request && x.title === TITLE && x.user.login === "github-actions[bot]");
  if (rows.length && !open) { await api("", "POST", { title: TITLE, body: text(rows), assignees: [repo.split("/")[0]] }); console.log("Opened an issue."); }
  else if (rows.length && open && open.body !== text(rows)) { await api(`/${open.number}`, "PATCH", { body: text(rows) }); console.log("Updated the issue."); }
  else if (!rows.length && open) { await api(`/${open.number}`, "PATCH", { state: "closed", state_reason: "completed" }); console.log("Closed the issue."); }
  else console.log("Nothing to report.");
}
if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) await main();
