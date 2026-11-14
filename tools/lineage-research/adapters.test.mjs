import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,mkdirSync,writeFileSync,readFileSync,rmSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {execFileSync} from 'node:child_process';
test('offline family-chapter adapter uses page body, not navigation; unread pages remain pending',()=>{
 const d=mkdtempSync(join(tmpdir(),'lineage-adapter-'));try{
  const cache=join(d,'cache');mkdirSync(cache);writeFileSync(join(cache,'66.json'),JSON.stringify({state:'fetched',url:'https://example.invalid/synthetic/66',sha256:'synthetic'}));
  writeFileSync(join(cache,'66.html'),'<nav>· عائلة زائفة في (الزلفي)</nav><section data-page="66"><span data-o="0">· أسرة تركيبية</span><span data-o="20">في (الزلفي) من (فرع وهمي).</span></section>');
  execFileSync('python3',[new URL('./thahabi-adapter.py',import.meta.url).pathname,'--cache',cache,'--output',join(d,'out')]);
  const facts=readFileSync(join(d,'out/facts.jsonl'),'utf8').trim().split('\n').map(JSON.parse);assert.equal(facts.length,1);assert.equal(facts[0].entry.name_ar,'أسرة تركيبية');assert.ok(facts[0].locator.endsWith('#offset=0'));assert.equal(facts[0].source_content_hash,'synthetic');
  const inventory=readFileSync(join(d,'out/inventory.jsonl'),'utf8').trim().split('\n').map(JSON.parse);assert.equal(inventory.length,176);assert.equal(inventory.filter(r=>r.state==='pending').length,175);
 }finally{rmSync(d,{recursive:true});}
});
test('S04 reader adapter keeps printed volume/page and requires family wording',()=>{
 const d=mkdtempSync(join(tmpdir(),'lineage-library-'));try{
 const cache=join(d,'cache');mkdirSync(cache);writeFileSync(join(cache,'1.json'),JSON.stringify({page:1,state:'fetched',url:'https://example.invalid/read?p=1'}));
 writeFileSync(join(cache,'1.html'),'<article data-seq="1" data-print-page="27" data-vol="3"><h2 data-line="1">أسرة تركيبية:</h2><p>أسرة من أهل بريدة يرجع نسبها إلى قبيلة شمر.</p></article>');
 execFileSync('python3',[new URL('./library-adapters.py',import.meta.url).pathname,'--source','S04','--cache',cache,'--output',join(d,'out')]);
 const r=JSON.parse(readFileSync(join(d,'out/facts.jsonl'),'utf8'));assert.equal(r.printed_page,'27');assert.equal(r.volume,'3');assert.equal(r.entry.kind,'family');assert.equal(r.entry.scope_country,'SA');
 }finally{rmSync(d,{recursive:true});}
});
test('S01 OCR adapter checkpoints every page and rejects punctuation as family names',()=>{
 const d=mkdtempSync(join(tmpdir(),'lineage-ocr-'));try{
 const file=join(d,'synthetic.txt');writeFileSync(file,'في الرياض\nآل مثال تركيبي\nمن بني تميم.\nPAGE_SEPARATOR\nفي الرياض\n·\nمن بني تميم.');
 execFileSync('python3',[new URL('./jamhara-adapter.py',import.meta.url).pathname,'--input',file,'--output',join(d,'out')]);
 const rows=readFileSync(join(d,'out/facts.jsonl'),'utf8').trim().split('\n').map(JSON.parse);assert.equal(rows.length,1);assert.equal(rows[0].entry.name_ar,'آل مثال تركيبي');assert.equal(readFileSync(join(d,'out/inventory.jsonl'),'utf8').trim().split('\n').length,2);
 }finally{rmSync(d,{recursive:true});}
});
test('Khalid mention inventory counts vocalized tribe and ignores navigation/personal Khalid',()=>{
 const d=mkdtempSync(join(tmpdir(),'lineage-scan-'));try{
 const cache=join(d,'cache');mkdirSync(cache);
 writeFileSync(join(cache,'1.html'),'<nav>بني خالد</nav><article data-seq="1" data-print-page="3" data-vol="2"><h2 data-line="1">أسرة تركيبية:</h2><p>من بَنِي خَالِد</p></article><article data-seq="2" data-print-page="4" data-vol="2">خالد بن اسم تركيبي</article>');
 execFileSync('python3',[new URL('./scan-khalid.py',import.meta.url).pathname,'--source','S04','--input',cache,'--output',join(d,'out')]);
 const rows=readFileSync(join(d,'out/mention-index.jsonl'),'utf8').trim().split('\n').map(JSON.parse);assert.equal(rows.length,2);assert.deepEqual(rows.map(r=>r.mentions),[1,0]);assert.equal(rows[0].headings_to_review[0].status,'mention_only_not_family_classified');
 }finally{rmSync(d,{recursive:true});}
});
