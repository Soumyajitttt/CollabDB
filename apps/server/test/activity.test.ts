import { afterAll, beforeAll, describe, expect, it } from "vitest";
import * as Y from "yjs";
import { DocManager } from "../src/docs/DocManager";
import type { RunningServer } from "../src/server";
import { createDoc, createUser, dbAvailable, start } from "./helpers";

const available = await dbAvailable();

/** A stand-in for one browser: builds real updates the same way the web app does. */
function client() {
  const doc = new Y.Doc();
  const rows = doc.getMap<Y.Map<unknown>>("rows");
  const cols = doc.getMap<Y.Map<unknown>>("columns");
  let last!: Uint8Array;
  doc.on("update", (u: Uint8Array) => (last = u));
  const run = (fn: () => void) => { doc.transact(fn); return last; };
  return {
    doc, rows, cols, run,
    addColumn: (id: string, name: string, order: string) => run(() => cols.set(id, new Y.Map<unknown>([["name", name], ["type", "text"], ["order", order], ["_deleted", false]]))),
    addRow: (id: string, order: string) => run(() => rows.set(id, new Y.Map<unknown>([["_order", order], ["_deleted", false]]))),
    setCell: (row: string, colId: string, v: unknown) => run(() => rows.get(row)!.set(colId, v)),
  };
}

describe.skipIf(!available)("activity feed", () => {
  let server: RunningServer;
  let ann: string;
  let bob: string;
  beforeAll(async () => {
    server = await start();
    ann = (await createUser(server, "Ann")).id;
    bob = (await createUser(server, "Bob")).id;
  });
  afterAll(async () => { await server.close(); });

  const manager = (over = {}) => new DocManager(server.pool, { flushMs: 5, evictAfterMs: 60_000, activityWindowMs: 300, ...over });
  const feed = async (docId: string) =>
    (await server.pool.query("SELECT kind, user_id, payload FROM activity WHERE doc_id = $1 ORDER BY id", [docId])).rows;

  /** Open a doc, run a script against it as `userId`, wait for activity writes to land. */
  async function session(over = {}) {
    const docId = await createDoc(server, ann);
    const dm = manager(over);
    const md = await dm.acquire(docId);
    const send = (u: Uint8Array, userId = ann) => dm.applyUpdate(md, u, userId, () => {});
    const settle = async () => { await dm.activityIdle(md); return feed(docId); };
    return { docId, dm, md, send, settle };
  }

  it("records who changed which cell, from what to what, with the column name and a row label", async () => {
    const { send, settle } = await session();
    const c = client();
    send(c.addColumn("title", "Title", "a0"));
    send(c.addColumn("status", "Status", "a1"));
    send(c.addRow("r1", "a0"));
    send(c.setCell("r1", "title", "Write docs"));
    send(c.setCell("r1", "status", "Todo"));
    const kinds = (await settle()).map((r) => r.kind);
    expect(kinds).toEqual(["column_add", "column_add", "row_add", "cell_edit", "cell_edit"]);
    const edit = (await settle()).find((r) => r.kind === "cell_edit" && r.payload.colName === "Status")!;
    expect(edit.payload).toMatchObject({ rowId: "r1", colId: "status", colName: "Status", rowLabel: "Write docs", from: null, to: "Todo" });
  });

  it("merges rapid edits to the same cell by the same person into ONE entry (no entry per keystroke)", async () => {
    const { send, settle } = await session();
    const c = client();
    send(c.addColumn("title", "Title", "a0"));
    send(c.addRow("r1", "a0"));
    for (let i = 1; i <= 25; i++) send(c.setCell("r1", "title", "x".repeat(i)));
    const edits = (await settle()).filter((r) => r.kind === "cell_edit");
    expect(edits).toHaveLength(1);
    expect(edits[0]!.payload.to).toBe("x".repeat(25));
  });

  it("merges long-text typing too, and keeps the latest text", async () => {
    const { send, settle } = await session();
    const c = client();
    send(c.addColumn("notes", "Notes", "a0"));
    send(c.addRow("r1", "a0"));
    send(c.run(() => c.rows.get("r1")!.set("notes", new Y.Text())));
    for (const ch of "hello") send(c.run(() => { const t = c.rows.get("r1")!.get("notes") as Y.Text; t.insert(t.length, ch); }));
    const edits = (await settle()).filter((r) => r.kind === "cell_edit");
    expect(edits).toHaveLength(1);
    expect(edits[0]!.payload).toMatchObject({ text: true, to: "hello" });
  });

  it("starts a new entry after the window, and never merges different people or different cells", async () => {
    const { send, settle } = await session({ activityWindowMs: 120 });
    const c = client();
    send(c.addColumn("a", "A", "a0"));
    send(c.addColumn("b", "B", "a1"));
    send(c.addRow("r1", "a0"));
    send(c.setCell("r1", "a", 1), ann);
    send(c.setCell("r1", "a", 2), bob); // another person, same cell
    send(c.setCell("r1", "b", 3), ann); // same person, another cell
    await new Promise((r) => setTimeout(r, 200));
    send(c.setCell("r1", "a", 4), ann); // window over
    const edits = (await settle()).filter((r) => r.kind === "cell_edit");
    expect(edits.map((e) => [e.user_id === ann ? "ann" : "bob", e.payload.colId, e.payload.to])).toEqual([
      ["ann", "a", 1], ["bob", "a", 2], ["ann", "b", 3], ["ann", "a", 4],
    ]);
  });

  it("describes row and column structure changes", async () => {
    const { send, settle } = await session();
    const c = client();
    send(c.addColumn("title", "Title", "a0"));
    send(c.addRow("r1", "a0"));
    send(c.setCell("r1", "title", "Plan"));
    send(c.run(() => c.rows.get("r1")!.set("_order", "a5")));
    send(c.run(() => c.rows.get("r1")!.set("_deleted", true)));
    send(c.run(() => c.rows.get("r1")!.set("_deleted", false)));
    send(c.run(() => c.cols.get("title")!.set("name", "Name")));
    send(c.run(() => c.cols.get("title")!.set("type", "number")));
    send(c.run(() => c.cols.get("title")!.set("_deleted", true)));
    send(c.run(() => c.cols.get("title")!.set("_deleted", false)));
    const kinds = (await settle()).map((r) => r.kind);
    expect(kinds).toEqual([
      "column_add", "row_add", "cell_edit", "row_move", "row_delete", "row_restore",
      "column_rename", "column_type", "column_delete", "column_restore",
    ]);
    const rename = (await settle()).find((r) => r.kind === "column_rename")!;
    expect(rename.payload).toMatchObject({ from: "Title", to: "Name" });
  });

  it("shortens long values", async () => {
    const { send, settle } = await session();
    const c = client();
    send(c.addColumn("t", "T", "a0"));
    send(c.addRow("r1", "a0"));
    send(c.setCell("r1", "t", "y".repeat(500)));
    const e = (await settle()).find((r) => r.kind === "cell_edit")!;
    expect(String(e.payload.to).length).toBeLessThanOrEqual(80);
  });

  it("does not create entries when a document is loaded back from the database", async () => {
    const { docId, dm, send, settle } = await session();
    const c = client();
    send(c.addColumn("t", "T", "a0"));
    send(c.addRow("r1", "a0"));
    send(c.setCell("r1", "t", "hi"));
    await settle();
    await dm.flush(dm.get(docId)!);
    const before = (await feed(docId)).length;
    const fresh = manager();
    const md2 = await fresh.acquire(docId); // replays the whole history
    await fresh.activityIdle(md2);
    expect((await feed(docId)).length).toBe(before);
    expect(md2.doc.getMap("rows").size).toBe(1);
    await dm.shutdown(); await fresh.shutdown();
  });

  it("does not log a duplicate update twice", async () => {
    const { send, settle } = await session();
    const c = client();
    send(c.addColumn("t", "T", "a0"));
    const u = c.addRow("r1", "a0");
    send(u); send(u); send(u);
    expect((await settle()).filter((r) => r.kind === "row_add")).toHaveLength(1);
  });
});
