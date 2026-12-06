const { mkdtempSync, mkdirSync } = require('node:fs');
const { tmpdir } = require('node:os');
const path = require('node:path');
const { testDatabase } = require('./e2e-gate.cjs');

const REPO = path.resolve(process.argv[2] || '.');
const T = JSON.parse(process.argv[3] || '{}');
if (['fahd', 'noura', 'salman'].some(name => typeof T[name] !== 'string' || !T[name].trim())) {
  throw new Error('Supply all three synthetic invite tokens.');
}
const connectionString = testDatabase(process.env.QORBAA_E2E_DATABASE_URL || 'postgres://spike@localhost:54329/gov_e2e');
const playwright = process.env.QORBAA_E2E_PLAYWRIGHT || '/opt/node-tools/node_modules/playwright';
const { chromium } = require(path.isAbsolute(playwright) ? playwright : require.resolve(playwright, { paths: [REPO] }));
const { Pool } = require(path.join(REPO, 'services/api/node_modules/pg'));
const OUT = process.env.QORBAA_E2E_OUTPUT
  ? path.resolve(process.env.QORBAA_E2E_OUTPUT)
  : mkdtempSync(path.join(tmpdir(), 'qorbaa-acceptance-'));
if (process.env.QORBAA_E2E_OUTPUT) mkdirSync(OUT);
const BASE = 'http://127.0.0.1:8080';
const db = new Pool({ connectionString });
const q = async (sql, a = []) => (await db.query(sql, a)).rows;
const assert = require('node:assert/strict');
const { writeFileSync } = require('node:fs');
async function member(browser, token, father) {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 1,
    locale: 'ar-SA', serviceWorkers: 'block' });
  await ctx.route('**/*', route =>
    new URL(route.request().url()).origin === BASE ? route.continue() : route.abort());
  await ctx.addInitScript(() => { localStorage.setItem('qurba.tour', 'done'); localStorage.setItem('qurba.install.later', String(Date.now() + 9e9)); });
  const page = await ctx.newPage();
  await page.goto(`${BASE}/i/${token}`);
  await page.getByLabel(/اسم والدك للتحقق/).fill(father);
  await page.getByRole('button', { name: 'تحقّق' }).click();
  await page.getByRole('heading', { name: 'تم التحقق بنجاح' }).waitFor();
  return page;
}
const api = (page, path, method = 'GET', body) => page.evaluate(async ([p, m, b]) => {
  const r = await fetch('/api/' + p, { method: m, credentials: 'same-origin', headers: { 'content-type': 'application/json' }, ...(b ? { body: JSON.stringify(b) } : {}) });
  return { status: r.status, body: await r.json().catch(() => null) };
}, [path, method, body]);


async function run(browser) {
  const fahd = await member(browser, T.fahd, 'عبدالله');
  const noura = await member(browser, T.noura, 'عبدالله');
  const person = async name => (await q('select person_id as id from person_name where given = $1', [name]))[0].id;
  const khalidId = await person('خالد');
  const father = await person('عبدالله');
  const nouraId = await person('نورة');
  const local = (await q("select id from kin_group where name = 'الاصطناعي'"))[0].id;
  const { InvitesService } = require(REPO + '/services/api/dist/invites/invites.service');
  const { createPerson, addRelation } = require(REPO + '/services/api/dist/persons/persons');
  const { refreshComponents } = require(REPO + '/services/api/dist/kinship/graph');
  const inviter = (await q('select account_id from person where id = $1', [await person('فهد')]))[0].account_id;
  const khalidToken = await new InvitesService(db).createPersonal(inviter, khalidId, 'خالد');
  const khalid = await member(browser, khalidToken, 'سعد');
  const target = await createPerson(db, { name: { given: 'سامي اختبار' }, gender: 'm', life: 'alive', createdBy: null, groupId: local });
  const fatherRecord = (await q('select id from person_record where person_id = $1', [father]))[0].id;
  await addRelation(db, 'PARENT_OF', fatherRecord, target.recordId, 'confirmed', null, null);
  await refreshComponents(db, [target.personId, father]);
  const save = (life, year) => api(fahd, 'persons/' + target.personId + '/facts', 'PUT',
    { life, birth: { calendar: 'hijri_umq', year } });
  const data = async () => (await q('select life_status, birth_year from person where id = $1', [target.personId]))[0];
  const writes = async () => (await q("select id from change_set where kind = 'person.facts' and payload_json->>'person' = $1", [target.personId])).length;
  const original = { life_status: 'alive', birth_year: 1400 };
  assert.equal((await save('alive', 1400)).status, 200);
  assert.deepEqual(await data(), original);
  const baseline = await writes();
  const other = (await q("insert into kin_group (kind, name) values ('family', 'QA-OTHER-FAMILY') returning id"))[0].id;
  await q("insert into membership (person_id, group_id, basis) values ($1, $2, 'marriage')", [target.personId, other]);
  const filed = await save('deceased', 1401);
  assert.equal(filed.status, 200);
  assert.equal(filed.body.pending.approval, 'TWO_RELATIVES');
  const id = filed.body.pending.id;
  const request = async requestId => (await q('select state, families from gov_request where id = $1', [requestId]))[0];
  assert.deepEqual((await request(id)).families.map(f => f.family).sort(), [local, other].sort());

  await noura.goto(BASE + '/approvals');
  await noura.getByText('لا تتوفر تفاصيل موثوقة ضمن صلاحيتك لاتخاذ قرار بشأن هذا الطلب.').waitFor();
  const card = page => page.locator('li.edit');
  const approve = page => card(page).getByRole('button', { name: 'أوافق', exact: true });
  assert.equal(await approve(noura).count(), 0);
  assert.equal(await card(noura).getByRole('button', { name: 'لا أوافق', exact: true }).count(), 0);
  assert.doesNotMatch(await card(noura).innerText(), /سامي اختبار|QA-OTHER-FAMILY|1401|١٤٠١|الميلاد|الحالة/);
  assert.equal((await request(id)).state, 'pending');
  assert.deepEqual(await data(), original);

  await q("insert into membership (person_id, group_id, basis) values ($1, $3, 'marriage'), ($2, $3, 'marriage')", [nouraId, khalidId, other]);
  await noura.reload();
  await card(noura).getByText('الميلاد', { exact: true }).waitFor();
  await approve(noura).click();
  await noura.getByRole('status').filter({ hasText: 'سُجّلت موافقتك.' }).waitFor();
  assert.equal((await request(id)).state, 'pending');
  assert.deepEqual(await data(), original);

  await fahd.goto(BASE + '/requests');
  await card(fahd).getByRole('button', { name: 'اسحب الطلب' }).click();
  await card(fahd).getByText('سحبته', { exact: true }).waitFor();
  assert.equal((await request(id)).state, 'withdrawn');
  assert.equal((await q('select 1 from gov_vote where request_id = $1', [id])).length, 1);
  const revised = (await save('deceased', 1402)).body.pending.id;
  assert.notEqual(revised, id);
  assert.equal((await q('select 1 from gov_vote where request_id = $1', [revised])).length, 0);
  await noura.reload();
  await approve(noura).click();
  await noura.getByRole('status').filter({ hasText: 'سُجّلت موافقتك.' }).waitFor();
  assert.deepEqual(await data(), original);
  assert.equal(await writes(), baseline);
  await khalid.goto(BASE + '/approvals');
  await card(khalid).getByText('الحالة', { exact: true }).waitFor();
  await approve(khalid).click();
  await khalid.getByRole('status').filter({ hasText: 'اعتُمد التعديل ونُفّذ.' }).waitFor();
  assert.deepEqual(await data(), { life_status: 'deceased', birth_year: 1402 });
  assert.equal((await request(revised)).state, 'applied');
  assert.equal(await writes(), baseline + 1);
}

(async () => {
  const browser = await chromium.launch();
  try {
    await run(browser);
    writeFileSync(path.join(OUT, 'gate-summary.json'), JSON.stringify({ ok: true, passed: 1 }));
  } finally {
    await browser.close();
    await db.end();
  }
})().catch(error => {
  require('node:fs').writeFileSync(path.join(OUT, 'failure.txt'), error.stack);
  process.exitCode = 1;
});
