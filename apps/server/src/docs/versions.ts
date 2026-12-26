import * as Y from "yjs";
import type { Pool } from "pg";
import type { RestorePreview, RestoreResult, VersionInfo } from "@collab/shared";
import type { DocManager } from "./DocManager";
import { applyVersion, previewRestore } from "./restore";

const stamp = () => new Date().toISOString().slice(0, 16).replace("T", " ") + " UTC";

async function insertManual(
  pool: Pool, docId: string, state: Uint8Array, seq: number, label: string, userId: string | null, source: "manual" | "restore" = "manual",
) {
  const r = await pool.query<{ id: string; created_at: Date }>(
    `INSERT INTO snapshots (doc_id, state, up_to_seq, label, is_auto, created_by, source)
     VALUES ($1, $2, $3, $4, false, $5, $6) RETURNING id, created_at`,
    [docId, Buffer.from(state), seq, label, userId, source],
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
    return { id: String(row.id), label: finalLabel, createdAt: row.created_at.toISOString(), createdBy: who.rows[0]?.name ?? null, source: "manual" };
  });
}

export async function listVersions(pool: Pool, docId: string): Promise<VersionInfo[]> {
  const { rows } = await pool.query<{ id: string; label: string | null; created_at: Date; name: string | null; source: "manual" | "restore" }>(
    `SELECT s.id, s.label, s.created_at, u.name, s.source
       FROM snapshots s LEFT JOIN users u ON u.id = s.created_by
      WHERE s.doc_id = $1 AND NOT s.is_auto
      ORDER BY s.created_at DESC, s.id DESC`,
    [docId],
  );
  return rows.map((r) => ({ id: String(r.id), label: r.label ?? "Untitled version", createdAt: r.created_at.toISOString(), createdBy: r.name, source: r.source }));
}

/**
 * Remove one saved version. Automatic (compaction) snapshots are never touched, so the live table still loads.
 * Returns false if the version does not exist for this document.
 */
export async function deleteVersion(pool: Pool, dm: DocManager, docId: string, versionId: number, userId: string): Promise<boolean> {
  const r = await pool.query<{ label: string | null }>(
    "DELETE FROM snapshots WHERE id = $1 AND doc_id = $2 AND NOT is_auto RETURNING label",
    [versionId, docId],
  );
  if (!r.rows[0]) return false;
  await dm.withDoc(docId, async (md) => dm.logActivity(md, userId, "version_deleted", { label: r.rows[0]!.label ?? "Untitled version" }));
  return true;
}

async function loadVersion(pool: Pool, docId: string, versionId: number) {
  const snap = await pool.query<{ state: Buffer; label: string | null }>(
    "SELECT state, label FROM snapshots WHERE id = $1 AND doc_id = $2 AND NOT is_auto",
    [versionId, docId],
  );
  return snap.rows[0] ?? null;
}

/** What restoring this version would change right now. Nothing is modified. Null if the version does not exist for this document. */
export async function previewVersion(pool: Pool, dm: DocManager, docId: string, versionId: number): Promise<RestorePreview | null> {
  const row = await loadVersion(pool, docId, versionId);
  if (!row) return null;
  return dm.withDoc(docId, async (md) => {
    const target = new Y.Doc();
    try {
      Y.applyUpdate(target, row.state);
      return previewRestore(md.doc, target);
    } finally {
      target.destroy();
    }
  });
}

/**
 * Restore = a NEW update that makes the live doc match the version (see applyVersion). Returns null if the
 * version does not exist for this document.
 *
 * `saveCurrent` (default true): first keep the current state as an automatic version, "Auto-saved before
 * restoring ...". A restore is a server-made change, so a client's Undo cannot reverse it; this copy is the way back.
 * If the restore would change nothing, it does nothing at all (and saves no copy: nothing would be replaced).
 */
export async function restoreVersion(
  pool: Pool, dm: DocManager, docId: string, versionId: number, userId: string,
  broadcast: (docId: string, update: Uint8Array) => void,
  saveCurrent = true,
): Promise<RestoreResult | null> {
  const row = await loadVersion(pool, docId, versionId);
  if (!row) return null;
  const label = row.label ?? "Untitled version";

  return dm.withDoc(docId, async (md) => {
    await dm.flush(md);
    const target = new Y.Doc();
    try {
      Y.applyUpdate(target, row.state);
      if (!previewRestore(md.doc, target).changed) return { ok: true as const, changed: false, savedCopy: null };

      let savedCopy: RestoreResult["savedCopy"] = null;
      if (saveCurrent) {
        const copyLabel = `Auto-saved before restoring "${label}"`;
        const saved = await insertManual(pool, docId, Y.encodeStateAsUpdate(md.doc), md.seq, copyLabel, userId, "restore");
        savedCopy = { id: String(saved.id), label: copyLabel };
      }
      const update = dm.mutate(md, () => applyVersion(md.doc, target), userId, "restore", true);
      if (update) broadcast(docId, update);
      dm.logActivity(md, userId, "version_restored", { label });
      return { ok: true as const, changed: update !== null, savedCopy };
    } finally {
      target.destroy();
    }
  });
}