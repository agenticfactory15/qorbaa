// #260 REC-13: the faster scope filter must return exactly the same set as the previous algorithm (kept below as the
// oracle, verbatim from 3d88798 except its name). Pure in-memory: synthetic tree (D-057), fake pool, no database.
import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { Kinship, type Edge } from '@qurba/kinship';
import type { Pool } from 'pg';
import { inScopeIds } from '../src/access/scope-check';
// @ts-expect-error untyped synthetic generator (tools/synth-tree)
import { generate, rng } from '../../../tools/synth-tree/src/generate.mjs';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
function sharesFamily(a: Set<string> | undefined, b: Set<string>): boolean {
  if (!a || !a.size || !b.size) return false;
  for (const x of a) if (b.has(x)) return true;
  return false;
}
async function oracleInScopeIds(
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

  const pathStepMap = new Map<string, string[]>();
  const spouseMap = new Map<string, string[]>();
  const motherMap = new Map<string, string>();
  const extraIds = new Set<string>();
  for (const id of uniq) {
    if (!alive.has(id) || id === viewerPersonId || !kin.has(id) || !kin.connected(viewerPersonId, id)) continue;
    const spouses = kin.marriages(id).filter(m => !m.ended).map(m => m.spouse).filter(x => UUID_RE.test(x));
    spouseMap.set(id, spouses);
    for (const s of spouses) extraIds.add(s);
    // D-306 (added after 3d88798): the mother, for the rule on a child of a woman of the viewer's family.
    const mother = kin.parents(id).find(p => kin.has(p) && !kin.male(p));
    if (mother && UUID_RE.test(mother)) { motherMap.set(id, mother); extraIds.add(mother); }
    if (opts.allowUnattachedFamilyNodes) {
      const steps = kin.path(viewerPersonId, id).map(s => s.id).filter(x => UUID_RE.test(x));
      pathStepMap.set(id, steps);
      for (const s of steps) extraIds.add(s);
    }
  }

  const famQueryIds = [...new Set([...queryIds, ...extraIds])];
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
    [famQueryIds],
  );
  const famMap = new Map<string, Set<string>>();
  for (const row of famRes.rows) {
    let set = famMap.get(row.person_id);
    if (!set) { set = new Set(); famMap.set(row.person_id, set); }
    set.add(row.group_id);
  }
  const viewerFamilies = famMap.get(viewerPersonId) ?? new Set<string>();

  for (const id of uniq) {
    if (!alive.has(id)) continue;
    if (id === viewerPersonId) { out.add(id); continue; }
    if (!kin.has(id) || !kin.connected(viewerPersonId, id)) continue;
    if (kin.close(viewerPersonId, id)) { out.add(id); continue; }
    // Direct spouse of a viewer's close or same-family relative sits in the nuclear family tree view.
    const spouses = spouseMap.get(id) ?? [];
    if (spouses.some(s => kin.close(viewerPersonId, s) || sharesFamily(famMap.get(s), viewerFamilies))) {
      out.add(id);
      continue;
    }
    const mother = motherMap.get(id);
    if (mother && sharesFamily(famMap.get(mother), viewerFamilies)) { out.add(id); continue; }
    const targetFamilies = famMap.get(id);
    if (sharesFamily(targetFamilies, viewerFamilies)) { out.add(id); continue; }
    if (!viewerFamilies.size && (!targetFamilies || !targetFamilies.size)) { out.add(id); continue; }
    if (opts.allowUnattachedFamilyNodes && viewerFamilies.size && (!targetFamilies || !targetFamilies.size)) {
      const steps = pathStepMap.get(id) ?? [];
      if (steps.length > 0 && steps.every(stepId => {
        const stepFam = famMap.get(stepId);
        return !stepFam || !stepFam.size || sharesFamily(stepFam, viewerFamilies);
      })) {
        out.add(id);
      }
    }
  }
  return out;
}

function world(size: number, seed: number) {
  const { persons, relations } = generate({ size, seed });
  const r = rng(seed + 7);
  const id = new Map<number, string>(persons.map((p: { id: number }) => [p.id, randomUUID()]));
  const edges: Edge[] = relations.filter((x: { status: string; type: string }) => x.status === 'confirmed' && x.type !== 'NURSED_BY')
    .map((x: { type: string; from: number; to: number }) => ({ kind: x.type === 'SPOUSE_OF' ? 'S' : 'P', from: id.get(x.from)!, to: id.get(x.to)!, status: 'confirmed' as const }));
  const kin = new Kinship(persons.map((p: { id: number; gender: 'm' | 'f' }) => [id.get(p.id)!, p.gender]), edges);
  // Mixed memberships: the home family, a few other families, unattached people, some in two families, some removed.
  const fam = new Map<string, string[]>();
  const removed = new Set<string>();
  for (const p of persons as { id: number; family: string }[]) {
    const x = r(), pid = id.get(p.id)!;
    if (x < 0.05) removed.add(pid);
    const groups = x < 0.55 ? [p.family] : x < 0.7 ? ['g' + Math.floor(r() * 4)] : x < 0.75 ? [p.family, 'g1'] : [];
    if (groups.length) fam.set(pid, groups);
  }
  const pool = { query: async (sql: string, [ids]: [string[]]) => ({
    // D-306: nobody in this synthetic world was added by the viewer's account (that rule has its own API test).
    rows: sql.includes('created_by') ? [] : sql.includes('membership')
      ? ids.filter(x => !removed.has(x)).flatMap(x => (fam.get(x) ?? []).map(g => ({ person_id: x, group_id: g })))
      : ids.filter(x => !removed.has(x)).map(x => ({ id: x })),
  }) } as unknown as Pool;
  return { kin, pool, ids: [...id.values()], r };
}

describe('#260 REC-13 scope filter equivalence', () => {
  for (const seed of [1448, 7, 99]) {
    it(`same result as the previous algorithm (seed ${seed})`, async () => {
      const { kin, pool, ids, r } = world(900, seed);
      let excluded = 0, included = 0;
      for (let v = 0; v < 6; v++) {
        const viewer = ids[Math.floor(r() * ids.length)]!;
        const candidates = [...ids.filter(() => r() < 0.6), 'not-a-uuid', randomUUID()];
        for (const allowUnattachedFamilyNodes of [false, true]) {
          const want = await oracleInScopeIds(pool, kin, viewer, candidates, { allowUnattachedFamilyNodes });
          const got = await inScopeIds(pool, kin, viewer, candidates, { allowUnattachedFamilyNodes });
          expect([...got].sort()).toEqual([...want].sort());
          excluded += candidates.length - want.size; included += want.size;
        }
      }
      // The fixture must exercise both outcomes, not a trivial all-in or all-out.
      expect(excluded).toBeGreaterThan(0);
      expect(included).toBeGreaterThan(0);
    });
  }
});
