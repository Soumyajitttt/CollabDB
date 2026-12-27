"use client";

import { useEffect } from "react";
import { usePathname } from "next/navigation";

/** Registers the service worker and saves whatever the current page needs to be reloaded offline. */
export function OfflineShell() {
  const path = usePathname();

  useEffect(() => {
    if (process.env.NODE_ENV !== "production" || !("serviceWorker" in navigator)) return;
    (async () => {
      await navigator.serviceWorker.register("/sw.js");
      await navigator.serviceWorker.ready;
      const cache = await caches.open("collab-shell-v1");
      // Files fetched before the worker took control, plus this page's HTML (client-side navigation skips it).
      const files = performance.getEntriesByType("resource").map((r) => r.name)
        .filter((u) => u.startsWith(location.origin + "/_next/static/"));
      await Promise.all([path, "/api/auth/session", ...files].map(async (u) => {
        const res = await fetch(u);
        if (res.ok && !res.redirected) await cache.put(u, res);
      }));
    })().catch(() => {}); // offline or storage blocked: the app still works while the tab stays open
  }, [path]);

  return null;
}
