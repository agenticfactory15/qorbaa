import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { resetDb, startApp, testUrl, verified, type Ctx } from './helpers';

// D-108 integration: synthetic data only, through the same projection/transaction as the operator.
describe.skipIf(!testUrl)('production-load catalog compatibility', () => {
 const ctx = {} as Ctx;
 beforeAll(async () => { Object.assign(ctx, await startApp()); });
 afterAll(async () => { await ctx.app?.close(); });
 it('shows pending sourced claims; member can approve then reject with zero approvals remaining', async () => {
  ctx.demo = await resetDb(ctx.pool);
  const root = pathToFileURL(resolve(__dirname, '../../../tools/lineage-research') + '/').href;
  const script = `
   const root=${JSON.stringify(root)};
   const {empty,ingestUnit}=await import(new URL('engine.mjs',root));
   const {source,fixture}=await import(new URL('fixtures.mjs',root));
   const {reviewProjection,productionTransaction}=await import(new URL('production.mjs',root));
   const {connect}=await import(new URL('database.mjs',root));
   const u=new URL(process.env.TEST_DATABASE_URL);const db=await connect(u.href,{testContainer:process.env.NODE_ENV==='test'&&u.hostname==='db'});
   try{const s=empty([{...source,rights:'unknown',permission_locator:null,processing_basis:'factual_research'}]);
   ingestUnit(s,'SYN',fixture(1,{tribe:'بني خالد',disputed:true,summary_ar:'الأسرة التركيبية من بني خالد'}));
   s.reference_source_unit[0].state='manual_review';s.reference_source_unit[0].reason='synthetic page';
   await productionTransaction(db,reviewProjection(s),{commit:true,database:u.pathname.slice(1),user:decodeURIComponent(u.username)});
   console.log(JSON.stringify({tribe:s.lineage_entity.find(e=>e.kind==='tribe').id,claim:s.lineage_assertion[0].id}));
   }finally{await db.end();}`;
  const ids = JSON.parse(execFileSync(process.execPath, ['--input-type=module', '-e', script], { env: process.env, encoding: 'utf8' }));
  const cookie = await verified(ctx, 'fahd'); const http = () => ctx.http();
  const tribes = await http().get('/api/catalog/tribes').set('cookie', cookie);
  expect(tribes.body).toContainEqual(expect.objectContaining({ id: ids.tribe, name: 'بني خالد', families: 0 }));
  const page = await http().get(`/api/catalog/entities/${ids.tribe}`).set('cookie', cookie);
  expect(page.body.pending).toContainEqual(expect.objectContaining({ id: ids.claim, status: 'needs_review', excerpt: null, source: expect.objectContaining({ page: '1' }) }));
  expect((await http().post(`/api/catalog/assertions/${ids.claim}/review`).set('cookie', cookie).send({ decision: 'approve', reason: 'اختبار التحميل' })).body).toEqual({ status: 'approved' });
  expect((await http().post(`/api/catalog/assertions/${ids.claim}/review`).set('cookie', cookie).send({ decision: 'reject', reason: 'اختبار التحميل' })).body).toEqual({ status: 'rejected' });
  expect((await ctx.pool.query("select count(*)::int n from lineage_assertion where status='approved'")).rows[0].n).toBe(0);
  expect((await ctx.pool.query('select count(*)::int n from lineage_catalog_link')).rows[0].n).toBe(0);
 }, 30000);
});
