/* A tiny hybrid logical clock. Every local edit gets a strictly increasing timestamp, and timestamps seen from other devices
   push the local clock forward, so a device whose wall clock runs slow cannot keep losing conflicts. */
let last = 0;
export const tick = (): number => { const t = Date.now(); last = t > last ? t : last + 1; return last; };
export const observe = (ts: number) => { if (Number.isFinite(ts) && ts > last) last = ts; };
export const clock = () => last;
