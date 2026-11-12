// Builds the one-person-at-a-time mobile tree trial (owner feedback 2026-11-12: pan and zoom get people lost on a phone).
// Synthetic data only, invented names (D-057). Output: focus/dist.html, published as a private artifact.
import { readFileSync, writeFileSync } from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';
import { generate } from '@qurba/synth-tree/src/generate.mjs';

process.removeAllListeners('warning');
const here = p => new URL(p, import.meta.url);
const { persons, relations } = generate({ size: 10000, seed: 1448 });
const byId = new Map(persons.map(p => [p.id, p]));
const father = new Map();
for (const r of relations) if (r.type === 'PARENT_OF' && r.status === 'confirmed' && byId.get(r.from).gender === 'm') father.set(r.to, r.from);
// The family's own line: everyone born into it (wives from other families appear in their own families' trees).
// Keep a person only if his whole line of fathers is confirmed (ids grow by generation, so one pass is enough).
const kept = new Set();
const born = persons.filter(p => p.family === 'الاصطناعي' && (p.gen === 0 || kept.has(father.get(p.id))) && kept.add(p.id));
const kids = new Map(); for (const p of born) if (father.has(p.id)) (kids.get(father.get(p.id)) ?? kids.set(father.get(p.id), []).get(father.get(p.id))).push(p.id);
const maxGen = Math.max(...born.map(p => p.gen));
const me = born.find(p => p.gender === 'm' && p.gen === maxGen - 2 && (kids.get(p.id)?.length ?? 0) >= 3 && (kids.get(father.get(p.id))?.length ?? 0) >= 4 && p.life_status === 'alive');
const data = { me: me.id, p: born.map(p => [p.id, p.given, p.gender, p.life_status === 'alive' ? 1 : 0, p.registered ? 1 : 0, father.get(p.id) ?? 0]) };

let html = readFileSync(here('./page.html'), 'utf8');
html = html.replace('/*TOKENS*/', readFileSync(here('../../../packages/tokens/dist/tokens.css'), 'utf8'))
  .replace('/*ARABIC*/', stripTypeScriptTypes(readFileSync(here('../../../packages/arabic/src/index.ts'), 'utf8')).replace(/^export /gm, ''))
  .replace('/*DATA*/', JSON.stringify(data));
writeFileSync(here('./dist.html'), html);
console.log('persons', born.length, 'me', me.id, me.given, 'size', (html.length / 1024).toFixed(0), 'KB');
