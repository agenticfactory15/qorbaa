// Runs the hand-written cases (cases.mjs) against the reference engine and reports every difference.
import { Kin } from './engine.mjs';
import { persons, edges } from './fixture.mjs';
import { ahmad, sara, noura2, hind, abdulrahman, multiple } from './cases.mjs';

const k = new Kin(persons, edges);
let checks = 0, failures = [];
const eq = (what, o, v, got, want) => { checks++; if (got !== want) failures.push(`${persons[o][0]} → ${persons[v][0]}: ${what} = ${JSON.stringify(got)}, expected ${JSON.stringify(want)}`); };
for (const [viewer, rows] of [[20, ahmad], [21, sara], [38, noura2], [29, hind], [40, abdulrahman]]) {
  for (const [v, title, degree, close, verified, mahram] of rows) {
    if (title !== '-') eq('title', viewer, v, k.title(viewer, v), title);
    eq('degree', viewer, v, k.degree(viewer, v), degree);
    eq('close', viewer, v, k.close(viewer, v), close);
    eq('verified', viewer, v, k.verified(viewer, v), verified);
    if (mahram !== undefined) eq('mahram', viewer, v, k.mahram(viewer, v), mahram);
  }
}
for (const [o, v, titles] of multiple) {
  const got = k.relations(o, v).map(r => r.title);
  for (const t of titles) { checks++; if (!got.includes(t)) failures.push(`${persons[o][0]} → ${persons[v][0]}: missing relation «${t}» in ${JSON.stringify(got)}`); }
}
const pairs = ahmad.length + sara.length + noura2.length + hind.length + abdulrahman.length;
console.log(JSON.stringify({ pairs, checks, failures: failures.length }));
failures.forEach(f => console.log('  ✗ ' + f));
if (failures.length) process.exitCode = 1;
