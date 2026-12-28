import { z } from "zod";

/** An empty variable (as docker compose passes unset ones) counts as not set. */
const optional = z.preprocess((v) => (v === "" ? undefined : v), z.string().optional());

const Env = z.object({
  /** Holds pending signups and codes. Without it they live in memory (development only). */
  REDIS_URL: optional,
  BREVO_API_KEY: optional,
  /** The sender address you verified in Brevo. */
  MAIL_FROM: optional,
  /** Tests only: codes are appended to this file instead of being emailed. */
  MAIL_OUTBOX: optional,
  OTP_COOLDOWN_SEC: z.coerce.number().int().min(0).default(60),
  DATABASE_URL: z.string().min(1),
  JWT_SECRET: z.string().min(32, "JWT_SECRET must be at least 32 characters"),
  PORT: z.coerce.number().int().min(0).max(65535).default(4000),
  WEB_ORIGIN: z.string().url().default("http://localhost:3000"),
  /** Reverse proxies in front of the server (1 on Render), so rate limits see the visitor's IP, not the proxy's. */
  TRUST_PROXY: z.coerce.number().int().min(0).max(5).default(0),
  BCRYPT_COST: z.coerce.number().int().min(4).max(14).default(10),
  /** Updates arriving within this window are merged into ONE row in `updates`. */
  FLUSH_MS: z.coerce.number().int().min(0).default(20),
  /** A doc with no clients is dropped from memory after this long. */
  EVICT_AFTER_MS: z.coerce.number().int().min(0).default(60_000),
  /** Write a snapshot and delete the folded-in update rows after this many rows ... */
  COMPACT_EVERY_UPDATES: z.coerce.number().int().min(1).default(500),
  /** ... or after this long, whichever comes first (only if there is something to fold). */
  COMPACT_INTERVAL_MS: z.coerce.number().int().min(100).default(5 * 60_000),
  /** Per-socket token bucket. */
  SOCKET_RATE_BURST: z.coerce.number().int().min(1).default(120),
  SOCKET_RATE_PER_SEC: z.coerce.number().min(0.1).default(60),
  /** Per-IP token bucket for /auth/*. */
  AUTH_RATE_BURST: z.coerce.number().int().min(1).default(20),
  AUTH_RATE_PER_SEC: z.coerce.number().min(0.01).default(0.5),
});

export type Config = z.infer<typeof Env>;

/** Throws a readable error at startup if anything is missing or malformed. */
export function loadConfig(env: Record<string, string | undefined> = process.env): Config {
  const parsed = Env.safeParse(env);
  if (!parsed.success) {
    const lines = parsed.error.issues.map((i) => `  - ${i.path.join(".")}: ${i.message}`);
    throw new Error(`Invalid environment:\n${lines.join("\n")}`);
  }
  const c = parsed.data;
  if (c.WEB_ORIGIN.startsWith("https:")) {
    const missing = (["REDIS_URL", "BREVO_API_KEY", "MAIL_FROM"] as const).filter((k) => !c[k]);
    if (missing.length) throw new Error(`Invalid environment: a live server needs ${missing.join(", ")}`);
  }
  return c;
}
