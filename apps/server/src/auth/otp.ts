import { createHmac, randomInt, timingSafeEqual } from "node:crypto";
import type { Store } from "../store";

export const MAX_TRIES = 5;
const MAX_MAILS_PER_HOUR = 8;

export const newCode = () => String(randomInt(0, 1_000_000)).padStart(6, "0");
/** Only this hash is stored, so reading Redis does not reveal codes. */
export const hashCode = (secret: string, code: string) => createHmac("sha256", secret).update(code).digest("hex");

/** Cooldown and hourly cap per email address, so nobody can flood an inbox. */
export async function mayMail(store: Store, email: string, cooldownSec: number): Promise<boolean> {
  if (cooldownSec && !(await store.setIfAbsent(`otp:cool:${email}`, "1", cooldownSec))) return false;
  return (await store.incr(`otp:sent:${email}`, 3600)) <= MAX_MAILS_PER_HOUR;
}

/** Saves a record with a fresh code and resets its wrong-guess counter. */
export async function putCode(store: Store, key: string, record: object, ttlSec: number) {
  await store.del(`${key}:tries`);
  await store.set(key, JSON.stringify(record), ttlSec);
}

export type CodeResult<T> = { ok: true; record: T } | { ok: false; error: "CODE_EXPIRED" | "INVALID_CODE" | "TOO_MANY_ATTEMPTS" };

/** Checks a code. A right code is used up, and only one request can use it. */
export async function takeCode<T extends { otp: string }>(
  store: Store, key: string, secret: string, code: string, ttlSec: number,
): Promise<CodeResult<T>> {
  const raw = await store.get(key);
  if (!raw) return { ok: false, error: "CODE_EXPIRED" };
  if ((await store.incr(`${key}:tries`, ttlSec)) > MAX_TRIES) {
    await store.del(key);
    return { ok: false, error: "TOO_MANY_ATTEMPTS" };
  }
  const record = JSON.parse(raw) as T;
  if (!timingSafeEqual(Buffer.from(record.otp), Buffer.from(hashCode(secret, code)))) return { ok: false, error: "INVALID_CODE" };
  if (!(await store.del(key))) return { ok: false, error: "CODE_EXPIRED" };
  return { ok: true, record };
}
