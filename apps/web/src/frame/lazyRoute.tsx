import { lazy, useState, type ComponentType } from 'react';

// D-295 (8), batch 5: pages outside the first screens load as their own chunks, so the first page parses a smaller
// bundle (the 1.1 MB single bundle kept the screen empty for ~1.5 s on a phone). Every chunk is fetched while the phone is
// idle after the first page (`preloadRoutes`), so a later tap normally finds its page ready and renders it at once.

const loaders: (() => Promise<unknown>)[] = [];

/** A page component from module `load()`'s export `name`, rendered directly once its chunk has arrived. */
export function lazyRoute<M, K extends keyof M & string>(load: () => Promise<M>, name: K): M[K] {
  type P = Record<string, unknown>;
  let ready: ComponentType<P> | null = null;
  let pending: Promise<{ default: ComponentType<P> }> | null = null;
  const fetchIt = () => (pending ??= load().then(m => {
    ready = m[name] as unknown as ComponentType<P>;
    try { sessionStorage.removeItem('qurba.chunk-reload'); } catch { /* storage is optional */ }
    return { default: ready };
  }, error => {
    pending = null;
    // A chunk of an older version is gone after an update: load the current app once instead of an empty page.
    try {
      if (!sessionStorage.getItem('qurba.chunk-reload')) { sessionStorage.setItem('qurba.chunk-reload', '1'); location.reload(); }
    } catch { /* storage blocked: the error stays */ }
    throw error;
  }));
  const Lazy = lazy(fetchIt);
  loaders.push(fetchIt);
  // Page tests render a route right after importing Root: start every chunk then, so their timing matches the app's
  // (where chunks are fetched while idle) instead of transforming a module in the middle of a test.
  if (import.meta.env.MODE === 'test') void fetchIt().catch(() => undefined);
  function Route(props: P) {
    // Chosen once per mount, so the page is not remounted (losing its state) when its chunk arrives later.
    const [R] = useState<ComponentType<P>>(() => ready ?? Lazy);
    return <R {...props} />;
  }
  Route.displayName = `Route(${name})`;
  return Route as unknown as M[K];
}

/** Fetches every page chunk while the phone is idle (after the first page has drawn). */
export function preloadRoutes(): void {
  const all = () => { for (const l of loaders) void l().catch(() => undefined); };
  const w = window as Window & { requestIdleCallback?: (f: () => void, o?: { timeout: number }) => number };
  if (w.requestIdleCallback) w.requestIdleCallback(all, { timeout: 4000 });
  else setTimeout(all, 1500);
}
