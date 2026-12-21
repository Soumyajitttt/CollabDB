import { describe, expect, it } from "vitest";
import * as Y from "yjs";
import { addColumn, appendRow, getCellValue, seedIfEmpty, setCell, setLongText, listRows, deleteRow } from "./doc";
import { createUndoManager } from "./undo";

const sync = (a: Y.Doc, b: Y.Doc) => {
  Y.applyUpdate(b, Y.encodeStateAsUpdate(a, Y.encodeStateVector(b)), "remote");
  Y.applyUpdate(a, Y.encodeStateAsUpdate(b, Y.encodeStateVector(a)), "remote");
};

describe("per-person undo", () => {
  it("undoes and redoes my own edits", () => {
    const d = new Y.Doc();
    const c = addColumn(d, "T", "text");
    const r = appendRow(d);
    const u = createUndoManager(d);
    u.clear();
    setCell(d, r, c, "one");
    u.stopCapturing();
    setCell(d, r, c, "two");
    u.undo();
    expect(getCellValue(d, r, c)).toBe("one");
    u.undo();
    expect(getCellValue(d, r, c)).toBeNull();
    u.redo();
    expect(getCellValue(d, r, c)).toBe("one");
  });

  it("never undoes somebody else's edit, and keeps it when I undo mine", () => {
    const a = new Y.Doc();
    const c = addColumn(a, "T", "text");
    const r = appendRow(a);
    const b = new Y.Doc();
    sync(a, b);
    const undoA = createUndoManager(a);
    undoA.clear();

    setCell(a, r, c, "mine");
    const colB = addColumn(b, "Other", "text"); // B edits too (a different column)
    setCell(b, r, colB, "theirs");
    sync(a, b); // B's edits arrive at A with origin "remote"

    expect(getCellValue(a, r, colB)).toBe("theirs");
    undoA.undo();
    expect(getCellValue(a, r, c)).toBeNull(); // mine is gone
    expect(getCellValue(a, r, colB)).toBe("theirs"); // theirs is untouched
    expect(undoA.undoStack.length).toBe(0); // nothing of theirs was ever on my stack
  });

  it("an undo is itself an ordinary edit that other clients receive", () => {
    const a = new Y.Doc();
    const c = addColumn(a, "T", "text");
    const r = appendRow(a);
    const b = new Y.Doc();
    sync(a, b);
    const undoA = createUndoManager(a);
    undoA.clear();
    setCell(a, r, c, "typed");
    sync(a, b);
    expect(getCellValue(b, r, c)).toBe("typed");
    undoA.undo();
    sync(a, b);
    expect(getCellValue(b, r, c)).toBeNull();
  });

  it("typing within half a second is ONE step (long text)", () => {
    const d = new Y.Doc();
    const c = addColumn(d, "N", "longtext");
    const r = appendRow(d);
    const u = createUndoManager(d);
    u.clear();
    for (const text of ["h", "he", "hel", "hell", "hello"]) setLongText(d, r, c, text);
    expect(getCellValue(d, r, c)).toBe("hello");
    u.undo();
    expect(getCellValue(d, r, c)).toBeNull(); // the whole burst of typing was one step, so the cell is empty again
    u.redo();
    expect(getCellValue(d, r, c)).toBe("hello");
  });

  it("the starter table is not an undo step", () => {
    const d = new Y.Doc();
    const u = createUndoManager(d);
    seedIfEmpty(d);
    expect(listRows(d).length).toBe(3);
    expect(u.undoStack.length).toBe(0);
    u.undo(); // nothing to undo: must not remove the starter table
    expect(listRows(d).length).toBe(3);
  });

  it("undoes a row delete (soft delete) and a whole new row", () => {
    const d = new Y.Doc();
    addColumn(d, "T", "text");
    const keep = appendRow(d);
    const u = createUndoManager(d);
    u.clear();
    deleteRow(d, keep);
    expect(listRows(d)).toHaveLength(0);
    u.undo();
    expect(listRows(d)).toHaveLength(1);
    u.stopCapturing();
    appendRow(d);
    expect(listRows(d)).toHaveLength(2);
    u.undo();
    expect(listRows(d)).toHaveLength(1);
  });
});
