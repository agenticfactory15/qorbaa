// Builds the one-person-at-a-time mobile tree trial (owner feedback 2026-11-12: pan and zoom get people lost on a phone).
// Synthetic data only, invented names (D-057). Output: focus/dist.html, published as a private artifact.
import { readFileSync, writeFileSync } from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';
import { generate } from '@qurba/synth-tree/src/generate.mjs';

process.removeAllListeners('warning');
const here = p => new URL(p, import.meta.url);
const { persons, relations } = generate({ size: 10000, seed: 1448 });
const byId = new Map(persons.map(p => [p.id, p]));
const father = new Map(), mother = new Map(), marriages = [];
for (const r of relations) {
  if (r.type === 'PARENT_OF' && r.status === 'confirmed') (byId.get(r.from).gender === 'm' ? father : mother).set(r.to, r.from);
  if (r.type === 'SPOUSE_OF') marriages.push([r.from, r.to]);
}
// Everyone born into the family whose whole line of fathers is confirmed (ids grow by generation, so one pass is enough),
// plus the wives who married in from other families (their families are generated in the page on first visit).
const MAIN = 'الاصطناعي';
const kept = new Set();
for (const p of persons) {
  if (p.family === MAIN ? (p.gen === 0 || kept.has(father.get(p.id))) : !father.has(p.id)) kept.add(p.id);
}
const born = persons.filter(p => kept.has(p.id));
const kids = new Map(); for (const p of born) if (father.has(p.id)) (kids.get(father.get(p.id)) ?? kids.set(father.get(p.id), []).get(father.get(p.id))).push(p.id);
const families = [MAIN, ...new Set(born.filter(p => p.family !== MAIN).map(p => p.family))];
const outside = id => byId.get(id)?.family !== MAIN;
const wivesOf = id => marriages.filter(([h]) => h === id).map(([, w]) => w);
const maxGen = Math.max(...born.map(p => p.gen));
const me = born.find(p => p.gender === 'm' && p.family === MAIN && p.gen === maxGen - 2 && p.life_status === 'alive'
  && (kids.get(p.id)?.length ?? 0) >= 3 && (kids.get(father.get(p.id))?.length ?? 0) >= 4 && (kids.get(father.get(father.get(p.id)))?.length ?? 0) >= 3
  && mother.has(p.id) && outside(mother.get(p.id)) && wivesOf(p.id).length && wivesOf(p.id).every(outside));
const data = { me: me.id, f: families, s: marriages.filter(([a, b]) => kept.has(a) && kept.has(b)),
  p: born.map(p => [p.id, p.given, p.gender, p.life_status === 'alive' ? 1 : 0, p.registered ? 1 : 0, father.get(p.id) ?? 0, kept.has(mother.get(p.id)) ? mother.get(p.id) : 0, families.indexOf(p.family)]) };

// Optional persona file (kept outside the repository): names for "you", your father, mother and wife, and the family name.
// Everyone else stays invented. Usage: node focus/build.mjs /path/persona.json
const personaPath = process.argv[2];
if (personaPath) {
  const ps = JSON.parse(readFileSync(personaPath, 'utf8'));
  const name = (id, n) => { const row = data.p.find(r => r[0] === id); row[1] = n; return row; };
  const famIdx = f => { let i = data.f.indexOf(f); if (i < 0) { data.f.push(f); i = data.f.length - 1; } return i; };
  if (ps.family) data.f[0] = ps.family;
  if (ps.me) name(me.id, ps.me)[4] = 1; // the user is, by definition, registered
  if (ps.father) name(father.get(me.id), ps.father);
  if (ps.mother) { const r = name(mother.get(me.id), ps.mother.name); r[7] = famIdx(ps.mother.family); }
  if (ps.wife) { const r = name(wivesOf(me.id)[0], ps.wife.name); r[7] = famIdx(ps.wife.family); }
}
// Light theme only for this trial (owner's request): drop the dark blocks of the token sheet.
const lightTokens = readFileSync(here('../../../packages/tokens/dist/tokens.css'), 'utf8').replace(/@media \(prefers-color-scheme: dark\)[\s\S]*$/, '');
let html = readFileSync(here('./page.html'), 'utf8');
html = html.replace('/*TOKENS*/', lightTokens)
  .replace('/*ARABIC*/', stripTypeScriptTypes(readFileSync(here('../../../packages/arabic/src/index.ts'), 'utf8')).replace(/^export /gm, ''))
  .replace('/*DATA*/', JSON.stringify(data));
writeFileSync(here('./dist.html'), html);
console.log('persons', born.length, 'me', me.id, me.given, 'size', (html.length / 1024).toFixed(0), 'KB');
