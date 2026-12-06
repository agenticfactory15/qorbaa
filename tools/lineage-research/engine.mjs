import {createHash} from 'node:crypto';
import {readFileSync,writeFileSync,renameSync,mkdirSync,rmSync,existsSync} from 'node:fs';
import {dirname,resolve} from 'node:path';
export const VERSION='1.0.0';
export const hash=x=>createHash('sha256').update(typeof x==='string'?x:JSON.stringify(x)).digest('hex');
export function uuid(x){const s=hash(x);return `${s.slice(0,8)}-${s.slice(8,12)}-5${s.slice(13,16)}-a${s.slice(17,20)}-${s.slice(20,32)}`;}
export const normalize=s=>s.normalize('NFKC').replace(/[\u064B-\u065F\u0670\u0640]/g,'').replace(/[أإآٱ]/g,'ا').replace(/ى/g,'ي').replace(/\s+/g,' ').trim();
export const TRIBES=['بني تميم','بني خالد','عتيبة','شمر'];
// Explicit independent campaigns; the historical four-tribe default and all legacy identities stay unchanged.
export const SCOPES={'four-tribes':TRIBES,anazah:['عنزة']};
export function scopeName(s){const name=s.research_scope??'four-tribes';if(!Object.hasOwn(SCOPES,name))throw Error('unknown research scope');return name;}
export const scopeTribes=s=>SCOPES[scopeName(s)];
export const tables=['reference_source','lineage_ingest_run','reference_source_unit','lineage_entity','lineage_name','lineage_assertion','lineage_evidence','lineage_place','lineage_entity_place','lineage_entity_match_candidate','lineage_assertion_conflict','lineage_profile_revision','lineage_profile_paragraph','lineage_profile_citation'];
export function empty(sources=[],{scope='four-tribes'}={}){if(!Object.hasOwn(SCOPES,scope))throw Error('unknown research scope');return {...(scope==='four-tribes'?{}:{research_scope:scope}),version:VERSION,...Object.fromEntries(tables.map(t=>[t,[]])),reference_source:sources,checkpoints:{}};}
export function requireText(x,label){if(typeof x!=='string'||!x.trim())throw Error(`missing ${label}`);return x;}
export function parseCSV(s){const rows=[];let row=[],v='',q=false;for(let i=0;i<s.length;i++){const c=s[i];if(c==='"'){if(q&&s[i+1]==='"'){v+='"';i++;}else q=!q;}else if(c===','&&!q){row.push(v);v='';}else if(c==='\n'&&!q){row.push(v.replace(/\r$/,''));rows.push(row);row=[];v='';}else v+=c;}if(v||row.length){row.push(v);rows.push(row);}const headers=rows.shift();return rows.filter(r=>r.some(Boolean)).map(r=>Object.fromEntries(headers.map((h,i)=>[h,r[i]??''])));}
export function registry(csv){return parseCSV(csv).map(r=>({source_id:r.id,title_ar:r.title_ar,author_ar:r.author_ar,url:r.entry_url,priority:r.priority,rights:r.rights_default,status:'pending',rights_notes:r.required_action}));}
function add(state,t,row,key='id'){const old=state[t].find(r=>r[key]===row[key]);if(old){if(hash(old)!==hash(row))throw Error(`immutable key collision ${t} ${row[key]}`);return old;}state[t].push(row);return row;}
// Deliberately narrow grammar: explicit type AND locality AND one named target tribe.
// Arbitrary prose, OCR ambiguities and pronouns remain review items, never guesses.
export function extractText(text){
 const m=/^أسرة\s+(.+?)\s+في\s+(.+?)\s+من\s+(بني تميم|بني خالد|عتيبة|شمر)[.۔]?$/u.exec(text.trim());
 return m?{name_ar:m[1],kind:'family',qualifier:m[2],scope_country:'unknown',tribe:m[3],classification_basis:'explicit family wording',summary_ar:`يورد المصدر أسرة ${m[1]} في ${m[2]} ضمن ${m[3]}.`}:null;
}
export function ingestUnit(state,sourceId,input){
 const source=state.reference_source.find(s=>s.source_id===sourceId);if(!source)throw Error('unknown source');
 if((source.rights!=='permitted'||!source.permission_locator)&&source.processing_basis!=='factual_research')throw Error('source processing rights not established');
 if(source.processing_basis==='factual_research'&&(!input.entry||input.text||input.short_excerpt))throw Error('factual research accepts original structured facts only; no source prose');
 for(const k of ['edition','volume','entry_heading','locator'])requireText(input[k],k);
 const contentHash=hash(input);const id=uuid([sourceId,input.edition,input.volume,input.locator,contentHash,VERSION]);
 if(state.checkpoints[id])return {skipped:true,id};
 // Atomic per source unit: reject before mutating, caller checkpoints only complete units.
 const next={...state,...Object.fromEntries(tables.map(t=>[t,[...(state[t]??[])]])),reference_source:state.reference_source.map(r=>({...r})),checkpoints:{...state.checkpoints}};const runId=uuid(['run',id]);
 const unit={id,source_id:sourceId,edition:input.edition,volume:input.volume,printed_page:input.printed_page??null,digital_page:input.digital_page??null,entry_heading:input.entry_heading,locator:input.locator,content_hash:contentHash,...(input.source_content_hash?{source_content_hash:input.source_content_hash}:{}),state:'manual_review',reason:'unparsed or insufficient type/locality/page evidence'};
 const entry=input.entry??extractText(input.text??'');
 add(next,'reference_source_unit',unit);
 add(next,'lineage_ingest_run',{id:runId,input_hash:contentHash,engine_version:VERSION,source_id:sourceId,scope:scopeName(state),state:'completed',detail:{unit_id:id}});
 if(entry){
  const kinds=['tribe','branch','fakhdh','family','alliance','nisba_label','unknown'];
  if(!kinds.includes(entry.kind))throw Error('invalid entity kind');
  requireText(entry.name_ar,'name_ar');requireText(entry.qualifier,'qualifier');
  if(!['SA','other','unknown'].includes(entry.scope_country))throw Error('explicit country required');
  if(entry.kind==='family'&&!entry.classification_basis)throw Error('family classification requires explicit evidence');
  if(!scopeTribes(next).includes(entry.tribe)&&!(entry.research_role==='homonym_disambiguation'&&entry.disambiguation_reason?.trim()))throw Error('outside research scope');
  requireText(entry.tribe,'tribe');
  if(entry.research_role==='homonym_disambiguation')next.lineage_ingest_run.find(r=>r.id===runId).detail.disambiguation_reason=entry.disambiguation_reason;
  if(sourceId==='S06'&&(entry.lineage_chain?.length||!['historically_associated_with','located_in'].includes(entry.predicate)))throw Error('S06 is context only');
  if(entry.stance&&!['supports','contradicts','context_only'].includes(entry.stance))throw Error('invalid evidence stance');
  if(!(input.printed_page||input.digital_page)){unit.reason='missing page; entry retained for manual review';}
  else {
   const stableKey=[sourceId,input.edition,entry.name_ar,entry.qualifier,entry.kind,input.identity_key??input.locator].join('|');
   const entity={id:uuid(stableKey),stable_key:stableKey,name_ar:entry.name_ar,normalized_search_name:normalize(entry.name_ar),kind:entry.kind,scope_country:entry.scope_country,qualifier:entry.qualifier,verification_status:'needs_review',visibility:'internal',...(entry.reported_history?{reported_history:entry.reported_history}:{}),...(entry.historical_origin?{historical_origin:entry.historical_origin}:{}),...(entry.distribution?{distribution:entry.distribution}:{})};
   add(next,'lineage_entity',entity);
   const tk=`scope-tribe|${entry.tribe}`;
   const tribe={id:uuid(tk),stable_key:tk,name_ar:entry.tribe,normalized_search_name:normalize(entry.tribe),kind:'tribe',scope_country:'SA',qualifier:scopeTribes(next).includes(entry.tribe)?'research scope label; not a sourced classification':'context tribe for explicit homonym disambiguation',verification_status:'needs_review',visibility:'internal'};
   add(next,'lineage_entity',tribe);
   const assertionId=uuid(['assertion',id,entity.id]);
   const predicate=entry.predicate??(entry.kind==='family'?'family_branch_of':'subgroup_of');
   if(!['family_branch_of','subgroup_of','allied_with','historically_associated_with'].includes(predicate))throw Error('invalid predicate');
   add(next,'lineage_assertion',{id:assertionId,run_id:runId,subject_entity_id:entity.id,predicate,object_entity_id:tribe.id,summary_ar:requireText(entry.summary_ar,'summary_ar'),status:entry.disputed?'disputed':'needs_review'});
   add(next,'lineage_evidence',{id:uuid(['evidence',assertionId]),assertion_id:assertionId,source_unit_id:id,stance:sourceId==='S06'?'context_only':(entry.stance??'supports'),locator:input.locator,extraction_method:input.extraction_method??(input.entry?'structured-transcription':'conservative-arabic-grammar'),extraction_version:VERSION});
   if(entry.lineage_chain?.length){
    const original=next.lineage_assertion.find(a=>a.id===assertionId);let child=entity;
    for(let i=0;i<entry.lineage_chain.length;i++){
     const parent=entry.lineage_chain[i];requireText(parent.name_ar,'chain name');
     if(!['family','branch','fakhdh','alliance','unknown'].includes(parent.kind))throw Error('invalid chain kind');
     const pk=[sourceId,input.edition,'chain',parent.name_ar,parent.qualifier??entry.tribe,parent.kind].join('|');
     let pe={id:uuid(pk),stable_key:pk,name_ar:parent.name_ar,normalized_search_name:normalize(parent.name_ar),kind:parent.kind,scope_country:parent.scope_country??'unknown',qualifier:parent.qualifier??entry.tribe,verification_status:'needs_review',visibility:'internal',...(parent.source_rank?{description_ar:`نوعه في المصدر ${sourceId}: ${requireText(parent.source_rank.label,'rank label')}؛ موضع النوع: ${requireText(parent.source_rank.locator,'rank locator')}`}:{})};
     if(parent.existing_entity_id){const existing=next.lineage_entity.find(e=>e.id===parent.existing_entity_id);if(!existing||existing.kind!==parent.kind||normalize(existing.name_ar)!==normalize(parent.name_ar))throw Error('invalid explicit chain entity reference');pe=existing;}
     else add(next,'lineage_entity',pe);
     const aid=i===0?assertionId:uuid(['chain',id,i]);
     if(i===0)original.object_entity_id=pe.id;
     else {add(next,'lineage_assertion',{id:aid,run_id:runId,subject_entity_id:child.id,predicate:'subgroup_of',object_entity_id:pe.id,summary_ar:`يربط المدخل ${child.name_ar} بفرع ${pe.name_ar}.`,status:entry.disputed?'disputed':'needs_review'});add(next,'lineage_evidence',{id:uuid(['evidence',aid]),assertion_id:aid,source_unit_id:id,stance:'supports',locator:input.locator,extraction_method:'structured-transcription',extraction_version:VERSION});}
     child=pe;
    }
    const aid=uuid(['chain-root',id]);add(next,'lineage_assertion',{id:aid,run_id:runId,subject_entity_id:child.id,predicate:'subgroup_of',object_entity_id:tribe.id,summary_ar:`يسند المدخل فرع ${child.name_ar} إلى ${entry.tribe}.`,status:entry.disputed?'disputed':'needs_review'});add(next,'lineage_evidence',{id:uuid(['evidence',aid]),assertion_id:aid,source_unit_id:id,stance:'supports',locator:input.locator,extraction_method:'structured-transcription',extraction_version:VERSION});
   }
   if(input.root_evidence_page&&entry.lineage_chain?.length){
    const u=next.reference_source_unit.find(u=>u.source_id===sourceId&&u.digital_page===input.root_evidence_page);
    if(!u)throw Error('book-scope source page must be inventoried before derived chain');
    const e=next.lineage_evidence.find(e=>e.assertion_id===uuid(['chain-root',id]));e.source_unit_id=u.id;e.locator=requireText(input.root_evidence_locator,'root evidence locator');
   }
   // Each edge can have its own page: continuation headings never transfer evidence silently.
   for(const ref of input.edge_evidence??[]){
    if(!Number.isSafeInteger(ref.edge)||ref.edge<0||ref.edge>(entry.lineage_chain?.length??0))throw Error('invalid evidence edge');
    const aid=ref.edge===0?assertionId:ref.edge===entry.lineage_chain.length?uuid(['chain-root',id]):uuid(['chain',id,ref.edge]);
    const u=next.reference_source_unit.find(u=>u.source_id===sourceId&&u.digital_page===ref.digital_page&&u.edition===input.edition);
    if(!u)throw Error('edge source page must be inventoried in same edition');
    const e=next.lineage_evidence.find(e=>e.assertion_id===aid);if(!e)throw Error('missing edge assertion');
    e.source_unit_id=u.id;e.locator=requireText(ref.locator,'edge evidence locator');
   }
   for(const place of [...(entry.places??[]),...(entry.historical_origin?[{name_ar:entry.historical_origin,kind:'historical_origin',qualifier:entry.place_qualifier}]:[])]){
    requireText(place.name_ar,'place name');if(!['historical_origin','reported_residence','historical_migration'].includes(place.kind))throw Error('invalid place relationship');
    const pid=uuid(['place',place.name_ar,entry.scope_country,place.qualifier??place.name_ar]);
    add(next,'lineage_place',{id:pid,name_ar:place.name_ar,country:entry.scope_country,qualifier:place.qualifier??place.name_ar,...(place.region?{region:place.region}:{})});
    const aid=uuid(['place-claim',id,pid,place.kind]);
    add(next,'lineage_assertion',{id:aid,run_id:runId,subject_entity_id:entity.id,predicate:'located_in',object_text:place.name_ar,summary_ar:`يسجل المدخل موطن ${entity.name_ar} في ${place.name_ar}.`,status:'needs_review'});
    const eid=uuid(['place-evidence',aid]);add(next,'lineage_evidence',{id:eid,assertion_id:aid,source_unit_id:id,stance:'supports',locator:input.locator,extraction_method:input.extraction_method??'structured-transcription',extraction_version:VERSION});
    next.lineage_entity_place.push({entity_id:entity.id,place_id:pid,kind:place.kind,evidence_id:eid});
   }
   const rev=uuid(['profile',id]);add(next,'lineage_profile_revision',{id:rev,entity_id:entity.id,version:next.lineage_profile_revision.filter(p=>p.entity_id===entity.id).length+1,author:'structured-research-transcription'});next.lineage_profile_paragraph.push({revision_id:rev,ordinal:1,body_ar:entry.summary_ar});next.lineage_profile_citation.push({revision_id:rev,ordinal:1,evidence_id:uuid(['evidence',assertionId])});
   for(const name of entry.aliases??[])next.lineage_name.push({entity_id:entity.id,name_ar:requireText(name,'alias'),kind:'orthographic',source_unit_id:id});
   unit.state='processed';unit.reason=null;
  }
 }
 next.checkpoints[id]={run_id:runId,state:unit.state};
 const src=next.reference_source.find(s=>s.source_id===sourceId);src.status='partial';
 // Never auto-merge or auto-adjudicate: propose normalized-name matches only.
 const groups=new Map();for(const e of next.lineage_entity){const bucket=groups.get(e.normalized_search_name)??[];bucket.push(e);groups.set(e.normalized_search_name,bucket);}
 const seenMatches=new Set(next.lineage_entity_match_candidate.map(c=>c.a+'|'+c.b));
 for(const bucket of groups.values())for(let i=0;i<bucket.length;i++)for(let j=i+1;j<bucket.length;j++){
  const [a,b]=[bucket[i].id,bucket[j].id].sort();const key=a+'|'+b;if(!seenMatches.has(key)){next.lineage_entity_match_candidate.push({a,b,reason:'same normalized name; locality/source identities remain separate',status:'pending'});seenMatches.add(key);}
 }
 const claims=new Map();for(const a of next.lineage_assertion){const key=a.subject_entity_id+'|'+a.predicate;const bucket=claims.get(key)??[];bucket.push(a);claims.set(key,bucket);}
 const seenConflicts=new Set(next.lineage_assertion_conflict.map(c=>c.a+'|'+c.b));
 for(const bucket of claims.values())for(let i=0;i<bucket.length;i++)for(let j=i+1;j<bucket.length;j++)if(bucket[i].object_entity_id!==bucket[j].object_entity_id){
  const [a,b]=[bucket[i].id,bucket[j].id].sort();const key=a+'|'+b;if(!seenConflicts.has(key)){next.lineage_assertion_conflict.push({a,b,reason:'different reported objects; preserve both claims and evidence',status:'unresolved'});seenConflicts.add(key);}
 }
 Object.assign(state,next);return {skipped:false,id,state:unit.state};
}
export function validate(s){
 const errors=[];try{scopeName(s);}catch{errors.push('invalid research scope');}for(const t of tables){const ids=s[t].map(r=>r.id).filter(Boolean);if(new Set(ids).size!==ids.length)errors.push(`${t}: duplicate id`);}
 const entity=new Map(s.lineage_entity.map(e=>[e.id,e]));const units=new Map(s.reference_source_unit.map(u=>[u.id,u]));const sources=new Map(s.reference_source.map(r=>[r.source_id,r]));const runs=new Map(s.lineage_ingest_run.map(r=>[r.id,r]));const assertions=new Map(s.lineage_assertion.map(a=>[a.id,a]));
 for(const a of s.lineage_assertion){if(!entity.has(a.subject_entity_id)||a.object_entity_id&&!entity.has(a.object_entity_id))errors.push('dangling entity');if(!runs.has(a.run_id))errors.push('dangling run');
  if(a.status==='approved'&&(!a.reviewer||!a.decision_reason||!a.reviewed_at||!s.lineage_evidence.some(e=>{const u=units.get(e.source_unit_id);return e.assertion_id===a.id&&e.stance==='supports'&&u?.state==='processed'&&(u.printed_page||u.digital_page)&&(sources.get(u.source_id)?.rights==='permitted'||sources.get(u.source_id)?.processing_basis==='factual_research')&&!['S05','S06'].includes(u.source_id)&&runs.get(a.run_id)?.state==='completed';})))errors.push('unsubstantiated approval');
 }
 for(const e of s.lineage_evidence)if(!assertions.has(e.assertion_id)||!units.has(e.source_unit_id)||!e.locator?.trim())errors.push('dangling or unlocated evidence');
 for(const u of s.reference_source_unit){if(!sources.has(u.source_id))errors.push('dangling source');if(['blocked','manual_review'].includes(u.state)&&!u.reason)errors.push('unexplained unit');}
 for(const r of s.reference_source)if(r.rights==='permitted'&&!r.permission_locator)errors.push('missing permission evidence');
 for(const e of s.lineage_entity){if(!e.name_ar?.trim()||!e.qualifier?.trim()||!['SA','other','unknown'].includes(e.scope_country))errors.push('invalid entity');}
 const evidence=new Map(s.lineage_evidence.map(e=>[e.id,e]));const profiles=new Map(s.lineage_profile_revision.map(p=>[p.id,p]));
 for(const n of s.lineage_name)if(!entity.has(n.entity_id)||!units.has(n.source_unit_id))errors.push('dangling alias');
 for(const p of s.lineage_profile_revision)if(!entity.has(p.entity_id))errors.push('dangling profile');
 for(const p of s.lineage_profile_paragraph)if(!profiles.has(p.revision_id)||!s.lineage_profile_citation.some(c=>c.revision_id===p.revision_id&&c.ordinal===p.ordinal))errors.push('uncited paragraph');
 for(const c of s.lineage_profile_citation){const e=evidence.get(c.evidence_id);const a=e&&assertions.get(e.assertion_id);const p=profiles.get(c.revision_id);if(!p||!a||a.subject_entity_id!==p.entity_id)errors.push('unrelated profile citation');}
 const places=new Map(s.lineage_place.map(p=>[p.id,p]));
 for(const ep of s.lineage_entity_place){const e=evidence.get(ep.evidence_id);const a=e&&assertions.get(e.assertion_id);if(!entity.has(ep.entity_id)||!places.has(ep.place_id)||a?.subject_entity_id!==ep.entity_id||a?.predicate!=='located_in'||a?.object_text!==places.get(ep.place_id)?.name_ar)errors.push('invalid place provenance');}
 for(const c of s.lineage_assertion_conflict??[])if(!assertions.has(c.a)||!assertions.has(c.b))errors.push('dangling conflict');
 const edges=s.lineage_assertion.filter(a=>a.status==='approved'&&['subgroup_of','family_branch_of'].includes(a.predicate));
 function visit(id,path){if(path.has(id))return true;return edges.filter(a=>a.subject_entity_id===id).some(a=>visit(a.object_entity_id,new Set([...path,id])));}
 if(edges.some(a=>visit(a.subject_entity_id,new Set())))errors.push('approved cycle');
 return [...new Set(errors)];
}
export function report(s){
 const tribes=scopeTribes(s).map(name=>{const root=s.lineage_entity.find(e=>e.stable_key===`scope-tribe|${name}`);const related=new Set();const queue=root?[root.id]:[];while(queue.length){const id=queue.shift();for(const a of s.lineage_assertion)if(a.object_entity_id===id&&['family_branch_of','subgroup_of'].includes(a.predicate)&&!['withdrawn','rejected'].includes(a.status)&&s.lineage_evidence.some(e=>e.assertion_id===a.id&&e.stance==='supports')&&!related.has(a.subject_entity_id)){related.add(a.subject_entity_id);queue.push(a.subject_entity_id);}}
 const approvedRelated=new Set();const aq=root?[root.id]:[];while(aq.length){const id=aq.shift();for(const a of s.lineage_assertion)if(a.object_entity_id===id&&a.status==='approved'&&['family_branch_of','subgroup_of'].includes(a.predicate)&&!approvedRelated.has(a.subject_entity_id)){approvedRelated.add(a.subject_entity_id);aq.push(a.subject_entity_id);}}
 const es=s.lineage_entity.filter(e=>related.has(e.id));return {tribe:name,sa_families:es.filter(e=>e.kind==='family'&&e.scope_country==='SA'&&!['rejected','withdrawn'].includes(e.verification_status)).length,approved_sa_families:es.filter(e=>e.kind==='family'&&e.scope_country==='SA'&&!['rejected','withdrawn'].includes(e.verification_status)&&approvedRelated.has(e.id)).length,transcribed_family_records:es.filter(e=>e.kind==='family'&&e.scope_country==='SA'&&!['rejected','withdrawn'].includes(e.verification_status)&&s.lineage_assertion.some(a=>a.subject_entity_id===e.id&&s.lineage_evidence.some(ev=>ev.assertion_id===a.id&&['structured-transcription','structured-ocr-text-transcription'].includes(ev.extraction_method)))).length,branches:es.filter(e=>['branch','fakhdh'].includes(e.kind)).length,unknown:es.filter(e=>e.kind==='unknown'||e.scope_country==='unknown').length,disputes:s.lineage_assertion.filter(a=>related.has(a.subject_entity_id)&&a.status==='disputed').length,duplicate_candidates:s.lineage_entity_match_candidate.filter(c=>related.has(c.a)||related.has(c.b)).length};});
 return {version:VERSION,tribes,sources:s.reference_source.map(src=>{const us=s.reference_source_unit.filter(u=>u.source_id===src.source_id);return {source_id:src.source_id,rights:src.rights,status:src.status,enumeration_complete:false,total_scope_units:null,enumerated_units:us.length,distinct_digital_page_labels:new Set(us.map(u=>u.digital_page).filter(Boolean)).size,pages_by_edition:Object.fromEntries([...new Set(us.map(u=>u.edition))].map(ed=>[ed,new Set(us.filter(u=>u.edition===ed).map(u=>u.volume+'|'+u.digital_page).filter(x=>!x.endsWith('|null'))).size])),pending:us.filter(u=>u.state==='pending').length,processed:us.filter(u=>u.state==='processed').length,blocked:us.filter(u=>u.state==='blocked').length,manual_review:us.filter(u=>u.state==='manual_review').length,missed_locators:us.filter(u=>!u.locator).length};}),errors:validate(s),note:'Counts describe extracted records, not exhaustive tribe populations. Name candidates remain distinct; cross-source counts may include unresolved duplicates.'};
}
export function csv(rows){const cols=[...new Set(rows.flatMap(Object.keys))];const quote=v=>'"'+String(typeof v==='object'&&v!==null?JSON.stringify(v):v??'').replaceAll('"','""')+'"';return '\ufeff'+[cols.map(quote).join(','),...rows.map(r=>cols.map(k=>quote(r[k])).join(','))].join('\r\n')+'\r\n';}
export function exportData(s,out){if(validate(s).length)throw Error(validate(s).join('; '));mkdirSync(out,{recursive:true});const files=[];for(const t of tables)for(const [ext,body] of [['jsonl',s[t].map(x=>JSON.stringify(x)).join('\n')+(s[t].length?'\n':'')],['csv',csv(s[t])]]){const name=`${t}.${ext}`;writeFileSync(resolve(out,name),body);files.push({name,rows:s[t].length,sha256:hash(body)});}writeFileSync(resolve(out,'manifest.json'),JSON.stringify({engine_version:VERSION,visibility:'internal',synthetic:s.dataset_kind==='synthetic',files,coverage:report(s)},null,2));}
export function withState(path,write,fn){mkdirSync(dirname(path),{recursive:true});const lock=path+'.lock';if(write)mkdirSync(lock);try{const s=existsSync(path)?JSON.parse(readFileSync(path,'utf8')):empty();const result=fn(s);if(write){const tmp=path+'.tmp';writeFileSync(tmp,JSON.stringify(s,null,2),{mode:0o600});renameSync(tmp,path);}return result;}finally{if(write)rmSync(lock,{recursive:true});}}

// Inventory checkpoints record discovered/unreadable pages without manufacturing claims.
export function inventoryUnit(s,sourceId,input){
 if(!s.reference_source.some(r=>r.source_id===sourceId))throw Error('unknown source');
 for(const k of ['edition','volume','entry_heading','locator'])requireText(input[k],k);
 if(!['pending','blocked','manual_review'].includes(input.state))throw Error('invalid inventory state');
 if(input.state!=='pending')requireText(input.reason,'reason');
 const contentHash=hash(input);const id=uuid(['inventory',sourceId,contentHash]);
 if(s.reference_source_unit.some(u=>u.id===id))return {skipped:true,id};
 s.reference_source_unit.push({id,source_id:sourceId,edition:input.edition,volume:input.volume,entry_heading:input.entry_heading,locator:input.locator,printed_page:input.printed_page??null,digital_page:input.digital_page??null,content_hash:contentHash,state:input.state,reason:input.reason??null});
 const src=s.reference_source.find(r=>r.source_id===sourceId);src.status=s.reference_source_unit.some(u=>u.source_id===sourceId&&['processed','manual_review'].includes(u.state))?'partial':input.state==='pending'?'pending':'blocked';
 s.checkpoints[id]={state:input.state};return {skipped:false,id,state:input.state};
}
