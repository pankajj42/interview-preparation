import type { ItemRec } from './model';

/* Durable on-device storage (IndexedDB). One database per scope: "anon" (signed out) and one per account, so accounts never mix.
   Falls back to a memory-only store when IndexedDB is unavailable (private mode, old browsers); `persistent` tells the UI. */
export interface Db {
  scope: string;
  persistent: boolean;
  putMany(recs: ItemRec[]): Promise<void>;
  all(): Promise<ItemRec[]>;
  clear(): Promise<void>;
  getMeta<T>(key: string): Promise<T | undefined>;
  setMeta(key: string, value: unknown): Promise<void>;
  close(): void;
}

const name = (scope: string) => `preppath-${scope}`;
const wrap = <T,>(r: IDBRequest<T>) => new Promise<T>((res, rej) => { r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
const done = (t: IDBTransaction) => new Promise<void>((res, rej) => { t.oncomplete = () => res(); t.onerror = () => rej(t.error); t.onabort = () => rej(t.error); });

export function memoryDb(scope: string): Db {
  const items = new Map<string, ItemRec>(), meta = new Map<string, unknown>();
  return {
    scope, persistent: false,
    async putMany(recs) { for (const r of recs) items.set(r.id, structuredClone(r)); },
    async all() { return [...items.values()].map((r) => structuredClone(r)); },
    async clear() { items.clear(); meta.clear(); },
    async getMeta<T>(k: string) { return meta.get(k) as T | undefined; },
    async setMeta(k, v) { meta.set(k, v); },
    close() {},
  };
}

export async function openDb(scope: string): Promise<Db> {
  if (typeof indexedDB === 'undefined') return memoryDb(scope);
  try {
    const req = indexedDB.open(name(scope), 1);
    req.onupgradeneeded = () => { req.result.createObjectStore('items', { keyPath: 'id' }); req.result.createObjectStore('meta'); };
    const idb = await wrap(req);
    return {
      scope, persistent: true,
      async putMany(recs) {
        if (!recs.length) return;
        const t = idb.transaction('items', 'readwrite');
        const os = t.objectStore('items');
        for (const r of recs) os.put(r);
        await done(t);
      },
      async all() { return wrap(idb.transaction('items').objectStore('items').getAll() as IDBRequest<ItemRec[]>); },
      async clear() { const t = idb.transaction(['items', 'meta'], 'readwrite'); t.objectStore('items').clear(); t.objectStore('meta').clear(); await done(t); },
      async getMeta<T>(k: string) { return wrap(idb.transaction('meta').objectStore('meta').get(k)) as Promise<T | undefined>; },
      async setMeta(k, v) { const t = idb.transaction('meta', 'readwrite'); t.objectStore('meta').put(v, k); await done(t); },
      close() { idb.close(); },
    };
  } catch { return memoryDb(scope); }
}

export function deleteDb(scope: string): Promise<void> {
  if (typeof indexedDB === 'undefined') return Promise.resolve();
  return new Promise((res) => { const r = indexedDB.deleteDatabase(name(scope)); r.onsuccess = r.onerror = r.onblocked = () => res(); });
}

/** Databases written by earlier versions (one for signed-out use, one per account). Their contents are folded into the single local
 *  database once, and are never deleted. */
export async function legacyScopes(): Promise<string[]> {
  if (typeof indexedDB === 'undefined') return [];
  try {
    const dbs = await (indexedDB as unknown as { databases?: () => Promise<{ name?: string }[]> }).databases?.();
    if (dbs) return dbs.map((d) => d.name ?? '').filter((n) => n === 'preppath-anon' || n.startsWith('preppath-u-')).map((n) => n.slice('preppath-'.length));
  } catch { /* fall through */ }
  const exists = await new Promise<boolean>((res) => {            // browsers without indexedDB.databases(): look for the signed-out one without creating it
    let created = false;
    const r = indexedDB.open('preppath-anon');
    r.onupgradeneeded = () => { created = true; r.transaction?.abort(); };
    r.onsuccess = () => { r.result.close(); res(!created); };
    r.onerror = () => res(false);
  });
  return exists ? ['anon'] : [];
}
