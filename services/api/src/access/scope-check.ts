import type { Kinship } from '@qurba/kinship';
import type { Pool } from 'pg';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Collect all person IDs reachable in an in-memory Kinship graph without touching `component_id` or `componentOf`. */
export function kinNodes(kin: Kinship, root: string): string[] {
  if (!kin.has(root)) return [];
  const seen = new Set<string>([root]);
  const q = [root];
  while (q.length) {
    const id = q.shift()!;
    for (const next of [...kin.parents(id), ...kin.children(id), ...kin.marriages(id).map(m => m.spouse)]) {
      if (!seen.has(next)) {
        seen.add(next);
        q.push(next);
      }
    }
  }
  return [...seen];
}

function sharesFamily(a: Set<string> | undefined, b: Set<string>): boolean {
  if (!a || !a.size || !b.size) return false;
  for (const x of a) if (b.has(x)) return true;
  return false;
}

/**
 * Shared C0.2 predicate-3 scope filter without NestJS module cycles.
 * Permits: self, same active lineage family, confirmed close kinship, personal unattached trees, a child of a woman of
 * the viewer's family and anyone whose record the viewer added (D-306), and
 * (when allowUnattachedFamilyNodes=true) unattached nodes reachable without crossing a foreign active lineage family.
 */
export async function inScopeIds(
  pool: Pool,
  kin: Kinship,
  viewerPersonId: string,
  candidateIds: Iterable<string>,
  opts: { allowUnattachedFamilyNodes?: boolean } = {},
): Promise<Set<string>> {
  const out = new Set<string>();
  if (!UUID_RE.test(viewerPersonId)) return out;
  const uniq = [...new Set(candidateIds)].filter(id => UUID_RE.test(id));
  if (!uniq.length) return out;

  const queryIds = [...new Set([viewerPersonId, ...uniq])];
  const aliveRes = await pool.query<{ id: string }>(
    'select id from person where id = any($1::uuid[]) and removed_at is null',
    [queryIds],
  );
  const alive = new Set(aliveRes.rows.map(r => r.id));
  if (!alive.has(viewerPersonId)) return out;

  // #260 REC-13: the viewer's component once, instead of a full traversal per candidate (kin.connected).
  const component = kin.has(viewerPersonId) ? kin.componentOf(viewerPersonId) : new Set<string>();
  const spouseMap = new Map<string, string[]>();
  const motherMap = new Map<string, string>();
  const extraIds = new Set<string>();
  for (const id of uniq) {
    if (!alive.has(id) || id === viewerPersonId || !component.has(id)) continue;
    const spouses = kin.marriages(id).filter(m => !m.ended).map(m => m.spouse).filter(x => UUID_RE.test(x));
    spouseMap.set(id, spouses);
    for (const s of spouses) extraIds.add(s);
    const mother = kin.parents(id).find(p => kin.has(p) && !kin.male(p));
    if (mother && UUID_RE.test(mother)) { motherMap.set(id, mother); extraIds.add(mother); }
  }

  const famMap = new Map<string, Set<string>>();
  const loadFamilies = async (ids: string[]) => {
    if (!ids.length) return;
    const famRes = await pool.query<{ person_id: string; group_id: string }>(
      `select m.person_id, g.id as group_id
         from membership m
         join person p on p.id = m.person_id
         join kin_group g on g.id = m.group_id
        where m.person_id = any($1::uuid[])
          and p.removed_at is null
          and m.basis = 'lineage'
          and m.status = 'active'
          and g.kind = 'family'
          and g.archived_at is null
          and g.merged_into is null`,
      [ids],
    );
    for (const row of famRes.rows) {
      let set = famMap.get(row.person_id);
      if (!set) { set = new Set(); famMap.set(row.person_id, set); }
      set.add(row.group_id);
    }
  };
  const loaded = new Set([...queryIds, ...extraIds]);
  await loadFamilies([...loaded]);
  const viewerFamilies = famMap.get(viewerPersonId) ?? new Set<string>();
  // D-306 (owner, 2026-12-17: «ظاهر في كل الاحوال لاني انا من اضافه»): the people whose record the viewer added himself.
  const mine = await addedBy(pool, viewerPersonId, uniq.filter(id => alive.has(id) && component.has(id)));

  // The same rules as before, cheapest first; a candidate is in scope when any rule holds.
  const pending: string[] = [];
  for (const id of uniq) {
    if (!alive.has(id)) continue;
    if (id === viewerPersonId) { out.add(id); continue; }
    if (!component.has(id)) continue;
    const targetFamilies = famMap.get(id);
    if (sharesFamily(targetFamilies, viewerFamilies)) { out.add(id); continue; }
    if (!viewerFamilies.size && (!targetFamilies || !targetFamilies.size)) { out.add(id); continue; }
    const spouses = spouseMap.get(id) ?? [];
    if (spouses.some(s => sharesFamily(famMap.get(s), viewerFamilies))) { out.add(id); continue; }
    // D-306: a child of a woman of the viewer's family stays in his view when the child follows his father's family.
    const mother = motherMap.get(id);
    if (mother && sharesFamily(famMap.get(mother), viewerFamilies)) { out.add(id); continue; }
    if (mine.has(id)) { out.add(id); continue; }
    if (kin.close(viewerPersonId, id)) { out.add(id); continue; }
    // Direct spouse of a viewer's close or same-family relative sits in the nuclear family tree view.
    if (spouses.some(s => kin.close(viewerPersonId, s))) { out.add(id); continue; }
    if (opts.allowUnattachedFamilyNodes && viewerFamilies.size && (!targetFamilies || !targetFamilies.size)) pending.push(id);
  }
  if (!pending.length) return out;

  // Unattached nodes: every step of the path from the viewer is unattached or in the viewer's family.
  // Paths are computed only for these candidates (not for every node in the tree).
  const pathStepMap = new Map<string, string[]>();
  const stepIds = new Set<string>();
  for (const id of pending) {
    const steps = kin.pathIds(viewerPersonId, id).filter(x => UUID_RE.test(x));
    pathStepMap.set(id, steps);
    for (const s of steps) if (!loaded.has(s)) stepIds.add(s);
  }
  await loadFamilies([...stepIds]);
  for (const id of pending) {
    const steps = pathStepMap.get(id) ?? [];
    if (steps.length > 0 && steps.every(stepId => {
      const stepFam = famMap.get(stepId);
      return !stepFam || !stepFam.size || sharesFamily(stepFam, viewerFamilies);
    })) {
      out.add(id);
    }
  }
  return out;
}

/** Of these people, those whose record was created by the viewer's own account (D-306). */
async function addedBy(pool: Pool, viewerPersonId: string, ids: string[]): Promise<Set<string>> {
  if (!ids.length) return new Set();
  const r = await pool.query<{ person_id: string }>(
    `select distinct pr.person_id from person_record pr join person v on v.id = $2 and v.account_id is not null
      where pr.person_id = any($1::uuid[]) and pr.created_by = v.account_id`,
    [ids, viewerPersonId],
  );
  return new Set(r.rows.map(x => x.person_id));
}

export async function isInScope(
  pool: Pool,
  kin: Kinship,
  viewerPersonId: string,
  targetPersonId: string,
  opts: { allowUnattachedFamilyNodes?: boolean } = {},
): Promise<boolean> {
  if (!UUID_RE.test(targetPersonId)) return false;
  return (await inScopeIds(pool, kin, viewerPersonId, [targetPersonId], opts)).has(targetPersonId);
}
