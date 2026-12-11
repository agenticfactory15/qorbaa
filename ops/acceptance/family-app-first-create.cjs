'use strict';

const assert = require('node:assert/strict');

// Called inside the existing synthetic founder gate: real browser, API and PG16;
// no response interception, production credentials, or production family records.
module.exports = async function firstFamilyApp({ page, query, familyId, base }) {
  const p = await page.context().newPage();
  // Exercise the supported reduced-motion setting; cross-document animation
  // timing is not the contract here. Every page error still fails the check.
  await p.emulateMedia({ reducedMotion: 'reduce' });
  const errors = [];
  p.on('pageerror', error => errors.push(error.message));
  p.setDefaultTimeout(12000);
  const draftPath = `/api/family-apps/${familyId}/draft`;
  try {
    const empty = await p.request.get(base + draftPath);
    assert.equal(empty.status(), 200);
    assert.match(empty.headers()['content-type'] ?? '', /^application\/json/);
    assert.equal(await empty.text(), 'null');
    assert.equal((await query('select count(*)::int as n from family_app where kin_group_id=$1', [familyId]))[0].n, 0);

    await p.goto(`${base}/family-app/console?groupId=${familyId}`);
    await p.getByRole('link', { name: 'أنشئ تطبيق العائلة', exact: true }).waitFor();
    assert.equal(await p.getByRole('alert').count(), 0);
    await p.getByRole('link', { name: 'أنشئ تطبيق العائلة', exact: true }).click();
    await p.getByLabel('اسم التطبيق', { exact: true }).waitFor();
    await p.getByLabel('اسم التطبيق', { exact: true }).fill('تطبيق الفحص الاصطناعي');
    await p.getByLabel('الاسم المختصر (تحت الأيقونة)', { exact: true }).fill('الفحص');
    const slug = 'first-' + familyId.slice(0, 8);
    await p.getByLabel(/عنوان التطبيق/).fill(slug);
    assert.equal(await p.getByText('تعذّر تحميل إعدادات التطبيق.', { exact: true }).count(), 0);
    await p.getByRole('button', { name: 'انشر التطبيق', exact: true }).click();
    const saved = p.waitForResponse(r => new URL(r.url()).pathname === draftPath && r.request().method() === 'PUT');
    const published = p.waitForResponse(r => new URL(r.url()).pathname === `/api/family-apps/${familyId}/publish` && r.request().method() === 'POST');
    await p.getByRole('button', { name: 'تأكيد النشر', exact: true }).click();
    assert.equal((await saved).status(), 200);
    assert.equal((await published).status(), 200);
    await p.getByText('نُشر التطبيق وحُفظت نسخته بنجاح.', { exact: true }).waitFor();
    await p.getByRole('link', { name: 'لوحة التطبيق', exact: true }).click();
    await p.getByRole('heading', { name: 'تطبيق الفحص الاصطناعي', exact: true }).waitFor();
    await p.reload();
    await p.getByRole('heading', { name: 'تطبيق الفحص الاصطناعي', exact: true }).waitFor();
    const rows = await query('select id,status,subdomain_label from family_app where kin_group_id=$1', [familyId]);
    assert.equal(rows.length, 1);
    assert.equal(rows[0].status, 'published');
    assert.equal(rows[0].subdomain_label, slug);
    assert.equal((await query('select count(*)::int as n from family_app_revision where app_id=$1', [rows[0].id]))[0].n, 1);
    assert.deepEqual(errors, []);
    console.log('PASS first-family-app: JSON-null -> empty console -> wizard -> save/publish -> console reload; real backend');
  } finally { await p.close(); }
};
