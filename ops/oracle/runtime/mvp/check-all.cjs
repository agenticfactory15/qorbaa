const {spawnSync}=require('node:child_process');
const fs=require('node:fs');
const env={...process.env,NODE_ENV:'test',MAINTENANCE_WORKER:'off',PUSH_WORKER:'off',APP_ORIGIN:'https://web:8443',NOTES_KEY:Buffer.alloc(32,1).toString('base64'),TEST_DATABASE_URL:'postgresql://qorbaa_pilot:disposable-mvp-test@db:5432/qorbaa_ci_test'};
for(const args of [['typecheck'],['test']]){
 const r=spawnSync('pnpm',args,{cwd:'/app',env,stdio:'inherit'});
 if(r.status!==0)process.exit(r.status||1);
}
console.log('PASS: workspace typechecks and complete package/API/web test suites with real isolated PostgreSQL.');
