import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import cors from "cors";
import express from "express";
import { Server } from "socket.io";
import { MAX_BUFFER_BYTES } from "@collab/shared";
import { authRouter, docsRouter, errorHandler, invitationsRouter } from "./auth/routes";
import type { Config } from "./config";
import { createPool } from "./db/pool";
import { runMigrations } from "./db/migrate";
import { DocManager } from "./docs/DocManager";
import { attachSocket } from "./socket";
import { createMailer, type Mailer } from "./mailer";
import { memoryStore, redisStore } from "./store";

export interface RunningServer {
  url: string;
  port: number;
  pool: ReturnType<typeof createPool>;
  docManager: DocManager;
  /** Flushes pending writes, then stops everything. */
  close: () => Promise<void>;
}

export async function startServer(config: Config, log: (m: string) => void = () => {}, overrides: { mailer?: Mailer } = {}): Promise<RunningServer> {
  const pool = createPool(config.DATABASE_URL);
  const applied = await runMigrations(pool);
  if (applied.length) log(`migrations applied: ${applied.join(", ")}`);

  const app = express();
  app.disable("x-powered-by");
  if (config.TRUST_PROXY) app.set("trust proxy", config.TRUST_PROXY);
  app.use(cors({ origin: config.WEB_ORIGIN }));
  app.use(express.json({ limit: "100kb" }));
  app.get("/health", async (_req, res) => {
    await pool.query("SELECT 1");
    res.json({ ok: true });
  });

  const http = createServer(app);
  const io = new Server(http, {
    cors: { origin: config.WEB_ORIGIN },
    maxHttpBufferSize: MAX_BUFFER_BYTES,
  });
  const docManager = new DocManager(pool, {
    flushMs: config.FLUSH_MS,
    evictAfterMs: config.EVICT_AFTER_MS,
    compactEvery: config.COMPACT_EVERY_UPDATES,
    compactIntervalMs: config.COMPACT_INTERVAL_MS,
    log,
  });
  const sockets = attachSocket(io, { pool, config, docManager });
  if (!config.REDIS_URL) log("REDIS_URL not set: codes are kept in memory");
  const store = config.REDIS_URL ? redisStore(config.REDIS_URL, log) : memoryStore();
  app.use("/auth", authRouter(pool, config, {
    store,
    mailer: overrides.mailer ?? createMailer(config, log),
    log,
    onPasswordReset: async (userId) => {
      for (const s of await io.fetchSockets()) if ((s.data as { userId?: string }).userId === userId) s.disconnect(true);
    },
  }));
  app.use("/docs", docsRouter(pool, config, {
    onMembershipChanged: sockets.refreshMembership,
    docManager,
    broadcastUpdate: sockets.broadcastUpdate,
    onDocumentDeleted: sockets.dropDocument,
  }));
  app.use("/invitations", invitationsRouter(pool, config, sockets.refreshMembership));
  app.use(errorHandler);

  await new Promise<void>((resolve) => http.listen(config.PORT, resolve));
  const port = (http.address() as AddressInfo).port;

  let closed = false;
  return {
    url: `http://localhost:${port}`,
    port,
    pool,
    docManager,
    close: async () => {
      if (closed) return;
      closed = true;
      await docManager.shutdown();
      await new Promise<void>((resolve) => io.close(() => resolve()));
      await docManager.shutdown(); // anything that arrived between the first flush and the sockets closing
      await store.close();
      await pool.end();
    },
  };
}