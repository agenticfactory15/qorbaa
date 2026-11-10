// Live renderer: same template rules as runtime.js, plus event binding and re-render on setState. Used for click testing.
class DCLogic {
  constructor(props) { this.props = props || {}; this.state = {}; }
  setState(s) { Object.assign(this.state, typeof s === 'function' ? s(this.state) : s); }
  forceUpdate() {}
}
const CACHE = {};
function parseDC(file) {
  if (CACHE[file]) return CACHE[file];
  const src = window.SRC[file];
  const doc = new DOMParser().parseFromString(src, 'text/html');
  const xdc = doc.querySelector('x-dc');
  const script = doc.querySelector('script[data-dc-script]');
  const props = JSON.parse(script.getAttribute('data-props') || '{}');
  const Comp = new Function('DCLogic', script.textContent + '\nreturn Component;')(DCLogic);
  let styles = '';
  const helmet = xdc.querySelector('helmet');
  if (helmet) { helmet.querySelectorAll('style').forEach(s => styles += s.textContent + '\n'); helmet.remove(); }
  return (CACHE[file] = { xdc, props, Comp, styles });
}
function lookup(path, scope) {
  path = path.trim();
  if (path === 'true') return true;
  if (path === 'false') return false;
  if (/^-?\d+(\.\d+)?$/.test(path)) return Number(path);
  let v = scope;
  for (const p of path.split('.')) { if (v == null) return undefined; v = v[p]; }
  return v;
}
function interp(str, scope) {
  const m = str.match(/^\s*\{\{\s*([^}]+?)\s*\}\}\s*$/);
  if (m) return lookup(m[1], scope);
  return str.replace(/\{\{\s*([^}]+?)\s*\}\}/g, (_, p) => { const v = lookup(p, scope); return v == null ? '' : String(v); });
}
function renderChildren(node, scope, out) { for (const ch of Array.from(node.childNodes)) renderNode(ch, scope, out); }
function renderNode(n, scope, out) {
  if (n.nodeType === 3) { out.appendChild(document.createTextNode(String(interp(n.textContent, scope) ?? ''))); return; }
  if (n.nodeType !== 1) return;
  const tag = n.tagName.toLowerCase();
  if (tag === 'sc-for') {
    const list = interp(n.getAttribute('list'), scope) || [];
    const as = n.getAttribute('as') || 'item';
    list.forEach((it, i) => renderChildren(n, Object.assign({}, scope, { [as]: it, $index: i }), out));
    return;
  }
  if (tag === 'sc-if') { if (interp(n.getAttribute('value'), scope)) renderChildren(n, scope, out); return; }
  if (tag === 'dc-import') {
    const props = {};
    for (const a of n.attributes) {
      if (a.name === 'name' || a.name.startsWith('hint-')) continue;
      props[a.name.replace(/-([a-z])/g, (_, c) => c.toUpperCase())] = interp(a.value, scope);
    }
    out.appendChild(renderComp(n.getAttribute('name') + '.dc.html', props));
    return;
  }
  const isSvg = n.namespaceURI === 'http://www.w3.org/2000/svg';
  const el = isSvg ? document.createElementNS(n.namespaceURI, n.tagName) : document.createElement(tag);
  for (const a of n.attributes) {
    if (/^on[a-z]+$/i.test(a.name) && /\{\{/.test(a.value)) {
      const fn = interp(a.value, scope);
      if (typeof fn === 'function') {
        const ev = a.name.toLowerCase().slice(2);
        const isText = tag === 'textarea' || (tag === 'input' && !/^(file|checkbox|radio)$/i.test(n.getAttribute('type') || ''));
        el.addEventListener(ev === 'change' && isText ? 'input' : ev, e => { window.__events.push(ev); fn(e); });
        el.setAttribute('data-has-handler', ev);
      } else el.setAttribute('data-bad-handler', a.name);
      continue;
    }
    if (/^on/i.test(a.name)) continue;
    let v = interp(a.value, scope);
    if (v === false || v == null || typeof v === 'function') continue;
    if (v === true) v = '';
    el.setAttribute(a.name, String(v));
  }
  renderChildren(n, scope, el);
  out.appendChild(el);
}
function renderComp(file, props) {
  const d = parseDC(file);
  const p = Object.assign({}, props);
  for (const k of Object.keys(d.props)) if (k[0] !== '$' && p[k] === undefined && d.props[k] && d.props[k].default !== undefined) p[k] = d.props[k].default;
  const inst = props.__inst || new d.Comp(p);
  const vals = inst.renderVals();
  const frag = document.createElement('div');
  frag.style.display = 'contents';
  renderChildren(d.xdc, vals, frag);
  if (!document.getElementById('st-' + file)) {
    const st = document.createElement('style'); st.id = 'st-' + file; st.textContent = d.styles; document.head.appendChild(st);
  }
  return frag;
}
window.__events = [];
window.__nav = null;
window.mountScreen = function (file) {
  const out = document.getElementById('out');
  const d = parseDC(file);
  const inst = new d.Comp({});
  const draw = () => {
    const active = document.activeElement && document.activeElement.id;
    out.innerHTML = '';
    out.appendChild(renderComp(file, { __inst: inst }));
    const root = out.querySelector('div[style*="width: 390px"]');
    root.id = 'root';
    if (active) { const a = document.getElementById(active); if (a) a.focus(); }
  };
  inst.setState = s => { Object.assign(inst.state, typeof s === 'function' ? s(inst.state) : s); draw(); };
  draw();
  out.addEventListener('click', e => {
    const a = e.target.closest('a[href]');
    if (!a) return;
    e.preventDefault();
    window.__nav = a.getAttribute('href');
  }, true);
  return true;
};
window.renderScreen = function (file) {
  const out = document.getElementById('out');
  out.appendChild(renderComp(file, {}));
  const root = out.querySelector('div[style*="width: 390px"]');
  root.id = 'root';
  return true;
};
