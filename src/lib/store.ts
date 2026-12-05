import { useCallback, useSyncExternalStore } from 'react';
import { FIELDS, newRec, type Conflict, type Field, type ItemRec, type Persisted, type RemoteRow } from './model';
import { observe, tick, clock } from './hlc';
import { claimInto, mergeRemote } from './merge';
import { legacyScopes, openDb, type Db } from './local-db';

/* LOCAL-FIRST store. Every tick, star and remark is applied in memory at once, written to IndexedDB on the device, and (when you are
   signed in) sent to Supabase in the background by sync.ts. Hooks read from memory; the UI never waits for a network.
   ids: problems "p:<section>:…", topics "t:<section>:…" (see catalog.ts). */
export type { Persisted, Conflict };
export interface ResetOptions { done: boolean; star: boolean; remark: boolean }
export interface SyncStatus {
  ready: boolean;                 // device storage loaded
  persistent: boolean;            // false = memory only (IndexedDB unavailable)
  sync: 'off' | 'idle' | 'syncing' | 'error' | 'offline';
  pending: number;                // changed fields not yet confirmed by the server
  lastSyncedAt: number | null;
  lastPullAt: number | null;
  error: string | null;
  retryAt: number | null;
  realtime: 'off' | 'connecting' | 'on';
  conflicts: Conflict[];          // edits that lost to a newer edit elsewhere (recoverable)
  log: string[];                  // recent sync events, newest last (shown in Account & sync)
}
export interface DirtyEntry { id: string; fields: Partial<Record<Field, { v: boolean | string; ts: number }>> }
export interface BackupEntry { id: string; done?: boolean; starred?: boolean; remark?: string }

const EMPTY: Persisted = { v: 1, done: {}, star: {}, remark: {} };
let state: Persisted = EMPTY;
let items = new Map<string, ItemRec>();
let db: Db | null = null;
let onDirty: (() => void) | null = null;
let queue: Promise<unknown> = Promise.resolve();
let opening = 0;
let loading = false;                      // a database is being opened: edits made now are folded in afterwards
let early = new Map<string, ItemRec>();
let status: SyncStatus = { ready: false, persistent: false, sync: 'off', pending: 0, lastSyncedAt: null, lastPullAt: null, error: null, retryAt: null, realtime: 'off', conflicts: [], log: [] };
const subs = new Set<() => void>();
const emit = () => subs.forEach((f) => f());
const subscribe = (cb: () => void) => { subs.add(cb); return () => { subs.delete(cb); }; };
const snap = <T,>(fn: (s: Persisted) => T) => () => fn(state);

/* Write-ahead journal: IndexedDB writes are asynchronous, and a reload or closed tab a few milliseconds after a click can abort one that is
   still in flight. So every change is also written synchronously to a tiny journal (localStorage), replayed at the next start and removed
   as soon as IndexedDB confirms. It is normally empty. */
const JKEY = 'preppath:journal';
const readJournal = (): Record<string, ItemRec> => { try { return JSON.parse(localStorage.getItem(JKEY) ?? '{}'); } catch { return {}; } };
const writeJournal = (j: Record<string, ItemRec>) => { try { if (Object.keys(j).length) localStorage.setItem(JKEY, JSON.stringify(j)); else localStorage.removeItem(JKEY); } catch { /* storage full or unavailable: IndexedDB alone still works */ } };
const sameTs = (a: ItemRec, b: ItemRec) => a.ts.done === b.ts.done && a.ts.starred === b.ts.starred && a.ts.remark === b.ts.remark;

const countDirty = () => { let n = 0; for (const r of items.values()) n += Object.keys(r.dirty).length; return n; };
function persist(recs: ItemRec[]) {
  const j = readJournal();
  for (const r of recs) j[r.id] = r;
  writeJournal(j);                                           // synchronous: survives an immediate reload
  const d = db; if (!d) return;
  queue = queue.then(async () => {
    await d.putMany(recs); await d.setMeta('clock', clock());
    const left = readJournal();
    for (const r of recs) if (left[r.id] && sameTs(left[r.id], r)) delete left[r.id];
    writeJournal(left);
  }).catch((e) => { status = { ...status, error: `Could not save on this device: ${e?.message ?? e}` }; emit(); });
}
function rebuild() {
  const done: Record<string, 1> = {}, star: Record<string, 1> = {}, remark: Record<string, string> = {};
  for (const r of items.values()) { if (r.done) done[r.id] = 1; if (r.starred) star[r.id] = 1; if (r.remark.trim()) remark[r.id] = r.remark; }
  state = { v: 1, done, star, remark };
}

/* ---------- lifecycle ---------- */
/* ONE local dataset per browser. Signing in, signing out and switching accounts never replace or delete it: signing in merges the
   account's data into it (and sends what the account lacks), signing out simply stops syncing. */
let initPromise: Promise<void> | null = null;
export const initStore = (): Promise<void> => (initPromise ??= load());

async function load() {
  loading = true;
  const next = await openDb('local');
  db = next;
  items = new Map((await next.all()).map((r) => [r.id, r]));
  const pending: ItemRec[] = [...early.values()];            // a very quick first click, made while this was still opening
  for (const r of pending) items.set(r.id, claimInto(items.get(r.id), r));
  for (const r of Object.values(readJournal())) { items.set(r.id, claimInto(items.get(r.id), r)); pending.push(r); }   // changes a previous page did not finish saving
  // data kept by earlier versions (separate signed-out and per-account databases and journals): folded in once, originals left untouched
  let legacyDone = true;
  if (!(await next.getMeta('legacyMerged'))) {
    legacyDone = false;
    for (const scope of await legacyScopes()) {
      try { const d = await openDb(scope); for (const r of await d.all()) { items.set(r.id, claimInto(items.get(r.id), r)); pending.push(r); } d.close(); } catch { /* unreadable: skip */ }
    }
    try { for (let i = 0; i < localStorage.length; i++) { const k = localStorage.key(i); if (k && k.startsWith('preppath:journal:')) for (const r of Object.values(JSON.parse(localStorage.getItem(k) ?? '{}') as Record<string, ItemRec>)) { items.set(r.id, claimInto(items.get(r.id), r)); pending.push(r); } } } catch { /* ignore */ }
  }
  early = new Map(); loading = false;
  const ids = [...new Set(pending.map((r) => r.id))];
  if (ids.length) persist(ids.map((id) => items.get(id)!));
  if (!legacyDone) queue = queue.then(() => next.setMeta('legacyMerged', true)).catch(() => {});
  rebuild();
  const c = await next.getMeta<number>('clock'); if (c) observe(c);
  const conflicts = (await next.getMeta<Conflict[]>('conflicts')) ?? [];
  status = { ...status, ready: true, persistent: next.persistent, conflicts, pending: countDirty() };
  emit();
}
export const getMeta = <T,>(k: string) => db?.getMeta<T>(k) ?? Promise.resolve(undefined);
export const setMeta = (k: string, v: unknown) => db?.setMeta(k, v) ?? Promise.resolve();
export const getStatus = () => status;
/** Resolves when everything written so far has reached IndexedDB. */
export const whenSaved = () => queue.then(() => undefined);
export function setSyncHooks(h: { onDirty: (() => void) | null }) { onDirty = h.onDirty; }
export function setStatus(p: Partial<SyncStatus>) { status = { ...status, ...p }; emit(); }
export function logEvent(msg: string) {
  const t = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
  status = { ...status, log: [...status.log, `${t}  ${msg}`].slice(-40) }; emit();
}

/* ---------- hooks ---------- */
export const useDone = (id: string) => useSyncExternalStore(subscribe, snap((s) => s.done[id] === 1), () => false);
export const useStar = (id: string) => useSyncExternalStore(subscribe, snap((s) => s.star[id] === 1), () => false);
export const useRemark = (id: string) => useSyncExternalStore(subscribe, snap((s) => s.remark[id] ?? ''), () => '');
export const useStarMap = () => useSyncExternalStore(subscribe, snap((s) => s.star), () => EMPTY.star);
export const useDoneMap = () => useSyncExternalStore(subscribe, snap((s) => s.done), () => EMPTY.done);
export const useAll = () => useSyncExternalStore(subscribe, snap((s) => s), () => EMPTY);
export const useSyncStatus = () => useSyncExternalStore(subscribe, () => status, () => status);
export const useStoreReady = () => useSyncExternalStore(subscribe, () => status.ready, () => false);
export function useCount(ids: readonly string[], kind: 'done' | 'star'): number {
  const get = useCallback(() => { const m = state[kind]; let n = 0; for (const id of ids) if (m[id] === 1) n++; return n; }, [ids, kind]);
  return useSyncExternalStore(subscribe, get, () => 0);
}
export function useCountPrefix(prefix: string, kind: 'done' | 'star'): number {
  const get = useCallback(() => { let n = 0; for (const id in state[kind]) if (id.startsWith(prefix)) n++; return n; }, [prefix, kind]);
  return useSyncExternalStore(subscribe, get, () => 0);
}

/* ---------- local edits ---------- */
type Setter = (id: string, f: Field, v: boolean | string) => void;
type Maps = { done?: Persisted['done']; star?: Persisted['star']; remark?: Persisted['remark'] };
function mapUpdate(maps: Maps, id: string, f: Field, v: boolean | string) {
  if (f === 'done') { const m = (maps.done ??= { ...state.done }); if (v) m[id] = 1; else delete m[id]; }
  else if (f === 'starred') { const m = (maps.star ??= { ...state.star }); if (v) m[id] = 1; else delete m[id]; }
  else { const m = (maps.remark ??= { ...state.remark }); if (typeof v === 'string' && v.trim()) m[id] = v; else delete m[id]; }
}
function commit(touched: Map<string, ItemRec>, maps: Maps, dirtyChanged: boolean) {
  for (const [id, rec] of touched) { items.set(id, rec); if (loading) early.set(id, rec); }
  state = { v: 1, done: maps.done ?? state.done, star: maps.star ?? state.star, remark: maps.remark ?? state.remark };
  persist([...touched.values()]);
  status = { ...status, pending: countDirty() };
  emit();
  if (dirtyChanged) { onDirty?.(); if (typeof navigator !== 'undefined') void navigator.storage?.persist?.(); }
}
export function transact(fn: (set: Setter) => void) {
  const maps: Maps = {}, touched = new Map<string, ItemRec>();
  const ts = tick();
  fn((id, f, v) => {
    const cur = touched.get(id) ?? items.get(id) ?? newRec(id);
    if (cur[f] === v) return;
    const rec = touched.get(id) ?? { ...cur, ts: { ...cur.ts }, dirty: { ...cur.dirty } };
    (rec[f] as boolean | string) = v; rec.ts[f] = ts; rec.dirty[f] = 1;
    touched.set(id, rec); mapUpdate(maps, id, f, v);
  });
  if (touched.size) commit(touched, maps, true);
}
export const toggleDone = (id: string) => transact((set) => set(id, 'done', !items.get(id)?.done));
export const toggleStar = (id: string) => transact((set) => set(id, 'starred', !items.get(id)?.starred));
export function setDone(ids: readonly string[], value: boolean) { transact((set) => { for (const id of new Set(ids)) set(id, 'done', value); }); }
export function setRemark(id: string, text: string) { transact((set) => set(id, 'remark', text.trim() === '' ? '' : text)); }
export function resetWhere(match: (id: string) => boolean, o: ResetOptions) {
  transact((set) => { for (const [id, r] of items) if (match(id)) { if (o.done && r.done) set(id, 'done', false); if (o.star && r.starred) set(id, 'starred', false); if (o.remark && r.remark) set(id, 'remark', ''); } });
}
export const resetIds = (ids: readonly string[], o: ResetOptions) => { const s = new Set(ids); resetWhere((id) => s.has(id), o); };
export const resetPrefixes = (prefixes: readonly string[], o: ResetOptions) => resetWhere((id) => prefixes.some((p) => id.startsWith(p)), o);

/** Everything that currently has a value (used for backups and undo snapshots). */
export function snapshotItems(): BackupEntry[] {
  const out: BackupEntry[] = [];
  for (const r of items.values()) if (r.done || r.starred || r.remark.trim()) out.push({ id: r.id, ...(r.done ? { done: true } : {}), ...(r.starred ? { starred: true } : {}), ...(r.remark.trim() ? { remark: r.remark } : {}) });
  return out;
}
/** Apply a validated backup. merge only adds; replace makes the device match the backup exactly. */
export function bulkApply(entries: BackupEntry[], mode: 'merge' | 'replace') {
  transact((set) => {
    if (mode === 'replace') {
      const keep = new Set(entries.map((e) => e.id));
      for (const [id, r] of items) if (!keep.has(id)) { if (r.done) set(id, 'done', false); if (r.starred) set(id, 'starred', false); if (r.remark) set(id, 'remark', ''); }
      for (const e of entries) { set(e.id, 'done', !!e.done); set(e.id, 'starred', !!e.starred); set(e.id, 'remark', e.remark ?? ''); }
    } else {
      for (const e of entries) { if (e.done) set(e.id, 'done', true); if (e.starred) set(e.id, 'starred', true); if (e.remark) set(e.id, 'remark', e.remark); }
    }
  });
}

/* ---------- sync support (used by sync.ts) ---------- */
export function takeDirty(): DirtyEntry[] {
  const out: DirtyEntry[] = [];
  for (const r of items.values()) {
    const fields: DirtyEntry['fields'] = {};
    for (const f of FIELDS) if (r.dirty[f]) fields[f] = { v: r[f], ts: r.ts[f] };
    if (Object.keys(fields).length) out.push({ id: r.id, fields });
  }
  return out;
}
/** The server confirmed these values. A field stays dirty if it was edited again while the request was in flight. */
export function ackSent(sent: DirtyEntry[]) {
  const touched = new Map<string, ItemRec>();
  for (const s of sent) {
    const cur = items.get(s.id); if (!cur) continue;
    const rec = touched.get(s.id) ?? { ...cur, ts: { ...cur.ts }, dirty: { ...cur.dirty } };
    for (const f of FIELDS) if (s.fields[f] && rec.ts[f] === s.fields[f]!.ts) delete rec.dirty[f];
    touched.set(s.id, rec);
  }
  if (touched.size) commit(touched, {}, false);
}
export function applyRemoteRows(rows: RemoteRow[]): { changed: number; conflicts: number; healed: number } {
  const maps: Maps = {}, touched = new Map<string, ItemRec>(), found: Conflict[] = [];
  let changed = 0, healed = 0;
  for (const row of rows) {
    const m = mergeRemote(touched.get(row.item_id) ?? items.get(row.item_id), row);
    touched.set(row.item_id, m.rec);
    if (m.changed) { changed++; mapUpdate(maps, row.item_id, 'done', m.rec.done); mapUpdate(maps, row.item_id, 'starred', m.rec.starred); mapUpdate(maps, row.item_id, 'remark', m.rec.remark); }
    if (m.healed) healed++;
    found.push(...m.conflicts);
  }
  if (found.length) { status = { ...status, conflicts: [...found, ...status.conflicts].slice(0, 50) }; void setMeta('conflicts', status.conflicts); }
  if (touched.size) commit(touched, maps, healed > 0);
  return { changed, conflicts: found.length, healed };
}
/** Queue every field that has ever been set for sending. Used when this browser first syncs with an account (or a different one):
 *  the server keeps whichever side has the newer timestamp, so nothing newer there is overwritten. */
export function markAllDirty(): number {
  const touched = new Map<string, ItemRec>();
  for (const r of items.values()) {
    const rec: ItemRec = { ...r, ts: { ...r.ts }, dirty: { ...r.dirty } };
    let any = false;
    for (const f of FIELDS) if (rec.ts[f] > 0) { rec.dirty[f] = 1; any = true; }
    if (any) touched.set(r.id, rec);
  }
  if (touched.size) commit(touched, {}, true);
  return touched.size;
}
export const hasData = () => { for (const r of items.values()) if (r.done || r.starred || r.remark.trim()) return true; return false; };
export function dismissConflict(index: number) { status = { ...status, conflicts: status.conflicts.filter((_, i) => i !== index) }; void setMeta('conflicts', status.conflicts); emit(); }
export function restoreConflict(index: number) {
  const c = status.conflicts[index]; if (!c) return;
  if (c.field === 'remark') setRemark(c.id, String(c.lost)); else if (c.field === 'done') setDone([c.id], !!c.lost); else transact((set) => set(c.id, 'starred', !!c.lost));
  dismissConflict(index);
}
export const getRec = (id: string) => items.get(id);
export const allRecs = () => [...items.values()];
