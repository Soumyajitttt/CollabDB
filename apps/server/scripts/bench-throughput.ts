/** Edits/sec and delivery latency with many real clients on one doc. Needs a LOCAL database (DATABASE_URL). */
import * as Y from "yjs";
import { connect, createDoc, createUser, start, synced, waitFor } from "../test/helpers";

const url = process.env.DATABASE_URL ?? "";
if (!/localhost|127\.0\.0\.1/.test(url)) throw new Error("Refusing to run: point DATABASE_URL at a local database");

async function main() {
const results = [];
for (const n of [10, 50, 100]) {
  const server = await start();
  const user = await createUser(server);
  const docId = await createDoc(server, user.id);
  const t0 = Date.now();
  const peers = Array.from({ length: n }, () => connect(server, user.token, docId));
  await waitFor(() => peers.every((p) => synced(p.provider)), 90_000, `${n} clients joined`);
  const joinSeconds = (Date.now() - t0) / 1000;

  const sentAt = new Map<string, number>();
  const latencies: number[] = [];
  peers[0]!.doc.getMap("bench").observe((e) => e.keysChanged.forEach((k) => {
    const s = sentAt.get(k);
    if (s !== undefined) latencies.push(performance.now() - s);
  }));
  const perClient = 2, seconds = 8;
  let edits = 0;
  const begin = performance.now();
  const timers = peers.slice(1).map((p, i) => setInterval(() => {
    const k = `${i}-${edits++}`;
    sentAt.set(k, performance.now());
    p.doc.getMap("bench").set(k, 1);
  }, 1000 / perClient));
  await new Promise((r) => setTimeout(r, seconds * 1000));
  timers.forEach(clearInterval);
  await waitFor(() => latencies.length === edits && peers.every((p) => p.provider.getState().pending === 0), 30_000, "drain");
  const took = (performance.now() - begin) / 1000;
  latencies.sort((a, b) => a - b);
  const q = (f: number) => +latencies[Math.floor((latencies.length - 1) * f)]!.toFixed(1);
  const row = { clients: n, joinSeconds, edits, editsPerSecond: Math.round(edits / took), p50: q(0.5), p95: q(0.95), p99: q(0.99) };
  console.log(JSON.stringify(row));
  results.push(row);
  peers.forEach((p) => p.provider.destroy());
  await server.close();
}
process.exit(0);
}
void main();
