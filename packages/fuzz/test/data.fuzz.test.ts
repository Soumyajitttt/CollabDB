/** Layer 1: the data model alone. N docs edit with the real helpers and swap updates in random order. */
import fc from "fast-check";
import { describe, it, vi } from "vitest";
import * as Y from "yjs";

vi.mock("nanoid", async () => ({ nanoid: (await import("../src/ids")).fakeNanoid }));

import { DATA_KINDS, runData } from "../src/data";
import { stepArb } from "../src/model";
import { BIG, SEED, runs } from "./profile";

describe("layer 1: data model", () => {
  for (const [n, count, max] of [[5, runs(150, 1000), 150], [20, runs(20, 150), 250], [50, runs(5, Number(process.env.FUZZ_RUNS50 ?? 50)), 400]] as const) {
    it(`${n} replicas converge`, () => {
      fc.assert(fc.property(stepArb(DATA_KINDS, max, Math.floor(max / 3)), (steps) => runData(n, steps)), { numRuns: count, seed: SEED + n, endOnFailure: process.env.FUZZ_SHRINK !== "1" });
      if (BIG) process.stdout.write(`layer1 clients=${n} runs=${count} ok\n`);
    });
  }
});
