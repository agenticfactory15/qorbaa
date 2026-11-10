// Tests against the REAL Design runtime (dc-runtime.js published with the artifact type), served locally.
// 1) boot + errors, 2) clipping, 3) click every control, 4) user journeys (same list as scenarios.js).
const { chromium } = require('playwright'); const fs = require('fs'), path = require('path');
const BASE = 'http://localhost:8765/'; const DIR = process.argv[2]; const MODE = process.argv[3] || 'all';
const fontCss = ['ibm-plex-sans-arabic/400','ibm-plex-sans-arabic/500','ibm-plex-sans-arabic/600','ibm-plex-sans-arabic/700','amiri/400','amiri/700','reem-kufi/500','reem-kufi/700'].map(f => `@import url("${BASE}fonts/${f}.css");`).join('\n');
const ONLY = process.argv[4] ? process.argv[4].split(',') : null; const files = fs.readdirSync(DIR).filter(f => f.endsWith('.dc.html') && f !== 'Avatar.dc.html' && (!ONLY || ONLY.includes(f))).sort();
const scnSrc = fs.readFileSync(path.join(__dirname, 'scenarios.js'), 'utf8');
const S = eval(scnSrc.slice(scnSrc.indexOf('const S = [') + 10, scnSrc.indexOf('];\n(async') + 1));
(async () => {
  const b = await chromium.launch({ executablePath: process.env.CHROME || undefined });
  const ctx = await b.newContext({ viewport: { width: 390, height: 3000 } });
  await ctx.route('https://fonts.googleapis.com/**', r => r.fulfill({ status: 200, contentType: 'text/css', body: fontCss }));
  const external = []; await ctx.route(/^https:\/\/(wa\.me|api\.whatsapp\.com)\//, r => { external.push(r.request().url()); r.fulfill({ status: 200, contentType: 'text/html', body: 'wa' }); });
  const page = await ctx.newPage();
  let errs = []; page.on('pageerror', e => errs.push(e.message)); page.on('console', m => { if (m.type() === 'error' && !/favicon|404/.test(m.text())) errs.push(m.text().slice(0, 160)); });
  const load = async f => { await page.goto(BASE + f); await page.waitForFunction(() => { const r = document.getElementById('dc-root'); return r && r.querySelector('div[style*="width: 390px"]'); }, null, { timeout: 8000 }); await page.evaluate(() => document.fonts.ready); };
  const ROOT = '#dc-root div[style*="width: 390px"]';
  const SEL = `${ROOT} a[href], ${ROOT} button, ${ROOT} input, ${ROOT} textarea`;
  const snap = () => page.evaluate(r => document.querySelector(r).innerHTML, ROOT);
  const out = { boot: [], clip: [], clicks: {}, journeys: [] };
  // 1+2 boot and clipping
  if (MODE === 'all' || MODE === 'boot') for (const f of files) {
    errs = []; let ok = true;
    try { await load(f); } catch (e) { ok = false; }
    const clip = ok ? await page.evaluate(r => { const root = document.querySelector(r), R = root.getBoundingClientRect(); const pb = parseFloat(getComputedStyle(root).paddingBottom); let m = 0;
      for (const c of root.children) { if (getComputedStyle(c).position === 'absolute') continue; m = Math.max(m, c.getBoundingClientRect().bottom - R.top); }
      const wide = Array.from(root.querySelectorAll('*')).filter(e => { const r = e.getBoundingClientRect(); return r.width > 0 && (r.right > R.right + 1 || r.left < R.left - 1) && !e.closest('[role="group"]') && !e.closest('[aria-hidden="true"]'); }).length;
      return { H: root.offsetHeight, bottom: Math.round(m), fits: m <= root.offsetHeight - (pb >= 100 ? 80 : 0) + 1, wide }; }, ROOT) : null;
    out.boot.push({ f, ok, errors: errs.slice() }); out.clip.push({ f, ...clip });
    console.log((ok && !errs.length && clip.fits && !clip.wide ? 'ok  ' : 'FAIL') + ' boot ' + f.padEnd(24) + (clip ? ` H=${clip.H} bottom=${clip.bottom} sideOverflow=${clip.wide}` : '') + (errs.length ? ' errors: ' + errs.join(' | ') : ''));
  }
  // 3 click every control (level 1) in the real runtime
  if (MODE === 'all' || MODE === 'click') { let tot = 0, bad = 0;
    for (const f of files) { await load(f);
      const ctl = await page.$$eval(SEL, els => els.map(e => ({ tag: e.tagName.toLowerCase(), type: e.getAttribute('type') || '', label: (e.getAttribute('aria-label') || e.textContent || e.getAttribute('placeholder') || '').replace(/\s+/g, ' ').trim().slice(0, 36), sel: ['aria-pressed', 'aria-selected', 'aria-checked'].some(a => e.getAttribute(a) === 'true'), dis: e.disabled, href: e.getAttribute('href') })));
      const rows = [];
      for (let i = 0; i < ctl.length; i++) { const c = ctl[i]; let res; tot++;
        try { await load(f); errs = []; external.length = 0; const before = await snap(); const el = (await page.$$(SEL))[i];
          if (c.type === 'file') { await el.setInputFiles({ name: 'r.jpg', mimeType: 'image/jpeg', buffer: Buffer.from('x') }); }
          else if (c.type === 'number') await el.fill('750');
          else if (c.tag === 'textarea' || (c.tag === 'input' && !/^(checkbox|radio)$/.test(c.type))) await el.fill('نص اختبار ١٢');
          else if (c.dis) {}
          else { const pop = ctx.waitForEvent('page', { timeout: 1500 }).catch(() => null); const navP = page.waitForNavigation({ timeout: 1500 }).catch(() => null);
            await el.click({ timeout: 2000 }); const [pp, nv] = await Promise.all([pop, navP]);
            if (pp) { await pp.waitForLoadState().catch(() => {}); res = 'external ' + decodeURIComponent(pp.url()).slice(0, 30); await pp.close(); }
            else if (nv || !page.url().endsWith('/' + f)) { const to = page.url().split('/').pop(); res = fs.existsSync(path.join(DIR, to)) ? 'nav→' + to : 'BROKEN→' + to; } }
          if (!res) { const after = await snap(); res = after !== before ? 'state' : c.dis ? 'disabled' : c.sel ? 'already-selected' : (c.tag === 'input' || c.tag === 'textarea') ? 'typed' : 'NO-CHANGE'; }
          if (errs.length) res += ' ERRORS: ' + errs.join(' | ');
        } catch (e) { res = 'ERROR ' + e.message.split('\n')[0].slice(0, 90); }
        if (/BROKEN|ERROR|NO-CHANGE/.test(res)) bad++; rows.push([c.label, res]); }
      out.clicks[f] = rows; const flag = rows.filter(r => /BROKEN|ERROR|NO-CHANGE/.test(r[1]));
      console.log((flag.length ? 'NOTE ' : 'ok   ') + 'click ' + f.padEnd(24) + rows.length + ' controls' + (flag.length ? ' :: ' + flag.map(r => r[0] + '→' + r[1]).join(' ; ') : '')); }
    console.log(`clicks: ${tot} controls, ${bad} flagged`); }
  // 4 journeys in the real runtime
  if (MODE === 'all' || MODE === 'journeys') { let pass = 0;
    for (const [name, file, steps] of S) { await load(file); errs = []; let ok = true, why = '', mem = {};
      const root = () => page.locator(ROOT).first();
      const clickable = t => root().locator(`a[aria-label*="${t}"],button[aria-label*="${t}"]`).or(root().locator('a,button').filter({ hasText: t })).first();
      for (const [op, a, v] of steps) { try { const text = await root().innerText();
          if (op === 'fillId') await root().locator('#' + a).fill(v);
          else if (op === 'fill') await root().locator(`[placeholder="${a}"]`).fill(v);
          else if (op === 'click') await clickable(a).click({ timeout: 2000 });
          else if (op === 'clickLabel') await root().locator(`[aria-label="${a}"]`).first().click({ timeout: 2000 });
          else if (op === 'disabledBtn') { if ((await clickable(a).getAttribute('aria-disabled')) !== 'true') throw new Error('not marked disabled'); }
          else if (op === 'clickNot') { if (text.includes(a)) throw new Error('still shows ' + a); }
          else if (op === 'see') { await page.waitForTimeout(50); const t2 = await root().innerText(); if (!t2.includes(a)) throw new Error('missing «' + a + '»'); }
          else if (op === 'seeNot') { await page.waitForTimeout(50); const t2 = await root().innerText(); if (t2.includes(a)) throw new Error('still shows «' + a + '»'); }
          else if (op === 'count') mem[v] = await root().locator(a).count();
          else if (op === 'samecount') { const n = await root().locator(a).count(); if (n !== mem[v]) throw new Error('count changed'); }
          else if (op === 'nav' || op === 'navNot' || op === 'navHas') { const href = await clickable(a).getAttribute('href'); const abs = new URL(href, page.url()).href; const dec = decodeURIComponent(abs);
            if (op === 'nav' && !(abs.startsWith(v) || abs.endsWith('/' + v))) throw new Error('href ' + abs);
            if (op === 'navHas' && !dec.includes(v)) throw new Error('link lacks ' + v);
            if (op === 'navNot' && dec.includes(v)) throw new Error('link contains ' + v);
            if (!/^https:\/\/wa\.me/.test(abs)) { await clickable(a).click(); await page.waitForURL(u => u.href.endsWith(abs.split('/').pop()), { timeout: 3000 }); } }
        } catch (e) { ok = false; why = op + ' ' + a + ': ' + e.message.split('\n')[0].slice(0, 90); break; } }
      if (ok && errs.length) { ok = false; why = 'console errors: ' + errs.join(' | '); }
      if (ok) pass++; out.journeys.push([name, ok, why]); console.log((ok ? 'PASS ' : 'FAIL ') + name + (ok ? '' : '  ← ' + why)); }
    console.log(`journeys: ${pass}/${S.length}`); }
  fs.writeFileSync(path.join(__dirname, 'realtest_' + MODE + '.json'), JSON.stringify(out, null, 1));
  await b.close(); })();
