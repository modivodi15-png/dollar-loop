/* dollarloop.pages.dev: the short address of the site, on Cloudflare Pages.
   It holds no copy. Each visit is answered with the current file from GitHub Pages, so both addresses always match. */
const SITE = "https://modivodi15-png.github.io/dollar-loop", ALERTS = "https://dollarloop-alerts.modivodi15.workers.dev";

async function alerts(req: Request, url: URL): Promise<Response> {   // passes sign-ups for phone alerts, and presses of the Refresh button, to the alert service
  const path = url.pathname.slice(4), json = { "Content-Type": "application/json", "Cache-Control": "no-store" };
  if (req.method === "GET" && path === "/key") { const r = await fetch(ALERTS + path); return new Response(r.body, { status: r.status, headers: json }); }
  if (req.method !== "POST" || !["/on", "/off", "/refresh"].includes(path)) return new Response("{}", { status: 404, headers: json });
  if (req.headers.get("Origin") !== url.origin) return new Response("{}", { status: 403, headers: json });
  const body = await req.text();
  if (body.length > 2000) return new Response("{}", { status: 400, headers: json });
  const r = await fetch(ALERTS + path, { method: "POST", body, headers: { "Content-Type": "application/json", Origin: new URL(SITE).origin } });
  return new Response(r.body, { status: r.status, headers: json });
}

export default {
  async fetch(req: Request): Promise<Response> {
    const url = new URL(req.url);
    try {
      if (url.pathname.startsWith("/hub/")) return await alerts(req, url);
      if (req.method !== "GET" && req.method !== "HEAD") return new Response("Not allowed", { status: 405 });
      const ask = new Headers();
      for (const h of ["If-None-Match", "If-Modified-Since"]) if (req.headers.has(h)) ask.set(h, req.headers.get(h)!);
      const r = await fetch(SITE + url.pathname + url.search, { method: req.method, headers: ask });
      const out = new Headers({ "X-Content-Type-Options": "nosniff" });
      for (const h of ["Content-Type", "Cache-Control", "ETag", "Last-Modified"]) if (r.headers.has(h)) out.set(h, r.headers.get(h)!);
      if (req.method === "HEAD" || r.status !== 200 || !/^text\/html/.test(out.get("Content-Type") || "")) return new Response(r.body, { status: r.status, headers: out });
      const page = (await r.text()).replaceAll(SITE, url.origin).replaceAll(ALERTS, url.origin + "/hub");
      return new Response(page, { headers: out });
    } catch { return new Response("Dollarloop can't be reached right now. Please try again in a minute.", { status: 502, headers: { "Content-Type": "text/plain" } }); }
  },
};
