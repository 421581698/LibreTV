// Zero-cost mainland-reachable entry for the isolated iPad Edition Preview.
//
// workers.dev is blocked from mainland China while pages.dev is not (measured 2026-12-17:
// demo.pages.dev returned 200 / 6 687 B from a mainland-side egress, the workers.dev preview
// timed out after 12 s with 0 bytes). This Pages Function is a transparent reverse proxy to
// the existing preview Worker: same HTML, same API, same assets, same status codes.
//
// It is a transport shim only. No caching, no rewriting of bodies, no auth bypass:
// the Worker keeps full control of the response.
const UPSTREAM = "https://libretv-ipad-edition-preview.bggdbh.workers.dev";

export default {
  async fetch(request) {
    const incoming = new URL(request.url);
    const target = new URL(incoming.pathname + incoming.search, UPSTREAM);

    const headers = new Headers(request.headers);
    headers.set("host", new URL(UPSTREAM).host);

    const init = { method: request.method, headers, redirect: "manual" };
    if (request.method !== "GET" && request.method !== "HEAD") {
      init.body = request.body;
    }

    const upstream = await fetch(target.toString(), init);
    const out = new Headers(upstream.headers);
    out.set("x-libretv-entry", "pages-dev-proxy");
    out.set("x-libretv-upstream", new URL(UPSTREAM).host);
    return new Response(upstream.body, { status: upstream.status, headers: out });
  },
};
