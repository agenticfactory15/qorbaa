'use strict';
// #260 REC-06: visual walk of the family-app creation journey on a real browser, API and PG16 (synthetic data only).
// Assumes the API (:3100) and web proxy (:8080, ops/acceptance/e2e-serve.cjs) are running on a fresh gov_e2e database.
// Captures full-page screenshots of each screen at 390px in light and dark; reports page errors and horizontal overflow.
// Usage: PLAYWRIGHT_CORE=<abs path> CHROME=<exe> node tools/recovery/walk-app.cjs <out dir> [theme light|dark]
const path = require('node:path');
const { mkdirSync } = require('node:fs');
const { chromium } = require(process.env.PLAYWRIGHT_CORE);
const out = path.resolve(process.argv[2]);
const theme = process.argv[3] || 'light';
const BASE = 'http://127.0.0.1:8080';
mkdirSync(out, { recursive: true });
const suffix = Math.random().toString(36).slice(2, 6);
const family = 'عائلة الجولة ' + ['أ', 'ب', 'ت', 'ث', 'ج', 'ح', 'خ', 'د'].sort(() => Math.random() - 0.5).slice(0, 3).join('');

(async () => {
  const browser = await chromium.launch({ executablePath: process.env.CHROME });
  const c = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 1, locale: 'ar', serviceWorkers: 'block' });
  await c.addInitScript(t => {
    localStorage.setItem('qurba.tour', 'done');
    localStorage.setItem('qurba.install.later', String(Date.now() + 9e9));
    if (t === 'dark') localStorage.setItem('qurba.theme', 'dark');
  }, theme);
  const p = await c.newPage();
  p.setDefaultTimeout(15000);
  const errors = [];
  p.on('pageerror', e => errors.push(e.message));
  const report = [];
  let n = 0;
  const shot = async name => {
    await p.waitForTimeout(400);
    const overflow = await p.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    const file = `${String(++n).padStart(2, '0')}-${name}-${theme}.png`;
    await p.screenshot({ path: path.join(out, file), fullPage: true });
    report.push({ file, url: p.url().replace(BASE, ''), overflow });
  };
  try {
    await p.goto(BASE + '/join?intent=app');
    await shot('join-family');
    await p.getByLabel(/^اسم العائلة/).fill(family);
    await p.getByRole('button', { name: 'التالي', exact: true }).click();
    await p.getByRole('heading', { name: 'لم نجد عائلة بهذا الاسم' }).waitFor();
    await shot('join-none');
    await p.getByRole('button', { name: 'إنشاء عائلة جديدة', exact: true }).click();
    await shot('join-tribe');
    await p.getByLabel('لا أعرف قبيلتها', { exact: true }).check();
    await p.getByRole('button', { name: 'التالي', exact: true }).click();
    await p.getByLabel(/^اسمك الأول/).fill('مؤسس');
    await p.getByLabel(/^اسم أبيك/).fill('مثال');
    await shot('join-name');
    await p.getByRole('button', { name: 'تابع إنشاء العائلة' }).click();
    await shot('join-create');
    await p.getByLabel('ذكر', { exact: true }).check();
    await p.getByRole('button', { name: 'ابدأ شجرتي' }).click();
    await p.getByRole('heading', { name: 'أُنشئت شجرة عائلتك' }).waitFor();
    await shot('started');
    await p.getByRole('link', { name: 'خصص تطبيق العائلة المستقل' }).click();
    await p.waitForLoadState('networkidle');
    await shot('family-setup');
    await p.getByRole('button', { name: 'أنشئ رابط دعوة العائلة', exact: true }).click();
    await p.waitForTimeout(800);
    await p.getByRole('button', { name: 'أنشئ رابط دعوة العائلة', exact: true }).last().click().catch(() => {});
    await p.waitForTimeout(1200);
    await shot('family-invite');
    await p.getByRole('link', { name: 'خصص تطبيق العائلة المستقل' }).first().click();
    await p.getByLabel('اسم التطبيق', { exact: true }).waitFor();
    await p.waitForLoadState('networkidle');
    await shot('wizard');
    const slug = 'walk-' + suffix + Date.now().toString(36).slice(-3);
    await p.getByLabel(/عنوان التطبيق/).fill(slug);
    await p.getByRole('button', { name: 'انشر التطبيق', exact: true }).click();
    await p.getByRole('button', { name: 'تأكيد النشر', exact: true }).waitFor();
    await shot('publish-confirm');
    await p.getByRole('button', { name: 'تأكيد النشر', exact: true }).click();
    await p.getByText('نُشر التطبيق وحُفظت نسخته بنجاح.', { exact: true }).waitFor();
    await shot('published');
    await p.getByRole('link', { name: 'لوحة التطبيق', exact: true }).click();
    await p.waitForLoadState('networkidle');
    await shot('console');
    await p.goto(BASE + '/governance');
    await p.waitForLoadState('networkidle');
    await shot('governance');
    await p.goto(BASE + '/tree');
    await p.waitForLoadState('networkidle');
    await shot('tree');
    await p.goto(BASE + '/relatives');
    await p.waitForLoadState('networkidle');
    await shot('relatives');
    await p.goto(BASE + '/profile');
    await p.waitForLoadState('networkidle');
    await shot('profile-completion');
    await p.goto(BASE + '/invite');
    await p.waitForLoadState('networkidle');
    await shot('invite');
  } catch (e) {
    report.push({ failed: e.message.split('\n')[0], at: p.url() });
    await p.screenshot({ path: path.join(out, `zz-failure-${theme}.png`), fullPage: true }).catch(() => {});
  }
  console.log(JSON.stringify({ family, theme, errors, report }, null, 1));
  await browser.close();
})();
