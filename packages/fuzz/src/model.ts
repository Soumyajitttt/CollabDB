/** What a fuzzed person can do to a table (through the app's real helpers), and what must hold afterwards. */
import fc from "fast-check";
import * as Y from "yjs";
import * as T from "../../../apps/web/lib/doc";

export const EDIT_KINDS = [
  "insert", "insert", "set", "set", "set", "type", "type", "delete", "restore", "move",
  "addCol", "renameCol", "deleteCol", "colType", "undo", "redo", "stamp",
] as const;

export interface Step { who: number; kind: string; a: number; b: number; wait: number }

export const stepArb = (kinds: readonly string[], maxSteps: number, minSteps = 1) =>
  fc.array(
    fc.record({
      who: fc.nat(999), kind: fc.constantFrom(...kinds), a: fc.nat(9999), b: fc.nat(9999), wait: fc.nat(120),
    }),
    { minLength: minSteps, maxLength: maxSteps, size: "max" },
  );

const pick = <X>(list: X[], n: number): X | undefined => (list.length ? list[n % list.length] : undefined);

export function applyEdit(doc: Y.Doc, undo: Y.UndoManager, s: Step, stamps: Set<string>, stepNo: number) {
  const rows = T.listRows(doc);
  const cols = T.listColumns(doc);
  const row = pick(rows, s.a);
  const col = pick(cols, s.b);
  switch (s.kind) {
    case "insert": {
      // Insert between two real neighbours, so two people can pick the same gap (equal order keys).
      const i = s.a % (rows.length + 1);
      const lo = rows[i - 1]?.order ?? null;
      const hi = rows[i]?.order ?? null;
      if (lo !== null && hi !== null && lo >= hi) return void T.appendRow(doc); // tied neighbours: no gap between them
      return void T.insertRow(doc, lo, hi);
    }
    case "set": if (row && col && col.type !== "longtext") T.setCell(doc, row.id, col.id, T.generateValue(col, s.a + s.b, false)); return;
    case "type": {
      const long = pick(cols.filter((c) => c.type === "longtext"), s.b);
      if (!row || !long) return;
      const cur = String(T.getCellValue(doc, row.id, long.id) ?? "");
      const at = s.b % (cur.length + 1);
      const next = s.a % 4 === 0 && cur.length ? cur.slice(0, at) + cur.slice(at + 1) : cur.slice(0, at) + "abc"[s.a % 3] + cur.slice(at);
      if (T.getCell(doc, row.id, long.id) === undefined || T.getCell(doc, row.id, long.id) instanceof Y.Text) T.setLongText(doc, row.id, long.id, next);
      return;
    }
    case "delete": if (row) T.deleteRow(doc, row.id); return;
    case "restore": {
      const gone = pick([...T.rowsMap(doc).keys()].filter((id) => T.rowsMap(doc).get(id)!.get("_deleted") === true).sort(), s.a);
      if (gone) T.restoreRow(doc, gone);
      return;
    }
    case "move": {
      if (!row) return;
      const others = rows.filter((r) => r.id !== row.id);
      const i = s.b % (others.length + 1);
      const lo = others[i - 1]?.order ?? null;
      const hi = others[i]?.order ?? null;
      if (lo !== null && hi !== null && lo >= hi) return;
      return T.moveRow(doc, row.id, lo, hi);
    }
    case "addCol": if (cols.length < 8) T.addColumn(doc, `c${s.a % 100}`, s.a % 2 ? "text" : "number", cols.at(-1)?.order ?? null); return;
    case "renameCol": if (col) T.renameColumn(doc, col.id, `n${s.a % 100}`); return;
    case "deleteCol": if (col && cols.length > 2) T.deleteColumn(doc, col.id); return;
    case "colType": if (col && col.type !== "longtext") T.changeColumnType(doc, col.id, s.a % 2 ? "text" : "number"); return;
    case "undo": undo.undo(); return;
    case "redo": undo.redo(); return;
    case "stamp": {
      // A write nothing ever deletes or undoes: if it is missing at the end, an update was lost.
      const key = `s${stepNo}-${s.who}`;
      doc.transact(() => doc.getMap("ledger").set(key, true), "ledger");
      stamps.add(key);
      return;
    }
  }
}

const sortKeys = (v: unknown): unknown =>
  Array.isArray(v) ? v.map(sortKeys)
  : v && typeof v === "object" ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => (a < b ? -1 : 1)).map(([k, x]) => [k, sortKeys(x)]))
  : v;

/** Canonical content of a doc: stored data plus what the grid would actually show. */
export function snapshot(doc: Y.Doc): string {
  const stored = Object.fromEntries(["meta", "columns", "rows", "ledger"].map((n) => [n, doc.getMap(n).toJSON()]));
  return JSON.stringify(sortKeys({ ...stored, shownRows: T.listRows(doc), shownCols: T.listColumns(doc) }));
}

export function checkInvariants(docs: Y.Doc[], stamps: Set<string>, label: string) {
  const ref = snapshot(docs[0]!);
  docs.forEach((d, i) => {
    if (snapshot(d) !== ref) throw new Error(`${label}: replica ${i} diverged from replica 0`);
    if (d.store.pendingStructs || d.store.pendingDs) throw new Error(`${label}: replica ${i} still has parked updates`);
  });
  const doc = docs[0]!;
  const shown = T.listRows(doc);
  for (const r of shown) if (T.rowsMap(doc).get(r.id)!.get("_deleted") === true) throw new Error(`${label}: deleted row ${r.id} is visible`);
  for (let i = 1; i < shown.length; i++) {
    const p = shown[i - 1]!, q = shown[i]!;
    if (p.order > q.order || (p.order === q.order && p.id >= q.id)) throw new Error(`${label}: rows out of (order, id) order`);
  }
  for (const k of stamps) if (!doc.getMap("ledger").has(k)) throw new Error(`${label}: write ${k} was lost`);
}
