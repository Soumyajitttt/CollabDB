/** Bugs the Week 5 work found. Each test failed before its fix. */
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("nanoid", async () => ({ nanoid: (await import("../src/ids")).fakeNanoid }));

import * as Y from "yjs";
import { DocManager } from "../../../apps/server/src/docs/DocManager";
import { runData } from "../src/data";
import yjsCrash from "../regressions/yjs-integrate.json";
import { MemDb } from "../src/memdb";
import { FIFO } from "../src/simnet";
import { runWorld } from "../src/world";
import type { Step } from "../src/model";

beforeAll(() => { vi.useFakeTimers(); vi.spyOn(console, "error").mockImplementation(() => {}); });
afterAll(() => { vi.useRealTimers(); });

const stamps = (n: number, clients: number, wait: number): Step[] =>
  Array.from({ length: n }, (_, i) => ({ who: i % clients, kind: "stamp", a: 0, b: 0, wait }));

describe("regressions", () => {
  it("an update rejected by the rate limit is sent again (without needing a reconnect)", async () => {
    const r = await runWorld(stamps(60, 1, 20), { clients: 2, faults: FIFO(5), seed: 1, rate: { burst: 8, perSec: 5 } });
    expect(r.stamps).toBe(60);
  });

  it("a client that joins while the doc is being evicted does not lose it", async () => {
    const manager = new DocManager(new MemDb().handle().pool, { flushMs: 5, evictAfterMs: 10 });
    const md = await manager.acquire("d");
    let finishActivity = () => {};
    md.activityChain = new Promise<void>((r) => { finishActivity = r; }); // a slow database
    manager.release("d");
    await vi.advanceTimersByTimeAsync(20); // eviction is now waiting for the activity writes
    expect(await manager.acquire("d")).toBe(md);
    finishActivity();
    await vi.advanceTimersByTimeAsync(20);
    expect(manager.get("d")).toBe(md);
    await manager.shutdown();
  });

  it("a delete that arrives before the item it deletes is stored, not just acknowledged", async () => {
    const author = new Y.Doc();
    author.getMap("m").set("k", 1);
    const before = Y.encodeStateVector(author);
    author.getMap("m").delete("k");
    const deleteOnly = Y.encodeStateAsUpdate(author, before);

    const db = new MemDb();
    const manager = new DocManager(db.handle().pool, { flushMs: 5, evictAfterMs: 60_000 });
    const md = await manager.acquire("d");
    const ack = vi.fn();
    manager.applyUpdate(md, deleteOnly, "u", ack);
    await vi.advanceTimersByTimeAsync(20);
    expect(ack).toHaveBeenCalled();
    expect(db.updates).toHaveLength(1);
    await manager.shutdown();
  });

  it("sockets closing during shutdown do not start work after it", async () => {
    const db = new MemDb();
    const manager = new DocManager(db.handle().pool, { flushMs: 5, evictAfterMs: 10 });
    const md = await manager.acquire("d");
    const d = new Y.Doc();
    d.getMap("m").set("k", 1);
    manager.applyUpdate(md, Y.encodeStateAsUpdate(d), "u", () => {});
    await manager.shutdown();
    const before = db.compactions;
    manager.release("d"); // what the disconnect handler does while the server closes its sockets
    await vi.advanceTimersByTimeAsync(50);
    expect(db.compactions).toBe(before);
  });

  // Found by run 630 of the data-model fuzz. Needs patches/yjs+13.6.33.patch.
  it("an update overlapping a garbage-collected struct does not crash Yjs", () => {
    runData(5, (yjsCrash as Step[][])[0]!);
  });
});
