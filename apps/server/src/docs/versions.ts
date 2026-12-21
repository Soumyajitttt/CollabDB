import * as Y from "yjs";
import type { Pool } from "pg";
import type { VersionInfo } from "@collab/shared";
import type { DocManager } from "./DocManager";
import { applyVersion } from "./restore";

const stamp = () => new Date().toISOString().slice(0, 16).replace("T", " ") + " UTC";

async function insertManual(pool: Pool, docId: string, state: Uint8Array, seq: number, label: string, userId: string | null) {
  const r = await pool.query<{ id: string; created_at: Date }>(
    `INSERT INTO snapshots (doc_id, state, up_to_seq, label, is_auto, created_by)
     VALUES ($1, $2, $3, $4, false, $5) RETURNING id, created_at`,
    [docId, Buffer.from(state), seq, label, userId],
  );
  return r.rows[0]!;
}

/** Named, manual snapshot of the document as it is right now. Compaction never deletes these. */
export async function saveVersion(pool: Pool, dm: DocManager, docId: string, userId: string, label?: string): Promise<VersionInfo> {
  const finalLabel = label && label.trim() ? label.trim() : `Version ${stamp()}`;
  return dm.withDoc(docId, async (md) => {
    await dm.flush(md); // everything applied so far is in the log before we record "seq"
    const row = await insertManual(pool, docId, Y.encodeStateAsUpdate(md.doc), md.seq, finalLabel, userId);
    dm.logActivity(md, userId, "version_saved", { label: finalLabel });
    const who = await pool.query<{ name: string }>("SELECT name FROM users WHERE id = $1", [userId]);
    return { id: String(row.id), label: finalLabel, createdAt: row.created_at.toISOString(), createdBy: who.rows[0]?.name ?? null };
  });
}

export async function listVersions(pool: Pool, docId: string): Promise<VersionInfo[]> {
  const { rows } = await pool.query<{ id: string; label: string | null; created_at: Date; name: string | null }>(
    `SELECT s.id, s.label, s.created_at, u.name
       FROM snapshots s LEFT JOIN users u ON u.id = s.created_by
      WHERE s.doc_id = $1 AND NOT s.is_auto
      ORDER BY s.created_at DESC, s.id DESC`,
    [docId],
  );
  return rows.map((r) => ({ id: String(r.id), label: r.label ?? "Untitled version", createdAt: r.created_at.toISOString(), createdBy: r.name }));
}

/**
 * Restore = a NEW update that makes the live doc match the version (see applyVersion). Returns null if the
 * version does not exist for this document. A "Before restoring ..." version is saved first, so the restore
 * itself can be undone by restoring that one.
 */
export async function restoreVersion(
  pool: Pool, dm: DocManager, docId: string, versionId: number, userId: string,
  broadcast: (docId: string, update: Uint8Array) => void,
): Promise<{ changed: boolean } | null> {
  const snap = await pool.query<{ state: Buffer; label: string | null }>(
    "SELECT state, label FROM snapshots WHERE id = $1 AND doc_id = $2 AND NOT is_auto",
    [versionId, docId],
  );
  const row = snap.rows[0];
  if (!row) return null;
  const label = row.label ?? "Untitled version";

  return dm.withDoc(docId, async (md) => {
    await dm.flush(md);
    await insertManual(pool, docId, Y.encodeStateAsUpdate(md.doc), md.seq, `Before restoring "${label}"`, userId);

    const target = new Y.Doc();
    try {
      Y.applyUpdate(target, row.state);
      const update = dm.mutate(md, () => applyVersion(md.doc, target), userId, "restore", true);
      if (update) broadcast(docId, update);
      dm.logActivity(md, userId, "version_restored", { label });
      return { changed: update !== null };
    } finally {
      target.destroy();
    }
  });
}
