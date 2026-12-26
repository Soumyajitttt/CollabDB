import * as Y from "yjs";
import type { Pool } from "pg";
import { describe, expect, it } from "vitest";
import { DocManager } from "../src/docs/DocManager";

/** Just enough database for activity rows. */
function fakePool() {
  const rows: { id: string; user: string; kind: string; payload: any }[] = [];
  let n = 0;
  const query = async (sql: string, a: any[] = []) => {
    if (sql.startsWith("INSERT INTO activity")) { rows.push({ id: String(++n), user: a[1], kind: a[2], payload: a[3] }); return { rows: [{ id: String(n) }] }; }
    if (sql.startsWith("DELETE FROM activity")) rows.splice(rows.findIndex((r) => r.id === a[0]), 1);
    if (sql.startsWith("SELECT name")) return { rows: [{ name: a[0] }] };
    return { rows: [] };
  };
  return { rows, pool: { query, connect: async () => ({ query, release() {} }) } as unknown as Pool };
}

async function setup(windowMs = 5000) {
  const db = fakePool();
  const manager = new DocManager(db.pool, { flushMs: 1, evictAfterMs: 60_000, activityWindowMs: windowMs });
  const md = await manager.acquire("d");
  const client = () => new Y.Doc();
  const send = async (from: Y.Doc, user: string) => {
    manager.applyUpdate(md, Y.encodeStateAsUpdate(from, Y.encodeStateVector(md.doc)), user, () => {});
    await manager.activityIdle(md);
  };
  const pull = (to: Y.Doc) => Y.applyUpdate(to, Y.encodeStateAsUpdate(md.doc, Y.encodeStateVector(to)));
  const owner = client();
  owner.getMap("rows").set("r", new Y.Map([["c", "start"]]));
  await send(owner, "owner");
  db.rows.length = 0;
  const join = () => { const d = client(); pull(d); return d; };
  const set = (d: Y.Doc, v: string) => (d.getMap("rows").get("r") as Y.Map<unknown>).set("c", v);
  const value = () => (md.doc.getMap("rows").get("r") as Y.Map<unknown>).get("c");
  const notes = () => db.rows.filter((r) => r.kind === "cell_overwrite");
  return { db, manager, send, pull, join, set, value, notes };
}

describe("overwritten edit note", () => {
  for (const order of [["ann", "bob"], ["bob", "ann"]] as const) {
    it(`two offline edits to one cell, ${order[0]} syncs first`, async () => {
      const t = await setup();
      const docs = { ann: t.join(), bob: t.join() };
      t.set(docs.ann, "from ann");
      t.set(docs.bob, "from bob");
      for (const who of order) await t.send(docs[who], who);
      const winner = t.value() === "from ann" ? "ann" : "bob";
      const loser = winner === "ann" ? "bob" : "ann";
      expect(t.notes()).toHaveLength(1);
      expect(t.notes()[0]).toMatchObject({ user: winner, payload: { to: `from ${winner}`, from: `from ${loser}`, otherName: loser } });
      await t.manager.shutdown();
    });
  }

  it("no note when the second person saw the first value", async () => {
    const t = await setup();
    const ann = t.join(), bob = t.join();
    t.set(ann, "one");
    await t.send(ann, "ann");
    t.pull(bob);
    t.set(bob, "two");
    await t.send(bob, "bob");
    expect(t.notes()).toHaveLength(0);
    await t.manager.shutdown();
  });
});

describe("edit then undo", () => {
  it("leaves no entry inside the merge window", async () => {
    const t = await setup();
    const ann = t.join();
    t.set(ann, "h"); await t.send(ann, "ann");
    t.set(ann, "start"); await t.send(ann, "ann");
    expect(t.db.rows).toHaveLength(0);
    await t.manager.shutdown();
  });

  it("keeps both entries after the window", async () => {
    const t = await setup(20);
    const ann = t.join();
    t.set(ann, "h"); await t.send(ann, "ann");
    await new Promise((r) => setTimeout(r, 40));
    t.set(ann, "start"); await t.send(ann, "ann");
    expect(t.db.rows).toHaveLength(2);
    await t.manager.shutdown();
  });

  it("does not delete anything when someone else edited in between", async () => {
    const t = await setup();
    const ann = t.join(), bob = t.join();
    t.set(ann, "h"); await t.send(ann, "ann");
    t.pull(bob); t.set(bob, "bobs"); await t.send(bob, "bob");
    t.pull(ann); t.set(ann, "start"); await t.send(ann, "ann");
    expect(t.db.rows.map((r) => r.user)).toEqual(["ann", "bob", "ann"]);
    await t.manager.shutdown();
  });
});
