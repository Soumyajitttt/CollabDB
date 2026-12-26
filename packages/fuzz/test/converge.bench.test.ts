/** Time-to-converge under packet loss (virtual time). Run with FUZZ_BENCH=1. */
import { writeFileSync } from "node:fs";
import { describe, it, vi } from "vitest";

vi.mock("nanoid", async () => ({ nanoid: (await import("../src/ids")).fakeNanoid }));

import { runWorld } from "../src/world";
import type { Step } from "../src/model";

describe.skipIf(process.env.FUZZ_BENCH !== "1")("time to converge", () => {
  it("5 clients, 100 edits, 30 seeds per loss rate", async () => {
    vi.useFakeTimers();
    const steps: Step[] = Array.from({ length: 100 }, (_, i) => ({ who: i, kind: "stamp", a: 0, b: 0, wait: 20 }));
    const out = [];
    for (const loss of [0, 0.05, 0.2, 0.4]) {
      const ms: number[] = [];
      for (let seed = 1; seed <= 30; seed++) {
        const r = await runWorld(steps, { clients: 5, seed, measureConverge: true, faults: { maxDelayMs: 100, drop: 0, duplicate: 0, reorder: false, retransmit: loss } });
        ms.push((r as { convergeMs: number }).convergeMs);
      }
      ms.sort((a, b) => a - b);
      out.push({ lossPercent: loss * 100, medianMs: ms[15], p95Ms: ms[28] });
    }
    vi.useRealTimers();
    writeFileSync(new URL("../results/converge.json", import.meta.url), JSON.stringify(out));
    process.stdout.write(`CONVERGE ${JSON.stringify(out)}\n`);
  });
});
