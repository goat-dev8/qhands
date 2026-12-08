import { useEffect, useState } from 'react';

/** Matches the lg breakpoint (64rem). Without matchMedia (tests, server) it reports a phone. */
export const DESKTOP_QUERY = '(min-width: 64rem)';
export function useDesktop(): boolean {
  const mq = () => (typeof window !== 'undefined' && typeof window.matchMedia === 'function' ? window.matchMedia(DESKTOP_QUERY) : null);
  const [on, setOn] = useState(() => !!mq()?.matches);
  useEffect(() => {
    const m = mq(); if (!m) return;
    const f = () => setOn(m.matches); f();
    m.addEventListener?.('change', f); return () => m.removeEventListener?.('change', f);
  }, []);
  return on;
}
