import { useEffect, type RefObject } from 'react';

/**
 * #72-6/#72-8: the real height of a bar, published as a CSS variable on the page (`--app-top-h`, `--app-bottom-h`,
 * `--toptabs-h`, `--dock-h`), so sticky bars stack under each other and the last button clears the bottom bars at any
 * text size, instead of fixed numbers that break when the text is enlarged.
 */
export function useBarHeight(ref: RefObject<HTMLElement | null>, name: string) {
  useEffect(() => {
    const el = ref.current; if (!el) return;
    const root = document.documentElement;
    const set = () => root.style.setProperty(name, `${Math.ceil(el.getBoundingClientRect().height)}px`);
    set();
    if (typeof ResizeObserver === 'undefined') return () => root.style.removeProperty(name);
    const ro = new ResizeObserver(set); ro.observe(el);
    return () => { ro.disconnect(); root.style.removeProperty(name); };
  }, [ref, name]);
}
