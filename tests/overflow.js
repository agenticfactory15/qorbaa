const { chromium } = require('playwright'); const fs = require('fs'), path = require('path');
const PROJ = process.argv[2];
const fontCss = ['ibm-plex-sans-arabic/400','ibm-plex-sans-arabic/600','ibm-plex-sans-arabic/700','reem-kufi/700','amiri/400','amiri/700'].map(f => `<link rel="stylesheet" href="file://${path.join(__dirname,'node_modules/@fontsource',f)}.css">`).join('');
(async () => {
  const src = {}; for (const f of fs.readdirSync(PROJ)) if (f.endsWith('.dc.html')) src[f] = fs.readFileSync(path.join(PROJ, f), 'utf8');
  const b = await chromium.launch({ executablePath: process.env.CHROME || undefined, args: ['--allow-file-access-from-files'] });
  const page = await b.newPage({ viewport: { width: 390, height: 900 } });
  const tmp = path.join(__dirname, '_ov.html');
  fs.writeFileSync(tmp, `<!doctype html><html lang="ar" dir="rtl"><head><meta charset="utf-8">${fontCss}<style>#root > * { flex-shrink: 0 !important; }</style></head><body style="margin:0"><div id="out"></div><script>window.SRC=${JSON.stringify(src).replace(/</g,'\\u003c')};</script><script src="file://${path.join(__dirname,'runtime.js')}"></script></body></html>`);
  let bad = 0;
  for (const f of Object.keys(src).sort()) { if (f === 'Avatar.dc.html') continue;
    await page.goto('file://' + tmp); await page.evaluate(f => window.renderScreen(f), f); await page.evaluate(() => document.fonts.ready); await page.waitForTimeout(150);
    const r = await page.evaluate(() => { const root = document.getElementById('root'), R = root.getBoundingClientRect(); const pb = parseFloat(getComputedStyle(root).paddingBottom);
      let m = 0; for (const c of root.children) { if (getComputedStyle(c).position === 'absolute') continue; m = Math.max(m, c.getBoundingClientRect().bottom - R.top); } return { H: root.offsetHeight, bottom: Math.round(m), pb }; });
    const ok = r.bottom <= r.H - Math.min(r.pb, 100) + 1 || r.bottom <= r.H - 0 && r.pb >= 100;
    const fits = r.bottom <= r.H - (r.pb >= 100 ? 80 : 0);
    if (!fits) bad++;
    console.log((fits ? 'ok  ' : 'OVER') + ' ' + f.padEnd(24) + ' H=' + r.H + ' contentBottom=' + r.bottom + ' padBottom=' + r.pb);
  }
  console.log(bad ? bad + ' screens overflow' : 'no overflow'); await b.close(); if (bad) process.exitCode = 1;
})();
