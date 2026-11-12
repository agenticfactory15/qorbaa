// Builds the layout window the tree screen would request: a focus person in the middle of a synthetic family,
// his ancestors up 4 generations and the descendants of the top ancestor down to the focus's children (VALIDATION-PLAN B).
import { generate } from '@qurba/synth-tree/src/generate.mjs';
import { mkdirSync, writeFileSync } from 'node:fs';

export function buildWindow(size, target = 500, maxDepth = 6) {
  const { persons, relations } = generate({ size, seed: 1448 });
  const byId = new Map(persons.map(p => [p.id, p]));
  const fatherOf = new Map(), children = new Map(), spouseOf = new Map();
  for (const r of relations) {
    if (r.type === 'PARENT_OF' && r.status === 'confirmed' && byId.get(r.from).gender === 'm') { fatherOf.set(r.to, r.from); (children.get(r.from) ?? children.set(r.from, []).get(r.from)).push(r.to); }
    if (r.type === 'SPOUSE_OF') { spouseOf.set(r.from, r.to); spouseOf.set(r.to, r.from); }
  }
  const maxGen = Math.max(...persons.map(p => p.gen));
  const focus = persons.find(p => p.gen === maxGen - 2 && p.gender === 'm' && (children.get(p.id)?.length ?? 0) >= 3 && fatherOf.has(p.id)) ?? persons[persons.length - 1];
  let top = focus.id; for (let i = 0; i < 4 && fatherOf.has(top); i++) top = fatherOf.get(top);
  // patrilineal descendants of the top ancestor (the family tree view), breadth-first until the target size; deeper branches start collapsed
  const nodes = [], expanded = new Set(), collapsedCounts = {};
  const queue = [[top, 0]];
  while (queue.length) {
    const [id, depth] = queue.shift();
    const p = byId.get(id);
    nodes.push({ id, name: `${p.given}`, gender: p.gender, alive: p.life_status === 'alive', registered: p.registered, parent: fatherOf.get(id) ?? null, depth });
    const kids = children.get(id) ?? [];
    if (nodes.length + queue.length + kids.length <= target && depth < maxDepth) { expanded.add(id); for (const k of kids) queue.push([k, depth + 1]); }
    else if (kids.length) collapsedCounts[id] = kids.length;
  }
  // children available to expand later (for B3): one level below each collapsed node
  const more = {};
  for (const id of Object.keys(collapsedCounts)) more[id] = (children.get(Number(id)) ?? []).map(k => { const p = byId.get(k); return { id: k, name: p.given, gender: p.gender, alive: p.life_status === 'alive', registered: p.registered, parent: Number(id) }; });
  return { size, focus: focus.id, top, nodes, collapsedCounts, more };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  mkdirSync(new URL('./data/', import.meta.url), { recursive: true });
  for (const size of [10000, 100000]) {
    const w = buildWindow(size);
    writeFileSync(new URL(`./data/window-${size}.js`, import.meta.url), `window.TREE_WINDOW = ${JSON.stringify(w)};\n`);
    console.log(size, 'window nodes', w.nodes.length, 'collapsed branches', Object.keys(w.collapsedCounts).length);
  }
}
