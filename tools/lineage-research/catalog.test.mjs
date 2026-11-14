import {test} from 'node:test';
import assert from 'node:assert/strict';
import {empty,ingestUnit,inventoryUnit} from './engine.mjs';
import {source,fixture} from './fixtures.mjs';
import {familyCatalog} from './catalog.mjs';
test('catalog preserves homonyms, family parents and page-specific edges without approval',()=>{
 const s=empty([source]);const f=fixture();inventoryUnit(s,'SYN',{...f,digital_page:'next',entry:undefined,state:'manual_review',reason:'continuation'});
 f.entry.lineage_chain=[{name_ar:'أسرة أصل تركيبية',kind:'family'},{name_ar:'بطن تركيبي',kind:'branch'}];
 f.edge_evidence=[{edge:1,digital_page:'next',locator:'synthetic:next'}];ingestUnit(s,'SYN',f);
 ingestUnit(s,'SYN',fixture(2,{name_ar:f.entry.name_ar,qualifier:'موطن آخر',disputed:true}));
 const rows=familyCatalog(s);assert.equal(rows.filter(r=>r.name_ar===f.entry.name_ar).length,2);assert.ok(rows.every(r=>!r.publishable));
 const row=rows.find(r=>r.path.length===4);assert.equal(row.evidence[1].locator,'synthetic:next');assert.equal(row.path[1].kind,'family');
 const bad=fixture(3);bad.edge_evidence=[{edge:0,digital_page:'missing',locator:'synthetic:missing'}];assert.throws(()=>ingestUnit(s,'SYN',bad),/inventoried/);
});
test('shared branch claims do not manufacture paths between different source entries',()=>{
 const s=empty([source]);const chain=[{name_ar:'فرع مشترك تركيبي',kind:'branch',qualifier:'سياق واحد'}];
 ingestUnit(s,'SYN',fixture(1,{lineage_chain:chain}));ingestUnit(s,'SYN',fixture(2,{tribe:'بني خالد',lineage_chain:chain}));
 const rows=familyCatalog(s);assert.equal(rows.length,2);assert.equal(rows[0].tribe,'بني تميم');assert.equal(rows[1].tribe,'بني خالد');
 const parent=s.lineage_entity.find(e=>e.name_ar==='أسرة تركيبية 1');
 const f=fixture(3,{lineage_chain:[{name_ar:parent.name_ar,kind:'family',existing_entity_id:parent.id}]});ingestUnit(s,'SYN',f);
 assert.equal(s.lineage_entity.filter(e=>e.name_ar===parent.name_ar).length,1);
 const invalid=fixture(4,{lineage_chain:[{name_ar:'اسم مختلف',kind:'family',existing_entity_id:parent.id}]});assert.throws(()=>ingestUnit(s,'SYN',invalid),/explicit chain entity/);
});
test('out-of-scope tribe is admitted only as an explained homonym comparison',()=>{
 const s=empty([source]);const f=fixture(1,{tribe:'قبيلة تركيبية مقارنة'});assert.throws(()=>ingestUnit(s,'SYN',f),/outside/);
 f.entry.research_role='homonym_disambiguation';f.entry.disambiguation_reason='distinct synthetic household with same surname';ingestUnit(s,'SYN',f);
 assert.equal(familyCatalog(s)[0].tribe,'قبيلة تركيبية مقارنة');assert.equal(s.lineage_ingest_run[0].detail.disambiguation_reason,f.entry.disambiguation_reason);
});
