/* Read-only analysis. Run from checkout root after locked workspace install.
   Output dir must be separate from source. No subprocess, network, or app execution. */
const fs = require('node:fs');
const path = require('node:path');
const ts = require(path.resolve('node_modules/typescript'));
const output = process.argv[2];
if (!output) throw Error('Pass an output directory');
fs.mkdirSync(output, { recursive: true });
const roots=['services/api/src','apps/web/src','packages'];
const walk = dir => fs.readdirSync(dir,{withFileTypes:true}).flatMap(e=>{
  const p=path.join(dir,e.name);
  if(e.isDirectory()) return /^(node_modules|dist|test|tests|__tests__|\.git)$/.test(e.name)?[]:walk(p);
  return /\.[cm]?tsx?$/.test(e.name)&&!/(\.d\.ts|\.test\.|\.spec\.)/.test(e.name)&&(!p.startsWith('packages/')||p.split(path.sep)[2]==='src')?[p]:[];
});
const files=roots.flatMap(walk).sort(), fileSet=new Set(files);
const nodes=new Map(files.map(f=>[f,ts.createSourceFile(f,fs.readFileSync(f,'utf8'),ts.ScriptTarget.Latest,true,f.endsWith('.tsx')?ts.ScriptKind.TSX:ts.ScriptKind.TS)]));
const names=new Set(['IfStatement','ForStatement','ForInStatement','ForOfStatement','WhileStatement','DoStatement','CatchClause','CaseClause','ConditionalExpression']);
const logical=new Set([ts.SyntaxKind.AmpersandAmpersandToken,ts.SyntaxKind.BarBarToken,ts.SyntaxKind.QuestionQuestionToken]);
const isFn=n=>ts.isFunctionLike(n)&&!!n.body;
const functions=[], edges=[], tokens=new Map();
for(const [f,s] of nodes){
 const line=p=>s.getLineAndCharacterOfPosition(p).line+1;
 function visit(n){
  if(isFn(n)){
   let complexity=1;
   function score(x){
    if(x!==n.body&&isFn(x))return;
    if(names.has(ts.SyntaxKind[x.kind])||(ts.isBinaryExpression(x)&&logical.has(x.operatorToken.kind))) complexity++;
    ts.forEachChild(x,score);
   }
   score(n.body);
   let label=n.name?.getText(s)??(n.parent&&ts.isVariableDeclaration(n.parent)?n.parent.name.getText(s):'<callback>');
   if(n.parent&&ts.isClassLike(n.parent))label=(n.parent.name?.getText(s)??'<class>')+'.'+label;
   functions.push([f,line(n.getStart(s)),label,complexity,line(n.end)-line(n.getStart(s))+1]);
  }
  if((ts.isImportDeclaration(n)||ts.isExportDeclaration(n))&&n.moduleSpecifier&&ts.isStringLiteral(n.moduleSpecifier)){
   const name=n.moduleSpecifier.text;
   const x=path.normalize(path.join(path.dirname(f),name));
   const relative=name.startsWith('.')?[x,x.replace(/\.js$/,'.ts'),x+'.ts',x+'.tsx',path.join(x,'index.ts'),path.join(x,'index.tsx')].find(p=>fileSet.has(p)):null;
   edges.push([f,line(n.getStart(s)),relative??name,n.isTypeOnly||n.importClause?.isTypeOnly?'type':'value-or-mixed',relative?'internal':'module-or-unresolved']);
  }
  ts.forEachChild(n,visit);
 }
 visit(s);
 const scanner=ts.createScanner(ts.ScriptTarget.Latest,true,s.languageVariant,s.text);
 const a=[];
 for(let k=scanner.scan();k!==ts.SyntaxKind.EndOfFileToken;k=scanner.scan())a.push({key:k+':'+scanner.getTokenText(),line:line(scanner.getTokenStart())});
 tokens.set(f,a);
}
const min=65; const hashes=new Map(); const seen=new Set(); const clones=[];
for(const [f,a] of tokens){
 const keys=a.map(x=>x.key);
 for(let i=0;i<=keys.length-min;i++){
  const key=JSON.stringify(keys.slice(i,i+min));
  const prev=hashes.get(key);
  if(!prev){hashes.set(key,[f,i]);continue;}
  const [g,j]=prev;
  if(g===f)continue;
  const b=tokens.get(g);
  if(i>0&&j>0&&a[i-1].key===b[j-1].key)continue;
  let n=min;
  while(i+n<a.length&&j+n<b.length&&a[i+n].key===b[j+n].key)n++;
  if(a[i+n-1].line-a[i].line<5||b[j+n-1].line-b[j].line<5)continue;
  const k=[f,a[i].line,g,b[j].line].join('|');
  if(seen.has(k))continue;
  seen.add(k);
  clones.push([f,a[i].line,g,b[j].line,n]);
 }
}
const csv=(name,rows)=>fs.writeFileSync(path.join(output,name),rows.map(row=>row.map(x=>'"'+String(x).replaceAll('"','""')+'"').join(',')).join('\n')+'\n');
functions.sort((a,b)=>b[3]-a[3]||a[0].localeCompare(b[0])||a[1]-b[1]);
clones.sort((a,b)=>b[4]-a[4]);
csv('functions.csv',[['file','line','function','branch_score','lines'],...functions]);
csv('clone-candidates.csv',[['file_a','line_a','file_b','line_b','exact_tokens'],...clones]);
csv('web-and-workspace-imports.csv',[['file','line','import_target','kind','resolution'],...edges.filter(e=>!e[0].startsWith('services/'))]);
const groups=Object.fromEntries(roots.map(root=>{
 const xs=functions.filter(f=>f[0].startsWith(root+'/')), scores=xs.map(f=>f[3]).sort((a,b)=>a-b);
 return [root,{files:files.filter(f=>f.startsWith(root+'/')).length,functions:xs.length,atLeast15:xs.filter(f=>f[3]>=15).length,p95:scores[Math.ceil(scores.length*.95)-1],max:scores.at(-1)}];
}));
const web=files.filter(f=>f.startsWith('apps/'));
const neighbors=new Map(web.map(f=>[f,edges.filter(e=>e[0]===f&&e[3]!=='type'&&e[4]==='internal').map(e=>e[2])]));
const stack=[], open=new Set(), lo=new Map(), ix=new Map(), cycles=[];let number=0;
function dfs(x){
 ix.set(x,number);lo.set(x,number++);open.add(x);stack.push(x);
 for(const y of neighbors.get(x)??[]){if(!ix.has(y)){dfs(y);lo.set(x,Math.min(lo.get(x),lo.get(y)));}else if(open.has(y)) lo.set(x,Math.min(lo.get(x),ix.get(y)));}
 if(lo.get(x)===ix.get(x)){const c=[];let y;do{y=stack.pop();c.push(y);open.delete(y);}while(y!==x);if(c.length>1)cycles.push(c);}
}
for(const f of web)if(!ix.has(f))dfs(f);
const metrics={method:'branch opportunities per callable, no nested callable inheritance, include short circuits; exact scanner token overlap, no clone percentages',groups,cloneCandidates:clones.length,webResolvedImports:edges.filter(e=>e[0].startsWith('apps/')&&e[4]==='internal').length,webValueCycles:cycles};
fs.writeFileSync(path.join(output,'metrics.json'),JSON.stringify(metrics,null,2)+'\n');
console.log(JSON.stringify(metrics,null,2));
