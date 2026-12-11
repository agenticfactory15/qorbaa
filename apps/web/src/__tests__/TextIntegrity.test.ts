import { readFileSync, readdirSync, statSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

// Owner, 2026-11-24: «الكتابات labels أصبحت تظهر كلمات متقطعة». Measured in a real browser on synthetic data at 360 and
// 390 px with normal and doubled text: the bottom bar's names ran into each other and off the screen, and labels in rows
// could break mid-word because of `overflow-wrap: anywhere` (it lets a flex item shrink to one letter). These rules
// keep both from coming back.
const web = join(__dirname, '../..');
const walk = (d: string): string[] => readdirSync(d).flatMap(f => { const p = join(d, f); return statSync(p).isDirectory() ? (f === '__tests__' ? [] : walk(p)) : [p]; });
const styles = walk(join(web, 'src')).filter(f => f.endsWith('.css'));
const strip = (s: string) => s.replace(/\/\*[\s\S]*?\*\//g, '');
const css = Object.fromEntries(styles.map(f => [f, strip(readFileSync(f, 'utf8'))]));

describe('words never break inside a label', () => {
  it('no style breaks Arabic words or their joining', () => {
    for (const [file, text] of Object.entries(css)) {
      expect(text, file).not.toMatch(/overflow-wrap:\s*anywhere/);
      expect(text, file).not.toMatch(/word-break:\s*break-all/);
      expect(text, file).not.toMatch(/word-wrap:\s*anywhere/);
      expect(text, file).not.toMatch(/hyphens:\s*auto/);
      // Spacing letters apart cuts the joins between Arabic letters.
      for (const m of text.matchAll(/letter-spacing:\s*([^;}]+)/g)) expect(m[1]!.trim(), file).toMatch(/^(0|normal)$/);
      expect(text, file).not.toMatch(/text-transform:\s*(uppercase|capitalize)/);
    }
  });

  it('nor does any inline style in the components', () => {
    for (const f of walk(join(web, 'src')).filter(f => f.endsWith('.tsx'))) {
      const t = readFileSync(f, 'utf8');
      expect(t, f).not.toMatch(/overflowWrap:\s*'anywhere'|wordBreak:\s*'break-all'/);
      expect(t, f).not.toMatch(/letterSpacing:/);
    }
  });

  it('the bottom bar gives each tab an equal place and drops the names, never overlapping them, when text is large', () => {
    const app = css[join(web, 'src/styles/app.css')]!;
    expect(app).toMatch(/\.bottom-nav > div \{[^}]*container: navbar \/ inline-size/);
    expect(app).toMatch(/\.nav-item \{ min-width: 0; flex: 1 1 0; \}/);
    const q = /@container navbar \(max-width: (\d+)em\) \{([^}]*\})/.exec(app);
    expect(q).not.toBeNull();
    // At 12px the names need about 5em each; a 328px bar (360px phone) is about 27em and keeps them, 2× text is 13.7em.
    const em = Number(q![1]);
    expect(em).toBeLessThan(328 / 12);
    expect(em).toBeGreaterThan(328 / 24);
    expect(q![2]).toMatch(/\.nav-item span \{ position: absolute; width: 1px; height: 1px; overflow: hidden; clip:/);
  });
});

describe('the installed app (store readiness)', () => {
  const html = readFileSync(join(web, 'index.html'), 'utf8');
  const manifest = JSON.parse(readFileSync(join(web, 'public/manifest.webmanifest'), 'utf8')) as { icons: { src: string; purpose: string }[]; shortcuts: { url: string }[]; id: string; scope: string };

  it('every iPhone launch image named in index.html exists', () => {
    const links = [...html.matchAll(/rel="apple-touch-startup-image" href="([^"]+)" media="([^"]+)"/g)];
    expect(links.length).toBeGreaterThanOrEqual(10);
    for (const [, href, media] of links) {
      expect(existsSync(join(web, 'public', href!)), href).toBe(true);
      const m = /device-width: (\d+)px\) and \(device-height: (\d+)px\) and \(-webkit-device-pixel-ratio: (\d)/.exec(media!)!;
      expect(href).toBe(`/splash/iphone-${Number(m[1]) * Number(m[3])}x${Number(m[2]) * Number(m[3])}.png`);
    }
  });

  it('has no inline script (the server CSP allows scripts from the site only) and loads the launch decision first', () => {
    expect(html).not.toMatch(/<script(?![^>]*\bsrc=)[^>]*>/);
    expect(html.indexOf('src="/launch.js"')).toBeLessThan(html.indexOf('src="/src/main.tsx"'));
    expect(html).toMatch(/<div id="launch" aria-hidden="true">/);
    // The launch screen uses token colours only and moves only when motion is allowed.
    const style = /<style>([\s\S]*?)<\/style>/.exec(html)![1]!;
    expect(strip(style)).not.toMatch(/#[0-9a-fA-F]{3,8}\b|rgba?\(/);
    expect(style).toMatch(/@media \(prefers-reduced-motion: no-preference\) \{[\s\S]*animation: launch-ring/);
  });

  it('the manifest has a maskable icon, an id, a scope and shortcuts to real pages', () => {
    const mask = manifest.icons.find(i => i.purpose === 'maskable');
    expect(mask && existsSync(join(web, 'public', mask.src))).toBe(true);
    expect(manifest.id).toBe('/');
    expect(manifest.scope).toBe('/');
    expect(manifest.shortcuts.map(s => s.url)).toEqual(['/tree', '/inbox', '/ihsan']);
  });

  it('the offline shell keeps the launch script, so an offline start does not load the page as a script', () => {
    const sw = readFileSync(join(web, 'public/sw.js'), 'utf8');
    expect(sw).toMatch(/'\/launch\.js'/);
    // Bumped from v2 to v3 under D-288 (U-8 PWA update cache versioning).
    expect(sw).toMatch(/qurba-shell-v3/);
  });

  it('opens offline from the built files it kept, and never keeps family data', () => {
    const sw = readFileSync(join(web, 'public/sw.js'), 'utf8');
    expect(sw).toMatch(/url\.pathname\.startsWith\('\/assets\/'\)/);
    // /api/ answers always come from the server (its privacy checks), never from the phone's cache.
    expect(sw).toMatch(/if \(url\.pathname\.startsWith\('\/api\/'\)\) return;/);
    expect(sw.indexOf("startsWith('/api/')")).toBeLessThan(sw.indexOf('e.respondWith(fetch(e.request)'));
  });

  it('page transitions are the browser’s own, between pages, and off when motion is reduced', () => {
    const app = css[join(web, 'src/styles/app.css')]!;
    const block = /@media \(prefers-reduced-motion: no-preference\) \{\s*@view-transition \{ navigation: auto; \}[\s\S]*?\n\}/.exec(app);
    expect(block).not.toBeNull();
    expect(block![0]).toMatch(/\.app-top \{ view-transition-name: app-top; \}/);
    expect(block![0]).toMatch(/\.bottom-nav \{ view-transition-name: app-nav; \}/);
  });
});
