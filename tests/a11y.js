// Accessibility pass: axe-core (WCAG 2.1 A/AA) on every screen, plus touch-target and small-text counts.
const { chromium } = require('playwright'); const fs = require('fs'), path = require('path');
const PROJ = process.argv[2];
const fontCss = ['ibm-plex-sans-arabic/400','ibm-plex-sans-arabic/600','ibm-plex-sans-arabic/700','amiri/400','amiri/700'].map(f => `<link rel="stylesheet" href="file://${path.join(__dirname,'node_modules/@fontsource',f)}.css">`).join('');
(async () => {
  const src = {}; for (const f of fs.readdirSync(PROJ)) if (f.endsWith('.dc.html')) src[f] = fs.readFileSync(path.join(PROJ, f), 'utf8');
  const b = await chromium.launch({ executablePath: process.env.CHROME || undefined, args: ['--allow-file-access-from-files'] });
  const page = await b.newPage({ viewport: { width: 390, height: 3000 } });
  const tmp = path.join(__dirname, '_a11y.html');
  fs.writeFileSync(tmp, `<!doctype html><html lang="ar" dir="rtl"><head><meta charset="utf-8"><title>t</title>${fontCss}</head><body style="margin:0"><main id="out"></main><script>window.SRC=${JSON.stringify(src).replace(/</g,'\\u003c')};</script><script src="file://${path.join(__dirname,'runtime_live.js')}"></script><script src="file://${path.join(__dirname,'node_modules/axe-core/axe.min.js')}"></script></body></html>`);
  const agg = {}; const rows = [];
  for (const f of Object.keys(src).sort()) { if (f === 'Avatar.dc.html') continue;
    await page.goto('about:blank'); await page.goto('file://' + tmp); await page.evaluate(f => window.mountScreen(f), f); await page.evaluate(() => document.fonts.ready);
    const r = await page.evaluate(async () => {
      const res = await axe.run('#root', { runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'] } });
      const v = res.violations.map(x => ({ id: x.id, impact: x.impact, n: x.nodes.length, ex: x.nodes.slice(0, 2).map(n => (n.target[0] + ' ' + (n.any[0] || n.all[0] || {}).message).slice(0, 160)) }));
      const ctl = Array.from(document.querySelectorAll('#root a[href], #root button, #root input, #root textarea'));
      const small = ctl.filter(e => { const r = e.getBoundingClientRect(); return r.width > 0 && (r.height < 24 || r.width < 24); }).map(e => (e.getAttribute('aria-label') || e.textContent.trim()).slice(0, 20) + ' ' + Math.round(e.getBoundingClientRect().width) + '×' + Math.round(e.getBoundingClientRect().height));
      const under44 = ctl.filter(e => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height < 44; }).length;
      const tiny = Array.from(document.querySelectorAll('#root *')).filter(e => e.childNodes.length && Array.from(e.childNodes).some(n => n.nodeType === 3 && n.textContent.trim()) && parseFloat(getComputedStyle(e).fontSize) < 12).length;
      return { v, small, under44, total: ctl.length, tiny };
    });
    r.v.forEach(x => { agg[x.id] = agg[x.id] || { impact: x.impact, screens: [], n: 0, ex: x.ex }; agg[x.id].screens.push(f.replace('.dc.html', '')); agg[x.id].n += x.n; });
    console.log(f.padEnd(24), 'axe:', r.v.map(x => x.id + '×' + x.n).join(', ') || 'none', '| <24px:', r.small.length ? r.small.join('; ') : 0, '| <44px:', r.under44 + '/' + r.total, '| text<12px:', r.tiny);
  }
  if (Object.keys(agg).length) process.exitCode = 1;
  console.log('\n== aggregated'); for (const [k, v] of Object.entries(agg)) console.log(k, v.impact, 'nodes=' + v.n, 'screens=' + v.screens.join(','), '\n   ', v.ex.join('\n    '));
  await b.close();
})();
