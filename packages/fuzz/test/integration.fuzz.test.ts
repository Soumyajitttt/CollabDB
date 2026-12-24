/** Layer 3: real server, real Socket.IO connections, real Postgres. Not replayable bit for bit: timing is real. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import * as Y from "yjs";
import fc from "fast-check";
import { DocManager } from "../../../apps/server/src/docs/DocManager";
import { connect, createDoc, createUser, dbAvailable, start, synced, sv, waitFor } from "../../../apps/server/test/helpers";
import type { RunningServer } from "../../../apps/server/src/server";
import { seedIfEmpty } from "../../../apps/web/lib/doc";
import { createUndoManager } from "../../../apps/web/lib/undo";
import { EDIT_KINDS, applyEdit, checkInvariants, stepArb, type Step } from "../src/model";
import { BIG, SEED, runs } from "./profile";

const up = await dbAvailable();
const KINDS = [...EDIT_KINDS, ...EDIT_KINDS, "offline", "online", "online", "cut", "restart"];

async function run(clients: number, steps: Step[]) {
  const over = { EVICT_AFTER_MS: "50", COMPACT_EVERY_UPDATES: "20" };
  let server: RunningServer = await start(over);
  const port = String(server.port);
  const user = await createUser(server);
  const docId = await createDoc(server, user.id);
  const peers = Array.from({ length: clients }, () => {
    const c = connect(server, user.token, docId);
    return { ...c, undo: createUndoManager(c.doc) };
  });
  const stamps = new Set<string>();
  const settled = () => peers.every((p) => { const s = p.provider.getState(); return synced(p.provider) && s.pending === 0 && s.unsynced === 0; });
  try {
    await waitFor(settled, 60_000, "first sync");
    seedIfEmpty(peers[0]!.doc);
    await waitFor(() => settled() && peers.every((p) => sv(p.doc) === sv(peers[0]!.doc)), 30_000, "seed");
    for (const [i, s] of steps.entries()) {
      const p = peers[s.who % clients]!;
      if (s.kind === "offline") p.provider.pause();
      else if (s.kind === "online") p.provider.resume();
      else if (s.kind === "cut") p.provider.simulateDisconnect();
      else if (s.kind === "restart") { await server.close(); server = await start({ ...over, PORT: port }); }
      else applyEdit(p.doc, p.undo, s, stamps, i);
      if (s.wait % 4 === 0) await new Promise((r) => setTimeout(r, s.wait / 4));
    }
    peers.forEach((p) => p.provider.resume());
    await waitFor(() => settled() && peers.every((p) => sv(p.doc) === sv(peers[0]!.doc)), 60_000, "quiescence");
    const md = server.docManager.get(docId)!;
    await server.docManager.flush(md);
    const fresh = new DocManager(server.pool, { flushMs: 5, evictAfterMs: 60_000 });
    checkInvariants([...peers.map((p) => p.doc), md.doc, (await fresh.acquire(docId)).doc], stamps, `${clients} real clients`);
    await fresh.shutdown();
  } finally {
    peers.forEach((p) => { p.undo.destroy(); p.provider.destroy(); p.doc.destroy(); });
    await server.close();
  }
}

describe.skipIf(!up)("layer 3: real server and database", () => {
  for (const [clients, count, max] of [[5, runs(3, 30), 100], [20, runs(1, 3), 100], [50, runs(0, 1), 120]] as const) {
    if (count === 0) continue;
    it(`${clients} clients`, async () => {
      await fc.assert(
        fc.asyncProperty(stepArb(KINDS, max, Math.floor(max / 2)), (steps) => run(clients, steps)),
        { numRuns: count, seed: SEED + clients, endOnFailure: true },
      );
      if (BIG) process.stdout.write(`layer3 clients=${clients} runs=${count} ok\n`);
    });
  }
});
