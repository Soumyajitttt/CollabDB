# CollabDB

A team table (like a small Airtable) that keeps working without internet: edit together in real time, go offline, keep typing, and everything merges when you reconnect.

<!-- After deploying, add: **Live demo:** https://...  and the demo video link. -->

## Why it is interesting
- The sync layer is written here (Socket.IO + Postgres on top of Yjs, no `y-websocket`): state-vector handshake, acknowledgements after the database write, retries, compaction, role checks on every message.
- Offline edits are stored in the browser and merge on reconnect. Undo only undoes **your** edits. Versions can be saved and restored while others are editing.
- Fuzz-tested at three layers. The fuzzing found five real bugs, including a crash inside Yjs (patched in `patches/`).

## Architecture
```mermaid
flowchart LR
  subgraph Browser
    UI[Next.js grid] <--> Y[Yjs document] <--> IDB[(IndexedDB)]
    Y <--> P[SyncProvider]
  end
  P <-- Socket.IO --> S[Sync server]
  UI -- login --> A[NextAuth]
  A -- check password --> S
  S <--> DB[(Postgres: updates, snapshots, activity)]
```
Handshake and messages: [docs/protocol.md](docs/protocol.md). Design choices and their costs: [docs/decisions.md](docs/decisions.md).

## Numbers
Measured on a 1-CPU sandbox with everything on localhost; details and caveats in [docs/benchmarks.md](docs/benchmarks.md).

| | |
|---|---|
| Edit visible to another user (p95) | 2.6 ms |
| 100 clients on one table | p95 316 ms at 179 edits/s offered |
| 10,000 offline edits reach the server | 89 ms |
| 10k-row grid scroll (headless Chromium) | 60 fps |
| Fuzz runs, zero divergence after fixes | 2,500+ (mostly 5 clients) |

## Run it
Node 20+ and Postgres (`npm run db:up` uses Docker).
```bash
npm install
cp apps/server/.env.example apps/server/.env          # set JWT_SECRET
cp apps/web/.env.local.example apps/web/.env.local    # NEXTAUTH_SECRET and the SAME JWT_SECRET
npm run dev:server   # :4000
npm run dev:web      # :3000
```
Tests: `npm test` (needs a local Postgres for the database tests), `npm run test:e2e`, `npm run fuzz:big -w packages/fuzz`. Feature walkthrough: [docs/usage.md](docs/usage.md). Deploying: [docs/deploy.md](docs/deploy.md).

## Limits
- One server process: rooms and documents live in its memory.
- Invites need an existing account. No password reset or email verification.
- Two people changing the same cell at the same time keep one value (long text merges). History says whose value replaced whose; after a server restart it may not know who wrote the older one.
- Signed-in data kept in a browser is only as private as that browser profile.
