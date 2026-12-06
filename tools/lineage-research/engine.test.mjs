import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,readFileSync,existsSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {empty,ingestUnit,normalize,validate,report,exportData,withState,parseCSV,uuid,hash,tables} from './engine.mjs';
import {source,fixture} from './fixtures.mjs';
test('normalization is search-only',()=>{assert.equal(normalize('آل تَمـيم  '),'ال تميم');const s=empty([source]);ingestUnit(s,'SYN',fixture());assert.equal(s.lineage_entity[0].name_ar,'أسرة تركيبية 1');});
test('rights fail closed and input rejection is atomic',()=>{const s=empty([{...source,rights:'unknown'}]);assert.throws(()=>ingestUnit(s,'SYN',fixture()),/rights/);s.reference_source[0].rights='permitted';const before=JSON.stringify(s);assert.throws(()=>ingestUnit(s,'SYN',fixture(1,{kind:'family',classification_basis:null})),/classification/);assert.equal(JSON.stringify(s),before);});
test('24 units resume exactly; same-name localities remain distinct',()=>{const s=empty([source]);for(let i=1;i<=24;i++)ingestUnit(s,'SYN',fixture(i));for(let i=1;i<=24;i++)assert.equal(ingestUnit(s,'SYN',fixture(i)).skipped,true);assert.equal(s.lineage_assertion.length,24);ingestUnit(s,'SYN',fixture(25,{name_ar:'أسرة تركيبية 1',qualifier:'بلدة وهمية ثانية'}));assert.equal(s.lineage_entity_match_candidate.length,1);assert.equal(report(s).tribes[0].sa_families,25);assert.equal(report(s).tribes[0].approved_sa_families,0);assert.deepEqual(validate(s),[]);});
test('nisba and fakhdh are not families; foreign country excluded; alliance not descent',()=>{const s=empty([source]);ingestUnit(s,'SYN',fixture(1,{kind:'nisba_label'}));ingestUnit(s,'SYN',fixture(2,{kind:'fakhdh'}));ingestUnit(s,'SYN',fixture(3,{scope_country:'other'}));ingestUnit(s,'SYN',fixture(4,{predicate:'allied_with'}));assert.equal(report(s).tribes[0].sa_families,0);assert.equal(report(s).tribes[0].branches,1);});
test('ambiguous text and missing page checkpoint manual review',()=>{const s=empty([source]);const f=fixture();delete f.entry;f.text='التميمي';ingestUnit(s,'SYN',f);const g=fixture(2);delete g.printed_page;ingestUnit(s,'SYN',g);assert.equal(s.lineage_entity.length,0);assert.equal(s.reference_source_unit.filter(u=>u.state==='manual_review').length,2);});
test('approval needs supporting evidence and recorded review; context cannot approve',()=>{const s=empty([source]);ingestUnit(s,'SYN',fixture());s.lineage_assertion[0].status='approved';assert.ok(validate(s).includes('unsubstantiated approval'));Object.assign(s.lineage_assertion[0],{reviewer:'synthetic',reviewed_at:new Date().toISOString(),decision_reason:'synthetic check'});s.lineage_evidence[0].human_checked_at=new Date().toISOString();assert.deepEqual(validate(s),[]);s.lineage_evidence[0].stance='context_only';assert.ok(validate(s).length);});
test('CSV BOM, JSONL, manifest hashes and durable checkpoints',()=>{const p=mkdtempSync(join(tmpdir(),'lineage-'));try{const path=join(p,'state.json');withState(path,true,s=>Object.assign(s,empty([source])));withState(path,true,s=>ingestUnit(s,'SYN',fixture()));assert.throws(()=>withState(path,true,s=>{s.version='bad';throw Error('interrupted');}));assert.notEqual(JSON.parse(readFileSync(path)).version,'bad');const s=JSON.parse(readFileSync(path));exportData(s,join(p,'export'));assert.equal(readFileSync(join(p,'export/lineage_entity.csv'),'utf8')[0],'\ufeff');assert.ok(JSON.parse(readFileSync(join(p,'export/manifest.json'))).files.length>20);assert.ok(existsSync(path));assert.equal(parseCSV('a,b\n"a,b","x""y"\n')[0].b,'x"y');}finally{rmSync(p,{recursive:true});}});
test('multilevel chains, cited profiles and locality evidence survive export',()=>{const s=empty([source]);ingestUnit(s,'SYN',fixture(1,{lineage_chain:[{name_ar:'فرع تركيبي أول',kind:'branch'},{name_ar:'فخذ تركيبي ثان',kind:'fakhdh'}],historical_origin:'موضع تركيبي'}));assert.equal(s.lineage_assertion.filter(a=>a.predicate!=='located_in').length,3);assert.equal(s.lineage_profile_citation.length,1);assert.equal(s.lineage_entity_place.length,1);assert.equal(report(s).tribes[0].sa_families,1);assert.deepEqual(validate(s),[]);});
test('factual-research basis preserves unknown copyright and blocks raw text',()=>{const s=empty([{...source,rights:'unknown',permission_locator:null,processing_basis:'factual_research'}]);ingestUnit(s,'SYN',fixture());assert.equal(s.reference_source[0].rights,'unknown');assert.throws(()=>ingestUnit(s,'SYN',{...fixture(2),text:'source prose'}),/no source prose/);});
test('inventory records blocked pages with reasons without inventing entities',async()=>{const {inventoryUnit}=await import('./engine.mjs');const s=empty([source]);const u={edition:'unknown',volume:'unknown',entry_heading:'unreadable page',locator:'https://example.invalid/page',state:'blocked',reason:'HTTP 403'};assert.equal(inventoryUnit(s,'SYN',u).skipped,false);assert.equal(inventoryUnit(s,'SYN',u).skipped,true);assert.equal(s.lineage_entity.length,0);assert.equal(report(s).sources[0].blocked,1);assert.deepEqual(validate(s),[]);});
test('same name AND same town still remain distinct without explicit entry identity',()=>{const s=empty([source]);ingestUnit(s,'SYN',fixture(1,{name_ar:'أسرة تركيبية'}));ingestUnit(s,'SYN',fixture(2,{name_ar:'أسرة تركيبية'}));assert.equal(s.lineage_entity.filter(e=>e.kind==='family').length,2);assert.equal(s.lineage_entity_match_candidate.length,1);});
test('residence is an independent cited place assertion, not a lineage or permission edge',()=>{const s=empty([source]);ingestUnit(s,'SYN',fixture(1,{places:[{name_ar:'موضع تركيبي',kind:'reported_residence'}]}));assert.equal(s.lineage_place.length,1);assert.equal(s.lineage_entity_place.length,1);assert.ok(s.lineage_assertion.some(a=>a.predicate==='located_in'&&a.object_text==='موضع تركيبي'));assert.equal(report(s).tribes[0].sa_families,1);assert.deepEqual(validate(s),[]);});

test('Anazah is an explicit independent campaign; legacy scope and identities remain unchanged',()=>{
 const legacy=empty([source]),input=fixture(1,{tribe:'عنزة'});assert.throws(()=>ingestUnit(legacy,'SYN',input),/outside research scope/);assert.equal(legacy.lineage_entity.length,0);
 const s=empty([source],{scope:'anazah'});ingestUnit(s,'SYN',input);assert.equal(s.lineage_ingest_run[0].scope,'anazah');assert.equal(report(s).tribes.length,1);assert.equal(report(s).tribes[0].tribe,'عنزة');assert.equal(report(s).tribes[0].sa_families,1);assert.deepEqual(validate(s),[]);
 assert.equal(ingestUnit(s,'SYN',input).skipped,true);assert.throws(()=>ingestUnit(s,'SYN',fixture(2)),/outside research scope/);
 const again=empty([source]);ingestUnit(again,'SYN',fixture(1));assert.equal(again.research_scope,undefined);assert.equal(again.lineage_ingest_run[0].scope,'four-tribes');assert.equal(report(again).tribes.length,4);assert.throws(()=>empty([source],{scope:'all'}),/unknown research scope/);
});

// Golden digest measured against the pre-Anazah engine, not generated by the implementation under test.
test('legacy four-tribe entity/run/evidence/profile IDs retain their historical digest',()=>{
 const s=empty([source]);ingestUnit(s,'SYN',fixture(1,{lineage_chain:[{name_ar:'فرع تركيبي',kind:'branch'}],historical_origin:'موطن تركيبي'}));
 const ids=Object.fromEntries(tables.map(t=>[t,s[t].map(r=>r.id).filter(Boolean)]));assert.equal(hash(ids),'8564917d8b8bccebb3337a5494d8a9fd15b51a6bb05ac7a75d8b132c502c2dab');
});

test('superseded family headings stay auditable without inflating active family counts',()=>{
 const s=empty([source]);ingestUnit(s,'SYN',fixture(1));ingestUnit(s,'SYN',fixture(2));
 const first=s.lineage_entity.find(e=>e.kind==='family');first.verification_status='rejected';
 assert.equal(report(s).tribes[0].sa_families,1);
 assert.equal(report(s).tribes[0].transcribed_family_records,1);
 assert.equal(s.lineage_entity.filter(e=>e.kind==='family').length,2);
 assert.equal(s.lineage_assertion.length,2);assert.equal(s.lineage_evidence.length,2);
 assert.deepEqual(validate(s),[]);
});
