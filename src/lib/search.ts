import type { SearchItem, SectionId } from './types';
export type { SearchItem };

/* Global search: the index is a static JSON file fetched the first time it is needed, then kept in memory.
   Everything below is pure, so it is unit-tested without a browser. */
let cache: SearchItem[] | null = null;
let inflight: Promise<SearchItem[]> | null = null;
export const peekIndex = () => cache;
export function loadIndex(url = '/search-index.json'): Promise<SearchItem[]> {
  if (cache) return Promise.resolve(cache);
  inflight ??= fetch(url).then((r) => { if (!r.ok) throw new Error(`search index ${r.status}`); return r.json() as Promise<SearchItem[]>; })
    .then((d) => (cache = d)).finally(() => { inflight = null; });
  return inflight;
}

export const SECTIONS: { id: SectionId; label: string }[] = [
  { id: 'striver', label: 'Striver' }, { id: 'dp', label: 'Ultimate DP' }, { id: 'sd', label: 'System Design' }, { id: 'ctci', label: 'Crack the Coding Interview' },
];
export type StatusFilter = 'all' | 'todo' | 'done' | 'starred';
export interface Filters { sections: SectionId[]; kind: 'all' | 'p' | 't'; status: StatusFilter; difficulty: 'all' | 'E' | 'M' | 'H' }
export const NO_FILTERS: Filters = { sections: [], kind: 'all', status: 'all', difficulty: 'all' };
export interface Ctx { done: Record<string, 1>; star: Record<string, 1>; remark: Record<string, string> }
export interface Hit { item: SearchItem; score: number; via: 'title' | 'remark'; snippet?: string }
export interface Group { section: SectionId; label: string; hits: Hit[]; total: number }

const strip = (s: string) => s.toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '');
export const tokenize = (q: string) => strip(q).split(/[^a-z0-9+#]+/).filter(Boolean);

interface Prepared { t: string; w: string; g: string }
const prepCache = new WeakMap<SearchItem[], { prep: Prepared[]; byId: Map<string, number> }>();
function prepare(items: SearchItem[]) {
  let p = prepCache.get(items);
  if (!p) { p = { prep: items.map((i) => ({ t: strip(i.t), w: strip(i.w), g: strip(i.g ?? '') })), byId: new Map(items.map((i, n) => [i.id, n])) }; prepCache.set(items, p); }
  return p;
}
function score(p: Prepared, toks: string[]): number {
  let total = 0;
  for (const tk of toks) {
    const i = p.t.indexOf(tk);
    let s = 0;
    if (i === 0) s = 100;
    else if (i > 0 && !/[a-z0-9]/.test(p.t[i - 1])) s = 70;
    else if (i > 0) s = 35;
    else if (p.g.includes(tk)) s = 22;
    else if (p.w.includes(tk)) s = 12;
    if (!s) return 0;                                  // every word must match somewhere
    total += s;
  }
  if (p.t === toks.join(' ')) total += 60;
  return total - Math.min(p.t.length, 60) * 0.1;       // shorter titles first on ties
}
function passes(it: SearchItem, f: Filters, c: Ctx) {
  if (f.sections.length && !f.sections.includes(it.s)) return false;
  if (f.kind !== 'all' && it.k !== f.kind) return false;
  if (f.difficulty !== 'all' && it.d !== f.difficulty) return false;
  if (f.status === 'done' && !c.done[it.id]) return false;
  if (f.status === 'todo' && c.done[it.id]) return false;
  if (f.status === 'starred' && !c.star[it.id]) return false;
  return true;
}
function around(text: string, toks: string[]): string {
  const low = strip(text); let at = -1;
  for (const t of toks) { const i = low.indexOf(t); if (i >= 0) { at = i; break; } }
  const from = Math.max(0, at - 40);
  return (from > 0 ? '…' : '') + text.slice(from, from + 120).replace(/\s+/g, ' ').trim() + (text.length > from + 120 ? '…' : '');
}

/** Search the index. Returns hits grouped by track (in the order of SECTIONS), best first, at most `perGroup` shown per group. */
export function runSearch(items: SearchItem[], query: string, f: Filters, ctx: Ctx, opts: { remarks?: boolean; perGroup?: number } = {}): { groups: Group[]; total: number } {
  const toks = tokenize(query);
  if (!toks.length) return { groups: [], total: 0 };
  const { prep, byId } = prepare(items);
  const hits: Hit[] = [];
  const seen = new Set<string>();
  for (let n = 0; n < items.length; n++) {
    const it = items[n];
    if (!passes(it, f, ctx)) continue;
    const s = score(prep[n], toks);
    if (s > 0) { hits.push({ item: it, score: s, via: 'title' }); seen.add(it.id); }
  }
  if (opts.remarks) {
    for (const id in ctx.remark) {
      if (seen.has(id)) continue;
      const n = byId.get(id); if (n === undefined) continue;
      const low = strip(ctx.remark[id]);
      if (toks.every((t) => low.includes(t)) && passes(items[n], f, ctx)) hits.push({ item: items[n], score: 18, via: 'remark', snippet: around(ctx.remark[id], toks) });
    }
  }
  hits.sort((a, b) => b.score - a.score || a.item.t.length - b.item.t.length);
  const per = opts.perGroup ?? 6;
  const groups: Group[] = [];
  for (const sec of SECTIONS) {
    const all = hits.filter((h) => h.item.s === sec.id);
    if (all.length) groups.push({ section: sec.id, label: sec.label, hits: all.slice(0, per), total: all.length });
  }
  return { groups, total: hits.length };
}
