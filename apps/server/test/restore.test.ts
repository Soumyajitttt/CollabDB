import { describe, expect, it } from "vitest";
import * as Y from "yjs";
import { applyVersion, previewRestore } from "../src/docs/restore";
import { canon } from "./helpers";

/** Same shape the web app writes: rows/columns are maps of maps; long text is a Y.Text inside a row. */
function build(fn: (rows: Y.Map<Y.Map<unknown>>, cols: Y.Map<Y.Map<unknown>>, doc: Y.Doc) => void) {
  const doc = new Y.Doc();
  doc.transact(() => fn(doc.getMap("rows"), doc.getMap("columns"), doc));
  return doc;
}
const col = (name: string, order: string, type = "text") => new Y.Map<unknown>([["name", name], ["type", type], ["order", order], ["_deleted", false]]);
const row = (order: string, cells: Record<string, unknown> = {}) => {
  const m = new Y.Map<unknown>([["_order", order], ["_deleted", false]]);
  for (const [k, v] of Object.entries(cells)) m.set(k, typeof v === "string" && k === "notes" ? new Y.Text(v) : v);
  return m;
};
const clone = (d: Y.Doc) => { const c = new Y.Doc(); Y.applyUpdate(c, Y.encodeStateAsUpdate(d)); return c; };
const view = (d: Y.Doc) => canon({ rows: d.getMap("rows").toJSON(), columns: d.getMap("columns").toJSON() });
const restore = (current: Y.Doc, target: Y.Doc) => {
  let update: Uint8Array | null = null;
  current.on("update", (u: Uint8Array) => (update = u));
  current.transact(() => applyVersion(current, target), "restore");
  return update as Uint8Array | null;
};

describe("applyVersion (restore as a new update)", () => {
  const version = () =>
    build((rows, cols) => {
      cols.set("c1", col("Title", "a0"));
      cols.set("c2", col("Estimate", "a1", "number"));
      rows.set("r1", row("a0", { c1: "Write docs", c2: 3, notes: "first draft" }));
      rows.set("r2", row("a1", { c1: "Ship it", c2: 5 }));
    });

  it("puts changed cells back and removes cells the version did not have", () => {
    const target = version();
    const live = clone(target);
    live.transact(() => {
      const r1 = live.getMap<Y.Map<unknown>>("rows").get("r1")!;
      r1.set("c1", "Changed");
      r1.set("c3", "a cell that did not exist then");
    });
    restore(live, target);
    const r1 = live.getMap<Y.Map<unknown>>("rows").get("r1")!.toJSON();
    expect(r1.c1).toBe("Write docs");
    expect("c3" in r1).toBe(false);
  });

  it("soft-deletes rows created after the version (they stay in the doc) and revives rows deleted since", () => {
    const target = version();
    const live = clone(target);
    live.transact(() => {
      live.getMap<Y.Map<unknown>>("rows").set("r3", row("a2", { c1: "Added later" }));
      live.getMap<Y.Map<unknown>>("rows").get("r2")!.set("_deleted", true);
    });
    restore(live, target);
    const rows = live.getMap<Y.Map<unknown>>("rows");
    expect(rows.get("r3")!.get("_deleted")).toBe(true); // kept, not erased
    expect(rows.get("r3")!.get("c1")).toBe("Added later");
    expect(rows.get("r2")!.get("_deleted")).toBe(false);
  });

  it("reverts column renames, type changes and deletions", () => {
    const target = version();
    const live = clone(target);
    live.transact(() => {
      const c = live.getMap<Y.Map<unknown>>("columns");
      c.get("c1")!.set("name", "Renamed");
      c.get("c2")!.set("type", "text");
      c.get("c2")!.set("_deleted", true);
    });
    restore(live, target);
    const c = live.getMap<Y.Map<unknown>>("columns").toJSON();
    expect(c.c1.name).toBe("Title");
    expect(c.c2.type).toBe("number");
    expect(c.c2._deleted).toBe(false);
  });

  it("restores long text by editing only what differs", () => {
    const target = version();
    const live = clone(target);
    live.transact(() => {
      const t = live.getMap<Y.Map<unknown>>("rows").get("r1")!.get("notes") as Y.Text;
      t.insert(t.length, " plus more");
    });
    restore(live, target);
    expect((live.getMap<Y.Map<unknown>>("rows").get("r1")!.get("notes") as Y.Text).toString()).toBe("first draft");
  });

  it("makes every row and column of the version equal to it", () => {
    const target = version();
    const live = clone(target);
    live.transact(() => {
      const rows = live.getMap<Y.Map<unknown>>("rows");
      rows.get("r1")!.set("c2", 99);
      rows.get("r2")!.set("_order", "zz");
      live.getMap<Y.Map<unknown>>("columns").get("c1")!.set("order", "b9");
    });
    restore(live, target);
    expect(view(live)).toBe(view(target));
  });

  it("is a normal update: a client that still has the old state converges by applying it", () => {
    const target = version();
    const live = clone(target);
    const bystander = clone(live);
    live.transact(() => live.getMap<Y.Map<unknown>>("rows").get("r1")!.set("c1", "edited"));
    Y.applyUpdate(bystander, Y.encodeStateAsUpdate(live, Y.encodeStateVector(bystander)));
    const update = restore(live, target)!;
    expect(update).not.toBeNull();
    Y.applyUpdate(bystander, update);
    expect(view(bystander)).toBe(view(live));
  });

  it("does nothing, and creates no update, when the doc already matches", () => {
    const target = version();
    expect(restore(clone(target), target)).toBeNull();
  });

  it("restoring twice changes nothing the second time", () => {
    const target = version();
    const live = clone(target);
    live.transact(() => live.getMap<Y.Map<unknown>>("rows").get("r2")!.set("c2", 1));
    expect(restore(live, target)).not.toBeNull();
    expect(restore(live, target)).toBeNull();
  });

  it("keeps edits made after the version to rows it did not touch only as soft-deleted data", () => {
    const target = version();
    const live = clone(target);
    live.transact(() => live.getMap<Y.Map<unknown>>("rows").set("r9", row("a9", { c1: "later", c2: 7 })));
    restore(live, target);
    const r9 = live.getMap<Y.Map<unknown>>("rows").get("r9")!;
    expect(r9.get("c2")).toBe(7); // data still there, so a later restore can bring the row back
  });
});

describe("previewRestore (dry run)", () => {
  const base = () =>
    build((rows, cols) => {
      cols.set("c1", col("Title", "a0"));
      rows.set("r1", row("a0", { c1: "one" }));
    });

  it("counts cells, rows and columns in human terms, and never touches the live doc", () => {
    const target = base();
    const live = clone(target);
    live.transact(() => {
      live.getMap<Y.Map<unknown>>("rows").get("r1")!.set("c1", "edited");
      live.getMap<Y.Map<unknown>>("rows").set("r2", row("a1", { c1: "new" }));
      live.getMap<Y.Map<unknown>>("columns").get("c1")!.set("name", "Renamed");
    });
    const before = view(live);
    const p = previewRestore(live, target);
    expect(p).toMatchObject({ changed: true, cells: 1, rows: 1, columns: 1, total: 3 });
    expect(view(live)).toBe(before);
  });

  it("agrees with the real restore about whether anything changes", () => {
    const target = base();
    const same = clone(target);
    expect(previewRestore(same, target)).toMatchObject({ changed: false, total: 0 });
    expect(restore(same, target)).toBeNull();

    const different = clone(target);
    different.transact(() => different.getMap<Y.Map<unknown>>("rows").get("r1")!.set("c1", "x"));
    expect(previewRestore(different, target).changed).toBe(true);
    expect(restore(different, target)).not.toBeNull();
  });
});
