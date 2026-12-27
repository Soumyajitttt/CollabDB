"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useSession } from "next-auth/react";
import type { InvitationInfo } from "@collab/shared";
import { acceptInvitation, ApiError, listInvitations, rejectInvitation } from "@/lib/api";
import { listCache } from "@/lib/listCache";
import { Notice } from "./Notice";
import { toast } from "./Toaster";
import { HomeSidebar } from "./HomeSidebar";

const OFFLINE = "offline";

export function InvitationList() {
  const { data: session } = useSession();
  const userId = session?.user?.id;
  const [items, setItems] = useState<InvitationInfo[] | null>(() => listCache(userId).invitations ?? null);
  const answered = useRef(new Set<string>()); // a slower list request must not bring these back
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [joined, setJoined] = useState<InvitationInfo | null>(null);

  useEffect(() => {
    if (!userId) return;
    const cached = listCache(userId).invitations;
    if (cached) setItems((all) => all ?? cached);
    listInvitations()
      .then((list) => setItems(list.filter((i) => !answered.current.has(i.docId))))
      .catch(() => setError(OFFLINE));
  }, [userId]);

  useEffect(() => {
    if (items) listCache(userId).invitations = items;
  }, [userId, items]);

  async function answer(inv: InvitationInfo, accept: boolean) {
    setBusy(inv.docId);
    setError(null);
    setJoined(null);
    try {
      await (accept ? acceptInvitation : rejectInvitation)(inv.docId);
      answered.current.add(inv.docId);
      setItems((all) => all?.filter((i) => i.docId !== inv.docId) ?? null);
      if (accept) setJoined(inv);
      else toast("Invitation declined.");
    } catch (e) {
      if (e instanceof ApiError && e.status === 404) {
        setItems((all) => all?.filter((i) => i.docId !== inv.docId) ?? null);
        setError("That invitation is no longer available.");
      } else {
        setError("That did not work. Try again.");
      }
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="home">
      <HomeSidebar current="invitations" count={items?.length ?? 0} />
      <main className="home-main">
        <h1>Invitations</h1>
        {error === OFFLINE ? (
          <Notice tone="offline" title="You’re offline, or the server can’t be reached">Invitations may be out of date. Reload once you’re connected.</Notice>
        ) : error && <Notice tone="error" title={error} />}
        {joined && (
          <Notice tone="ok" title={`You joined “${joined.docName}”`} action={<Link className="btn primary" href={`/doc/${joined.docId}`}>Open table</Link>}>
            It’s now in your tables.
          </Notice>
        )}
        {items === null && !error && <p className="muted">Loading…</p>}
        {items?.length === 0 && (
          <div className="home-empty">
            <h2>No pending invitations</h2>
            <p>When someone shares a table with you, it shows up here.</p>
          </div>
        )}
        <ul className="invites">
          {items?.map((i) => (
            <li key={i.docId}>
              <div className="invite-text">
                <strong>{i.docName}</strong>
                <span className="muted small">
                  {i.invitedByName} ({i.invitedByEmail}) invited you to {i.role === "editor" ? "edit" : "view"}
                </span>
              </div>
              <button className="btn primary" disabled={busy !== null} onClick={() => void answer(i, true)}>Accept</button>
              <button className="btn" disabled={busy !== null} onClick={() => void answer(i, false)}>Reject</button>
            </li>
          ))}
        </ul>
      </main>
    </div>
  );
}
