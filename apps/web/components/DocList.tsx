"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { MagnifyingGlassIcon, PlusIcon, TableCellsIcon, TrashIcon } from "@heroicons/react/24/outline";
import { useSession } from "next-auth/react";
import { colorForUser, initials, type DocSummary, type MemberInfo } from "@collab/shared";
import { createDocument, deleteDocument, listDocs, listMembers } from "@/lib/api";
import { browserIDB, browserKV } from "@/lib/browserStorage";
import { listCache } from "@/lib/listCache";
import { savePages } from "./OfflineShell";
import { forgetDoc, loadList, saveList, tablesOnDevice } from "@/lib/localData";
import { TableListSkeleton } from "./Skeletons";
import { DeleteDialog } from "./DeleteDialog";
import { Notice } from "./Notice";
import { toast } from "./Toaster";
import { HomeSidebar } from "./HomeSidebar";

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
  const [docs, setDocs] = useState<Item[] | null>(() => listCache(userId).docs ?? null);
  const [error, setError] = useState<string | null>(null);
  const [savedAt, setSavedAt] = useState<number | null>(null); // set when the list below is the saved copy
  const [name, setName] = useState("");
  const [query, setQuery] = useState("");
  const [opening, setOpening] = useState<string | null>(null);
  const [onDevice, setOnDevice] = useState<Set<string>>(new Set()); // only meaningful for the saved list
  const [notHere, setNotHere] = useState<string | null>(null);

  const nameRef = useRef<HTMLInputElement>(null);
  const [deleting, setDeleting] = useState<Item | null>(null);
  const [members, setMembers] = useState<Record<string, MemberInfo[]>>(() => listCache(userId).members); // by table id
  const asked = useRef(new Set<string>()); // members already requested on this visit
  const removed = useRef(new Set<string>()); // deleted here; a slower list request must not bring them back

  // One request per table on each visit; cached avatars show meanwhile. Skipped for the saved (offline) list.
  useEffect(() => {
    if (!docs || savedAt !== null) return;
    for (const { id } of docs) {
      if (asked.current.has(id)) continue;
      asked.current.add(id);
      listMembers(id)
        .then((m) => setMembers((all) => ({ ...all, [id]: m })))
        .catch(() => {}); // the row just shows no avatars
    }
    }, [docs, savedAt]);

  // Remember what the server sent (not the offline copy) for the next visit.
  useEffect(() => {
    const cache = listCache(userId);
    if (docs && savedAt === null) cache.docs = docs;
    Object.assign(cache.members, members);
  }, [userId, docs, members, savedAt]);

  useEffect(() => {
    if (!userId) return;
    let alive = true;
    let retry: ReturnType<typeof setTimeout> | undefined;
    let attempt = 0; // only the newest load may change the screen
    const cached = listCache(userId).docs;
    if (cached) setDocs((d) => d ?? cached);

    // The list last saved for THIS user on this device.
    const showSaved = async (mine: number) => {
      const saved = loadList(browserKV, userId);
      if (!saved) {
        if (alive && mine === attempt) setError("Could not load your documents. Is the server running?");
        return;
      }
      if (alive && mine === attempt) { setDocs(saved.docs); setSavedAt(saved.savedAt); setError(null); }
      const here = await tablesOnDevice(browserKV, browserIDB, userId);
      if (alive && mine === attempt) setOnDevice(here);
    };

    const load = () => {
      clearTimeout(retry);
      const mine = ++attempt;
      if (!navigator.onLine) return void showSaved(mine);
      // A dead connection can leave a request hanging for minutes, so don't wait for it to fail.
      const slow = setTimeout(() => { if (loadList(browserKV, userId)) void showSaved(mine); }, 3000);
      listDocs()
        .then((d) => {
          if (!alive || mine !== attempt) return;
          attempt++; // a still-running showSaved must not overwrite the fresh list
          const fresh = d.filter((x) => !removed.current.has(x.id));
          setDocs(fresh);
          setSavedAt(null);
          setError(null);
          saveList(browserKV, userId, fresh); // id, name and role only
          // Tables whose data is on this device also need their page, or opening them offline hangs.
          void tablesOnDevice(browserKV, browserIDB, userId)
            .then((here) => savePages(fresh.filter((x) => here?.has(x.id)).map((x) => `/doc/${x.id}`)))
            .catch(() => {});
        })
        .catch(() => {
          void showSaved(mine);
          // A sleeping server can take a minute to wake, so keep trying while the browser says we're online.
          if (alive && navigator.onLine) retry = setTimeout(load, 15_000);
        })
        .finally(() => clearTimeout(slow));
    };

    const goneOffline = () => void showSaved(++attempt);
    load();
    window.addEventListener("offline", goneOffline);
    window.addEventListener("online", load);
    return () => {
      alive = false;
      clearTimeout(retry);
      window.removeEventListener("offline", goneOffline);
      window.removeEventListener("online", load);
    };
  }, [userId]);

  // A ref blocks a second click or Enter at once, before the disabled button has re-rendered.
  const busy = useRef(false);
  const [creating, setCreating] = useState(false);

  async function create(e: React.FormEvent) {
    e.preventDefault();
    if (!name.trim() || busy.current) return;
    busy.current = true;
    setCreating(true);
    try {
      const doc = await createDocument(name.trim());
      setDocs((d) => [doc, ...(d ?? [])]);
      // Keep the offline list current, or a table made just before the network drops is missing from it.
      if (userId) saveList(browserKV, userId, [doc, ...(docs ?? [])]);
      setName("");
      toast(`“${doc.name}” created.`);
      setError(null);
    } catch {
      setError("Could not create the document. You need to be online to create one.");
    } finally {
      busy.current = false;
      setCreating(false);
    }
  }

  // Optimistic: the row goes at once and comes back if the server refuses. Not async work for the
  // dialog to wait on, so it closes immediately.
  async function remove(id: string) {
    const index = docs?.findIndex((d) => d.id === id) ?? -1;
    const doc = docs?.[index];
    if (!doc) return;
    setError(null);
    removed.current.add(id);
    setDocs((list) => list?.filter((d) => d.id !== id) ?? list);
    toast(`“${doc.name}” deleted.`);
    void deleteDocument(id).then(
      () => {
        // Local data is dropped only once the server has really deleted the table.
        if (!userId) return;
        const saved = loadList(browserKV, userId);
        if (saved) saveList(browserKV, userId, saved.docs.filter((d) => d.id !== id));
        void forgetDoc(browserKV, browserIDB, userId, id);
      },
      () => {
        removed.current.delete(id);
        setDocs((list) => {
          if (!list || list.some((d) => d.id === id)) return list;
          return [...list.slice(0, index), doc, ...list.slice(index)];
        });
        setError(`Could not delete “${doc.name}”. It has been put back.`);
        toast(`Could not delete “${doc.name}”.`);
      },
    );
  }

  const shown = docs?.filter((d) => d.name.toLowerCase().includes(query.trim().toLowerCase()));

  return (
    <div className="home">
      <HomeSidebar current="tables" />

      <main className="home-main">
        <h1>Your tables</h1>

        <div className="home-bar">
          <label className="home-field">
            <MagnifyingGlassIcon className="icon muted" aria-hidden />
            <input type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search tables" aria-label="Search tables" />
          </label>
          <form className="newdoc" onSubmit={create}>
            <input ref={nameRef} value={name} onChange={(e) => setName(e.target.value)} placeholder="Name a new table" maxLength={100} aria-label="New table name" />
            <button className="btn primary" disabled={creating || !name.trim() || savedAt !== null}><PlusIcon className="icon" aria-hidden />{creating ? "Creating…" : "Create table"}</button>
          </form>
        </div>

        {savedAt !== null && (
          <Notice tone="offline" title="You’re offline, or the server can’t be reached">
            Showing the list saved on {new Date(savedAt).toLocaleString()}. It may be out of date.
          </Notice>
        )}
        {error && <Notice tone="error" title={error} />}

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
                  <Notice tone="offline" title="This table isn’t saved on this device">Open it once while connected, then it works offline.</Notice>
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
      </main>
    </div>
  );
}