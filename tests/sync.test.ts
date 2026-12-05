import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { IDBFactory } from 'fake-indexeddb';

/* Integration: the real store + local database + sync engine, against an in-memory stand-in for Supabase that applies the same
   per-field last-writer-wins rule as the upsert_progress SQL function. Each "device" is a fresh copy of the modules. */
type Row = { user_id: string; item_id: string; done: boolean; starred: boolean; remark: string; done_ts: number; starred_ts: number; remark_ts: number; updated_at: string };
class Server {
  rows = new Map<string, Row>(); tick = 0; failRpc = 0;
  stamp() { return new Date(Date.UTC(2026, 0, 1) + ++this.tick * 1000).toISOString(); }
  get(uid: string, id: string) { return this.rows.get(`${uid}|${id}`); }
}
function client(server: Server, uid: string) {
  const select = () => {
    let from = '', lo = 0, hi = 999;
    const b: any = {
      order: () => b, gte: (_c: string, v: string) => { from = v; return b; }, range: (a: number, z: number) => { lo = a; hi = z; return b; },
      then: (res: any, rej: any) => Promise.resolve({ data: [...server.rows.values()].filter((r) => r.user_id === uid && (!from || r.updated_at >= from)).sort((x, y) => (x.updated_at < y.updated_at ? -1 : 1)).slice(lo, hi + 1), error: null }).then(res, rej),
    };
    return b;
  };
  return {
    from: () => ({ select }),
    rpc: async (_n: string, a: { items: any[] }) => {
      if (server.failRpc > 0) { server.failRpc--; return { data: null, error: { message: 'network down' } }; }
      for (const it of a.items) {
        const k = `${uid}|${it.item_id}`;
        const cur: any = server.rows.get(k) ?? { user_id: uid, item_id: it.item_id, done: false, starred: false, remark: '', done_ts: 0, starred_ts: 0, remark_ts: 0, updated_at: '' };
        for (const f of ['done', 'starred', 'remark']) if (f in it && it[`${f}_ts`] > cur[`${f}_ts`]) { cur[f] = it[f]; cur[`${f}_ts`] = it[`${f}_ts`]; }
        cur.updated_at = server.stamp(); server.rows.set(k, cur);
      }
      return { data: a.items.length, error: null };
    },
    channel: () => { const ch: any = { on: () => ch, subscribe: (cb?: (s: string) => void) => { cb?.('SUBSCRIBED'); return ch; } }; return ch; },
    removeChannel: async () => 'ok',
  } as any;
}
async function device(server: Server, uid = 'u1', idb: IDBFactory = new IDBFactory()) {
  vi.resetModules();
  (globalThis as any).indexedDB = idb;
  const store = await import('@/lib/store');
  const { SyncEngine } = await import('@/lib/sync');
  const { openDb } = await import('@/lib/local-db');
  await store.initStore();
  const engine = new SyncEngine(client(server, uid), uid, { realtime: false, windowEvents: false, pollMs: 0, debounceMs: 0 });
  return { store, engine, idb, openDb, SyncEngine, clientFor: (u: string) => client(server, u) };
}
const X = 'p:ctci:two-sum', Y = 'p:ctci:three-sum', Z = 'p:dp:lis';
const mem = new Map<string, string>();                          // stands in for localStorage (the write-ahead journal)
(globalThis as any).localStorage = { getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => void mem.set(k, v), removeItem: (k: string) => void mem.delete(k), key: (i: number) => [...mem.keys()][i] ?? null, get length() { return mem.size; } };
beforeEach(() => { mem.clear(); vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(new Date('2026-03-01T10:00:00Z')); });
afterEach(() => { vi.useRealTimers(); });
const view = (d: { store: { getRec: (id: string) => any } }, ids: string[]) => JSON.stringify(ids.map((id) => { const r = d.store.getRec(id); return [r?.done ?? false, r?.starred ?? false, r?.remark ?? '']; }));

describe('local-first sync', () => {
  it('a tick is saved on the device and survives a reload before it ever reaches the server', async () => {
    const server = new Server(), idb = new IDBFactory();
    let d = await device(server, 'u1', idb);
    d.store.toggleDone(X); await d.store.whenSaved();
    d = await device(server, 'u1', idb);                       // "reload the tab"
    expect(d.store.getRec(X)?.done).toBe(true);
    expect(d.store.takeDirty()).toHaveLength(1);
    expect(server.get('u1', X)).toBeUndefined();
    await d.engine.syncNow();
    expect(server.get('u1', X)?.done).toBe(true);
    expect(d.store.takeDirty()).toHaveLength(0);
    expect(d.store.getStatus().pending).toBe(0);
  });

  it('two devices change different fields of the same item and both end up with both changes', async () => {
    const server = new Server();
    const a = await device(server), b = await device(server);
    vi.setSystemTime(new Date('2026-03-01T10:01:00Z')); a.store.toggleDone(X);
    vi.setSystemTime(new Date('2026-03-01T10:02:00Z')); b.store.setRemark(X, 'two pointers');
    await a.engine.syncNow(); await b.engine.syncNow(); await a.engine.syncNow();
    for (const d of [a, b]) { const r = d.store.getRec(X)!; expect(r.done).toBe(true); expect(r.remark).toBe('two pointers'); }
    expect(server.get('u1', X)).toMatchObject({ done: true, remark: 'two pointers' });
  });

  it('when the same remark is edited on two devices the later edit wins everywhere and the loser is kept', async () => {
    const server = new Server();
    const a = await device(server), b = await device(server);
    vi.setSystemTime(new Date('2026-03-01T10:00:00Z')); b.store.setRemark(X, 'written offline on the phone');
    vi.setSystemTime(new Date('2026-03-01T10:05:00Z')); a.store.setRemark(X, 'written later on the laptop');
    await a.engine.syncNow(); await b.engine.syncNow(); await a.engine.syncNow();
    expect(server.get('u1', X)?.remark).toBe('written later on the laptop');
    expect(b.store.getRec(X)?.remark).toBe('written later on the laptop');
    const lost = b.store.getStatus().conflicts;
    expect(lost).toHaveLength(1); expect(lost[0]).toMatchObject({ id: X, field: 'remark', lost: 'written offline on the phone' });
    b.store.restoreConflict(0);
    await b.engine.syncNow(); await a.engine.syncNow();
    expect(a.store.getRec(X)?.remark).toBe('written offline on the phone');
  });

  it('an old offline edit can never overwrite a newer one on the server', async () => {
    const server = new Server();
    const a = await device(server), b = await device(server);
    vi.setSystemTime(new Date('2026-03-01T10:00:00Z')); b.store.toggleDone(X);
    vi.setSystemTime(new Date('2026-03-01T11:00:00Z')); a.store.toggleDone(X); a.store.toggleDone(X);
    await a.engine.syncNow(); await b.engine.syncNow();
    expect(server.get('u1', X)?.done).toBe(false);
    expect(b.store.getRec(X)?.done).toBe(false);
  });

  it('a failed sync keeps the change, reports the error, and succeeds on retry', async () => {
    const server = new Server();
    const d = await device(server);
    d.store.toggleStar(X);
    server.failRpc = 1;
    await d.engine.syncNow();
    expect(d.store.getStatus()).toMatchObject({ sync: 'error', pending: 1 });
    expect(d.store.getStatus().error).toContain('network down');
    expect(server.get('u1', X)).toBeUndefined();
    await d.engine.retryNow();
    expect(d.store.getStatus()).toMatchObject({ sync: 'idle', pending: 0, error: null });
    expect(server.get('u1', X)?.starred).toBe(true);
    d.engine.stop();
  });

  it('a field edited again while a request is in flight stays queued', async () => {
    const server = new Server();
    const d = await device(server);
    d.store.setRemark(X, 'v1');
    const sent = d.store.takeDirty();
    vi.setSystemTime(new Date('2026-03-01T10:00:05Z')); d.store.setRemark(X, 'v2');
    d.store.ackSent(sent);
    expect(d.store.getRec(X)?.dirty.remark).toBe(1);
    expect(d.store.getRec(X)?.remark).toBe('v2');
  });

  it('SIGN-IN: what was done before signing in is merged with the account, in both directions, and nothing disappears', async () => {
    const server = new Server();
    // the account already has data from another device
    const other = await device(server);
    vi.setSystemTime(new Date('2026-03-01T09:00:00Z')); other.store.setRemark(Y, 'from my laptop'); other.store.toggleDone(X);
    await other.engine.syncNow();
    // this browser, never signed in, has its own progress
    const idb = new IDBFactory();
    const d = await device(server, 'u1', idb);
    vi.setSystemTime(new Date('2026-03-01T10:00:00Z')); d.store.toggleStar(Z); d.store.setRemark(X, 'typed here');
    await d.store.whenSaved();
    // what the app does at sign-in
    expect(d.store.hasData()).toBe(true);
    d.store.markAllDirty();
    await d.engine.syncNow();
    // the browser now shows both sets, immediately and after a reload
    const reloaded = await device(server, 'u1', idb);
    for (const v of [d, reloaded]) {
      expect(v.store.getRec(X)).toMatchObject({ done: true, remark: 'typed here' });
      expect(v.store.getRec(Y)).toMatchObject({ remark: 'from my laptop' });
      expect(v.store.getRec(Z)).toMatchObject({ starred: true });
    }
    // and so does the account
    expect(server.get('u1', X)).toMatchObject({ done: true, remark: 'typed here' });
    expect(server.get('u1', Y)).toMatchObject({ remark: 'from my laptop' });
    expect(server.get('u1', Z)).toMatchObject({ starred: true });
  });

  it('SIGN-IN: where both sides changed the same field, the newer timestamp wins', async () => {
    const server = new Server();
    const other = await device(server);
    vi.setSystemTime(new Date('2026-03-01T12:00:00Z')); other.store.setRemark(X, 'newer, from the account'); await other.engine.syncNow();
    const d = await device(server);
    vi.setSystemTime(new Date('2026-03-01T08:00:00Z')); d.store.setRemark(X, 'older, typed in this browser');
    d.store.markAllDirty(); await d.engine.syncNow();
    expect(d.store.getRec(X)?.remark).toBe('newer, from the account');
    expect(server.get('u1', X)?.remark).toBe('newer, from the account');
  });

  it('SIGN-OUT: everything stays in the browser, ticking keeps working, and the next sign-in syncs it', async () => {
    const server = new Server(), idb = new IDBFactory();
    let d = await device(server, 'u1', idb);
    d.store.toggleDone(X); d.store.toggleStar(X); d.store.markAllDirty(); await d.engine.syncNow();
    d.engine.stop();                                            // sign out: stop syncing, remove nothing
    expect(d.store.getRec(X)).toMatchObject({ done: true, starred: true });
    d.store.toggleDone(Y); d.store.setRemark(Z, 'written while signed out'); await d.store.whenSaved();
    expect(d.store.getStatus().pending).toBe(2);                // kept for the next sync
    d = await device(server, 'u1', idb);                        // refresh the page while still signed out
    expect(d.store.getRec(X)).toMatchObject({ done: true, starred: true });
    expect(d.store.getRec(Y)?.done).toBe(true);
    expect(d.store.getRec(Z)?.remark).toBe('written while signed out');
    expect(server.get('u1', Y)).toBeUndefined();
    await d.engine.syncNow();                                   // sign in again (same account)
    expect(server.get('u1', Y)?.done).toBe(true);
    expect(server.get('u1', Z)?.remark).toBe('written while signed out');
    expect(d.store.getStatus().pending).toBe(0);
  });

  it('a different account signing in gets this browser\'s progress when the user chooses to merge', async () => {
    const server = new Server(), idb = new IDBFactory();
    const d = await device(server, 'u1', idb);
    d.store.toggleDone(X); d.store.markAllDirty(); await d.engine.syncNow(); d.engine.stop();
    const second = new d.SyncEngine(d.clientFor('u2'), 'u2', { realtime: false, windowEvents: false, pollMs: 0, debounceMs: 0 });
    d.store.markAllDirty(); await second.syncNow();
    expect(server.get('u2', X)?.done).toBe(true);
    expect(server.get('u1', X)?.done).toBe(true);               // the first account is untouched
    expect(d.store.getRec(X)?.done).toBe(true);                 // and the browser still has everything
  });

  it('data written by earlier versions (separate signed-out and account databases) is folded in once and left untouched', async () => {
    const server = new Server(), idb = new IDBFactory();
    (globalThis as any).indexedDB = idb;
    const { openDb } = await import('@/lib/local-db');
    const { newRec } = await import('@/lib/model');
    const anon = await openDb('anon'), acct = await openDb('u-u1');
    await anon.putMany([{ ...newRec(X), done: true, ts: { done: 100, starred: 0, remark: 0 }, dirty: { done: 1 } }]);
    await acct.putMany([{ ...newRec(Y), starred: true, ts: { done: 0, starred: 200, remark: 0 }, dirty: {} }]);
    anon.close(); acct.close();
    const d = await device(server, 'u1', idb);
    expect(d.store.getRec(X)?.done).toBe(true); expect(d.store.getRec(Y)?.starred).toBe(true);
    await d.store.whenSaved();
    const names = (await (idb as any).databases()).map((x: { name: string }) => x.name);
    expect(names).toEqual(expect.arrayContaining(['preppath-anon', 'preppath-u-u1', 'preppath-local']));   // nothing deleted
    const again = await device(server, 'u1', idb);              // a second start does not redo it
    expect(again.store.getRec(X)?.done).toBe(true);
  });

  it('devices that edit and sync in any order always converge to the same state', async () => {
    const server = new Server();
    const ds = [await device(server), await device(server), await device(server)];
    let seed = 20261204; const rnd = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32);
    const ids = ['p:a', 'p:b', 'p:c', 'p:d'];
    let t = Date.parse('2026-03-02T00:00:00Z');
    for (let step = 0; step < 90; step++) {
      t += 1000 + Math.floor(rnd() * 8000); vi.setSystemTime(t);
      const d = ds[Math.floor(rnd() * ds.length)], id = ids[Math.floor(rnd() * ids.length)], k = rnd();
      if (k < 0.3) d.store.toggleDone(id); else if (k < 0.5) d.store.toggleStar(id); else if (k < 0.75) d.store.setRemark(id, `r${step}`); else await d.engine.syncNow();
    }
    for (let round = 0; round < 3; round++) for (const d of ds) await d.engine.syncNow();
    expect(view(ds[1], ids)).toBe(view(ds[0], ids)); expect(view(ds[2], ids)).toBe(view(ds[0], ids));
    for (const id of ids) { const row = server.get('u1', id), r = ds[0].store.getRec(id); expect([row?.done ?? false, row?.starred ?? false, row?.remark ?? '']).toEqual([r?.done ?? false, r?.starred ?? false, r?.remark ?? '']); }
  });

  it('an edit made while the database is still opening is not lost', async () => {
    const server = new Server(), idb = new IDBFactory();
    vi.resetModules(); (globalThis as any).indexedDB = idb;
    const store = await import('@/lib/store');
    const opening = store.initStore();                          // not awaited: the user clicks very early
    store.toggleDone(X); store.setRemark(X, 'quick');
    await opening; await store.whenSaved();
    expect(store.getRec(X)).toMatchObject({ done: true, remark: 'quick' });
    const d = await device(server, 'u1', idb);                  // reload
    expect(d.store.getRec(X)).toMatchObject({ done: true, remark: 'quick' });
    expect(d.store.takeDirty()).toHaveLength(1);
  });

  it('a reload a few milliseconds after a click loses nothing, even if the database write never finished', async () => {
    const server = new Server();
    const a = await device(server, 'u1', new IDBFactory());
    a.store.toggleDone(X); a.store.setRemark(X, 'typed just before closing the tab');
    expect(mem.has('preppath:journal')).toBe(true);
    const b = await device(server, 'u1', new IDBFactory());     // new tab; the aborted write left the database empty
    expect(b.store.getRec(X)).toMatchObject({ done: true, remark: 'typed just before closing the tab' });
    await b.store.whenSaved();
    expect(mem.get('preppath:journal')).toBeUndefined();        // emptied once IndexedDB has it
  });

  it('bulk replace is applied as ordinary edits, so it syncs (including removals)', async () => {
    const server = new Server();
    const a = await device(server), b = await device(server);
    a.store.setDone([X, Y], true); await a.engine.syncNow(); await b.engine.syncNow();
    expect(b.store.getRec(Y)?.done).toBe(true);
    vi.setSystemTime(new Date('2026-03-01T10:30:00Z'));
    a.store.bulkApply([{ id: X, done: true }], 'replace');
    await a.engine.syncNow(); await b.engine.syncNow();
    expect(b.store.getRec(Y)?.done).toBe(false);
    expect(b.store.getRec(X)?.done).toBe(true);
  });
});
