"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { ArrowLeftIcon, ClockIcon, ShareIcon, Square3Stack3DIcon } from "@heroicons/react/24/outline";
import { useSession } from "next-auth/react";
import { getToken, listDocs, SERVER_URL } from "@/lib/api";
import { browserKV } from "@/lib/browserStorage";
import { loadList } from "@/lib/localData";
import { usePresence, useDoc, useSyncState } from "@/lib/useDoc";
import { useUnsavedWarning } from "@/lib/useUnsavedWarning";
import { uniqueUsers } from "@/lib/presence";
import { Grid } from "./grid/Grid";
import { GridSkeleton } from "./Skeletons";
import { BenchPanel } from "./grid/BenchPanel";
import { PresenceBar } from "./PresenceBar";
import { ShareDialog } from "./ShareDialog";
import { HistoryPanel } from "./history/HistoryPanel";

/** With a docId: synced, server-backed table. Without: the Week 1 browser-only table. */
export function Workspace({ docId }: { docId?: string }) {
  const { data: session, status: auth } = useSession();
  const userId = session?.user?.id;
  const sync = useMemo(() => (docId ? { url: SERVER_URL, docId, getToken, userId } : null), [docId, userId]);
  const ready = !docId || auth === "authenticated";
  const storageName = docId ? `${session?.user?.id ?? "anon"}:${docId}` : "main";
  const state = useDoc(ready ? storageName : null, ready ? sync : null);
  const net = useSyncState(state?.provider ?? null);
  const presence = usePresence(state?.provider ?? null);
  const [paused, setPaused] = useState(false);
  const [sharing, setSharing] = useState(false);
  const [panel, setPanel] = useState<"activity" | "versions" | null>(null);
  const toggle = (view: "activity" | "versions") => setPanel((p) => (p === view ? null : view));

  // Table name for the header: the list saved on this device first (works offline), then the server.
  const [tableName, setTableName] = useState<string | null>(null);
  // Last known role, so Share can show before the connection answers. The server still enforces access.
  const [cachedRole, setCachedRole] = useState<string | null>(null);
  useEffect(() => {
    if (!docId || !userId) return;
    let alive = true;
    const cached = loadList(browserKV, userId)?.docs.find((d) => d.id === docId);
    if (cached) { setTableName(cached.name); setCachedRole(cached.role); }
    listDocs()
      .then((docs) => { const found = docs.find((d) => d.id === docId); if (alive && found) setTableName(found.name); })
      .catch(() => {});
    return () => { alive = false; };
  }, [docId, userId]);
  // Testing aid for the offline merge: the disconnect button only appears with ?offline=1 in the URL.
  const [offlineFlag, setOfflineFlag] = useState(false);
  useEffect(() => { setOfflineFlag(new URLSearchParams(window.location.search).get("offline") === "1"); }, []);
  // The 10,000-row benchmark writes to the table, so on a real (synced) table it only appears with ?bench=1 in the URL.
  const [benchFlag, setBenchFlag] = useState(false);
  useEffect(() => { setBenchFlag(new URLSearchParams(window.location.search).get("bench") === "1"); }, []);
  const scrollHook = useRef<() => void>(() => {});

  const wipeLocalAndReload = async () => {
    await new Promise<void>((res) => {
      const req = indexedDB.deleteDatabase(`collab-db:${storageName}`);
      req.onsuccess = req.onerror = req.onblocked = () => res();
    });
    location.reload();
  };

  // The server refused a write (READ_ONLY): our local copy has drifted from what it accepted,
  // so throw it away and load the server's version. Guarded so it can never loop.
  const readOnlyError = net?.lastError?.code === "READ_ONLY";
  useEffect(() => {
    if (!readOnlyError) return;
    const key = `collab-db:resync:${storageName}`;
    const last = Number(sessionStorage.getItem(key) ?? 0);
    if (Date.now() - last < 30_000) return;
    sessionStorage.setItem(key, String(Date.now()));
    void wipeLocalAndReload();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [readOnlyError]);

  const togglePaused = () => {
    if (!state?.provider) return;
    if (paused) state.provider.resume();
    else state.provider.pause();
    setPaused(!paused);
  };

  const others = uniqueUsers(presence).filter((u) => u.id !== net?.me?.id);
  const forbidden = net?.lastError?.code === "FORBIDDEN";
  // Closing the tab with changes the server may not have is how offline edits get lost: make the browser ask first.
  useUnsavedWarning(!!net && (net.pending > 0 || net.unsynced > 0));
  const showBench = (!docId || benchFlag) && net?.role !== "viewer";
  const waiting = net && net.unsynced > 0 ? ` · ${net.unsynced} waiting` : "";
  const label = !docId
    ? "Saved in this browser"
    : !net ? "Opening…"
    : net.status === "synced" ? (net.pending > 0 ? "Saving…" : "Synced")
    : net.status === "syncing" ? `Syncing…${waiting}`
    : net.status === "connecting" ? `Connecting…${waiting}`
    : net.unsynced > 0 ? `Offline · ${net.unsynced} change${net.unsynced === 1 ? "" : "s"} saved on this device`
    : "Offline: edits are saved on this device";
  const tone = !net ? "" : net.status === "synced" && net.pending === 0 ? "ok" : net.status === "offline" ? "off" : "warn";

  return (
    <main className="shell work">

      <header className="top">
        <div className="title">
          {docId && (
            <Link href="/" className="btn back-btn" aria-label="All tables" title="Back to tables">
              <ArrowLeftIcon className="icon" aria-hidden />
            </Link>
          )}
          <h1>{!docId ? "Local table" : tableName ?? (state?.status === "ready" ? "Untitled table" : <span className="skel" style={{ width: 160, height: 18 }} aria-hidden />)}</h1>
          <span className={`sync ${tone}`} role="status">{label}</span>
          {net?.role && <span className="role">{net.role}</span>}
        </div>
        <div className="actions">
          <PresenceBar me={net?.me ?? null} others={others} />
          {offlineFlag && state?.provider && <button className="btn" onClick={togglePaused}>{paused ? "Go online" : "Go offline"}</button>}
          {docId && <button className="btn" onClick={() => toggle("activity")} aria-pressed={panel === "activity"}><ClockIcon className="icon" aria-hidden />History</button>}
          {docId && <button className="btn" onClick={() => toggle("versions")} aria-pressed={panel === "versions"}><Square3Stack3DIcon className="icon" aria-hidden />Versions</button>}
          {(net?.role ?? cachedRole) === "owner" && <button className="btn primary" onClick={() => setSharing(true)}><ShareIcon className="icon" aria-hidden />Share</button>}
        </div>
      </header>

      {forbidden && <p className="banner" role="alert">You don’t have access to this table (or it was just removed from you). Ask its owner to share it with you.</p>}
      {net?.role === "viewer" && <p className="banner">View only: you can follow along, but you can’t edit this table.</p>}

      {state?.status === "ready" && !forbidden ? (
        <>
          <div className="workarea">
            <Grid doc={state.doc} provider={state.provider} readOnly={net?.role === "viewer"} onScrollFrame={() => scrollHook.current()} />
            {panel && docId && <HistoryPanel view={panel} docId={docId} canWrite={net?.role === "owner" || net?.role === "editor"} canDelete={net?.role === "owner"} othersOnline={others.length} />}
          </div>
          {showBench && <BenchPanel doc={state.doc} registerScroll={(fn) => (scrollHook.current = fn)} />}
        </>
      ) : !forbidden ? (
        <div className="workarea"><GridSkeleton /></div>
      ) : null}
      {sharing && docId && <ShareDialog docId={docId} onClose={() => setSharing(false)} />}
    </main>
  );
}