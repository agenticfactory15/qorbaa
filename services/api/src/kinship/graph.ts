import type { Pool, PoolClient } from 'pg';

// Component ids and graph versions (DATA-MODEL §3.5). Called in the same transaction as every relation change,
// so a stale permission can never be served (Spike A, A3: 0 stale in 30,000 checks).

type Db = Pool | PoolClient;

/** Recomputes the components containing these persons (a merge or a split) and bumps their graph versions. */
export async function refreshComponents(c: Db, personIds: string[]): Promise<void> {
  const done = new Set<string>();
  for (const seed of personIds) {
    if (done.has(seed)) continue;
    const r = await c.query<{ id: string; old: string | null }>(
      `with recursive comp(id) as (
         select $1::uuid
         union
         select case when l.a = comp.id then l.b else l.a end from person_link l join comp on l.a = comp.id or l.b = comp.id
       )
       select p.id, p.component_id as old from comp join person p on p.id = comp.id`,
      [seed],
    );
    const ids = r.rows.map(x => x.id);
    ids.forEach(id => done.add(id));
    const olds = [...new Set(r.rows.map(x => x.old).filter((x): x is string => !!x))];
    const nc = await c.query<{ id: string }>('insert into kin_graph (component_id) values (gen_random_uuid()) returning component_id as id');
    await c.query('update person set component_id = $1 where id = any($2::uuid[])', [nc.rows[0]!.id, ids]);
    // Old components lose members: bump their versions so their caches are dropped too.
    if (olds.length) {
      await c.query('delete from kin_graph g where g.component_id = any($1::uuid[]) and not exists (select 1 from person p where p.component_id = g.component_id)', [olds]);
      await c.query('update kin_graph set version = version + 1, updated_at = now() where component_id = any($1::uuid[])', [olds]);
    }
  }
}

/** The persons on both ends of a relation. */
export async function relationPersons(c: Db, relationId: string): Promise<string[]> {
  const r = await c.query<{ a: string; b: string }>(
    `select fp.person_id as a, tp.person_id as b from relation r join person_record fp on fp.id = r.from_record join person_record tp on tp.id = r.to_record where r.id = $1`,
    [relationId],
  );
  return r.rows[0] ? [r.rows[0].a, r.rows[0].b] : [];
}

/** Every person, e.g. after a seed or an import. */
export async function refreshAll(c: Db): Promise<void> {
  const r = await c.query<{ id: string }>('select id from person');
  await refreshComponents(c, r.rows.map(x => x.id));
}
