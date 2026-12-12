// #260 REC-07 probe: cross-document navigations in real Chrome with default motion; logs each page reveal and any page error.
// Usage: node tools/recovery/vt-probe.cjs <built web dist>   (PLAYWRIGHT_CORE, CHROME optional)
const http=require('http'),fs=require('fs'),path=require('path');
const { chromium } = require(process.env.PLAYWRIGHT_CORE || 'playwright-core');
const dir=path.resolve(process.argv[2]);
const types={'.html':'text/html','.js':'text/javascript','.css':'text/css','.svg':'image/svg+xml','.woff2':'font/woff2','.png':'image/png','.webmanifest':'application/manifest+json'};
const s=http.createServer((q,r)=>{const u=decodeURIComponent(new URL(q.url,'http://x').pathname);
 if(u==='/api/family-apps/by-host'){r.writeHead(200,{'content-type':'application/json'});return r.end('{"kind":"general"}');}
 if(u.startsWith('/api/')){r.writeHead(401,{'content-type':'application/json'});return r.end('{"error":"unauthenticated"}');}
 let f=path.join(dir,u); if(!fs.existsSync(f)||fs.statSync(f).isDirectory()) f=path.join(dir,'index.html');
 r.writeHead(200,{'content-type':types[path.extname(f)]||'application/octet-stream'}); fs.createReadStream(f).pipe(r);}).listen(0,'127.0.0.1',async()=>{
 const base='http://127.0.0.1:'+s.address().port;
 const b=await chromium.launch({executablePath:process.env.CHROME || 'C:/Program Files/Google/Chrome/Application/chrome.exe'});
 const p=await b.newPage({viewport:{width:390,height:844}});
 const errs=[]; await p.addInitScript(()=>{ addEventListener('pagereveal',e=>{ const sheets=[...document.styleSheets].map(x=>(x.href||'inline').slice(-30)+':'+(()=>{try{return x.cssRules.length}catch(e){return 'x'}})()); console.log('REVEAL '+location.pathname+' vt='+!!e.viewTransition+' ready='+document.readyState+' sheets='+sheets.join(',')+' body='+document.body?.children.length); }); }); p.on('pageerror',e=>errs.push(p.url()+' '+e.name+': '+e.message)); p.on('console',m=>{if(m.text().startsWith('REVEAL'))errs.push(m.text())}); p.on('framenavigated',f=>{if(f===p.mainFrame())errs.push('nav '+f.url())});
 for (const [from,to] of [['/sign-in','/join'],['/','/sign-in'],['/','/join?intent=tree']]) { errs.push('--- '+from+' -> '+to); await p.goto(base+from,{waitUntil:'networkidle'}); await p.evaluate(t=>{location.href=t},to); await p.waitForTimeout(1200); }
 console.log(JSON.stringify(errs,null,1)); await b.close(); s.close();});
