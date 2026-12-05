import { useCallback, useSyncExternalStore } from 'react';
import { openDb, type Db } from './local-db';

/* Per-device preferences (not synced): dismissed banners, onboarding, last reading position. Stored in their own small database
   so they survive sign-in and sign-out. */
export interface LastPos { path: string; title: string; anchor: string; at: number }
export interface PrefMap { hideSyncBanner: boolean; onboarded: boolean; lastPos: LastPos | null }
const DEFAULTS: PrefMap = { hideSyncBanner: false, onboarded: false, lastPos: null };
let values: PrefMap = { ...DEFAULTS };
let db: Promise<Db> | null = null;
let loaded = false;
const subs = new Set<() => void>();
const emit = () => subs.forEach((f) => f());

export function initPrefs() {
  if (db) return db;
  db = openDb('device');
  db.then(async (d) => {
    const next = { ...DEFAULTS } as Record<string, unknown>;
    for (const k of Object.keys(DEFAULTS)) { const v = await d.getMeta(k); if (v !== undefined) next[k] = v; }
    values = next as unknown as PrefMap; loaded = true; emit();
  }).catch(() => { loaded = true; emit(); });
  return db;
}
export function setPref<K extends keyof PrefMap>(key: K, value: PrefMap[K]) {
  values = { ...values, [key]: value }; emit();
  void initPrefs().then((d) => d.setMeta(key, value)).catch(() => {});
}
export function usePref<K extends keyof PrefMap>(key: K): readonly [PrefMap[K], (v: PrefMap[K]) => void, boolean] {
  const sub = useCallback((cb: () => void) => { subs.add(cb); return () => { subs.delete(cb); }; }, []);
  const v = useSyncExternalStore(sub, () => values[key], () => DEFAULTS[key]);
  const ready = useSyncExternalStore(sub, () => loaded, () => false);
  const set = useCallback((x: PrefMap[K]) => setPref(key, x), [key]);
  return [v, set, ready] as const;
}
