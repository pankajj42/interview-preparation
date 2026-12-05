/** Scroll an element to the middle of the screen and keep correcting for a moment. Rows near it are still measuring themselves
 *  (content-visibility) and the layout shifts under the first scroll, so a single scrollIntoView can land a screen away. */
export function scrollToId(id: string, block: 'center' | 'start' = 'center') {
  const t0 = Date.now();
  let stable = 0;
  const step = () => {
    const el = document.getElementById(id);
    if (!el) { if (Date.now() - t0 < 2500) setTimeout(step, 120); return; }
    const r = el.getBoundingClientRect();
    const off = block === 'start' ? r.top - 90 : r.top + r.height / 2 - window.innerHeight / 2;
    // the page smooth-scrolls by default, but a correction must not animate (it would restart on every check)
    if (Math.abs(off) > (block === 'start' ? 30 : 80)) { el.scrollIntoView({ block, behavior: 'instant' }); stable = 0; } else stable++;
    if (stable < 3 && Date.now() - t0 < 2500) setTimeout(step, 150);
  };
  step();
}
