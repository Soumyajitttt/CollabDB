import { describe, expect, it } from "vitest";
import {
  IDBAccess, KV, isPersonalDevice, listDirty, loadList, loadSyncedSV, markDirty, registerDoc, saveList, saveSyncedSV,
  setPersonalDevice, wipeUserData, idbName, tablesOnDevice,
} from "./localData";

const memoryKV = (): KV & { dump(): Record<string, string> } => {
  const m = new Map<string, string>();
  return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => void m.set(k, v), removeItem: (k) => void m.delete(k), dump: () => Object.fromEntries(m) };
};
const fakeIDB = (existing: string[] = []) => {
  const db = new Set(existing);
  const api: IDBAccess & { names(): string[] } = {
    deleteDatabase: async (n) => void db.delete(n),
    listDatabases: async () => [...db],
    names: () => [...db],
  };
  return api;
};

describe("cached table list", () => {
  it("stores only id, name and role, whatever else the server sent", () => {
    const kv = memoryKV();
    saveList(kv, "u1", [{ id: "d1", name: "Plan", role: "owner", createdAt: "2026-01-01", email: "x@y.z" } as never], 1000);
    const raw = JSON.parse(kv.getItem("collab-db:list:u1")!);
    expect(raw).toEqual({ savedAt: 1000, docs: [{ id: "d1", name: "Plan", role: "owner" }] });
    expect(JSON.stringify(raw)).not.toContain("x@y.z");
  });

  it("keeps two accounts on the same browser apart (item 6)", () => {
    const kv = memoryKV();
    saveList(kv, "alice", [{ id: "a1", name: "Alice's private table", role: "owner" }]);
    saveList(kv, "bob", [{ id: "b1", name: "Bob's table", role: "owner" }]);
    expect(loadList(kv, "alice")!.docs.map((d) => d.name)).toEqual(["Alice's private table"]);
    expect(loadList(kv, "bob")!.docs.map((d) => d.name)).toEqual(["Bob's table"]);
    expect(loadList(kv, "carol")).toBeNull();
    // and nothing about one user is stored under the other's key
    expect(JSON.stringify(Object.entries(kv.dump()).filter(([k]) => k.endsWith(":bob")))).not.toContain("Alice");
  });

  it("ignores damaged or tampered data instead of crashing", () => {
    const kv = memoryKV();
    kv.setItem("collab-db:list:u1", "{not json");
    expect(loadList(kv, "u1")).toBeNull();
    kv.setItem("collab-db:list:u1", JSON.stringify({ savedAt: 1, docs: [{ id: 5 }, { id: "ok", name: "N", role: "owner" }, { id: "x", name: "N", role: "god" }] }));
    expect(loadList(kv, "u1")!.docs).toEqual([{ id: "ok", name: "N", role: "owner" }]);
  });
});

describe("dirty markers and the last-in-sync marker", () => {
  it("tracks which tables have unsent changes, per user", () => {
    const kv = memoryKV();
    markDirty(kv, "u1", "d1", true);
    markDirty(kv, "u1", "d2", true);
    markDirty(kv, "u2", "d9", true);
    markDirty(kv, "u1", "d1", false);
    markDirty(kv, "u1", "d1", false); // twice is fine
    expect(listDirty(kv, "u1")).toEqual(["d2"]);
    expect(listDirty(kv, "u2")).toEqual(["d9"]);
  });
  it("round-trips the state-vector marker", () => {
    const kv = memoryKV();
    const sv = Uint8Array.from([0, 1, 2, 250, 255]);
    saveSyncedSV(kv, "u1", "d1", sv);
    expect(loadSyncedSV(kv, "u1", "d1")).toEqual(sv);
    expect(loadSyncedSV(kv, "u1", "other")).toBeNull();
    expect(loadSyncedSV(kv, "u2", "d1")).toBeNull();
  });
});

describe("wipeUserData (only the explicit sign-out calls this)", () => {
  it("removes every table copy, marker and the list of THIS user and nothing of anyone else", async () => {
    const kv = memoryKV();
    const idb = fakeIDB(["collab-db:u1:d1", "collab-db:u1:d2", "collab-db:u2:d9", "collab-db:main"]);
    for (const [u, d] of [["u1", "d1"], ["u1", "d2"], ["u2", "d9"]] as const) {
      registerDoc(kv, u, d);
      saveSyncedSV(kv, u, d, Uint8Array.from([1]));
    }
    markDirty(kv, "u1", "d1", true);
    saveList(kv, "u1", [{ id: "d1", name: "N", role: "owner" }]);
    saveList(kv, "u2", [{ id: "d9", name: "Other", role: "owner" }]);

    expect(await wipeUserData(kv, idb, "u1")).toBe(2);
    expect(idb.names().sort()).toEqual(["collab-db:main", "collab-db:u2:d9"]); // other user and the local-only table survive
    expect(Object.keys(kv.dump()).filter((k) => k.includes(":u1"))).toEqual([]);
    expect(loadList(kv, "u2")!.docs).toHaveLength(1);
    expect(listDirty(kv, "u1")).toEqual([]);
  });

  it("also finds tables opened before the registry existed (via the browser's database list)", async () => {
    const kv = memoryKV();
    const idb = fakeIDB(["collab-db:u1:old1", "collab-db:u1:old2"]);
    expect(await wipeUserData(kv, idb, "u1")).toBe(2);
    expect(idb.names()).toEqual([]);
  });

  it("works when the browser cannot list databases", async () => {
    const kv = memoryKV();
    registerDoc(kv, "u1", "d1");
    const deleted: string[] = [];
    const idb: IDBAccess = { deleteDatabase: async (n) => void deleted.push(n) };
    expect(await wipeUserData(kv, idb, "u1")).toBe(1);
    expect(deleted).toEqual(["collab-db:u1:d1"]);
  });

  it("never deletes the personal-device preference: it describes the device, not the user", async () => {
    const kv = memoryKV();
    setPersonalDevice(kv, true);
    await wipeUserData(kv, fakeIDB(), "u1");
    expect(isPersonalDevice(kv)).toBe(true);
    setPersonalDevice(kv, false);
    expect(isPersonalDevice(kv)).toBe(false);
  });

  it("is a no-op for a user with nothing stored", async () => {
    expect(await wipeUserData(memoryKV(), fakeIDB(), "nobody")).toBe(0);
  });
});

describe("tablesOnDevice (offline list, item 7)", () => {
  const memory = () => {
    const m = new Map<string, string>();
    return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k) };
  };
  const idb = (names?: string[]) => ({
    deleteDatabase: async () => {},
    ...(names && { listDatabases: async () => names }),
  });

  it("knows registered tables and nothing else", async () => {
    const kv = memory();
    registerDoc(kv, "ann", "t1");
    const on = await tablesOnDevice(kv, idb(), "ann");
    expect(on.has("t1")).toBe(true);
    expect(on.has("t2")).toBe(false);
  });

  it("also finds older databases, and never another user's", async () => {
    const kv = memory();
    registerDoc(kv, "bob", "bobs");
    const on = await tablesOnDevice(kv, idb([idbName("ann", "old"), idbName("bob", "bobs")]), "ann");
    expect([...on]).toEqual(["old"]);
  });
});
