// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { RestorePreview } from "@collab/shared";
import { RestoreDialog } from "./RestoreDialog";

afterEach(cleanup);

const preview = (over: Partial<RestorePreview> = {}): RestorePreview => ({ changed: true, total: 4, cells: 3, rows: 1, columns: 0, ...over });
const setup = (props: Partial<Parameters<typeof RestoreDialog>[0]> = {}) => {
  const onConfirm = vi.fn();
  const onCancel = vi.fn();
  render(<RestoreDialog label="v1" preview={preview()} othersOnline={0} busy={false} onConfirm={onConfirm} onCancel={onCancel} {...props} />);
  return { onConfirm, onCancel };
};
const checkbox = () => screen.getByLabelText(/also save the current state first/i) as HTMLInputElement;

describe("RestoreDialog", () => {
  it("saves the current state by default and restores with that choice", () => {
    const { onConfirm } = setup();
    expect(checkbox().checked).toBe(true);
    fireEvent.click(screen.getByText("Restore"));
    expect(onConfirm).toHaveBeenCalledWith(true);
  });

  it("warns plainly when the copy is switched off, and then restores without it", () => {
    const { onConfirm } = setup();
    expect(screen.queryByText(/will not be able to get the current state back/i)).toBeNull();
    fireEvent.click(checkbox());
    expect(screen.getByText(/will not be able to get the current state back/i)).toBeTruthy();
    fireEvent.click(screen.getByText("Restore without a copy"));
    expect(onConfirm).toHaveBeenCalledWith(false);
  });

  it("describes what would change in human terms", () => {
    setup();
    expect(screen.getByText("This will change 3 cells, 1 row.")).toBeTruthy();
  });

  it("says the change is for everyone, and how many others are here right now", () => {
    setup({ othersOnline: 2 });
    expect(screen.getByText(/everyone who has it open/i)).toBeTruthy();
    expect(screen.getByText(/2 other people are here right now/i)).toBeTruthy();
  });

  it("uses the singular for one other person and says nothing about others when alone", () => {
    setup({ othersOnline: 1 });
    expect(screen.getByText(/1 other person is here right now/i)).toBeTruthy();
    cleanup();
    setup({ othersOnline: 0 });
    expect(screen.queryByText(/here right now/i)).toBeNull();
  });

  it("names the automatic copy it is about to save", () => {
    setup();
    expect(screen.getByText(/Auto-saved before restoring “v1”/)).toBeTruthy();
  });

  it("when nothing would change it says so and cannot be confirmed", () => {
    const { onConfirm } = setup({ preview: preview({ changed: false, total: 0, cells: 0, rows: 0 }) });
    expect(screen.getByText(/already matches this version/i)).toBeTruthy();
    expect((screen.getByText("Restore") as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getByText("Restore"));
    expect(onConfirm).not.toHaveBeenCalled();
  });

  it("still allows restoring while the preview loads or if it failed", () => {
    setup({ preview: null });
    expect(screen.getByText(/checking what would change/i)).toBeTruthy();
    expect((screen.getByText("Restore") as HTMLButtonElement).disabled).toBe(false);
    cleanup();
    setup({ preview: "error" });
    expect(screen.getByText(/couldn’t check what would change/i)).toBeTruthy();
    expect((screen.getByText("Restore") as HTMLButtonElement).disabled).toBe(false);
  });

  it("disables the buttons while busy", () => {
    setup({ busy: true });
    expect((screen.getByText("Restoring…") as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByText("Cancel") as HTMLButtonElement).disabled).toBe(true);
  });
});
