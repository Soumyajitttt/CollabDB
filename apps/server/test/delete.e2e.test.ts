import * as Y from "yjs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { describeEvents, watchActivity } from "../src/docs/activity";
import { createDoc, createUser, dbAvailable, start } from "./helpers";

describe("activity for undo", () => {
  it("records Undo and Redo of adding a column or a row", () => {
    const doc = new Y.Doc();
    const cols = doc.getMap<Y.Map<unknown>>("columns");
    const rows = doc.getMap<Y.Map<unknown>>("rows");
    const seen: string[] = [];
    watchActivity(doc, (ev) => ev.forEach((e) => seen.push(`${e.kind}:${e.payload.colName ?? ""}`)));
    const undo = new Y.UndoManager([rows, cols], { trackedOrigins: new Set(["local"]), captureTimeout: 0 });
    doc.transact(() => { const c = new Y.Map<unknown>(); c.set("name", "Price"); c.set("_deleted", false); cols.set("c1", c); }, "local");
    undo.undo();
    undo.redo();
    undo.stopCapturing();
    doc.transact(() => { const r = new Y.Map<unknown>(); r.set("_deleted", false); rows.set("r1", r); }, "local");
    undo.undo();
    expect(seen).toEqual(["column_add:Price", "column_delete:Price", "column_add:Price", "row_add:", "row_delete:"]);
    expect(describeEvents(doc, [])).toEqual([]);
  });
});

const ok = await dbAvailable();
describe.skipIf(!ok)("deleting tables and versions", () => {
  let server: Awaited<ReturnType<typeof start>>;
  beforeAll(async () => { server = await start(); });
  afterAll(async () => { await server.close(); });

  const call = (token: string, path: string, method = "GET", body?: unknown) =>
    fetch(server.url + path, { method, headers: { authorization: `Bearer ${token}`, "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined });

  it("only the owner can delete; the table still loads after a version is removed", async () => {
    const owner = await createUser(server);
    const editor = await createUser(server);
    const doc = await createDoc(server, owner.id, [[editor.id, "editor"]]);
    const id = typeof doc === "string" ? doc : (doc as { id: string }).id;

    const saved = await (await call(owner.token, `/docs/${id}/versions`, "POST", { label: "v1" })).json() as { version: { id: string } };
    const vid = saved.version.id;
    expect((await call(editor.token, `/docs/${id}/versions/${vid}`, "DELETE")).status).toBe(403);
    expect((await call(owner.token, `/docs/${id}/versions/${vid}`, "DELETE")).status).toBe(200);
    expect((await call(owner.token, `/docs/${id}/versions/${vid}`, "DELETE")).status).toBe(404);
    expect((await (await call(owner.token, `/docs/${id}/versions`)).json() as { versions: unknown[] }).versions).toEqual([]);

    expect((await call(editor.token, `/docs/${id}`, "DELETE")).status).toBe(403);
    expect((await call(owner.token, `/docs/${id}`, "DELETE")).status).toBe(200);
    expect((await call(owner.token, `/docs/${id}/members`)).status).toBe(404);
    expect(server.docManager.get(id)).toBeUndefined();
  });
});