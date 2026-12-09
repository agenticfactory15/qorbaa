import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { Pool } = require(resolve('services/api/node_modules/pg'));

const dbUrl = process.env.TEST_DATABASE_URL || process.env.DATABASE_URL;
assert.ok(dbUrl && /_test\b/.test(dbUrl), 'TEST_DATABASE_URL pointing to *_test DB is required');
const pool = new Pool({ connectionString: dbUrl, max: 5 });

async function applyMigrations() {
  await pool.query('drop schema public cascade; create schema public;');
  await pool.query('create table if not exists schema_migration (name text primary key, applied_at timestamptz not null default now())');
  const dir = resolve('services/api/migrations');
  const files = readdirSync(dir).filter((f) => /^\d+_.+\.sql$/.test(f)).sort();
  for (const f of files) {
    await pool.query(readFileSync(join(dir, f), 'utf8'));
    await pool.query('insert into schema_migration (name) values ($1)', [f]);
  }
  return files.length;
}

// Proposed deterministic paternal eligibility query (MF6 + Decision 5: returns ALL legitimately eligible paternal apps: family + active parent fakhdh/tribe, cycle-safe, sex-neutral; returns [] when ambiguous/disputed/unverified)
const ELIGIBLE_GROUPS_SQL = `
with recursive active_lineage as (
  select m.group_id
  from membership m
  join kin_group g on g.id = m.group_id
  where m.person_id = $1
    and m.basis = 'lineage'
    and m.status = 'active'
    and g.kind = 'family'
    and g.merged_into is null
    and g.archived_at is null
),
single_family as (
  -- Exactly one verified active paternal family; >1 conflicting active families = genuinely ambiguous -> empty
  select group_id from active_lineage
  where (select count(*) from active_lineage) = 1
),
disputed_check as (
  -- Any disputed paternal PARENT_OF link on this person -> genuinely disputed -> empty
  select exists (
    select 1
    from relation r
    join person_record pr_child on pr_child.id = r.to_record
    join person_record pr_parent on pr_parent.id = r.from_record
    join person pf on pf.id = pr_parent.person_id and pf.gender = 'm'
    where pr_child.person_id = $1
      and r.type = 'PARENT_OF'
      and r.status = 'disputed'
  ) as has_dispute
),
hierarchy(id, kind, parent_group_id, depth, path) as (
  select g.id, g.kind, g.parent_group_id, 0, array[g.id]
  from single_family sf
  join kin_group g on g.id = sf.group_id
  where not (select has_dispute from disputed_check)
  union all
  select p.id, p.kind, p.parent_group_id, h.depth + 1, h.path || p.id
  from hierarchy h
  join kin_group p on p.id = h.parent_group_id
  where h.depth < 5
    and not (p.id = any(h.path))
    and p.merged_into is null
    and p.archived_at is null
    and p.kind in ('fakhdh', 'tribe')
)
select id, kind from hierarchy order by depth asc;
`;

try {
  const migrationCount = await applyMigrations();

  // Create synthetic hierarchy: Tribe -> Fakhdh -> Family1 (active), Family2 (active), ArchivedFamily
  const { rows: [tribe] } = await pool.query(`insert into kin_group (kind, name) values ('tribe', 'قبيلة مثال') returning id`);
  const { rows: [fakhdh] } = await pool.query(`insert into kin_group (kind, name, parent_group_id) values ('fakhdh', 'فخذ مثال', $1) returning id`, [tribe.id]);
  const { rows: [fam1] } = await pool.query(`insert into kin_group (kind, name, parent_group_id) values ('family', 'عائلة مثال الأولى', $1) returning id`, [fakhdh.id]);
  const { rows: [fam2] } = await pool.query(`insert into kin_group (kind, name) values ('family', 'عائلة مثال الثانية') returning id`);
  const { rows: [famArch] } = await pool.query(`insert into kin_group (kind, name) values ('family', 'عائلة مؤرشفة') returning id`);

  // Helper to create person + record
  const mkPerson = async (gender) => {
    const { rows: [p] } = await pool.query(`insert into person (gender) values ($1) returning id`, [gender]);
    const { rows: [pr] } = await pool.query(`insert into person_record (person_id, source) values ($1, 'user') returning id`, [p.id]);
    return { id: p.id, recId: pr.id };
  };

  // Case 1 & 2: Male & Female verified lineage members of fam1 -> BOTH eligible for [fam1, fakhdh, tribe] (legitimate multiple eligibility!)
  const male = await mkPerson('m');
  const female = await mkPerson('f');
  await pool.query(`insert into membership (person_id, group_id, basis, status) values ($1, $3, 'lineage', 'active'), ($2, $3, 'lineage', 'active')`, [male.id, female.id, fam1.id]);

  const maleRes = (await pool.query(ELIGIBLE_GROUPS_SQL, [male.id])).rows;
  const femaleRes = (await pool.query(ELIGIBLE_GROUPS_SQL, [female.id])).rows;
  assert.deepEqual(maleRes.map((r) => r.kind), ['family', 'fakhdh', 'tribe']);
  assert.deepEqual(femaleRes.map((r) => r.kind), ['family', 'fakhdh', 'tribe'], 'MF6.2: sex-neutral paternal eligibility');

  // Case 3: Married-in spouse (basis = 'marriage' only) -> NOT eligible for fam1 app (general Qorbaa fallback)
  const spouse = await mkPerson('f');
  await pool.query(`insert into membership (person_id, group_id, basis, status) values ($1, $2, 'marriage', 'active')`, [spouse.id, fam1.id]);
  const spouseRes = (await pool.query(ELIGIBLE_GROUPS_SQL, [spouse.id])).rows;
  assert.equal(spouseRes.length, 0);

  // Case 4: Ambiguous (2 conflicting active lineage families) -> fallback to general Qorbaa
  const ambig = await mkPerson('m');
  await pool.query(`insert into membership (person_id, group_id, basis, status) values ($1, $2, 'lineage', 'active'), ($1, $3, 'lineage', 'active')`, [ambig.id, fam1.id, fam2.id]);
  const ambigRes = (await pool.query(ELIGIBLE_GROUPS_SQL, [ambig.id])).rows;
  assert.equal(ambigRes.length, 0);

  // Case 5: Disputed paternal relation -> fallback to general Qorbaa
  const father = await mkPerson('m');
  const disputedChild = await mkPerson('m');
  await pool.query(`insert into membership (person_id, group_id, basis, status) values ($1, $2, 'lineage', 'active')`, [disputedChild.id, fam1.id]);
  await pool.query(`insert into relation (type, from_record, to_record, status) values ('PARENT_OF', $1, $2, 'disputed')`, [father.recId, disputedChild.recId]);
  const disputedRes = (await pool.query(ELIGIBLE_GROUPS_SQL, [disputedChild.id])).rows;
  assert.equal(disputedRes.length, 0);

  // Case 6: Archived family -> excluded (insert while active per DB trigger, then archive)
  const archMember = await mkPerson('m');
  await pool.query(`insert into membership (person_id, group_id, basis, status) values ($1, $2, 'lineage', 'active')`, [archMember.id, famArch.id]);
  await pool.query(`update kin_group set archived_at = now() where id = $1`, [famArch.id]);
  const archRes = (await pool.query(ELIGIBLE_GROUPS_SQL, [archMember.id])).rows;
  assert.equal(archRes.length, 0);

  // Case 7: Cycle safety in kin_group.parent_group_id
  const { rows: [cycA] } = await pool.query(`insert into kin_group (kind, name) values ('fakhdh', 'دورة أ') returning id`);
  const { rows: [cycB] } = await pool.query(`insert into kin_group (kind, name, parent_group_id) values ('tribe', 'دورة ب', $1) returning id`, [cycA.id]);
  await pool.query(`update kin_group set parent_group_id = $1 where id = $2`, [cycB.id, cycA.id]);
  const { rows: [famCyc] } = await pool.query(`insert into kin_group (kind, name, parent_group_id) values ('family', 'عائلة دورة', $1) returning id`, [cycA.id]);
  const cycMember = await mkPerson('m');
  await pool.query(`insert into membership (person_id, group_id, basis, status) values ($1, $2, 'lineage', 'active')`, [cycMember.id, famCyc.id]);
  const cycRes = (await pool.query(ELIGIBLE_GROUPS_SQL, [cycMember.id])).rows;
  assert.equal(cycRes.length, 3, 'Cycle guard terminates cleanly without infinite recursion');

  // Case 8: Relationship correction removes eligibility cleanly
  await pool.query(`update membership set status = 'removed' where person_id = $1 and group_id = $2`, [male.id, fam1.id]);
  const afterCorrection = (await pool.query(ELIGIBLE_GROUPS_SQL, [male.id])).rows;
  assert.equal(afterCorrection.length, 0);

  // Case 9: Verify existing admin-scope.ts SQL semantics for family vs fakhdh/tribe
  const adminScopeCheck = async (groupId) =>
    (await pool.query(`select 1 from kin_group where id = $1 and kind = 'family' and merged_into is null and archived_at is null`, [groupId])).rowCount > 0;
  const adminFamilyAllowed = await adminScopeCheck(fam1.id);
  const adminFakhdhAllowed = await adminScopeCheck(fakhdh.id);
  const adminTribeAllowed = await adminScopeCheck(tribe.id);

  const summary = {
    migrationsApplied: migrationCount,
    maleMultiEligible: maleRes.map((r) => r.kind),
    femaleMultiEligible: femaleRes.map((r) => r.kind),
    spouseExcluded: spouseRes.length === 0,
    ambiguousFallbackGeneral: ambigRes.length === 0,
    disputedFallbackGeneral: disputedRes.length === 0,
    archivedExcluded: archRes.length === 0,
    cycleGuardSafe: cycRes.length === 3,
    correctionInvalidates: afterCorrection.length === 0,
    existingAdminScopeReadiness: { family: adminFamilyAllowed, fakhdh: adminFakhdhAllowed, tribe: adminTribeAllowed },
  };
  assert.equal(adminFamilyAllowed, true);
  assert.equal(adminFakhdhAllowed, false);
  assert.equal(adminTribeAllowed, false);

  console.log('E3_RESULTS_JSON=' + JSON.stringify(summary));
} finally {
  await pool.end();
}
