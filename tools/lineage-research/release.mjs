// Offline deployment packaging. This command never opens a database connection.
import {readFileSync,writeFileSync,mkdirSync,rmSync,readdirSync} from 'node:fs';
import {resolve,dirname} from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {execFileSync} from 'node:child_process';
import {parseArgs} from 'node:util';
import {tables,validate,hash,exportData} from './engine.mjs';
const root=resolve(dirname(fileURLToPath(import.meta.url)),'../..');
const migrationDir=resolve(root,'services/api/migrations');
const runtimeFiles=['engine.mjs','database.mjs','cli.mjs','release.mjs'];
function codeHashes(){return runtimeFiles.map(name=>({name,sha256:hash(readFileSync(new URL(name,import.meta.url),'utf8'))}));}
function git(args){try{return execFileSync('git',args,{cwd:root,encoding:'utf8',stdio:'pipe'}).trim();}catch{return null;}}
function migrations(){return readdirSync(migrationDir).filter(f=>/^\d{3}_.+\.sql$/.test(f)).sort().map((name,i)=>{if(Number(name.slice(0,3))!==i+1)throw Error('noncontiguous migration set');return {name,sha256:hash(readFileSync(resolve(migrationDir,name),'utf8'))};});}
function checkInternal(s){
 const errors=validate(s);if(errors.length)throw Error(errors.join('; '));
 if(!s.lineage_entity.length)throw Error('empty release');
 if(s.lineage_entity.some(e=>e.visibility!=='internal'))throw Error('release is internal only; publication is a separate reviewed action');
 if(s.lineage_assertion.some(a=>!['extracted','needs_review','disputed','approved'].includes(a.status)))throw Error('release contains rejected/withdrawn assertions; select an explicit cohort');
}
const packagePaths=['state.json','export/manifest.json',...tables.flatMap(t=>[`export/${t}.csv`,`export/${t}.jsonl`])];
export function prepareRelease(s,output){
 checkInternal(s);const out=resolve(output);const commit=git(['rev-parse','HEAD']);
 if(s.dataset_kind!=='synthetic'&&(!commit||git(['status','--porcelain'])!==''))throw Error('historical release requires a clean pinned checkout');
 mkdirSync(out,{mode:0o700});
 try{
  writeFileSync(resolve(out,'state.json'),JSON.stringify(s,null,2),{mode:0o600});exportData(s,resolve(out,'export'));
  const manifest={format:1,mode:'internal-only',production_executed:false,public_catalog_ready:false,publication_authorized:false,code_commit:commit,runtime_files:codeHashes(),migrations:migrations(),dataset_kind:s.dataset_kind==='synthetic'?'synthetic':'historical-research',counts:Object.fromEntries(tables.map(t=>[t,s[t].length])),approved_assertions:s.lineage_assertion.filter(a=>a.status==='approved').length,files:packagePaths.map(name=>({name,sha256:hash(readFileSync(resolve(out,name),'utf8'))}))};
  const body=JSON.stringify(manifest,null,2);writeFileSync(resolve(out,'release.json'),body,{mode:0o600});return {release_sha256:hash(body),manifest};
 }catch(e){rmSync(out,{recursive:true});throw e;}
}
export function verifyRelease(output,expectedHash){
 if(!/^[a-f0-9]{64}$/.test(expectedHash??''))throw Error('expected release SHA-256 is required');
 const out=resolve(output),body=readFileSync(resolve(out,'release.json'),'utf8');if(hash(body)!==expectedHash)throw Error('release manifest checksum mismatch');
 const m=JSON.parse(body);if(m.format!==1||m.mode!=='internal-only'||m.publication_authorized!==false||m.public_catalog_ready!==false)throw Error('invalid internal release mode');
 if(!Array.isArray(m.files)||m.files.length!==packagePaths.length||new Set(m.files.map(f=>f.name)).size!==packagePaths.length||m.files.some(f=>!packagePaths.includes(f.name)))throw Error('invalid release file set');
 for(const f of m.files)if(hash(readFileSync(resolve(out,f.name),'utf8'))!==f.sha256)throw Error('release file checksum mismatch: '+f.name);
 if(JSON.stringify(m.migrations)!==JSON.stringify(migrations()))throw Error('release migration set differs from checkout');
 if(JSON.stringify(m.runtime_files)!==JSON.stringify(codeHashes()))throw Error('release runtime code differs from checkout');
 const commit=git(['rev-parse','HEAD']);if(commit&&m.code_commit&&m.code_commit!==commit)throw Error('release requires its pinned code commit');
 const s=JSON.parse(readFileSync(resolve(out,'state.json'),'utf8'));checkInternal(s);
 if(JSON.stringify(m.counts)!==JSON.stringify(Object.fromEntries(tables.map(t=>[t,s[t].length]))))throw Error('release row count mismatch');
 for(const t of tables){const lines=readFileSync(resolve(out,`export/${t}.jsonl`),'utf8').trim();const rows=lines?lines.split('\n').map(JSON.parse):[];if(hash(rows)!==hash(s[t]))throw Error('export differs from state: '+t);}
 return {verified:true,mode:m.mode,code_commit:m.code_commit,release_sha256:expectedHash,expected_migrations:m.migrations.length,counts:m.counts,public_catalog_ready:false};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href){
 try{const {values:v,positionals:[command]}=parseArgs({allowPositionals:true,options:{state:{type:'string'},output:{type:'string'},release:{type:'string'},sha256:{type:'string'}}});
  if(command==='prepare'&&v.state&&v.output)console.log(JSON.stringify(prepareRelease(JSON.parse(readFileSync(v.state,'utf8')),v.output)));
  else if(command==='verify'&&v.release)console.log(JSON.stringify(verifyRelease(v.release,v.sha256)));
  else throw Error('prepare --state FILE --output NEW_DIRECTORY | verify --release DIRECTORY --sha256 EXPECTED_HASH');
 }catch(e){console.error(e.message);process.exitCode=1;}
}
