import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,readFileSync,writeFileSync,rmSync,mkdirSync,copyFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {prepareRelease,verifyRelease} from './release.mjs';
import {empty,ingestUnit,hash} from './engine.mjs';
import {execFileSync} from 'node:child_process';
import {source,fixture} from './fixtures.mjs';
test('pinned internal package verifies, detects corruption and cannot imply public readiness',()=>{
 const dir=mkdtempSync(join(tmpdir(),'lineage-release-'));try{
 const s=empty([source]);s.dataset_kind='synthetic';ingestUnit(s,'SYN',fixture());const out=join(dir,'candidate');const p=prepareRelease(s,out);
 assert.equal(verifyRelease(out,p.release_sha256).verified,true);assert.equal(p.manifest.public_catalog_ready,false);assert.throws(()=>verifyRelease(out),/SHA-256/);
 const state=readFileSync(join(out,'state.json'),'utf8');writeFileSync(join(out,'state.json'),state+' ');assert.throws(()=>verifyRelease(out,p.release_sha256),/checksum/);writeFileSync(join(out,'state.json'),state);
 const bad={...p.manifest,files:[{name:'../outside',sha256:'bad'},...p.manifest.files.slice(1)]};const body=JSON.stringify(bad);writeFileSync(join(out,'release.json'),body);assert.throws(()=>verifyRelease(out,hash(body)),/file set/);
 s.lineage_entity[0].visibility='publishable';assert.throws(()=>prepareRelease(s,join(dir,'public')),/internal only/);
 }finally{rmSync(dir,{recursive:true});}
});

test('existing-state CLI validation works in a runtime without the excluded source data directory',()=>{
 const dir=mkdtempSync(join(tmpdir(),'lineage-runtime-'));try{
 const tools=join(dir,'tools/lineage-research');mkdirSync(tools,{recursive:true});
 for(const name of ['engine.mjs','cli.mjs'])copyFileSync(new URL(name,import.meta.url),join(tools,name));
 const s=empty([source]);ingestUnit(s,'SYN',fixture());const state=join(dir,'state.json');writeFileSync(state,JSON.stringify(s));
 assert.deepEqual(JSON.parse(execFileSync(process.execPath,[join(tools,'cli.mjs'),'validate','--state',state],{encoding:'utf8'})),[]);
 }finally{rmSync(dir,{recursive:true});}
});

test('synthetic package tests work in an image without Git metadata',()=>{
 const dir=mkdtempSync(join(tmpdir(),'lineage-no-git-'));try{
 const s=empty([source]);s.dataset_kind='synthetic';ingestUnit(s,'SYN',fixture());const state=join(dir,'state.json');writeFileSync(state,JSON.stringify(s));const out=join(dir,'release');
 const env={...process.env,GIT_DIR:join(dir,'nonexistent')};const cli=new URL('release.mjs',import.meta.url).pathname;
 const prepared=JSON.parse(execFileSync(process.execPath,[cli,'prepare','--state',state,'--output',out],{encoding:'utf8',env}));assert.equal(prepared.manifest.code_commit,null);
 const verified=JSON.parse(execFileSync(process.execPath,[cli,'verify','--release',out,'--sha256',prepared.release_sha256],{encoding:'utf8',env}));assert.equal(verified.verified,true);
 }finally{rmSync(dir,{recursive:true});}
});

test('Anazah CLI requires a separate state and refuses switching the historical campaign',()=>{
 const d=mkdtempSync(join(tmpdir(),'anazah-scope-'));try{
 const state=join(d,'state.json');writeFileSync(state,JSON.stringify(empty([source])));const original=readFileSync(state,'utf8');
 assert.throws(()=>execFileSync(process.execPath,[new URL('./cli.mjs',import.meta.url).pathname,'report','--scope','anazah','--state',state],{stdio:'pipe'}),e=>String(e.stderr).includes('scope mismatch'));
 assert.equal(readFileSync(state,'utf8'),original);
 assert.throws(()=>execFileSync(process.execPath,[new URL('./cli.mjs',import.meta.url).pathname,'report','--scope','anazah'],{stdio:'pipe'}),e=>String(e.stderr).includes('independent --state'));
 const s=empty([source],{scope:'anazah'});ingestUnit(s,'SYN',fixture(1,{tribe:'عنزة'}));writeFileSync(state,JSON.stringify(s));const result=JSON.parse(execFileSync(process.execPath,[new URL('./cli.mjs',import.meta.url).pathname,'report','--state',state],{encoding:'utf8'}));assert.equal(result.tribes[0].tribe,'عنزة');assert.equal(result.tribes.length,1);
 }finally{rmSync(d,{recursive:true});}
});
