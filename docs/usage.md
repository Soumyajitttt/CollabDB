# Using CollabDB (features and local testing)

Collaborative table editor: Next.js + Yjs on the client, a Socket.IO sync server with Postgres persistence, NextAuth for login.

```
apps/web        Next.js app (grid, login, document list)
apps/server     Express + Socket.IO + Postgres
packages/shared Zod schemas, event names, JWT helpers (used by both)
packages/sync   Client SyncProvider (Yjs <-> Socket.IO)
docs/           protocol.md, devlog.md
```

## Run it (Week 2)

Needs Node 20+ and Docker (for Postgres).

```bash
npm install
npm run db:up                      # Postgres 16 on localhost:5432

# secrets: generate two different values with
#   node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"
cp apps/server/.env.example apps/server/.env          # set JWT_SECRET
cp apps/web/.env.local.example apps/web/.env.local    # set NEXTAUTH_SECRET and the SAME JWT_SECRET

npm run dev:server                 # terminal 1: http://localhost:4000 (runs migrations on start)
npm run dev:web                    # terminal 2: http://localhost:3000
```

Open http://localhost:3000, create an account, create a table. Open the same table in a second window
(same account; sharing with other accounts arrives in Week 3) and edit: changes appear in both.

**Try offline merge:** in each window press **Go offline**, edit the same row in both, press **Go online**.

**Try sharing and presence (Week 3):** register a second account, open a table you own, press **Share**, add that account's email as *Can edit* or *Can view*.
Sign in as the second account in a private window: you will see each other's avatars and cursors, and a viewer's grid is read-only.
Change the role or remove the person in the Share dialog while they are connected and watch it apply instantly.

**Try history (Week 4):** press **History**. *Activity* shows who changed what; *Versions* lets you save a named version and restore it later
(**Restore…** opens a confirmation that shows what would change, how many other people have the table open, and a checkbox, ticked by default, that keeps the current state first as an automatic version; untick it and you are warned you cannot get the current state back). **Undo / Redo** (buttons or Ctrl/Cmd+Z, Ctrl/Cmd+Shift+Z) only touch YOUR edits.
A column's type can be changed from its header; cells that no longer fit get a warning badge but keep their value.

**Benchmark panel:** on a table that is saved on the server it is hidden (it writes 10,000 rows into the table). Add `?bench=1` to the URL to show it. On the local-only page (`/local`) it is always visible.

**Closing a tab with unsynced edits:** while edits exist that the server may not have, the browser asks "Leave site?" before the tab or window closes. Private/incognito windows delete ALL site data when closed (including edits that never reached the server); that is the browser's rule, not something the app can undo. For offline testing use a normal window or a separate browser profile.

**Tidying old activity floods:** `npm run tidy:activity -w apps/server` reports bursts of more than 5 similar "row" entries in one minute; add `-- --apply` to fold each into one entry with a count.

## Offline data on this device (Week 4)
Tables you open are kept in this browser so you can keep working offline. The **Sign out** button asks what to do with them:
*Remove* (the default, recommended on shared computers) or *Keep* (only offered once you tick "This is my personal device").
If some tables have changes that may not have reached the server yet, the dialog lists them before anything is removed.
Local data is deleted ONLY by that explicit sign out. If your session simply expires or the cookie is cleared, nothing is deleted and nothing is lost.
The table list is also saved per user (id, name and role only) and shown, marked as possibly out of date, when the server cannot be reached.

## Auth design
NextAuth keeps the browser session (JWT strategy, httpOnly cookie). Passwords are verified by the server with bcrypt.
`GET /api/token` turns the session into a 10-minute JWT that the server verifies for REST and for the socket handshake.
`JWT_SECRET` must match in both `.env` files.

## Commands
| | |
|---|---|
| `npm test` | all tests. DB tests skip (with a warning) if Postgres is down; `REQUIRE_DB=1` makes that a failure |
| `npm run typecheck` | TypeScript across all packages |
| `npm run bench:latency -w apps/server` | edit-to-remote and edit-to-ack latency (needs `apps/server/.env`) |
| `npm run bench:compaction -w apps/server` | rows, bytes and load time before/after compaction of a 50,000-update session |
| `npm run bench:reconnect -w apps/server` | how long catching up takes after 100 / 1,000 / 10,000 offline edits |
| `npm run smoke -w apps/server` | full-stack check (sign-in, token, sync, sharing, presence); start both servers first |
| `npm run migrate` | apply SQL migrations manually (the server also does this on start) |
