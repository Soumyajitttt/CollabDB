import * as Y from "yjs";
import type { ActivityKind, ActivityPayload } from "@collab/shared";

export interface ActivityEvent {
  kind: ActivityKind;
  payload: ActivityPayload;
  /** cell_edit: the FULL values (payload holds shortened ones), to notice an edit that was taken back. */
  raw?: { from: string; to: string };
  /** Two people wrote this cell without seeing each other: which side the change being applied won. */
  clash?: "won" | "lost";
}

const full = (v: unknown) => JSON.stringify(v instanceof Y.Text ? v.toString() : (v ?? null));

/**
 * Did the update being applied write this cell without its author having seen the value that was there?
 * Yjs records in `origin` which value a writer replaced, so this does not depend on sync order or clocks.
 * Must run inside the observer: the losing value is garbage collected right after.
 */
function findClash(row: Y.Map<unknown>, key: string, tx: Y.Transaction) {
  const current = (row as any)._map.get(key);
  if (!current || current.deleted) return null;
  const isNew = (i: any) => i.id.clock >= (tx.beforeState.get(i.id.client) ?? 0);
  const value = (i: any): unknown => i.content.getContent()[i.length - 1];
  const saw = (writer: any, other: any) => writer.origin !== null && Y.compareIDs(writer.origin, other.lastId);
  let winner: unknown, loser: unknown, incoming: "won" | "lost";
  if (isNew(current)) {
    let first = current;
    while (first.left && isNew(first.left)) first = first.left;
    const old = first.left;
    // `old` counts only if it was still the live value until this very change.
    if (!old || !Y.isDeleted(tx.deleteSet, old.id) || saw(first, old)) return null;
    [winner, loser, incoming] = [value(current), value(old), "won"];
  } else {
    const lost = current.left;
    if (!lost || !isNew(lost) || saw(current, lost)) return null;
    [winner, loser, incoming] = [value(current), value(lost), "lost"];
  }
  const scalar = (v: unknown) => v === null || ["string", "number", "boolean"].includes(typeof v);
  if (!scalar(winner) || !scalar(loser) || winner === loser) return null; // long text merges instead
  return { winner, loser, incoming };
}

type Scalar = string | number | boolean | null;

/** Values are shortened so a pasted essay does not end up in the feed. */
export function shortValue(v: unknown): Scalar {
  if (v instanceof Y.Text) v = v.toString();
  if (typeof v === "string") return v.length > 80 ? v.slice(0, 79) + "…" : v;
  if (typeof v === "number" || typeof v === "boolean" || v === null) return v;
  if (v === undefined) return null;
  return JSON.stringify(v).slice(0, 80);
}

/** The text a person would recognise a row by: its value in the first visible column. */
function rowLabel(doc: Y.Doc, rowId: string): string | undefined {
  const cols = doc.getMap<Y.Map<unknown>>("columns");
  let first: { id: string; order: string } | null = null;
  cols.forEach((c, id) => {
    if (c.get("_deleted") === true) return;
    const order = String(c.get("order") ?? "");
    if (!first || order < first.order || (order === first.order && id < first.id)) first = { id, order };
  });
  if (!first) return undefined;
  const v = doc.getMap<Y.Map<unknown>>("rows").get(rowId)?.get((first as { id: string }).id);
  const s = shortValue(v);
  return typeof s === "string" && s !== "" ? s : s === null ? undefined : String(s);
}

function colName(doc: Y.Doc, colId: string): string | undefined {
  const n = doc.getMap<Y.Map<unknown>>("columns").get(colId)?.get("name");
  return typeof n === "string" ? n : undefined;
}

/**
 * A field of a row or column that was just removed from the doc (Undo of "add"). `get()` answers undefined for
 * removed maps, but the content is still there until the transaction has been cleaned up.
 */
function removed(map: unknown, key: string): unknown {
  return (map as { _map?: Map<string, any> } | undefined)?._map?.get(key)?.content.getContent()[0];
}

/** Turn Yjs change events into human-level activity events. Runs while the transaction is being finished. */
export function describeEvents(doc: Y.Doc, events: Y.YEvent<any>[]): ActivityEvent[] {
  const rows = doc.getMap("rows");
  const cols = doc.getMap("columns");
  const out: ActivityEvent[] = [];

  for (const e of events) {
    const path = e.path;
    const root = e.currentTarget;

    if (root === rows) {
      if (e.target === rows) {
        (e as Y.YMapEvent<unknown>).changes.keys.forEach((ch, key) => {
          if (ch.action === "add") out.push({ kind: "row_add", payload: { rowId: key } });
          // Only Undo takes a row out of the map (deleting one just flags it).
          else if (ch.action === "delete" && removed(ch.oldValue, "_deleted") !== true) out.push({ kind: "row_delete", payload: { rowId: key } });
        });
      } else if (path.length === 1 && e.target instanceof Y.Map) {
        const rowId = String(path[0]);
        const row = e.target as Y.Map<unknown>;
        (e as Y.YMapEvent<unknown>).changes.keys.forEach((ch, key) => {
          if (key === "_deleted") {
            out.push({ kind: row.get("_deleted") === true ? "row_delete" : "row_restore", payload: { rowId, rowLabel: rowLabel(doc, rowId) } });
          } else if (key === "_order") {
            out.push({ kind: "row_move", payload: { rowId, rowLabel: rowLabel(doc, rowId) } });
          } else {
            const now = row.get(key);
            out.push({
              kind: "cell_edit",
              payload: {
                rowId, colId: key, colName: colName(doc, key), rowLabel: rowLabel(doc, rowId),
                from: ch.action === "add" ? null : shortValue(ch.oldValue),
                to: ch.action === "delete" ? null : shortValue(now),
                ...(now instanceof Y.Text ? { text: true } : {}),
              },
              ...(ch.action === "update" ? { raw: { from: full(ch.oldValue), to: full(now) } } : {}),
            });
          }
        });
        for (const key of (e as Y.YMapEvent<unknown>).keysChanged) {
          if (key === null || key.startsWith("_")) continue;
          const c = findClash(row, key, e.transaction);
          if (!c) continue;
          out.push({
            kind: "cell_overwrite",
            clash: c.incoming,
            payload: { rowId, colId: key, colName: colName(doc, key), rowLabel: rowLabel(doc, rowId), from: shortValue(c.loser), to: shortValue(c.winner) },
          });
        }
      } else if (path.length === 2 && e.target instanceof Y.Text) {
        const [rowId, colId] = [String(path[0]), String(path[1])];
        out.push({
          kind: "cell_edit",
          payload: { rowId, colId, colName: colName(doc, colId), rowLabel: rowLabel(doc, rowId), to: shortValue(e.target), text: true },
        });
      }
    } else if (root === cols) {
      if (e.target === cols) {
        (e as Y.YMapEvent<unknown>).changes.keys.forEach((ch, key) => {
          if (ch.action === "add") out.push({ kind: "column_add", payload: { colId: key, colName: colName(doc, key) } });
          else if (ch.action === "delete" && removed(ch.oldValue, "_deleted") !== true) {
            const name = removed(ch.oldValue, "name");
            out.push({ kind: "column_delete", payload: { colId: key, ...(typeof name === "string" ? { colName: name } : {}) } });
          }
        });
      } else if (path.length === 1 && e.target instanceof Y.Map) {
        const colId = String(path[0]);
        const col = e.target as Y.Map<unknown>;
        (e as Y.YMapEvent<unknown>).changes.keys.forEach((ch, key) => {
          if (key === "name") out.push({ kind: "column_rename", payload: { colId, from: shortValue(ch.oldValue), to: shortValue(col.get("name")) } });
          else if (key === "type") out.push({ kind: "column_type", payload: { colId, colName: colName(doc, colId), from: shortValue(ch.oldValue), to: shortValue(col.get("type")) } });
          else if (key === "_deleted") out.push({ kind: col.get("_deleted") === true ? "column_delete" : "column_restore", payload: { colId, colName: colName(doc, colId) } });
        });
      }
    }
  }
  return out;
}

/** Call `onEvents` after every transaction that changed rows or columns. Returns an unsubscribe function. */
export function watchActivity(doc: Y.Doc, onEvents: (events: ActivityEvent[]) => void): () => void {
  const rows = doc.getMap("rows");
  const cols = doc.getMap("columns");
  const handler = (events: Y.YEvent<any>[]) => {
    const described = describeEvents(doc, events);
    if (described.length) onEvents(described);
  };
  rows.observeDeep(handler);
  cols.observeDeep(handler);
  return () => { rows.unobserveDeep(handler); cols.unobserveDeep(handler); };
}