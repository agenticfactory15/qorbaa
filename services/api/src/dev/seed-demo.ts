import type { Pool } from 'pg';
import { normalizeName } from '@qurba/arabic';
import { createPool, migrate, tx } from '../db/db';
import { refreshAll } from '../kinship/graph';
import { InvitesService } from '../invites/invites.service';

// A small invented family for trying the personal invitation (D-057: no real family data).
// Usage: DATABASE_URL=… node dist/dev/seed-demo.js  → prints one invitation link.
export interface Demo { inviterAccountId: string; persons: Record<string, string>; family: string }

export async function seedDemo(pool: Pool): Promise<Demo> {
  return tx(pool, async c => {
    const family = 'الاصطناعي';
    const g = await c.query<{ id: string }>(`insert into kin_group (kind, name) values ('family', $1) returning id`, [family]);
    const persons: Record<string, string> = {};
    const records: Record<string, string> = {};
    const add = async (key: string, given: string, gender: 'm' | 'f', father?: string, life: 'alive' | 'deceased' | 'unknown' = 'alive') => {
      const p = await c.query<{ id: string }>('insert into person (gender, life_status) values ($1, $2) returning id', [gender, life]);
      const id = p.rows[0]!.id;
      await c.query('insert into person_name (person_id, given, family, search_key) values ($1, $2, $3, $4)', [id, given, family, normalizeName(given)]);
      const r = await c.query<{ id: string }>(`insert into person_record (person_id, source) values ($1, 'user') returning id`, [id]);
      await c.query(`insert into membership (person_id, group_id, basis) values ($1, $2, 'lineage')`, [id, g.rows[0]!.id]);
      persons[key] = id; records[key] = r.rows[0]!.id;
      if (father) await c.query(`insert into relation (type, from_record, to_record) values ('PARENT_OF', $1, $2)`, [records[father], records[key]]);
    };
    await add('founder', 'إبراهيم', 'm', undefined, 'deceased');
    await add('saad', 'سعد', 'm', 'founder', 'deceased');
    await add('abdullah', 'عبدالله', 'm', 'founder');
    await add('khalid', 'خالد', 'm', 'saad');
    await add('fahd', 'فهد', 'm', 'abdullah');
    await add('noura', 'نورة', 'f', 'abdullah');
    await add('salman', 'سلمان', 'm', 'khalid');
    const acc = await c.query<{ id: string }>('insert into account default values returning id');
    await c.query('update person set account_id = $1 where id = $2', [acc.rows[0]!.id, persons.khalid]);
    await refreshAll(c);
    return { inviterAccountId: acc.rows[0]!.id, persons, family };
  });
}

if (require.main === module) {
  void (async () => {
    const pool = createPool();
    try {
      await migrate(pool);
      const demo = await seedDemo(pool);
      const token = await new InvitesService(pool).createPersonal(demo.inviterAccountId, demo.persons.fahd!, 'فهد');
      const origin = process.env.WEB_ORIGIN ?? 'http://localhost:5173';
      console.log(`Invitation from خالد to فهد (father's name: عبدالله):\n${origin}/i/${token}`);
    } finally {
      await pool.end();
    }
  })();
}
