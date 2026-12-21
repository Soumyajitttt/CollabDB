import * as Y from "yjs";
import type { ActivityKind, ActivityPayload } from "@collab/shared";

export interface ActivityEvent { kind: ActivityKind; payload: ActivityPayload }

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
            });
          }
        });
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
