"use client";

import { useEffect, useRef, useState } from "react";
import { signOut } from "next-auth/react";
import { browserIDB, browserKV } from "@/lib/browserStorage";
import { isPersonalDevice, listDirty, loadList, setPersonalDevice, wipeUserData } from "@/lib/localData";

/**
 * The ONLY place that deletes this device's offline copies. Being logged out any other way
 * (session expired, cookie cleared) leaves them alone, so unsent edits can never vanish by accident.
 */
export function SignOutDialog({ userId, onClose }: { userId: string; onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  const [personal, setPersonal] = useState(() => isPersonalDevice(browserKV));
  const [mode, setMode] = useState<"keep" | "remove">(() => (isPersonalDevice(browserKV) ? "keep" : "remove"));
  const [busy, setBusy] = useState(false);

  useEffect(() => { ref.current?.showModal(); }, []);

  // Tables with changes the server may not have yet, by name where we know it.
  const names = new Map((loadList(browserKV, userId)?.docs ?? []).map((d) => [d.id, d.name]));
  const unsent = listDirty(browserKV, userId).map((id) => names.get(id) ?? "a table (name unknown)");

  const go = async () => {
    setBusy(true);
    setPersonalDevice(browserKV, personal); // remember what kind of device this is
    if (mode === "remove") await wipeUserData(browserKV, browserIDB, userId);
    await globalThis.caches?.delete("collab-shell-v1"); // saved pages and session
    await signOut({ callbackUrl: "/login" });
  };

  return (
    <dialog ref={ref} className="dialog" onClose={onClose} aria-labelledby="signout-title">
      <h2 id="signout-title">Sign out</h2>

      <label className="check-row">
        <input type="checkbox" checked={personal} onChange={(e) => { setPersonal(e.target.checked); if (!e.target.checked) setMode("remove"); }} />
        <span>This is my personal device</span>
      </label>

      <fieldset className="choices">
        <legend className="muted small">What should happen to your offline copies on this device?</legend>
        <label className="check-row">
          <input type="radio" name="mode" checked={mode === "remove"} onChange={() => setMode("remove")} />
          <span><strong>Remove them</strong> <span className="muted small">(recommended on shared or public computers)</span></span>
        </label>
        <label className={personal ? "check-row" : "check-row disabled"}>
          <input type="radio" name="mode" disabled={!personal} checked={mode === "keep"} onChange={() => setMode("keep")} />
          <span><strong>Keep them</strong> <span className="muted small">so you can work offline after signing in again{personal ? "" : " (tick “personal device” first)"}</span></span>
        </label>
      </fieldset>

      {mode === "remove" && unsent.length > 0 && (
        <div className="banner warn-box" role="alert">
          <strong>These tables have changes that may not have reached the server:</strong>
          <ul>{unsent.map((n, i) => <li key={i}>{n}</li>)}</ul>
          Removing the copies on this device will lose those changes. Cancel and reconnect first, or choose “Keep them”.
        </div>
      )}

      <div className="dialog-foot">
        <button className="btn ghost" onClick={() => ref.current?.close()} disabled={busy}>Cancel</button>
        <button className={mode === "remove" && unsent.length > 0 ? "btn danger" : "btn primary"} onClick={() => void go()} disabled={busy}>
          {busy ? "Signing out…" : mode === "keep" ? "Sign out, keep copies" : unsent.length > 0 ? "Remove anyway and sign out" : "Sign out and remove copies"}
        </button>
      </div>
    </dialog>
  );
}
