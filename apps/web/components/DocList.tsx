"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useSession } from "next-auth/react";
import type { DocSummary } from "@collab/shared";
import { createDocument, listDocs } from "@/lib/api";
import { browserIDB, browserKV } from "@/lib/browserStorage";
import { loadList, saveList, tablesOnDevice } from "@/lib/localData";
import { SignOutDialog } from "./SignOutDialog";

type Item = Pick<DocSummary, "id" | "name" | "role">;

export function DocList() {
  const { data: session } = useSession();
  const userId = session?.user?.id;
  const [docs, setDocs] = useState<Item[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [savedAt, setSavedAt] = useState<number | null>(null); // set when the list below is the saved copy
  const [name, setName] = useState("");
  const [opening, setOpening] = useState<string | null>(null);
  const [signingOut, setSigningOut] = useState(false);
  const [onDevice, setOnDevice] = useState<Set<string>>(new Set()); // only meaningful for the saved list
  const [notHere, setNotHere] = useState<string | null>(null);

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

  return (
    <main className="shell narrow">
      <header className="top">
        <h1 className="brand">CollabDB</h1>
        <span className="status">{session?.user?.name ?? ""}</span>
        <button className="btn ghost" onClick={() => setSigningOut(true)} disabled={!userId}>Sign out</button>
      </header>

      <form className="newdoc" onSubmit={create}>
        <input value={name} onChange={(e) => setName(e.target.value)} placeholder="Name a new table" maxLength={100} aria-label="New table name" />
        <button className="btn primary" disabled={!name.trim() || savedAt !== null}>Create table</button>
      </form>

      {savedAt !== null && (
        <p className="banner" role="status">
          You’re offline, or the server can’t be reached. This is the list saved on {new Date(savedAt).toLocaleString()}; it may be out of date.
        </p>
      )}
      {error && <p className="form-error" role="alert">{error}</p>}
      {docs === null && !error && <p className="muted">Loading…</p>}
      {docs?.length === 0 && <p className="muted">No tables yet. Create your first one above.</p>}
      <ul className="doclist">
        {docs?.map((d) => (
          <li key={d.id}>
            {savedAt !== null && !onDevice.has(d.id) ? (
              // Opening it offline would show an empty grid, as if the table had no data.
              <>
                <button type="button" className="doccard" onClick={() => setNotHere(d.id)}>
                  <span className="doccard-name">{d.name}</span>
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
                <span className="doccard-name">{d.name}</span>
                {opening === d.id ? <span className="muted small">Opening…</span> : <span className="pill">{d.role}</span>}
              </Link>
            )}
          </li>
        ))}
      </ul>
      <p className="muted small"><Link href="/local">Try a table that stays in this browser (no sync)</Link></p>

      {signingOut && userId && <SignOutDialog userId={userId} onClose={() => setSigningOut(false)} />}
    </main>
  );
}
