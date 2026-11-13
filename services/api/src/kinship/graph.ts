import type { Pool, PoolClient } from 'pg';

// Component ids and graph versions (DATA-MODEL §3.5). Called in the same transaction as every relation change,
// so a stale permission can never be served (Spike A, A3: 0 stale in 30,000 checks).

type Db = Pool | PoolClient;

/** Tables that remember which family (component) a row belongs to. Re-pointed when two families merge. */
const COMPONENT_REFS = ['post', 'fund', 'invite', 'import_batch', 'content_report'];

/**
 * Recomputes the components containing these persons (a merge or a split) and bumps their graph versions.
 * Component ids are **stable**: after a split the larger part keeps the old id; after a merge the id held by most members
 * survives and every stored reference to the absorbed ids (posts, fund, family links, imports, reports) is re-pointed in
 * the same transaction. So adding a son never makes the family's news or fund disappear.
 */
export async function refreshComponents(c: Db, personIds: string[]): Promise<void> {
  const done = new Set<string>();
  const sets: { ids: string[]; olds: Map<string, number> }[] = [];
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
    const olds = new Map<string, number>();
    for (const x of r.rows) { done.add(x.id); if (x.old) olds.set(x.old, (olds.get(x.old) ?? 0) + 1); }
    sets.push({ ids: r.rows.map(x => x.id), olds });
  }
  // Each old id goes to the set that holds most of its members; every set keeps at most one old id.
  const owner = new Map<string, number>();
  for (const [i, set] of sets.entries()) for (const [old, n] of set.olds) {
    const cur = owner.get(old);
    if (cur === undefined || sets[cur]!.olds.get(old)! < n) owner.set(old, i);
  }
  const touched = new Set<string>();
  for (const [i, set] of sets.entries()) {
    const mine = [...set.olds.entries()].filter(([old]) => owner.get(old) === i).sort((a, b) => b[1] - a[1]);
    let id = mine[0]?.[0];
    if (!id) id = (await c.query<{ id: string }>('insert into kin_graph (component_id) values (gen_random_uuid()) returning component_id as id')).rows[0]!.id;
    await c.query('update person set component_id = $1 where id = any($2::uuid[]) and component_id is distinct from $1', [id, set.ids]);
    touched.add(id);
    // A merge: the other old ids held by this set disappear into it; re-point what referred to them.
    for (const [old] of mine.slice(1)) {
      for (const t of COMPONENT_REFS) await c.query(`update ${t} set component_id = $1 where component_id = $2`, [id, old]);
      touched.add(old);
    }
    for (const old of set.olds.keys()) touched.add(old);
  }
  const all = [...touched];
  await c.query('delete from kin_graph g where g.component_id = any($1::uuid[]) and not exists (select 1 from person p where p.component_id = g.component_id)', [all]);
  // Every component that changed gets a new version, so cached engines and permissions are dropped (D-045).
  await c.query('update kin_graph set version = version + 1, updated_at = now() where component_id = any($1::uuid[])', [all]);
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
