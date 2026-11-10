// Renders each screen to a phone-sized JPEG and records where the "next" button sits.
const { chromium } = require('playwright');
const fs = require('fs');
const path = require('path');

const PROJ = process.argv[2];
const OUT = path.join(__dirname, 'shots');
fs.mkdirSync(OUT, { recursive: true });
const SCREENS = require('./screens.json');
const VIEW_H = 844;

const fontCss = ['ibm-plex-sans-arabic/400', 'ibm-plex-sans-arabic/500', 'ibm-plex-sans-arabic/600', 'ibm-plex-sans-arabic/700', 'reem-kufi/500', 'reem-kufi/700', 'amiri/400', 'amiri/700']
  .map(f => `<link rel="stylesheet" href="file://${path.join(__dirname, 'node_modules/@fontsource', f)}.css">`).join('\n');

(async () => {
  const src = {};
  for (const f of fs.readdirSync(PROJ)) if (f.endsWith('.dc.html')) src[f] = fs.readFileSync(path.join(PROJ, f), 'utf8');
  const browser = await chromium.launch({ executablePath: process.env.CHROME || undefined, args: ['--allow-file-access-from-files'] });
  const page = await browser.newPage({ viewport: { width: 390, height: 900 }, deviceScaleFactor: 2 });
  const meta = {};
  for (const s of SCREENS) {
    const html = `<!doctype html><html lang="ar" dir="rtl"><head><meta charset="utf-8">${fontCss}
<style>#root > * { flex-shrink: 0 !important; }</style></head><body style="margin:0"><div id="out"></div>
<script>window.SRC = ${JSON.stringify(src).replace(/</g, '\\u003c')};</script>
<script src="file://${path.join(__dirname, 'runtime.js')}"></script></body></html>`;
    const tmp = path.join(OUT, '_page.html');
    fs.writeFileSync(tmp, html);
    await page.goto('file://' + tmp);
    await page.evaluate(f => window.renderScreen(f), s.file);
    await page.evaluate(() => document.fonts.ready);
    await page.waitForTimeout(250);
    const info = await page.evaluate(({ target, idx, VIEW_H }) => {
      const root = document.getElementById('root');
      const H = root.offsetHeight;
      let t = null;
      if (target) {
        const els = Array.from(root.querySelectorAll('a,button')).filter(e => e.textContent.replace(/\s+/g, ' ').includes(target) || (e.getAttribute('aria-label') || '').includes(target));
        const el = els[idx || 0];
        if (el) { const r = el.getBoundingClientRect(), R = root.getBoundingClientRect(); t = { x: r.left - R.left, y: r.top - R.top, w: r.width, h: r.height }; }
      }
      let off = 0;
      if (H > VIEW_H && t) off = Math.max(0, t.y + t.h / 2 - VIEW_H * 0.62);
      if (H > VIEW_H) {
        const pinned = Array.from(root.children).filter(c => { const cs = getComputedStyle(c); return cs.position === 'absolute' && cs.bottom === '0px'; });
        root.style.height = VIEW_H + 'px';
        root.scrollTop = off;
        off = root.scrollTop;
        pinned.forEach(c => { const h = c.offsetHeight; c.style.bottom = 'auto'; c.style.top = (off + VIEW_H - h) + 'px'; });
      }
      if (t) {
        const els = Array.from(root.querySelectorAll('a,button')).filter(e => e.textContent.replace(/\s+/g, ' ').includes(target) || (e.getAttribute('aria-label') || '').includes(target));
        const r = els[idx || 0].getBoundingClientRect(), R = root.getBoundingClientRect();
        t = { x: r.left - R.left, y: r.top - R.top, w: r.width, h: r.height };
      }
      return { H, off, t, more: H > VIEW_H && off + VIEW_H < H - 40 };
    }, { target: s.target, idx: s.idx, VIEW_H });
    const root = await page.$('#root');
    await root.screenshot({ path: path.join(OUT, s.file.replace('.dc.html', '.jpg')), type: 'jpeg', quality: 88 });
    meta[s.file] = info;
    console.log(s.file, JSON.stringify(info));
  }
  fs.writeFileSync(path.join(OUT, 'meta.json'), JSON.stringify(meta, null, 1));
  await browser.close();
})();
