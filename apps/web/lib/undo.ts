"use client";

import { useEffect, useReducer, useState } from "react";
import * as Y from "yjs";
import { LOCAL, colsMap, rowsMap } from "./doc";

/**
 * Per-person undo (roadmap Day 7). Only transactions with origin "local" are tracked: those are the edits
 * made on THIS device. Edits arriving from the server, another tab or local storage have other origins,
 * so Undo can never undo somebody else's work. Edits made within 500 ms form one step (typing).
 */
export function createUndoManager(doc: Y.Doc) {
  return new Y.UndoManager([rowsMap(doc), colsMap(doc)], { trackedOrigins: new Set([LOCAL]), captureTimeout: 500 });
}

export function useUndo(doc: Y.Doc) {
  // Created INSIDE the effect, never while rendering. React (StrictMode, i.e. `next dev`) runs an effect, cleans it
  // up and runs it again; a manager made during render would be destroyed by that first cleanup and stay dead.
  const [mgr, setMgr] = useState<Y.UndoManager | null>(null);
  const [, bump] = useReducer((n: number) => n + 1, 0);
  useEffect(() => {
    const m = createUndoManager(doc);
    const h = () => bump();
    m.on("stack-item-added", h);
    m.on("stack-item-popped", h);
    m.on("stack-cleared", h);
    setMgr(m);
    return () => {
      m.off("stack-item-added", h);
      m.off("stack-item-popped", h);
      m.off("stack-cleared", h);
      m.destroy();
    };
  }, [doc]);
  return {
    undo: () => { if (mgr) { mgr.stopCapturing(); mgr.undo(); } },
    redo: () => { if (mgr) { mgr.stopCapturing(); mgr.redo(); } },
    canUndo: !!mgr && mgr.undoStack.length > 0,
    canRedo: !!mgr && mgr.redoStack.length > 0,
  };
}
