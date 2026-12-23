import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { RunningServer } from "../src/server";
import { tidyActivityFloods } from "../src/db/tidyActivity";
import { createDoc, createUser, dbAvailable, start } from "./helpers";

const available = await dbAvailable();

describe.skipIf(!available)("tidying old activity floods", () => {
  let server: RunningServer;
  beforeAll(async () => { server = await start(); });
  afterAll(async () => { await server.close(); });

  const add = (docId: string, userId: string, kind: string, at: string, payload: object = {}, n = 1) =>
    server.pool.query(
      `INSERT INTO activity (doc_id, user_id, kind, payload, created_at)
       SELECT $1, $2, $3, $4::jsonb, $5::timestamptz FROM generate_series(1, $6)`,
      [docId, userId, kind, JSON.stringify(payload), at, n],
    );
  const rows = async (docId: string) =>
    (await server.pool.query("SELECT kind, payload FROM activity WHERE doc_id = $1 ORDER BY created_at, id", [docId])).rows;

  it("folds a burst of 'added a row' into one entry with the total, and leaves everything else alone", async () => {
    const u = (await createUser(server)).id;
    const docId = await createDoc(server, u);
    await add(docId, u, "row_add", "2026-12-20 10:00:10+00", {}, 40); // the flood
    await add(docId, u, "row_add", "2026-12-20 10:07:10+00", {}, 3); // a normal few
    await add(docId, u, "cell_edit", "2026-12-20 10:00:30+00", { colName: "T", from: 1, to: 2 }, 20); // fast real edits: NOT touched
    await add(docId, u, "version_saved", "2026-12-20 10:00:40+00", { label: "v1" });

    const dry = await tidyActivityFloods(server.pool, false);
    expect(dry.groups).toBeGreaterThanOrEqual(1);
    expect((await rows(docId)).length).toBe(40 + 3 + 20 + 1); // dry run changes nothing

    await tidyActivityFloods(server.pool, true);
    const after = await rows(docId);
    expect(after.filter((r) => r.kind === "row_add" && r.payload.count === 40)).toHaveLength(1);
    expect(after.filter((r) => r.kind === "row_add")).toHaveLength(1 + 3);
    expect(after.filter((r) => r.kind === "cell_edit")).toHaveLength(20);
    expect(after.filter((r) => r.kind === "version_saved")).toHaveLength(1);
  });

  it("is safe to run again, and adds up counts instead of counting entries when some are already folded", async () => {
    const u = (await createUser(server)).id;
    const docId = await createDoc(server, u);
    for (let i = 0; i < 6; i++) await add(docId, u, "row_add", `2026-12-21 09:00:${10 + i}+00`, { count: 1000 }); // six earlier bulk entries
    await tidyActivityFloods(server.pool, true);
    const first = await rows(docId);
    expect(first).toHaveLength(1);
    expect(first[0]!.payload.count).toBe(6000);
    await tidyActivityFloods(server.pool, true); // nothing left to fold
    expect(await rows(docId)).toEqual(first);
  });

  it("keeps different people and different tables apart", async () => {
    const [a, b] = [(await createUser(server)).id, (await createUser(server)).id];
    const d1 = await createDoc(server, a, [[b, "editor"]]);
    const d2 = await createDoc(server, a);
    await add(d1, a, "row_add", "2026-12-22 08:00:10+00", {}, 6);
    await add(d1, b, "row_add", "2026-12-22 08:00:10+00", {}, 6);
    await add(d2, a, "row_add", "2026-12-22 08:00:10+00", {}, 6);
    await tidyActivityFloods(server.pool, true);
    expect(await rows(d1)).toHaveLength(2);
    expect(await rows(d2)).toHaveLength(1);
  });
});
