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

// Hardened deterministic paternal eligibility query (E3 v2):
// 1. Does NOT treat membership.basis = 'lineage' alone as sufficient:
//    - Rejects if >1 active lineage family (ambiguous)
//    - Rejects if any disputed OR unconfirmed paternal PARENT_OF link exists
//    - Rejects if an open/paused/rejected verification_case exists for this person
//    - Rejects if a confirmed father exists in a DIFFERENT active lineage family (mistakenly recorded lineage row)
// 2. Detects cycles in kin_group.parent_group_id and EXCLUDES corrupt cyclic parent hierarchies (never returns cyclic ancestors as valid eligible apps).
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
  select group_id from active_lineage
  where (select count(*) from active_lineage) = 1
),
integrity_checks as (
  select
    -- Any disputed or unconfirmed paternal PARENT_OF link -> untrusted
    exists (
      select 1
      from relation r
      join person_record pr_child on pr_child.id = r.to_record
      join person_record pr_parent on pr_parent.id = r.from_record
      join person pf on pf.id = pr_parent.person_id and pf.gender = 'm'
      where pr_child.person_id = $1
        and r.type = 'PARENT_OF'
        and r.status in ('disputed', 'unconfirmed')
    ) as has_unverified_paternal_link,
    -- Any pending/open/paused/rejected verification case on this person -> untrusted
    exists (
      select 1
      from verification_case vc
      where vc.target_person_id = $1
        and vc.state in ('open', 'paused', 'rejected')
    ) as has_unverified_case,
    -- Confirmed father exists in a DIFFERENT active lineage family -> mistaken lineage row!
    exists (
      select 1
      from relation r
      join person_record pr_child on pr_child.id = r.to_record
      join person_record pr_parent on pr_parent.id = r.from_record
      join person pf on pf.id = pr_parent.person_id and pf.gender = 'm'
      join membership fm on fm.person_id = pf.id and fm.basis = 'lineage' and fm.status = 'active'
      join kin_group fg on fg.id = fm.group_id and fg.kind = 'family' and fg.merged_into is null and fg.archived_at is null
      where pr_child.person_id = $1
        and r.type = 'PARENT_OF'
        and r.status = 'confirmed'
        and fm.group_id <> (select group_id from single_family)
    ) as has_father_family_mismatch
),
walk(id, kind, parent_group_id, depth, path, hit_cycle) as (
  select g.id, g.kind, g.parent_group_id, 0, array[g.id], false
  from single_family sf
  join kin_group g on g.id = sf.group_id
  cross join integrity_checks ic
  where not ic.has_unverified_paternal_link
    and not ic.has_unverified_case
    and not ic.has_father_family_mismatch
  union all
  select p.id, p.kind, p.parent_group_id, w.depth + 1, w.path || p.id, (p.id = any(w.path))
  from walk w
  join kin_group p on p.id = w.parent_group_id
  where not w.hit_cycle
    and w.depth < 6
    and p.merged_into is null
    and p.archived_at is null
    and p.kind in ('fakhdh', 'tribe')
),
cycle_flag as (
  select coalesce(bool_or(hit_cycle), false) as has_cycle from walk
)
-- If the parent hierarchy contains a cycle, reject the corrupt parent ancestors (return only depth = 0 family, or mark hierarchy corrupt)
select w.id, w.kind, (select has_cycle from cycle_flag) as hierarchy_corrupt
from walk w
where not w.hit_cycle
  and (w.depth = 0 or not (select has_cycle from cycle_flag))
order by w.depth asc;
`;

try {
  const migrationCount = await applyMigrations();

  const { rows: [tribe] } = await pool.query(`insert into kin_group (kind, name) values ('tribe', 'قبيلة مثال') returning id`);
  const { rows: [fakhdh] } = await pool.query(`insert into kin_group (kind, name, parent_group_id) values ('fakhdh', 'فخذ مثال', $1) returning id`, [tribe.id]);
  const { rows: [fam1] } = await pool.query(`insert into kin_group (kind, name, parent_group_id) values ('family', 'عائلة مثال الأولى', $1) returning id`, [fakhdh.id]);
  const { rows: [fam2] } = await pool.query(`insert into kin_group (kind, name) values ('family', 'عائلة مثال الثانية') returning id`);
  const { rows: [famArch] } = await pool.query(`insert into kin_group (kind, name) values ('family', 'عائلة مؤرشفة') returning id`);

  const mkPerson = async (gender) => {
    const { rows: [p] } = await pool.query(`insert into person (gender) values ($1) returning id`, [gender]);
    const { rows: [pr] } = await pool.query(`insert into person_record (person_id, source) values ($1, 'user') returning id`, [p.id]);
    return { id: p.id, recId: pr.id };
  };

  // 1 & 2. Verified male & female with confirmed father in fam1 -> BOTH eligible for [family, fakhdh, tribe]
  const father1 = await mkPerson('m');
  const male = await mkPerson('m');
  const female = await mkPerson('f');
  await pool.query(`insert into membership (person_id, group_id, basis, status) values ($1,$4,'lineage','active'), ($2,$4,'lineage','active'), ($3,$4,'lineage','active')`, [father1.id, male.id, female.id, fam1.id]);
  await pool.query(`insert into relation (type, from_record, to_record, status) values ('PARENT_OF',$1,$2,'confirmed'), ('PARENT_OF',$1,$3,'confirmed')`, [father1.recId, male.recId, female.recId]);

  const maleRes = (await pool.query(ELIGIBLE_GROUPS_SQL, [male.id])).rows;
  const femaleRes = (await pool.query(ELIGIBLE_GROUPS_SQL, [female.id])).rows;
  assert.deepEqual(maleRes.map((r) => r.kind), ['family', 'fakhdh', 'tribe']);
  assert.deepEqual(femaleRes.map((r) => r.kind), ['family', 'fakhdh', 'tribe']);

  // 3. Mistakenly recorded lineage row (child has lineage in fam1, but confirmed father is in fam2!) -> REJECTED
  const father2 = await mkPerson('m');
  const mistakenChild = await mkPerson('m');
  await pool.query(`insert into membership (person_id, group_id, basis, status) values ($1,$3,'lineage','active'), ($2,$4,'lineage','active')`, [father2.id, mistakenChild.id, fam2.id, fam1.id]);
  await pool.query(`insert into relation (type, from_record, to_record, status) values ('PARENT_OF',$1,$2,'confirmed')`, [father2.recId, mistakenChild.recId]);
  const mistakenRes = (await pool.query(ELIGIBLE_GROUPS_SQL, [mistakenChild.id])).rows;
  assert.equal(mistakenRes.length, 0, 'Mistaken lineage membership contradicting confirmed father family MUST be rejected');

  // 4. Unconfirmed paternal link -> REJECTED (not eligible until confirmed)
  const unconfChild = await mkPerson('m');
  await pool.query(`insert into membership (person_id, group_id, basis, status) values ($1,$2,'lineage','active')`, [unconfChild.id, fam1.id]);
  await pool.query(`insert into relation (type, from_record, to_record, status) values ('PARENT_OF',$1,$2,'unconfirmed')`, [father1.recId, unconfChild.recId]);
  const unconfRes = (await pool.query(ELIGIBLE_GROUPS_SQL, [unconfChild.id])).rows;
  assert.equal(unconfRes.length, 0, 'Unconfirmed paternal link MUST be rejected');

  // 5. Open/unverified verification_case -> REJECTED
  const { rows: [pendingAcc] } = await pool.query(`insert into account (status) values ('active') returning id`);
  const pendingPerson = await mkPerson('m');
  await pool.query(`insert into membership (person_id, group_id, basis, status) values ($1,$2,'lineage','active')`, [pendingPerson.id, fam1.id]);
  await pool.query(`insert into verification_case (subject_account_id, method, target_person_id, state) values ($1,'public_match',$2,'open')`, [pendingAcc.id, pendingPerson.id]);
  const pendingRes = (await pool.query(ELIGIBLE_GROUPS_SQL, [pendingPerson.id])).rows;
  assert.equal(pendingRes.length, 0, 'Open verification_case MUST block branded app eligibility');

  // 6. Corrupt cycle in kin_group.parent_group_id -> terminates AND rejects corrupt cyclic ancestors!
  const { rows: [cycA] } = await pool.query(`insert into kin_group (kind, name) values ('fakhdh', 'دورة أ') returning id`);
  const { rows: [cycB] } = await pool.query(`insert into kin_group (kind, name, parent_group_id) values ('tribe', 'دورة ب', $1) returning id`, [cycA.id]);
  await pool.query(`update kin_group set parent_group_id = $1 where id = $2`, [cycB.id, cycA.id]);
  const { rows: [famCyc] } = await pool.query(`insert into kin_group (kind, name, parent_group_id) values ('family', 'عائلة دورة', $1) returning id`, [cycA.id]);
  const cycMember = await mkPerson('m');
  await pool.query(`insert into membership (person_id, group_id, basis, status) values ($1,$2,'lineage','active')`, [cycMember.id, famCyc.id]);
  const cycRes = (await pool.query(ELIGIBLE_GROUPS_SQL, [cycMember.id])).rows;
  assert.equal(cycRes.length, 1, 'Corrupt cyclic parent ancestors MUST NOT be returned as valid eligible apps');
  assert.equal(cycRes[0].kind, 'family');
  assert.equal(cycRes[0].hierarchy_corrupt, true);

  // 7. Spouse (marriage only), Ambiguous (2 active families), Archived -> all rejected
  const spouse = await mkPerson('f');
  await pool.query(`insert into membership (person_id, group_id, basis, status) values ($1,$2,'marriage','active')`, [spouse.id, fam1.id]);
  const ambig = await mkPerson('m');
  await pool.query(`insert into membership (person_id, group_id, basis, status) values ($1,$2,'lineage','active'), ($1,$3,'lineage','active')`, [ambig.id, fam1.id, fam2.id]);
  const archMember = await mkPerson('m');
  await pool.query(`insert into membership (person_id, group_id, basis, status) values ($1,$2,'lineage','active')`, [archMember.id, famArch.id]);
  await pool.query(`update kin_group set archived_at = now() where id = $1`, [famArch.id]);
  assert.equal((await pool.query(ELIGIBLE_GROUPS_SQL, [spouse.id])).rows.length, 0);
  assert.equal((await pool.query(ELIGIBLE_GROUPS_SQL, [ambig.id])).rows.length, 0);
  assert.equal((await pool.query(ELIGIBLE_GROUPS_SQL, [archMember.id])).rows.length, 0);

  console.log('E3_V2_RESULTS_JSON=' + JSON.stringify({
    migrationsApplied: migrationCount,
    verifiedMaleAndFemaleMultiEligible: true,
    mistakenLineageContradictingFatherRejected: mistakenRes.length === 0,
    unconfirmedPaternalLinkRejected: unconfRes.length === 0,
    openVerificationCaseRejected: pendingRes.length === 0,
    corruptCycleDetectedAndAncestorsRejected: cycRes.length === 1 && cycRes[0].hierarchy_corrupt === true,
    spouseAmbiguousArchivedRejected: true,
  }));
} finally {
  await pool.end();
}
