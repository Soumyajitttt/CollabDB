# Devlog

## Week 1: Local grid + Yjs data model
- Data model in `apps/web/lib/doc.ts` (rows/columns as Y.Maps, fractional-index order, soft deletes, Y.Text for longtext).
- 11 unit tests: helpers, same-cell LWW convergence, longtext char-level merge, concurrent-insert tie-break, idempotency.
- `useStructure` only re-renders on row/column add/remove/reorder; `useCell` subscribes to one cell.
- Persistence: y-indexeddb. Two tabs mirror via BroadcastChannel (`lib/tabSync.ts`), a preview of the Week 2 handshake.
- Benchmark panel (bottom of page): fill in the numbers below from your machine.

| Metric | Result |
|---|---|
| 10k rows generate | _ ms |
| 10k rows render after load | _ ms |
| Scroll FPS | _ |
| Edit to paint (median) | _ ms |

### Notes / surprises
- _write yours_

---

## Week 2: Sync server + Postgres + auth

**Built**
- `packages/shared`: Zod schemas for every socket event and REST body, event names, JWT sign/verify (jose).
- `packages/sync`: `SyncProvider` (state-vector handshake, 15 ms client batching, acks, reconnect with backoff, pause/resume).
- `apps/server`: Express + Socket.IO, SQL migrations, bcrypt register/login, `DocManager` (load = snapshot + updates, 20 ms write batching, idle eviction, retry on failed INSERT), per-socket and per-IP rate limits.
- Web: NextAuth (credentials, JWT sessions), `/api/token`, login page, document list, synced grid, sync status pill, "Go offline" testing toggle. `/local` keeps the Week 1 browser-only table.
- `docs/protocol.md` written first-class; `docker-compose.yml`; CI with a Postgres service.

**Auth decision.** NextAuth cannot hand its own session JWT to a separate server cleanly (it is encrypted for NextAuth itself),
so the web app mints a second, short-lived HS256 JWT from the session. Result: JWT *and* NextAuth, no refresh tokens, and the long-lived credential stays in an httpOnly cookie.

**Measured (my sandbox, Postgres 16 on the same machine; re-run on yours: `npm run bench:latency -w apps/server`)**

| Metric | p50 | p95 | p99 |
|---|---|---|---|
| edit -> visible on other client | 2.8 ms | 4.6 ms | 6.8 ms |
| edit -> server ack (persisted) | 26.0 ms | 28.6 ms | 33.1 ms |

The ack number includes the deliberate 20 ms batching window. Localhost has no network latency, so treat these as a floor.

**Tests.** 46 passing across shared (6), server (29) and web (11). Fuzz v0: 3 clients, 150 random edits each with random disconnects (inserts with colliding order keys, cell writes, soft deletes, Y.Text typing, column adds);
5 seeds in the normal run, 40 seeds checked once, every run ended with all clients and the reloaded-from-Postgres doc identical.

**Deviations from the roadmap**
- npm workspaces instead of pnpm.
- `MAX_UPDATE_BYTES` is 4 MiB, not 256 KB: the 10k-row bulk insert and a long offline session are each ONE update and must fit. The Socket.IO buffer cap (5 MiB) and rate limits are the protection.
- The owner's client seeds the starter table after its first sync (the server never writes document content).
- No `sync:ack` loss handling beyond reconnect: on reconnect the handshake recomputes what the server lacks, so nothing depends on acks.

**Known limits (Week 3+)**
- Roles are read at join time; changing or revoking a role does not affect already-connected sockets yet.
- Viewers are blocked by the server, but the grid UI still lets them type locally (banner explains it). Proper read-only UI is Week 3.
- The JWT is verified at connect time only; an open socket outlives its 10-minute token.
- Two clients first-opening a brand-new empty doc at the exact same moment could both seed. Only the owner seeds, so this needs the owner in two tabs at once.
- One server process. Redis fan-out is the optional stretch.

**Fix after first run: join retry.** Reloading the page while the server's database was unreachable (for example no internet with a hosted Postgres)
made the server answer `doc:join` with `INTERNAL`, and the client sat in "Syncing…" forever. Reproduced with a test that makes the first two membership lookups fail;
`SyncProvider` now re-sends `doc:join` with backoff when it gets `INTERNAL` before the handshake finishes. Edits were never lost, they only synced late.

---

## Week 3: Presence, snapshots + compaction, permissions

**Built**
- **Presence.** `y-protocols` awareness relayed by the server, never stored. Clients send only `{cell, editing}`; the server stamps the real name and a palette colour, rejects forged identities and other people's client ids, and cleans up on disconnect or removal. UI: coloured cell ring + name tag (with a pencil while editing), avatars in the header, remote cursors cleared while offline.
- **Snapshots + compaction.** One transaction under an advisory lock: write the snapshot, delete the folded rows, keep manual versions. Triggered by 500 rows, a 5-minute timer, or the last client leaving.
- **Permissions.** Share dialog (owner only) with add / change role / remove; members REST with owner-only rules; role changes and removals reach already-connected sockets (`doc:role`, `FORBIDDEN`). Viewers get a read-only grid; a `READ_ONLY` error makes the web client re-sync from the server.
- **Fix requested after Week 2:** the whole table card on the list page is now the link (keyboard focus, hover state, "Opening…" while navigating), plus a `loading.tsx` for `/doc/[id]`.

**Measured (my sandbox, local Postgres 16; re-run on yours: `npm run bench:compaction -w apps/server`)**

| 50,000-update session | before compaction | after |
|---|---|---|
| rows in `updates` | 50,000 | 0 (1 snapshot) |
| payload bytes stored | 1,542 KiB | 530 KiB |
| time for a fresh server to load the doc (median of 3) | 332 to 370 ms | 116 to 140 ms |
| compaction itself | | 113 to 153 ms |

Payload bytes only: per-row overhead and indexes on 50,000 rows make the real on-disk difference larger. The first version of this benchmark was wrong (its own measuring managers compacted on shutdown, so "before" was really "after"); I caught it from a suspicious "0 ms" and fixed it.

**Tests.** 80 passing: shared 6, server 60, web 14. New: awareness wire format and sanitising, presence end to end (identity from the server, late joiner, leave, offline clearing, throttling, viewer presence, forged client id, oversized and malformed updates), sharing rules and live role changes (promote, demote, remove, leave), compaction (state equality after fold, snapshot + tail, newest-only snapshot, manual snapshots kept, automatic trigger, compaction on eviction, advisory lock actually blocks, end to end on the real server). The full-stack smoke script now also covers sharing, role change and presence through real NextAuth sessions.

**Decisions**
- The server, not the client, decides name and colour: otherwise any user could show up as someone else.
- Inviting needs an existing account (404 `USER_NOT_FOUND`); pending invites for unregistered emails are not built.
- Compaction runs inside the document's write queue and skips itself while any write is unpersisted.

**Known limits**
- UI is verified by typecheck, a production build and route checks, not by clicking through it in a browser (no browser in my sandbox): cursors, the share dialog, read-only grid and the clickable card need a look from you.
- Compaction assumes one process owns a document. Redis fan-out (optional stretch) would need doc ownership first.
- A token is still verified only at connect time.
- Version history UI, per-user undo, activity feed: Week 4.

---

## Week 4: Offline UX, version history, activity feed, undo (+ privacy items)

**Built**
- **Offline UI.** The status pill now says how many changes are waiting: "Offline · 12 changes saved on this device", "Syncing… · 3 waiting". The count is the document diffed against the state vector from the last full sync, saved per table so it survives a reload.
- **Edge-case policies** from the roadmap's table, each with a test: delete-while-edited keeps the edit; deleted column keeps its data; concurrent reorder converges; out-of-order and duplicate updates give the same doc; column type change keeps cells, bumps `schemaVersion`, and `cellIsValid` flags misfits with a warning badge (never deletes). The type can be changed from the column header.
- **Version history.** Save a named version (manual snapshot, never deleted by compaction), list, restore. Restore is a new update computed by diffing the live doc against the version, broadcast to everyone; a "Before restoring ..." version is saved first so a restore can be undone.
- **Activity feed.** Server-side from Yjs events, attributed, typing merged into one entry per 5 s per cell, shortened values, polled every 5 s while the panel is open.
- **Per-person undo/redo.** `Y.UndoManager` tracking only origin "local"; remote, other-tab and loading edits are never on the stack; the starter table is not an undo step.
- **Privacy items you asked for:** sign-out dialog (keep / remove, default remove, "keep" only after ticking "personal device", remembered), warning listing tables with possibly-unsent changes, local data deleted ONLY by that dialog, offline table list (id, name, role only), everything keyed by user id.

**Measured (my sandbox, local Postgres 16; re-run: `npm run bench:reconnect -w apps/server`)**

| offline edits | update size | server has everything | a second client has the last edit |
|---|---|---|---|
| 100 | 1 KiB | 38 ms | 17 ms |
| 1,000 | 9 KiB | 77 ms | 49 ms |
| 10,000 | 89 KiB | 177 ms | 153 ms |

One transaction per edit (like typing) over 100 rows x 5 cells, so repeated overwrites compress well. Localhost has no network latency: treat these as a floor.

**Tests.** 137 passing: shared 6, server 88, web 43. New: restore algorithm (9 unit cases), version REST and live restore, activity attribution/merging/structure/replay/duplicates, unsynced count (offline, reload, viewer, two people 60 offline edits each), undo (per person, redo, typing = one step, seed not undoable), local-data helpers (two accounts never mix, only id/name/role cached, wipe removes only that user's data), activity text, edge cases. The full-stack smoke script now also saves a version, restores it live and reads the feed.

**Deviations**
- **No Playwright browser test.** The roadmap asks for it; my sandbox cannot download a browser. The offline logic is covered at the provider level against the real server (disconnect, edit, reconnect, merge), which is where the behaviour lives, but not the buttons in a real browser. Add a Playwright spec on your machine if you want that layer.
- Session length stays at **7 days** (decision: not 30).
- The roadmap's "both people edited the same cell offline, show that one was overwritten" is **not** built: the losing edit leaves no trace in the document, so there is nothing to log.
- Content validation on the server (Zod cannot look inside a Yjs update) is still not built; Week 4 adds only the client-side warning badge.

**Known limits**
- The "unsent changes" warning uses a marker written whenever a table's state changes. If a tab closes at the wrong moment the marker can be stale in either direction; it errs on the side of warning. Tables edited before this version have no "last in sync" marker, so they may show as having unsent changes until their first sync.
- Deleting local data is blocked while another tab still has that table open; the browser finishes the delete when that tab closes.
- A table you never opened on this device appears in the offline list but opens empty offline (not covered: you did not ask for a message).
- The new screens (history panel, sign-out dialog, warning badges) are verified by typecheck, a production build, route checks and unit tests, not clicked through in a browser.

**Fix after first run: Undo never became clickable in `npm run dev`.** React's dev-mode StrictMode runs effects twice; the hook created the undo manager while rendering and destroyed it in the first cleanup, so the second run used a dead manager. The unit tests exercised the manager directly and missed it. Reproduced with a StrictMode hook test (`lib/useUndo.test.tsx`, jsdom + Testing Library), then fixed by creating the manager inside the effect. Production builds were not affected, development was. Web tests: 45.

**Restore confirmation (asked for after the first run).** Restore now opens a dialog: a plain-words preview ("This will change 3 cells, 1 row."), a warning that it changes the table for everyone who has it open and how many others are connected right now, and a checkbox "Also save the current state first, as an automatic version", ticked by default; unticking shows a red warning and the button becomes "Restore without a copy". The server takes `saveCurrent` (Zod boolean, default true) and offers a dry-run `GET .../preview`. Automatic copies get `snapshots.source = 'restore'` (migration 002, applied automatically at server start; existing rows default to 'manual') and an "auto" tag in the list. A restore that would change nothing is a no-op and saves no copy. Deliberately NOT built: skipping the copy when the current state equals some other saved version.
Tests: server 96 (+8), web 54 (+9: dialog behaviour with the checkbox, warning, counts, singular/plural, disabled states), shared 6 = 156.

**Problems found on first real use, and what was done**
- *"Add 10,000 rows" filled History with 10,000 "added a row" entries; later entries (a restore) did not show.* Cause: one activity row per inserted row, all queued one after another per document. Against a remote database that is minutes of queued writes per click, so anything logged after it waited behind it, and the 50-entry feed window held only the flood. Reproduced with a test that makes each activity write take 8 ms (1,500 rows blocked the next entry for about 15 s), then fixed: more than 5 changes of one kind in one update become one entry with a count ("added 10,000 rows"). `npm run tidy:activity` folds the entries that already exist (dry run by default, `--apply` to do it; idempotent; adds up counts).
- *"changed Done from 98 to yes".* The benchmark generator wrote `i % 100` into whichever column was THIRD, which was the checkbox column after another column had been deleted. The feed was accurate; the data was wrong (and the Week 4 warning badge flagged every cell). The generator now writes a value that fits each column's TYPE.
- *Offline edits made in an incognito window were gone after closing it.* Not an app bug: a private window deletes all site data (IndexedDB, localStorage, cookies) when it closes, so edits that never reached the server cannot survive. Added a `beforeunload` confirmation while unsynced edits exist (tested). Offline tests should use a normal window or another browser profile.
- *The benchmark button* is hidden on synced tables unless the URL has `?bench=1`; always shown on `/local`.
Tests: server 103, web 61, shared 6 = 170.

## Week 5: fuzzing and benchmarks
- New `packages/fuzz` (three layers, fast-check, regression cases). Five real bugs found and fixed; see `docs/benchmarks.md`.
- Offline table list: a table with no copy on this device now says so instead of opening empty.
- CI: the small fuzz runs inside `npm test`; the 1000+ profile runs nightly or by hand.
- Playwright offline test (`e2e/offline.spec.ts`): two users go offline, edit, reconnect, reload. A second test covers the offline table list. Run: `npx playwright install chromium`, then `npm run test:e2e`.
- Known: the server IP limiter (60 burst, 5/s) is shared by everyone behind one IP. An update over the size cap is still not recoverable by retrying.

## Week 6: polish
- Landing page is the home page when signed out; app screens restyled to match it.
- History: notes when a concurrent edit replaced someone's value; edit-then-undo leaves no entry.
- TRUST_PROXY for rate limits behind a proxy; demo seed script; deploy config and docs.
