# Benchmarks and fuzz results (Week 5, 24 Dec 2026)

Measured in a Linux sandbox (1 CPU, about 4 GB RAM, Node 22, Postgres 16, everything on localhost). Not a deployed system: real network latency is not included.

## Fuzz: zero divergence after the fixes below
| Layer | What runs | Clients: runs |
|---|---|---|
| 1. Data model | app helpers, undo, restore, updates exchanged out of order and twice | 5: 1000, 20: 150, 50: 50 |
| 2. Protocol | real SyncProvider + server handlers + DocManager, simulated network, in-memory DB | in order with disconnects, restarts, crashes, DB outages: 5: 800, 20: 100, 50: 20 |
| 2. Hostile | as above plus loss (0/5/20/40%), duplicates, reordering; everyone reconnects at the end | 5: 100 per loss rate |
| 3. Integration | real sockets and Postgres, offline, dropped connections, server restarts | 5: 30, 20: 3, 50: 1 |

Total: 2,554 runs. Limits: most runs use 5 clients and 50-client runs are few; runs are short (at most a few hundred steps); layer 3 is not replayable bit for bit; 100 clients and time-to-converge under loss were not measured; hostile runs need the final reconnect (TCP does not lose messages inside a live connection).

Run: `npm test` (small profile), `npm run fuzz:big -w packages/fuzz` (1000+). Replay with another seed: `FUZZ_SEED=...`; shrink a failure: `FUZZ_SHRINK=1`.

## Bugs found
1. An update rejected by the rate limit was never re-sent: "Saving..." stayed until a reconnect (47 updates stuck in the reproduction). The client now redoes the handshake after `RATE_LIMITED` or `INTERNAL`.
2. A client joining while its doc was being evicted could be left on a destroyed doc.
3. A delete arriving before its item was acknowledged but not stored.
4. Sockets closing during shutdown scheduled work on an ended database pool; late updates could miss the final flush.
5. Yjs 13.6.33 crashed (`reading 'origin'`) applying an update that overlaps a garbage-collected struct. Patched in `patches/`. Reproduced in layer 1; not reproduced through the server protocol.

## Numbers
| Metric | Result |
|---|---|
| Edit visible on other client, p50 / p95 / p99 | 1.9 / 2.6 / 4.0 ms |
| Edit to server ack (includes 20 ms batching), p50 / p95 / p99 | 23.7 / 24.9 / 28.3 ms |
| Reconnect: 100 / 1,000 / 10,000 offline edits reach the server | 30 / 46 / 89 ms |
| ... and reach a second client | 11 / 34 / 81 ms |
| Compaction, 50,000 updates: rows / bytes | 50,000 to 0 rows, 1,542 to 530 KiB |
| Load time before / after compaction (median of 3) | 259 / 124 ms |
| One cell edit vs full state of a 10k-row table | 36 bytes vs 1.9 MB |
| Doc size after 0 / 5k / 10k / 15k / 20k insert+soft-delete cycles | 1.4 KB / 339 KB / 694 KB / 1.05 MB / 1.41 MB (linear, about 70 bytes each) |
| Heap per loaded 1k-row doc | about 3 MB |
| Applying single-cell updates in memory (not server throughput) | about 100,000 per second |

Not measured: grid render time and scroll FPS (needs a browser; use the benchmark panel on `/local`), server throughput under load.
