// Keeps the app shell so a reload works offline. Table data itself lives in IndexedDB.
const CACHE = "collab-shell-v1";

self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (e) => e.waitUntil(self.clients.claim()));

self.addEventListener("fetch", (e) => {
  const req = e.request;
  const url = new URL(req.url);
  if (req.method !== "GET" || url.origin !== location.origin) return;
  if (req.headers.get("Next-Router-Prefetch")) return;

  const isStatic = url.pathname.startsWith("/_next/static/");
  const isSession = url.pathname === "/api/auth/session";
  if (url.pathname.startsWith("/api/") && !isSession) return;

  // Client-side navigations ask for a different body at the same URL, so give them their own key.
  const key = req.headers.get("RSC") ? url.pathname + "?__rsc" : req;

  e.respondWith((async () => {
    const cache = await caches.open(CACHE);
    const saved = () => cache.match(key, { ignoreVary: true });
    if (isStatic) {
      const hit = await saved();
      if (hit) return hit;
    }
    try {
      // With a saved copy to fall back on, give a dead connection only 3 seconds.
      const limit = !isStatic && (await saved()) ? { signal: AbortSignal.timeout(3000) } : undefined;
      const res = await fetch(req, limit);
      if (res.ok && !res.redirected) await cache.put(key, res.clone()).catch(() => {});
      return res;
    } catch (err) {
      const hit = await saved();
      if (hit) return hit;
      throw err;
    }
  })());
});
