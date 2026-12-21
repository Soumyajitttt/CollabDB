import type { IDBAccess, KV } from "./localData";

/** localStorage that never throws (private mode, storage disabled, quota). */
export const browserKV: KV = {
  getItem: (k) => { try { return window.localStorage.getItem(k); } catch { return null; } },
  setItem: (k, v) => { try { window.localStorage.setItem(k, v); } catch { /* storage unavailable: features degrade, nothing breaks */ } },
  removeItem: (k) => { try { window.localStorage.removeItem(k); } catch { /* same */ } },
};

export const browserIDB: IDBAccess = {
  deleteDatabase: (name) =>
    new Promise<void>((resolve) => {
      const req = indexedDB.deleteDatabase(name);
      // "blocked" = another open tab still holds it; the browser finishes the delete when that tab closes.
      req.onsuccess = req.onerror = req.onblocked = () => resolve();
    }),
  listDatabases: async () => {
    const api = indexedDB as IDBFactory & { databases?: () => Promise<{ name?: string }[]> };
    return api.databases ? (await api.databases()).map((d) => d.name ?? "") : [];
  },
};
