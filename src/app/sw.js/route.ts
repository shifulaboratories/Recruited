/**
 * The service worker, served from the root so its scope is the whole app. It
 * does two things only: show an alert the server pushed (data/push.ts), and
 * open the applicant it's about when you tap it. No caching: every screen is
 * live data, and a stale copy of an applicant would be worse than none.
 */
const SW = `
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
