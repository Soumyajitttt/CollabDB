/**
 * What this browser keeps for a signed-in person, and how it is cleaned up.
 *
 *  - the table contents live in IndexedDB (`collab-db:<userId>:<docId>`, see useDoc)
 *  - small bookkeeping lives in localStorage, ALWAYS under a key that contains the user id, so two accounts
 *    on one browser never see each other's data:
 *      registry  which tables were opened on this device
 *      dirty     which of them have changes the server may not have
 *      sv        per table, "what the server had when we were last in sync" (for the unsynced count)
 *      list      the last table list (id, name and role ONLY: no emails, no dates)
 *
 * Local data is removed ONLY by `wipeUserData`, which only the explicit "Sign out" dialog calls.
 * Being logged out for any other reason (session expired, cookie cleared) never touches it.
 */

export interface KV {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export interface IDBAccess {
  deleteDatabase(name: string): Promise<void>;
  /** Names of existing databases, where the browser can tell us (finds tables opened before the registry existed). */
  listDatabases?(): Promise<string[]>;
}

export type Role = "owner" | "editor" | "viewer";
export interface CachedDoc { id: string; name: string; role: Role }
export interface CachedList { savedAt: number; docs: CachedDoc[] }

const key = {
  registry: (u: string) => `collab-db:registry:${u}`,
  dirty: (u: string) => `collab-db:dirty:${u}`,
  sv: (u: string, d: string) => `collab-db:sv:${u}:${d}`,
  list: (u: string) => `collab-db:list:${u}`,
  personal: "collab-db:personal-device",
};

export const idbName = (userId: string, docId: string) => `collab-db:${userId}:${docId}`;

function readIds(kv: KV, k: string): string[] {
  try {
    const v: unknown = JSON.parse(kv.getItem(k) ?? "[]");
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];
  } catch {
    return [];
  }
}
const writeIds = (kv: KV, k: string, ids: string[]) => (ids.length ? kv.setItem(k, JSON.stringify(ids)) : kv.removeItem(k));

export function registerDoc(kv: KV, userId: string, docId: string) {
  const ids = readIds(kv, key.registry(userId));
  if (!ids.includes(docId)) writeIds(kv, key.registry(userId), [...ids, docId]);
}

export function markDirty(kv: KV, userId: string, docId: string, dirty: boolean) {
  const ids = readIds(kv, key.dirty(userId));
  const has = ids.includes(docId);
  if (dirty && !has) writeIds(kv, key.dirty(userId), [...ids, docId]);
  if (!dirty && has) writeIds(kv, key.dirty(userId), ids.filter((i) => i !== docId));
}

export const listDirty = (kv: KV, userId: string) => readIds(kv, key.dirty(userId));

// ---- "last in sync" marker ----
const toB64 = (b: Uint8Array) => { let s = ""; for (const x of b) s += String.fromCharCode(x); return btoa(s); };
const fromB64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

export function saveSyncedSV(kv: KV, userId: string, docId: string, sv: Uint8Array) {
  kv.setItem(key.sv(userId, docId), toB64(sv));
}
export function loadSyncedSV(kv: KV, userId: string, docId: string): Uint8Array | null {
  const v = kv.getItem(key.sv(userId, docId));
  if (!v) return null;
  try { return fromB64(v); } catch { return null; }
}

// ---- the cached table list ----
/** Keeps ONLY id, name and role, whatever else the server sent (no emails, no dates). */
export function saveList(kv: KV, userId: string, docs: readonly CachedDoc[], now = Date.now()) {
  const slim: CachedList = { savedAt: now, docs: docs.map((d) => ({ id: d.id, name: d.name, role: d.role })) };
  kv.setItem(key.list(userId), JSON.stringify(slim));
}

export function loadList(kv: KV, userId: string): CachedList | null {
  try {
    const v = JSON.parse(kv.getItem(key.list(userId)) ?? "null") as Partial<CachedList> | null;
    if (!v || typeof v.savedAt !== "number" || !Array.isArray(v.docs)) return null;
    const docs = v.docs.filter(
      (d): d is CachedDoc => !!d && typeof d.id === "string" && typeof d.name === "string" && ["owner", "editor", "viewer"].includes(d.role as string),
    );
    return { savedAt: v.savedAt, docs: docs.map((d) => ({ id: d.id, name: d.name, role: d.role })) };
  } catch {
    return null;
  }
}

// ---- device preference (not user data: it describes the device, so sign-out keeps it) ----
export const isPersonalDevice = (kv: KV) => kv.getItem(key.personal) === "1";
export const setPersonalDevice = (kv: KV, yes: boolean) => (yes ? kv.setItem(key.personal, "1") : kv.removeItem(key.personal));

/**
 * Which tables have a copy on this device: the user's registry, plus the browser's database list where it has one
 * (tables opened before the registry existed). Offline, any other table would open as an empty grid.
 */
export async function tablesOnDevice(kv: KV, idb: IDBAccess, userId: string): Promise<Set<string>> {
  const ids = new Set(readIds(kv, key.registry(userId)));
  const prefix = `collab-db:${userId}:`;
  for (const name of (await idb.listDatabases?.().catch(() => [])) ?? []) {
    if (name.startsWith(prefix)) ids.add(name.slice(prefix.length));
  }
  return ids;
}

/** A table was deleted: drop this device's copy and markers, so sign-out does not warn about it. */
export async function forgetDoc(kv: KV, idb: IDBAccess, userId: string, docId: string) {
  markDirty(kv, userId, docId, false);
  writeIds(kv, key.registry(userId), readIds(kv, key.registry(userId)).filter((i) => i !== docId));
  kv.removeItem(key.sv(userId, docId));
  await idb.deleteDatabase(idbName(userId, docId));
}

/**
 * Delete everything this device holds for the user: table contents, markers, the list.
 * Returns how many tables were removed. Never called except from the explicit sign-out dialog.
 */
export async function wipeUserData(kv: KV, idb: IDBAccess, userId: string): Promise<number> {
  const ids = new Set(readIds(kv, key.registry(userId)));
  const prefix = `collab-db:${userId}:`;
  for (const name of (await idb.listDatabases?.().catch(() => [])) ?? []) {
    if (name.startsWith(prefix)) ids.add(name.slice(prefix.length));
  }
  await Promise.all([...ids].map((docId) => idb.deleteDatabase(idbName(userId, docId))));
  for (const docId of ids) kv.removeItem(key.sv(userId, docId));
  kv.removeItem(key.registry(userId));
  kv.removeItem(key.dirty(userId));
  kv.removeItem(key.list(userId));
  return ids.size;
}