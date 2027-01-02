/** Runs on GitHub every half hour: gets headlines and figures, checks everything, and builds the website in _site. */
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { copyFileSync, cpSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { payload, pull, stopIfBad } from "./live.ts";
import { carryOn } from "./site.ts";
import { FRED_NOTICE, fredKey } from "./sources.ts";
import { ALERTS, LIVE, MODEL, read, ROOT, stamp, write } from "./util.ts";
import { MAP, shapes, type Atlas } from "./atlas.ts";
import { FLAGS, PARTS, type Flags } from "./flags.ts";
import { IMF_LINK, imfRates } from "./imfrates.ts";
import { CHECKED, LINKS } from "./world.ts";
import { HOME_LINKS, HOMES } from "./homes.ts";
import { VIOLENCE } from "./violence.ts";
import { CURVE } from "./curve.ts";
import type { Model } from "./types.ts";

const PUBLIC = ROOT + "public/", OUT = ROOT + "_site/";
const CSP = "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; font-src 'self'; connect-src 'self'; manifest-src 'self'; img-src 'self' data:; base-uri 'none'; form-action 'none'";
const stop = (why: string): never => { console.error(why); process.exit(1); };

function build(m: Model): void {
  rmSync(OUT, { recursive: true, force: true });
  cpSync(PUBLIC, OUT, { recursive: true });
  write(OUT + "data.json", m);
  copyFileSync(LIVE, OUT + "live.json");
  copyFileSync(CURVE, OUT + "curve.json");
  // lists what changed since the last run. It is the page's own file, a classic script, so it runs as a copy marked as one
  const run = ROOT + "_run/"; rmSync(run, { recursive: true, force: true });
  for (const f of ["changes", "sim"]) cpSync(`${PUBLIC}${f}.js`, `${run}${f}.js`);
  writeFileSync(run + "package.json", '{"type":"commonjs"}');
  execFileSync(process.execPath, [run + "changes.js", OUT + "data.json", ALERTS], { stdio: "inherit", timeout: 300_000 });
  rmSync(run, { recursive: true, force: true });
  copyFileSync(ALERTS, OUT + "alerts.json");
  let page = readFileSync(OUT + "index.html", "utf8");
  if (/<script(?![^>]*\ssrc=)/.test(page) || /\son\w+\s*=\s*["']/.test(page)) stop("index.html has a script inside the page, which the security policy blocks.");
  const mark = (f: string): string => createHash("sha256").update(readFileSync(PUBLIC + f)).digest("hex").slice(0, 10);
  page = page.replace(/<script src="([\w.]+)"/g, (_, f: string) => `<script src="${f}?v=${mark(f)}"`);   // old and new files never mix
  const hub = /<meta name="alerts" content="(https:\/\/[\w.-]+\.workers\.dev)?">/.exec(page) ?? stop("The alert service address in index.html should be a https://….workers.dev address, or empty.");
  const csp = hub[1] ? CSP.replace("connect-src 'self'", `connect-src 'self' ${hub[1]}`) : CSP;
  page = page.replace('<meta charset="utf-8">', () => `<meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${csp}"><meta name="referrer" content="no-referrer">`);
  if (fredKey()) page = page.replace("</main>", () => `<p style="font-size:12px;opacity:.75;margin:16px 4px">${FRED_NOTICE}</p></main>`);
  writeFileSync(OUT + "index.html", page);
  // the map: fixed shapes, with the figures the daily run saved
  const { gaps: _, lost: __, ...figures } = read<Atlas | null>(MAP, null) ?? stop("data/map.json is missing or damaged."), world = `window.WORLD=${JSON.stringify({ ...shapes(), ...figures, parts: PARTS, checked: read(CHECKED, { fx: {}, ir: {} }), links: { ...LINKS, rr: { ...LINKS.rr, i: IMF_LINK } }, imf: Object.keys(imfRates()), hist: read<Flags | null>(FLAGS, null) ?? stop("data/flags.json is missing or damaged."), homes: { ...read(HOMES, { prices: {}, ratio: {} }), links: HOME_LINKS }, violence: read(VIOLENCE, null) })};\n`;
  writeFileSync(OUT + "world.js", world);
  writeFileSync(OUT + "app.js", readFileSync(OUT + "app.js", "utf8").replaceAll('"world.js"', `"world.js?v=${createHash("sha256").update(world).digest("hex").slice(0, 10)}"`));
}

stopIfBad(read<Model>(MODEL, {}), "data/model.json");
if (process.env.GITHUB_REPOSITORY) { await carryOn("live.json", LIVE); await carryOn("alerts.json", ALERTS); }
if (!process.argv.includes("--offline")) await pull();
const m = payload();
stopIfBad(m, "The updated data");
m.status = [{ id: "headlines", at: stamp() }, { id: "daily", at: read<{ at?: string }>(ROOT + "data/daily.json", {}).at ?? "" }];   // the Refresh button waits for these
build(m);
console.log(m.headlines!.length, "headlines from", [...new Set(m.headlines!.map(h => h.src))].sort().join(", "));
