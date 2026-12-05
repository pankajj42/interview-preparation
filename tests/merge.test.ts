import { describe, expect, it } from 'vitest';
import { claimInto, mergeRemote } from '@/lib/merge';
import { newRec, type ItemRec, type RemoteRow } from '@/lib/model';
import { clock, observe, tick } from '@/lib/hlc';

const row = (o: Partial<RemoteRow> = {}): RemoteRow => ({ item_id: 'p:ctci:two-sum', done: false, starred: false, remark: '', done_ts: 0, starred_ts: 0, remark_ts: 0, updated_at: '2026-01-01T00:00:00Z', ...o });
const rec = (o: Partial<ItemRec> = {}): ItemRec => ({ ...newRec('p:ctci:two-sum'), ...o });

describe('mergeRemote (per-field last-writer-wins)', () => {
  it('takes a newer remote value', () => {
    const m = mergeRemote(rec({ done: false, ts: { done: 10, starred: 0, remark: 0 } }), row({ done: true, done_ts: 20 }));
    expect(m.rec.done).toBe(true); expect(m.rec.ts.done).toBe(20); expect(m.changed).toBe(true); expect(m.conflicts).toEqual([]);
  });
  it('keeps a newer local value and leaves it dirty', () => {
    const m = mergeRemote(rec({ done: true, ts: { done: 30, starred: 0, remark: 0 }, dirty: { done: 1 } }), row({ done: false, done_ts: 20 }));
    expect(m.rec.done).toBe(true); expect(m.rec.dirty.done).toBe(1); expect(m.changed).toBe(false);
  });
  it('merges different fields from different devices', () => {
    const m = mergeRemote(rec({ done: true, ts: { done: 10, starred: 0, remark: 0 }, dirty: { done: 1 } }), row({ remark: 'from phone', remark_ts: 15 }));
    expect(m.rec.done).toBe(true); expect(m.rec.remark).toBe('from phone'); expect(m.rec.dirty.done).toBe(1); expect(m.rec.dirty.remark).toBeUndefined();
  });
  it('records a conflict when a newer remote edit replaces an unsent different local edit', () => {
    const m = mergeRemote(rec({ remark: 'mine', ts: { done: 0, starred: 0, remark: 10 }, dirty: { remark: 1 } }), row({ remark: 'theirs', remark_ts: 20 }));
    expect(m.rec.remark).toBe('theirs'); expect(m.conflicts).toHaveLength(1); expect(m.conflicts[0]).toMatchObject({ field: 'remark', lost: 'mine', kept: 'theirs' });
  });
  it('does not call identical values a conflict', () => {
    const m = mergeRemote(rec({ remark: 'same', ts: { done: 0, starred: 0, remark: 10 }, dirty: { remark: 1 } }), row({ remark: 'same', remark_ts: 20 }));
    expect(m.conflicts).toEqual([]);
  });
  it('re-sends a local value that is newer than the server and not marked dirty', () => {
    const m = mergeRemote(rec({ starred: true, ts: { done: 0, starred: 50, remark: 0 } }), row({ starred: false, starred_ts: 5 }));
    expect(m.healed).toBe(true); expect(m.rec.dirty.starred).toBe(1);
  });
  it('ignores fields the server never set, and does not mutate its input', () => {
    const before = rec({ done: true, ts: { done: 5, starred: 0, remark: 0 } });
    const copy = JSON.stringify(before);
    const m = mergeRemote(before, row());
    expect(m.rec.done).toBe(true); expect(JSON.stringify(before)).toBe(copy);
  });
  it('creates a record for an unknown id', () => {
    const m = mergeRemote(undefined, row({ item_id: 'p:dp:x', done: true, done_ts: 7 }));
    expect(m.rec.id).toBe('p:dp:x'); expect(m.rec.done).toBe(true);
  });
});

describe('claimInto (signed-out data folded into an account)', () => {
  it('newer anonymous fields win and are queued to send', () => {
    const acct = rec({ done: true, ts: { done: 10, starred: 0, remark: 0 } });
    const anon = rec({ done: false, starred: true, ts: { done: 20, starred: 20, remark: 0 }, dirty: { done: 1, starred: 1 } });
    const r = claimInto(acct, anon);
    expect(r.done).toBe(false); expect(r.starred).toBe(true); expect(r.dirty).toEqual({ done: 1, starred: 1 });
  });
  it('older anonymous fields lose', () => {
    const r = claimInto(rec({ remark: 'account', ts: { done: 0, starred: 0, remark: 90 } }), rec({ remark: 'old', ts: { done: 0, starred: 0, remark: 10 } }));
    expect(r.remark).toBe('account'); expect(r.dirty.remark).toBeUndefined();
  });
});

describe('hybrid logical clock', () => {
  it('is strictly increasing even within one millisecond', () => { const a = tick(), b = tick(), c = tick(); expect(b).toBeGreaterThan(a); expect(c).toBeGreaterThan(b); });
  it('moves forward when it sees a later remote timestamp', () => { const far = Date.now() + 10 * 60_000; observe(far); expect(tick()).toBeGreaterThan(far); expect(clock()).toBeGreaterThan(far); });
});
