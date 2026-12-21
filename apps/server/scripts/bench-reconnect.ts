/**
 * Roadmap Week 4 benchmark: how long does reconnecting take after N offline edits?
 * One client goes offline and makes N edits (one transaction each, like typing), then reconnects.
 * Measured from resume() to (a) the server acknowledging everything and (b) a SECOND client having the last edit.
 *   npm run bench:reconnect
 */
import "dotenv/config";
import { performance } from "node:perf_hooks";
import * as Y from "yjs";
import { SyncProvider } from "@collab/sync";
import { signAccessToken } from "@collab/shared";
import { loadConfig } from "../src/config";
import { startServer } from "../src/server";

const SIZES = (process.env.BENCH_SIZES ?? "100,1000,10000").split(",").map(Number);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

(async () => {
  const config = loadConfig();
  const server = await startServer({ ...config, PORT: 0 });
  const userId = (await server.pool.query("INSERT INTO users (email, password_hash, name) VALUES ($1, 'x', 'bench') RETURNING id", [`bench-${Date.now()}@bench.dev`])).rows[0].id as string;
  const token = await signAccessToken(config.JWT_SECRET, { sub: userId });
  const docIds: string[] = [];

  console.log("\nReconnect after offline edits (same machine, local Postgres)\n");
  console.log("offline edits   update size   server ack    other client has it");
  for (const n of SIZES) {
    const docId = (await server.pool.query("INSERT INTO documents (name, owner_id) VALUES ('bench', $1) RETURNING id", [userId])).rows[0].id as string;
    await server.pool.query("INSERT INTO document_members VALUES ($1, $2, 'owner')", [docId, userId]);
    docIds.push(docId);

    const mk = () => { const doc = new Y.Doc(); return { doc, p: new SyncProvider(doc, { url: server.url, docId, getToken: async () => token, batchMs: 5 }) }; };
    const a = mk();
    const b = mk();
    while (a.p.getState().status !== "synced" || b.p.getState().status !== "synced") await sleep(5);

    a.doc.transact(() => {
      const rows = a.doc.getMap<Y.Map<unknown>>("rows");
      for (let r = 0; r < 100; r++) rows.set(`r${r}`, new Y.Map<unknown>([["_order", `a${String(r).padStart(3, "0")}`], ["_deleted", false]]));
    });
    while (a.p.getState().pending > 0) await sleep(5);
    while (b.doc.getMap("rows").size < 100) await sleep(5);

    a.p.pause();
    while (a.p.getState().status !== "offline") await sleep(5);
    const rows = a.doc.getMap<Y.Map<unknown>>("rows");
    for (let i = 0; i < n; i++) rows.get(`r${i % 100}`)!.set(`c${i % 5}`, i);
    const last = `r${(n - 1) % 100}`;
    const lastCol = `c${(n - 1) % 5}`;
    const bytes = Y.encodeStateAsUpdate(a.doc, Y.encodeStateVector(b.doc)).byteLength;

    const t0 = performance.now();
    a.p.resume();
    let tAck = 0;
    let tOther = 0;
    while (!tAck || !tOther) {
      if (!tAck && a.p.getState().status === "synced" && a.p.getState().pending === 0) tAck = performance.now() - t0;
      if (!tOther && (b.doc.getMap<Y.Map<unknown>>("rows").get(last)?.get(lastCol) ?? null) === n - 1) tOther = performance.now() - t0;
      if (performance.now() - t0 > 60_000) throw new Error(`timed out for n=${n}`);
      await sleep(1);
    }
    console.log(`${String(n).padStart(13)}   ${(bytes / 1024).toFixed(0).padStart(8)} KiB   ${tAck.toFixed(0).padStart(7)} ms   ${tOther.toFixed(0).padStart(10)} ms`);
    a.p.destroy(); b.p.destroy();
  }
  console.log("");

  await server.close();
  const { Pool } = await import("pg");
  const p = new Pool({ connectionString: config.DATABASE_URL });
  await p.query("DELETE FROM documents WHERE id = ANY($1)", [docIds]);
  await p.query("DELETE FROM users WHERE id = $1", [userId]);
  await p.end();
})().catch((e) => { console.error(e); process.exit(1); });
