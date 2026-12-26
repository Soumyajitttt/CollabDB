/**
 * Creates two demo accounts and a shared "Launch plan" table. Works against local or deployed URLs:
 *   DEMO_PASSWORD=... SERVER_URL=https://api... WEB_URL=https://app... npm run seed:demo -w apps/server
 */
import * as Y from "yjs";
import { SyncProvider } from "@collab/sync";

const SERVER = process.env.SERVER_URL ?? "http://localhost:4000";
const WEB = process.env.WEB_URL ?? "http://localhost:3000";
const password = process.env.DEMO_PASSWORD ?? "";
const people = [
  { email: "priya@demo.collabdb.app", name: "Priya" },
  { email: "arjun@demo.collabdb.app", name: "Arjun" },
];
const json = { "content-type": "application/json" };

async function signIn(email: string) {
  const cookies = new Map<string, string>();
  const keep = (r: Response) => r.headers.getSetCookie().forEach((l) => {
    const kv = l.split(";")[0]!; cookies.set(kv.slice(0, kv.indexOf("=")), kv);
  });
  const cookie = () => [...cookies.values()].join("; ");
  const csrf = await fetch(`${WEB}/api/auth/csrf`); keep(csrf);
  const { csrfToken } = (await csrf.json()) as { csrfToken: string };
  keep(await fetch(`${WEB}/api/auth/callback/credentials`, {
    method: "POST", redirect: "manual",
    headers: { "content-type": "application/x-www-form-urlencoded", cookie: cookie() },
    body: new URLSearchParams({ csrfToken, email, password, json: "true" }),
  }));
  return async () => {
    const r = await fetch(`${WEB}/api/token`, { headers: { cookie: cookie() } });
    if (!r.ok) throw new Error(`could not sign in as ${email} (is DEMO_PASSWORD the same as last time?)`);
    return ((await r.json()) as { token: string }).token;
  };
}

async function main() {
  if (password.length < 8) throw new Error("Set DEMO_PASSWORD (at least 8 characters)");
  for (const p of people) {
    const r = await fetch(`${SERVER}/auth/register`, { method: "POST", headers: json, body: JSON.stringify({ ...p, password }) });
    if (r.status !== 201 && r.status !== 409) throw new Error(`register failed: ${r.status}`);
  }
  const getToken = await signIn(people[0]!.email);
  const api = async (path: string, body?: unknown) => {
    const r = await fetch(SERVER + path, {
      method: body ? "POST" : "GET",
      headers: { ...json, authorization: `Bearer ${await getToken()}` },
      body: body ? JSON.stringify(body) : undefined,
    });
    if (!r.ok) throw new Error(`${path}: ${r.status}`);
    return r.json() as Promise<any>;
  };
  const list = await api("/docs");
  if ((list.docs ?? list).some((d: { name: string }) => d.name === "Launch plan")) return console.log("Already seeded.");
  const created = await api("/docs", { name: "Launch plan" });
  const id: string = created.id ?? created.doc.id;
  await api(`/docs/${id}/members`, { email: people[1]!.email, role: "editor" });

  const guestToken = await (await signIn(people[1]!.email))();
  const accepted = await fetch(`${SERVER}/invitations/${id}/accept`, { method: "POST", headers: { authorization: `Bearer ${guestToken}` } });
  if (!accepted.ok) throw new Error(`accept invitation: ${accepted.status}`);

  const doc = new Y.Doc();
  const provider = new SyncProvider(doc, { url: SERVER, docId: id, getToken });
  const until = async (f: () => boolean) => { for (let i = 0; !f(); i++) { if (i > 600) throw new Error("sync timed out"); await new Promise((r) => setTimeout(r, 50)); } };
  await until(() => provider.getState().status === "synced");

  const col = (cid: string, name: string, type: string, order: string, options?: string[]) =>
    doc.getMap("columns").set(cid, new Y.Map(Object.entries({ name, type, order, ...(options ? { options } : {}) })));
  const tasks: [string, string, number][] = [
    ["Book the venue", "Done", 2], ["Design the poster", "Doing", 3], ["Open registrations", "Todo", 1],
    ["Invite speakers", "Todo", 5], ["Print name badges", "Todo", 1],
  ];
  doc.transact(() => {
    col("title", "Task", "text", "a0");
    col("status", "Status", "select", "a1", ["Todo", "Doing", "Done"]);
    col("days", "Days", "number", "a2");
    tasks.forEach(([title, status, days], i) =>
      doc.getMap("rows").set(`demo${i}`, new Y.Map(Object.entries({ _order: `a${i}`, _deleted: false, title, status, days }))));
  }, "local");
  await until(() => provider.getState().pending === 0);
  provider.destroy();
  console.log(`Seeded "Launch plan". Sign in as ${people.map((p) => p.email).join(" or ")}.`);
}

main().then(() => process.exit(0), (e) => { console.error(e.message); process.exit(1); });
