// Development only: loads the invented 10,000-person family from tools/synth-tree (D-057: no real data) into DATABASE_URL,
// marks one living man as the inviter, and prints a personal invitation link for one of his relatives.
// Usage: pnpm --filter @qurba/api build && DATABASE_URL=… node scripts/seed-large.mjs [size]
import { createRequire } from 'node:module';
import { createHash, randomBytes } from 'node:crypto';
import { generate } from '../../../tools/synth-tree/src/generate.mjs';

const require = createRequire(import.meta.url);
const { createPool, migrate } = require('../dist/db/db.js');
const { refreshAll } = require('../dist/kinship/graph.js');
const { normalizeName } = require('@qurba/arabic');

const size = Number(process.argv[2] ?? 10000);
const pool = createPool();
await migrate(pool);
const { persons, relations } = generate({ size, seed: 1448 });
const c = await pool.connect();
const t0 = Date.now();
try {
  await c.query('begin');
  const groups = new Map();
  for (const f of new Set(persons.map(p => p.family))) groups.set(f, (await c.query(`insert into kin_group (kind, name) values ('family', $1) returning id`, [f])).rows[0].id);
  const pid = new Map(), rid = new Map();
  for (let i = 0; i < persons.length; i += 1000) {
    const chunk = persons.slice(i, i + 1000);
    const ps = (await c.query(`insert into person (gender, life_status, birth_calendar, birth_year, birth_precision)
      select * from unnest($1::text[], $2::text[], $3::text[], $4::int[], $5::text[]) returning id`,
      [chunk.map(p => p.gender), chunk.map(p => p.life_status), chunk.map(() => 'greg'), chunk.map(p => p.birth_year), chunk.map(() => 'approx')])).rows;
    chunk.forEach((p, j) => pid.set(p.id, ps[j].id));
    await c.query(`insert into person_name (person_id, given, family, search_key) select * from unnest($1::uuid[], $2::text[], $3::text[], $4::text[])`,
      [chunk.map(p => pid.get(p.id)), chunk.map(p => p.given), chunk.map(p => p.family), chunk.map(p => normalizeName(p.given))]);
    const rs = (await c.query(`insert into person_record (person_id, source) select unnest($1::uuid[]), 'user' returning id, person_id`, [chunk.map(p => pid.get(p.id))])).rows;
    const byPerson = new Map(rs.map(r => [r.person_id, r.id]));
    chunk.forEach(p => rid.set(p.id, byPerson.get(pid.get(p.id))));
    await c.query(`insert into membership (person_id, group_id, basis) select unnest($1::uuid[]), unnest($2::uuid[]), 'lineage'`,
      [chunk.map(p => pid.get(p.id)), chunk.map(p => groups.get(p.family))]);
  }
  for (let i = 0; i < relations.length; i += 2000) {
    const chunk = relations.slice(i, i + 2000);
    await c.query(`insert into relation (type, from_record, to_record, status) select * from unnest($1::text[], $2::uuid[], $3::uuid[], $4::text[])`,
      [chunk.map(r => r.type), chunk.map(r => rid.get(r.from)), chunk.map(r => rid.get(r.to)), chunk.map(r => r.status)]);
  }
  await c.query(`insert into nursing (relation_id) select id from relation where type = 'NURSED_BY'`);
  await refreshAll(c);
  // An inviter (a registered living man of the main family) and an invitation for his brother's son or any close male relative.
  const main = persons.filter(p => p.family === 'الاصطناعي' && p.gender === 'm' && p.life_status === 'alive' && p.gen >= 5);
  const inviter = main[0];
  const acc = (await c.query('insert into account default values returning id')).rows[0].id;
  await c.query('update person set account_id = $1 where id = $2', [acc, pid.get(inviter.id)]);
  const father = new Map(relations.filter(r => r.type === 'PARENT_OF' && r.status === 'confirmed' && persons[r.from - 1].gender === 'm').map(r => [r.to, r.from]));
  const invitee = main.find(p => p.id !== inviter.id && father.has(p.id) && father.has(father.get(p.id)));
  const token = randomBytes(32).toString('base64url');
  await c.query(`insert into invite (kind, person_record_id, inviter_account_id, invitee_display_name, token_hash, expires_at)
    values ('personal', $1, $2, $3, $4, now() + interval '14 days')`, [rid.get(invitee.id), acc, invitee.given, createHash('sha256').update(token).digest('hex')]);
  await c.query('commit');
  console.log(`loaded ${persons.length} persons, ${relations.length} relations in ${Date.now() - t0} ms`);
  console.log(`Invitation for ${invitee.given} (father's name: ${persons[father.get(invitee.id) - 1].given}):`);
  console.log(`${(process.env.APP_ORIGIN ?? 'http://localhost:5173')}/i/${token}`);
} catch (e) { await c.query('rollback'); throw e; } finally { c.release(); await pool.end(); }
