import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import * as Y from "yjs";
import { SyncProvider } from "@collab/sync";
import type { RunningServer } from "../src/server";
import { connect, createDoc, createUser, dbAvailable, json, start, synced, waitFor } from "./helpers";

const available = await dbAvailable();
type Conn = ReturnType<typeof connect>;

describe.skipIf(!available)("offline editing and the unsynced-changes count", () => {
  let server: RunningServer;
  let open: Conn[] = [];
  const track = (c: Conn) => (open.push(c), c);
  beforeAll(async () => { server = await start(); });
  afterEach(() => { open.forEach((c) => { c.provider.destroy(); c.doc.destroy(); }); open = []; });
  afterAll(async () => { await server.close(); });

  const m = (d: Y.Doc) => d.getMap("m");
  const store = () => {
    const box: { sv: Uint8Array | null } = { sv: null };
    return { box, persistence: { load: () => box.sv, save: (sv: Uint8Array) => { box.sv = sv; } } };
  };

  it("is 0 while everything is in sync, even right after edits are acknowledged", async () => {
    const u = await createUser(server);
    const docId = await createDoc(server, u.id);
    const a = track(connect(server, u.token, docId));
    await waitFor(() => synced(a.provider));
    expect(a.provider.getState().unsynced).toBe(0);
    for (let i = 0; i < 5; i++) m(a.doc).set(`k${i}`, i);
    await a.provider.whenFlushed();
    await waitFor(() => a.provider.getState().unsynced === 0, 3000, "count back to 0");
  });

  it("counts edits made while offline, immediately and then exactly, and clears them once the server has them", async () => {
    const u = await createUser(server);
    const docId = await createDoc(server, u.id);
    const a = track(connect(server, u.token, docId));
    const b = track(connect(server, u.token, docId));
    await waitFor(() => synced(a.provider) && synced(b.provider));
    a.provider.pause();
    await waitFor(() => a.provider.getState().status === "offline");

    m(a.doc).set("first", 1);
    expect(a.provider.getState().unsynced).toBeGreaterThanOrEqual(1); // visible at once
    for (let i = 0; i < 9; i++) m(a.doc).set(`k${i}`, i);
    await waitFor(() => a.provider.getState().unsynced >= 10, 2000, "exact count");
    expect(b.doc.getMap("m").size).toBe(0); // the other client has seen nothing

    a.provider.resume();
    await waitFor(() => synced(a.provider) && a.provider.getState().pending === 0, 6000, "reconnect and ack");
    await waitFor(() => a.provider.getState().unsynced === 0, 3000, "count cleared");
    await waitFor(() => b.doc.getMap("m").size === 10, 4000, "the other client receives all 10");
  });

  it("remembers unsynced edits across a page reload when a store is given, and clears them after the next sync", async () => {
    const u = await createUser(server);
    const docId = await createDoc(server, u.id);
    const { box, persistence } = store();

    const doc1 = new Y.Doc();
    const p1 = new SyncProvider(doc1, { url: server.url, docId, getToken: async () => u.token, persistence, batchMs: 5, reconnectMinMs: 50, reconnectMaxMs: 300 });
    await waitFor(() => synced(p1) && p1.getState().unsynced === 0);
    expect(box.sv).not.toBeNull(); // a "last in sync" marker was saved
    p1.pause();
    await waitFor(() => p1.getState().status === "offline");
    for (let i = 0; i < 4; i++) m(doc1).set(`offline${i}`, i);
    await waitFor(() => p1.getState().unsynced >= 4);
    p1.destroy();

    // "Reload": the new page gets the doc back from local storage (simulated) and the saved marker.
    const doc2 = new Y.Doc();
    Y.applyUpdate(doc2, Y.encodeStateAsUpdate(doc1));
    const p2 = new SyncProvider(doc2, { url: server.url, docId, getToken: async () => u.token, persistence, batchMs: 5, reconnectMinMs: 50, reconnectMaxMs: 300 });
    expect(p2.getState().unsynced).toBeGreaterThanOrEqual(4); // known BEFORE any connection exists
    await waitFor(() => synced(p2) && p2.getState().pending === 0 && p2.getState().unsynced === 0, 6000, "sync after reload");
    const c = track(connect(server, u.token, docId));
    await waitFor(() => synced(c.provider) && c.doc.getMap("m").size === 4, 4000, "the offline edits reached the server");
    p2.destroy();
  });

  it("is 0 for a brand-new empty copy and never counts a viewer", async () => {
    const owner = await createUser(server);
    const viewer = await createUser(server);
    const docId = await createDoc(server, owner.id, [[viewer.id, "viewer"]]);
    const fresh = track(connect(server, viewer.token, docId));
    expect(fresh.provider.getState().unsynced).toBe(0);
    await waitFor(() => synced(fresh.provider));
    fresh.provider.pause();
    await waitFor(() => fresh.provider.getState().status === "offline");
    m(fresh.doc).set("typed", "by a viewer"); // the server would refuse this; the count must not pretend it matters
    await new Promise((r) => setTimeout(r, 250));
    expect(fresh.provider.getState().unsynced).toBe(0);
  });

  it("two people edit the same document offline for a while, then both reconnect and everything merges", async () => {
    const u1 = await createUser(server, "One");
    const u2 = await createUser(server, "Two");
    const docId = await createDoc(server, u1.id, [[u2.id, "editor"]]);
    const a = track(connect(server, u1.token, docId));
    const b = track(connect(server, u2.token, docId));
    await waitFor(() => synced(a.provider) && synced(b.provider));
    a.doc.getMap<Y.Map<unknown>>("rows").set("r1", new Y.Map<unknown>([["_order", "a0"], ["_deleted", false]]));
    await a.provider.whenFlushed();
    await waitFor(() => b.doc.getMap("rows").has("r1"));

    a.provider.pause(); b.provider.pause();
    await waitFor(() => a.provider.getState().status === "offline" && b.provider.getState().status === "offline");
    for (let i = 0; i < 60; i++) {
      (a.doc.getMap<Y.Map<unknown>>("rows").get("r1")!).set(`a${i}`, i);
      (b.doc.getMap<Y.Map<unknown>>("rows").get("r1")!).set(`b${i}`, i);
      a.doc.getMap<Y.Map<unknown>>("rows").set(`ra${i}`, new Y.Map<unknown>([["_order", `m${i}`], ["_deleted", false]]));
      b.doc.getMap<Y.Map<unknown>>("rows").set(`rb${i}`, new Y.Map<unknown>([["_order", `m${i}`], ["_deleted", false]])); // colliding order keys
    }
    await waitFor(() => a.provider.getState().unsynced >= 100 && b.provider.getState().unsynced >= 100, 3000, "both show many unsynced changes");

    a.provider.resume(); b.provider.resume();
    await waitFor(() => synced(a.provider) && synced(b.provider), 8000);
    await waitFor(() => json(a.doc) === json(b.doc), 8000, "convergence");
    expect(Object.keys(a.doc.getMap<Y.Map<unknown>>("rows").get("r1")!.toJSON()).filter((k) => /^[ab]\d+$/.test(k))).toHaveLength(120);
    expect(a.doc.getMap("rows").size).toBe(121);
    await waitFor(() => a.provider.getState().unsynced === 0 && b.provider.getState().unsynced === 0, 4000);
  });
});
