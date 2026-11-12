// Builds one self-contained page from index.html so the owner can try the spike on his own phone
// (published as a private claude.ai artifact). Synthetic data only, invented names (D-057).
import { readFileSync, writeFileSync } from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';
import { buildWindow } from './make-window.mjs';

process.removeAllListeners('warning');
const here = p => new URL(p, import.meta.url);
let html = readFileSync(here('./index.html'), 'utf8');
const swap = (from, to) => { if (!html.includes(from)) throw new Error(`missing: ${from.slice(0, 60)}`); html = html.replace(from, to); };
const noExports = src => src.replace(/^import .*$/gm, '').replace(/^export /gm, '');

const tokens = readFileSync(here('../../packages/tokens/dist/tokens.css'), 'utf8');
const layout = noExports(readFileSync(here('./src/layout.mjs'), 'utf8'));
const renderer = noExports(readFileSync(here('./src/svg-renderer.mjs'), 'utf8'));
const arabic = noExports(stripTypeScriptTypes(readFileSync(here('../../packages/arabic/src/index.ts'), 'utf8')));
const windows = { 10000: buildWindow(10000), 100000: buildWindow(100000) };

html = html.replace(/<!doctype html>\s*<html[^>]*>\s*<head>\s*<meta charset="utf-8">\s*<meta name="viewport"[^>]*>\s*/, '');
swap('<title>تجربة رسم الشجرة</title>', '<title>تجربة شجرة قُربى</title>');
swap(/<!-- Spike B page[^>]*-->\n/.exec(html)[0], '');
swap('<link rel="stylesheet" href="/packages/tokens/dist/tokens.css">',
  '<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=IBM+Plex+Sans+Arabic:wght@400;600&family=Reem+Kufi:wght@700&display=swap">\n<style>\n' + tokens + '</style>');
html = html.replace(/  @font-face[^\n]*\n/g, '');
swap('<style>\n  html, body', '<style>\n  :root { direction: rtl; }\n  html, body');
swap('  [hidden] { display: none !important; }', `  [hidden] { display: none !important; }
  .bar { display: flex; flex-wrap: wrap; gap: var(--space-2); align-items: center; padding: 0 var(--space-4) var(--space-2); font-size: 12px; color: var(--muted); }
  .bar select, .zoom button { min-height: 36px; border: 1px solid var(--line); border-radius: var(--radius-sm); background: var(--surface); color: var(--ink); font: inherit; padding: 0 var(--space-2); }
  .zoom { position: absolute; inset-block-end: var(--space-4); inset-inline-start: var(--space-4); display: flex; gap: var(--space-2); z-index: 2; }
  .zoom button { min-width: var(--target-min); min-height: var(--target-min); font-size: 18px; cursor: pointer; }
  #host:focus-visible, button:focus-visible, input:focus-visible, select:focus-visible { outline: 2px solid var(--primary); outline-offset: 2px; }`);
swap('</header>', `</header>
<div class="bar">
  <label for="fam">العائلة التجريبية</label>
  <select id="fam"><option value="10000">10 آلاف شخص</option><option value="100000">100 ألف شخص</option></select>
  <span id="perf"></span>
</div>`);
swap('<div id="host"></div>', `<div id="host" style="position:relative"><div class="zoom"><button type="button" id="zin" aria-label="تكبير">+</button><button type="button" id="zout" aria-label="تصغير">−</button><button type="button" id="home" style="font-size:13px">المركز</button></div></div>
<p class="bar">بيانات اصطناعية بأسماء مخترعة، للتجربة فقط. اسحب للتحريك، وقرّب بإصبعين، واضغط «+عدد» تحت الشخص لفتح فرعه.</p>`);
swap(`import { layout } from './src/layout.mjs';
import { SvgTree } from './src/svg-renderer.mjs';
import { normalizeName } from '/packages/arabic/src/index.ts';

const size = new URLSearchParams(location.search).get('size') ?? '10000';
await import(\`./data/window-\${size}.js\`);
const W = window.TREE_WINDOW;`, `${layout}\n${renderer}\n${arabic}
const WINDOWS = ${JSON.stringify(windows)};
const size = location.hash === '#family-100k' ? '100000' : '10000';
const W = WINDOWS[size];`);
swap("document.body.dataset.ready = '1';", `document.body.dataset.ready = '1';
const famSel = document.getElementById('fam');
famSel.value = size;
famSel.onchange = () => { location.hash = famSel.value === '100000' ? 'family-100k' : 'family-10k'; location.reload(); };
const zoomBy = f => { const r = host.getBoundingClientRect(), { x, y, k } = tree.view, k2 = Math.min(3, Math.max(0.2, k * f)), cx = r.width / 2, cy = r.height / 2; tree.setView(cx - (cx - x) * k2 / k, cy - (cy - y) * k2 / k, k2); };
document.getElementById('zin').onclick = () => zoomBy(1.25);
document.getElementById('zout').onclick = () => zoomBy(0.8);
document.getElementById('home').onclick = () => tree.focus(W.focus, 1);
for (const b of document.querySelectorAll('.zoom button')) b.addEventListener('pointerdown', e => e.stopPropagation());
window.spike.firstRender().then(ms => { document.getElementById('perf').textContent = \`رُسم \${lay.pos.size} شخصًا في \${Math.round(ms)} ملّي ثانية\`; });`);
html = html.replace(/<\/body>\s*<\/html>\s*$/, '').replace('<body>\n', '');
writeFileSync(here('./standalone.html'), html);
console.log('standalone.html', (html.length / 1024).toFixed(0), 'KB');
