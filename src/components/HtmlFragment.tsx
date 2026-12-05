'use client';
import { useEffect, useId, useRef, useState } from 'react';
import { scrollToId } from '@/lib/scroll';
import { createPortal } from 'react-dom';
import { useColorScheme } from '@mui/material/styles';
import { sdTid } from '@/lib/catalog-ids';
import { DoneCheck, StarButton } from './controls';
import TopicRemarks from './TopicRemarks';

interface Slot { el: HTMLElement; key: string }
let drawCount = 0; // unique id for every Mermaid render call

/** Renders the original guide markup untouched. For System Design it adds, via portals, a done tick + revision star
 *  to every trackable heading, a remarks box at the end of every topic, and renders the Mermaid diagrams (re-rendered on theme change). */
export default function HtmlFragment({ html, scope, flags = '' }: { html: string; scope: 'dp' | 'sd'; flags?: string }) {
  const ref = useRef<HTMLDivElement>(null);
  const uid = useId().replace(/[^a-zA-Z0-9]/g, '');
  const { colorScheme } = useColorScheme();
  const [ctl, setCtl] = useState<Slot[]>([]);
  const [rem, setRem] = useState<Slot[]>([]);

  useEffect(() => {
    const root = ref.current;
    if (!root || scope !== 'sd') return;
    const pick = (sel: string) => [...root.querySelectorAll<HTMLElement>(sel)].map((el) => ({ el, key: el.dataset.key as string }));
    setCtl(pick('.sd-slot'));
    setRem(pick('.sd-remarks-slot'));
  }, [html, scope]);

  // Diagrams are drawn lazily: only when they come near the viewport (and again if the theme changes while they are in view).
  useEffect(() => {
    const root = ref.current;
    if (!root) return;
    const nodes = [...root.querySelectorAll<HTMLElement>('pre.mermaid')];
    if (!nodes.length) return;
    let cancelled = false;
    let mermaid: typeof import('mermaid').default | null = null;
    const theme = colorScheme === 'dark' ? 'dark' : 'default';
    let chain: Promise<void> = Promise.resolve(); // one at a time
    const draw = (el: HTMLElement) => {
      chain = chain.then(async () => {
        if (cancelled || el.dataset.theme === theme) return;
        mermaid ??= (await import('mermaid')).default;
        mermaid.initialize({ startOnLoad: false, theme, securityLevel: 'loose', fontFamily: 'IBM Plex Mono, monospace' });
        const src = el.dataset.src ?? (el.dataset.src = el.textContent ?? '');
        try {
          const { svg } = await mermaid.render(`mmd${uid}n${drawCount++}`, src);
          if (cancelled) return;
          el.innerHTML = svg;
        } catch { el.textContent = src; }
        el.dataset.theme = theme;
      });
    };
    const io = new IntersectionObserver((entries) => { for (const e of entries) if (e.isIntersecting) draw(e.target as HTMLElement); }, { rootMargin: '900px 0px' });
    nodes.forEach((n) => io.observe(n));
    return () => { cancelled = true; io.disconnect(); };
  }, [html, colorScheme, uid]);

  // Links into the middle of a long part: sections that were not drawn yet only have an estimated height, so keep correcting for a moment.
  useEffect(() => {
    if (scope !== 'sd') return;
    const go = () => { const h = decodeURIComponent(window.location.hash.slice(1)); if (h) scrollToId(h, 'start'); };
    go(); window.addEventListener('hashchange', go);
    return () => window.removeEventListener('hashchange', go);
  }, [html, scope]);

  // Key-term tooltips: one floating element on <body>, so nothing can clip it. Keyboard accessible (focus shows, Escape hides).
  const [tip, setTip] = useState<{ text: string; left: number; top: number; above: boolean } | null>(null);
  useEffect(() => {
    const root = ref.current;
    if (!root || scope !== 'sd') return;
    const term = (e: Event) => (e.target as HTMLElement | null)?.closest?.('abbr.gl') as HTMLElement | null;
    const show = (e: Event) => {
      const el = term(e); if (!el || el.closest('.no-gl')) return;
      const r = el.getBoundingClientRect(), w = Math.min(320, window.innerWidth - 16);
      el.setAttribute('aria-describedby', 'gl-tip');
      setTip({ text: el.dataset.def ?? '', left: Math.max(8, Math.min(r.left, window.innerWidth - w - 8)), top: window.innerHeight - r.bottom < 130 ? r.top - 6 : r.bottom + 6, above: window.innerHeight - r.bottom < 130 });
    };
    const hide = () => setTip(null);
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') hide(); };
    root.addEventListener('mouseover', show); root.addEventListener('focusin', show); root.addEventListener('mouseout', hide); root.addEventListener('focusout', hide);
    window.addEventListener('keydown', esc); window.addEventListener('scroll', hide, { passive: true, capture: true });
    return () => { root.removeEventListener('mouseover', show); root.removeEventListener('focusin', show); root.removeEventListener('mouseout', hide); root.removeEventListener('focusout', hide); window.removeEventListener('keydown', esc); window.removeEventListener('scroll', hide, true); };
  }, [html, scope]);

  return (
    <div className={`${scope}-scope ${flags}`.trim()}>
      <div ref={ref} className={scope === 'sd' ? 'content-wrap' : undefined} dangerouslySetInnerHTML={{ __html: html }} />
      {ctl.map((s) => createPortal(
        <span className="mr-2 inline-flex translate-y-[3px] items-center gap-1 align-baseline"><DoneCheck id={sdTid(s.key)} label="this topic" size={22} /><StarButton id={sdTid(s.key)} label="this topic" size={20} /></span>, s.el, s.key))}
      {tip && createPortal(<div id="gl-tip" role="tooltip" className="sd-tip" style={{ left: tip.left, top: tip.top, transform: tip.above ? 'translateY(-100%)' : undefined }}>{tip.text}</div>, document.body)}
      {rem.map((s) => createPortal(
        <div className="not-prose my-6 overflow-hidden rounded-xl border border-line bg-surface text-ink" style={{ fontFamily: 'var(--font-sans)', fontSize: 15 }}><TopicRemarks id={sdTid(s.key)} title="this topic" /></div>, s.el, s.key))}
    </div>
  );
}
