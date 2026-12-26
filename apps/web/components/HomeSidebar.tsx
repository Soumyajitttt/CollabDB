"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { ArrowRightStartOnRectangleIcon, EnvelopeIcon, TableCellsIcon } from "@heroicons/react/24/outline";
import { useSession } from "next-auth/react";
import { colorForUser, initials } from "@collab/shared";
import { listInvitations } from "@/lib/api";
import { listCache } from "@/lib/listCache";
import { SignOutDialog } from "./SignOutDialog";

/** Left bar shared by the tables and invitations pages. Pass `count` if the page already knows it. */
export function HomeSidebar({ current, count }: { current: "tables" | "invitations"; count?: number }) {
  const { data: session } = useSession();
  const userId = session?.user?.id;
  const [fetched, setFetched] = useState(() => listCache(userId).invitations?.length ?? 0);
  const [signingOut, setSigningOut] = useState(false);

  useEffect(() => {
    if (!userId || current === "invitations") return;
    listInvitations()
      .then((i) => {
        listCache(userId).invitations = i;
        setFetched(i.length);
      })
      .catch(() => {});
  }, [userId, current]);

  const pending = count ?? fetched;

  return (
    <aside className="home-side">
      <span className="brand">CollabDB</span>
      <Link href="/" className="home-link" aria-current={current === "tables" ? "page" : undefined}>
        <TableCellsIcon className="icon" aria-hidden />Tables
      </Link>
      <Link href="/invitations" className="home-link" aria-current={current === "invitations" ? "page" : undefined}>
        <EnvelopeIcon className="icon" aria-hidden />Invitations
        {pending > 0 && <span className="count">{pending}</span>}
      </Link>
      <div className="home-user">
        <div className="home-who">
          {userId && <span className="avatar" style={{ background: colorForUser(userId) }} aria-hidden>{initials(session?.user?.name ?? "")}</span>}
          <span className="home-username">{session?.user?.name ?? ""}</span>
        </div>
        <button className="btn" onClick={() => setSigningOut(true)} disabled={!userId}>
          <ArrowRightStartOnRectangleIcon className="icon" aria-hidden />Sign out
        </button>
      </div>
      {signingOut && userId && <SignOutDialog userId={userId} onClose={() => setSigningOut(false)} />}
    </aside>
  );
}
