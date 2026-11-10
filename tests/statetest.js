// Smoke-tests every screen's logic: render, press every handler (twice deep), render again, and check holes resolve.
const fs = require('fs'), path = require('path');
const P = process.argv[2];
class DCLogic { constructor(p) { this.props = p || {}; this.state = {}; } setState(s) { Object.assign(this.state, typeof s === 'function' ? s(this.state) : s); } forceUpdate() {} }
global.navigator = { clipboard: { writeText: () => Promise.resolve() } };
const ev = { target: { value: 'نص تجريبي', files: [{ name: 'إيصال.jpg' }] }, preventDefault() {} };
function fns(o, out = [], depth = 0) {
  if (depth > 4 || o == null) return out;
  if (typeof o === 'function') { out.push(o); return out; }
  if (Array.isArray(o)) o.forEach(x => fns(x, out, depth + 1));
  else if (typeof o === 'object') Object.values(o).forEach(x => fns(x, out, depth + 1));
  return out;
}
function lookup(path, scope) { let v = scope; for (const p of path.split('.')) { if (v == null) return undefined; v = v[p]; } return v; }
let fail = 0, total = 0;
for (const f of fs.readdirSync(P).filter(x => x.endsWith('.dc.html')).sort()) {
  const src = fs.readFileSync(path.join(P, f), 'utf8');
  const m = src.match(/<script type="text\/x-dc" data-dc-script data-props='([^']*)'>([\s\S]*?)<\/script>/);
  const Comp = new Function('DCLogic', m[2] + '\nreturn Component;')(DCLogic);
  const props = JSON.parse(m[1]); const p = {};
  for (const k in props) if (k[0] !== '$' && props[k].default !== undefined) p[k] = props[k].default;
  const errs = [];
  let presses = 0;
  try {
    const c = new Comp(p);
    const v0 = c.renderVals();
    // top-level holes used in the template must exist (loop-scoped ones are skipped)
    const tpl = src.split('<script type="text/x-dc"')[0];
    const loops = [...tpl.matchAll(/as="(\w+)"/g)].map(x => x[1]);
    for (const h of new Set([...tpl.matchAll(/\{\{\s*([\w.$]+)\s*\}\}/g)].map(x => x[1]))) {
      const root = h.split('.')[0];
      if (loops.includes(root) || root === '$index' || root === 'true' || root === 'false') continue;
      if (lookup(h, v0) === undefined) errs.push('missing hole ' + h);
    }
    for (const fn1 of fns(v0)) {
      fn1(ev); presses++;
      const v1 = c.renderVals();
      for (const fn2 of fns(v1).slice(0, 25)) { fn2(ev); presses++; c.renderVals(); }
    }
  } catch (e) { errs.push(e.message); }
  total++;
  if (errs.length) { fail++; console.log('FAIL', f, errs.slice(0, 5).join(' | ')); }
  else console.log('ok  ', f, presses + ' presses');
}
console.log(`\n${total - fail}/${total} screens passed`);
if (fail) process.exitCode = 1;
