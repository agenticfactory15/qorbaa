// D-108 operator command inside the approved check image. Secrets stay inside Oracle.
const fs=require('node:fs'),{spawn}=require('node:child_process');
const args=process.argv.slice(2);
if(!args.includes('--production'))throw Error('--production is required');
const password=fs.readFileSync('/run/secrets/db_password','utf8').trim();
const env={...process.env,NODE_ENV:'production',DATABASE_URL:'postgresql://qorbaa_pilot:'+encodeURIComponent(password)+'@db:5432/qorbaa_pilot'};
const child=spawn(process.execPath,[args.includes('--owner-approval') ? '/app/tools/lineage-research/owner-approval.mjs' : '/app/tools/lineage-research/production.mjs',...args],{env,stdio:'inherit'});
for(const signal of ['SIGINT','SIGTERM'])process.on(signal,()=>child.kill(signal));
child.on('error',()=>process.exit(1));child.on('exit',code=>process.exit(code??1));
