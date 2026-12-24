/** Numbers that need no server: update size, tombstone growth, memory per doc, apply throughput. */
import { writeFileSync } from "node:fs";
import * as Y from "yjs";
import { appendRow, deleteRow, seedIfEmpty, setCell, listColumns, generateRows } from "../../../apps/web/lib/doc";

const table = (n: number) => { const d = new Y.Doc(); seedIfEmpty(d); generateRows(d, n, listColumns(d)); return d; };
const bytes = (d: Y.Doc) => Y.encodeStateAsUpdate(d).byteLength;
const out: Record<string, unknown> = { node: process.version };

const d = table(10_000);
let one = 0;
d.once("update", (u: Uint8Array) => { one = u.byteLength; });
const col = listColumns(d)[0]!.id;
const row = appendRow(table(0));
void row;
setCell(d, [...d.getMap("rows").keys()][5]!, col, "changed");
out.updateSize = { oneCellEditBytes: one, fullState10kRowsBytes: bytes(d) };

const t = new Y.Doc();
seedIfEmpty(t);
const growth: { cycles: number; bytes: number }[] = [{ cycles: 0, bytes: bytes(t) }];
for (let i = 1; i <= 20_000; i++) {
  deleteRow(t, appendRowFast(t, i));
  if (i % 5000 === 0) growth.push({ cycles: i, bytes: bytes(t) });
}
out.softDeleteGrowth = growth;

function appendRowFast(doc: Y.Doc, i: number) {
  const id = `r${i}`;
  const r = new Y.Map<unknown>();
  r.set("_order", "a5");
  r.set("_deleted", false);
  doc.getMap("rows").set(id, r);
  return id;
}

global.gc?.();
const before = process.memoryUsage().heapUsed;
const docs = Array.from({ length: 10 }, () => table(1000));
global.gc?.();
out.heapPerDoc1kRowsMB = +((process.memoryUsage().heapUsed - before) / docs.length / 1e6).toFixed(2);

const src = table(0);
const base = Y.encodeStateAsUpdate(src); // the receiver must share this history, or updates only queue
const updates: Uint8Array[] = [];
src.on("update", (u: Uint8Array) => updates.push(u));
const rid = [...src.getMap("rows").keys()][0]!;
for (let i = 0; i < 20_000; i++) setCell(src, rid, col === undefined ? "x" : listColumns(src)[0]!.id, `v${i}`);
const target = new Y.Doc();
Y.applyUpdate(target, base);
const start = performance.now();
for (const u of updates) Y.applyUpdate(target, u);
out.applyUpdatesPerSecondInMemory = Math.round(updates.length / ((performance.now() - start) / 1000));

if (target.store.pendingStructs) throw new Error("invalid measurement: updates were parked");
writeFileSync(new URL("../results/bench.json", import.meta.url), JSON.stringify(out, null, 2));
console.log(JSON.stringify(out));
