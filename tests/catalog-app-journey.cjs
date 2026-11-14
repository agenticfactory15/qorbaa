// D-111 production React screen regression. All responses are synthetic (D-057).
const {chromium}=require('playwright');
const assert=require('node:assert/strict');
const fs=require('node:fs');
(async()=>{
 const origin=process.env.CATALOG_TEST_ORIGIN||'http://127.0.0.1:5173';
 assert.match(origin,/^http:\/\/(127\.0\.0\.1|localhost):\d+$/);
 const browser=await chromium.launch({executablePath:process.env.CHROME||undefined,headless:true,args:['--no-sandbox']});
 try{
 const page=await browser.newPage({viewport:{width:390,height:844},deviceScaleFactor:1});const errors=[];page.on('pageerror',e=>errors.push(e.message));
 const T='11111111-1111-4111-a111-111111111111',G='22222222-2222-4222-a222-222222222222';
 const families=Array.from({length:25},(_,i)=>({id:`33333333-3333-4333-a333-${String(i).padStart(12,'0')}`,name:`آل المثال ${i+1}`,aliases:i===0?['آل البديل']:[],association:i===1?'historical':'lineage',disputed:i===2,locality:'موطن اصطناعي'}));
 const source={title:'مرجع اصطناعي للاختبار',author:'مؤلف اصطناعي',volume:'1',page:'12',heading:'مدخل اصطناعي'};
 const entity=(id)=>({id,name:id===T?'قبيلة المثال':'آل المثال 1',kind:id===T?'tribe':'family',qurba:null,parents:[],children:[],facts:[],pending:[],disputed:[],linkable:[],families:id===T?families:[],profile:[{body:'نبذة اصطناعية مسندة؛ بيانات اختبار فقط.',sources:[source]}]});
 await page.route('**/api/**',async route=>{
  const path=new URL(route.request().url()).pathname;let body={};
  if(path==='/api/catalog/tribes')body=[{id:T,name:'قبيلة المثال',families:25,inQurba:1,groupId:G,mine:true}];
  else if(path.startsWith('/api/catalog/entities/'))body=entity(path.split('/').pop());
  else if(path===`/api/groups/${G}`)body={id:G,name:'قبيلة المثال',kind:'tribe',catalogId:T,stats:{total:1,alive:1,deceased:0,men:1,women:0,registered:1,cities:[]},generations:1,founder:null,parent:null,about:{body:'نص الأعضاء محفوظ.'},subgroups:[{id:G,name:'آل المسجل',kind:'family'}]};
  else if(path.includes('profile'))body={completion:{percent:50},gender:'m'};
  else if(path.includes('inbox'))body={unread:0,items:[]};
  else body={id:'synthetic',password:true,google:false};
  await route.fulfill({contentType:'application/json',body:JSON.stringify(body)});
 });
 await page.goto(`${origin}/tribes`);await page.getByRole('link',{name:/قبيلة المثال.*٢٥/}).waitFor();
 const dir=process.env.CATALOG_TEST_SCREENSHOTS;if(dir){fs.mkdirSync(dir,{recursive:true});await page.screenshot({path:`${dir}/tribes-synthetic.png`,fullPage:true});}
 await page.getByRole('link',{name:/قبيلة المثال.*٢٥/}).click();await page.getByText('نبذة اصطناعية مسندة؛ بيانات اختبار فقط.').waitFor();
 assert.equal(await page.locator('.lineage-boxes li').count(),20);
 await page.getByRole('button',{name:'اعرض المزيد'}).click();assert.equal(await page.locator('.lineage-boxes li').count(),25);
 await page.getByLabel('ابحث باسم العائلة أو اسمها الآخر').fill('البديل');assert.equal(await page.locator('.lineage-boxes li').count(),1);
 await page.getByRole('link',{name:/آل المثال 1 آل البديل/}).click();await page.getByText('نبذة اصطناعية مسندة؛ بيانات اختبار فقط.').waitFor();
 await page.goto(`${origin}/family/${G}`);await page.getByText('العوائل في المراجع (٢٥)').waitFor();await page.getByText('العوائل المسجلة في قربى').waitFor();await page.getByText('نص الأعضاء محفوظ.').waitFor();
 await page.getByText('ارتباط تاريخي؛ ليس إثبات نسب').waitFor();await page.getByText('تتضمن رواية مختلفًا عليها').waitFor();
 assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);
 if(dir)await page.screenshot({path:`${dir}/tribe-synthetic.png`,fullPage:true});
 assert.deepEqual(errors,[]);console.log('PASS D-111: tribes, complete paginated directory, alias search, sourced biographies, historical/disputed labels, operational tribe and member text; 0 page errors, no mobile overflow (synthetic API).');
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
