// Spike B measurements in headless Chromium with CPU throttling (1× = this VM, 4× ≈ mid-range phone, 6× ≈ low-end phone).
// Emulation only: VALIDATION-PLAN B requires real devices for the final verdict. This run decides whether SVG is worth
// putting on real phones, or whether to go straight to the Canvas fallback.
import { createServer } from 'node:http';
import { readFile, mkdir, writeFile } from 'node:fs/promises';
import { stripTypeScriptTypes } from 'node:module';
import { extname, join, normalize } from 'node:path';
import { createRequire } from 'node:module';
import { buildWindow } from './make-window.mjs';
// The VM's pre-installed Playwright (global, CommonJS); not a project dependency.
const { chromium } = createRequire(import.meta.url)('playwright');

process.removeAllListeners('warning');
const ROOT = new URL('../../', import.meta.url).pathname;
const HERE = new URL('./', import.meta.url).pathname;
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.ts': 'text/javascript', '.css': 'text/css', '.woff2': 'font/woff2' };

// Data files
await mkdir(join(HERE, 'data'), { recursive: true });
for (const size of [10000, 100000]) await writeFile(join(HERE, `data/window-${size}.js`), `window.TREE_WINDOW = ${JSON.stringify(buildWindow(size))};\n`);

const server = createServer(async (req, res) => {
  try {
    const path = normalize(decodeURIComponent(new URL(req.url, 'http://x').pathname));
    let body = await readFile(join(ROOT, path));
    if (path.endsWith('.ts')) body = stripTypeScriptTypes(body.toString());
    res.writeHead(200, { 'content-type': TYPES[extname(path)] ?? 'application/octet-stream' }); res.end(body);
  } catch { res.writeHead(404); res.end(); }
}).listen(0);
const base = `http://127.0.0.1:${server.address().port}/spikes/tree-render/index.html`;

const median = xs => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)];
const browser = await chromium.launch({ args: ['--enable-precise-memory-info'] });
const results = [];
const QUICK = process.argv.includes('--quick');

async function open(size, rate, theme = 'light') {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 780 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, colorScheme: theme, locale: 'ar-SA' });
  const page = await ctx.newPage();
  page.on('pageerror', e => { throw e; });
  const cdp = await ctx.newCDPSession(page);
  await page.goto(`${base}?size=${size}`);
  await page.waitForSelector('body[data-ready="1"]');
  await page.evaluate(() => document.fonts.ready);
  await cdp.send('Emulation.setCPUThrottlingRate', { rate });
  await cdp.send('Performance.enable');
  return { ctx, page, cdp };
}
// A distant cousin: deepest person whose name is unique in the window and who is far (in x) from the focus.
const target = await (async () => {
  const out = {};
  for (const size of [10000, 100000]) {
    const w = buildWindow(size);
    const { layout } = await import('./src/layout.mjs');
    const lay = layout(w.nodes);
    const counts = new Map(); for (const n of w.nodes) counts.set(n.name, (counts.get(n.name) ?? 0) + 1);
    const fx = lay.pos.get(w.focus).x;
    const cand = w.nodes.filter(n => counts.get(n.name) === 1 && n.id !== w.focus).sort((a, b) => Math.abs(lay.pos.get(b.id).x - fx) - Math.abs(lay.pos.get(a.id).x - fx));
    // names are drawn from a short list, so a unique one may not exist: fall back to the farthest person, searched by his name (cycles through matches)
    out[size] = cand[0] ?? null;
  }
  return out;
})();

for (const size of [10000, 100000]) for (const rate of QUICK ? [1, 6] : [1, 4, 6]) {
  const runs = [];
  for (let rep = 0; rep < (QUICK ? 1 : 3); rep++) {
    const { ctx, page, cdp } = await open(size, rate);
    const first = await page.evaluate(() => spike.firstRender());
    const pan = await page.evaluate(() => spike.panZoom(3000));
    const collapsedId = await page.evaluate(() => Number(Object.keys(spike.data.collapsed).sort((a, b) => spike.W.more[b].length - spike.W.more[a].length)[0]));
    const exp = collapsedId ? await page.evaluate(id => spike.expand(id), collapsedId) : null;
    // search: the farthest person by name; repeat the search until he is the one highlighted (each press is timed)
    const far = await page.evaluate(() => { const fx = spike.lay.pos.get(spike.W.focus).x; return [...spike.lay.pos].sort((a, b) => Math.abs(b[1].x - fx) - Math.abs(a[1].x - fx))[0][0]; });
    const farName = await page.evaluate(id => spike.data.nodes.find(n => n.id === id).name, far);
    let s, presses = 0;
    do { s = await page.evaluate(q => spike.search(q), farName); presses++; } while (s.id !== far && presses < 200);
    const metrics = Object.fromEntries((await cdp.send('Performance.getMetrics')).metrics.map(m => [m.name, m.value]));
    runs.push({ first, pan, exp, search: s.ms, presses, heapMB: metrics.JSHeapUsedSize / 2 ** 20, domNodes: metrics.Nodes });
    await ctx.close();
  }
  const row = {
    size, cpuSlowdown: rate,
    firstRenderMs: +median(runs.map(r => r.first)).toFixed(0),
    panZoomFps: +median(runs.map(r => r.pan.fps)).toFixed(1),
    panZoomP95FrameMs: +median(runs.map(r => r.pan.p95FrameMs)).toFixed(1),
    framesOver50ms: median(runs.map(r => r.pan.over50ms)),
    expandMs: runs[0].exp ? +median(runs.map(r => r.exp.ms)).toFixed(0) : null, expandAdded: runs[0].exp?.added ?? 0,
    searchMs: +median(runs.map(r => r.search)).toFixed(0),
    jsHeapMB: +median(runs.map(r => r.heapMB)).toFixed(1), domNodes: median(runs.map(r => r.domNodes)),
  };
  results.push(row); console.log(JSON.stringify(row));
}

// B5 (partial): a soak of repeated pan/zoom, search and expand at 6×; JS heap must not keep growing.
const soakMinutes = QUICK ? 0.5 : 3;
{
  const { ctx, page, cdp } = await open(100000, 6);
  await page.evaluate(() => spike.firstRender());
  const heap = async () => (await cdp.send('Performance.getMetrics')).metrics.find(m => m.name === 'JSHeapUsedSize').value / 2 ** 20;
  const samples = [];
  const end = Date.now() + soakMinutes * 60000;
  while (Date.now() < end) {
    await page.evaluate(async () => { await spike.panZoom(1500); const ids = Object.keys(spike.data.collapsed); if (ids.length) await spike.expand(Number(ids[0])); await spike.search(spike.data.nodes[Math.floor(Math.random() * spike.data.nodes.length)].name); });
    await cdp.send('HeapProfiler.collectGarbage').catch(() => {});
    samples.push(+(await heap()).toFixed(1));
  }
  results.push({ soakMinutes, cpuSlowdown: 6, heapSamplesMB: [samples[0], samples[Math.floor(samples.length / 2)], samples.at(-1)], cycles: samples.length, finalNodes: await page.evaluate(() => spike.lay.pos.size) });
  console.log(JSON.stringify(results.at(-1)));
  await ctx.close();
}

// B6: screenshots at three zoom levels, light and dark, with the real Arabic font. B8: list parity and axe.
await mkdir(join(HERE, 'results/shots'), { recursive: true });
{
  const axeSrc = await readFile(createRequire(import.meta.url).resolve('axe-core/axe.min.js'), 'utf8');
  for (const theme of ['light', 'dark']) {
    const { ctx, page } = await open(10000, 1, theme);
    await page.evaluate(() => spike.firstRender());
    for (const k of [0.5, 1, 2]) {
      await page.evaluate(k => { spike.tree.focus(spike.W.focus, k); }, k);
      await page.evaluate(() => spike.nextFrame());
      await page.screenshot({ path: join(HERE, `results/shots/tree-${theme}-zoom${k}.png`) });
    }
    if (theme === 'light') {
      await page.addScriptTag({ content: axeSrc });
      const treeAxe = await page.evaluate(async () => (await axe.run(document)).violations.map(v => `${v.id} (${v.nodes.length})`));
      await page.click('#toggle');
      const parity = await page.evaluate(() => { const a = [...document.querySelectorAll('#list li')].map(li => +li.dataset.id).sort(); const b = [...spike.lay.pos.keys()].sort(); return a.length === b.length && a.every((x, i) => x === b[i]); });
      const listAxe = await page.evaluate(async () => (await axe.run(document)).violations.map(v => `${v.id} (${v.nodes.length})`));
      await page.screenshot({ path: join(HERE, 'results/shots/list-light.png') });
      results.push({ b8: { listSamePeopleAsTree: parity, axeTreeView: treeAxe, axeListView: listAxe } });
      console.log(JSON.stringify(results.at(-1)));
    }
    await ctx.close();
  }
}
await browser.close(); server.close();
const machine = { cpus: (await import('node:os')).cpus().length, cpuModel: (await import('node:os')).cpus()[0].model, memGB: +((await import('node:os')).totalmem() / 2 ** 30).toFixed(1), chromium: browser.version?.() };
if (!QUICK) await writeFile(join(HERE, 'results/bench.json'), JSON.stringify({ date: new Date().toISOString(), machine, seed: 1448, viewport: '390×780 @2x, touch', results }, null, 1) + '\n');
