// Loads a synthetic tree (tools/synth-tree) into the spike database.
import pg from 'pg';
import { generate } from '@qurba/synth-tree/src/generate.mjs';
import { readFileSync } from 'node:fs';

export const PG = { host: '/tmp', port: 54329, user: 'spike', database: 'postgres' };

export async function load(size, seed = 1448) {
  const { persons, relations } = generate({ size, seed });
  const c = new pg.Client(PG); await c.connect();
  await c.query(readFileSync(new URL('./schema.sql', import.meta.url), 'utf8'));
  const chunk = (a, n) => Array.from({ length: Math.ceil(a.length / n) }, (_, i) => a.slice(i * n, i * n + n));
  for (const part of chunk(persons, 5000)) {
    await c.query(`INSERT INTO person (id, gender, gen, birth_year, life_status, registered) SELECT * FROM unnest($1::int[], $2::char[], $3::int[], $4::int[], $5::text[], $6::bool[])`,
      [part.map(p => p.id), part.map(p => p.gender), part.map(p => p.gen), part.map(p => p.birth_year), part.map(p => p.life_status), part.map(p => p.registered)]);
  }
  const rows = relations.map(r => r.type === 'PARENT_OF' ? ['P', r.from, r.to] : r.type === 'NURSED_BY' ? ['M', r.to, r.from] : ['S', Math.min(r.from, r.to), Math.max(r.from, r.to)]);
  for (const [i, part] of chunk(rows, 5000).entries()) {
    const base = i * 5000;
    await c.query(`INSERT INTO relation (id, kind, from_id, to_id, status) SELECT * FROM unnest($1::int[], $2::char[], $3::int[], $4::int[], $5::text[])`,
      [part.map((_, j) => base + j + 1), part.map(r => r[0]), part.map(r => r[1]), part.map(r => r[2]), relations.slice(base, base + part.length).map(r => r.status)]);
  }
  await c.query('ANALYZE');
  await c.end();
  return { persons, relations };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const size = Number(process.argv[2] ?? 10000);
  const t = Date.now(); await load(size);
  console.log(`loaded ${size} persons in ${Date.now() - t} ms`);
}
