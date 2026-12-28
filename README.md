# CollabDB

A team table (like a small Airtable) that keeps working without internet: edit together in real time, go offline, keep typing, and everything merges when you reconnect.

**Live demo:** https://collab-db-kappa.vercel.app (the free server sleeps when idle, so the first request can take about a minute)

## Features
- **Real-time editing** with live presence, a virtualised grid and per-user undo.
- **Offline first:** edits are stored in the browser and merge on reconnect.
- **Version history:** save and restore versions while others are editing, with an activity log.
- **Invitations:** share a table as editor or viewer. Access starts only after the invite is accepted.
- **Accounts:** email OTP verification on signup, password reset by code, and older sessions end after a reset.

## Why it is interesting
- The sync layer is written here (Socket.IO + Postgres on top of Yjs, no `y-websocket`): state-vector handshake, acknowledgements after the database write, retries, compaction, role checks on every message.
- Email codes are stored in Redis only as hashes, expire on their own, work once, and lock after five wrong tries. Each address has a resend cooldown and an hourly cap.
- Fuzz-tested at three layers. The fuzzing found five real bugs, including a crash inside Yjs (patched in `patches/`).

## Tech stack
| | |
|---|---|
| Web | Next.js, TypeScript, NextAuth, Tailwind CSS |
| Server | Node.js, Express, Socket.IO, Yjs, Zod |
| Data | PostgreSQL, Redis, IndexedDB |
| Email | Brevo |
| Tooling | Docker, GitHub Actions, Vitest, Playwright |
| Hosting | Vercel (web), Render (server), Neon (Postgres), Upstash (Redis) |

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
  UI -- signup and reset --> S
  S <--> DB[(Postgres: users, updates, snapshots, activity)]
  S <--> R[(Redis: pending signups, codes)]
  S -- codes --> M[Brevo email]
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

## Run with Docker
```bash
docker compose up --build    # http://localhost:3000
docker compose logs -f server
docker compose down
```
This starts Postgres, Redis, the server and the web app, for local use only. Without Brevo keys, email codes are printed in the server log. To send real email, put these in a `.env` file at the repo root:
```
BREVO_API_KEY=
MAIL_FROM=    # a sender verified in Brevo
```

## Run without Docker for the apps
Node 20+. `npm run db:up` starts Postgres and Redis with Docker.
```bash
npm install
cp apps/server/.env.example apps/server/.env          # set JWT_SECRET
cp apps/web/.env.local.example apps/web/.env.local    # NEXTAUTH_SECRET and the SAME JWT_SECRET
npm run db:up
npm run dev:server   # :4000
npm run dev:web      # :3000
```
If `REDIS_URL` is empty, codes are kept in memory (development only).

## Server environment
| Variable | Purpose |
|---|---|
| `DATABASE_URL` | Postgres connection string |
| `JWT_SECRET` | 32+ characters, the same value as in the web app |
| `WEB_ORIGIN` | Web app URL, no trailing slash |
| `REDIS_URL` | Redis connection string (`rediss://` for Upstash) |
| `BREVO_API_KEY` | Sends the email codes |
| `MAIL_FROM` | Verified sender address |

A server with an `https://` `WEB_ORIGIN` will not start without `REDIS_URL`, `BREVO_API_KEY` and `MAIL_FROM`.

## Tests
```bash
npm test                              # needs Postgres; set REDIS_URL to test Redis too
npm run test:e2e                      # browser tests
npm run fuzz:big -w packages/fuzz     # long fuzz run
```
Feature walkthrough: [docs/usage.md](docs/usage.md). Deploying: [docs/deploy.md](docs/deploy.md).

## Limits
- One server process: rooms and documents live in its memory.
- Invites need an existing account.
- Two people changing the same cell at the same time keep one value (long text merges). History says whose value replaced whose; after a server restart it may not know who wrote the older one.
- Signed-in data kept in a browser is only as private as that browser profile.