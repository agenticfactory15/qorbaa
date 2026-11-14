import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,readdirSync} from 'node:fs';
import {empty,ingestUnit,uuid} from './engine.mjs';
import {source,fixture} from './fixtures.mjs';
import {connect} from './database.mjs';
import {reviewProjection,productionTransaction} from './production.mjs';
import {approveOwnerPackage} from './owner-approval.mjs';
const url=process.env.TEST_DATABASE_URL;
test('D-111: owner approval is atomic, preserves disputes/member decisions, appends sourced profiles and repeats safely',{skip:!url},async()=>{
 const opts={testContainer:process.env.NODE_ENV==='test'&&new URL(url).hostname==='db'};
 const admin=await connect(url,opts),c=await admin.connect();let db;
 try{
  await c.query('drop schema if exists lineage_owner_test cascade;create schema lineage_owner_test;set search_path to lineage_owner_test');
  const dir=new URL('../../services/api/migrations/',import.meta.url);for(const f of readdirSync(dir).filter(f=>/^\d{3}_.*\.sql$/.test(f)).sort())await c.query(readFileSync(new URL(f,dir),'utf8'));
  await c.query("create table schema_migration(name text primary key);insert into schema_migration values('018_lineage_research.sql')");
  const u=new URL(url);u.searchParams.set('options','-c search_path=lineage_owner_test');db=await connect(u.href,opts);const target={database:u.pathname.slice(1),user:decodeURIComponent(u.username)};
  const s=empty([{...source,processing_basis:'factual_research'}]);ingestUnit(s,'SYN',fixture(1));ingestUnit(s,'SYN',fixture(2,{disputed:true}));ingestUnit(s,'SYN',fixture(3));
  await productionTransaction(db,reviewProjection(s),{...target,commit:true});
  const last=s.lineage_assertion.at(-1).id;
  await c.query("update lineage_assertion set status='rejected',reviewer='account:synthetic',decision_reason='اختبار التحميل',reviewed_at=now() where id=$1",[last]);
  const trial=await approveOwnerPackage(db,s,target);assert.equal(trial.committed,false);assert.equal(trial.newly_approved,1);assert.equal(trial.restored_disputed,1);assert.equal(trial.preserved_decisions,1);
  assert.equal((await c.query("select count(*)::int n from lineage_assertion where status='approved'")).rows[0].n,0);
  const unit=s.lineage_evidence[0].source_unit_id;
  await c.query("update reference_source_unit set state='blocked',reason='synthetic access block' where id=$1",[unit]);
  await assert.rejects(approveOwnerPackage(db,s,{...target,commit:true}),/unsupported/);
  assert.equal((await c.query("select count(*)::int n from lineage_assertion where status='approved'")).rows[0].n,0);
  await c.query("update reference_source_unit set state='processed' where id=$1",[unit]);
  const person=uuid('owner-protection-synthetic-person');
  await c.query("insert into person(id,gender) values($1,'m')",[person]);
  await c.query("create function owner_test_tamper() returns trigger language plpgsql as $$begin update person set gender='f';return new;end$$;create trigger owner_test_tamper before insert on lineage_profile_revision for each row execute function owner_test_tamper()");
  await assert.rejects(approveOwnerPackage(db,s,{...target,commit:true}),/protected/);
  assert.equal((await c.query('select gender from person where id=$1',[person])).rows[0].gender,'m');
  assert.equal((await c.query("select count(*)::int n from lineage_assertion where status='approved'")).rows[0].n,0);
  await c.query('drop trigger owner_test_tamper on lineage_profile_revision;drop function owner_test_tamper()');
  const result=await approveOwnerPackage(db,s,{...target,commit:true});assert.equal(result.protected_tables_unchanged,true);assert.equal(result.new_profiles,1);assert.equal(result.research_table_counts.lineage_assertion,s.lineage_assertion.length);assert.equal(result.protected_counts.person,1);
  const repeat=await approveOwnerPackage(db,s,{...target,commit:true});assert.equal(repeat.newly_approved,0);assert.equal(repeat.new_profiles,0);
  // Trigger audit is authoritative; no human_checked_at or publishable flags are manufactured.
  assert.equal((await c.query("select reviewer from lineage_assertion where status='approved'")).rows[0].reviewer,'owner:D-111');
  assert.equal((await c.query('select count(*)::int n from lineage_evidence where human_checked_at is not null')).rows[0].n,0);
  const approved=s.lineage_assertion[0].id;
  await c.query("update lineage_assertion set status='disputed',reviewer='account:synthetic',decision_reason='رواية أخرى',reviewed_at=now() where id=$1",[approved]);
  assert.equal((await approveOwnerPackage(db,s,{...target,commit:true})).newly_approved,0);
 }finally{await db?.end();await c.query('drop schema if exists lineage_owner_test cascade');c.release();await admin.end();}
});
