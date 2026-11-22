// One immutable historical cohort. Never imports people, memberships or permissions.
import {readFileSync,lstatSync,readdirSync} from 'node:fs';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {parseArgs,isDeepStrictEqual} from 'node:util';
import {createRequire} from 'node:module';
import {tables,validate,hash,uuid,normalize} from './engine.mjs';
import {insertRows} from './database.mjs';
import {verifyFiles,backupReceipt} from './production.mjs';

export const SHA='045cd85380f891b0947a57272d9ce178440fbd448971f1fd47980cfabab4a3f8';
export const ORIGIN='bc9789aeb847bc218e5d15e63728a2ef8ac3ddf4';
export const POLICY='owner:D-166/automated-historical-v1';
const HOLD_RUN='cdb08e0a-edce-54d7-a934-166a35fe1737';
const PROTECTED=['person','person_name','relation','membership','privacy_setting','kin_group','kin_graph','account','lineage_catalog_link'];
const require=createRequire(new URL('../../services/api/package.json',import.meta.url));
function need(ok,message){if(!ok){const e=new Error(message);e.safeMessage=message;throw e;}}
const identity=(table,row)=>table==='reference_source'?{source_id:row.source_id}:
 table==='lineage_name'?{entity_id:row.entity_id,name_ar:row.name_ar,source_unit_id:row.source_unit_id}:
 table==='lineage_entity_place'?{entity_id:row.entity_id,place_id:row.place_id,kind:row.kind,evidence_id:row.evidence_id}:
 ['lineage_entity_match_candidate','lineage_assertion_conflict'].includes(table)?{a:row.a,b:row.b}:
 table==='lineage_profile_paragraph'?{revision_id:row.revision_id,ordinal:row.ordinal}:
 table==='lineage_profile_citation'?{revision_id:row.revision_id,ordinal:row.ordinal,evidence_id:row.evidence_id}:{id:row.id};
function cohortPredicate(table){
 const keys=Object.keys(identity(table,{}));
 return `exists(select 1 from jsonb_populate_recordset(null::${table},$1::jsonb) r where ${keys.map(k=>`t."${k}"=r."${k}"`).join(' and ')})`;
}

export function sourceCompatible(incoming,existing){
 need(normalize(incoming.title_ar)===normalize(existing.title_ar)&&normalize(incoming.author_ar)===normalize(existing.author_ar),'source bibliographic identity differs');
 for(const key of ['edition','publisher','year_hijri','year_gregorian','volumes']){
  if(incoming[key]!=null&&existing[key]!=null)need(String(incoming[key]).trim()===String(existing[key]).trim(),'source edition identity differs');
 }
 need(existing.rights!=='denied','source processing is denied');
 if(incoming.processing_basis==='factual_research')need(existing.processing_basis==='factual_research'||existing.rights==='permitted'&&!!existing.permission_locator,'existing source processing basis is incompatible');
 return structuredClone(existing); // Preserve ALL existing metadata, including rights and mirrors.
}

export function project(original){
 need(!validate(original).length,'invalid historical state');
 const state=structuredClone(original),runs=new Map(state.lineage_ingest_run.map(r=>[r.id,r]));
 const units=new Map(state.reference_source_unit.map(u=>[u.id,u])),sources=new Map(state.reference_source.map(s=>[s.source_id,s]));
 need(state.lineage_entity.every(e=>e.visibility==='internal'&&e.verification_status!=='approved'),'input must remain internal and unapproved');
 for(const r of state.lineage_ingest_run){
  need(r.state==='completed','incomplete research run');
  r.detail={...r.detail,anazah_round3_load:{release_sha256:SHA,policy:POLICY,original_assertion_statuses:{},original_unit_states:{},original_source:sources.get(r.source_id)}};
 }
 for(const a of state.lineage_assertion){
  need(['needs_review','extracted','disputed'].includes(a.status),'unexpected input approval state');
  const r=runs.get(a.run_id);need(r,'claim run missing');
  r.detail.anazah_round3_load.original_assertion_statuses[a.id]=a.status;
  const evidence=state.lineage_evidence.filter(e=>e.assertion_id===a.id&&e.stance==='supports');
  need(evidence.length>0,'claim lacks supporting evidence');
  for(const e of evidence){
   const u=units.get(e.source_unit_id),src=u&&sources.get(u.source_id);
   need(src?.processing_basis==='factual_research'&&src.rights!=='denied'&&!['S05','S06'].includes(src.source_id),'unsupported source');
   need(u&&(u.printed_page?.trim()||u.digital_page?.trim())&&['processed','manual_review'].includes(u.state),'unsupported or blocked page');
   const old=original.reference_source_unit.find(x=>x.id===u.id);
   r.detail.anazah_round3_load.original_unit_states[u.id]={state:old.state,reason:old.reason??null};
   u.state='processed';u.reason=null;
  }
 }
 for(const e of state.lineage_evidence){e.short_excerpt=null;need(!e.human_checked_at,'unexpected human attestation in input');}
 need(!validate(state).length,'invalid projected historical state');return state;
}

export function approvalFor(a){
 if(a.status==='disputed')return 'disputed';
 if(a.run_id===HOLD_RUN&&['family_branch_of','subgroup_of'].includes(a.predicate))return 'needs_review';
 return 'approved';
}

export function approvedPackage(dir,digest){
 need(digest===SHA,'only the approved Anazah round-3 digest is allowed');
 // Reject extra files, directories and symlinks, not just changed manifest entries.
 function walk(path,prefix=''){
  const result=[];for(const name of readdirSync(path)){const full=resolve(path,name),stat=lstatSync(full);need(!stat.isSymbolicLink(),'package symlink refused');
   if(stat.isDirectory()){need(prefix===''&&name==='export','unexpected package directory');result.push(...walk(full,name+'/'));}
   else {need(stat.isFile(),'unexpected package object');result.push(prefix+name);}}
  return result;
 }
 need(!lstatSync(dir).isSymbolicLink(),'package directory symlink refused');
 const result=verifyFiles(dir,digest),m=result.manifest;
 need(m.code_commit===ORIGIN&&m.dataset_kind==='historical-research','package origin differs');
 const expected=['release.json',...m.files.map(f=>f.name)].sort();need(isDeepStrictEqual(walk(dir).sort(),expected)&&expected.length===31,'original package file set differs');
 need(result.state.lineage_entity.some(e=>e.stable_key==='scope-tribe|عنزة'&&e.scope_country==='SA'),'Anazah root missing');return result;
}

async function fingerprint(c,table,where='',args=[]){
 return (await c.query(`select count(*)::int n,md5(coalesce(string_agg(md5(to_jsonb(t)::text),'' order by md5(to_jsonb(t)::text)),'')) fingerprint from ${table} t ${where}`,args)).rows[0];
}
async function safetySnapshot(c,state,phase){
 const result={};for(const t of PROTECTED)result[t]=await fingerprint(c,t);
 const entityIds=state.lineage_entity.map(e=>e.id);
 for(const t of tables){
  if(phase==='review'&&t.startsWith('lineage_profile_')){
   const where=t==='lineage_profile_revision'?'where not (t.entity_id=any($1::uuid[]))':
    'where not exists(select 1 from lineage_profile_revision p where p.id=t.revision_id and p.entity_id=any($1::uuid[]))';
   result[t]=await fingerprint(c,t,where,[entityIds]);
  }else result[t]=await fingerprint(c,t,'where not '+cohortPredicate(t),[JSON.stringify(state[t].map(r=>identity(t,r)))]);
 }
 result.prior_review_events=await fingerprint(c,'lineage_review_event','where assertion_id is null or not(assertion_id=any($1::uuid[]))',[state.lineage_assertion.map(a=>a.id)]);
 return result;
}
async function cohortCounts(c,state){
 const counts={};for(const t of tables)counts[t]=Number((await c.query(`select count(*) n from ${t} t where ${cohortPredicate(t)}`,[JSON.stringify(state[t].map(r=>identity(t,r)))])).rows[0].n);return counts;
}
function sameClaim(actual,original){
 return ['id','run_id','subject_entity_id','predicate','object_entity_id','object_text','summary_ar'].every(k=>isDeepStrictEqual(actual[k]??null,original[k]??null));
}

export async function executeCohort(pool,original,{phase='import',commit=false,database='qorbaa_pilot',user='qorbaa_pilot'}={}){
 need(['import','review'].includes(phase),'unknown historical phase');
 const state=project(original),c=await pool.connect();try{
  await c.query('begin');await c.query("set local lock_timeout='5s';set local statement_timeout='120s'");
  const target=(await c.query('select current_database() db,current_user usr')).rows[0];need(target.db===database&&target.usr===user,'unexpected target database');
  await c.query('select pg_advisory_xact_lock(170017)');
  await c.query('lock table '+[...new Set([...PROTECTED,...tables,'lineage_review_event'])].join(',')+' in share row exclusive mode');
  need((await c.query("select 1 from schema_migration where name='047_lineage_cycle_reachability.sql'")).rowCount===1,'scalable cycle-check migration must already be installed');
  const ids=state.lineage_assertion.map(a=>a.id),runIds=state.lineage_ingest_run.map(r=>r.id);
  // Existing sources are reused only with a validated identity; no metadata is overwritten.
  let reusedSources=0;
  for(let i=0;i<state.reference_source.length;i++){
   const row=(await c.query('select * from reference_source where source_id=$1',[state.reference_source[i].source_id])).rows[0];
   if(row){state.reference_source[i]=sourceCompatible(state.reference_source[i],row);reusedSources++;}
  }
  const before=await safetySnapshot(c,state,phase);
  // Snapshot the shared sources/places as well; they are excluded from unrelated-cohort hashes.
  const sharedBefore={};for(const t of ['reference_source','lineage_place'])sharedBefore[t]=(await c.query(`select to_jsonb(t) row from ${t} t where ${cohortPredicate(t)} order by to_jsonb(t)::text`,[JSON.stringify(state[t].map(r=>identity(t,r)))])).rows.map(r=>r.row);
  const preservedClaims=[];
  if(phase==='import'){
   const prior=(await c.query('select * from lineage_assertion where id=any($1::uuid[])',[ids])).rows;
   if(prior.length){
    const runs=(await c.query('select id,detail from lineage_ingest_run where id=any($1::uuid[])',[runIds])).rows;
    need(runs.every(r=>r.detail?.anazah_round3_load?.release_sha256===SHA),'prior cohort provenance missing');
    for(const old of prior){const a=state.lineage_assertion.find(x=>x.id===old.id);need(sameClaim(old,a),'existing claim differs from immutable artifact');preservedClaims.push(old);}
   }
   const existingIds=new Set(prior.map(a=>a.id));
   await insertRows(c,{...state,lineage_assertion:state.lineage_assertion.filter(a=>!existingIds.has(a.id))});
  }else{
   need(isDeepStrictEqual(await cohortCounts(c,state),Object.fromEntries(tables.map(t=>[t,state[t].length]))),'complete imported cohort required');
   const runs=(await c.query('select id,detail from lineage_ingest_run where id=any($1::uuid[])',[runIds])).rows;
   need(runs.length===runIds.length&&runs.every(r=>r.detail?.anazah_round3_load?.release_sha256===SHA),'loaded cohort provenance differs');
   const loaded=(await c.query('select * from lineage_assertion where id=any($1::uuid[]) order by id for update',[ids])).rows;
   let changed=0,preserved=0;
   for(const a of loaded){
    const source=original.lineage_assertion.find(x=>x.id===a.id);need(source&&sameClaim(a,source),'loaded historical claim changed');
    if(a.reviewer&&a.reviewer!==POLICY||!['needs_review','extracted','disputed'].includes(a.status)){preserved++;preservedClaims.push(a);continue;}
    const status=approvalFor(source);if(status===a.status&&a.reviewer===POLICY){preservedClaims.push(a);continue;}
    const supported=(await c.query(`select 1 from lineage_evidence e join reference_source_unit u on u.id=e.source_unit_id join reference_source s on s.source_id=u.source_id join lineage_ingest_run r on r.id=$2
      where e.assertion_id=$1 and e.stance='supports' and u.state='processed' and r.state='completed' and s.rights<>'denied'
      and (s.processing_basis='factual_research' or s.rights='permitted') and s.source_id not in ('S05','S06')
      and (nullif(trim(u.printed_page),'') is not null or nullif(trim(u.digital_page),'') is not null) limit 1`,[a.id,a.run_id])).rowCount;
    need(supported===1,'supporting evidence is no longer eligible');
    await c.query('update lineage_assertion set status=$2,reviewer=$3,decision_reason=$4,reviewed_at=now() where id=$1',
     [a.id,status,POLICY,status==='approved'?'اعتماد آلي لعرض رواية تاريخية مسندة بتفويض المالك D-166؛ لا يثبت نسب عضو ولا يعني فحصًا بشريًا للصفحة':status==='disputed'?'حفظ الخلاف الموثق؛ لا يحسمه اعتماد العرض التاريخي':'تعليق المسار إلى حين كفاية الدليل على نطاقه التاريخي']);changed++;
   }
   // Append only original claim summaries with their own approved supporting citations.
   for(const entity of state.lineage_entity){
    const facts=(await c.query(`select min(a.id::text)::uuid id,a.summary_ar,min(e.id::text)::uuid evidence_id from lineage_assertion a join lineage_evidence e on e.assertion_id=a.id and e.stance='supports'
      where a.subject_entity_id=$1 and a.id=any($2::uuid[]) and a.status='approved' group by a.predicate,a.summary_ar order by a.predicate,a.summary_ar`,[entity.id,ids])).rows;
    if(!facts.length)continue;
    const id=uuid([POLICY,'profile',entity.id,hash(facts)]);
    if((await c.query('select 1 from lineage_profile_revision where id=$1',[id])).rowCount)continue;
    await c.query('insert into lineage_profile_revision(id,entity_id,version,author) select $1,$2,coalesce(max(version),0)+1,$3 from lineage_profile_revision where entity_id=$2',[id,entity.id,POLICY+'/source-summaries']);
    for(const [i,f] of facts.entries()){
     await c.query('insert into lineage_profile_paragraph(revision_id,ordinal,body_ar) values($1,$2,$3)',[id,i+1,f.summary_ar]);
     await c.query('insert into lineage_profile_citation(revision_id,ordinal,evidence_id) values($1,$2,$3)',[id,i+1,f.evidence_id]);
    }
   }
  }
  await c.query('set constraints all immediate');
  if(preservedClaims.length){
   const actual=(await c.query('select * from lineage_assertion where id=any($1::uuid[]) order by id',[preservedClaims.map(a=>a.id)])).rows;
   need(isDeepStrictEqual(actual,preservedClaims.sort((a,b)=>a.id.localeCompare(b.id))),'preexisting cohort decisions changed');
  }
  need(isDeepStrictEqual(before,await safetySnapshot(c,state,phase)),'protected member data or preexisting historical rows changed');
  for(const t of ['reference_source','lineage_place'])for(const old of sharedBefore[t]){
   const row=(await c.query(`select to_jsonb(t) row from ${t} t where to_jsonb(t) @> $1::jsonb`,[JSON.stringify(identity(t,old))])).rows[0]?.row;
   need(isDeepStrictEqual(old,row),'shared source/place changed');
  }
  const counts=await cohortCounts(c,state);need(isDeepStrictEqual(counts,Object.fromEntries(tables.map(t=>[t,state[t].length]))),'cohort counts differ');
  const statuses=(await c.query('select status,count(*)::int n from lineage_assertion where id=any($1::uuid[]) group by status order by status',[ids])).rows;
  const publishable=Number((await c.query("select count(*) n from lineage_entity where id=any($1::uuid[]) and (visibility<>'internal' or verification_status='approved')",[state.lineage_entity.map(e=>e.id)])).rows[0].n);
  need(publishable===0,'historical entities must remain internal and unapproved');
  const unsupported=Number((await c.query(`select count(*) n from lineage_assertion a where a.id=any($1::uuid[]) and not exists(select 1 from lineage_evidence e join reference_source_unit u on u.id=e.source_unit_id join reference_source s on s.source_id=u.source_id where e.assertion_id=a.id and e.stance='supports' and u.state='processed' and s.rights<>'denied' and (s.processing_basis='factual_research' or s.rights='permitted') and (nullif(trim(u.printed_page),'') is not null or nullif(trim(u.digital_page),'') is not null))`,[ids])).rows[0].n);
  need(unsupported===0,'unsupported historical claims');
  await c.query(commit?'commit':'rollback');
  return {phase,committed:commit,decision:'D-166',release_sha256:SHA,policy:POLICY,cohort_counts:counts,reused_sources:reusedSources,status_counts:statuses,unsupported_claims:unsupported,publishable_entities:publishable,protected_tables_unchanged:true,prior_historical_rows_unchanged:true};
 }catch(error){await c.query('rollback');throw error;}finally{c.release();}
}

export function sanitizedFailure(error){
 const codes=new Set(['EACCES','EPERM','ENOENT','ENOTDIR','EROFS','ELOOP','ECONNREFUSED','ETIMEDOUT','ENOTFOUND','EAI_AGAIN',
  '08001','08006','28P01','28000','23502','23503','23505','23514','22001','22003','22P02','25P02','40P01','40001',
  '42703','42P01','42883','42501','42601','42704','53300','53100','53200','53400','57014','57P01','55P03','P0001']);
 return {status:'failed',code:codes.has(error?.code)?error.code:'withheld',reason:error?.safeMessage??'Historical operation failed; private details withheld'};
}
function receipt(path){const st=lstatSync(path);need(st.isFile()&&!st.isSymbolicLink()&&st.uid===0&&(st.mode&0o077)===0,'root-private receipt required');return JSON.parse(readFileSync(path,'utf8'));}
if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href){
 let pool;try{
  const {values:v}=parseArgs({options:{production:{type:'boolean'},commit:{type:'boolean'},phase:{type:'string'},release:{type:'string'},sha256:{type:'string'},'backup-receipt':{type:'string'},'verification-receipt':{type:'string'},'owner-approval':{type:'string'}}});
  need(v.production&&v['owner-approval']==='D-166'&&v.phase&&v.release&&v.sha256&&v['backup-receipt']&&v['verification-receipt'],'explicit production phase, owner approval, artifact and receipts required');
  const {state}=approvedPackage(v.release,v.sha256);backupReceipt(receipt(v['backup-receipt']));
  const checked=receipt(v['verification-receipt']),time=Date.parse(checked.verified_at);
  need(checked.original_verifier_passed===true&&checked.release_sha256===SHA&&checked.code_commit===ORIGIN&&checked.files_verified===31&&Number.isFinite(time)&&time<=Date.now()&&Date.now()-time<=86400000,'fresh original-verifier receipt required');
  const u=new URL(process.env.DATABASE_URL??'');need(['postgres:','postgresql:'].includes(u.protocol)&&u.hostname==='db'&&u.pathname==='/qorbaa_pilot'&&u.username==='qorbaa_pilot','unexpected production target');
  const {Pool}=require('pg');pool=new Pool({connectionString:u.href,max:1,options:'-c search_path=public'});
  console.log(JSON.stringify(await executeCohort(pool,state,{phase:v.phase,commit:!!v.commit})));
 }catch(error){console.error(JSON.stringify(sanitizedFailure(error)));process.exitCode=1;}finally{await pool?.end();}
}
