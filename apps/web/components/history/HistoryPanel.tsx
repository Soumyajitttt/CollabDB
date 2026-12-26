"use client";

import { useEffect, useState } from "react";
import { ActivityFeed } from "./ActivityFeed";
import { VersionPanel } from "./VersionPanel";

const MIN_W = 260;
const MAX_W = 640;
const WIDTH_KEY = "collab-db:panel-width";
const clamp = (w: number) => Math.max(MIN_W, Math.min(w, MAX_W, window.innerWidth * 0.6));

export function HistoryPanel({ view, docId, canWrite, canDelete, othersOnline }: { view: "activity" | "versions"; docId: string; canWrite: boolean; canDelete: boolean; othersOnline: number }) {
  const title = view === "activity" ? "History" : "Versions";
  // Remembered across close/reopen and page reloads. The panel only mounts after a click, so storage is available.
  const [width, setWidth] = useState(() => {
    try { return clamp(Number(localStorage.getItem(WIDTH_KEY)) || 320); } catch { return 320; }
  });
  useEffect(() => {
    try { localStorage.setItem(WIDTH_KEY, String(width)); } catch { /* storage blocked: width lasts until the panel closes */ }
  }, [width]);
  return (
    <aside className="sidepanel" aria-label={title} style={{ "--panel-w": `${width}px` } as React.CSSProperties}>
      <div
        className="resizer"
        role="separator"
        aria-orientation="vertical"
        aria-label="Resize panel"
        aria-valuenow={width}
        aria-valuemin={MIN_W}
        aria-valuemax={MAX_W}
        tabIndex={0}
        onPointerDown={(e) => { e.preventDefault(); e.currentTarget.setPointerCapture(e.pointerId); }}
        onPointerMove={(e) => {
          if (!e.currentTarget.hasPointerCapture(e.pointerId)) return;
          const right = e.currentTarget.parentElement!.getBoundingClientRect().right;
          setWidth(clamp(right - e.clientX));
        }}
        onKeyDown={(e) => {
          if (e.key === "ArrowLeft") setWidth((w) => clamp(w + 20));
          if (e.key === "ArrowRight") setWidth((w) => clamp(w - 20));
        }}
      />
      <div className="sidepanel-head">
        <h2>{title}</h2>
      </div>
      <div className="sidepanel-body">
        {view === "activity" ? <ActivityFeed docId={docId} /> : <VersionPanel docId={docId} canWrite={canWrite} canDelete={canDelete} othersOnline={othersOnline} />}
      </div>
    </aside>
  );
}