// D-295 (8), batch 5: the app feels native at 375–390 px (shell level). Synthetic family data only.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { brandCssVars } from '@qurba/tokens';
import { applyHostBranding, BRAND_VARS_KEY, loadHostBranding, resetHostBranding } from '../family-apps/branding';
import { AppFrame } from '../frame/AppFrame';

const web = join(__dirname, '..', '..');
const html = readFileSync(join(web, 'index.html'), 'utf8');
const launchJs = readFileSync(join(web, 'public', 'launch.js'), 'utf8');
const css = readFileSync(join(web, 'src', 'styles', 'app.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
const reply = (body: unknown, status = 200) => Promise.resolve(new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } }));
const branding = { name: 'تطبيق عائلة آل المثال التجريبية الكبيرة', shortName: 'آل المثال', theme: 4 };
const root = document.documentElement;

// Some local Node versions shadow jsdom's storage with an unusable global; this file needs a working one either way.
if (typeof globalThis.localStorage?.clear !== 'function') {
  const m = new Map<string, string>();
  const storage = {
    getItem: (k: string) => (m.has(k) ? m.get(k)! : null), setItem: (k: string, v: string) => { m.set(k, String(v)); },
    removeItem: (k: string) => { m.delete(k); }, clear: () => m.clear(), key: (i: number) => [...m.keys()][i] ?? null, get length() { return m.size; },
  };
  Object.defineProperty(globalThis, 'localStorage', { value: storage, configurable: true });
}

function runLaunch() {
  // eslint-disable-next-line no-new-func
  new Function(launchJs)();
}
function resetRoot() {
  root.removeAttribute('style');
  root.removeAttribute('data-theme');
  delete root.dataset.brandPre;
  root.classList.remove('launching');
}

beforeEach(() => {
  localStorage.clear();
  resetRoot();
  document.head.innerHTML = '<meta name="theme-color" content="#1C5953">';
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); resetHostBranding(); resetRoot(); localStorage.clear(); });

describe('first paint in the right colours (launch.js)', () => {
  it('index.html: the theme-color meta comes before launch.js, and the installed iPhone app draws under the status bar', () => {
    expect(html.indexOf('name="theme-color"')).toBeGreaterThan(-1);
    expect(html.indexOf('name="theme-color"')).toBeLessThan(html.indexOf('src="/launch.js"'));
    expect(html).toContain('name="apple-mobile-web-app-status-bar-style" content="black-translucent"');
  });

  it('sets the device theme before the bundle: light by default, dark when chosen, whatever the phone says', () => {
    runLaunch();
    expect(root.dataset.theme).toBe('light');
    expect(document.querySelector('meta[name="theme-color"]')!.getAttribute('content')).toBe('#FFFCF6');
    resetRoot();
    localStorage.setItem('qurba.theme', 'dark');
    runLaunch();
    expect(root.dataset.theme).toBe('dark');
    expect(document.querySelector('meta[name="theme-color"]')!.getAttribute('content')).toBe('#1A2522');
  });

  it("paints the family's cached colours and status bar, and ignores anything that is not a colour variable", () => {
    const light = brandCssVars({ theme: 4 }, 'light');
    localStorage.setItem(BRAND_VARS_KEY, JSON.stringify({ light: { ...light, 'not-a-var': '#000000', '--x': 'url(evil)' }, dark: {} }));
    runLaunch();
    expect(root.style.getPropertyValue('--primary')).toBe(light['--primary']);
    expect(root.style.getPropertyValue('--x')).toBe('');
    expect(root.dataset.brandPre!.split(' ')).toContain('--surface');
    expect(document.querySelector('meta[name="theme-color"]')!.getAttribute('content')).toBe(light['--surface']);
  });

  it('a member signed in last time sees the bars before the bundle; the frame removes them', async () => {
    expect(html).toContain('<div id="boot" aria-hidden="true">');
    runLaunch();
    expect(root.classList.contains('boot-frame')).toBe(false);
    localStorage.setItem('qurba.signed', '1');
    runLaunch();
    expect(root.classList.contains('boot-frame')).toBe(true);
    document.body.insertAdjacentHTML('afterbegin', '<div id="boot"></div>');
    const { removeBootFrame } = await import('../frame/launch');
    removeBootFrame();
    expect(document.getElementById('boot')).toBeNull();
    expect(root.classList.contains('boot-frame')).toBe(false);
  });

  it('a broken cache does not stop the page', () => {
    localStorage.setItem(BRAND_VARS_KEY, '{oops');
    expect(() => runLaunch()).not.toThrow();
  });
});

describe('family colours are cached for the next launch (branding.tsx)', () => {
  it('a family host stores its light and dark colours; the live branding replaces the pre-painted ones', async () => {
    root.style.setProperty('--paper', '#000001');
    root.dataset.brandPre = '--paper';
    vi.stubGlobal('fetch', vi.fn(() => reply({ id: 'app-synthetic-1', branding })));
    await loadHostBranding();
    const cached = JSON.parse(localStorage.getItem(BRAND_VARS_KEY)!);
    expect(cached.light['--primary']).toBe(brandCssVars({ theme: 4 }, 'light')['--primary']);
    expect(cached.dark['--paper']).toBe(brandCssVars({ theme: 4 }, 'dark')['--paper']);
    expect(root.dataset.brandPre).toBeUndefined();
    expect(root.style.getPropertyValue('--paper')).toBe(brandCssVars({ theme: 4 }, 'light')['--paper']);
  });

  it('the general app clears the cache and any pre-painted family colours', async () => {
    localStorage.setItem(BRAND_VARS_KEY, '{}');
    root.style.setProperty('--primary', '#000001');
    root.dataset.brandPre = '--primary';
    vi.stubGlobal('fetch', vi.fn(() => reply({ kind: 'general' })));
    await loadHostBranding();
    expect(localStorage.getItem(BRAND_VARS_KEY)).toBeNull();
    expect(root.style.getPropertyValue('--primary')).toBe('');
  });

  it("a family app's status bar takes the top bar's colour (--surface), not --primary", () => {
    applyHostBranding({ id: 'app-synthetic-1', branding });
    expect(document.querySelector('meta[name="theme-color"]')!.getAttribute('content')).toBe(brandCssVars({ theme: 4 }, 'light')['--surface']);
  });
});

describe('top bar name (AppFrame)', () => {
  it('shows the short name, keeping the full name as the link name', () => {
    localStorage.setItem('qurba.signed', '1');
    applyHostBranding({ id: 'app-synthetic-1', branding });
    render(<AppFrame current="home"><p>محتوى</p></AppFrame>);
    const link = screen.getByRole('link', { name: `${branding.name}، الرئيسية` });
    expect(link.querySelector('.wordmark-sm')!.textContent).toBe('آل المثال');
  });
});

describe('shell CSS (app.css)', () => {
  it('hover tints exist only inside @media (hover: hover)', () => {
    const outside = css.replace(/@media \(hover: hover\) \{[\s\S]*?\n\}/g, '');
    expect(outside).not.toMatch(/:hover/);
  });
  it('the focus ring uses --primary (≥ 3:1 in all 8 family themes)', () => {
    expect(css).toMatch(/(^|\n):focus-visible \{ outline: 3px solid var\(--primary\);/);
  });
  it('fields are at least 16 px (no iPhone zoom), the installed app does not bounce, sheets rise only without reduced motion', () => {
    expect(css).toMatch(/:where\(input:not\([^)]*\)[^{]*\{ font-size: max\(16px, 1em\); \}/);
    expect(css).toContain('@media (display-mode: standalone) { html, body { overscroll-behavior-y: none; } }');
    expect(css).toMatch(/@media \(prefers-reduced-motion: no-preference\) \{\s*\.sheet \{ animation: qurba-sheet-in/);
    expect(css).toContain('.sheet.compact {');
  });
  it('the page starts below the status bar and sticky bars stop under it', () => {
    expect(css).toContain('body { padding-top: var(--safe-top); }');
    expect(css).toContain('.app-top, .tree .appbar, .feed-bar, .toptabs, .gm-hud { top: var(--safe-top); }');
    expect(css).not.toMatch(/\.app-top \{ padding-top: max\(var\(--space-1\), env\(safe-area-inset-top/);
  });
});
