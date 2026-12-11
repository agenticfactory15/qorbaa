import {createRequire} from 'node:module';
import fs from 'node:fs';
const req=createRequire('/browser/package.json');
const {chromium}=req('playwright-core');
const browser=await chromium.launch({executablePath:'/usr/bin/chromium',headless:true});
const context=await browser.newContext({ignoreHTTPSErrors:true}); // ONLY the isolated test Caddy CA.
const page=await context.newPage();
const origin='https://web:8443';
const invite=JSON.parse(fs.readFileSync('/state/invite.json','utf8')).token;
const failures=[];page.on('pageerror',e=>failures.push(e.message));
const api=async(path,method='GET',data,raw=false)=>page.evaluate(async({path,method,data,raw})=>{
 const r=await fetch(path,{method,credentials:'same-origin',headers:method==='GET'?{}:{'content-type':raw?'application/octet-stream':'application/json'},body:method==='GET'?undefined:raw?data:JSON.stringify(data)});
 return {status:r.status,body:await r.json()};
},{path,method,data,raw});
try{
 for(let i=0;i<30;i++){try{await page.goto(origin);break;}catch(e){if(i===29)throw e;await new Promise(r=>setTimeout(r,1000));}}
 await page.getByRole('heading',{name:'قُربى',exact:true}).waitFor();
 for(const path of ['/api/auth/me','/api/tree/focus/me','/api/imports']){
  if((await api(path)).status!==401)throw Error('Anonymous access allowed: '+path);
 }
 await page.goto(origin+'/i/'+invite);
 // The welcome may come with the father's-name field on the same screen (owner's review); «لنبدأ» only when shown.
 // Matches «اكتب اسم والدك للتحقق (الاسم الأول فقط)» too (owner's note 3); takes effect when the runtime is reinstalled.
 const father=page.getByLabel(/اسم.*والدك للتحقق/),start=page.getByRole('button',{name:'لنبدأ'});
 await father.or(start).first().waitFor();
 if(await start.isVisible())await start.click();
 await father.fill('عبدالله');
 await page.getByRole('button',{name:/^تحقّق/}).click();
 await page.getByRole('heading',{name:'تم التحقق بنجاح'}).waitFor();
 const email='oracle-browser-'+Date.now()+'@example.invalid',password='SyntheticBrowser-9182!';
 if((await api('/api/auth/password','POST',{email,password})).status!==200)throw Error('Save password failed');
 await api('/api/auth/logout','POST',{});
 if((await api('/api/auth/login','POST',{email,password})).status!==200)throw Error('Password login failed');
 const tree=await api('/api/tree/focus/me');if(tree.status!==200||!tree.body.me)throw Error('Tree data failed');
 await page.goto(origin+'/tree');await page.waitForLoadState('networkidle');
 if(!(await page.locator('body').innerText()).includes('فهد'))throw Error('Tree UI did not render seeded person');
 const ged='0 HEAD\n1 GEDC\n2 VERS 5.5.1\n1 CHAR UTF-8\n0 @I1@ INDI\n1 NAME فهد /الاصطناعي/\n1 SEX M\n0 @I2@ INDI\n1 NAME اختبار /الاصطناعي/\n1 SEX F\n0 @F1@ FAM\n1 HUSB @I1@\n1 CHIL @I2@\n0 TRLR\n';
 const upload=await api('/api/imports?name=oracle-synthetic.ged','POST',ged,true);
 if(upload.status!==200||upload.body.state!=='preview')throw Error('GEDCOM preview failed');
 const id=upload.body.id;
 const choices={anchorXref:'@I1@',anchorPersonId:tree.body.me};
 const plan=await api('/api/imports/'+id+'/plan','POST',choices);
 if(plan.status!==200||!plan.body.planHash)throw Error('GEDCOM plan failed');
 const commit=await api('/api/imports/'+id+'/commit','POST',{...choices,planHash:plan.body.planHash});
 if(commit.status!==200||commit.body.state!=='committed')throw Error('GEDCOM commit failed: '+commit.status+' '+String(commit.body.error??commit.body.state));
 const undoPreview=await api('/api/imports/'+id+'/rollback/preview','POST',{});
 if(undoPreview.status!==200||!/^[a-f0-9]{64}$/.test(undoPreview.body.fingerprint??''))throw Error('GEDCOM rollback preview failed');
 const undo=await api('/api/imports/'+id+'/rollback','POST',{confirm:true,fingerprint:undoPreview.body.fingerprint});
 if(undo.status!==200)throw Error('GEDCOM rollback failed');
 await page.goto(origin+'/import');await page.waitForLoadState('networkidle');
 if(failures.length)throw Error('Browser page errors: '+failures.length);
 console.log('PASS: real Chromium welcome, invitation UI, password save/login, tree UI, synthetic GEDCOM preview/commit/rollback, and anonymous privacy.');
}catch(error){await page.screenshot({path:'/state/failure.png',fullPage:true}).catch(()=>{});throw error;}finally{await browser.close();}
