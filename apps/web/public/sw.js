// Removes the earlier offline service worker and its cache.
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (e) => e.waitUntil((async () => {
  await caches.delete("collab-shell-v1");
  await self.registration.unregister();
})()));
