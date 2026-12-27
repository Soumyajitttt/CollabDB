"use client";

import { ArrowPathIcon, TrashIcon } from "@heroicons/react/24/outline";
import { useCallback, useEffect, useRef, useState } from "react";
import { useSession } from "next-auth/react";
import { versionCache } from "@/lib/panelCache";
import type { RestorePreview, RestoreResult, VersionInfo } from "@collab/shared";
import { deleteVersion, listVersions, previewRestore, restoreVersion, saveVersion } from "@/lib/api";
import { timeAgo } from "@/lib/activityText";
import { DeleteDialog } from "../DeleteDialog";
import { toast } from "../Toaster";
import { RestoreDialog } from "./RestoreDialog";

// Backups made by a restore are labelled after what was restored, which nests on every restore. Show the innermost name once.
function describe(label: string) {
  let target = label;
  let m: RegExpMatchArray | null;
  while ((m = target.match(/^(?:Auto-saved before|Before) restoring ["“](.*)["”]$/))) target = m[1]!;
  return target === label ? { title: label, detail: null } : { title: "Backup before restore", detail: `Restoring ${target}` };
}

export function VersionPanel({ docId, canWrite, canDelete, othersOnline }: { docId: string; canWrite: boolean; canDelete: boolean; othersOnline: number }) {
  const { data: session } = useSession();
  const cacheKey = `${session?.user?.id}:${docId}`;
  const [versions, setVersions] = useState<VersionInfo[] | null>(() => versionCache.get(cacheKey) ?? null);
  const [label, setLabel] = useState("");
  const [busy, setBusy] = useState(false);
  const [restoring, setRestoring] = useState<VersionInfo | null>(null);
  const [deleting, setDeleting] = useState<VersionInfo | null>(null);
  const [preview, setPreview] = useState<RestorePreview | null | "error">(null);
  const [message, setMessage] = useState<string | null>(null);

  const removing = useRef(new Set<string>()); // hidden while their deletion is still in flight

  const refresh = useCallback(() => {
    listVersions(docId).then((all) => {
      const v = all.filter((x) => !removing.current.has(x.id));
      versionCache.set(cacheKey, v);
      setVersions(v);
    }).catch(() => setMessage("Can’t reach the server."));
  }, [docId, cacheKey]);
  useEffect(refresh, [refresh]);

  const run = async <T,>(fn: () => Promise<T>, done?: (r: T) => string) => {
    setBusy(true);
    setMessage(null);
    try {
      const r = await fn();
      if (done) toast(done(r));
      refresh();
    } catch {
      setMessage("That did not work. Are you online?");
    } finally {
      setBusy(false);
    }
  };

  const openRestore = (v: VersionInfo) => {
    setRestoring(v);
    setPreview(null);
    previewRestore(docId, v.id).then(setPreview).catch(() => setPreview("error"));
  };

  const confirmRestore = async (saveCurrent: boolean) => {
    if (!restoring) return;
    await run(
      () => restoreVersion(docId, restoring.id, saveCurrent),
      (r: RestoreResult) => (r.savedCopy ? `Restored. The previous state was saved as “${r.savedCopy.label}”.` : r.changed ? "Restored." : "Nothing needed to change."),
    );
    setRestoring(null);
  };

  /** Optimistic: the version goes at once and comes back if the server refuses. */
  const remove = async (version: VersionInfo) => {
    setMessage(null);
    removing.current.add(version.id);
    setVersions((list) => {
      const left = list && list.filter((x) => x.id !== version.id);
      if (left) versionCache.set(cacheKey, left);
      return left;
    });
    toast("Version deleted.");
    // Not awaited, so the dialog closes straight away.
    void deleteVersion(docId, version.id).then(
      () => { removing.current.delete(version.id); },
      () => {
        removing.current.delete(version.id);
        const failed = `Could not delete “${version.label}”.`;
        setMessage(failed);
        toast(failed);
        setVersions((list) => list && (list.some((x) => x.id === version.id) ? list : [version, ...list]));
        refresh(); // puts it back in its proper place
      },
    );
  };

  return (
    <div>
      {canWrite && (
        <form className="version-save" onSubmit={(e) => { e.preventDefault(); void run(async () => { await saveVersion(docId, label); setLabel(""); }, () => "Version saved."); }}>
          <input value={label} onChange={(e) => setLabel(e.target.value)} placeholder="Name this version (optional)" maxLength={100} aria-label="Version name" />
          <button className="btn primary" disabled={busy}>Save version</button>
        </form>
      )}
      {message && <p className="muted small" role="status">{message}</p>}
      {versions === null && <p className="muted">Loading…</p>}
      {versions?.length === 0 && <p className="muted">No saved versions yet.</p>}
      <ul className="versions">
        {versions?.map((v) => {
          const { title, detail } = describe(v.label);
          return (
            <li key={v.id}>
              <div className="version-head" title={v.label}>
                <strong className="version-name">{title}{v.source === "restore" && <span className="tag-auto" title="Saved automatically when a version was restored">auto</span>}</strong>
                {detail && <span className="version-detail">{detail}</span>}
                <span className="muted small">{v.createdBy ?? "Someone"} · {timeAgo(v.createdAt)}</span>
              </div>
              {canWrite && (
                <button className="btn version-restore" disabled={busy} onClick={() => openRestore(v)}>
                  <ArrowPathIcon className="icon" aria-hidden />Restore
                </button>
              )}
              {canDelete && (
                <button className="row-action" disabled={busy} aria-label={`Delete version ${title}`} title="Delete version" onClick={() => setDeleting(v)}>
                  <TrashIcon className="icon" aria-hidden />
                </button>
              )}
            </li>
          );
        })}
      </ul>

      {deleting && (
        <DeleteDialog
          title="Delete this version?"
          message={`“${deleting.label}” will be removed for everyone. The table itself does not change. This cannot be undone.`}
          onConfirm={() => remove(deleting)}
          onClose={() => setDeleting(null)}
        />
      )}

      {restoring && (
        <RestoreDialog
          label={restoring.label}
          preview={preview}
          othersOnline={othersOnline}
          busy={busy}
          onConfirm={(save) => void confirmRestore(save)}
          onCancel={() => setRestoring(null)}
        />
      )}
    </div>
  );
}