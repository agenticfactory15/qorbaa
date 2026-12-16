import { Suspense, useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { flushSync } from 'react-dom';
import { pageview } from './analytics';
import { leaveGuarded } from './useLeaveGuard';
import { refreshSessionIfSignedOut } from './AppFrame';

// Owner report 2026-12-13: a tap on a top-bar or bottom-bar link reloaded the whole page. D-295 (8), batch 5: every
// same-origin link now changes the page inside the running app (history + re-render), with the browser's cross-fade, as
// a phone app does. The browser keeps: modified clicks, other targets, downloads, other origins, API/asset/auth paths,
// links marked `data-hard-nav` (on the link or an ancestor), and every link while a page guards unsent writing
// (useLeaveGuard), so the browser's own «leave this page?» question still appears.
// Also as in a phone app: the back button first closes an open sheet (any `[role=dialog][aria-modal=true]`, which
// all close on Escape), going back returns to where the page was scrolled, and «رجوع» knows the in-app history.

type NavState = { qk?: string; qi?: number; qurbaSheet?: true } & Record<string, unknown>;
const navState = (): NavState => (history.state && typeof history.state === 'object' ? history.state as NavState : {});
let seq = 0;
const newKey = () => `${Date.now().toString(36)}-${(seq++).toString(36)}`;

/** How many in-app pages are behind this one in this tab (0 on the first page). */
export const softDepth = () => (typeof history === 'undefined' ? 0 : navState().qi ?? 0);

/** Opens an in-app address without a reload; false when no SoftNav is running (the caller then loads it). */
export function softNavigate(href: string): boolean {
  const e = new CustomEvent<{ href: string; handled: boolean }>('qurba:navigate', { detail: { href, handled: false } });
  window.dispatchEvent(e);
  return e.detail.handled;
}

/** The in-app destination of a click on a link, or null when the browser should handle it. */
export function softTarget(e: Pick<MouseEvent, 'button' | 'ctrlKey' | 'metaKey' | 'shiftKey' | 'altKey' | 'defaultPrevented' | 'target'>, here: Location): URL | null {
  if (e.defaultPrevented || e.button !== 0 || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return null;
  const a = (e.target as Element | null)?.closest?.('a');
  if (!a || !a.hasAttribute('href') || a.closest('[data-hard-nav]')) return null;
  if ((a.target && a.target !== '_self') || a.hasAttribute('download')) return null;
  if (leaveGuarded()) return null;
  let to: URL;
  try { to = new URL(a.getAttribute('href') ?? '', here.href); } catch { return null; }
  if (to.origin !== here.origin || /^\/(api|assets|auth)(\/|$)/.test(to.pathname)) return null;
  // Same page, only the fragment differs: the browser scrolls or the page reads the fragment itself.
  if (to.pathname === here.pathname && to.search === here.search && to.hash !== here.hash) return null;
  return to;
}

const DIALOG = '[role="dialog"][aria-modal="true"]';
const openDialog = () => { const all = document.querySelectorAll<HTMLElement>(DIALOG); return all.length ? all[all.length - 1]! : null; };

export function SoftNav({ render }: { render: (path: string, search: string) => ReactNode }) {
  const [at, setAt] = useState(() => ({ path: window.location.pathname, search: window.location.search, n: 0 }));
  const shown = useRef(at);
  shown.current = at;
  const positions = useRef(new Map<string, number>());
  const restoreTo = useRef<number | null>(null);
  const curIdx = useRef(0);

  const render2 = useCallback((scrollTop: number | null) => {
    const next = () => setAt(a => ({ path: window.location.pathname, search: window.location.search, n: a.n + 1 }));
    restoreTo.current = scrollTop;
    const start = (document as Document & { startViewTransition?: (f: () => void) => unknown }).startViewTransition?.bind(document);
    if (start && !matchMedia('(prefers-reduced-motion: reduce)').matches) start(() => flushSync(next));
    else next();
    if (scrollTop === null) window.scrollTo(0, 0);
    refreshSessionIfSignedOut();
    pageview(window.location.pathname);
  }, []);

  // Scroll back to where a page was left once it is tall enough again (its data loads after it opens); a touch stops it.
  useEffect(() => {
    const y = restoreTo.current;
    if (y === null) return;
    restoreTo.current = null;
    let stop = false; let tries = 0;
    const cancel = () => { stop = true; };
    addEventListener('touchstart', cancel, { passive: true, once: true });
    addEventListener('wheel', cancel, { passive: true, once: true });
    const step = () => {
      if (stop) return;
      window.scrollTo(0, y);
      if (Math.abs(window.scrollY - y) > 2 && ++tries < 30) setTimeout(step, 50);
    };
    requestAnimationFrame(step);
    return () => { cancel(); removeEventListener('touchstart', cancel); removeEventListener('wheel', cancel); };
  }, [at.n]);

  useEffect(() => {
    if ('scrollRestoration' in history) history.scrollRestoration = 'manual';
    if (!navState().qk) history.replaceState({ ...navState(), qk: newKey(), qi: navState().qi ?? 0 }, '');
    curIdx.current = navState().qi ?? 0;
    const onScroll = () => { const k = navState().qk; if (k && !navState().qurbaSheet) positions.current.set(k, window.scrollY); };
    addEventListener('scroll', onScroll, { passive: true });

    const go = (to: URL) => {
      if (to.href !== window.location.href) {
        const k = navState().qk; if (k) positions.current.set(k, window.scrollY);
        history.pushState({ qk: newKey(), qi: (navState().qi ?? 0) + 1 }, '', to.pathname + to.search + to.hash);
        curIdx.current = navState().qi ?? 0;
      }
      render2(null);
    };
    const onNavigate = (e: Event) => {
      const d = (e as CustomEvent<{ href: string; handled: boolean }>).detail;
      let to: URL;
      try { to = new URL(d.href, window.location.href); } catch { return; }
      if (to.origin !== window.location.origin || leaveGuarded()) return;
      d.handled = true;
      go(to);
    };
    window.addEventListener('qurba:navigate', onNavigate);
    const onClick = (e: MouseEvent) => {
      const to = softTarget(e, window.location);
      if (!to) return;
      e.preventDefault();
      go(to);
    };

    // Sheets: opening one adds a history entry, so the phone's back button closes it instead of leaving the page.
    let ignorePop = false;
    let open = !!openDialog();
    const observer = new MutationObserver(() => {
      const now = !!openDialog();
      if (now === open) return;
      open = now;
      if (now) history.pushState({ ...navState(), qurbaSheet: true }, '');
      // Closed by its own button: drop its entry, unless a link in it has just opened another page.
      else setTimeout(() => { if (navState().qurbaSheet && !openDialog()) { ignorePop = true; history.back(); } }, 0);
    });
    observer.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['aria-modal', 'role'] });

    const onPop = () => {
      if (ignorePop) { ignorePop = false; return; }
      const dialog = openDialog();
      if (dialog) {
        dialog.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
        // A sheet that does not close on Escape keeps its entry, so the next back tries again.
        setTimeout(() => { if (openDialog() && !navState().qurbaSheet) history.pushState({ ...navState(), qurbaSheet: true }, ''); }, 0);
        return;
      }
      const s = shown.current;
      if (window.location.pathname === s.path && window.location.search === s.search) return; // a sheet's entry: same page
      if (leaveGuarded()) {
        // Unsent writing: come back here, then let the browser leave (it asks first, as for any other way out).
        const target = window.location.href;
        history.go((navState().qi ?? 0) < curIdx.current ? 1 : -1);
        setTimeout(() => window.location.assign(target), 0);
        return;
      }
      curIdx.current = navState().qi ?? 0;
      const k = navState().qk;
      render2(k ? positions.current.get(k) ?? 0 : 0);
    };
    document.addEventListener('click', onClick);
    window.addEventListener('popstate', onPop);
    return () => {
      document.removeEventListener('click', onClick);
      window.removeEventListener('popstate', onPop);
      window.removeEventListener('qurba:navigate', onNavigate);
      removeEventListener('scroll', onScroll);
      observer.disconnect();
    };
  }, [render2]);

  // Pages outside the first screens arrive as their own chunks (frame/lazyRoute.tsx); pages in the app frame keep the
  // bars meanwhile (Root.tsx), the others show the plain page colour for that moment.
  return <Suspense fallback={null}><div key={at.n} style={{ display: 'contents' }}>{render(at.path, at.search)}</div></Suspense>;
}
