# Decisions and tradeoffs

**CRDT (Yjs), not OT.** Offline edits merge without a central sequencer, in any order. Cost: extra metadata per edit, tombstones that grow with history, and server rules ("this cell must be a number") are hard to enforce because an update is opaque bytes.

**Own sync layer, not y-websocket.** The handshake, permissions, retries and persistence are the point of the project. Cost: bugs that a mature library would not have; the fuzzer found several.

**Granularity: a row is a map, a cell is a key.** Two people editing different cells never conflict. Same cell: one value wins (by Yjs client id, not by clock). Long text is a `Y.Text`, so it merges per character.

**Fractional indexes for order.** Moving a row rewrites one key instead of renumbering. Two inserts in the same gap can get equal keys, so ties break on row id.

**Soft delete.** A concurrent edit to a deleted row is not lost, and restore is trivial. Cost: about 70 bytes per deleted row, forever.

**Append-only updates + compaction.** Writes are cheap; a snapshot replaces old rows after 500 updates or 5 minutes. Updates are acknowledged only after they are in Postgres.

**Versions restore by writing forward.** Restoring computes the difference and applies it as a new edit, so history is never erased and connected users converge.

**Overwrite notes come from causality, not timestamps.** The server checks which value the writer had seen (Yjs `origin`), so the answer does not depend on sync order or device clocks.
