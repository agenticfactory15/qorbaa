'use strict';

// #154: public creation -> GEDCOM -> family invitation against a fresh disposable local stack.
// Start built API on 127.0.0.1:3100 and e2e-serve.cjs on 127.0.0.1:8080 (see acceptance README).
// Set QORBAA_E2E_DATABASE_URL, QORBAA_E2E_PLAYWRIGHT, and fresh QORBAA_FOUNDER_154_OUTPUT before running.
const assert = require('node:assert/strict');
const { randomBytes } = require('node:crypto');
const { existsSync, writeFileSync } = require('node:fs');
const path = require('node:path');
const { testDatabase } = require('./e2e-gate.cjs');

const ROOT = path.resolve(__dirname, '../..');
const BASE = 'http://127.0.0.1:8080';
const suffix = randomBytes(4).toString('hex');
const family = 'الفحص الاصطناعي ' + [...suffix].map(c => 'ابتثجحخدذرزسشصضط'[parseInt(c, 16)]).join('');
const founder = 'مختبر';
const father = 'مقدم';
const child = 'تجريبي';
const fileName = 'qorbaa-founder-synthetic-' + suffix + '.ged';
const checks = [];
const recorded = name => { checks.push(name); console.log('PASS ' + name); };
const upload = ['0 HEAD', '1 SOUR QORBAA-E2E', '1 GEDC', '2 VERS 5.5.1', '2 FORM LINEAGE-LINKED', '1 CHAR UTF-8',
  '0 @I1@ INDI', '1 NAME ' + father + ' /' + family + '/', '1 SEX M', '1 FAMS @F1@',
  '0 @I2@ INDI', '1 NAME ' + founder + ' /' + family + '/', '1 SEX M', '1 FAMC @F1@', '1 FAMS @F2@',
  '0 @I3@ INDI', '1 NAME ' + child + ' /' + family + '/', '1 SEX M', '1 FAMC @F2@',
  '0 @F1@ FAM', '1 HUSB @I1@', '1 CHIL @I2@', '0 @F2@ FAM', '1 HUSB @I2@', '1 CHIL @I3@', '0 TRLR', ''].join('\n');

async function openPage(browser) {
  const c = await browser.newContext({ viewport: { width: 390, height: 844 }, locale: 'ar-SA',
    serviceWorkers: 'block' });
  await c.route('**/*', route =>
    new URL(route.request().url()).origin === BASE ? route.continue() : route.abort());
  await c.addInitScript(() => {
    localStorage.setItem('qurba.tour', 'done');
    localStorage.setItem('qurba.install.later', String(Date.now() + 9e9));
  });
  const p = await c.newPage();
  p.setDefaultTimeout(12_000);
  return p;
}

async function run() {
  const database = testDatabase(process.env.QORBAA_E2E_DATABASE_URL);
  const playwrightPath = process.env.QORBAA_E2E_PLAYWRIGHT;
  if (!playwrightPath || !path.isAbsolute(playwrightPath)) throw new Error('Set absolute QORBAA_E2E_PLAYWRIGHT.');
  const { chromium } = require(playwrightPath);
  const { Pool } = require(path.join(ROOT, 'services/api/node_modules/pg'));
  const pool = new Pool({ connectionString: database, connectionTimeoutMillis: 3000, statement_timeout: 5000 });
  let browser;
  const query = async (sql, parameters = []) => (await pool.query(sql, parameters)).rows;
  try {
    assert.equal((await query("select current_database() as name"))[0].name, 'gov_e2e');
    assert.equal((await query('select 1 from kin_group where name=$1', [family])).length, 0);
    browser = await chromium.launch(process.env.QORBAA_E2E_CHROMIUM
      ? { executablePath: path.resolve(process.env.QORBAA_E2E_CHROMIUM) } : {});
    const page = await openPage(browser);
    await page.goto(BASE + '/join');
    await page.getByLabel(/^اسم العائلة/).fill(family);
    await page.getByRole('button', { name: 'التالي', exact: true }).click();
    await page.getByRole('heading', { name: 'لم نجد عائلة ' + family + ' في قُربى' }).waitFor(); // #265 P5 wording
    await page.getByRole('button', { name: 'إنشاء عائلة جديدة', exact: true }).click();
    await page.getByLabel('لا أعرف قبيلتها', { exact: true }).check();
    await page.getByRole('button', { name: 'التالي', exact: true }).click();
    await page.getByLabel(/^اسمك الأول/).fill(founder);
    await page.getByLabel(/^اسم أبيك/).fill(father);
    await page.getByRole('button', { name: 'تابع إنشاء العائلة' }).click();
    await page.getByLabel('ذكر', { exact: true }).check();
    await page.getByRole('button', { name: 'ابدأ شجرتي' }).click();
    await page.getByRole('heading', { name: 'أُنشئت شجرة عائلتك' }).waitFor();

    const groups = await query("select id from kin_group where kind='family' and name=$1", [family]);
    assert.equal(groups.length, 1, 'Exactly one synthetic family should be stored.');
    const familyId = groups[0].id;
    const founders = await query(
      "select p.id, p.account_id from person p join person_name n on n.person_id=p.id "
      + "join membership m on m.person_id=p.id where m.group_id=$1 and m.status='active' and n.given=$2 "
      + "and exists (select 1 from role_assignment a where a.account_id=p.account_id and a.role='family_moderator' and a.scope_type='group' and a.scope_id=$1)",
      [familyId, founder]);
    assert.equal(founders.length, 1, 'The founder must exist as a family moderator.');
    const founderId = founders[0].id;
    await require('./family-app-first-create.cjs')({ page, query, familyId, base: BASE });
    recorded('public founder and moderator persisted');

    await page.getByRole('button', { name: 'أضف أفراد العائلة' }).click();
    await page.getByRole('link', { name: /ملف GEDCOM/ }).click();
    await page.getByRole('heading', { name: 'استورد شجرتك من ملف' }).waitFor();
    const previewing = page.waitForResponse(r =>
      new URL(r.url()).pathname === '/api/imports' && r.request().method() === 'POST');
    await page.locator('input[type=file]').setInputFiles({
      name: fileName, mimeType: 'application/octet-stream', buffer: Buffer.from(upload, 'utf8'),
    });
    const previewResponse = await previewing;
    assert.equal(previewResponse.ok(), true, 'The actual upload must be accepted.');
    const preview = await previewResponse.json();
    assert.equal(preview.state, 'preview');
    await page.getByRole('heading', { name: 'ما في الملف' }).waitFor();
    assert.equal((await query("select state from import_batch where id=$1 and file_name=$2", [preview.id, fileName]))[0]?.state, 'preview');
    assert.equal((await query('select 1 from person_name where given=$1 and family=$2', [child, family])).length, 0,
      'The preview must not create the imported child.');
    recorded('real GEDCOM preview does not write a tree member');
    // #265 P5: a file uploaded here is checked first («الملف سليم»), then the anchor follows on request.
    await page.getByText('الملف سليم').first().waitFor();
    await page.getByRole('button', { name: 'التالي: أين أنت في الشجرة؟', exact: true }).click();

    await page.getByLabel('اسمك', { exact: true }).fill(founder);
    await page.getByLabel('اسم أبيك', { exact: true }).fill(father);
    await page.getByRole('radio', { name: new RegExp('^' + founder + ' بن ' + father) }) /* #265: the son also matches the parts; pick the founder */.check();
    await page.getByRole('heading', { name: 'ما سيحدث عند الاستيراد' }).waitFor();
    const commitWait = page.waitForResponse(r =>
      new URL(r.url()).pathname === '/api/imports/' + preview.id + '/commit' && r.request().method() === 'POST');
    await page.getByRole('button', { name: 'استورد', exact: true }).click();
    assert.equal((await commitWait).ok(), true, 'The actual import must succeed.');
    await page.getByRole('heading', { name: /مبارك!.*شجرة العائلة/ }).waitFor();
    assert.equal((await query('select state from import_batch where id=$1 and anchor_person_id=$2', [preview.id, founderId]))[0]?.state, 'committed');
    const committed = await query(
      "select r.id from relation r join person_record parent on parent.id=r.from_record "
      + "join person_record ch on ch.id=r.to_record join person_name cn on cn.person_id=ch.person_id "
      + "join membership m on m.person_id=ch.person_id and m.group_id=$2 and m.status='active' "
      + "where r.type='PARENT_OF' and r.status='confirmed' and parent.person_id=$1 and cn.given=$3 "
      + "and ch.import_batch_id=$4", [founderId, familyId, child, preview.id]);
    assert.equal(committed.length, 1, 'Exactly one imported child and confirmed family-tree edge must persist.');
    recorded('committed founder import persisted one confirmed child link');

    const inviteHeading = page.getByRole('heading', { name: 'ادعُ أقاربك إليها بهذا الرابط', exact: true });
    await inviteHeading.waitFor();
    const treeLink = page.getByRole('link', { name: 'اذهب إلى الشجرة', exact: true });
    const invitationAnchor = await inviteHeading.elementHandle();
    try {
      assert.equal(await treeLink.evaluate((link, heading) => !!(heading.compareDocumentPosition(link) & Node.DOCUMENT_POSITION_FOLLOWING), invitationAnchor), true,
        'Invite is presented before the link to the tree.');
    } finally { await invitationAnchor.dispose(); }
    // D-292: publishing the family app above already gave the family its link name, so the done page shares it at once;
    // without an app the founder creates it here with one tap.
    const existing = (await query('select invite_slug from kin_group where id=$1', [familyId]))[0]?.invite_slug;
    if (existing) assert.equal(await page.getByRole('button', { name: 'أنشئ رابط دعوة العائلة', exact: true }).count(), 0);
    else {
      const invitationButton = page.getByRole('button', { name: 'أنشئ رابط دعوة العائلة', exact: true });
      assert.equal(await invitationButton.evaluate(el => el.classList.contains('primary')), true,
        'Invite creation must be styled as a primary action.');
      await invitationButton.click(); // no explicit availability check: the default name is checked automatically
    }
    const share = page.getByRole('link', { name: 'شارك دعوة العائلة عبر واتساب', exact: true });
    const href = new URL(await share.getAttribute('href'));
    assert.equal(href.origin, 'https://wa.me');
    const invites = await query(
      'select g.invite_slug as slug from family_invite_name n join kin_group g on g.id=n.group_id where n.group_id=$1 and n.slug=lower(g.invite_slug)',
      [familyId]);
    assert.equal(invites.length, 1, 'One durable active family invite should be persisted.');
    const localInvite = BASE + '/f/' + invites[0].slug;
    // D-292: a family with a published app (published above) shares the app address, never a /f/ link; otherwise the family link.
    const app = (await query("select subdomain_label from family_app where kin_group_id=$1 and status='published'", [familyId]))[0];
    const appAddress = app ? (() => { const u = new URL(BASE); u.hostname = app.subdomain_label + '.' + u.hostname; u.pathname = '/'; return u.toString(); })() : null;
    const sharedText = href.searchParams.get('text') ?? '';
    if (appAddress) { assert.ok(sharedText.includes(appAddress), 'The share must carry the app address.'); assert.ok(!sharedText.includes('/f/'), 'No /f/ link for an app family.'); }
    else assert.ok(sharedText.includes(localInvite), 'The share preview must contain the saved invite.');
    assert.equal(await share.evaluate(el => el.classList.contains('primary')), true);
    recorded('primary invitation appears automatically and one click saves its share link');

    // Verify only the local family link in a new anonymous browser context. Never open WhatsApp.
    const anonymous = await openPage(browser);
    await anonymous.goto(localInvite);
    await anonymous.getByRole('heading', { name: new RegExp(family.replace('عائلة ', '')) }).waitFor();
    recorded('saved invitation resolves for a fresh visitor without any message sent');
  } finally {
    const closed = await Promise.allSettled([browser?.close(), pool.end()]);
    if (closed.some(result => result.status === 'rejected')) throw new Error('Could not clean up founder acceptance resources.');
  }
}

const output = process.env.QORBAA_FOUNDER_154_OUTPUT;
if (!output || !path.isAbsolute(output) || existsSync(output)) throw new Error('Set a fresh absolute QORBAA_FOUNDER_154_OUTPUT file.');

run().then(() => {
  assert.equal(checks.length, 5);
  writeFileSync(output, JSON.stringify({ issue: 154, ok: true, passed: checks.length, checks }, null, 1), { flag: 'wx' });
}).catch(e => {
  console.error('Founder acceptance did not complete:', e.message);
  try {
    writeFileSync(output, JSON.stringify({ issue: 154, ok: false, passed: checks.length, checks }, null, 1), { flag: 'wx' });
  } catch {}
  process.exitCode = 1;
});
