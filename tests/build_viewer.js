// Builds prototype/viewer.html: one self-contained page that runs every screen of the prototype
// with working buttons and navigation, so a reviewer can open it in any browser without Claude.
// Usage: node tests/build_viewer.js   (run from the repo root or from tests/)
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const PROJ = path.join(ROOT, 'prototype', 'project');
const OUT = path.join(ROOT, 'prototype', 'viewer.html');

const src = {};
for (const f of fs.readdirSync(PROJ).sort()) if (f.endsWith('.dc.html')) src[f] = fs.readFileSync(path.join(PROJ, f), 'utf8');
const canvas = JSON.parse(fs.readFileSync(path.join(PROJ, 'canvas.json'), 'utf8'));
const screens = canvas.order.filter(f => f !== 'Avatar.dc.html').map(f => ({ file: f, title: (canvas.boards[f] || {}).title || f }));
const runtime = fs.readFileSync(path.join(__dirname, 'runtime_live.js'), 'utf8');
const esc = s => JSON.stringify(s).replace(/</g, '\\u003c');

const html = `<!doctype html>
<html lang="ar" dir="rtl">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>قُربى · عارض النموذج</title>
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=IBM+Plex+Sans+Arabic:wght@400;500;600;700&family=Amiri:wght@400;700&family=Reem+Kufi:wght@500;700&display=swap">
<style>
  :root { --bg: #EFE8DB; --ink: #1E2622; --muted: #5C6661; --teal: #1C5953; --card: #FFFCF6; --line: #E4DACA; }
  body { margin: 0; background: var(--bg); color: var(--ink); font-family: 'IBM Plex Sans Arabic', sans-serif; }
  .wrap { display: flex; gap: 24px; padding: 16px; align-items: flex-start; justify-content: center; }
  nav { width: 260px; flex-shrink: 0; background: var(--card); border: 1px solid var(--line); border-radius: 16px; padding: 12px; position: sticky; top: 16px; max-height: calc(100vh - 32px); overflow: auto; }
  nav h1 { font-size: 18px; margin: 0 0 4px; color: var(--teal); }
  nav p { font-size: 12px; color: var(--muted); margin: 0 0 10px; line-height: 1.6; }
  nav button { display: block; width: 100%; text-align: start; border: 0; background: transparent; font: inherit; font-size: 13px; padding: 8px 10px; border-radius: 10px; cursor: pointer; color: var(--ink); min-height: 36px; }
  nav button[aria-current="true"] { background: #E1ECE8; color: var(--teal); font-weight: 700; }
  .phone { width: 390px; flex-shrink: 0; border-radius: 28px; overflow: hidden; box-shadow: 0 10px 30px rgba(0,0,0,.12); background: #F7F2E9; }
  .bar { font-size: 12px; color: var(--muted); text-align: center; margin: 8px 0 0; }
  #sel { display: none; width: 100%; min-height: 44px; font: inherit; font-size: 14px; border-radius: 10px; border: 1px solid var(--line); background: #fff; padding: 0 8px; }
  @media (max-width: 720px) { .wrap { flex-direction: column; align-items: center; padding: 8px; gap: 10px; } nav { width: 100%; max-width: 390px; position: static; max-height: none; box-sizing: border-box; } #list { display: none; } #sel { display: block; } }
</style>
</head>
<body>
<div class="wrap">
  <nav aria-label="الشاشات">
    <h1>قُربى · عارض النموذج</h1>
    <p>تصوّر تفاعلي: الأزرار والتنقل تعمل، ولا يُحفظ شيء. كل الأسماء والأرقام أمثلة توضيحية. روابط واتساب تفتح في نافذة جديدة.</p>
    <label for="sel" style="position:absolute;width:1px;height:1px;overflow:hidden">اختر الشاشة</label>
    <select id="sel"></select>
    <div id="list"></div>
  </nav>
  <div>
    <div class="phone"><div id="out"></div></div>
    <p class="bar" id="bar"></p>
  </div>
</div>
<script>window.SRC = ${esc(src)}; window.SCREENS = ${esc(screens)};</script>
<script>
${runtime}
</script>
<script>
(function () {
  const list = document.getElementById('list');
  const bar = document.getElementById('bar');
  const sel = document.getElementById('sel');
  sel.addEventListener('change', () => show(sel.value));
  function show(file) {
    const out = document.getElementById('out');
    const fresh = out.cloneNode(false);
    out.replaceWith(fresh);
    window.mountScreen(file);
    window.scrollTo(0, 0);
    location.hash = file.replace('.dc.html', '');
    const s = window.SCREENS.find(x => x.file === file);
    bar.textContent = s ? s.title : file;
    for (const b of list.querySelectorAll('button')) b.setAttribute('aria-current', String(b.dataset.file === file));
    sel.value = file;
    document.getElementById('out').addEventListener('click', () => {
      setTimeout(() => {
        const to = window.__nav; window.__nav = null;
        if (!to) return;
        if (/\\.dc\\.html$/.test(to) && window.SRC[to]) show(to);
        else if (/^https?:/.test(to)) window.open(to, '_blank', 'noopener');
      }, 0);
    });
  }
  for (const s of window.SCREENS) {
    const b = document.createElement('button');
    b.type = 'button'; b.textContent = s.title; b.dataset.file = s.file;
    b.addEventListener('click', () => show(s.file));
    list.appendChild(b);
    const o = document.createElement('option'); o.value = s.file; o.textContent = s.title; sel.appendChild(o);
  }
  const start = (location.hash.slice(1) || 'Main') + '.dc.html';
  show(window.SRC[start] ? start : 'Main.dc.html');
})();
</script>
</body>
</html>
`;
fs.writeFileSync(OUT, html);
console.log('wrote', path.relative(ROOT, OUT), (html.length / 1024).toFixed(0) + ' KB', screens.length + ' screens');
