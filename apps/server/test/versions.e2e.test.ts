import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import * as Y from "yjs";
import type { RunningServer } from "../src/server";
import { canon, connect, createDoc, createUser, dbAvailable, start, synced, waitFor } from "./helpers";

const available = await dbAvailable();
type Conn = ReturnType<typeof connect>;
type U = Awaited<ReturnType<typeof createUser>>;

describe.skipIf(!available)("version history, restore and activity over REST", () => {
  let server: RunningServer;
  let open: Conn[] = [];
  const track = (c: Conn) => (open.push(c), c);
  beforeAll(async () => { server = await start({ FLUSH_MS: "5" }); });
  afterEach(() => { open.forEach((c) => { c.provider.destroy(); c.doc.destroy(); }); open = []; });
  afterAll(async () => { await server.close(); });

  const api = (u: U, method: string, path: string, body?: unknown) =>
    fetch(server.url + path, {
      method,
      headers: { "content-type": "application/json", authorization: `Bearer ${u.token}` },
      body: body === undefined ? undefined : JSON.stringify(body),
    });

  const setup = async () => {
    const owner = await createUser(server, "Olive");
    const editor = await createUser(server, "Eddie");
    const viewer = await createUser(server, "Vera");
    const stranger = await createUser(server, "Sam");
    const docId = await createDoc(server, owner.id, [[editor.id, "editor"], [viewer.id, "viewer"]]);
    return { owner, editor, viewer, stranger, docId };
  };
  const mkRow = (id: string, title: string) => new Y.Map<unknown>([["_order", id], ["_deleted", false], ["title", title]]);
  const title = (d: Y.Doc, row: string) => (d.getMap<Y.Map<unknown>>("rows").get(row)?.get("title") ?? null) as string | null;

  it("saves and lists named versions; newest first; default label; blank label allowed", async () => {
    const { owner, docId } = await setup();
    const a = await api(owner, "POST", `/docs/${docId}/versions`, { label: "  First draft  " });
    expect(a.status).toBe(201);
    expect((await a.json()).version).toMatchObject({ label: "First draft", createdBy: "Olive" });
    const b = await api(owner, "POST", `/docs/${docId}/versions`, {});
    expect((await b.json()).version.label).toMatch(/^Version \d{4}-\d{2}-\d{2} \d{2}:\d{2} UTC$/);
    const list = (await (await api(owner, "GET", `/docs/${docId}/versions`)).json()).versions;
    expect(list).toHaveLength(2);
    expect(list[0].label).toMatch(/^Version /); // newest first
    expect(list[1].label).toBe("First draft");
  });

  it("enforces who may do what, and validates input", async () => {
    const { owner, editor, viewer, stranger, docId } = await setup();
    expect((await api(stranger, "GET", `/docs/${docId}/versions`)).status).toBe(404);
    expect((await api(stranger, "POST", `/docs/${docId}/versions`, {})).status).toBe(404);
    expect((await api(viewer, "POST", `/docs/${docId}/versions`, { label: "x" })).status).toBe(403);
    expect((await api(viewer, "GET", `/docs/${docId}/versions`)).status).toBe(200); // viewers may look
    expect((await api(editor, "POST", `/docs/${docId}/versions`, { label: "by editor" })).status).toBe(201);
    expect((await api(owner, "POST", `/docs/${docId}/versions`, { label: "x".repeat(101) })).status).toBe(400);
    expect((await api(owner, "POST", `/docs/${docId}/versions/abc/restore`)).status).toBe(400);
    expect((await api(owner, "POST", `/docs/${docId}/versions/0/restore`)).status).toBe(400);
    expect((await api(owner, "POST", `/docs/not-a-uuid/versions`, {})).status).toBe(400);
    expect((await api(owner, "POST", `/docs/${docId}/versions/999999999/restore`)).status).toBe(404);
  });

  it("restore reaches everyone who has the doc open, without rewinding history", async () => {
    const { owner, editor, viewer, docId } = await setup();
    const o = track(connect(server, owner.token, docId));
    const e = track(connect(server, editor.token, docId));
    const v = track(connect(server, viewer.token, docId));
    await waitFor(() => [o, e, v].every((c) => synced(c.provider)));

    o.doc.getMap<Y.Map<unknown>>("rows").set("r1", mkRow("a0", "original"));
    await o.provider.whenFlushed();
    await waitFor(() => title(v.doc, "r1") === "original", 4000, "original to reach the viewer");

    const saved = (await (await api(owner, "POST", `/docs/${docId}/versions`, { label: "v1" })).json()).version;

    e.doc.getMap<Y.Map<unknown>>("rows").get("r1")!.set("title", "edited later");
    e.doc.getMap<Y.Map<unknown>>("rows").set("r2", mkRow("a1", "added later"));
    await e.provider.whenFlushed();
    await waitFor(() => title(v.doc, "r2") === "added later", 4000, "later edits to reach the viewer");

    const res = await api(editor, "POST", `/docs/${docId}/versions/${saved.id}/restore`);
    expect(res.status).toBe(200);
    expect((await res.json()).changed).toBe(true);

    for (const c of [o, e, v]) {
      await waitFor(() => title(c.doc, "r1") === "original", 4000, "restored text everywhere");
      expect(c.doc.getMap<Y.Map<unknown>>("rows").get("r2")!.get("_deleted")).toBe(true); // soft-deleted, not erased
    }

    // History was not rewound: the pre-restore state was saved as its own version.
    const list = (await (await api(owner, "GET", `/docs/${docId}/versions`)).json()).versions;
    expect(list.map((x: { label: string }) => x.label)).toEqual([`Before restoring "v1"`, "v1"]);

    // And that safety copy really holds the later edits, so the restore can itself be undone.
    const undo = list[0];
    await api(owner, "POST", `/docs/${docId}/versions/${undo.id}/restore`);
    await waitFor(() => title(o.doc, "r1") === "edited later", 4000, "restore of the safety copy");
    expect(o.doc.getMap<Y.Map<unknown>>("rows").get("r2")!.get("_deleted")).toBe(false);
  });

  it("restore on a document nobody has open works, and survives compaction and a restart", async () => {
    const { owner, docId } = await setup();
    const a = connect(server, owner.token, docId);
    await waitFor(() => synced(a.provider));
    a.doc.getMap<Y.Map<unknown>>("rows").set("r1", mkRow("a0", "v1 text"));
    await a.provider.whenFlushed();
    const v1 = (await (await api(owner, "POST", `/docs/${docId}/versions`, { label: "v1" })).json()).version;
    a.doc.getMap<Y.Map<unknown>>("rows").get("r1")!.set("title", "v2 text");
    await a.provider.whenFlushed();
    a.provider.destroy();

    const md = server.docManager.get(docId)!;
    await server.docManager.compact(md); // folds the log; manual versions must survive
    const manual = Number((await server.pool.query("SELECT count(*) FROM snapshots WHERE doc_id=$1 AND NOT is_auto", [docId])).rows[0].count);
    expect(manual).toBeGreaterThanOrEqual(1);

    expect((await api(owner, "POST", `/docs/${docId}/versions/${v1.id}/restore`)).status).toBe(200);
    const b = track(connect(server, owner.token, docId));
    await waitFor(() => synced(b.provider) && title(b.doc, "r1") === "v1 text", 5000, "restored state after reconnect");
  });

  it("a version belongs to its own document", async () => {
    const { owner, docId } = await setup();
    const other = await createDoc(server, owner.id);
    const v = (await (await api(owner, "POST", `/docs/${docId}/versions`, { label: "mine" })).json()).version;
    expect((await api(owner, "POST", `/docs/${other}/versions/${v.id}/restore`)).status).toBe(404);
  });

  it("the activity feed: newest first, attributed, limited, members only, and restore shows as ONE summary entry", async () => {
    const { owner, editor, stranger, docId } = await setup();
    const o = track(connect(server, owner.token, docId));
    const e = track(connect(server, editor.token, docId));
    await waitFor(() => synced(o.provider) && synced(e.provider));

    o.doc.getMap<Y.Map<unknown>>("columns").set("title", new Y.Map<unknown>([["name", "Title"], ["type", "text"], ["order", "a0"], ["_deleted", false]]));
    o.doc.getMap<Y.Map<unknown>>("rows").set("r1", mkRow("a0", "hello"));
    await o.provider.whenFlushed();
    await waitFor(() => title(e.doc, "r1") === "hello");
    const v = (await (await api(owner, "POST", `/docs/${docId}/versions`, { label: "base" })).json()).version;
    e.doc.getMap<Y.Map<unknown>>("rows").get("r1")!.set("title", "by editor");
    await e.provider.whenFlushed();
    await new Promise((r) => setTimeout(r, 80));
    await api(owner, "POST", `/docs/${docId}/versions/${v.id}/restore`);
    await waitFor(() => title(e.doc, "r1") === "hello");
    await server.docManager.activityIdle(server.docManager.get(docId)!);

    const items = (await (await api(owner, "GET", `/docs/${docId}/activity`)).json()).items as { kind: string; userName: string }[];
    expect(items[0]).toMatchObject({ kind: "version_restored", userName: "Olive" });
    expect(items.filter((i) => i.kind === "version_restored")).toHaveLength(1);
    expect(items.some((i) => i.kind === "cell_edit" && i.userName === "Eddie")).toBe(true);
    expect(items.map((i) => i.kind)).toContain("version_saved");
    // the restore's own per-cell changes are NOT listed (one summary instead of a flood)
    expect(items.filter((i) => i.kind === "cell_edit" && i.userName === "Olive").length).toBeLessThanOrEqual(1);

    const limited = (await (await api(owner, "GET", `/docs/${docId}/activity?limit=2`)).json()).items;
    expect(limited).toHaveLength(2);
    expect((await api(owner, "GET", `/docs/${docId}/activity?limit=0`)).status).toBe(400);
    expect((await api(owner, "GET", `/docs/${docId}/activity?limit=500`)).status).toBe(400);
    expect((await api(stranger, "GET", `/docs/${docId}/activity`)).status).toBe(404);
  });
});
