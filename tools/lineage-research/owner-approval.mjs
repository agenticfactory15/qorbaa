// D-111 is separate from the immutable D-108 import. Never changes the original package.
import {readFileSync,lstatSync} from 'node:fs';
import {createRequire} from 'node:module';
import {parseArgs} from 'node:util';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {APPROVED_SHA,approvedPackage,backupReceipt,protectedSnapshot} from './production.mjs';
import {hash,uuid,tables} from './engine.mjs';
const require=createRequire(new URL('../../services/api/package.json',import.meta.url));
function ensure(ok,message){if(!ok){const e=new Error(message);e.safeMessage=message;throw e;}}
export async function approveOwnerPackage(pool,state,{commit=false,database='qorbaa_pilot',user='qorbaa_pilot'}={}){
 const c=await pool.connect();try{
  await c.query('begin');await c.query("set local lock_timeout='5s';set local statement_timeout='120s'");
  const target=(await c.query('select current_database() db,current_user usr')).rows[0];ensure(target.db===database&&target.usr===user,'unexpected database identity');
  await c.query('lock table person,relation,membership,privacy_setting,kin_graph in share mode');await c.query('select pg_advisory_xact_lock(170017)');
  const before=await protectedSnapshot(c), ids=state.lineage_assertion.map(a=>a.id), runs=state.lineage_ingest_run.map(r=>r.id);
  const loaded=(await c.query('select * from lineage_assertion where id=any($1::uuid[]) order by id for update',[ids])).rows;
  ensure(loaded.length===ids.length,'D-108 cohort is incomplete');
  const runRows=(await c.query('select id,detail from lineage_ingest_run where id=any($1::uuid[])',[runs])).rows;
  ensure(runRows.length===runs.length&&runRows.every(r=>r.detail?.d108_load?.release_sha256===APPROVED_SHA),'D-108 import provenance missing');
  let approved=0,disputed=0,preserved=0;
  for(const a of loaded){
   const original=state.lineage_assertion.find(x=>x.id===a.id);
   ensure(a.run_id===original.run_id&&a.subject_entity_id===original.subject_entity_id&&a.object_entity_id===(original.object_entity_id??null)&&a.predicate===original.predicate&&a.object_text===(original.object_text??null)&&a.summary_ar===original.summary_ar,'loaded claim differs from approved artifact');
   // Never overwrite a member decision. Prior owner decisions make repeat execution idempotent.
   if(a.reviewer&&a.reviewer!=='owner:D-111'){preserved++;continue;}
   if(!['extracted','needs_review'].includes(a.status)){preserved++;continue;}
   const eligible=(await c.query(`select 1 from lineage_evidence e join reference_source_unit u on u.id=e.source_unit_id
     join reference_source s on s.source_id=u.source_id join lineage_ingest_run r on r.id=$2
     where e.assertion_id=$1 and e.stance='supports' and u.state='processed' and r.state='completed'
       and nullif(trim(coalesce(nullif(u.printed_page,''),u.digital_page)),'') is not null
       and s.processing_basis='factual_research' and s.source_id not in ('S05','S06') limit 1`,[a.id,a.run_id])).rowCount;
   ensure(eligible===1,'unsupported claim: no partial batch approval');
   const conflict=original.status==='disputed';
   await c.query('update lineage_assertion set status=$2,reviewer=$3,decision_reason=$4,reviewed_at=now() where id=$1',
    [a.id,conflict?'disputed':'approved','owner:D-111',conflict?'حفظ الرواية المختلف عليها كما في الحزمة الأصلية؛ قرار المالك D-111 لا يحسم الخلاف':'اعتماد عرض الرواية المسندة بطلب المالك D-111؛ قابل للتصحيح ولا يغير أنساب الأعضاء']);
   if(conflict)disputed++;else approved++;
  }
  let profiles=0;
  // Append original summaries with their own evidence. No quotation and no invented history/human checks.
  for(const entity of state.lineage_entity){
   const facts=(await c.query(`select a.id,a.summary_ar,min(e.id::text)::uuid evidence_id from lineage_assertion a
     join lineage_evidence e on e.assertion_id=a.id and e.stance='supports'
     where a.subject_entity_id=$1 and a.id=any($2::uuid[]) and a.status='approved'
     group by a.id order by a.predicate,a.summary_ar`,[entity.id,ids])).rows;
   if(!facts.length)continue;
   const revision=uuid('D-111-profile:'+entity.id+':'+hash(facts));
   if((await c.query('select 1 from lineage_profile_revision where id=$1',[revision])).rowCount)continue;
   await c.query(`insert into lineage_profile_revision(id,entity_id,version,author)
     select $1,$2,coalesce(max(version),0)+1,'owner:D-111/source-summaries' from lineage_profile_revision where entity_id=$2`,[revision,entity.id]);
   for(const [i,f] of facts.entries()){
    await c.query('insert into lineage_profile_paragraph(revision_id,ordinal,body_ar) values($1,$2,$3)',[revision,i+1,f.summary_ar]);
    await c.query('insert into lineage_profile_citation(revision_id,ordinal,evidence_id) values($1,$2,$3)',[revision,i+1,f.evidence_id]);
   }profiles++;
  }
  await c.query('set constraints all immediate');
  ensure(hash(before)===hash(await protectedSnapshot(c)),'protected application tables changed');
  const counts=(await c.query('select status,count(*)::int n from lineage_assertion where id=any($1::uuid[]) group by status order by status',[ids])).rows;
  ensure((await c.query("select 1 from lineage_entity where id=any($1::uuid[]) and visibility='publishable'",[state.lineage_entity.map(e=>e.id)])).rowCount===0,'publishable entities forbidden');
  const rowCounts={};for(const table of tables)rowCounts[table]=Number((await c.query(`select count(*) n from ${table}`)).rows[0].n);
  await c.query(commit?'commit':'rollback');
  return {research_table_counts:rowCounts,protected_counts:Object.fromEntries(Object.entries(before).map(([table,v])=>[table,v.n])),decision:'D-111',committed:commit,release_sha256:APPROVED_SHA,newly_approved:approved,restored_disputed:disputed,preserved_decisions:preserved,new_profiles:profiles,status_counts:counts,protected_tables_unchanged:true};
 }catch(e){await c.query('rollback');throw e;}finally{c.release();}
}
if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href){
 let pool;try{
  const {values:v}=parseArgs({options:{production:{type:'boolean'},commit:{type:'boolean'},release:{type:'string'},sha256:{type:'string'},'backup-receipt':{type:'string'},'owner-approval':{type:'string'}}});
  ensure(v.production&&v['owner-approval']==='D-111'&&v.release&&v.sha256&&v['backup-receipt'],'--production --owner-approval D-111 --release --sha256 --backup-receipt required');
  const {state}=approvedPackage(v.release,v.sha256),stat=lstatSync(v['backup-receipt']);ensure(stat.isFile()&&!stat.isSymbolicLink()&&(stat.mode&0o077)===0,'private backup receipt required');backupReceipt(JSON.parse(readFileSync(v['backup-receipt'],'utf8')));
  const url=new URL(process.env.DATABASE_URL??'');ensure(['postgres:','postgresql:'].includes(url.protocol)&&url.hostname==='db'&&url.pathname==='/qorbaa_pilot'&&url.username==='qorbaa_pilot','unexpected production target');
  const {Pool}=require('pg');pool=new Pool({connectionString:url.href,max:1});console.log(JSON.stringify(await approveOwnerPackage(pool,state,{commit:!!v.commit})));
 }catch(e){console.error(JSON.stringify({status:'failed',reason:e.safeMessage??'Approval failed; inspect protected server logs.'}));process.exitCode=1;}finally{await pool?.end();}
}
