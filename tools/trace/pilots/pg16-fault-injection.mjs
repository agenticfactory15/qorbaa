#!/usr/bin/env node
/** Run named invariant probes against a newly initialized, private loopback PG16 cluster. */
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { createServer } from 'node:net';
import { once } from 'node:events';
import { randomBytes, createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { assertionsFromVitest, gitIdentity } from '../evidence.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const api = 'services/api/';
export const PG16_FAULTS = [
  { id:'F-INJ-4', file:api+'src/governance/governance.service.ts', testFile:'test/governance-state-175.test.ts',
    title:'D-101: a reviewer who may not see the target is refused at vote() with the generic not_an_approver, and nothing is recorded',
    target:"if (voter && vkin && (await hiddenFrom(this.pool, vkin, voter, [req.target_person_id])).size) throw new ForbiddenException({ error: 'not_an_approver' });",
    mutated:'void vkin; // isolated review mutant', signature:/expected (?:200|201|409) to be 403/ },
  { id:'F-INJ-5', file:api+'src/ihsan/fund-governance.service.ts', testFile:'test/fund-governance.test.ts',
    title:"the fund policy is the moderator's, separate from the family's; «single» is refused unless the deployment permits it",
    target:"if (b.approval === 'single' && !singleAllowed()) throw new ConflictException({ error: 'single_not_permitted' });",
    mutated:"if (b.approval === 'single' && false) throw new ConflictException({ error: 'single_not_permitted' });",
    signature:/single_not_permitted/ },
  { id:'F-INJ-6', file:api+'src/imports/write.ts', testFile:'test/founding.test.ts',
    title:'the first invitation opens with the father’s name; then an undo asks first and keeps him and his fathers',
    target:'keep.add(p); queue.push(...(fathers.get(p) ?? []));',
    mutated:'keep.add(p); void fathers;', signature:/expected .*to (?:contain|be 200)|expected [45]\d\d to be 200/is },
  { id:'F-INJ-9', file:api+'src/invites/invites.service.ts', testFile:'test/invites.test.ts',
    title:'a used invitation detached from its person remains closed even with no saved credential',
    companion:'verifies with a normalised father name, opens a session and tells the inviter',
    target:"if (i.used_at && !i.person_account) return 'used';",
    mutated:'void i.used_at; // isolated review mutant', signature:/state[\s\S]*used|expected .+used/is },
];

export function classifyMutation(baseline, mutation, restored, title, companion = null) {
  const expected = new Set(companion ? [title,companion] : [title]);
  const complete = run => run?.fileOk && run.rows.length > 0 &&
    [...expected].every(name=>run.rows.some(r=>r.title===name)) && run.rows.every(r => ['passed','failed'].includes(r.status));
  const signature = run => run.rows.map(r => r.title).sort().join('\0');
  if (!complete(baseline) || baseline.exitCode !== 0 || baseline.rows.some(r => r.status !== 'passed')) return 'BASELINE_BLOCKED';
  if (!complete(restored) || restored.exitCode !== 0 || restored.rows.some(r => r.status !== 'passed') || signature(restored) !== signature(baseline)) return 'RESTORE_UNVERIFIED';
  if (!complete(mutation) || signature(mutation) !== signature(baseline)) return 'INCONCLUSIVE_MUTANT';
  const failures = mutation.rows.filter(r => r.status !== 'passed');
  if (mutation.exitCode === 0 && failures.length === 0) return 'SURVIVED';
  return mutation.exitCode === 1 && failures.length === expected.size &&
    [...expected].every(name=>failures.some(r=>r.title===name && r.assertion && r.signature))
    ? 'DETECTED' : 'INCONCLUSIVE_MUTANT';
}
const hash = value => createHash('sha256').update(value).digest('hex');
const exe = (bin, name) => path.join(bin, name + (process.platform === 'win32' ? '.exe' : ''));
function run(bin, args, options) {
  return spawnSync(bin,args,{ encoding:'utf8', maxBuffer:8 * 1024 * 1024, timeout:180_000, ...options });
}
function must(bin,args,opts) {
  const r=run(bin,args,opts);
  if(r.status!==0 || r.error || r.signal) throw new Error('isolated PostgreSQL step failed: '+path.basename(bin)+(r.error?.code ? ' ('+r.error.code+')' : ''));
  return (r.stdout || '').trim();
}
function privateEnvironment(env) {
  return Object.fromEntries(Object.entries(env).filter(([name]) =>
    /^(PATH|SYSTEMROOT|WINDIR|COMSPEC|TMP|TEMP|TMPDIR|HOME|USERPROFILE|LOCALAPPDATA|APPDATA|LANG|PNPM_HOME|NODE_PATH)$/i.test(name)));
}
async function freePort() {
  const listener=createServer();
  listener.listen({ host:'127.0.0.1', port:0, exclusive:true });
  await once(listener,'listening');
  const port=listener.address().port;
  await new Promise((resolve,reject)=>listener.close(err=>err ? reject(err) : resolve()));
  return port;
}

export async function runPg16Faults({ root=ROOT, env=process.env, outPath=null, selectedFaults=[] }={}) {
  const faults=selectedFaults.length ? PG16_FAULTS.filter(f=>selectedFaults.includes(f.id)) : PG16_FAULTS;
  const before=gitIdentity(root);
  const receipt={ schema:'qorbaa-pg16-fault-injection-v2', commit:before.commit, timestampUtc:new Date().toISOString(),
    environmentReady:false, blocker:null, results:[] };
  let dir, cluster, bin, started=false;
  const safeEnv=privateEnvironment(env);
  try {
    if (selectedFaults.some(id=>!faults.some(f=>f.id===id))) throw new Error('unknown fault ID');
    if (before.worktreeDirty || !before.commit) throw new Error('an exact clean dedicated worktree is required');
    if (env.TEST_DATABASE_URL || env.DATABASE_URL || env.QORBAA_E2E_DATABASE_URL) throw new Error('unset external database URLs; this runner provisions its own fixture');
    bin=env.QORBAA_PG16_BIN;
    if (!bin || !path.isAbsolute(bin)) throw new Error('set QORBAA_PG16_BIN to trusted PostgreSQL 16 binaries');
    if (!/^postgres \(PostgreSQL\) 16\./.test(must(exe(bin,'postgres'),['--version'],{ env:safeEnv }))) throw new Error('expected PostgreSQL 16');
    dir=fs.mkdtempSync(path.join(os.tmpdir(),'qorbaa-pg16-fault-'));
    cluster=path.join(dir,'data');
    const nonce=randomBytes(10).toString('hex');
    const role='qorbaa_fault_'+nonce, db=role+'_test', password=randomBytes(24).toString('hex');
    const passFile=path.join(dir,'init-password');
    fs.writeFileSync(passFile,password+'\n',{mode:0o600,flag:'wx'});
    must(exe(bin,'initdb'),['-D',cluster,'-U',role,'--pwfile',passFile,'--auth-host=scram-sha-256','--auth-local=trust','--encoding=UTF8','--locale=C'],{ env:safeEnv });
    fs.unlinkSync(passFile);
    const port=String(await freePort());
    started=true;
    // On Windows the detached server can retain inherited pipe handles even after pg_ctl exits.
    must(exe(bin,'pg_ctl'),['-D',cluster,'-l',path.join(dir,'postgres.log'),'-w','-t','20','-o','-h 127.0.0.1 -p '+port,'start'],
      { env:safeEnv, stdio:'ignore', timeout:30_000 });
    const sql=(database,statement)=>must(exe(bin,'psql'),['-X','-w','-A','-t','-h','127.0.0.1','-p',port,'-U',role,'-d',database,'-v','ON_ERROR_STOP=1','-c',statement],
      { env:{...safeEnv,PGPASSWORD:password} });
    const [version,actualData,bootRole]=sql('postgres',"select current_setting('server_version_num'), current_setting('data_directory'), current_user").split('|');
    if (!/^16\d{4}$/.test(version) || path.resolve(actualData)!==path.resolve(cluster) || bootRole!==role) throw new Error('private cluster identity check failed');
    sql('postgres','create database '+db);
    if(sql(db,'select current_database()')!==db) throw new Error('private database identity check failed');
    const testEnv={ ...safeEnv, TEST_DATABASE_URL:'postgresql://'+role+':'+password+'@127.0.0.1:'+port+'/'+db };
    receipt.environmentReady=true;
    receipt.isolation={ version, loopback:true, newCluster:true, privateRole:true };
    for (const f of faults) {
      const file=path.join(root,f.file);
      const original=fs.readFileSync(file);
      const code=original.toString('utf8');
      if(code.split(f.target).length !== 2) {
        receipt.results.push({id:f.id,status:'INVALID_TARGET'});
        continue;
      }
      const suite=(phase)=>{
        const out=path.join(dir,f.id+'-'+phase+'.json');
        const r=run('pnpm',['--filter','@qurba/api','exec','vitest','run',f.testFile,'--reporter=json','--outputFile='+out],
          {cwd:root,env:testEnv,shell:process.platform==='win32'});
        let rows=[], fileOk=false;
        try {
          const reporter=JSON.parse(fs.readFileSync(out,'utf8'));
          rows=assertionsFromVitest(reporter,root);
          fileOk=!r.error && !r.signal && rows.every(x=>x.file===api+f.testFile);
          reporter.testResults.flatMap(x=>x.assertionResults).forEach((a,i)=>{
            if(rows[i].status==='failed') rows[i].signature=a.failureMessages?.some(s=>f.signature.test(s))===true;
          });
        } catch {}
        return { exitCode:r.status, fileOk, rows };
      };
      const baseline=suite('baseline');
      if (!baseline.fileOk || baseline.exitCode!==0 || !baseline.rows.some(r=>r.title===f.title) || baseline.rows.some(r=>r.status!=='passed')) {
        receipt.results.push({id:f.id,test:f.title,status:'BASELINE_BLOCKED',baseline:{exitCode:baseline.exitCode,tests:baseline.rows.length}});
        continue;
      }
      const testedBefore=hash(original);
      let mutation;
      try {
        fs.writeFileSync(file,code.replace(f.target,f.mutated));
        mutation=suite('mutant');
      } finally { fs.writeFileSync(file,original); }
      const restored=suite('restored');
      const restoredSource=hash(fs.readFileSync(file))===testedBefore;
      const after=gitIdentity(root);
      const status=restoredSource && after.commit===before.commit && !after.worktreeDirty
        ? classifyMutation(baseline,mutation,restored,f.title,f.companion) : 'RESTORE_UNVERIFIED';
      const counts=r=>({exitCode:r.exitCode,tests:r.rows.length,passed:r.rows.filter(a=>a.status==='passed').length,
        failed:r.rows.filter(a=>a.status==='failed').map(a=>({title:a.title,assertion:a.assertion,expectedSignature:a.signature}))});
      receipt.results.push({id:f.id,file:f.file,test:f.title,status,restoredSource,sourceSha256:testedBefore,
        baseline:counts(baseline),mutant:counts(mutation),restored:counts(restored)});
      if (status==='RESTORE_UNVERIFIED') break;
    }
  } catch (e) {
    receipt.blocker=receipt.environmentReady ? 'isolated verification aborted' : e.message;
  } finally {
    if(started) {
      const control=(...args)=>run(exe(bin,'pg_ctl'),['-D',cluster,...args],{env:safeEnv,stdio:'ignore',timeout:30_000});
      const stop=control('-w','-t','20','-m','fast','stop');
      let status=stop.status===0 ? 3 : control('status').status;
      if (status===0 && receipt.environmentReady) {
        control('-w','-t','10','-m','immediate','stop');
        status=control('status').status;
      }
      receipt.clusterStopped=status===3 || !fs.existsSync(path.join(cluster,'postmaster.pid'));
    }
    if(dir && (!started || receipt.clusterStopped)) fs.rmSync(dir,{recursive:true,force:true});
    const done=new Set(receipt.results.map(r=>r.id));
    for(const f of faults) if(!done.has(f.id)) receipt.results.push({id:f.id,status:'INCONCLUSIVE_ENV_BLOCKED'});
    if(outPath) fs.writeFileSync(path.resolve(outPath),JSON.stringify(receipt,null,2)+'\n',{flag:'wx',mode:0o600});
  }
  return receipt;
}

if(process.argv[1] && path.resolve(process.argv[1])===path.resolve(fileURLToPath(import.meta.url))) {
  const i=process.argv.indexOf('--out');
  const selectedFaults=process.argv.flatMap((arg,index)=>arg==='--fault' ? [process.argv[index+1] ?? ''] : []);
  const result=await runPg16Faults({outPath:i<0 ? null : process.argv[i+1],selectedFaults});
  console.log(JSON.stringify(result,null,2));
  process.exitCode=!result.environmentReady ? 2 : result.blocker || !result.clusterStopped || result.results.some(x=>x.status!=='DETECTED') ? 1 : 0;
}
