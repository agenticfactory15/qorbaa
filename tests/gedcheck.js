// Checks tools/gedcom-check/index.html with a synthetic GEDCOM file: the report shows counts only, and the pseudonymised export hides names.
const { chromium } = require('playwright'); const path = require('path'); const fs = require('fs');
(async () => {
  const b = await chromium.launch({ executablePath: process.env.CHROME || undefined });
  const ctx = await b.newContext({ acceptDownloads: true }); const p = await ctx.newPage();
  const errs = []; p.on('pageerror', e => errs.push(e.message));
  let net = 0; p.on('request', r => { if (!r.url().startsWith('file:') && !r.url().startsWith('blob:') && !r.url().startsWith('data:')) net++; });
  await p.goto('file://' + path.join(__dirname, '..', 'tools', 'gedcom-check', 'index.html'));
  await p.setInputFiles('#file', path.join(__dirname, 'fixtures', 'synthetic.ged'));
  await p.waitForSelector('#out:not([hidden])');
  const text = await p.locator('#out').innerText();
  const checks = [
    ['counts people', /عدد الأشخاص\s*\S*/.test(text)],
    ['finds the young-father error', text.includes('@F999@') || text.includes('@I3@')],
    ['finds the isolated person', !/أشخاص بلا أي صلة \(معزولون\)\s*٠/.test(text)],
    ['shows no names', !/محمد|عبدالله|خالد|سارة|نورة/.test(text)],
    ['no network requests', net === 0],
  ];
  const [dl] = await Promise.all([p.waitForEvent('download'), p.click('#dl-pseudo')]);
  const ged = fs.readFileSync(await dl.path(), 'utf8');
  checks.push(['pseudonymised copy has no real names', !/محمد|عبدالله|خالد|سارة|نورة|المثال/.test(ged)]);
  checks.push(['pseudonymised copy keeps structure', (ged.match(/ INDI/g) || []).length > 20 && ged.includes('1 CHIL')]);
  let ok = true; for (const [n, v] of checks) { console.log((v ? 'PASS ' : 'FAIL ') + n); ok = ok && v; }
  if (errs.length) { console.log('page errors:', errs); ok = false; }
  await b.close(); if (!ok) process.exitCode = 1;
})();
