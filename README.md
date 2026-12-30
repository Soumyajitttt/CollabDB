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
| Area | Used |
|---|---|
| Frontend | Next.js 14, React 18, TypeScript, Tailwind CSS, GSAP, Heroicons |
| Grid | TanStack Table, TanStack Virtual, fractional indexing |
| Auth | NextAuth, JWT (jose), bcryptjs, email OTP |
| Real time | Yjs (CRDT), Socket.IO, y-indexeddb, custom sync provider |
| Backend | Node.js, Express, Zod, rate limiting |
| Data | PostgreSQL (node-postgres), Redis (ioredis), IndexedDB |
| Email | Brevo HTTP API |
| Testing | Vitest, Testing Library, Playwright, custom fuzzer |
| Tooling | npm workspaces, tsx, patch-package, Docker Compose, GitHub Actions |
| Hosting | Vercel (web), Render (server), Neon (Postgres), Upstash (Redis) |

## Why Redis
Signup and password reset need data that lives only for a few minutes. It is kept in Redis, not Postgres, because Redis deletes keys on its own when they expire, so no cleanup job is needed.

| Stored in Redis | Expires after |
|---|---|
| Pending signup: name, email, password hash, OTP hash | 10 minutes |
| Password reset OTP hash | 5 minutes |
| Wrong-guess counter | With its code |
| Resend cooldown per email | 60 seconds |
| Emails sent per address (max 8) | 1 hour |

A code is deleted as soon as it is used. The account is written to Postgres only after the email is verified.

## Project structure
```
apps/web         Next.js app (pages, grid, sign in)
apps/server      Express + Socket.IO sync server, migrations, scripts
packages/shared  Types, validation schemas, JWT helpers, document model
packages/sync    Client sync provider
packages/fuzz    Convergence fuzz tests
e2e              Playwright browser tests
patches          Fix applied to Yjs on install
docs             Protocol, decisions, benchmarks, usage
```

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

## Setup
Clone first:
```bash
git clone https://github.com/Soumyajitttt/CollabDB.git
cd CollabDB
```

### Option A: everything in Docker
Needs Docker Desktop (or Docker Engine with Compose).
```bash
docker compose up --build        # http://localhost:3000
docker compose logs -f server    # email codes appear here without Brevo keys
docker compose down              # stop (add -v to also delete the database)
```
To send real email, create a `.env` file in the repo root:
```
BREVO_API_KEY=your-brevo-api-key
MAIL_FROM=your-verified-sender@example.com
```
This setup has default secrets and is for local use only.

### Option B: run the apps with Node (for development)
Needs Node.js 20+ and Docker (for Postgres and Redis). You can use your own Postgres and Redis instead and change the URLs.

1. Install:
   ```bash
   npm install
   ```
2. Create the env files:
   ```bash
   cp apps/server/.env.example apps/server/.env
   cp apps/web/.env.local.example apps/web/.env.local
   ```
3. Generate two secrets (run twice):
   ```bash
   node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"
   ```
   Put the first as `JWT_SECRET` in **both** files, and the second as `NEXTAUTH_SECRET` in `apps/web/.env.local`.
4. Start the databases, then each app in its own terminal:
   ```bash
   npm run db:up
   npm run dev:server   # http://localhost:4000
   npm run dev:web      # http://localhost:3000
   ```
Database migrations run automatically when the server starts.

## Environment variables

### Server (`apps/server/.env`)
| Variable | Required | Purpose |
|---|---|---|
| `DATABASE_URL` | yes | Postgres connection string |
| `JWT_SECRET` | yes | 32+ characters, same value as the web app |
| `WEB_ORIGIN` | yes when deployed | Web app URL, no trailing slash |
| `PORT` | no | Default 4000 |
| `REDIS_URL` | when live | `redis://` locally, `rediss://` for Upstash. Empty keeps codes in memory |
| `BREVO_API_KEY` | when live | Sends email codes |
| `MAIL_FROM` | when live | Sender verified in Brevo |
| `TRUST_PROXY` | behind a proxy | `1` on Render |

A server with an `https://` `WEB_ORIGIN` will not start without `REDIS_URL`, `BREVO_API_KEY` and `MAIL_FROM`.

### Web (`apps/web/.env.local`)
| Variable | Purpose |
|---|---|
| `NEXTAUTH_URL` | URL of the web app |
| `NEXTAUTH_SECRET` | Signs the session cookie |
| `JWT_SECRET` | Same value as the server |
| `AUTH_SERVER_URL` | Server URL used by the web server for login |
| `NEXT_PUBLIC_SERVER_URL` | Server URL used by the browser (fixed at build time) |

## Scripts
| Command | What it does |
|---|---|
| `npm run dev:server` / `dev:web` | Start in development mode |
| `npm run db:up` / `db:down` | Start / stop Docker services |
| `npm run migrate` | Run migrations by hand |
| `npm run build` | Production build of the web app |
| `npm run typecheck` | Type check all packages |
| `npm test` | Unit and integration tests |
| `npm run test:e2e` | Browser tests |
| `npm run fuzz:big -w packages/fuzz` | Long fuzz run |

## Tests
Start Postgres and Redis first (`npm run db:up`). Tests that need Postgres are skipped if it is not running. Set `REDIS_URL=redis://localhost:6379` to include the Redis tests. Before the first browser test run:
```bash
npx playwright install chromium
```

## Deploy
1. **Neon:** create a database and copy the direct (not pooled) connection string.
2. **Upstash:** create a Redis database and copy the `rediss://` URL.
3. **Brevo:** verify a sender email and create an API key with transactional email access.
4. **Render:** New > Blueprint > this repo (reads `render.yaml`). Set `DATABASE_URL`, `JWT_SECRET`, `WEB_ORIGIN`, `REDIS_URL`, `BREVO_API_KEY`, `MAIL_FROM`.
5. **Vercel:** import the repo with Root Directory `apps/web`, set the Install Command to `cd ../.. && npm install --include=dev`, and add the web variables above.
6. Set `WEB_ORIGIN` on Render to the Vercel URL, redeploy, and check `<render-url>/health`.

Feature walkthrough: [docs/usage.md](docs/usage.md).

## Limits
- One server process: rooms and documents live in its memory.
- Invites need an existing account.
- Two people changing the same cell at the same time keep one value (long text merges). History says whose value replaced whose; after a server restart it may not know who wrote the older one.
- Signed-in data kept in a browser is only as private as that browser profile.
