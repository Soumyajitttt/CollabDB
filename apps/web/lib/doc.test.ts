import { describe, expect, it } from "vitest";
import * as Y from "yjs";
import {
  addColumn, appendRow, cellIsValid, changeColumnType, colsMap, deleteColumn, deleteRow, generateRows, getCellValue, insertRow,
  listColumns, listRows, moveRow, moveRowToIndex, renameColumn, restoreRow, seedIfEmpty, setCell, setLongText,
} from "./doc";

const sync = (a: Y.Doc, b: Y.Doc) => {
  Y.applyUpdate(b, Y.encodeStateAsUpdate(a));
  Y.applyUpdate(a, Y.encodeStateAsUpdate(b));
};

describe("columns", () => {
  it("adds, renames, soft-deletes and keeps order", () => {
    const d = new Y.Doc();
    const a = addColumn(d, "A");
    const b = addColumn(d, "B", "number", listColumns(d)[0]!.order);
    expect(listColumns(d).map((c) => c.name)).toEqual(["A", "B"]);
    renameColumn(d, a, "Alpha");
    expect(listColumns(d)[0]!.name).toBe("Alpha");
    deleteColumn(d, b);
    expect(listColumns(d)).toHaveLength(1);
  });
});

describe("rows", () => {
  it("appends in order and inserts between", () => {
    const d = new Y.Doc();
    const r1 = appendRow(d);
    const r3 = appendRow(d);
    const [o1, o3] = listRows(d).map((r) => r.order);
    const r2 = insertRow(d, o1!, o3!);
    expect(listRows(d).map((r) => r.id)).toEqual([r1, r2, r3]);
  });

  it("soft-deletes and restores", () => {
    const d = new Y.Doc();
    const r = appendRow(d);
    deleteRow(d, r);
    expect(listRows(d)).toHaveLength(0);
    restoreRow(d, r);
    expect(listRows(d)).toHaveLength(1);
  });

  it("moves rows by neighbours and by index", () => {
    const d = new Y.Doc();
    const [a, b, c] = [appendRow(d), appendRow(d), appendRow(d)];
    moveRowToIndex(d, c, 0);
    expect(listRows(d).map((r) => r.id)).toEqual([c, a, b]);
    const rows = listRows(d);
    moveRow(d, c, rows[2]!.order, null);
    expect(listRows(d).map((r) => r.id)).toEqual([a, b, c]);
  });

  it("breaks order ties by id so concurrent inserts converge", () => {
    const a = new Y.Doc();
    const b = new Y.Doc();
    sync(a, b);
    insertRow(a, null, null);
    insertRow(b, null, null);
    sync(a, b);
    const ra = listRows(a).map((r) => r.id);
    expect(ra).toHaveLength(2);
    expect(listRows(b).map((r) => r.id)).toEqual(ra);
  });
});

describe("cells", () => {
  it("sets primitive values and ignores missing rows", () => {
    const d = new Y.Doc();
    const c = addColumn(d, "N", "number");
    const r = appendRow(d);
    setCell(d, r, c, 42);
    expect(getCellValue(d, r, c)).toBe(42);
    setCell(d, "nope", c, 1);
    expect(getCellValue(d, "nope", c)).toBeNull();
  });

  it("same-cell concurrent writes resolve identically on both sides (LWW)", () => {
    const a = new Y.Doc();
    const c = addColumn(a, "T");
    const r = appendRow(a);
    const b = new Y.Doc();
    sync(a, b);
    setCell(a, r, c, "from A");
    setCell(b, r, c, "from B");
    sync(a, b);
    expect(getCellValue(a, r, c)).toBe(getCellValue(b, r, c));
  });

  it("longtext merges concurrent typing at the character level", () => {
    const a = new Y.Doc();
    const c = addColumn(a, "Notes", "longtext");
    const r = appendRow(a);
    setLongText(a, r, c, "hello world");
    const b = new Y.Doc();
    sync(a, b);
    setLongText(a, r, c, "hello brave world");
    setLongText(b, r, c, "hello world!");
    sync(a, b);
    expect(getCellValue(a, r, c)).toBe("hello brave world!");
    expect(getCellValue(b, r, c)).toBe("hello brave world!");
  });

  it("setLongText applies a minimal diff and is a no-op when unchanged", () => {
    const d = new Y.Doc();
    const c = addColumn(d, "N", "longtext");
    const r = appendRow(d);
    setLongText(d, r, c, "abc");
    let events = 0;
    d.on("update", () => events++);
    setLongText(d, r, c, "abc");
    expect(events).toBe(0);
    setLongText(d, r, c, "aXc");
    expect(getCellValue(d, r, c)).toBe("aXc");
  });
});

describe("sync properties", () => {
  it("applying the same update twice is idempotent", () => {
    const a = new Y.Doc();
    seedIfEmpty(a);
    const u = Y.encodeStateAsUpdate(a);
    const b = new Y.Doc();
    Y.applyUpdate(b, u);
    Y.applyUpdate(b, u);
    expect(listRows(b)).toEqual(listRows(a));
  });

  it("seedIfEmpty only seeds an empty doc", () => {
    const d = new Y.Doc();
    seedIfEmpty(d);
    const n = listRows(d).length;
    seedIfEmpty(d);
    expect(listRows(d)).toHaveLength(n);
    expect(listColumns(d).length).toBe(5);
  });
});

// ---- Week 4: edge-case policies from the roadmap (section 12) ----

describe("edge cases", () => {
  it("one person deletes a row while another edits it offline: the row is soft-deleted, the edit is kept, and a restore shows it", () => {
    const a = new Y.Doc();
    const col = addColumn(a, "T", "text");
    const row = appendRow(a);
    const b = new Y.Doc();
    sync(a, b);
    deleteRow(a, row);
    setCell(b, row, col, "edited while deleted");
    sync(a, b);
    expect(listRows(a)).toHaveLength(0);
    expect(listRows(b)).toHaveLength(0);
    expect(getCellValue(a, row, col)).toBe("edited while deleted"); // data is still there
    restoreRow(a, row);
    sync(a, b);
    expect(listRows(b).map((r) => r.id)).toEqual([row]);
    expect(getCellValue(b, row, col)).toBe("edited while deleted");
  });

  it("a column deleted while someone has offline edits in it keeps the data hidden, and restoring brings it back", () => {
    const a = new Y.Doc();
    const col = addColumn(a, "Status", "text");
    const row = appendRow(a);
    const b = new Y.Doc();
    sync(a, b);
    deleteColumn(a, col);
    setCell(b, row, col, "Done");
    sync(a, b);
    expect(listColumns(a)).toHaveLength(0); // hidden
    expect(getCellValue(b, row, col)).toBe("Done"); // data stored
    colsMap(a).get(col)!.set("_deleted", false);
    sync(a, b);
    expect(listColumns(b).map((c) => c.name)).toEqual(["Status"]);
    expect(getCellValue(b, row, col)).toBe("Done");
  });

  it("two people reorder the same row at once: everyone ends with the same order (one wins, none lost)", () => {
    const a = new Y.Doc();
    const ids = [appendRow(a), appendRow(a), appendRow(a)];
    const b = new Y.Doc();
    sync(a, b);
    const ordersA = listRows(a);
    moveRow(a, ids[0]!, ordersA[2]!.order, null); // A: first row to the end
    moveRow(b, ids[0]!, null, listRows(b)[0]!.order); // B: first row to the very start
    sync(a, b);
    expect(listRows(a).map((r) => r.id)).toEqual(listRows(b).map((r) => r.id));
    expect(listRows(a)).toHaveLength(3);
  });

  it("updates that arrive out of order, or twice, still give the same result", () => {
    const src = new Y.Doc();
    const updates: Uint8Array[] = [];
    src.on("update", (u: Uint8Array) => updates.push(u));
    const col = addColumn(src, "T", "text");
    const r1 = appendRow(src);
    setCell(src, r1, col, "a");
    const r2 = appendRow(src);
    setCell(src, r2, col, "b");
    const shape = (d: Y.Doc) => JSON.stringify({ rows: d.getMap("rows").toJSON(), columns: d.getMap("columns").toJSON() });
    const reference = shape(src);
    expect(reference).toContain('"a"'); // the reference really holds data

    const shuffled = new Y.Doc();
    [...updates].reverse().forEach((u) => Y.applyUpdate(shuffled, u));
    updates.forEach((u) => Y.applyUpdate(shuffled, u)); // and everything again
    expect(listRows(shuffled)).toHaveLength(2);
    expect(Object.keys(JSON.parse(shape(shuffled)).rows).sort()).toEqual(Object.keys(JSON.parse(reference).rows).sort());
    expect(getCellValue(shuffled, r1, col)).toBe("a");
    expect(getCellValue(shuffled, r2, col)).toBe("b");
  });

  describe("a column's type changes", () => {
    it("keeps every cell, bumps schemaVersion, and flags the cells that no longer fit", () => {
      const d = new Y.Doc();
      const col = addColumn(d, "Estimate", "text");
      const [r1, r2, r3] = [appendRow(d), appendRow(d), appendRow(d)];
      setCell(d, r1, col, "5");
      setCell(d, r2, col, "soon");
      setCell(d, r3, col, 7);
      expect(listColumns(d)[0]!.schemaVersion).toBe(1);

      changeColumnType(d, col, "number");
      const c = listColumns(d)[0]!;
      expect(c.type).toBe("number");
      expect(c.schemaVersion).toBe(2);
      expect(getCellValue(d, r1, col)).toBe("5"); // nothing was converted or deleted
      expect(cellIsValid(c, getCellValue(d, r1, col))).toBe(false); // "5" is text, flagged
      expect(cellIsValid(c, getCellValue(d, r2, col))).toBe(false);
      expect(cellIsValid(c, getCellValue(d, r3, col))).toBe(true);
    });
    it("is a no-op when the type does not change, and the version counts every real change", () => {
      const d = new Y.Doc();
      const col = addColumn(d, "X", "text");
      changeColumnType(d, col, "text");
      expect(listColumns(d)[0]!.schemaVersion).toBe(1);
      changeColumnType(d, col, "date");
      changeColumnType(d, col, "text");
      expect(listColumns(d)[0]!.schemaVersion).toBe(3);
    });
    it("syncs to other clients like any edit", () => {
      const a = new Y.Doc();
      const col = addColumn(a, "X", "text");
      const b = new Y.Doc();
      sync(a, b);
      changeColumnType(a, col, "checkbox");
      sync(a, b);
      expect(listColumns(b)[0]).toMatchObject({ type: "checkbox", schemaVersion: 2 });
    });
  });

  it("cellIsValid knows every column type", () => {
    const col = (type: never, options: string[] = []) => ({ type, options });
    expect(cellIsValid(col("number" as never), 3)).toBe(true);
    expect(cellIsValid(col("number" as never), Number.NaN)).toBe(false);
    expect(cellIsValid(col("checkbox" as never), true)).toBe(true);
    expect(cellIsValid(col("checkbox" as never), "yes")).toBe(false);
    expect(cellIsValid(col("select" as never, ["A", "B"]), "A")).toBe(true);
    expect(cellIsValid(col("select" as never, ["A", "B"]), "C")).toBe(false);
    expect(cellIsValid(col("date" as never), "2026-12-31")).toBe(true);
    expect(cellIsValid(col("date" as never), "31/12/2026")).toBe(false);
    expect(cellIsValid(col("text" as never), 5)).toBe(false);
    for (const t of ["text", "number", "checkbox", "select", "date", "longtext"]) {
      expect(cellIsValid(col(t as never), null)).toBe(true); // empty always fits
      expect(cellIsValid(col(t as never), "")).toBe(true);
    }
  });
});

describe("generateRows (the benchmark helper)", () => {
  it("writes a value that fits each column's TYPE, whatever its position", () => {
    // Same shape as a table where the 2nd column was deleted: the checkbox is now the third visible column.
    const d = new Y.Doc();
    const last = () => listColumns(d).at(-1)?.order ?? null; // columns are chained one after another, as the app does
    const title = addColumn(d, "Title", "text", last());
    const status = addColumn(d, "Status", "select", last(), ["Todo", "Doing", "Done"]);
    const est = addColumn(d, "Estimate", "number", last());
    const done = addColumn(d, "Done", "checkbox", last());
    const when = addColumn(d, "When", "date", last());
    deleteColumn(d, status);

    generateRows(d, 300, listColumns(d));
    const cols = listColumns(d);
    expect(cols.map((c) => c.name)).toEqual(["Title", "Estimate", "Done", "When"]);
    let bad = 0;
    for (const r of listRows(d)) for (const c of cols) if (!cellIsValid(c, getCellValue(d, r.id, c.id))) bad++;
    expect(bad).toBe(0); // no warning badges, no "98" in a checkbox
    expect(typeof getCellValue(d, listRows(d)[0]!.id, done)).toBe("boolean");
    expect(typeof getCellValue(d, listRows(d)[0]!.id, est)).toBe("number");
    expect(getCellValue(d, listRows(d)[0]!.id, title)).toBe("Row 1");
    expect(getCellValue(d, listRows(d)[0]!.id, when)).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });
  it("cycles through a select column's options", () => {
    const d = new Y.Doc();
    addColumn(d, "Status", "select", null, ["A", "B"]);
    generateRows(d, 4, listColumns(d));
    expect(listRows(d).map((r) => getCellValue(d, r.id, listColumns(d)[0]!.id))).toEqual(["A", "B", "A", "B"]);
  });
});
