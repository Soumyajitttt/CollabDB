import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { signAccessToken } from "@collab/shared";
import type { RunningServer } from "../src/server";
import { memoryStore, redisStore } from "../src/store";
import { loadConfig } from "../src/config";
import { SECRET, dbAvailable, lastCode, mails, signUp, start, uniqueEmail, waitFor } from "./helpers";

const available = await dbAvailable();
const wrong = (code: string) => (code === "000000" ? "111111" : "000000");
const send = (url: string, body: unknown) =>
  fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });

describe.skipIf(!available)("email codes", () => {
  let server: RunningServer;
  const post = (path: string, body: unknown) => send(server.url + "/auth" + path, body);
  const docs = (token: string) => fetch(server.url + "/docs", { headers: { authorization: `Bearer ${token}` } });

  beforeAll(async () => { server = await start({ AUTH_RATE_BURST: "200" }); });
  afterAll(async () => { await server.close(); });

  it("creates no account until the right code is given, and uses a code once", async () => {
    const email = uniqueEmail();
    const { signupId } = await (await post("/register", { email, password: "password123", name: "Ann" })).json();
    const code = lastCode(email)!;
    expect((await server.pool.query("SELECT 1 FROM users WHERE email = $1", [email])).rowCount).toBe(0);
    expect((await post("/register/verify", { signupId, code: wrong(code) })).status).toBe(400);
    expect((await post("/register/verify", { signupId, code })).status).toBe(201);
    expect(await (await post("/register/verify", { signupId, code })).json()).toEqual({ error: "CODE_EXPIRED" });
  });

  it("locks a code after five wrong tries, and a resent code works", async () => {
    const email = uniqueEmail();
    const first = await (await post("/register", { email, password: "password123", name: "Bo" })).json();
    const code = lastCode(email)!;
    for (let i = 0; i < 5; i++) await post("/register/verify", { signupId: first.signupId, code: wrong(code) });
    expect(await (await post("/register/verify", { signupId: first.signupId, code })).json()).toEqual({ error: "TOO_MANY_ATTEMPTS" });

    const { signupId } = await (await post("/register", { email, password: "password123", name: "Bo" })).json();
    expect((await post("/register/resend", { signupId })).status).toBe(200);
    expect((await post("/register/verify", { signupId, code: lastCode(email) })).status).toBe(201);
  });

  it("answers the same for unknown emails and sends them nothing", async () => {
    const email = uniqueEmail();
    const res = await post("/forgot", { email });
    expect([res.status, await res.json()]).toEqual([200, { ok: true }]);
    expect(mails.some((m) => m.to === email)).toBe(false);
    expect(await (await post("/reset", { email, code: "123456", password: "password123" })).json()).toEqual({ error: "INVALID_CODE" });
  });

  it("resets the password and ends older sessions", async () => {
    const email = uniqueEmail();
    await signUp(server, { email, password: "password123", name: "Cy" });
    const login = (password: string) => post("/login", { email, password });
    const token = async (password: string) => {
      const { user, authAt } = await (await login(password)).json();
      return signAccessToken(SECRET, { sub: user.id, authAt });
    };
    const oldToken = await token("password123");
    expect((await docs(oldToken)).status).toBe(200);

    await post("/forgot", { email });
    await waitFor(() => mails.some((m) => m.to === email && m.subject.startsWith("Reset")));
    expect((await post("/reset", { email, code: lastCode(email), password: "brand-new-pass" })).status).toBe(200);

    expect(await (await docs(oldToken)).json()).toEqual({ error: "SESSION_REVOKED" });
    expect((await login("password123")).status).toBe(401);
    expect((await docs(await token("brand-new-pass"))).status).toBe(200);
  });

  it("limits how often one address can be mailed", async () => {
    const slow = await start({ OTP_COOLDOWN_SEC: "60", AUTH_RATE_BURST: "200" });
    const email = uniqueEmail();
    expect((await send(slow.url + "/auth/forgot", { email })).status).toBe(200);
    expect((await send(slow.url + "/auth/forgot", { email })).status).toBe(429);
    await slow.close();
  });
});

describe("live config", () => {
  it("will not start a public server without Redis and Brevo", () => {
    expect(() => loadConfig({ DATABASE_URL: "x", JWT_SECRET: SECRET, WEB_ORIGIN: "https://example.com" }))
      .toThrow("REDIS_URL, BREVO_API_KEY, MAIL_FROM");
  });
});

const stores = [
  { name: "memory", make: () => memoryStore() },
  ...(process.env.REDIS_URL ? [{ name: "redis", make: () => redisStore(process.env.REDIS_URL!, () => {}) }] : []),
];

describe.each(stores)("$name store", ({ make }) => {
  it("expires keys, counts, and lets one caller delete", async () => {
    const s = make();
    const k = uniqueEmail();
    expect(await s.setIfAbsent(k, "a", 1)).toBe(true);
    expect(await s.setIfAbsent(k, "b", 1)).toBe(false);
    expect([await s.incr(`${k}:n`, 60), await s.incr(`${k}:n`, 60)]).toEqual([1, 2]);
    expect([await s.del(`${k}:n`), await s.del(`${k}:n`)]).toEqual([true, false]);
    await new Promise((r) => setTimeout(r, 1100));
    expect(await s.get(k)).toBeNull();
    await s.close();
  });
});
