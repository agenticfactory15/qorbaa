// Review-facing projection. Paths are reported claims, never member lineage.
import {readFileSync,mkdirSync,writeFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {validate,csv,hash} from './engine.mjs';
export function familyCatalog(s){
 const errors=validate(s);if(errors.length)throw Error(errors.join('; '));
 const entities=new Map(s.lineage_entity.map(e=>[e.id,e]));
 const ancestry=s.lineage_assertion.filter(a=>['family_branch_of','subgroup_of','historically_associated_with','allied_with'].includes(a.predicate)&&!['withdrawn','rejected'].includes(a.status));
 const rows=[];
 for(const e of s.lineage_entity.filter(e=>e.kind==='family'&&e.visibility==='internal'&&!['rejected','withdrawn'].includes(e.verification_status))){
  function walk(id,nodes,claims,seen,runId){
   if(seen.has(id))throw Error('cycle in catalog candidate paths');
   const node=entities.get(id);if(!node)throw Error('unknown catalog entity');
   const edges=ancestry.filter(a=>a.subject_entity_id===id&&(!runId||a.run_id===runId));
   if(node.kind==='tribe'||!edges.length){
    const evidence=claims.flatMap(a=>s.lineage_evidence.filter(v=>v.assertion_id===a.id).map(v=>{const u=s.reference_source_unit.find(u=>u.id===v.source_unit_id);return {claim_id:a.id,stance:v.stance,source_id:u.source_id,volume:u.volume,printed_page:u.printed_page,digital_page:u.digital_page,locator:v.locator};}));
    rows.push({entity_id:e.id,name_ar:e.name_ar,aliases:s.lineage_name.filter(n=>n.entity_id===e.id).map(n=>n.name_ar),locality:e.qualifier,country:e.scope_country,path:nodes.map(n=>({id:n.id,name_ar:n.name_ar,kind:n.kind})),tribe:node.kind==='tribe'?node.name_ar:null,relationships:claims.map(a=>({id:a.id,predicate:a.predicate,status:a.status})),status:claims.some(a=>a.status==='disputed')?'disputed':'needs_review',publishable:false,summary_ar:claims[0]?.summary_ar??'',evidence});return;
   }
   for(const a of edges)walk(a.object_entity_id,[...nodes,entities.get(a.object_entity_id)],[...claims,a],new Set([...seen,id]),runId??a.run_id);
  }
  walk(e.id,[e],[],new Set());
 }
 return rows;
}
export function exportCatalog(s,out){const rows=familyCatalog(s);mkdirSync(out,{recursive:true});const files=[];for(const [name,body] of [['family_catalog.jsonl',rows.map(r=>JSON.stringify(r)).join('\n')+'\n'],['family_catalog.csv',csv(rows)]]){writeFileSync(resolve(out,name),body);files.push({name,sha256:hash(body),rows:rows.length});}const manifest={purpose:'internal-staging-review',publishable:false,approved_families:0,unique_family_entities:new Set(rows.map(r=>r.entity_id)).size,claim_paths:rows.length,files};writeFileSync(resolve(out,'catalog-manifest.json'),JSON.stringify(manifest,null,2));return manifest;}
if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href)console.log(JSON.stringify(exportCatalog(JSON.parse(readFileSync(process.argv[2])),process.argv[3])));
