import {createRequire} from 'node:module';
import {tables,validate} from './engine.mjs';
import {isDeepStrictEqual} from 'node:util';
const require=createRequire(new URL('../../services/api/package.json',import.meta.url));
export function testDatabase(url,{testContainer=false}={}){
 const u=new URL(url);
 // The approved Oracle runner uses this one disposable DB on a Docker-internal network.
 // Never a general remote-host override; production mode and other DB names still fail closed.
 const isolatedRunner=testContainer&&process.env.NODE_ENV==='test'&&u.hostname==='db'&&u.pathname==='/qorbaa_ci_test'&&u.username==='qorbaa_pilot';
 if((!['localhost','127.0.0.1','[::1]'].includes(u.hostname)&&!isolatedRunner)||!u.pathname.endsWith('_test'))throw Error('research writes restricted to loopback *_test or the explicit isolated test runner');
 return url;
}
export async function connect(url,options={}){const {Pool}=require('pg');return new Pool({connectionString:testDatabase(url,options),max:2});}
export async function importData(pool,state,{commit=false}={}){
 const errors=validate(state);if(errors.length)throw Error(errors.join('; '));
 const c=await pool.connect();try{await c.query('begin');await c.query('select pg_advisory_xact_lock(170017)');
 await insertRows(c,state);
 await c.query('set constraints all immediate');await c.query(commit?'commit':'rollback');return {committed:commit};
 }catch(e){await c.query('rollback');throw e;}finally{c.release();}
}
// Caller owns the transaction and advisory lock; table/column allowlists remain enforced.
export async function insertRows(c,state){
 for(const t of tables){
  const allowed=(await c.query('select column_name from information_schema.columns where table_schema=current_schema() and table_name=$1',[t])).rows.map(r=>r.column_name);
  for(const row of state[t]){
  const keys=Object.keys(row);if(keys.some(k=>!allowed.includes(k)))throw Error(`unknown column ${t}`);
  const vals=keys.map(k=>typeof row[k]==='object'&&row[k]!==null?JSON.stringify(row[k]):row[k]);
  // Identifiers above are checked against the catalog and table allowlist.
  const result=await c.query(`insert into ${t} (${keys.map(k=>'"'+k+'"').join(',')}) values (${keys.map((_,i)=>'$'+(i+1)).join(',')}) on conflict do nothing returning *`,vals);
  if(!result.rowCount){const identity=keys.includes('id')?['id']:t==='reference_source'?['source_id']:t==='lineage_name'?['entity_id','name_ar','source_unit_id']:t==='lineage_entity_match_candidate'?['a','b']:keys;
   const old=(await c.query(`select * from ${t} where ${identity.map((k,i)=>`"${k}" is not distinct from $${i+1}`).join(' and ')}`,identity.map(k=>row[k]))).rows[0];
   if(!old||keys.some(k=>!isDeepStrictEqual(old[k],row[k])))throw Error(`existing row differs; explicit revision required: ${t}`);
  }
 }}
}
export async function rollbackRun(pool,runId,actor,reason,{commit=false}={}){
 if(!actor?.trim()||!reason?.trim())throw Error('rollback needs actor and reason');
 const c=await pool.connect();try{await c.query('begin');await c.query('select pg_advisory_xact_lock(170017)');
 const r=await c.query('select * from lineage_ingest_run where id=$1 for update',[runId]);if(!r.rowCount)throw Error('unknown run');
 // Dependencies on approved profile paragraphs/catalog links require an explicit replacement decision.
 const dep=await c.query(`select 1 from lineage_assertion a join lineage_evidence e on e.assertion_id=a.id
 where a.run_id=$1 and (exists(select 1 from lineage_profile_citation p join lineage_profile_revision v on v.id=p.revision_id where p.evidence_id=e.id and v.reviewer is not null)
 or exists(select 1 from lineage_catalog_link l where l.entity_id=a.subject_entity_id)) limit 1`,[runId]);if(dep.rowCount)throw Error('dependent review/profile/catalog edit blocks rollback');
 await c.query("update lineage_assertion set status='withdrawn',reviewer=$2,decision_reason=$3,reviewed_at=now() where run_id=$1 and status<>'withdrawn'",[runId,actor,reason]);
 await c.query("update lineage_ingest_run set state='rolled_back',finished_at=now() where id=$1",[runId]);
 await c.query('set constraints all immediate');await c.query(commit?'commit':'rollback');return {committed:commit};
 }catch(e){await c.query('rollback');throw e;}finally{c.release();}
}
