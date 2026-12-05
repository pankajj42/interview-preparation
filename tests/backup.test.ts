import { describe, expect, it } from 'vitest';
import { MAX_BYTES, exportBackup, parseBackup, previewPlan } from '@/lib/backup';

const v2 = (items: unknown[], extra: Record<string, unknown> = {}) => JSON.stringify({ app: 'preppath', formatVersion: 2, items, ...extra });

describe('parseBackup', () => {
  it('round-trips an export', () => {
    const entries = [{ id: 'p:ctci:two-sum', done: true }, { id: 't:sd:01-whats-actually-being-graded', starred: true, remark: 'read again' }];
    const r = parseBackup(exportBackup(entries));
    expect(r.ok && r.plan.entries).toEqual(entries);
  });
  it('reads the earlier browser-only format', () => {
    const old = JSON.stringify({ app: 'interview-preparation', version: 1, data: { v: 1, done: { 'p:ctci:two-sum': 1 }, star: { 'p:dp:abc': 1 }, remark: { 'p:ctci:two-sum': 'hi' } } });
    const r = parseBackup(old);
    expect(r.ok).toBe(true);
    if (r.ok) { expect(r.plan.source).toBe('v1'); expect(r.plan.entries).toHaveLength(2); expect(r.plan.entries.find((e) => e.id === 'p:ctci:two-sum')).toMatchObject({ done: true, remark: 'hi' }); }
  });
  it.each([
    ['not json', '{oops'], ['an array', '[]'], ['a different app', JSON.stringify({ app: 'other', formatVersion: 2, items: [] })],
    ['a newer version', v2([], { formatVersion: 3 })], ['no progress', v2([])],
  ])('rejects %s', (_n, text) => { expect(parseBackup(text).ok).toBe(false); });
  it('rejects a file over the size limit', () => { const r = parseBackup('x'.repeat(MAX_BYTES + 1)); expect(r.ok).toBe(false); });
  it('skips malformed entries and counts them', () => {
    const r = parseBackup(v2([{ id: 'p:ctci:ok', done: true }, { id: 'bad id', done: true }, { id: 'p:other:x', done: true }, { id: 'p:ctci:y', done: 'yes' }, { id: 'p:ctci:z', remark: 'x'.repeat(100_001) }, 5]));
    expect(r.ok).toBe(true);
    if (r.ok) { expect(r.plan.entries.map((e) => e.id)).toEqual(['p:ctci:ok']); expect(r.plan.dropped.invalid).toBe(5); }
  });
  it('drops ids that are not in the catalog when it knows them', () => {
    const r = parseBackup(v2([{ id: 'p:ctci:known', done: true }, { id: 'p:ctci:ghost', done: true }]), new Set(['p:ctci:known']));
    expect(r.ok && r.plan.entries.map((e) => e.id)).toEqual(['p:ctci:known']);
    expect(r.ok && r.plan.dropped.unknown).toBe(1);
  });
  it('keeps the last of duplicate ids', () => {
    const r = parseBackup(v2([{ id: 'p:ctci:a', remark: 'first' }, { id: 'p:ctci:a', remark: 'second' }]));
    expect(r.ok && r.plan.entries).toEqual([{ id: 'p:ctci:a', remark: 'second' }]);
  });
});

describe('previewPlan', () => {
  const plan = { entries: [{ id: 'a', done: true, starred: true }, { id: 'b', remark: 'new' }], dropped: { invalid: 0, unknown: 0 }, source: 'v2' as const };
  const current = [{ id: 'a', done: true }, { id: 'c', done: true, starred: true, remark: 'x' }];
  it('merge only adds', () => {
    const p = previewPlan(plan, 'merge', current);
    expect(p.adds).toEqual({ done: 0, starred: 1, remark: 1 }); expect(p.removes).toEqual({ done: 0, starred: 0, remark: 0 });
  });
  it('replace also reports what will be removed', () => {
    const p = previewPlan(plan, 'replace', current);
    expect(p.removes).toEqual({ done: 1, starred: 1, remark: 1 });
  });
  it('flags remarks that differ', () => {
    const p = previewPlan({ ...plan, entries: [{ id: 'c', remark: 'changed' }] }, 'merge', current);
    expect(p.changes).toBe(1);
  });
});
