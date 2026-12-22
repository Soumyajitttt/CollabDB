"use client";

import { useEffect, useRef, useState } from "react";
import type { RestorePreview } from "@collab/shared";

interface Props {
  label: string;
  /** null = still loading, "error" = could not be computed (restoring is still allowed). */
  preview: RestorePreview | null | "error";
  /** How many OTHER people have the table open right now. */
  othersOnline: number;
  busy: boolean;
  onConfirm: (saveCurrent: boolean) => void;
  onCancel: () => void;
}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

function describe(p: RestorePreview): string {
  const parts = [
    p.cells > 0 ? plural(p.cells, "cell", "cells") : "",
    p.rows > 0 ? plural(p.rows, "row", "rows") : "",
    p.columns > 0 ? plural(p.columns, "column", "columns") : "",
  ].filter(Boolean);
  return parts.length ? `This will change ${parts.join(", ")}.` : "This will change a few table settings.";
}

export function RestoreDialog({ label, preview, othersOnline, busy, onConfirm, onCancel }: Props) {
  const ref = useRef<HTMLDialogElement>(null);
  const [saveCurrent, setSaveCurrent] = useState(true); // the safe choice is the default

  useEffect(() => { ref.current?.showModal?.(); }, []);

  const nothingToDo = preview !== null && preview !== "error" && !preview.changed;

  return (
    <dialog ref={ref} className="dialog" onClose={onCancel} aria-labelledby="restore-title">
      <h2 id="restore-title">Restore “{label}”?</h2>
      <p>The table will be changed to match this version.</p>

      <p role="status">
        {preview === null && "Checking what would change…"}
        {preview === "error" && "Couldn’t check what would change. You can still restore."}
        {nothingToDo && "The table already matches this version. There is nothing to restore."}
        {preview !== null && preview !== "error" && preview.changed && describe(preview)}
      </p>

      {!nothingToDo && (
        <p className="warn-line">
          This changes the table for <strong>everyone who has it open</strong>
          {othersOnline > 0 ? ` (${plural(othersOnline, "other person is", "other people are")} here right now)` : ""}.
        </p>
      )}

      {!nothingToDo && (
        <div className="check-block">
          <label className="check-row">
            <input type="checkbox" checked={saveCurrent} onChange={(e) => setSaveCurrent(e.target.checked)} />
            <span>Also save the current state first, as an automatic version</span>
          </label>
          {saveCurrent ? (
            <p className="muted small">It will be saved as “Auto-saved before restoring “{label}””, so you can come back to it.</p>
          ) : (
            <p className="form-error" role="alert">Without this copy you will not be able to get the current state back.</p>
          )}
        </div>
      )}

      <div className="dialog-foot">
        <button className="btn ghost" onClick={() => ref.current?.close()} disabled={busy}>Cancel</button>
        <button className={saveCurrent ? "btn primary" : "btn danger"} disabled={busy || nothingToDo} onClick={() => onConfirm(saveCurrent)}>
          {busy ? "Restoring…" : saveCurrent ? "Restore" : "Restore without a copy"}
        </button>
      </div>
    </dialog>
  );
}
