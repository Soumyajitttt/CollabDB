"use client";

import { useEffect } from "react";
import { usePathname } from "next/navigation";

/** Saves pages (both the full load and the client-side navigation form) for offline use. */
export async function savePages(paths: string[]) {
  if (process.env.NODE_ENV !== "production" || !("caches" in window)) return;
  const cache = await caches.open("collab-shell-v1");
  await Promise.all(paths.flatMap((p) => [
    fetch(p).then((r) => (r.ok && !r.redirected ? cache.put(p, r) : undefined)),
    fetch(p, { headers: { RSC: "1" } }).then((r) => (r.ok && !r.redirected ? cache.put(p + "?__rsc", r) : undefined)),
  ]));
}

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
      const save = async (url: string, key = url, init?: RequestInit) => {
        const res = await fetch(url, init);
        if (res.ok && !res.redirected) await cache.put(key, res);
      };
      // "/" is where the back button goes, even if this tab was opened straight on a table.
      const pages = [...new Set(["/", path])];
      await Promise.all([
        ...pages.map((p) => save(p)),
        // Client-side navigation asks for this form. Without it offline, Next falls back to a full page load.
        ...pages.map((p) => save(p, p + "?__rsc", { headers: { RSC: "1" } })),
        save("/api/auth/session"),
        ...files.map((u) => save(u)),
      ]);
    })().catch(() => {}); // offline or storage blocked: the app still works while the tab stays open
  }, [path]);

  return null;
}
