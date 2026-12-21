"use client";

import { useCallback, useEffect, useState } from "react";
import type { VersionInfo } from "@collab/shared";
import { listVersions, restoreVersion, saveVersion } from "@/lib/api";
import { timeAgo } from "@/lib/activityText";

export function VersionPanel({ docId, canWrite }: { docId: string; canWrite: boolean }) {
  const [versions, setVersions] = useState<VersionInfo[] | null>(null);
  const [label, setLabel] = useState("");
  const [busy, setBusy] = useState(false);
  const [confirming, setConfirming] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  const refresh = useCallback(() => {
    listVersions(docId).then(setVersions).catch(() => setMessage("Can’t reach the server."));
  }, [docId]);
  useEffect(refresh, [refresh]);

  const run = async (fn: () => Promise<unknown>, done?: string) => {
    setBusy(true);
    setMessage(null);
    try {
      await fn();
      if (done) setMessage(done);
      refresh();
    } catch {
      setMessage("That did not work. Are you online?");
    } finally {
      setBusy(false);
      setConfirming(null);
    }
  };

  return (
    <div>
      {canWrite && (
        <form className="version-save" onSubmit={(e) => { e.preventDefault(); void run(async () => { await saveVersion(docId, label); setLabel(""); }, "Version saved."); }}>
          <input value={label} onChange={(e) => setLabel(e.target.value)} placeholder="Name this version (optional)" maxLength={100} aria-label="Version name" />
          <button className="btn primary" disabled={busy}>Save version</button>
        </form>
      )}
      {message && <p className="muted small" role="status">{message}</p>}
      {versions === null && <p className="muted">Loading…</p>}
      {versions?.length === 0 && <p className="muted">No saved versions yet.</p>}
      <ul className="versions">
        {versions?.map((v) => (
          <li key={v.id}>
            <div className="version-head">
              <strong className="version-name">{v.label}</strong>
              <span className="muted small">{v.createdBy ?? "Someone"} · {timeAgo(v.createdAt)}</span>
            </div>
            {canWrite && confirming !== v.id && <button className="btn" disabled={busy} onClick={() => setConfirming(v.id)}>Restore…</button>}
            {canWrite && confirming === v.id && (
              <div className="confirm">
                <p className="small">Make the table look like this version? Everything that exists now is saved first as “Before restoring…”, so you can come back.</p>
                <button className="btn primary" disabled={busy} onClick={() => void run(() => restoreVersion(docId, v.id), "Restored.")}>Restore</button>
                <button className="btn ghost" onClick={() => setConfirming(null)}>Cancel</button>
              </div>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}
