// @vitest-environment jsdom
import { StrictMode } from "react";
import { act, renderHook } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import * as Y from "yjs";
import { addColumn, appendRow, getCellValue, setCell } from "./doc";
import { useUndo } from "./undo";

/**
 * Regression test: `next dev` runs every effect twice (React StrictMode). The hook used to create the undo
 * manager while rendering and destroy it in the effect cleanup, so after the second run it was a dead manager
 * and the Undo button never became clickable. This must keep working with StrictMode on.
 */
describe("useUndo under React StrictMode (what `npm run dev` does)", () => {
  const setup = () => {
    const doc = new Y.Doc();
    const col = addColumn(doc, "T", "text");
    const row = appendRow(doc);
    const hook = renderHook(() => useUndo(doc), { wrapper: StrictMode });
    return { doc, col, row, ...hook };
  };

  it("becomes undoable after a local edit, and Undo / Redo work", () => {
    const { doc, col, row, result } = setup();
    expect(result.current.canUndo).toBe(false);

    act(() => { setCell(doc, row, col, "typed"); });
    expect(result.current.canUndo).toBe(true);

    act(() => result.current.undo());
    expect(getCellValue(doc, row, col)).toBeNull();
    expect(result.current.canUndo).toBe(false);
    expect(result.current.canRedo).toBe(true);

    act(() => result.current.redo());
    expect(getCellValue(doc, row, col)).toBe("typed");
  });

  it("does not offer to undo an edit that came from somebody else", () => {
    const { doc, col, row, result } = setup();
    act(() => { doc.transact(() => doc.getMap<Y.Map<unknown>>("rows").get(row)!.set(col, "theirs"), "remote"); });
    expect(getCellValue(doc, row, col)).toBe("theirs");
    expect(result.current.canUndo).toBe(false);
  });
});
