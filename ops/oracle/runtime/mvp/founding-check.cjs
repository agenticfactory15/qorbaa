const {createRequire}=require('node:module');
const req=createRequire('/app/services/api/package.json');
const {Pool}=req('pg');
const {big}=req('@qurba/gedcom');
const {foundingImport,foundingRollback}=req('./dist/imports/founding.js');
(async()=>{
 const pool=new Pool({connectionString:'postgresql://qorbaa_pilot:disposable-mvp-test@db:5432/qorbaa_ci_test'});
 try{
 const bytes=new TextEncoder().encode(big(100000));
 const before=Number((await pool.query('select count(*) as n from person')).rows[0].n);
 const trial=await foundingImport(pool,bytes,{fileName:'synthetic-100000.ged',mode:'trial',encodingConfirmed:true});
 if(trial.state!=='trial'||!trial.reconciliation?.ok)throw Error('Trial reconciliation failed');
 const commit=await foundingImport(pool,bytes,{fileName:'synthetic-100000.ged',mode:'commit',encodingConfirmed:true});
 if(commit.state!=='committed'||!commit.reconciliation?.ok)throw Error('Commit reconciliation failed');
 const result=await foundingRollback(pool,commit.batchId,false);
 if(result.state!=='rolled_back'||Number((await pool.query('select count(*) as n from person')).rows[0].n)!==before)throw Error('Founding rollback failed');
 console.log(JSON.stringify({test:'founding-100000-synthetic',match:'100%',trial_ms:trial.ms,commit_ms:commit.ms,rollback:'passed',within_300s:commit.ms<=300000}));
 if(commit.ms>300000)throw Error('Founding commit exceeded 300 seconds');
 }finally{await pool.end();}
})().catch(e=>{console.error('Founding test FAILED: '+e.message);process.exitCode=1;});
