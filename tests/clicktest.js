// Real-browser click test: every link, button and input on every screen is clicked/typed with Playwright's mouse,
// then a second level: every control that appears only after a first click is clicked too.
const { chromium } = require('playwright'); const fs = require('fs'), path = require('path');
const PROJ = process.argv[2], ONLY = process.argv[3];
const SEL = '#root a[href], #root button, #root input, #root textarea, #root select';
(async () => {
  const src = {}; for (const f of fs.readdirSync(PROJ)) if (f.endsWith('.dc.html')) src[f] = fs.readFileSync(path.join(PROJ, f), 'utf8');
  fs.writeFileSync(path.join(__dirname, 'receipt.jpg'), 'x');
  const b = await chromium.launch({ executablePath: process.env.CHROME || undefined, args: ['--allow-file-access-from-files'] });
  const page = await b.newPage({ viewport: { width: 390, height: 3000 } });
  const errors = []; page.on('pageerror', e => errors.push(e.message));
  const tmp = path.join(__dirname, '_live.html');
  fs.writeFileSync(tmp, `<!doctype html><html lang="ar" dir="rtl"><head><meta charset="utf-8"></head><body style="margin:0"><div id="out"></div><script>window.SRC=${JSON.stringify(src).replace(/</g,'\\u003c')};</script><script src="file://${path.join(__dirname,'runtime_live.js')}"></script></body></html>`);
  const mount = async f => { await page.goto('about:blank'); await page.goto('file://' + tmp); await page.evaluate(f => window.mountScreen(f), f); };
  const snap = () => page.evaluate(() => document.getElementById('root').innerHTML);
  const controls = () => page.$$eval('#root a[href], #root button, #root input, #root textarea, #root select', els => els.map(e => ({ tag: e.tagName.toLowerCase(), type: e.getAttribute('type') || '', href: e.getAttribute('href'), label: (e.getAttribute('aria-label') || e.textContent || e.getAttribute('placeholder') || '').replace(/\s+/g, ' ').trim().slice(0, 40), sig: e.outerHTML.replace(/style="[^"]*"/g, '').slice(0, 300), handler: e.getAttribute('data-has-handler'), disabled: e.disabled, sel: ['aria-pressed','aria-selected','aria-checked'].some(a => e.getAttribute(a) === 'true') })));
  const act = async (i, c) => {
    const el = (await page.$$(SEL))[i];
    await page.evaluate(() => { window.__nav = null; window.__events = []; });
    if (c.type === 'number') await el.fill('750');
    else if (c.tag === 'textarea' || (c.tag === 'input' && !/^(file|checkbox|radio)$/i.test(c.type))) await el.fill('نص اختبار ١٢');
    else if (c.type === 'file') await el.setInputFiles(path.join(__dirname, 'receipt.jpg'));
    else if (c.disabled) { }
    else { try { await el.click({ timeout: 1500 }); } catch (e) { const why = (e.message.match(/(intercepts pointer events|outside of the viewport|not visible|not stable)/) || ['?'])[0]; throw new Error('cannot click: ' + why); } }
    return page.evaluate(() => ({ nav: window.__nav, events: window.__events.slice() }));
  };
  const judge = (c, r, before, after) => {
    if (r.nav) {
      if (/^[A-Za-z]+\.dc\.html$/.test(r.nav)) return src[r.nav] ? 'nav→' + r.nav : 'BROKEN→' + r.nav;
      if (r.nav.startsWith('https://wa.me/')) { const t = new URL(r.nav).searchParams.get('text'); return t && t.length > 10 ? 'whatsapp(' + t.length + ' حرفاً)' : 'BAD-WA'; }
      if (/^(tel:|https:)/.test(r.nav)) return 'external ' + r.nav.slice(0, 30);
      return 'BAD-HREF ' + r.nav;
    }
    if (before !== after) return 'state'; if (process.env.DBG) console.log('same', c.label, before.length, after.length);
    if (c.disabled) return 'disabled';
    if (c.sel) return 'already-selected';
    if (c.tag === 'input' || c.tag === 'textarea') return r.events.length ? 'typed-no-visible-change' : 'INPUT-NOT-BOUND';
    return r.events.length ? 'handler-no-visible-change' : 'DEAD';
  };
  const report = {}; let dead = 0, total = 0, broken = 0;
  for (const f of Object.keys(src).sort()) {
    if (f === 'Avatar.dc.html' || (ONLY && f !== ONLY)) continue;
    await mount(f); const base = await controls(); const rows = [];
    for (let i = 0; i < base.length; i++) {
      const c = base[i]; let res;
      try {
        await mount(f); const before = await snap(); const r = await act(i, c); const after = await snap();
        res = judge(c, r, before, after);
        if (res === 'state') {
          const now = await controls(); const known = new Set(base.map(x => x.sig));
          const fresh = now.map((x, j) => [x, j]).filter(([x]) => !known.has(x.sig) && !(x.tag === 'a' && !x.href)).slice(0, 12);
          for (const [x, j] of fresh) {
            let r2;
            try { await mount(f); await act(i, c); const b2 = await snap(); const rr = await act(j, x); r2 = judge(x, rr, b2, await snap()); }
            catch (e) { r2 = 'ERROR ' + e.message.split('\n')[0].slice(0, 80); }
            total++; if (/DEAD|BROKEN|BAD|ERROR|NOT-BOUND|handler-no-visible/.test(r2)) dead++;
            rows.push({ lvl: 2, after: c.label, label: x.label, res: r2 });
          }
        }
      } catch (e) { res = 'ERROR ' + e.message.split('\n')[0].slice(0, 80); }
      total++; if (/DEAD|BAD|ERROR|NOT-BOUND|handler-no-visible/.test(res)) dead++; if (/BROKEN/.test(res)) broken++;
      rows.push({ lvl: 1, label: c.label, res });
    }
    report[f] = rows;
    const bad = rows.filter(r => /DEAD|BROKEN|BAD|ERROR|NOT-BOUND|handler-no-visible/.test(r.res));
    console.log((bad.length ? 'FAIL ' : 'ok   ') + f.padEnd(24) + ' controls=' + rows.length + (bad.length ? '  ' + bad.map(r => '[' + r.label + ' → ' + r.res + ']').join(' ') : ''));
  }
  fs.writeFileSync(path.join(__dirname, 'clicktest.json'), JSON.stringify(report, null, 1));
  console.log(`\n${total} interactions, ${dead} dead/error, ${broken} broken links, ${errors.length} page errors`);
  if (broken || errors.length) process.exitCode = 1;
  errors.slice(0, 10).forEach(e => console.log('  pageerror:', e));
  await b.close();
})();
