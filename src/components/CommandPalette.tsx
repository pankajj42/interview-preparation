'use client';
import { Fragment, useEffect, useMemo, useRef, useState } from 'react';
import { usePathname, useRouter } from 'next/navigation';
import Dialog from '@mui/material/Dialog';
import Chip from '@mui/material/Chip';
import SearchRounded from '@mui/icons-material/SearchRounded';
import CheckCircleRounded from '@mui/icons-material/CheckCircleRounded';
import StarRounded from '@mui/icons-material/StarRounded';
import { loadIndex, peekIndex, runSearch, NO_FILTERS, SECTIONS, tokenize, type Filters, type SearchItem, type StatusFilter } from '@/lib/search';
import type { SectionId } from '@/lib/types';
import { useAll } from '@/lib/store';

const DIFF: Record<string, string> = { E: 'Easy', M: 'Medium', H: 'Hard', X: 'Extra' };
const QUICK = [
  { label: 'Home', href: '/' }, { label: 'Revision (starred)', href: '/revision/' }, { label: 'Account & sync', href: '/settings/' },
  { label: 'Striver', href: '/striver/' }, { label: 'Ultimate DP', href: '/dp/' }, { label: 'System Design', href: '/system-design/' }, { label: 'Crack the Coding Interview', href: '/ctci/' },
];
const SHOWN = 6;

function Hl({ text, toks }: { text: string; toks: string[] }) {
  if (!toks.length) return <>{text}</>;
  const re = new RegExp(`(${toks.map((t) => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')})`, 'ig');
  return <>{text.split(re).map((p, i) => (i % 2 ? <mark key={i} className="rounded bg-accent-soft px-px text-ink">{p}</mark> : <Fragment key={i}>{p}</Fragment>))}</>;
}

export default function CommandPalette({ open, onClose }: { open: boolean; onClose: () => void }) {
  const router = useRouter();
  const pathname = usePathname();
  const all = useAll();
  const [index, setIndex] = useState<SearchItem[] | null>(peekIndex());
  const [failed, setFailed] = useState(false);
  const [q, setQ] = useState('');
  const [filters, setFilters] = useState<Filters>(NO_FILTERS);
  const [remarks, setRemarks] = useState(true);
  const [sel, setSel] = useState(0);
  const [expanded, setExpanded] = useState<SectionId[]>([]);
  const list = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);

  useEffect(() => { if (open && !index) loadIndex().then(setIndex).catch(() => setFailed(true)); }, [open, index]);
  useEffect(() => { setSel(0); setExpanded([]); }, [q, filters, remarks]);
  const toks = useMemo(() => tokenize(q), [q]);
  const result = useMemo(() => (index ? runSearch(index, q, filters, { done: all.done, star: all.star, remark: all.remark }, { remarks, perGroup: 80 }) : null), [index, q, filters, all, remarks]);
  const flat = useMemo(() => (result ? result.groups.flatMap((g) => (expanded.includes(g.section) ? g.hits : g.hits.slice(0, SHOWN))) : []), [result, expanded]);
  useEffect(() => { list.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' }); }, [sel]);

  const go = (href: string) => {
    onClose();
    const [path, hash] = href.split('#');
    const norm = (p: string) => p.replace(/\/+$/, '') || '/';
    if (norm(path) === norm(pathname) && hash) {
      if (window.location.hash === `#${hash}`) window.dispatchEvent(new HashChangeEvent('hashchange')); else window.location.hash = hash;
    } else if (norm(path) !== norm(pathname) || hash) router.push(`${norm(path) === '/' ? '/' : norm(path) + '/'}${hash ? `#${hash}` : ''}`);
  };
  const onKey = (e: React.KeyboardEvent) => {
    const n = q.trim() ? flat.length : QUICK.length;
    if (e.key === 'ArrowDown') { e.preventDefault(); setSel((s) => (n ? (s + 1) % n : 0)); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setSel((s) => (n ? (s - 1 + n) % n : 0)); }
    else if (e.key === 'Enter') { e.preventDefault(); if (q.trim()) { if (flat[sel]) go(flat[sel].item.h); } else go(QUICK[sel]?.href ?? '/'); }
  };
  const toggleSection = (id: SectionId) => setFilters((f) => ({ ...f, sections: f.sections.includes(id) ? f.sections.filter((s) => s !== id) : [...f.sections, id] }));
  const chip = (active: boolean, label: string, onClick: () => void) => <Chip key={label} size="small" label={label} onClick={() => { onClick(); input.current?.focus(); }} variant={active ? 'filled' : 'outlined'} color={active ? 'primary' : 'default'} sx={{ flexShrink: 0 }} />;
  let row = -1;

  return (
    <Dialog open={open} onClose={onClose} fullWidth maxWidth="sm" aria-label="Search"
      slotProps={{ paper: { sx: { position: 'absolute', top: { xs: 8, sm: 72 }, m: 1, width: 'calc(100% - 16px)', maxHeight: 'calc(100% - 24px)', backgroundImage: 'none', borderRadius: '16px', overflow: 'hidden' } } }}>
      <div className="flex items-center gap-2 border-b border-line px-4 py-3" onKeyDown={onKey}>
        <SearchRounded className="text-muted" />
        <input ref={input} autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search problems, topics and your remarks…" aria-label="Search" role="combobox" aria-expanded aria-controls="palette-list"
          className="min-w-0 flex-1 bg-transparent text-[16px] text-ink outline-none placeholder:text-faint" />
        <kbd className="mono hidden rounded border border-line px-1.5 py-0.5 text-[11px] text-muted sm:inline">Esc</kbd>
      </div>
      <div className="flex gap-1.5 overflow-x-auto border-b border-line px-4 py-2 sm:flex-wrap" role="group" aria-label="Filters">
        {SECTIONS.map((s) => chip(filters.sections.includes(s.id), s.id === 'ctci' ? 'CTCI' : s.label, () => toggleSection(s.id)))}
        <span className="mx-1 w-px shrink-0 bg-line" />
        {(['all', 'todo', 'done', 'starred'] as StatusFilter[]).map((s) => chip(filters.status === s, s === 'all' ? 'Any status' : s === 'todo' ? 'To do' : s === 'done' ? 'Done' : 'Starred', () => setFilters((f) => ({ ...f, status: s }))))}
        <span className="mx-1 w-px shrink-0 bg-line" />
        {chip(filters.kind === 'p', 'Problems', () => setFilters((f) => ({ ...f, kind: f.kind === 'p' ? 'all' : 'p' })))}
        {chip(filters.kind === 't', 'Topics', () => setFilters((f) => ({ ...f, kind: f.kind === 't' ? 'all' : 't' })))}
        {(['E', 'M', 'H'] as const).map((d) => chip(filters.difficulty === d, DIFF[d], () => setFilters((f) => ({ ...f, difficulty: f.difficulty === d ? 'all' : d }))))}
        {chip(remarks, 'My remarks', () => setRemarks((r) => !r))}
      </div>
      <div ref={list} id="palette-list" role="listbox" className="max-h-[min(60vh,520px)] overflow-y-auto px-2 py-2">
        {!q.trim() && QUICK.map((l, i) => (
          <button key={l.href} type="button" role="option" aria-selected={sel === i} onClick={() => go(l.href)} onMouseMove={() => setSel(i)}
            className={`flex w-full cursor-pointer items-center rounded-lg px-3 py-2 text-left text-[14px] ${sel === i ? 'bg-accent-soft text-ink' : 'text-muted'}`}>{l.label}</button>
        ))}
        {q.trim() && failed && <div className="px-4 py-8 text-center text-[14px] text-muted">The search index could not be loaded. Check your connection and try again.</div>}
        {q.trim() && !failed && !index && <div className="px-4 py-8 text-center text-[14px] text-muted">Loading the index…</div>}
        {q.trim() && result && result.total === 0 && <div className="px-4 py-8 text-center text-[14px] text-muted">Nothing matches “{q.trim()}”{filters.sections.length || filters.status !== 'all' || filters.kind !== 'all' || filters.difficulty !== 'all' ? ' with these filters' : ''}.</div>}
        {q.trim() && result?.groups.map((g) => {
          const shown = expanded.includes(g.section) ? g.hits : g.hits.slice(0, SHOWN);
          return (
            <div key={g.section} className="mb-1">
              <div className="flex items-baseline justify-between px-3 pb-1 pt-2 text-[11px] font-semibold uppercase tracking-[0.08em] text-faint"><span>{g.label}</span><span className="tnum">{g.total}</span></div>
              {shown.map((h) => {
                const i = ++row; const it = h.item;
                return (
                  <button key={it.id} type="button" role="option" aria-selected={sel === i} onClick={() => go(it.h)} onMouseMove={() => setSel(i)}
                    className={`flex w-full cursor-pointer items-start gap-2 rounded-lg px-3 py-2 text-left ${sel === i ? 'bg-accent-soft' : ''}`}>
                    <span className="mt-0.5 w-4 shrink-0">{all.done[it.id] ? <CheckCircleRounded sx={{ fontSize: 16, color: 'var(--ok)' }} titleAccess="Done" /> : null}</span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-[14.5px] font-medium text-ink"><Hl text={it.t} toks={toks} />{all.star[it.id] && <StarRounded sx={{ fontSize: 15, ml: 0.5, verticalAlign: '-2px', color: 'var(--star)' }} />}</span>
                      <span className="block truncate text-[12px] text-muted">{h.via === 'remark' ? <>Your remark: <Hl text={h.snippet ?? ''} toks={toks} /></> : it.w}</span>
                    </span>
                    {it.d && <span className="mt-0.5 shrink-0 text-[11px] text-muted">{DIFF[it.d]}</span>}
                  </button>
                );
              })}
              {g.hits.length > SHOWN && !expanded.includes(g.section) && <button type="button" onClick={() => setExpanded((e) => [...e, g.section])} className="ml-3 cursor-pointer rounded px-2 py-1 text-[12.5px] text-accent hover:underline">Show {Math.min(g.hits.length, 80) - SHOWN} more{g.total > g.hits.length ? '' : ''}</button>}
            </div>
          );
        })}
      </div>
      <div className="flex items-center justify-between border-t border-line px-4 py-2 text-[11.5px] text-faint"><span>↑ ↓ to move · Enter to open · Esc to close</span><span className="tnum">{index ? `${index.length.toLocaleString('en')} items` : ''}</span></div>
    </Dialog>
  );
}
