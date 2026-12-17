// #152/#154 phase 4: real journeys on the running stack (API + web, one origin), phone size, Arabic RTL, synthetic data.
const { mkdtempSync, mkdirSync } = require('node:fs');
const { tmpdir } = require('node:os');
const path = require('node:path');
const { finishJourney, testDatabase } = require('./e2e-gate.cjs');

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
const results = [];
const check = (name, ok, detail = '') => { results.push({ name, ok: !!ok, detail }); console.log(`${ok ? 'PASS' : 'FAIL'} ${name} ${detail}`); };
let shot = 0;
async function snap(page, name) { shot++; await page.waitForTimeout(400); await page.screenshot({ path: `${OUT}/${String(shot).padStart(2, '0')}-${name}.png` }); }

async function member(browser, token, answer, question = 'والدك') {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 1,
    locale: 'ar-SA', serviceWorkers: 'block' });
  await ctx.route('**/*', route =>
    new URL(route.request().url()).origin === BASE ? route.continue() : route.abort());
  await ctx.addInitScript(() => { localStorage.setItem('qurba.tour', 'done'); localStorage.setItem('qurba.install.later', String(Date.now() + 9e9)); });
  const page = await ctx.newPage();
  await page.goto(`${BASE}/i/${token}`);
  // D-303: the label reads «الاسم الأول لـ<relative> للتحقق» (was «اكتب اسم <relative> للتحقق (الاسم الأول فقط)»).
  await page.getByLabel(new RegExp(`(?:اسم |الاسم الأول لـ)${question} للتحقق`)).fill(answer);
  await page.getByRole('button', { name: 'تحقّق' }).click();
  await page.getByRole('heading', { name: 'تم التحقق بنجاح' }).waitFor();
  return page;
}
const api = (page, path, method = 'GET', body) => page.evaluate(async ([p, m, b]) => {
  const r = await fetch('/api/' + p, { method: m, credentials: 'same-origin', headers: { 'content-type': 'application/json' }, ...(b ? { body: JSON.stringify(b) } : {}) });
  return { status: r.status, body: await r.json().catch(() => null) };
}, [path, method, body]);

let browser;
async function run() {
  browser = await chromium.launch(process.env.QORBAA_E2E_CHROMIUM
    ? { executablePath: path.resolve(process.env.QORBAA_E2E_CHROMIUM) }
    : {});
  const P = Object.fromEntries((await q(`select n.given, p.id from person p join person_name n on n.person_id = p.id`)).map(x => [x.given, x.id]));
  const fam = (await q(`select id from kin_group where name = 'الاصطناعي'`))[0].id;
  const fahd = await member(browser, T.fahd, 'عبدالله');
  check('personal invite: the question on the welcome page signs fahd in', true);
  const noura = await member(browser, T.noura, 'عبدالله');
  const salman = await member(browser, T.salman, 'سعد', 'جدك لأبيك');
  const acc = async k => (await q('select account_id from person where id = $1', [P[k]]))[0].account_id;
  await q(`insert into role_assignment (account_id, role, scope_type, scope_id) values ($1, 'family_moderator', 'group', $2)`, [await acc('سلمان'), fam]);

  // ── Journey 1: family settings, a lineage addition in «متوازنة», approvals, my requests ──
  await salman.goto(`${BASE}/family-settings?family=${fam}`);
  await salman.getByRole('heading', { name: 'إعدادات العائلة' }).waitFor();
  await snap(salman, 'moderator-settings-flexible');
  await salman.getByRole('radio', { name: /متوازنة/ }).check();
  await salman.getByRole('button', { name: 'احفظ الإعدادات' }).click();
  await salman.getByText(/حُفظت الإعدادات/).waitFor();
  check('moderator saves «متوازنة»', (await q('select mode from family_policy order by version desc limit 1'))[0]?.mode === 'balanced');
  await fahd.goto(`${BASE}/family-settings?family=${fam}`);
  // Lead, owner ruling 2026-12-15 (D-295): a family may have several moderators (D-299), so the note is plural.
  await fahd.getByText('يغيّر هذه الإعدادات مشرفو العائلة. يمكنك الاطلاع عليها.').waitFor();
  check('a member sees the settings read-only, with no save button', !(await fahd.getByRole('button', { name: 'احفظ الإعدادات' }).count()));
  await snap(fahd, 'member-settings-readonly');
  const addPath = `persons/${P['فهد']}/relatives`;
  const addBody = { relation: 'son', name: { given: 'ماجد' }, alive: true, options: { sameNameOk: true } };
  const preview = await api(fahd, addPath + '/preview', 'POST', addBody);
  if (preview.status !== 200 || !preview.body?.fingerprint) throw new Error('Relative preview did not return a fingerprint');
  if ((await q(`select 1 from person_name where given = 'ماجد'`)).length) throw new Error('Relative preview wrote to the tree');
  const add = await api(fahd, addPath, 'POST', { ...addBody, confirm: true, fingerprint: preview.body.fingerprint });
  check('fahd adds a son: sent for two relatives', add.body?.pending?.approval === 'TWO_RELATIVES', JSON.stringify(add.body));
  check('nothing written while it waits', !(await q(`select 1 from person_name where given = 'ماجد'`)).length);
  const self = await api(fahd, `governance/requests/${add.body.pending.id}/vote`, 'POST', { answer: 'yes' });
  check('the author cannot approve his own request', self.status === 403);
  await fahd.goto(`${BASE}/requests`);
  await fahd.getByText('إضافة ابن باسم ماجد', { exact: false }).waitFor();
  await snap(fahd, 'member-my-requests-pending');
  await noura.goto(`${BASE}/approvals`);
  await noura.getByText('إضافة ابن باسم ماجد', { exact: false }).waitFor();
  await snap(noura, 'relative-approvals');
  await noura.getByRole('button', { name: 'أوافق' }).first().click();
  await noura.getByText('سُجّلت موافقتك.').waitFor();
  check('one relative\'s approval leaves it pending', (await q(`select state from gov_request where id = $1`, [add.body.pending.id]))[0].state === 'pending');
  await salman.goto(`${BASE}/approvals`);
  await salman.getByText('إضافة ابن باسم ماجد', { exact: false }).waitFor();
  await salman.getByRole('button', { name: 'أوافق' }).first().click();
  await salman.getByText('اعتُمد التعديل ونُفّذ.').waitFor();
  await snap(salman, 'moderator-approves-applied');
  check('approved by the moderator: applied once', (await q(`select 1 from person_name where given = 'ماجد'`)).length === 1);
  check('#145 shows it only once executed', (await q(`select 1 from change_set where kind = 'relative.add_son' and executed_at is not null`)).length === 1);
  await fahd.goto(`${BASE}/requests`);
  await fahd.getByText('اعتُمد ونُفّذ').waitFor();
  await snap(fahd, 'member-my-requests-applied');

  // ── Journey 2: content in «متوازنة» waits for the moderator ──
  const post = await api(fahd, 'posts', 'POST', { kind: 'text', body: 'اجتماع العائلة الجمعة القادمة' });
  check('a post waits for the moderator', post.body?.pending?.category === 'content');
  check('the pending post is not published', !(await q(`select 1 from post where body like 'اجتماع العائلة%'`)).length);
  await salman.goto(`${BASE}/approvals`);
  await salman.getByText(/نشر خبر/).waitFor();
  await snap(salman, 'moderator-content-approval');
  await salman.getByRole('button', { name: 'أوافق' }).first().click();
  await salman.getByText('اعتُمد التعديل ونُفّذ.').waitFor();
  check('approved post published as its author', (await q(`select author_account_id from post where body like 'اجتماع العائلة%'`))[0]?.author_account_id === await acc('فهد'));

  // ── Journey 3: conservative scope refusal shown in words ──
  await salman.goto(`${BASE}/family-settings?family=${fam}`);
  await salman.getByRole('radio', { name: /محافظة/ }).check();
  await salman.getByRole('button', { name: 'احفظ الإعدادات' }).click();
  await salman.getByText(/حُفظت الإعدادات/).waitFor();
  const far = await api(fahd, `persons/${P['سلمان']}/relatives/preview`, 'POST', { relation: 'son', name: { given: 'بعيد' }, alive: true, options: { sameNameOk: true } });
  check('conservative: outside the close circle is refused', far.status === 403 && far.body?.error === 'governance_scope');

  // ── Journey 4: the fund (treasurer نورة, financial reviewer فهد) ──
  await q(`insert into fund (group_id, component_id, legal_name, status) select $1, component_id, 'صندوق العائلة الاصطناعي', 'enabled' from person where id = $2`, [fam, P['نورة']]);
  const fund = (await q('select id from fund'))[0].id;
  await q(`insert into role_assignment (account_id, role, scope_type, scope_id) values ($1, 'fund_treasurer', 'fund', $3), ($2, 'fund_reviewer', 'fund', $3)`, [await acc('نورة'), await acc('فهد'), fund]);
  const need = await api(salman, 'ihsan/requests', 'POST', { category: 'bills', amount: 1000, text: 'فاتورة كهرباء متأخرة جدًا', consent: true });
  await api(noura, `fund/requests/${need.body.id}/state`, 'POST', { state: 'approved' });
  const kase = await api(noura, `fund/requests/${need.body.id}/case`, 'POST', { publicTitle: 'سداد فواتير', target: 1000 });
  await api(fahd, `ihsan/cases/${kase.body.id}/contribute`, 'POST', { amount: 400, transferReference: 'TX-E2E', purpose: 'sadaqa', visibility: 'public' });
  const k = (await api(noura, 'fund/contributions')).body[0];
  await api(noura, `fund/contributions/${k.id}`, 'POST', { state: 'matched' });
  await noura.goto(`${BASE}/fund`);
  await noura.getByRole('tab', { name: 'الحسابات' }).click();
  await noura.locator('input[name="a"]').fill('150');
  await noura.getByRole('button', { name: 'اطلب الصرف' }).click();
  await noura.getByText(/أُرسل طلب الصرف للاعتماد/).waitFor();
  check('treasurer\'s spending is a request; the ledger unchanged', (await q('select 1 from disbursement')).length === 0);
  await noura.getByRole('tab', { name: 'الصرف' }).click();
  await noura.getByText('ينتظر الاعتماد').first().waitFor();
  check('the requester gets no approve button', !(await noura.getByRole('button', { name: 'اعتمد', exact: true }).count()));
  await snap(noura, 'treasurer-spend-pending');
  await fahd.goto(`${BASE}/fund/approvals`);
  await fahd.getByRole('button', { name: 'اعتمد', exact: true }).click();
  await fahd.getByText('اعتُمد الطلب.').waitFor();
  await snap(fahd, 'reviewer-approves-spend');
  await noura.goto(`${BASE}/fund`);
  await noura.getByRole('tab', { name: 'الصرف' }).click();
  await noura.getByLabel(/مرجع التحويل/).fill('BANK-E2E-1');
  await noura.getByRole('button', { name: 'سجّل الصرف الذي تم خارج قربى' }).click();
  await noura.getByText('سُجّل الصرف.').waitFor();
  await snap(noura, 'treasurer-recorded');
  const d = await q('select amount_sar, approved_by_1, approved_by_2 from disbursement');
  check('recorded once, with both approvers', d.length === 1 && d[0].approved_by_1 === await acc('نورة') && d[0].approved_by_2 === await acc('فهد'), JSON.stringify(d));
  // succession by the moderator: the treasurer's role ends, records stay
  await salman.goto(`${BASE}/fund/settings`);
  await salman.getByRole('heading', { name: 'إعدادات الصندوق' }).waitFor();
  await snap(salman, 'moderator-fund-settings');
  const succ = await api(salman, 'fund/succession', 'POST', { personId: P['نورة'], reason: 'resignation' });
  check('succession by the moderator', succ.status === 200, JSON.stringify(succ.body));
  check('records stay attributed after succession', (await q('select approved_by_1 from disbursement'))[0].approved_by_1 === await acc('نورة'));
  check('no financial right passes to the moderator', (await api(salman, 'fund/disbursements')).status === 403);

  // ── Overflow on every page visited (390 px) ──
  for (const [page, path] of [[fahd, '/requests'], [salman, '/approvals'], [salman, `/family-settings?family=${fam}`], [fahd, '/family-setup'], [fahd, '/help/tree-photo'], [salman, '/fund/settings'], [fahd, '/fund/approvals']]) {
    await page.goto(BASE + path); await page.waitForTimeout(700);
    const over = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    check(`no horizontal overflow on ${path.split('?')[0]}`, over <= 0, String(over));
  }
  await snap(fahd, 'tree-photo-help');
}

finishJourney({
  async run() {
    try {
      await run();
    } finally {
      const cleanup = await Promise.allSettled([browser?.close(), db.end()]);
      if (cleanup.some(result => result.status === 'rejected')) {
        throw new Error('Could not clean up acceptance resources.');
      }
    }
  },
  results,
  output: path.join(OUT, 'results.json'),
}).then(result => {
  process.exitCode = result.ok ? 0 : 1;
  if (result.evidenceSaved) console.log('Evidence saved in ' + OUT);
}).catch(error => {
  console.error('Acceptance gate error:', error.name);
  process.exitCode = 1;
});
