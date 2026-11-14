// D-108: one pinned dataset only. The ordinary test-only connect/import CLI is unchanged.
import {readFileSync,lstatSync} from 'node:fs';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {createRequire} from 'node:module';
import {parseArgs} from 'node:util';
import {tables,validate,hash} from './engine.mjs';
import {insertRows} from './database.mjs';
export const APPROVED_SHA='882c28ed048f6d23eeafe52ae5987f0bab0aa6e0c69dd410d6ca046b5e29987b';
const ORIGIN_COMMIT='2efecf65b4412595d3125aee17c1261c1d6c232a';
const PROTECTED=['person','relation','membership','privacy_setting','kin_graph'];
const require=createRequire(new URL('../../services/api/package.json',import.meta.url));
function ensure(ok,message){if(!ok){const e=new Error(message);e.safeMessage=message;throw e;}}
export function verifyFiles(dir,digest){
 const body=readFileSync(resolve(dir,'release.json'),'utf8');ensure(hash(body)===digest,'release checksum mismatch');const m=JSON.parse(body);
 const paths=['state.json','export/manifest.json',...tables.flatMap(t=>[`export/${t}.csv`,`export/${t}.jsonl`])];
 ensure(m.mode==='internal-only'&&m.publication_authorized===false&&m.public_catalog_ready===false,'internal release required');
 ensure(Array.isArray(m.files)&&m.files.length===paths.length&&new Set(m.files.map(f=>f.name)).size===paths.length&&m.files.every(f=>paths.includes(f.name)),'invalid release file set');
 for(const f of m.files){const file=resolve(dir,f.name);ensure(!lstatSync(file).isSymbolicLink(),'release symlinks forbidden');ensure(hash(readFileSync(file,'utf8'))===f.sha256,'release file checksum mismatch');}
 const s=JSON.parse(readFileSync(resolve(dir,'state.json'),'utf8'));ensure(!validate(s).length,'invalid release state');
 ensure(JSON.stringify(m.counts)===JSON.stringify(Object.fromEntries(tables.map(t=>[t,s[t].length]))),'release row counts differ');
 for(const t of tables){const body=readFileSync(resolve(dir,`export/${t}.jsonl`),'utf8').trim();ensure(hash(body?body.split('\n').map(JSON.parse):[])===hash(s[t]),'export differs from state');}
 return {manifest:m,state:s};
}
export function approvedPackage(dir,digest){
 ensure(digest===APPROVED_SHA,'D-108 permits only the approved Bani Khalid digest');
 const result=verifyFiles(dir,digest);ensure(result.manifest.code_commit===ORIGIN_COMMIT,'unexpected package origin');
 ensure(result.manifest.dataset_kind==='historical-research','historical package required');
 ensure(result.state.lineage_entity.some(e=>e.name_ar==='بني خالد'&&e.kind==='tribe'&&e.scope_country==='SA'),'Bani Khalid root missing');
 // Verification binds data to the historical artifact, not the newer deployment commit.
 // release.mjs verify is also run from its original pinned checkout in the operator runbook.
 return result;
}
export function reviewProjection(original,digest=APPROVED_SHA){
 ensure(!validate(original).length,'invalid source state');const s=structuredClone(original);
 ensure(s.lineage_entity.every(e=>e.visibility==='internal'&&e.verification_status!=='approved'),'all entities must remain internal and unapproved');
 ensure(s.lineage_assertion.every(a=>['extracted','needs_review','disputed'].includes(a.status)),'approved/rejected/withdrawn input forbidden');
 const units=new Map(s.reference_source_unit.map(u=>[u.id,u])),sources=new Map(s.reference_source.map(r=>[r.source_id,r])),runs=new Map(s.lineage_ingest_run.map(r=>[r.id,r]));
 const originalUnits=new Map(original.reference_source_unit.map(u=>[u.id,u]));
 for(const run of s.lineage_ingest_run){ensure(run.state==='completed','completed runs required');run.detail={...run.detail,d108_load:{release_sha256:digest,original_assertion_statuses:{},processed_unit_original_states:{}}};}
 for(const a of s.lineage_assertion){
  ensure(/[ء-ي]/u.test(a.summary_ar??''),'Arabic member-readable summary required');const run=runs.get(a.run_id);ensure(run,'unknown claim run');run.detail.d108_load.original_assertion_statuses[a.id]=a.status;
  const support=s.lineage_evidence.filter(e=>e.assertion_id===a.id&&e.stance==='supports');ensure(support.length>0,'claim missing supporting evidence');
  for(const e of support){const u=units.get(e.source_unit_id),src=u&&sources.get(u.source_id);ensure(u&&src?.processing_basis==='factual_research'&&!['S05','S06'].includes(src.source_id),'support requires factual research source');ensure((u.printed_page??u.digital_page??'').trim(),'support page missing');ensure(['processed','manual_review'].includes(u.state),'blocked/pending evidence cannot be promoted');
   const old=originalUnits.get(u.id);run.detail.d108_load.processed_unit_original_states[u.id]={state:old.state,reason:old.reason??null};u.state='processed';u.reason=null;
  }
  a.status='needs_review';delete a.reviewer;delete a.reviewed_at;delete a.decision_reason;
 }
 // No quotation licence was established for this cohort. Never manufacture an excerpt.
 for(const e of s.lineage_evidence)e.short_excerpt=null;
 ensure(!validate(s).length,'projected state invalid');return s;
}
export function backupReceipt(r,now=Date.now()){
 ensure(r.database==='qorbaa_pilot'&&r.restore_verified===true&&r.off_host_copy_verified===true&&r.notes_key_backup_verified===true,'verified restore/off-host/NOTES_KEY backup receipt required');
 ensure(/^[a-f0-9]{64}$/.test(r.backup_sha256??''),'backup hash missing');const time=Date.parse(r.verified_at);ensure(Number.isFinite(time)&&time<=now&&now-time<=86400000,'backup verification must be within 24 hours');return r;
}
async function protectedSnapshot(c){const out={};for(const t of PROTECTED){out[t]=(await c.query(`select count(*)::int n,md5(coalesce(string_agg(md5(row_to_json(t)::text),'' order by md5(row_to_json(t)::text)),'')) fingerprint from ${t} t`)).rows[0];}return out;}
export async function productionTransaction(pool,state,{commit=false,database='qorbaa_pilot',user='qorbaa_pilot'}={}){
 const c=await pool.connect();try{
  await c.query('begin');await c.query("set local lock_timeout='5s'; set local statement_timeout='120s'");
  const target=(await c.query('select current_database() db,current_user usr')).rows[0];ensure(target.db===database&&target.usr===user,'unexpected database identity');
  ensure((await c.query("select 1 from schema_migration where name='018_lineage_research.sql'")).rowCount===1,'migration 018 must already be deployed');
  await c.query('lock table person,relation,membership,privacy_setting,kin_graph in share mode');await c.query('select pg_advisory_xact_lock(170017)');
  const before=await protectedSnapshot(c);ensure(Number((await c.query("select count(*) n from lineage_assertion where status='approved'")).rows[0].n)===0,'preexisting approvals: stop for member review');
  // A repeat may contain only rows of this same cohort. Other data must never be erased or mixed silently.
  for(const t of tables)ensure(Number((await c.query(`select count(*) n from ${t}`)).rows[0].n)<=state[t].length,'unexpected existing research data');
  await insertRows(c,state);await c.query('set constraints all immediate');const counts={};for(const t of tables){counts[t]=Number((await c.query(`select count(*) n from ${t}`)).rows[0].n);ensure(counts[t]===state[t].length,'table count differs from approved cohort');}
  const approved=Number((await c.query("select count(*) n from lineage_assertion where status='approved'")).rows[0].n);ensure(approved===0,'approved claims must remain zero');
  ensure(Number((await c.query("select count(*) n from lineage_entity where visibility='publishable' or verification_status='approved'")).rows[0].n)===0,'publication/approval forbidden');
  ensure(Number((await c.query("select count(*) n from lineage_assertion where status not in ('extracted','needs_review')")).rows[0].n)===0,'all loaded claims must await review');
  const eligible=Number((await c.query(`select count(*) n from lineage_assertion a where not exists(select 1 from lineage_evidence e join reference_source_unit u on u.id=e.source_unit_id join reference_source s on s.source_id=u.source_id join lineage_ingest_run r on r.id=a.run_id where e.assertion_id=a.id and e.stance='supports' and u.state='processed' and nullif(trim(coalesce(u.printed_page,u.digital_page)),'') is not null and s.processing_basis='factual_research' and s.source_id not in ('S05','S06') and r.state='completed')`)).rows[0].n);ensure(eligible===0,'claim not eligible for later member review');
  const after=await protectedSnapshot(c);ensure(hash(before)===hash(after),'protected application tables changed');
  await c.query(commit?'commit':'rollback');return {committed:commit,decision:'D-108',release_sha256:APPROVED_SHA,row_counts:counts,approved_assertions:approved,publishable_entities:0,unsupported_claims:eligible,protected_tables_unchanged:true,protected_counts:Object.fromEntries(PROTECTED.map(t=>[t,before[t].n])),run_ids:state.lineage_ingest_run.map(r=>r.id)};
 }catch(e){await c.query('rollback');throw e;}finally{c.release();}
}
if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href){
 let pool;try{
  const {values:v}=parseArgs({options:{production:{type:'boolean'},commit:{type:'boolean'},release:{type:'string'},sha256:{type:'string'},'backup-receipt':{type:'string'}}});
  ensure(v.production&&v.release&&v.sha256&&v['backup-receipt'],'--production --release --sha256 --backup-receipt required; --commit writes');
  const {state}=approvedPackage(v.release,v.sha256);const file=v['backup-receipt'],stat=lstatSync(file);ensure(stat.isFile()&&!stat.isSymbolicLink()&&(stat.mode&0o077)===0,'backup receipt must be a private regular file');backupReceipt(JSON.parse(readFileSync(file,'utf8')));
  const url=new URL(process.env.DATABASE_URL??'');ensure(['postgres:','postgresql:'].includes(url.protocol)&&url.hostname==='db'&&url.pathname==='/qorbaa_pilot'&&url.username==='qorbaa_pilot','production command is restricted to the approved container database');
  const {Pool}=require('pg');pool=new Pool({connectionString:url.href,max:1,options:'-c search_path=public'});
  console.log(JSON.stringify(await productionTransaction(pool,reviewProjection(state),{commit:!!v.commit})));
 }catch(e){console.error(JSON.stringify({status:'failed',code:e.code??'validation',reason:e.safeMessage??'Import failed; inspect protected server logs. No database details are exported.'}));process.exitCode=1;}finally{await pool?.end();}
}
