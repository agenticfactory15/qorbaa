// #260 visual evidence: the same screen from the approved prototype (#236) and from built web apps, side by side,
// at 320/390/430 px, light and dark. Static builds only (no API): pages that need data are captured by the
// ops/acceptance rig instead. Also reports horizontal overflow per capture.
// Usage: node tools/recovery/shots.cjs <out dir> <name>=<dist dir>[#path] ...   (playwright-core resolved from PLAYWRIGHT_CORE)
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require(process.env.PLAYWRIGHT_CORE || 'playwright-core');
const CHROME = process.env.CHROME || 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.woff2': 'font/woff2', '.woff': 'font/woff', '.json': 'application/json', '.webmanifest': 'application/manifest+json' };

function serve(dir) {
  return new Promise(resolve => {
    const s = http.createServer((req, res) => {
      const u = decodeURIComponent(new URL(req.url, 'http://x').pathname);
      if (u === '/api/family-apps/by-host') { res.writeHead(200, { 'content-type': 'application/json' }); return res.end('{"kind":"general"}'); }
      if (u.startsWith('/api/')) { res.writeHead(404, { 'content-type': 'application/json' }); return res.end('{"error":"offline"}'); }
      let f = path.join(dir, u);
      if (!f.startsWith(dir) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) f = path.join(dir, 'index.html');
      res.writeHead(200, { 'content-type': types[path.extname(f)] || 'application/octet-stream' });
      fs.createReadStream(f).pipe(res);
    }).listen(0, '127.0.0.1', () => resolve(s));
  });
}

(async () => {
  const [out, ...targets] = process.argv.slice(2);
  fs.mkdirSync(out, { recursive: true });
  const browser = await chromium.launch({ executablePath: CHROME });
  const report = [];
  for (const t of targets) {
    const [name, rest] = t.split('=');
    const [dir, route = '/'] = rest.split('#');
    const server = await serve(path.resolve(dir));
    const base = `http://127.0.0.1:${server.address().port}`;
    for (const scheme of ['light', 'dark']) for (const width of [320, 390, 430]) {
      const page = await browser.newPage({ viewport: { width, height: 844 }, colorScheme: scheme, reducedMotion: 'reduce', locale: 'ar' });
      // the app is light by default whatever the phone says (owner, 2026-11-13); dark is the stored choice
      await page.addInitScript(t => { try { localStorage.setItem('qurba.theme', t); } catch {} }, scheme);
      const errors = [];
      page.on('pageerror', e => errors.push(String(e.message).slice(0, 120)));
      await page.goto(base + route, { waitUntil: 'networkidle' });
      await page.waitForTimeout(300);
      const m = await page.evaluate(() => ({ sw: document.documentElement.scrollWidth, cw: document.documentElement.clientWidth, h: document.documentElement.scrollHeight, dir: document.documentElement.dir || document.body.dir }));
      const file = `${name}-${width}-${scheme}.png`;
      await page.screenshot({ path: path.join(out, file), fullPage: true });
      report.push({ name, width, scheme, overflow: m.sw > m.cw, height: m.h, dir: m.dir, errors, file });
      await page.close();
    }
    server.close();
  }
  await browser.close();
  fs.writeFileSync(path.join(out, 'report.json'), JSON.stringify(report, null, 1));
  for (const r of report) console.log(`${r.name} ${r.width} ${r.scheme} overflow=${r.overflow} h=${r.height} errors=${r.errors.length}`);
})().catch(e => { console.error(e); process.exit(1); });
