import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,readdirSync} from 'node:fs';
import {connect,importData,rollbackRun,testDatabase} from './database.mjs';
import {empty,ingestUnit,uuid} from './engine.mjs';
import {source,fixture} from './fixtures.mjs';
const url=process.env.TEST_DATABASE_URL;
const containerOptions={testContainer:process.env.NODE_ENV==='test'&&url&&new URL(url).hostname==='db'};
test('refuses remote or non-test database',()=>{assert.throws(()=>testDatabase('postgres://x@production/qurba_test'));assert.throws(()=>testDatabase('postgres://x@localhost/qurba'));});
test('PostgreSQL 16 migration, import, approvals, cycles, rollback, people isolation', {skip:!url},async()=>{
 const pool=await connect(url,containerOptions);const c=await pool.connect();
 try{
  assert.equal(Math.floor(Number((await c.query('show server_version_num')).rows[0].server_version_num)/10000),16);
  await c.query('drop schema if exists lineage_engine_test cascade; create schema lineage_engine_test; set search_path to lineage_engine_test');
  const dir=new URL('../../services/api/migrations/',import.meta.url);
  for(const f of readdirSync(dir).filter(f=>/^\d{3}_.*\.sql$/.test(f)).sort())await c.query(readFileSync(new URL(f,dir),'utf8'));
  // Isolated schema on every pooled connection, without affecting the app test schema.
  const isolatedUrl=new URL(url);isolatedUrl.searchParams.set('options','-c search_path=lineage_engine_test');const db=await connect(isolatedUrl.href,containerOptions);
  try{
   await c.query("insert into person(id,gender) values($1,'m')",[uuid('synthetic-person')]);
   const before=(await c.query('select row_to_json(p) as p from person p')).rows;
   const state=empty([source]);ingestUnit(state,'SYN',fixture());ingestUnit(state,'SYN',fixture(2,{name_ar:'أسرة تركيبية 1',qualifier:'بلدة ثانية'}));
   await importData(db,state);assert.equal((await c.query('select count(*)::int n from lineage_entity')).rows[0].n,0);
   await importData(db,state,{commit:true});await importData(db,state,{commit:true});
   assert.equal((await c.query('select count(*)::int n from lineage_assertion')).rows[0].n,2);
   const a=state.lineage_assertion[0];
   await c.query("update lineage_evidence set stance='context_only' where assertion_id=$1",[a.id]);
   await assert.rejects(c.query("update lineage_assertion set status='approved',reviewer='tester',decision_reason='checked',reviewed_at=now() where id=$1",[a.id]),/supporting evidence/);
   await c.query('begin');await c.query("update lineage_evidence set stance='supports',human_checked_at=now() where assertion_id=$1",[a.id]);await c.query("update lineage_assertion set status='approved',reviewer='tester',decision_reason='checked',reviewed_at=now() where id=$1",[a.id]);await c.query('commit');
   // Evidence cannot be removed or demoted underneath approved assertion.
   await assert.rejects(c.query('delete from lineage_evidence where assertion_id=$1',[a.id]),/supporting evidence|foreign key/);
   await assert.rejects(c.query("update reference_source set rights='unknown'"),/supporting evidence/);
   await c.query('begin');const reverse=uuid('reverse');
   await c.query("insert into lineage_assertion(id,run_id,subject_entity_id,predicate,object_entity_id,summary_ar,status,reviewer,decision_reason,reviewed_at) values($1,$2,$3,'subgroup_of',$4,'synthetic reverse','approved','tester','checked',now())",[reverse,a.run_id,a.object_entity_id,a.subject_entity_id]);
   await c.query("insert into lineage_evidence(id,assertion_id,source_unit_id,stance,locator,extraction_method,extraction_version,human_checked_at) values($1,$2,$3,'supports','synthetic:1','synthetic','1',now())",[uuid('reverse-evidence'),reverse,state.reference_source_unit[0].id]);
   await assert.rejects(c.query('commit'),/cycle/);
   await assert.rejects(c.query("update lineage_review_event set reason='changed'"),/append-only/);
   await assert.rejects(c.query("update lineage_change_event set operation='changed'"),/append-only/);
   assert.ok((await c.query('select count(*)::int n from lineage_change_event')).rows[0].n>0);
   const invalid=structuredClone(state);invalid.lineage_entity[0].id=uuid('bad-foreign-key');
   await assert.rejects(importData(db,invalid,{commit:true}));
   assert.equal((await c.query('select count(*)::int n from lineage_assertion')).rows[0].n,2);
   await rollbackRun(db,a.run_id,'tester','synthetic rollback trial');assert.equal((await c.query('select status from lineage_assertion where id=$1',[a.id])).rows[0].status,'approved');
   await rollbackRun(db,a.run_id,'tester','synthetic rollback',{commit:true});assert.equal((await c.query('select status from lineage_assertion where id=$1',[a.id])).rows[0].status,'withdrawn');
   assert.deepEqual((await c.query('select row_to_json(p) as p from person p')).rows,before);
   for(const t of ['relation','membership','privacy_setting','kin_graph'])assert.equal((await c.query(`select count(*)::int n from ${t}`)).rows[0].n,0);
  }finally{await db.end();}
 }finally{await c.query('drop schema if exists lineage_engine_test cascade');c.release();await pool.end();}
});

test('container test exception requires explicit opt-in, test mode and the exact disposable endpoint',()=>{
 const previous=process.env.NODE_ENV;try{
 const target='postgres://qorbaa_pilot@db/qorbaa_ci_test';
 process.env.NODE_ENV='production';assert.throws(()=>testDatabase(target,{testContainer:true}));
 process.env.NODE_ENV='test';assert.throws(()=>testDatabase(target));assert.equal(testDatabase(target,{testContainer:true}),target);
 assert.throws(()=>testDatabase('postgres://qorbaa_pilot@db/qorbaa_pilot',{testContainer:true}));assert.throws(()=>testDatabase('postgres://other@db/qorbaa_ci_test',{testContainer:true}));
 }finally{if(previous===undefined)delete process.env.NODE_ENV;else process.env.NODE_ENV=previous;}
});
