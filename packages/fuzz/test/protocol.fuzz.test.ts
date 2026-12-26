/** Layer 2: real SyncProvider + real server handlers + real DocManager over the simulated network. */
import fc from "fast-check";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("nanoid", async () => ({ nanoid: (await import("../src/ids")).fakeNanoid }));

import { FIFO, HOSTILE, type Faults } from "../src/simnet";
import { NET_KINDS, runWorld } from "../src/world";
import { stepArb } from "../src/model";
import { BIG, SEED, runs } from "./profile";

beforeAll(() => {
  vi.useFakeTimers();
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterAll(() => { vi.useRealTimers(); });

async function fuzz(name: string, clients: number, faults: Faults, numRuns: number, maxSteps: number, reconnectAtEnd: boolean) {
  const total = { sent: 0, dropped: 0, duplicated: 0, compactions: 0, stamps: 0 };
  await fc.assert(
    fc.asyncProperty(fc.integer({ min: 1, max: 1e9 }), stepArb(NET_KINDS, maxSteps, Math.floor(maxSteps / 3)), async (seed, steps) => {
      const r = await runWorld(steps, { clients, faults, seed, reconnectAtEnd });
      for (const k of Object.keys(total) as (keyof typeof total)[]) total[k] += r[k];
    }),
    { numRuns, seed: SEED + clients, endOnFailure: process.env.FUZZ_SHRINK !== "1" },
  );
  if (BIG) process.stdout.write(`layer2 ${name} clients=${clients} runs=${numRuns} ${JSON.stringify(total)}\n`);
  return total;
}

describe("layer 2: protocol over a simulated network", () => {
  for (const [clients, count, max] of [[5, runs(40, 800), 120], [20, runs(4, 100), 150], [50, runs(1, Number(process.env.FUZZ_RUNS50 ?? 20)), 200]] as const) {
    it(`in-order delivery, disconnects, restarts, outages: ${clients} clients`, async () => {
      const t = await fuzz("fifo", clients, FIFO(150), count, max, false);
      expect(t.stamps).toBeGreaterThan(0);
    });
  }
  for (const loss of [0, 0.05, 0.2, 0.4]) {
    it(`hostile: ${loss * 100}% loss, duplicates, reordering`, async () => {
      const t = await fuzz(`hostile-${loss}`, 5, HOSTILE(loss), runs(10, 100), 100, true);
      if (loss > 0) expect(t.dropped).toBeGreaterThan(0);
    });
  }
});
