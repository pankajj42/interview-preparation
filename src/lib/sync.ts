import type { RealtimeChannel, SupabaseClient } from '@supabase/supabase-js';
import type { RemoteRow } from './model';
import { ackSent, applyRemoteRows, getMeta, logEvent, setMeta, setStatus, setSyncHooks, takeDirty, type DirtyEntry } from './store';

/* Background sync between the on-device store and Supabase. The device is the source of truth for what you just did: edits are
   already saved locally, this only ships them (debounced, in chunks, retried with backoff) and merges what other devices did.
   Conflicts are settled per field by timestamp (see merge.ts and the upsert_progress SQL function). */
const COLS = 'item_id,done,starred,remark,done_ts,starred_ts,remark_ts,updated_at';
const CHUNK = 300, PAGE = 1000;
export interface SyncOptions { debounceMs?: number; realtime?: boolean; windowEvents?: boolean; pollMs?: number }
const MIGRATION_HINT = 'The database setup has not been completed: run supabase/migrations/20261201000000_preppath_schema.sql in the Supabase SQL editor (README, "Cloud setup").';

function payload(e: DirtyEntry) {
  const o: Record<string, unknown> = { item_id: e.id };
  for (const f of ['done', 'starred', 'remark'] as const) { const x = e.fields[f]; if (x) { o[f] = x.v; o[`${f}_ts`] = x.ts; } }
  return o;
}

export class SyncEngine {
  private timer: ReturnType<typeof setTimeout> | null = null;
  private retry: ReturnType<typeof setTimeout> | null = null;
  private poll: ReturnType<typeof setInterval> | null = null;
  private channel: RealtimeChannel | null = null;
  private failures = 0; private running = false; private rerun: null | 'push' | 'full' = null; private stopped = false; private lastSeen = '';
  private o: Required<SyncOptions>;
  private cleanup: (() => void)[] = [];
  constructor(private sb: SupabaseClient, readonly userId: string, opts: SyncOptions = {}) {
    this.o = { debounceMs: 600, realtime: true, windowEvents: true, pollMs: 5 * 60_000, ...opts };
  }

  async start() {
    this.lastSeen = (await getMeta<string>(`lastSeen:${this.userId}`)) ?? '';   // each account has its own cursor
    logEvent(this.lastSeen ? 'Sync started (checking for changes since last time)' : 'Sync started (first sync with this account)');
    setSyncHooks({ onDirty: () => this.schedule() });
    setStatus({ sync: 'syncing', error: null });
    await this.cycle('full');
    if (this.stopped) return;
    if (this.o.realtime) this.listen();
    if (this.o.windowEvents && typeof window !== 'undefined') {
      const wake = () => { if (document.visibilityState !== 'hidden') void this.cycle('full'); };
      const offline = () => setStatus({ sync: 'offline' });
      window.addEventListener('online', wake); window.addEventListener('offline', offline); window.addEventListener('focus', wake); document.addEventListener('visibilitychange', wake);
      this.cleanup.push(() => { window.removeEventListener('online', wake); window.removeEventListener('offline', offline); window.removeEventListener('focus', wake); document.removeEventListener('visibilitychange', wake); });
    }
    if (this.o.pollMs > 0) this.poll = setInterval(() => void this.cycle('full'), this.o.pollMs);
  }
  stop() {
    this.stopped = true;
    if (this.timer) clearTimeout(this.timer); if (this.retry) clearTimeout(this.retry); if (this.poll) clearInterval(this.poll);
    this.cleanup.forEach((f) => f()); this.cleanup = [];
    if (this.channel) void this.sb.removeChannel(this.channel);
    setSyncHooks({ onDirty: null });
    setStatus({ sync: 'off', realtime: 'off', retryAt: null });
  }
  private schedule() { if (this.stopped) return; if (this.timer) clearTimeout(this.timer); this.timer = setTimeout(() => void this.cycle('push'), this.o.debounceMs); }

  /** Run one sync round. Never runs twice at once; a request that arrives mid-round is replayed afterwards. */
  async cycle(kind: 'push' | 'full') {
    if (this.stopped) return;
    if (this.running) { this.rerun = kind === 'full' || this.rerun === 'full' ? 'full' : 'push'; return; }
    this.running = true;
    try {
      setStatus({ sync: 'syncing' });
      if (kind === 'full') await this.pull();
      await this.push();
      this.failures = 0;
      if (this.retry) { clearTimeout(this.retry); this.retry = null; }
      setStatus({ sync: 'idle', error: null, retryAt: null, lastSyncedAt: Date.now() });
    } catch (e) { this.fail(e); }
    finally {
      this.running = false;
      const next = this.rerun; this.rerun = null;
      if (next && !this.stopped) void this.cycle(next);
    }
  }
  private fail(e: unknown) {
    const err = e as { message?: string; code?: string };
    const migration = err?.code === 'PGRST202' || err?.code === '42703' || /upsert_progress|_ts\b/.test(err?.message ?? '');
    const offline = typeof navigator !== 'undefined' && navigator.onLine === false;
    this.failures++;
    const delay = migration ? 60_000 : Math.min(30_000, 1000 * 2 ** Math.min(this.failures, 5));
    const msg = migration ? MIGRATION_HINT : (err?.message ?? 'Sync failed');
    logEvent(`${offline ? 'Offline' : 'Error'}: ${msg}`);
    setStatus({ sync: offline ? 'offline' : 'error', error: msg, retryAt: Date.now() + delay });
    if (this.retry) clearTimeout(this.retry);
    this.retry = setTimeout(() => void this.cycle('full'), delay);
  }

  private async pull() {
    let from = 0, newest = this.lastSeen, fetched = 0;
    for (;;) {
      let q = this.sb.from('user_progress').select(COLS).order('updated_at', { ascending: true }).order('item_id', { ascending: true }).range(from, from + PAGE - 1);
      if (this.lastSeen) q = q.gte('updated_at', this.lastSeen);
      const { data, error } = await q;
      if (error) throw error;
      const rows = (data ?? []) as RemoteRow[];
      if (rows.length) { fetched += rows.length; applyRemoteRows(rows); for (const r of rows) if (r.updated_at > newest) newest = r.updated_at; }
      if (rows.length < PAGE) break;
      from += PAGE;
    }
    if (newest !== this.lastSeen) { this.lastSeen = newest; await setMeta(`lastSeen:${this.userId}`, newest); }
    setStatus({ lastPullAt: Date.now() });
    if (fetched) logEvent(`Received ${fetched} item${fetched === 1 ? '' : 's'} from your account`);
  }
  private async push() {
    for (let round = 0; round < 6; round++) {
      const entries = takeDirty();
      if (!entries.length) return;
      for (let i = 0; i < entries.length; i += CHUNK) {
        const chunk = entries.slice(i, i + CHUNK);
        const { error } = await this.sb.rpc('upsert_progress', { items: chunk.map(payload) });
        if (error) throw error;
        ackSent(chunk);
        logEvent(`Sent ${chunk.length} item${chunk.length === 1 ? '' : 's'} to your account`);
      }
    }
  }
  private listen() {
    this.channel = this.sb.channel(`progress-${this.userId}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'user_progress', filter: `user_id=eq.${this.userId}` }, (p) => {
        const row = p.new as RemoteRow | undefined;
        if (row && row.item_id) applyRemoteRows([row]);
      })
      .subscribe((s) => { if (!this.stopped) setStatus({ realtime: s === 'SUBSCRIBED' ? 'on' : s === 'CLOSED' ? 'off' : 'connecting' }); });
  }

  /** Send what is pending right now (used before sign-out). Resolves after at most timeoutMs. */
  async flushNow(timeoutMs = 4000) { await Promise.race([this.cycle('push').then(() => new Promise<void>((r) => setTimeout(r, 0))), new Promise((r) => setTimeout(r, timeoutMs))]); }
  syncNow() { return this.cycle('full'); }
  retryNow() { if (this.retry) clearTimeout(this.retry); this.failures = 0; return this.cycle('full'); }
}
