import { describe, expect, it } from 'vitest';
import { NO_FILTERS, runSearch, tokenize, type SearchItem } from '@/lib/search';

const it_ = (id: string, t: string, s: SearchItem['s'], extra: Partial<SearchItem> = {}): SearchItem => ({ id, k: 'p', s, t, w: `${s} › list`, h: `/x#${id}`, ...extra });
const items: SearchItem[] = [
  it_('p:ctci:two-sum', 'Two Sum', 'ctci', { d: 'E', g: 'Array, Hash Table' }),
  it_('p:ctci:three-sum', 'Three Sum', 'ctci', { d: 'M', g: 'Array, Two Pointers' }),
  it_('p:striver:2sum', 'Two Sum › Variant', 'striver'),
  it_('p:dp:lis', 'Longest Increasing Subsequence', 'dp', { d: 'M', g: 'Classic' }),
  { ...it_('t:sd:rate', 'Design a Rate Limiter', 'sd'), k: 't' },
  it_('p:ctci:sum-of-two', 'Sum Of Two Arrays', 'ctci'),
];
const ctx = { done: { 'p:ctci:two-sum': 1 as const }, star: { 'p:dp:lis': 1 as const }, remark: { 'p:ctci:three-sum': 'use sorting then two pointers' } };
const ids = (r: ReturnType<typeof runSearch>) => r.groups.flatMap((g) => g.hits.map((h) => h.item.id));

describe('runSearch', () => {
  it('returns nothing for an empty query', () => { expect(runSearch(items, '  ', NO_FILTERS, ctx).total).toBe(0); });
  it('ranks the exact title first within a track', () => {
    const g = runSearch(items, 'two sum', NO_FILTERS, ctx).groups.find((x) => x.section === 'ctci')!;
    expect(g.hits[0].item.id).toBe('p:ctci:two-sum');
    expect(g.hits.map((h) => h.item.id).indexOf('p:ctci:sum-of-two')).toBeGreaterThan(0);
  });
  it('needs every word to match somewhere', () => { expect(ids(runSearch(items, 'two nonsense', NO_FILTERS, ctx))).toEqual([]); });
  it('matches tags and the where-path with lower weight', () => { expect(ids(runSearch(items, 'hash table', NO_FILTERS, ctx))).toEqual(['p:ctci:two-sum']); });
  it('groups results by track in a fixed order', () => { expect(runSearch(items, 'sum', NO_FILTERS, ctx).groups.map((g) => g.section)).toEqual(['striver', 'ctci']); });
  it('filters by track, kind, status and difficulty', () => {
    expect(ids(runSearch(items, 'sum', { ...NO_FILTERS, sections: ['striver'] }, ctx))).toEqual(['p:striver:2sum']);
    expect(ids(runSearch(items, 'design', { ...NO_FILTERS, kind: 'p' }, ctx))).toEqual([]);
    expect(ids(runSearch(items, 'sum', { ...NO_FILTERS, status: 'done' }, ctx))).toEqual(['p:ctci:two-sum']);
    expect(ids(runSearch(items, 'sum', { ...NO_FILTERS, status: 'todo' }, ctx))).not.toContain('p:ctci:two-sum');
    expect(ids(runSearch(items, 'longest', { ...NO_FILTERS, status: 'starred' }, ctx))).toEqual(['p:dp:lis']);
    expect(ids(runSearch(items, 'sum', { ...NO_FILTERS, difficulty: 'M' }, ctx))).toEqual(['p:ctci:three-sum']);
  });
  it('finds items by the text of your own remark, and says so', () => {
    const r = runSearch(items, 'sorting', NO_FILTERS, ctx, { remarks: true });
    expect(ids(r)).toEqual(['p:ctci:three-sum']); expect(r.groups[0].hits[0].via).toBe('remark'); expect(r.groups[0].hits[0].snippet).toContain('sorting');
    expect(runSearch(items, 'sorting', NO_FILTERS, ctx, { remarks: false }).total).toBe(0);
  });
  it('limits hits per group but reports the total', () => {
    const many = Array.from({ length: 30 }, (_, i) => it_(`p:ctci:graph-${i}`, `Graph ${i}`, 'ctci'));
    const g = runSearch(many, 'graph', NO_FILTERS, ctx, { perGroup: 5 }).groups[0];
    expect(g.hits).toHaveLength(5); expect(g.total).toBe(30);
  });
  it('ignores accents and case', () => { expect(tokenize('Café  SUM+1')).toEqual(['cafe', 'sum+1']); });
});
