"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { colorForUser, initials, type MemberInfo } from "@collab/shared";
import { addMember, ApiError, cancelInvitation, listMembers, listSentInvitations, removeMember, updateMemberRole } from "@/lib/api";

import { toast } from "./Toaster";

type Role = "editor" | "viewer";

export function ShareDialog({ docId, onClose }: { docId: string; onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  const [members, setMembers] = useState<MemberInfo[] | null>(null);
  const [pending, setPending] = useState<MemberInfo[]>([]);
  const [email, setEmail] = useState("");
  const [role, setRole] = useState<Role>("editor");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const removing = useRef(new Set<string>()); // hidden while their removal is still in flight

  const refresh = useCallback(() => {
    listMembers(docId).then((m) => setMembers(m.filter((x) => !removing.current.has(x.userId)))).catch(() => setError("Could not load the member list."));
    // Only the owner may read these; for everyone else the list stays empty.
    listSentInvitations(docId).then((p) => setPending(p.filter((x) => !removing.current.has(x.userId)))).catch(() => setPending([]));
  }, [docId]);

  useEffect(() => {
    ref.current?.showModal();
    refresh();
  }, [refresh]);

  const run = async (fn: () => Promise<unknown>, done: string) => {
    setBusy(true);
    setError(null);
    try {
      await fn();
      toast(done);
      refresh();
    } catch (e) {
      const code = e instanceof ApiError ? e.code : "";
      setError(
        code === "USER_NOT_FOUND" ? "No account with that email. They need to register first."
        : code === "ALREADY_OWNER" ? "That person already owns this table."
        : code === "BAD_REQUEST" ? "Enter a valid email address."
        : "That did not work. Try again.",
      );
    } finally {
      setBusy(false);
    }
  };

  /** Optimistic removal of a member or invitation. On failure the person reappears with a clear warning. */
  const drop = async (person: MemberInfo, send: () => Promise<unknown>, invited: boolean) => {
    const setList = (change: (list: MemberInfo[]) => MemberInfo[]) =>
      invited ? setPending(change) : setMembers((m) => m && change(m));
    setError(null);
    removing.current.add(person.userId);
    setList((list) => list.filter((x) => x.userId !== person.userId));
    toast(invited ? `Invitation for ${person.name} cancelled.` : `${person.name} removed.`);
    try {
      await send();
      removing.current.delete(person.userId);
    } catch {
      removing.current.delete(person.userId);
      setList((list) => (list.some((x) => x.userId === person.userId) ? list : [...list, person]));
      const failed = invited ? `Could not cancel the invitation for ${person.name}.` : `Could not remove ${person.name}. They still have access.`;
      setError(failed);
      toast(failed);
    }
    refresh(); // the server has the final say
  };

  /** Optimistic role change: the dropdown and the toast update at once. */
  const changeRole = async (person: MemberInfo, next: Role) => {
    const setTo = (value: MemberInfo["role"]) =>
      setMembers((list) => list && list.map((x) => (x.userId === person.userId ? { ...x, role: value } : x)));
    setError(null);
    setTo(next);
    toast(`${person.name}’s role updated.`);
    setBusy(true); // one role change at a time, so two requests cannot land out of order
    try {
      await updateMemberRole(docId, person.userId, next);
    } catch {
      setTo(person.role);
      const failed = `Could not change ${person.name}’s role.`;
      setError(failed);
      toast(failed);
    } finally {
      setBusy(false);
    }
  };

  return (
    <dialog ref={ref} className="dialog" onClose={onClose} aria-labelledby="share-title">
      <h2 id="share-title">Share this table</h2>
      <form
        className="share-add"
        onSubmit={(e) => {
          e.preventDefault();
          if (!email.trim()) return;
          void run(async () => { await addMember(docId, email.trim(), role); setEmail(""); }, "Invite sent.");
        }}
      >
        <input type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="Email of an existing account" aria-label="Email" required />
        <select value={role} onChange={(e) => setRole(e.target.value as Role)} aria-label="Role">
          <option value="editor">Can edit</option>
          <option value="viewer">Can view</option>
        </select>
        <button className="btn primary" disabled={busy}>Invite</button>
      </form>
      {error && <p className="form-error" role="alert">{error}</p>}

      <ul className="members">
        {members === null && <li className="muted">Loading…</li>}
        {members?.map((m) => (
          <li key={m.userId}>
            <span className="avatar" style={{ background: colorForUser(m.userId) }} aria-hidden>{initials(m.name)}</span>
            <span className="member-name">{m.name}<span className="muted small"> {m.email}</span></span>
            {m.role === "owner" ? (
              <span className="pill">owner</span>
            ) : (
              <>
                <select value={m.role} disabled={busy} aria-label={`Role for ${m.name}`}
                  onChange={(e) => void changeRole(m, e.target.value as Role)}>
                  <option value="editor">Can edit</option>
                  <option value="viewer">Can view</option>
                </select>
                <button className="btn ghost" disabled={busy} onClick={() => void drop(m, () => removeMember(docId, m.userId), false)}>Remove</button>
              </>
            )}
          </li>
        ))}
      </ul>
      {pending.length > 0 && (
        <ul className="members" aria-label="Pending invitations">
          {pending.map((p) => (
            <li key={p.userId}>
              <span className="avatar" style={{ background: colorForUser(p.userId) }} aria-hidden>{initials(p.name)}</span>
              <span className="member-name">{p.name}<span className="muted small"> {p.email}</span></span>
              <span className="pill">{p.role}, pending</span>
              <button className="btn ghost" disabled={busy} onClick={() => void drop(p, () => cancelInvitation(docId, p.userId), true)}>Cancel</button>
            </li>
          ))}
        </ul>
      )}
      <div className="dialog-foot">
        <button className="btn" onClick={() => ref.current?.close()}>Done</button>
      </div>
    </dialog>
  );
}