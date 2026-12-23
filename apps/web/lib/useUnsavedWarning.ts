"use client";

import { useEffect } from "react";

/**
 * While there are changes the server may not have, ask the browser to confirm before the tab or window is closed
 * ("Leave site? Changes you made may not be saved."). It cannot save anything for you, but it stops the most
 * common way offline edits are lost: closing the tab. It does nothing when everything is in sync.
 */
export function useUnsavedWarning(dirty: boolean) {
  useEffect(() => {
    if (!dirty) return;
    const handler = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = ""; // some browsers need this to show the prompt
    };
    window.addEventListener("beforeunload", handler);
    return () => window.removeEventListener("beforeunload", handler);
  }, [dirty]);
}
