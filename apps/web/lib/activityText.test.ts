import { describe, expect, it } from "vitest";
import { describeActivity, timeAgo } from "./activityText";

describe("describeActivity", () => {
  it("describes a cell change with names and values", () => {
    expect(describeActivity({ kind: "cell_edit", payload: { colName: "Status", rowLabel: "Write docs", from: "Todo", to: "Done" } }))
      .toBe("changed “Status” in “Write docs” from “Todo” to “Done”");
  });
  it("says empty / yes / no instead of null / true / false", () => {
    expect(describeActivity({ kind: "cell_edit", payload: { colName: "Done", from: null, to: true } })).toBe("changed “Done” from empty to yes");
  });
  it("describes typing in a long-text cell without dumping the text", () => {
    expect(describeActivity({ kind: "cell_edit", payload: { colName: "Notes", rowLabel: "Plan", text: true, to: "secret essay" } })).toBe("edited “Notes” in “Plan”");
  });
  it("covers rows, columns and versions", () => {
    expect(describeActivity({ kind: "row_add", payload: {} })).toBe("added a row");
    expect(describeActivity({ kind: "row_delete", payload: { rowLabel: "Old" } })).toBe("deleted the row “Old”");
    expect(describeActivity({ kind: "column_rename", payload: { from: "A", to: "B" } })).toBe("renamed the column “A” to “B”");
    expect(describeActivity({ kind: "column_type", payload: { colName: "Estimate", from: "text", to: "number" } })).toBe("changed the type of “Estimate” from text to number");
    expect(describeActivity({ kind: "version_restored", payload: { label: "v1" } })).toBe("restored the version “v1”");
  });
});

describe("bulk entries", () => {
  it("say how many instead of listing them", () => {
    expect(describeActivity({ kind: "row_add", payload: { count: 10000 } })).toBe("added 10,000 rows");
    expect(describeActivity({ kind: "cell_edit", payload: { count: 40 } })).toBe("changed 40 cells");
    expect(describeActivity({ kind: "row_delete", payload: { count: 7 } })).toBe("deleted 7 rows");
  });
  it("a count of 1 reads like a normal entry", () => {
    expect(describeActivity({ kind: "row_add", payload: { count: 1 } })).toBe("added a row");
  });
});

describe("timeAgo", () => {
  const now = Date.parse("2026-12-24T12:00:00Z");
  it("uses friendly units", () => {
    expect(timeAgo("2026-12-24T11:59:58Z", now)).toBe("just now");
    expect(timeAgo("2026-12-24T11:59:30Z", now)).toBe("30 s ago");
    expect(timeAgo("2026-12-24T11:50:00Z", now)).toBe("10 min ago");
    expect(timeAgo("2026-12-24T09:00:00Z", now)).toBe("3 h ago");
  });
});
