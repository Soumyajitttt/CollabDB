"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { ArrowRightStartOnRectangleIcon, MagnifyingGlassIcon, PlusIcon, TableCellsIcon, TrashIcon } from "@heroicons/react/24/outline";
import { useSession } from "next-auth/react";
import { colorForUser, initials, type DocSummary, type MemberInfo } from "@collab/shared";
import { createDocument, deleteDocument, listDocs, listMembers } from "@/lib/api";
import { browserIDB, browserKV } from "@/lib/browserStorage";
import { forgetDoc, loadList, saveList, tablesOnDevice } from "@/lib/localData";
import { TableListSkeleton } from "./Skeletons";
import { DeleteDialog } from "./DeleteDialog";
import { SignOutDialog } from "./SignOutDialog";

type Item = Pick<DocSummary, "id" | "name" | "role">;

const MAX_AVATARS = 4;

/** Overlapping avatars; anyone past the first few is counted in a "+N" circle. */
function MemberStack({ members }: { members?: MemberInfo[] }) {
  if (!members) return <span className="doccard-members" />; // loading, offline or failed
  const extra = members.length - MAX_AVATARS;
  return (
    <span className="doccard-members">
      <span className="avatars" role="img" aria-label={`Members: ${members.map((m) => m.name).join(", ")}`}>
        {members.slice(0, MAX_AVATARS).map((m) => (
          <span key={m.userId} className="avatar" style={{ background: colorForUser(m.userId) }} title={m.name}>{initials(m.name)}</span>
        ))}
        {extra > 0 && <span className="avatar more" title={members.slice(MAX_AVATARS).map((m) => m.name).join(", ")}>+{extra}</span>}
      </span>
    </span>
  );
}

export function DocList() {
  const { data: session } = useSession();
  const userId = session?.user?.id;
  const [docs, setDocs] = useState<Item[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [savedAt, setSavedAt] = useState<number | null>(null); // set when the list below is the saved copy
  const [name, setName] = useState("");
  const [query, setQuery] = useState("");
  const [opening, setOpening] = useState<string | null>(null);
  const [signingOut, setSigningOut] = useState(false);
  const [onDevice, setOnDevice] = useState<Set<string>>(new Set()); // only meaningful for the saved list
  const [notHere, setNotHere] = useState<string | null>(null);

  const nameRef = useRef<HTMLInputElement>(null);
  const [deleting, setDeleting] = useState<Item | null>(null);
  const [members, setMembers] = useState<Record<string, MemberInfo[]>>({}); // by table id

  // One request per table that has no members loaded yet. Skipped for the saved (offline) list.
  useEffect(() => {
    if (!docs || savedAt !== null) return;
    for (const { id } of docs) {
      if (members[id]) continue;
      listMembers(id)
        .then((m) => setMembers((all) => ({ ...all, [id]: m })))
        .catch(() => {}); // the row just shows no avatars
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- re-run only when the list changes
  }, [docs, savedAt]);

  useEffect(() => {
    if (!userId) return;
    let alive = true;
    listDocs()
      .then((d) => {
        if (!alive) return;
        setDocs(d);
        setSavedAt(null);
        setError(null);
        saveList(browserKV, userId, d); // id, name and role only
      })
      .catch(async () => {
        if (!alive) return;
        // Server or database unreachable: fall back to the last list saved for THIS user on this device.
        const cached = loadList(browserKV, userId);
        if (cached) {
          const here = await tablesOnDevice(browserKV, browserIDB, userId);
          if (!alive) return;
          setOnDevice(here);
          setDocs(cached.docs);
          setSavedAt(cached.savedAt);
        } else {
          setError("Could not load your documents. Is the server running?");
        }
      });
    return () => { alive = false; };
  }, [userId]);

  async function create(e: React.FormEvent) {
    e.preventDefault();
    if (!name.trim()) return;
    try {
      const doc = await createDocument(name.trim());
      setDocs((d) => [doc, ...(d ?? [])]);
      setName("");
      setError(null);
    } catch {
      setError("Could not create the document. You need to be online to create one.");
    }
  }

  async function remove(id: string) {
    await deleteDocument(id);
    const left = (docs ?? []).filter((d) => d.id !== id);
    setDocs(left);
    if (userId) {
      saveList(browserKV, userId, left);
      void forgetDoc(browserKV, browserIDB, userId, id);
    }
  }

  const shown = docs?.filter((d) => d.name.toLowerCase().includes(query.trim().toLowerCase()));

  return (
    <div className="home">
      <aside className="home-side">
        <span className="brand">CollabDB</span>
        <Link href="/" className="home-link" aria-current="page"><TableCellsIcon className="icon" aria-hidden />Tables</Link>
        <div className="home-user">
          <div className="home-who">
            {userId && <span className="avatar" style={{ background: colorForUser(userId) }} aria-hidden>{initials(session?.user?.name ?? "")}</span>}
            <span className="home-username">{session?.user?.name ?? ""}</span>
          </div>
          <button className="btn" onClick={() => setSigningOut(true)} disabled={!userId}>
            <ArrowRightStartOnRectangleIcon className="icon" aria-hidden />Sign out
          </button>
        </div>
      </aside>

      <main className="home-main">
        <h1>Your tables</h1>

        <div className="home-bar">
          <label className="home-field">
            <MagnifyingGlassIcon className="icon muted" aria-hidden />
            <input type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search tables" aria-label="Search tables" />
          </label>
          <form className="newdoc" onSubmit={create}>
            <input ref={nameRef} value={name} onChange={(e) => setName(e.target.value)} placeholder="Name a new table" maxLength={100} aria-label="New table name" />
            <button className="btn primary" disabled={!name.trim() || savedAt !== null}><PlusIcon className="icon" aria-hidden />Create table</button>
          </form>
        </div>

        {savedAt !== null && (
          <p className="banner" role="status">
            You’re offline, or the server can’t be reached. This is the list saved on {new Date(savedAt).toLocaleString()}; it may be out of date.
          </p>
        )}
        {error && <p className="form-error" role="alert">{error}</p>}

        <div className="home-table">
          {docs?.length !== 0 && <div className="home-cols"><span>Name</span><span>Members</span><span>Your role</span><i className="row-action" aria-hidden /></div>}
          {docs === null && !error && <TableListSkeleton />}
          {docs?.length === 0 && (
            <div className="home-empty">
              <TableCellsIcon className="home-empty-icon" aria-hidden />
              <h2>No tables yet</h2>
              <p>{savedAt === null ? "Create your first table and edit with others." : "Connect to the server to create your first table."}</p>
              {savedAt === null && (
                <button type="button" className="btn primary" onClick={() => nameRef.current?.focus()}>
                  <PlusIcon className="icon" aria-hidden />Create your first table
                </button>
              )}
            </div>
          )}
          {!!docs?.length && shown?.length === 0 && <p className="home-note">No table matches “{query.trim()}”.</p>}
          <ul>
            {shown?.map((d) => (
          <li key={d.id}>
            {savedAt !== null && !onDevice.has(d.id) ? (
              // Opening it offline would show an empty grid, as if the table had no data.
              <>
                <button type="button" className="doccard" onClick={() => setNotHere(d.id)}>
                  <TableCellsIcon className="icon muted" aria-hidden />
                  <span className="doccard-name">{d.name}</span>
                  <MemberStack />
                  <span className="muted small">Not on this device</span>
                </button>
                {notHere === d.id && (
                  <p className="form-error" role="alert">This table can’t be opened offline on this device. Open it once while connected first.</p>
                )}
              </>
            ) : (
              <Link
                href={`/doc/${d.id}`}
                className="doccard"
                aria-busy={opening === d.id}
                onClick={(e) => {
                  if (e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return; // opening in a new tab
                  setOpening(d.id);
                }}
              >
                <TableCellsIcon className="icon muted" aria-hidden />
                  <span className="doccard-name">{d.name}</span>
                <MemberStack members={members[d.id]} />
                {opening === d.id ? <span className="muted small">Opening…</span> : <span className="pill">{d.role}</span>}
              </Link>
            )}
            {d.role === "owner" && savedAt === null ? (
              <button type="button" className="row-action" aria-label={`Delete table ${d.name}`} title="Delete table" onClick={() => setDeleting(d)}>
                <TrashIcon className="icon" aria-hidden />
              </button>
            ) : <span className="row-action" />}
          </li>
        ))}
          </ul>
        </div>
      {deleting && (
        <DeleteDialog
          title={`Delete “${deleting.name}”?`}
          message="The table, its versions and its history will be removed for everyone it is shared with. This cannot be undone."
          onConfirm={() => remove(deleting.id)}
          onClose={() => setDeleting(null)}
        />
      )}
      {signingOut && userId && <SignOutDialog userId={userId} onClose={() => setSigningOut(false)} />}
      </main>
    </div>
  );
}