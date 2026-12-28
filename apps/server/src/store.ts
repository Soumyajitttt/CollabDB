import Redis from "ioredis";

/** The few short-lived key operations that OTPs need. Every key expires by itself. */
export interface Store {
  get(key: string): Promise<string | null>;
  set(key: string, value: string, ttlSec: number): Promise<void>;
  /** Sets only if the key is free. False means it already exists. */
  setIfAbsent(key: string, value: string, ttlSec: number): Promise<boolean>;
  /** Atomic counter. The TTL starts with the first increment. */
  incr(key: string, ttlSec: number): Promise<number>;
  /** True only for the one caller that actually removed the key. */
  del(key: string): Promise<boolean>;
  close(): Promise<void>;
}

export function redisStore(url: string, log: (m: string) => void): Store {
  const redis = new Redis(url, { maxRetriesPerRequest: 2 });
  redis.on("error", (e) => log(`redis: ${e.message}`));
  return {
    get: (k) => redis.get(k),
    set: async (k, v, ttl) => void (await redis.set(k, v, "EX", ttl)),
    setIfAbsent: async (k, v, ttl) => (await redis.set(k, v, "EX", ttl, "NX")) === "OK",
    incr: async (k, ttl) => {
      const n = await redis.incr(k);
      if (n === 1) await redis.expire(k, ttl);
      return n;
    },
    del: async (k) => (await redis.del(k)) === 1,
    close: async () => void (await redis.quit()),
  };
}

/** For local development without Redis. Lost on restart and not shared between servers. */
export function memoryStore(now: () => number = Date.now): Store {
  const data = new Map<string, { value: string; expires: number }>();
  const live = (k: string) => {
    const e = data.get(k);
    if (e && e.expires <= now()) data.delete(k);
    return data.get(k);
  };
  const put = (k: string, value: string, ttl: number) => void data.set(k, { value, expires: now() + ttl * 1000 });
  return {
    get: async (k) => live(k)?.value ?? null,
    set: async (k, v, ttl) => put(k, v, ttl),
    setIfAbsent: async (k, v, ttl) => (live(k) ? false : (put(k, v, ttl), true)),
    incr: async (k, ttl) => {
      const e = live(k);
      if (!e) return put(k, "1", ttl), 1;
      e.value = String(Number(e.value) + 1);
      return Number(e.value);
    },
    del: async (k) => !!live(k) && data.delete(k),
    close: async () => data.clear(),
  };
}
