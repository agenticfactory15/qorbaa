import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { flushSync } from 'react-dom';
import { pageview } from './analytics';

// Owner report 2026-12-13: a tap on a top-bar or bottom-bar link (tree, home, notifications, account…) reloaded the whole
// page, while buttons inside a page did not. The links of the app frame now change the page inside the running app
// (history + re-render), with the same cross-fade as the browser's own page transition. Everything else (other links,
// modified clicks, other targets, downloads, API paths) keeps its normal browser behaviour.
const FRAME_LINKS = '.bottom-nav a[href], .appbar a[href]';

/** The in-app destination of a click on a frame link, or null when the browser should handle it. */
export function softTarget(e: Pick<MouseEvent, 'button' | 'ctrlKey' | 'metaKey' | 'shiftKey' | 'altKey' | 'defaultPrevented' | 'target'>, here: Location): URL | null {
  if (e.defaultPrevented || e.button !== 0 || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return null;
  const a = (e.target as Element | null)?.closest?.('a');
  if (!a || !a.matches(FRAME_LINKS) || (a.target && a.target !== '_self') || a.hasAttribute('download')) return null;
  let to: URL;
  try { to = new URL(a.getAttribute('href') ?? '', here.href); } catch { return null; }
  if (to.origin !== here.origin || /^\/(api|assets|auth)(\/|$)/.test(to.pathname)) return null;
  // Same page, only the fragment differs: the browser scrolls or the page reads the fragment itself.
  if (to.pathname === here.pathname && to.search === here.search && to.hash !== here.hash) return null;
  return to;
}

export function SoftNav({ render }: { render: (path: string, search: string) => ReactNode }) {
  const [at, setAt] = useState(() => ({ path: window.location.pathname, search: window.location.search, n: 0 }));
  const sync = useCallback(() => {
    const next = () => setAt(a => ({ path: window.location.pathname, search: window.location.search, n: a.n + 1 }));
    const start = (document as Document & { startViewTransition?: (f: () => void) => unknown }).startViewTransition?.bind(document);
    if (start && !matchMedia('(prefers-reduced-motion: reduce)').matches) start(() => flushSync(next));
    else next();
    window.scrollTo(0, 0);
    pageview(window.location.pathname);
  }, []);
  useEffect(() => {
    const onClick = (e: MouseEvent) => {
      const to = softTarget(e, window.location);
      if (!to) return;
      e.preventDefault();
      if (to.href !== window.location.href) history.pushState(null, '', to.pathname + to.search + to.hash);
      sync();
    };
    document.addEventListener('click', onClick);
    window.addEventListener('popstate', sync);
    return () => { document.removeEventListener('click', onClick); window.removeEventListener('popstate', sync); };
  }, [sync]);
  return <div key={at.n} style={{ display: 'contents' }}>{render(at.path, at.search)}</div>;
}
