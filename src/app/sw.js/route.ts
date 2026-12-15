/**
 * The service worker, served from the root so its scope is the whole app. It
 * does three things: show an alert the server pushed (data/push.ts), open the
 * applicant it's about when you tap it, and, when a screen can't load because
 * the phone is offline, show a page that says so instead of the browser's
 * dinosaur. No caching: every screen is live data, and a stale copy of an
 * applicant would be worse than none. The offline page is written here, so
 * it needs no request, and it reloads itself when the connection is back.
 */
const OFFLINE = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover"><title>Offline · recruited.tools</title><style>
:root{color-scheme:light dark;--bg:#f3f4f6;--fg:#15171c;--muted:#5d6270;--card:#fff;--line:#e3e5ea}
@media (prefers-color-scheme:dark){:root{--bg:#0e0f12;--fg:#eceef2;--muted:#9aa0ad;--card:#17191e;--line:#2a2d35}}
body{margin:0;min-height:100vh;display:grid;place-items:center;background:var(--bg);color:var(--fg);font:15px/1.5 Inter,system-ui,sans-serif;padding:24px;box-sizing:border-box}
main{max-width:360px;background:var(--card);border:1px solid var(--line);border-radius:12px;padding:24px}
h1{font-size:19px;margin:0 0 8px}p{margin:0 0 16px;color:var(--muted)}
button{font:inherit;font-weight:500;min-height:40px;padding:0 14px;border-radius:8px;border:1px solid var(--line);background:var(--bg);color:var(--fg)}
</style></head><body><main><h1>You're offline</h1><p>Recruited shows live data, so nothing is kept on this phone. This page comes back by itself when you're online again.</p><button onclick="location.reload()">Try again</button></main>
<script>addEventListener("online",()=>location.reload())</script></body></html>`;

const SW = `
const OFFLINE = ${JSON.stringify(OFFLINE)};
// Only page loads, and only when the network fails: everything else goes
// straight through, untouched.
self.addEventListener("fetch", (e) => {
  if (e.request.mode !== "navigate") return;
  e.respondWith(fetch(e.request).catch(() => new Response(OFFLINE, { status: 503, headers: { "Content-Type": "text/html; charset=utf-8" } })));
});
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (e) => e.waitUntil(self.clients.claim()));
self.addEventListener("push", (e) => {
  let d = {};
  try { d = e.data ? e.data.json() : {}; } catch (_) { d = { body: e.data && e.data.text() }; }
  e.waitUntil(self.registration.showNotification(d.title || "Recruited", {
    body: d.body || "",
    tag: d.tag || undefined,
    icon: "/pwa/icon/192",
    badge: "/pwa/icon/96",
    data: { url: d.url || "/jobs" },
  }));
});
self.addEventListener("notificationclick", (e) => {
  e.notification.close();
  const url = new URL((e.notification.data && e.notification.data.url) || "/jobs", self.location.origin).href;
  e.waitUntil(self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((wins) => {
    for (const w of wins) {
      if (w.url.startsWith(self.location.origin) && "focus" in w) return w.navigate(url).then((x) => (x || w).focus());
    }
    return self.clients.openWindow(url);
  }));
});
`;

export function GET() {
  return new Response(SW, {
    headers: { "Content-Type": "text/javascript; charset=utf-8", "Cache-Control": "no-cache", "Service-Worker-Allowed": "/" },
  });
}
