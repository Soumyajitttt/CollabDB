import { existsSync, readFileSync } from "node:fs";

/** Signs up through the real flow. Run the server with the same MAIL_OUTBOX=<file>. Existing accounts are fine. */
export async function register(server: string, user: { email: string; name: string; password: string }): Promise<number> {
  const post = (path: string, body: unknown) =>
    fetch(server + path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  const first = await post("/auth/register", user);
  if (first.status !== 202) return first.status;
  const outbox = process.env.MAIL_OUTBOX;
  if (!outbox || !existsSync(outbox)) throw new Error("Set MAIL_OUTBOX to the same file for the server and this script");
  const code = readFileSync(outbox, "utf8").trim().split("\n").map((l) => JSON.parse(l))
    .reverse().find((m: { to: string }) => m.to === user.email.toLowerCase())?.code;
  const { signupId } = (await first.json()) as { signupId: string };
  return (await post("/auth/register/verify", { signupId, code })).status;
}
