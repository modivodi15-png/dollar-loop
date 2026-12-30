/** Files of the last run, read back from the live site. */
import { writeFileSync } from "node:fs";
import { setTimeout as wait } from "node:timers/promises";

/** If the file exists but can't be read, stop: the site then stays as it was. */
export async function carryOn(name: string, path: string): Promise<void> {
  const [owner, repo] = (process.env.GITHUB_REPOSITORY ?? "").split("/");
  for (let n = 0; n < 4; n++) {
    try {
      const r = await fetch(`https://${owner}.github.io/${repo}/${name}?${Date.now()}`, { signal: AbortSignal.timeout(25_000) });
      if (r.status === 404) return console.log("First run: no earlier", name);
      if (r.ok) { const t = await r.text(); if (t.length > 5_000_000) throw new Error("too large"); JSON.parse(t); return writeFileSync(path, t); }
    } catch { /* try again */ }
    await wait(5000 * (n + 1));
  }
  console.error(`${name} of the last run couldn't be read. The site stays as it was.`); process.exit(1);
}
