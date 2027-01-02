/* Dollarloop alerts: a small Cloudflare Worker that tells phones when the site has new changes.
   It stores only each device's anonymous delivery address. A push carries no text: the phone then reads
   the public change list from the site itself. The signing key is made here on first use and never leaves. */
const HOME = "https://modivodi15-png.github.io", LIST = HOME + "/dollar-loop/alerts.json";
interface Statement { bind(...x: unknown[]): Statement; first(): Promise<any>; all(): Promise<{ results: any[] }>; run(): Promise<unknown> }
interface Database { prepare(sql: string): Statement; batch(x: Statement[]): Promise<unknown> }
interface Env { DB: Database; GH_KEY?: string }
interface Keys { pub: string; jwk: JsonWebKey }
const BATCH = 40, MOST = 20000, NEW_A_DAY = 500;
const PUSH = /^(fcm\.googleapis\.com|updates\.push\.services\.mozilla\.com|[\w.-]+\.push\.apple\.com|[\w.-]+\.notify\.windows\.com)$/;
const b64 = (b: ArrayBuffer | Uint8Array): string => btoa(String.fromCharCode(...new Uint8Array(b as ArrayBuffer))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const text = (s: string): string => b64(new TextEncoder().encode(s));
const EC = { name: "ECDSA", namedCurve: "P-256" };
let ready = false;
const jwts: Record<string, { until: number; t: string }> = {};

async function setup(db: Database): Promise<void> {
  if (ready) return;
  await db.batch([db.prepare("CREATE TABLE IF NOT EXISTS subs(id INTEGER PRIMARY KEY, url TEXT UNIQUE, day TEXT)"), db.prepare("CREATE TABLE IF NOT EXISTS state(k TEXT PRIMARY KEY, v TEXT)")]);
  ready = true;
}
const read = async (db: Database, k: string): Promise<any> => { const r = await db.prepare("SELECT v FROM state WHERE k=?").bind(k).first(); return r ? JSON.parse(r.v) : null; };
const save = (db: Database, k: string, v: unknown): Promise<unknown> => db.prepare("INSERT INTO state(k,v) VALUES(?,?) ON CONFLICT(k) DO UPDATE SET v=excluded.v").bind(k, JSON.stringify(v)).run();

async function keys(db: Database): Promise<Keys> {
  let k: Keys = await read(db, "key");
  if (!k) {
    const p = await crypto.subtle.generateKey(EC, true, ["sign", "verify"]) as CryptoKeyPair;
    const made = { pub: b64(await crypto.subtle.exportKey("raw", p.publicKey)), jwk: await crypto.subtle.exportKey("jwk", p.privateKey) };
    await db.prepare("INSERT OR IGNORE INTO state(k,v) VALUES('key',?)").bind(JSON.stringify(made)).run();
    k = await read(db, "key");   // if two visitors came at once, both use the first key
  }
  return k;
}

async function push(db: Database, url: string): Promise<number> {
  const aud = new URL(url).origin, k = await keys(db), now = Math.floor(Date.now() / 1000);
  let pass = jwts[aud];
  if (!pass || pass.until < now) {
    const key = await crypto.subtle.importKey("jwk", k.jwk, EC, false, ["sign"]);
    const body = text(JSON.stringify({ typ: "JWT", alg: "ES256" })) + "." + text(JSON.stringify({ aud, exp: now + 43200, sub: HOME }));
    pass = jwts[aud] = { until: now + 36000, t: body + "." + b64(await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, key, new TextEncoder().encode(body))) };
  }
  try {
    const r = await fetch(url, { method: "POST", redirect: "manual", headers: { TTL: "21600", Urgency: "normal", Topic: "dollarloop", "Content-Length": "0", Authorization: `vapid t=${pass.t}, k=${k.pub}` } });
    return r.status;
  } catch { return 0; }
}

/* Every two minutes: is there a newer change than the last one sent? If so, tell the devices, a batch at a time. */
async function tick(db: Database): Promise<void> {
  await setup(db);
  let job = await read(db, "job");
  if (!job) {
    const r = await fetch(LIST + "?" + Date.now(), { cf: { cacheTtl: 0 } } as RequestInit);
    if (!r.ok) return;
    const top = String((await r.json() as any).list?.[0]?.at || "2000"), sent = await read(db, "sent");
    if (!/^20\d\d[\dTZ:-]*$/.test(top)) return;
    if (!sent) return void await save(db, "sent", top);
    if (top <= sent) return;
    await save(db, "sent", top);
    job = { after: 0 };
  }
  const { results } = await db.prepare("SELECT id,url FROM subs WHERE id>? ORDER BY id LIMIT ?").bind(job.after, BATCH).all();
  const gone = (await Promise.all(results.map(async s => [404, 410].includes(await push(db, s.url)) ? s.id : 0))).filter(Boolean);
  if (gone.length) await db.prepare(`DELETE FROM subs WHERE id IN (${gone.map(() => "?").join()})`).bind(...gone).run();
  await save(db, "job", results.length === BATCH ? { after: results.at(-1).id } : null);
}

/* At :12 and :42 each hour, ask GitHub to run "Update site", because GitHub's own timer isn't reliable.
   GH_KEY is a secret in Cloudflare: a GitHub key that can only run actions in this one project. */
const RUN = "https://api.github.com/repos/modivodi15-png/dollar-loop/actions/workflows/update.yml/dispatches";
async function start(key: string, again: boolean): Promise<number> {
  try {
    const r = await fetch(RUN, { method: "POST", redirect: "manual", body: JSON.stringify(again ? { ref: "main", inputs: { again: "true" } } : { ref: "main" }), headers: { Authorization: "Bearer " + key.trim(), Accept: "application/vnd.github+json", "Content-Type": "application/json", "User-Agent": "dollarloop-timer", "X-GitHub-Api-Version": "2022-11-28" } });
    return r.status;
  } catch { return 0; }
}
const good = (code: number): boolean => code >= 200 && code < 300;
async function refresh(env: Env, when: number): Promise<void> {
  if (!env.GH_KEY || ![12, 42].includes(new Date(when).getUTCMinutes())) return;
  await setup(env.DB);
  const asked = await read(env.DB, "asked");
  if (asked && when - Date.parse(asked) < QUICK) return;   // the button has just started one. GitHub keeps only one run waiting, so a second could push it out
  const code = await start(env.GH_KEY, false);   // after a failure the next slot tries again
  await save(env.DB, "refresh", { at: new Date(when).toISOString(), ok: good(code), code });
}

/* The Refresh button. Anyone can press it, so all visitors share one limit: a run every five minutes, and the
   once-a-day figures at most once an hour. A press in between joins the run that was started last. */
const QUICK = 5 * 60_000, FULL = 60 * 60_000;
const claim = async (db: Database, k: string, now: number, gap: number): Promise<boolean> =>   // one step in the database, so two presses at once can't both win
  !!await db.prepare("INSERT INTO state(k,v) VALUES(?,?) ON CONFLICT(k) DO UPDATE SET v=excluded.v WHERE state.v<=? RETURNING k").bind(k, JSON.stringify(new Date(now).toISOString()), JSON.stringify(new Date(now - gap).toISOString())).first();
async function press(env: Env): Promise<Response> {
  if (!env.GH_KEY) return say(503, { error: "not set up" });
  await setup(env.DB);
  const now = Date.now(), last = await read(env.DB, "asked");
  if (!await claim(env.DB, "asked", now, QUICK)) { const at = await read(env.DB, "asked"); return say(200, { at, full: at === await read(env.DB, "askedfull"), joined: true }); }
  const before = await read(env.DB, "askedfull"), full = await claim(env.DB, "askedfull", now, FULL), code = await start(env.GH_KEY, full);
  if (good(code)) return say(200, { at: new Date(now).toISOString(), full, joined: false });
  if (full) await save(env.DB, "askedfull", before ?? "2000");   // it didn't start, so the next press may ask again
  await save(env.DB, "asked", last ?? "2000");
  return say(502, { error: "not started", code });
}

const cors = { "Access-Control-Allow-Origin": HOME, "Access-Control-Allow-Methods": "GET, POST", "Access-Control-Allow-Headers": "Content-Type", "Access-Control-Max-Age": "86400", Vary: "Origin", "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" };
const say = (code: number, x: unknown): Response => new Response(JSON.stringify(x), { status: code, headers: { ...cors, "Content-Type": "application/json" } });

async function web(req: Request, env: Env): Promise<Response> {
  const db = env.DB, path = new URL(req.url).pathname;
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: cors });
  if (req.method === "GET" && path === "/key") { await setup(db); return say(200, { key: (await keys(db)).pub }); }
  if (req.method === "GET" && path === "/timer") { await setup(db); return say(200, (await read(db, "refresh")) || { ok: false, code: null }); }   // did the last update request work?
  if (req.method !== "POST" || !["/on", "/off", "/refresh"].includes(path)) return say(404, { error: "not found" });
  if (req.headers.get("Origin") !== HOME) return say(403, { error: "not allowed" });
  if (path === "/refresh") return press(env);
  const raw = await req.text();
  let url: URL;
  try { if (raw.length > 2000) throw 0; url = new URL(JSON.parse(raw).url); } catch { return say(400, { error: "bad request" }); }
  if (url.protocol !== "https:" || url.port || url.username || !PUSH.test(url.hostname)) return say(400, { error: "not a push address" });
  await setup(db);
  if (path === "/off") { await db.prepare("DELETE FROM subs WHERE url=?").bind(url.href).run(); return say(200, { ok: true }); }
  const day = new Date().toISOString().slice(0, 10), n = await db.prepare("SELECT COUNT(*) total, COALESCE(SUM(day=?),0) today FROM subs").bind(day).first();
  if (n.total >= MOST || n.today >= NEW_A_DAY) return say(429, { error: "full" });
  await db.prepare("INSERT OR IGNORE INTO subs(url,day) VALUES(?,?)").bind(url.href, day).run();
  const code = await push(db, url.href);   // the first push is the "alerts are on" message, so it proves the whole route works
  if ([400, 401, 403, 404, 410].includes(code)) { await db.prepare("DELETE FROM subs WHERE url=?").bind(url.href).run(); return say(502, { error: "refused", code }); }
  return say(200, { ok: true });
}

export default {
  async fetch(req: Request, env: Env): Promise<Response> { try { return await web(req, env); } catch { return say(500, { error: "try again" }); } },
  async scheduled(event: { scheduledTime: number }, env: Env): Promise<void> { await Promise.allSettled([tick(env.DB), refresh(env, event.scheduledTime)]); },
};
