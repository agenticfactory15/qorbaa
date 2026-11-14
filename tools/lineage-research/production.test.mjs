import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,readdirSync,mkdtempSync,writeFileSync,rmSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {empty,ingestUnit,uuid} from './engine.mjs';
import {source,fixture} from './fixtures.mjs';
import {connect,testDatabase} from './database.mjs';
import {prepareRelease} from './release.mjs';
import {APPROVED_SHA,approvedPackage,verifyFiles,reviewProjection,backupReceipt,productionTransaction} from './production.mjs';
function data(){const s=empty([{...source,processing_basis:'factual_research',rights:'unknown',permission_locator:null}]);s.dataset_kind='synthetic';ingestUnit(s,'SYN',fixture(1,{disputed:true}));s.reference_source_unit[0].state='manual_review';s.reference_source_unit[0].reason='synthetic transcription';s.lineage_evidence[0].short_excerpt='synthetic quotation';return s;}
test('review projection preserves provenance, unapproved status and no quotation/human review',()=>{
 const s=data(),original=JSON.stringify(s);const p=reviewProjection(s);assert.equal(JSON.stringify(s),original);assert.equal(p.lineage_assertion[0].status,'needs_review');assert.equal(p.reference_source_unit[0].state,'processed');assert.equal(p.lineage_evidence[0].short_excerpt,null);assert.equal(p.reference_source[0].rights,'unknown');assert.equal(p.lineage_entity[0].visibility,'internal');assert.equal(p.lineage_evidence[0].human_checked_at,undefined);assert.equal(p.lineage_ingest_run[0].detail.d108_load.original_assertion_statuses[p.lineage_assertion[0].id],'disputed');
 const missing=data();missing.lineage_evidence=[];assert.throws(()=>reviewProjection(missing));const blocked=data();blocked.reference_source_unit[0].state='blocked';assert.throws(()=>reviewProjection(blocked),/blocked/);
 const approved=data();approved.lineage_assertion[0].status='approved';assert.throws(()=>reviewProjection(approved));
});
test('D108 digest and fresh backup receipt are mandatory; ordinary production guard remains closed',()=>{
 assert.throws(()=>approvedPackage('/missing','f'.repeat(64)),/D-108/);assert.equal(APPROVED_SHA.length,64);assert.throws(()=>testDatabase('postgres://qorbaa_pilot@db/qorbaa_pilot'));
 const r={database:'qorbaa_pilot',restore_verified:true,notes_key_backup_verified:true,backup_sha256:'a'.repeat(64),verified_at:new Date().toISOString()};assert.deepEqual(backupReceipt(r),r);assert.deepEqual(backupReceipt({...r,off_host_copy_verified:false}),{...r,off_host_copy_verified:false});assert.throws(()=>backupReceipt({...r,restore_verified:false}));assert.throws(()=>backupReceipt({...r,notes_key_backup_verified:false}));assert.throws(()=>backupReceipt({...r,verified_at:'2020-01-01'}));
});
test('full artifact integrity is checked before projection',()=>{
 const dir=mkdtempSync(join(tmpdir(),'d108-package-'));try{const p=prepareRelease(data(),join(dir,'package'));assert.equal(verifyFiles(join(dir,'package'),p.release_sha256).state.lineage_entity.length,2);writeFileSync(join(dir,'package/state.json'),'{}');assert.throws(()=>verifyFiles(join(dir,'package'),p.release_sha256),/checksum/);}finally{rmSync(dir,{recursive:true});}
});
const url=process.env.TEST_DATABASE_URL;
test('production transaction rehearsal: eligible claims, idempotency, no approvals and atomic protection', {skip:!url},async()=>{
 const opts={testContainer:process.env.NODE_ENV==='test'&&new URL(url).hostname==='db'};const admin=await connect(url,opts);const c=await admin.connect();let db;
 try{
 await c.query('drop schema if exists lineage_production_test cascade; create schema lineage_production_test; set search_path to lineage_production_test');
 const dir=new URL('../../services/api/migrations/',import.meta.url);for(const f of readdirSync(dir).filter(f=>/^\d{3}_.*\.sql$/.test(f)).sort())await c.query(readFileSync(new URL(f,dir),'utf8'));
 await c.query("create table schema_migration(name text primary key);insert into schema_migration values('018_lineage_research.sql')");
 const u=new URL(url);u.searchParams.set('options','-c search_path=lineage_production_test');db=await connect(u.href,opts);const target={database:u.pathname.slice(1),user:decodeURIComponent(u.username)};
 const person=uuid('synthetic-production-person');await c.query("insert into person(id,gender) values($1,'m')",[person]);await c.query("insert into privacy_setting(person_id,phone_audience) values($1,'self')",[person]);const raw=data();raw.lineage_ingest_run[0].detail.unordered={zz:1,a:2};const s=reviewProjection(raw);
 assert.equal((await productionTransaction(db,s,target)).committed,false);assert.equal((await c.query('select count(*)::int n from lineage_assertion')).rows[0].n,0);
 const first=await productionTransaction(db,s,{...target,commit:true});assert.equal(first.approved_assertions,0);assert.equal(first.unsupported_claims,0);assert.equal(first.protected_counts.person,1);assert.equal(first.protected_counts.privacy_setting,1);
 assert.deepEqual(await productionTransaction(db,s,{...target,commit:true}),first);
 await c.query("create function synthetic_tamper() returns trigger language plpgsql as $$begin update person set gender='f';return new;end$$; create trigger synthetic_tamper before insert on reference_source for each row execute function synthetic_tamper()");
 await assert.rejects(productionTransaction(db,s,{...target,commit:true}),/protected/);assert.equal((await c.query('select gender from person')).rows[0].gender,'m');assert.equal((await c.query('select count(*)::int n from lineage_assertion')).rows[0].n,1);
 }finally{await db?.end();await c.query('drop schema if exists lineage_production_test cascade');c.release();await admin.end();}
});
