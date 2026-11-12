// Spike B SVG renderer: draws the output of layout() and nothing else; it holds no tree logic.
// Every colour, font and radius comes from the design-system tokens (CSS variables from packages/tokens).
// Markers follow D-065 and the prototype legend: registered = filled teal dot, not joined = grey ring, deceased = gold diamond.
import { NODE } from './layout.mjs';

const SVGNS = 'http://www.w3.org/2000/svg';
const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

export class SvgTree {
  /** @param {HTMLElement} host */
  constructor(host) {
    this.host = host;
    // The SVG is drawn once at full size inside a stage; pan and zoom move the stage with a CSS transform,
    // so the browser's compositor moves already-painted tiles instead of repainting every node each frame.
    this.stage = document.createElement('div');
    this.stage.className = 'stage';
    this.svg = document.createElementNS(SVGNS, 'svg');
    this.svg.setAttribute('class', 'tree');
    this.svg.setAttribute('role', 'img');
    this.svg.setAttribute('aria-label', 'رسم شجرة العائلة؛ القائمة تعرض الأشخاص أنفسهم نصًا');
    this.vp = document.createElementNS(SVGNS, 'g');
    this.svg.append(this.vp);
    this.stage.append(this.svg);
    host.append(this.stage);
    this.view = { x: 0, y: 0, k: 1 };
    this.highlight = null;
  }
  /** @param {{nodes:Array<object>, collapsed:Record<number,number>}} data  @param {ReturnType<import('./layout.mjs').layout>} lay */
  draw(data, lay) {
    this.data = data; this.lay = lay;
    const byId = new Map(data.nodes.map(n => [n.id, n]));
    const { w, h } = NODE;
    let out = '<g class="edges">';
    for (const [p, c] of lay.edges) {
      const a = lay.pos.get(p), b = lay.pos.get(c), my = (a.y + h / 2 + b.y - h / 2) / 2;
      out += `<path d="M${a.x} ${a.y + h / 2}V${my}H${b.x}V${b.y - h / 2}"/>`;
    }
    out += '</g><g class="nodes">';
    for (const [id, p] of lay.pos) {
      const n = byId.get(id), father = n.parent != null ? byId.get(n.parent) : null;
      const state = !n.alive ? 'dd' : n.registered ? 'rg' : 'ng';
      const stateLabel = !n.alive ? 'متوفى، رحمه الله' : n.registered ? 'مسجّل في قُربى' : 'لم ينضم بعد';
      const more = data.collapsed[id];
      out += `<g class="n ${state}${id === this.highlight ? ' hl' : ''}" data-id="${id}" transform="translate(${p.x - w / 2} ${p.y - h / 2})">`
        + `<title>${esc(n.name)}${father ? ` ${n.gender === 'f' ? 'بنت' : 'بن'} ${esc(father.name)}` : ''}، ${stateLabel}</title>`
        + `<rect class="card" width="${w}" height="${h}"/>`
        + `<text class="name" x="${w / 2}" y="22">${esc(n.name)}</text>`
        + (father ? `<text class="sub" x="${w / 2}" y="40">${n.gender === 'f' ? 'بنت' : 'بن'} ${esc(father.name)}</text>` : '')
        + (state === 'dd' ? `<rect class="mk" x="${w - 14}" y="8" width="7" height="7" transform="rotate(45 ${w - 10.5} 11.5)"/>` : `<circle class="mk" cx="${w - 11}" cy="12" r="4"/>`)
        + (more ? `<g class="more" data-expand="${id}"><rect x="${w / 2 - 18}" y="${h - 2}" width="36" height="18"/><text x="${w / 2}" y="${h + 11}">+${more}</text></g>` : '')
        + '</g>';
    }
    out += '</g>';
    this.vp.innerHTML = out;
    const pad = 24;
    this.svg.setAttribute('width', lay.width + 2 * pad); this.svg.setAttribute('height', lay.height + 2 * pad + 20);
    this.vp.setAttribute('transform', `translate(${pad} ${pad})`); this.pad = pad;
    this.applyView();
  }
  setView(x, y, k) { this.view = { x, y, k }; this.applyView(); }
  applyView() { const { x, y, k } = this.view; this.stage.style.transform = `translate(${x}px, ${y}px) scale(${k})`; }
  /** Centre a person on screen and highlight him (B4). */
  focus(id, k = this.view.k) {
    const p = this.lay.pos.get(id); if (!p) return false;
    const r = this.host.getBoundingClientRect();
    if (this.highlight != null) this.vp.querySelector(`.n[data-id="${this.highlight}"]`)?.classList.remove('hl');
    this.highlight = id;
    this.vp.querySelector(`.n[data-id="${id}"]`)?.classList.add('hl');
    this.setView(r.width / 2 - (p.x + this.pad) * k, r.height / 2 - (p.y + this.pad) * k, k);
    return true;
  }
}
