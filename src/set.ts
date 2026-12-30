/** Sets one index part by hand: node src/set.ts credit/private 5.6 2026-12-31. On GitHub, the "Set a figure" action runs this. */
import { setPart } from "./add.ts";
import { stopIfBad } from "./live.ts";
import { MODEL, read, today, write } from "./util.ts";
import type { Model } from "./types.ts";

const [id = process.env.PART ?? "", value = process.env.VALUE ?? "", day = process.env.DAY || today()] = process.argv.slice(2).map(x => x.trim()), m = read<Model>(MODEL, {});
try {
  const said = setPart(m, { id: id.trim(), value: value.trim() ? Number(value) : NaN, day: day.trim() });
  stopIfBad(m, "The new figure");
  write(MODEL, m, 1); console.log(said);
} catch (e) { console.error("Nothing was changed. " + (e instanceof Error ? e.message : e)); process.exit(1); }
