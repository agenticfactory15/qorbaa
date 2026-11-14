// Synthetic only. Never feeds the research coverage report.
import {writeFileSync,mkdirSync} from 'node:fs';
import {resolve} from 'node:path';
import {empty,ingestUnit,exportData} from './engine.mjs';
import {source,fixture} from './fixtures.mjs';
const out=resolve(process.argv[2]??'/tmp/qorbaa-lineage-synthetic');mkdirSync(out,{recursive:true,mode:0o700});
const state=empty([source]);state.dataset_kind='synthetic';
for(let i=1;i<=24;i++)ingestUnit(state,'SYN',fixture(i));
writeFileSync(resolve(out,'state.json'),JSON.stringify(state,null,2),{mode:0o600});
exportData(state,resolve(out,'export'));console.log(JSON.stringify({synthetic:true,output:out,entries:24}));
