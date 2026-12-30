/** Turns the two Cloudflare programs into the plain JavaScript that Cloudflare runs: npm run workers */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { stripTypeScriptTypes } from "node:module";
import { ROOT } from "./util.ts";

for (const [from, dir, name] of [["alerts/worker.ts", "alerts", "worker.js"], ["address/worker.ts", "address", "_worker.js"]] as const) {
  mkdirSync(`${ROOT}_workers/${dir}`, { recursive: true });
  writeFileSync(`${ROOT}_workers/${dir}/${name}`, stripTypeScriptTypes(readFileSync(ROOT + from, "utf8")));
}
console.log("Written to _workers/");
