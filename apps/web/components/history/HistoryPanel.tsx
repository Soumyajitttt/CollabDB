"use client";

import { useState } from "react";
import { ActivityFeed } from "./ActivityFeed";
import { VersionPanel } from "./VersionPanel";

export function HistoryPanel({ docId, canWrite, othersOnline, onClose }: { docId: string; canWrite: boolean; othersOnline: number; onClose: () => void }) {
  const [tab, setTab] = useState<"activity" | "versions">("activity");
  return (
    <aside className="sidepanel" aria-label="History">
      <div className="sidepanel-head">
        <div role="tablist" className="tabs">
          <button role="tab" aria-selected={tab === "activity"} className={tab === "activity" ? "tab on" : "tab"} onClick={() => setTab("activity")}>Activity</button>
          <button role="tab" aria-selected={tab === "versions"} className={tab === "versions" ? "tab on" : "tab"} onClick={() => setTab("versions")}>Versions</button>
        </div>
        <button className="icon-btn always" aria-label="Close history" onClick={onClose}>×</button>
      </div>
      <div className="sidepanel-body">
        {tab === "activity" ? <ActivityFeed docId={docId} /> : <VersionPanel docId={docId} canWrite={canWrite} othersOnline={othersOnline} />}
      </div>
    </aside>
  );
}
