/** One simulated run: N providers, one server (real handlers + real DocManager), one in-memory database. */
import { vi } from "vitest";
import * as Y from "yjs";
import { SyncProvider } from "@collab/sync";
import { attachSocket } from "../../../apps/server/src/socket";
import { DocManager } from "../../../apps/server/src/docs/DocManager";
import { loadConfig } from "../../../apps/server/src/config";
import { seedIfEmpty } from "../../../apps/web/lib/doc";
import { createUndoManager } from "../../../apps/web/lib/undo";
import { resetIds, mulberry32 } from "./ids";
import { MemDb } from "./memdb";
import { SimNetwork, asSocket, type Faults, type SimSocket } from "./simnet";
import { EDIT_KINDS, applyEdit, checkInvariants, type Step } from "./model";

export const NET_KINDS = [...EDIT_KINDS, ...EDIT_KINDS, "offline", "online", "online", "cut", "restart", "crash", "dbDown", "dbUp", "dbUp"] as const;

const DOC_ID = "00000000-0000-4000-8000-000000000001";
const tick = (ms: number) => vi.advanceTimersByTimeAsync(ms);

export interface Options {
  clients: number;
  faults: Faults;
  seed: number;
  /** Server per-socket limit; the default is high enough never to trigger. */
  rate?: { burst: number; perSec: number };
  /**
   * Hostile runs lose messages for good, which TCP never does without the connection dropping. They therefore
   * end by reconnecting everyone. FIFO runs must converge WITHOUT that help.
   */
  reconnectAtEnd?: boolean;
  measureConverge?: boolean;
}

export async function runWorld(steps: Step[], opts: Options) {
  resetIds(opts.seed);
  const rng = mulberry32(opts.seed ^ 0x5eed);
  const net = new SimNetwork(rng, opts.faults);
  const db = new MemDb();
  const config = loadConfig({
    DATABASE_URL: "memory", JWT_SECRET: "x".repeat(32),
    SOCKET_RATE_BURST: String(opts.rate?.burst ?? 1_000_000), SOCKET_RATE_PER_SEC: String(opts.rate?.perSec ?? 1_000_000),
  });

  const boot = () => {
    const h = db.handle();
    const docManager = new DocManager(h.pool, { flushMs: 20, evictAfterMs: 60_000, retryMs: 100, compactEvery: 25 });
    attachSocket(net.server.io as never, { pool: h.pool, config, docManager });
    return { docManager, kill: h.kill };
  };
  let server = boot();

  const restart = async (graceful: boolean) => {
    net.server.up = false;
    if (graceful && !db.failWrites) {
      const done = server.docManager.shutdown();
      net.server.kickAll();
      await tick(50);
      await done;
      server.kill();
    } else {
      server.kill(); // unwritten batches die with the process; clients still hold them
      void server.docManager.shutdown(); // only to stop its timers
      net.server.kickAll();
    }
    server = boot();
    net.server.up = true;
  };

  const make = () => {
    const sock: SimSocket = net.client("user");
    const doc = new Y.Doc();
    doc.clientID = 1 + Math.floor(rng() * 2 ** 30);
    const provider = new SyncProvider(doc, {
      url: "sim", docId: DOC_ID, getToken: async () => "", batchMs: 15, reconnectMinMs: 100, reconnectMaxMs: 1000,
      createSocket: () => asSocket(sock),
    });
    return { sock, doc, provider, undo: createUndoManager(doc) };
  };

  const peers = Array.from({ length: opts.clients }, make);
  const stamps = new Set<string>();
  const until = async (what: string, cond: () => boolean, maxMs = 120_000) => {
    for (let t = 0; !cond(); t += 100) {
      if (t > maxMs) {
        const s = peers.map((p) => p.provider.getState());
        throw new Error(`stuck waiting for ${what}: ${s.filter((x) => x.status !== "synced").length} not synced, pending ${s.map((x) => x.pending).join(",")}`);
      }
      await tick(100);
    }
  };
  const settled = () =>
    peers.every((p) => { const s = p.provider.getState(); return s.status === "synced" && s.pending === 0 && s.unsynced === 0; });

  try {
    // Start from the app's starter table, without faults.
    const planned = net.faults;
    net.faults = { maxDelayMs: 5, drop: 0, duplicate: 0, reorder: false };
    await until("first sync", settled);
    seedIfEmpty(peers[0]!.doc);
    await tick(1000);
    await until("seed", settled);
    net.faults = planned;

    for (const [i, s] of steps.entries()) {
      const p = peers[s.who % peers.length]!;
      switch (s.kind) {
        case "offline": p.provider.pause(); break;
        case "online": p.provider.resume(); break;
        case "cut": p.sock.cut(); break;
        case "restart": await restart(true); break;
        case "crash": await restart(false); break;
        case "dbDown": db.failWrites = true; break;
        case "dbUp": db.failWrites = false; break;
        default: applyEdit(p.doc, p.undo, s, stamps, i);
      }
      await tick(s.wait);
    }

    if (opts.measureConverge) {
      // Time from the last edit until every replica has everything, with the network still lossy.
      const from = Date.now();
      const sv0 = () => peers.map((p) => Buffer.from(Y.encodeStateVector(p.doc)).toString("base64"));
      while (!(settled() && new Set(sv0()).size === 1)) {
        if (Date.now() - from > 600_000) throw new Error("did not converge");
        await tick(10);
      }
      return { ...net.stats, compactions: db.compactions, stamps: stamps.size, convergeMs: Date.now() - from };
    }

    // Heal: faults stop, everyone comes back, then wait for quiet.
    net.heal();
    db.failWrites = false;
    peers.forEach((p) => p.provider.resume());
    await tick(2000);
    if (opts.reconnectAtEnd) { net.server.kickAll(); await tick(500); }
    const sv = (d: Y.Doc) => Buffer.from(Y.encodeStateVector(d)).toString("base64");
    // State vectors say "everything arrived"; whether the CONTENT then matches is what checkInvariants decides.
    await until("quiescence", () => settled() && peers.every((p) => sv(p.doc) === sv(peers[0]!.doc)));
    await tick(1000);

    // The durable copy: what a brand new server would load.
    const md = server.docManager.get(DOC_ID)!;
    await server.docManager.flush(md);
    const fresh = new DocManager(db.handle().pool, { flushMs: 5, evictAfterMs: 60_000 });
    const loaded = (await fresh.acquire(DOC_ID)).doc;
    checkInvariants([...peers.map((p) => p.doc), md.doc, loaded], stamps, `seed ${opts.seed}`);
    void fresh.shutdown();
    return { ...net.stats, compactions: db.compactions, stamps: stamps.size };
  } finally {
    peers.forEach((p) => { p.undo.destroy(); p.provider.destroy(); p.doc.destroy(); });
    void server.docManager.shutdown();
    vi.clearAllTimers();
  }
}
