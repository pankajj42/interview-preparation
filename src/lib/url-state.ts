'use client';
import { useCallback, useEffect, useRef, useState } from 'react';

/** State that lives in the URL (?q=…&filter=…), so a filtered view can be bookmarked, shared and survives reload.
 *  Reads the query string after mount (the pages are static), writes with history.replaceState (no navigation, no new history entry). */
export function useUrlState<T extends string = string>(key: string, initial: T, opts: { debounceMs?: number } = {}): readonly [T, (v: T) => void] {
  const [value, setValue] = useState<T>(initial);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => {
    const v = new URLSearchParams(window.location.search).get(key);
    if (v !== null) setValue(v as T);
    return () => { if (timer.current) clearTimeout(timer.current); };
  }, [key]);
  const set = useCallback((v: T) => {
    setValue(v);
    const write = () => {
      const url = new URL(window.location.href);
      if (v === initial || v === '') url.searchParams.delete(key); else url.searchParams.set(key, v);
      window.history.replaceState(window.history.state, '', url);
    };
    if (timer.current) clearTimeout(timer.current);
    if (opts.debounceMs) timer.current = setTimeout(write, opts.debounceMs); else write();
  }, [key, initial, opts.debounceMs]);
  return [value, set] as const;
}
