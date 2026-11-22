import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,readdirSync} from 'node:fs';
import {empty,ingestUnit,uuid,hash} from './engine.mjs';
import {source,fixture} from './fixtures.mjs';
import {connect,testDatabase} from './database.mjs';
import {sourceCompatible,project,approvalFor,approvedPackage,executeCohort,sanitizedFailure,SHA,POLICY} from './anazah-production.mjs';

test('failure diagnostics expose only allowlisted error codes and static safe messages',()=>{
 const error=Object.assign(new Error('private-diagnostic-fixture'),{code:'EACCES',detail:'private-row-fixture'});
 const failure=sanitizedFailure(error);assert.equal(failure.code,'EACCES');assert.doesNotMatch(JSON.stringify(failure),/private-diagnostic-fixture|private-row-fixture/);
 assert.equal(sanitizedFailure({...error,code:'private-code-fixture'}).code,'withheld');
 assert.equal(sanitizedFailure({...error,code:'23505'}).code,'23505');
});

function data(n=2){
 const s=empty([{...source,rights:'unknown',permission_locator:null,processing_basis:'factual_research',status:'partial'}]);
 s.dataset_kind='synthetic';
 for(let i=1;i<=n;i++)ingestUnit(s,'SYN',fixture(i,{lineage_chain:Array.from({length:6},(_,j)=>({name_ar:`فرع تركيبي ${j}`,kind:'branch'}))}));
 return s;
}
test('source reuse preserves every existing field and refuses different works/editions/denied processing',()=>{
 const incoming=data().reference_source[0],existing={...incoming,rights_notes:'existing notes',url:'https://example.invalid/old-mirror',status:'complete'};
 assert.deepEqual(sourceCompatible(incoming,existing),existing);
 assert.throws(()=>sourceCompatible(incoming,{...existing,title_ar:'كتاب تركيبي آخر'}),/identity/);
 assert.throws(()=>sourceCompatible({...incoming,edition:'2'},{...existing,edition:'1'}),/edition/);
 assert.throws(()=>sourceCompatible(incoming,{...existing,rights:'denied'}),/denied/);
 assert.throws(()=>sourceCompatible(incoming,{...existing,processing_basis:null}),/processing/);
});
test('projection is immutable, retains disputes/provenance and manufactures no human review',()=>{
 const s=data(),before=hash(s);s.lineage_assertion[0].status='disputed';const original=hash(s),p=project(s);
 assert.notEqual(original,before);assert.equal(hash(s),original);
 assert.equal(p.lineage_assertion[0].status,'disputed');
 assert.equal(p.reference_source_unit[0].state,'processed');
 assert.equal(p.lineage_ingest_run[0].detail.anazah_round3_load.release_sha256,SHA);
 assert.equal(p.lineage_evidence.every(e=>e.short_excerpt===null&&!e.human_checked_at),true);
 s.reference_source_unit[0].state='blocked';s.reference_source_unit[0].reason='synthetic blocked page';assert.throws(()=>project(s),/blocked/);
});
test('automatic policy preserves disputes and the specifically unresolved structural path',()=>{
 assert.equal(approvalFor({status:'disputed'}),'disputed');
 const held={status:'needs_review',run_id:'cdb08e0a-edce-54d7-a934-166a35fe1737',predicate:'subgroup_of'};
 assert.equal(approvalFor(held),'needs_review');assert.equal(approvalFor({...held,predicate:'located_in'}),'approved');
 assert.equal(approvalFor({status:'needs_review',predicate:'family_branch_of'}),'approved');
 assert.throws(()=>approvedPackage('/missing','a'.repeat(64)),/approved Anazah/);
 assert.throws(()=>testDatabase('postgres://qorbaa_pilot@db/qorbaa_pilot'),/restricted/);
});
test('cycle migration replaces only the cycle predicate and retains all other integrity checks',()=>{
 const base=readFileSync(new URL('../../services/api/migrations/018_lineage_research.sql',import.meta.url),'utf8');
 const next=readFileSync(new URL('../../services/api/migrations/047_lineage_cycle_reachability.sql',import.meta.url),'utf8');
 const get=s=>s.slice(s.indexOf('function lineage_check_graph()'),s.indexOf('\nend $$;',s.indexOf('function lineage_check_graph()')));
 const strip=s=>get(s).replace(/ if exists\(with recursive edges[\s\S]*?then raise exception 'approved lineage cycle'; end if;/,' CYCLE_CHECK;');
 assert.equal(strip(base),strip(next));assert.match(next,/select distinct subject_entity_id/);assert.match(next,/select 1 from reach where s=o/);
});

const url=process.env.TEST_DATABASE_URL;
test('real PostgreSQL: parallel narrations, preserved prior approvals/sources, atomic import/review and cycle rejection',{skip:!url},async()=>{
 const opts={testContainer:process.env.NODE_ENV==='test'&&new URL(url).hostname==='db'},admin=await connect(url,opts),c=await admin.connect();let db;
 try{
  await c.query('drop schema if exists anazah_production_test cascade;create schema anazah_production_test;set search_path to anazah_production_test');
  const dir=new URL('../../services/api/migrations/',import.meta.url),files=readdirSync(dir).filter(f=>/^\d{3}_.*\.sql$/.test(f)).sort();
  for(const file of files)await c.query(readFileSync(new URL(file,dir),'utf8'));
  await c.query("create table schema_migration(name text primary key);insert into schema_migration values('047_lineage_cycle_reachability.sql')");
  const u=new URL(url);u.searchParams.set('options','-c search_path=anazah_production_test');db=await connect(u.href,opts);
  const target={database:u.pathname.slice(1),user:decodeURIComponent(u.username)};
  const person=uuid('synthetic-anazah-protected-person');await c.query("insert into person(id,gender) values($1,'m')",[person]);
  const incoming=data(150);incoming.lineage_assertion[0].status='disputed';
  // A preexisting, unrelated, approved historical assertion using the SAME source.
  const prior=data(1),unit=prior.reference_source_unit[0];
  unit.id=uuid('synthetic-prior-unit');unit.locator='synthetic-prior-page';unit.content_hash=hash('synthetic-prior-page');unit.state='processed';unit.reason=null;
  const oldSource={...incoming.reference_source[0],rights_notes:'preserve prior metadata',url:'https://example.invalid/prior-mirror',status:'complete'};
  await c.query('insert into reference_source(source_id,title_ar,author_ar,url,priority,rights,status,processing_basis,rights_notes) values($1,$2,$3,$4,$5,$6,$7,$8,$9)',Object.values({source_id:oldSource.source_id,title_ar:oldSource.title_ar,author_ar:oldSource.author_ar,url:oldSource.url,priority:oldSource.priority,rights:oldSource.rights,status:oldSource.status,processing_basis:oldSource.processing_basis,rights_notes:oldSource.rights_notes}));
  const run=uuid('synthetic-prior-run'),entity=uuid('synthetic-prior-entity'),assertion=uuid('synthetic-prior-claim');
  await c.query("insert into lineage_ingest_run(id,input_hash,engine_version,source_id,scope,state) values($1,'synthetic','1','SYN','synthetic','completed')",[run]);
  await c.query("insert into lineage_entity(id,stable_key,name_ar,normalized_search_name,kind,scope_country,qualifier) values($1,'synthetic-prior','اسم تركيبي','اسم تركيبي','family','SA','اختبار')",[entity]);
  await c.query("insert into reference_source_unit(id,source_id,edition,volume,printed_page,entry_heading,locator,content_hash,state) values($1,'SYN','synthetic','1','1','اختبار','prior','prior','processed')",[unit.id]);
  await c.query('begin');
  await c.query("insert into lineage_assertion(id,run_id,subject_entity_id,predicate,object_text,summary_ar,status,reviewer,decision_reason,reviewed_at) values($1,$2,$3,'located_in','بلدة تركيبية','نبذة تركيبية سابقة','approved','account:synthetic-reviewer','synthetic prior decision',now())",[assertion,run,entity]);
  await c.query("insert into lineage_evidence(id,assertion_id,source_unit_id,stance,locator,extraction_method,extraction_version) values($1,$2,$3,'supports','prior','synthetic','1')",[uuid('synthetic-prior-evidence'),assertion,unit.id]);await c.query('commit');
  const priorClaim=(await c.query('select * from lineage_assertion where id=$1',[assertion])).rows[0];
  const first=await executeCohort(db,incoming,{...target,phase:'import'});assert.equal(first.committed,false);
  assert.equal((await c.query('select count(*)::int n from lineage_assertion')).rows[0].n,1);
  const loaded=await executeCohort(db,incoming,{...target,phase:'import',commit:true});assert.equal(loaded.reused_sources,1);assert.equal(loaded.protected_tables_unchanged,true);
  assert.deepEqual((await c.query('select * from lineage_assertion where id=$1',[assertion])).rows[0],priorClaim);
  assert.deepEqual((await executeCohort(db,incoming,{...target,phase:'review'})).status_counts.find(r=>r.status==='approved').n,incoming.lineage_assertion.length-1);
  assert.equal((await c.query("select count(*)::int n from lineage_assertion where status='approved'")).rows[0].n,1);
  const reviewed=await executeCohort(db,incoming,{...target,phase:'review',commit:true});assert.equal(reviewed.unsupported_claims,0);assert.equal(reviewed.publishable_entities,0);
  const events=(await c.query('select count(*)::int n from lineage_review_event')).rows[0].n;
  await executeCohort(db,incoming,{...target,phase:'review',commit:true});assert.equal((await c.query('select count(*)::int n from lineage_review_event')).rows[0].n,events);
  await executeCohort(db,incoming,{...target,phase:'import',commit:true});
  assert.deepEqual((await c.query('select * from lineage_assertion where id=$1',[assertion])).rows[0],priorClaim);
  assert.equal((await c.query("select rights_notes from reference_source where source_id='SYN'")).rows[0].rights_notes,'preserve prior metadata');
  // A new cycle must still fail with all evidence and approval metadata present.
  const structural=(await c.query("select * from lineage_assertion where reviewer=$1 and status='approved' and predicate='subgroup_of' limit 1",[POLICY])).rows[0];
  await c.query('begin');
  const cycle=uuid('synthetic-cycle');
  await c.query("insert into lineage_assertion(id,run_id,subject_entity_id,object_entity_id,predicate,summary_ar,status,reviewer,decision_reason,reviewed_at) values($1,$2,$3,$4,'subgroup_of','اختبار دورة','approved','synthetic','synthetic',now())",[cycle,run,structural.object_entity_id,structural.subject_entity_id]);
  await c.query("insert into lineage_evidence(id,assertion_id,source_unit_id,stance,locator,extraction_method,extraction_version) values($1,$2,$3,'supports','cycle','synthetic','1')",[uuid('synthetic-cycle-evidence'),cycle,unit.id]);
  await assert.rejects(c.query('set constraints all immediate'),/approved lineage cycle/);await c.query('rollback');
  const changed=structuredClone(incoming);changed.lineage_assertion[1].summary_ar='تغيير تركيبي غير معتمد';
  await assert.rejects(executeCohort(db,changed,{...target,phase:'import',commit:true}),/differs/);
  assert.equal((await c.query('select gender from person where id=$1',[person])).rows[0].gender,'m');
 }finally{await db?.end();await c.query('rollback');await c.query('drop schema if exists anazah_production_test cascade');c.release();await admin.end();}
});
