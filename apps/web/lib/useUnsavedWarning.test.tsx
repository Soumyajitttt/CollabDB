// @vitest-environment jsdom
import { renderHook } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { useUnsavedWarning } from "./useUnsavedWarning";

const tryClose = () => {
  const e = new Event("beforeunload", { cancelable: true });
  window.dispatchEvent(e);
  return e.defaultPrevented;
};

describe("useUnsavedWarning", () => {
  it("lets the page close freely while everything is saved", () => {
    renderHook(() => useUnsavedWarning(false));
    expect(tryClose()).toBe(false);
  });

  it("asks for confirmation while there are unsynced changes, and stops asking once they are synced", () => {
    const { rerender } = renderHook(({ dirty }) => useUnsavedWarning(dirty), { initialProps: { dirty: true } });
    expect(tryClose()).toBe(true);
    rerender({ dirty: false });
    expect(tryClose()).toBe(false);
  });

  it("stops asking when the page unmounts", () => {
    const { unmount } = renderHook(() => useUnsavedWarning(true));
    unmount();
    expect(tryClose()).toBe(false);
  });
});
