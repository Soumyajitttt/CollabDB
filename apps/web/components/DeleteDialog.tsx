"use client";

import { useEffect, useRef, useState } from "react";

/** "Are you sure?" for things that cannot be brought back. */
export function DeleteDialog({ title, message, onConfirm, onClose }: {
  title: string; message: string; onConfirm: () => Promise<void>; onClose: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);

  useEffect(() => { ref.current?.showModal(); }, []);

  const go = async () => {
    setBusy(true);
    setFailed(false);
    try {
      await onConfirm();
      onClose();
    } catch {
      setFailed(true);
      setBusy(false);
    }
  };

  return (
    <dialog ref={ref} className="dialog" onClose={onClose} aria-labelledby="delete-title">
      <h2 id="delete-title">{title}</h2>
      <p>{message}</p>
      {failed && <p className="form-error" role="alert">That did not work. Are you online?</p>}
      <div className="dialog-foot">
        <button className="btn ghost" onClick={() => ref.current?.close()} disabled={busy}>Cancel</button>
        <button className="btn danger" onClick={() => void go()} disabled={busy}>{busy ? "Deleting…" : "Delete"}</button>
      </div>
    </dialog>
  );
}