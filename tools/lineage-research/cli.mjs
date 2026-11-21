import {readFileSync,existsSync} from 'node:fs';
import {resolve,dirname} from 'node:path';
import {fileURLToPath} from 'node:url';
import {parseArgs} from 'node:util';
import {empty,registry,withState,ingestUnit,report,validate,exportData,SCOPES,scopeName,scopeTribes,inventoryUnit} from './engine.mjs';
const root=resolve(dirname(fileURLToPath(import.meta.url)),'../..');
const {values:v,positionals:[command]}=parseArgs({allowPositionals:true,options:{'batch-size':{type:'string'},state:{type:'string'},input:{type:'string'},source:{type:'string'},output:{type:'string'},resume:{type:'boolean'},write:{type:'boolean'},commit:{type:'boolean'},scope:{type:'string'},run:{type:'string'},actor:{type:'string'},reason:{type:'string'}}});
const statePath=resolve(v.state??'/workspace/lineage-private/state.json');
try{
 if(v.scope&&v.scope!=='four-tribes'&&!v.state)throw Error('an independent --state file is required for this scope');
 if(v.scope&&!Object.hasOwn(SCOPES,v.scope))throw Error('unknown research scope');
 if(v.scope&&existsSync(statePath)&&scopeName(JSON.parse(readFileSync(statePath,'utf8')))!==v.scope)throw Error('scope mismatch; use an independent state file');
 // Runtime images intentionally exclude data/. Existing releases carry their own registry.
 const sources=()=>registry(readFileSync(resolve(root,'data/lineage-research/SOURCES.csv'),'utf8'));
 if(command==='source-audit'){
  const audit=v.input?JSON.parse(readFileSync(v.input,'utf8')):[];
  const result=withState(statePath,!!v.write,s=>{if(!s.reference_source.length)Object.assign(s,empty(sources(),{scope:v.scope}));else for(const src of sources())if(!s.reference_source.some(r=>r.source_id===src.source_id))s.reference_source.push(src);for(const a of audit){const src=s.reference_source.find(r=>r.source_id===a.source_id);if(!src)throw Error('unregistered source');if(!['unknown','denied','metadata_only','permitted'].includes(a.rights))throw Error('invalid rights');if(a.rights==='permitted'&&!a.permission_locator)throw Error('permission evidence required');Object.assign(src,{rights:a.rights,processing_basis:a.processing_basis??null,permission_locator:a.permission_locator??null,rights_notes:a.reason,status:s.reference_source_unit.some(u=>u.source_id===a.source_id&&['processed','manual_review'].includes(u.state))?'partial':(a.rights==='permitted'||a.processing_basis==='factual_research'||a.rights==='metadata_only')?'pending':'blocked'});for(const k of ['publisher','edition','year_hijri','year_gregorian','volumes','copy_type'])if(a[k]!==undefined)src[k]=a[k];}return report(s);});console.log(JSON.stringify(result,null,2));
 }else if(['ingest','extract','inventory'].includes(command)){
  if(!v.input||!v.source)throw Error('input JSONL and source required');
  const lines=readFileSync(v.input,'utf8').split(/\r?\n/).filter(Boolean);let processed=0,skipped=0,manual=0;
  // Each committed unit survives later errors or interruption; exclusive state lock prevents concurrent overwrite.
  const preview=existsSync(statePath)?JSON.parse(readFileSync(statePath,'utf8')):empty(sources(),{scope:v.scope});
  const batchSize=Number(v['batch-size']??(command==='inventory'?250:1));if(!Number.isSafeInteger(batchSize)||batchSize<1)throw Error('positive batch-size required');
  for(let off=0;off<lines.length;off+=batchSize){
   const apply=s=>lines.slice(off,off+batchSize).map(line=>(command==='inventory'?inventoryUnit:ingestUnit)(s,v.source,JSON.parse(line)));
   const results=v.write?withState(statePath,true,apply):apply(preview);
   for(const r of results){if(r.skipped)skipped++;else processed++;if(r.state==='manual_review')manual++;}
  }
  console.log(JSON.stringify({dry_run:!v.write,new_units:processed,skipped,manual_review:manual,scope:scopeTribes(preview)}));
 }else if(command==='validate'||command==='report'){
  if(!existsSync(statePath))throw Error('state not found');const s=JSON.parse(readFileSync(statePath));const result=command==='report'?report(s):validate(s);console.log(JSON.stringify(result,null,2));if(validate(s).length)process.exitCode=1;
 }else if(command==='export'){
  if(!v.output)throw Error('output required');const s=JSON.parse(readFileSync(statePath));if(v.write)exportData(s,resolve(v.output));console.log(JSON.stringify({dry_run:!v.write,output:resolve(v.output),coverage:report(s)}));
 }else if(command==='import'||command==='rollback'){
  const {connect,importData,rollbackRun}=await import('./database.mjs');const pool=await connect(process.env.LINEAGE_TEST_DATABASE_URL??'',{testContainer:process.env.LINEAGE_TEST_CONTAINER==='1'});
  try{console.log(command==='import'?await importData(pool,JSON.parse(readFileSync(statePath)),{commit:!!v.commit}):await rollbackRun(pool,v.run,v.actor,v.reason,{commit:!!v.commit}));}finally{await pool.end();}
 }else throw Error('commands: source-audit, ingest, extract, validate, report, export, import, rollback; writes require --write / database --commit');
}catch(e){console.error(e.message);process.exitCode=1;}
