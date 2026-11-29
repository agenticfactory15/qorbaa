// Android's packaged notifications screen, with a simulated native permission and synthetic API.
if (process.argv[2] === '--android-push-app') {
  process.exit(require('node:child_process').spawnSync(process.execPath, [require('node:path').join(__dirname, 'android-push-app-journey.cjs')], { stdio: 'inherit', env: process.env }).status ?? 1);
}
// Production onboarding journey (D-159), with a local web app and synthetic responses.
if (process.argv[2] === '--family-onboarding-app') { process.exit(require('node:child_process').spawnSync(process.execPath, [require('node:path').join(__dirname, 'family-onboarding-app-journey.cjs')], { stdio: 'inherit', env: process.env }).status ?? 1); }
// Production catalog journey (D-111); explicit loopback app, synthetic API only.
if (process.argv[2] === '--catalog-app') { process.exit(require('node:child_process').spawnSync(process.execPath, [require('node:path').join(__dirname,'catalog-app-journey.cjs')], {stdio:'inherit',env:process.env}).status ?? 1); }
// FR-101 production picker. Run against a local web dev server with synthetic API responses.
if (process.argv[2] === '--challenge-search-app') {
  const assert = require('node:assert/strict');
  const { chromium } = require('playwright');
  (async () => {
    const origin = process.env.QORBAA_TEST_ORIGIN || 'http://127.0.0.1:5173';
    assert.match(origin, /^http:\/\/(127\.0\.0\.1|localhost):\d+$/);
    const browser = await chromium.launch({ executablePath: process.env.CHROME || undefined, args: ['--no-sandbox'] });
    try {
      const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
      const errors = [];
      page.on('pageerror', error => errors.push(error.message));
      await page.route('**/api/**', async route => {
        const request = route.request();
        const path = new URL(request.url()).pathname;
        if (path === '/api/games/relatives') return route.fulfill({ json: [] });
        if (path === '/api/games/relatives/search' && request.method() === 'POST' && request.postDataJSON()?.query === 'فهد عبدالله') {
          return route.fulfill({ json: [{ personId: 'p2', name: 'فهد', title: 'ابن عمك', joined: true, generation: 0 }] });
        }
        return route.fulfill({ status: 404, json: { error: 'not_found' } });
      });
      await page.goto(`${origin}/games/challenge`);
      await page.getByText('لا يوجد قريب بهذا الاسم.').waitFor();
      await page.getByRole('searchbox', { name: 'ابحث عن قريب' }).fill('فهد عبدالله');
      await page.getByRole('button', { name: 'اختر ابن عمك فهد' }).click();
      await page.getByRole('heading', { name: /تحدَّ ابن عمك فهد/ }).waitFor();
      assert.deepEqual(errors, []);
      console.log('PASS FR-101: search by first and father name, select a relative outside the initial list.');
    } finally {
      await browser.close();
    }
  })().catch(error => { console.error(error); process.exitCode = 1; });
  return;
}
// End-to-end user journeys in a real browser: type, click, and check what the user would see.
const { chromium } = require('playwright'); const fs = require('fs'), path = require('path');
const PROJ = process.argv[2];
const S = [
  ['News: تهنئة تُضاف', 'News.dc.html', [['fill', 'اكتب تهنئتك ليوسف…', 'مبروك يا يوسف'], ['click', 'إرسال'], ['see', 'مبروك يا يوسف']]],
  ['News: إرسال فارغ لا يضيف شيئاً', 'News.dc.html', [['count', 'article,li', 'c0'], ['disabledBtn', 'إرسال'], ['samecount', 'article,li', 'c0']]],
  ['Wafa: كتابة في محاسن موتاكم', 'Wafa.dc.html', [['fill', 'اكتب شيئاً تذكره من محاسنه…', 'كان يصل رحمه كل جمعة'], ['click', 'نشر'], ['see', 'كان يصل رحمه كل جمعة']]],
  ['IhsanGive: مبلغ آخر ثم تأكيد', 'IhsanGive.dc.html', [['click', 'أخرى'], ['fill', 'اكتب المبلغ', '750'], ['see', '٧٥٠']]],
  ['IhsanGive: رسالة للمستفيد', 'IhsanGive.dc.html', [['fill', 'اكتب رسالة…', 'جزاكم الله خيراً'], ['click', 'إرسال'], ['see', 'جزاكم الله خيراً']]],
  ['EditLog: التعارض لا يُحسم بلا سبب', 'EditLog.dc.html', [['click', 'للمراجعة'], ['see', 'اكتب السبب أولاً'], ['click', 'اكتب السبب أولاً'], ['see', 'اكتب السبب أولاً']]],
  ['EditLog: حسم التعارض مع السبب', 'EditLog.dc.html', [['click', 'للمراجعة'], ['fill', 'مثال: مطابق لصك التملك المؤرخ ١٣٧٨هـ', 'مطابق للصك'], ['clickNot', 'اكتب السبب أولاً'], ['seeNot', 'اكتب السبب أولاً']]],
  ['Invite: الترحيب باسم الداعي', 'Invite.dc.html', [['see', 'دعاك ابن عمك'], ['see', 'لا يلزمك تنزيل تطبيق'], ['click', 'لنبدأ'], ['see', 'للتحقق، اكتب اسم والدك']]],
  ['Invite: اسم أب خاطئ ثم صحيح', 'Invite.dc.html', [['click', 'لنبدأ'], ['click', 'تحقّق'], ['see', 'اكتب اسم والدك أولاً'], ['fill', 'اسم والدك', 'سعد'], ['click', 'تحقّق'], ['see', 'بقيت ٢ محاولتان'], ['fill', 'اسم والدك', 'خالد'], ['click', 'تحقّق'], ['see', 'تم التحقق بنجاح']]],
  ['Invite: ثلاث محاولات تقفل وتطلب المراجعة', 'Invite.dc.html', [['click', 'لنبدأ'], ['fill', 'اسم والدك', 'سعد'], ['click', 'تحقّق'], ['click', 'تحقّق'], ['click', 'تحقّق'], ['see', 'لم يتطابق الاسم ثلاث مرات'], ['nav', 'اطلب المراجعة', 'https://wa.me/']]],
  ['Invite: إكمال البيانات مع التخطي ثم دعوة الإخوة', 'Invite.dc.html', [['click', 'لنبدأ'], ['fill', 'اسم والدك', 'خالد'], ['click', 'تحقّق'], ['click', 'أكمل بياناتك'], ['see', 'سؤال ١ من ٦'], ['fillId', 'by', '٩٩'], ['click', 'التالي'], ['see', 'اكتب سنة هجرية'], ['fillId', 'by', '١٤٠٥'], ['click', 'التالي'], ['fill', 'مثال: الرياض', 'الرياض'], ['click', 'المقرّبون'], ['click', 'التالي'], ['fill', '5x xxx xxxx', '12'], ['click', 'التالي'], ['see', 'الرقم غير مكتمل'], ['fill', '5x xxx xxxx', '٠٥٥١٢٣٤٥٦٧'], ['see', '+966 551234567'], ['click', 'التالي'], ['see', 'لتزداد صلتك بأخوالك وأنسابك'], ['seeNot', 'اكتب اسم زوجتك'], ['click', 'تخطَّ'], ['click', 'تخطَّ'], ['click', 'تم'], ['see', 'اكتمال ملفك'], ['see', '٤٠٪'], ['see', 'خطوتك الأولى'], ['nav', 'تصفّح الشجرة كاملة', 'Tree.dc.html']]],
  ['Invite: الوالدة المتوفاة تقترح الأخوال', 'Invite.dc.html', [['click', 'لنبدأ'], ['fill', 'اسم والدك', 'خالد'], ['click', 'تحقّق'], ['click', 'أكمل بياناتك'], ['click', 'تخطَّ'], ['click', 'تخطَّ'], ['click', 'تخطَّ'], ['fillId', 'mg', 'منيرة'], ['click', 'متوفاة'], ['see', 'أخوالك أقرب الناس إليها'], ['nav', 'أضف أحد أخوالك', 'AddPerson.dc.html']]],
  ['Invite: دعوة الأخ من الخطوة الأولى', 'Invite.dc.html', [['click', 'لنبدأ'], ['fill', 'اسم والدك', 'خالد'], ['click', 'تحقّق'], ['click', 'لاحقاً'], ['see', '١٠٪'], ['nav', 'ادعُ ماجد', 'https://wa.me/']]],
  ['Invite: لست أنا يوجّه لرحلة الزائر', 'Invite.dc.html', [['click', 'لنبدأ'], ['click', 'لست أحمد'], ['see', 'لم نحفظ شيئاً عنك'], ['nav', 'أنشئ عائلتك', 'Visitor.dc.html']]],
  ['InviteSend: الأسلوب يصل لواتساب', 'InviteSend.dc.html', [['click', 'مختصرة'], ['navHas', 'افتح واتساب', 'التسجيل دقيقة واحدة']]],
  ['InviteSend: التعديل يصل لواتساب', 'InviteSend.dc.html', [['fillId', 'msg', 'يا أحمد، تعال معنا في قُربى'], ['see', 'يا أحمد، تعال معنا في قُربى'], ['navHas', 'افتح واتساب', 'تعال معنا في قُربى']]],
  ['InviteSend: رسالة فارغة لا تُرسل', 'InviteSend.dc.html', [['fillId', 'msg', ' '], ['seeNot', 'افتح واتساب'], ['click', 'اكتب نص الرسالة أولاً'], ['see', 'الرسالة فارغة']]],
  ['Visitor: عائلة موجودة ومطابقة وتأكيد قريبين', 'Visitor.dc.html', [['fill', 'مثال: الدخيل', 'الدخيل'], ['click', 'ابحث عن عائلتي'], ['fillId', 'vg', 'فيصل'], ['fillId', 'vf', 'ناصر'], ['fillId', 'vgf', 'محمد'], ['click', 'طابِق اسمي'], ['see', 'أكّد ٠ من ٢'], ['click', 'نعم، أعرفه'], ['see', 'أكّد ١ من ٢'], ['click', 'لا أعرفه'], ['see', 'لا يُحتسب ضدك'], ['click', 'نعم، أعرفه'], ['see', 'تم التحقق بنجاح']]],
  ['Visitor: ليس هو يوقف الطلب', 'Visitor.dc.html', [['fill', 'مثال: الدخيل', 'الدخيل'], ['click', 'ابحث عن عائلتي'], ['fillId', 'vg', 'سلمان'], ['fillId', 'vf', 'خالد'], ['click', 'أضف جدّاً أعلى'], ['see', 'جد الأب'], ['fillId', 'vgf', 'محمد'], ['click', 'طابِق اسمي'], ['click', 'ليس هو'], ['see', 'توقف الطلب للمراجعة'], ['click', 'ابدأ شجرتي'], ['see', 'أضف والدك وإخوتك']]],
  ['Visitor: اسم ناقص مرفوض', 'Visitor.dc.html', [['fill', 'مثال: الدخيل', 'الدخيل'], ['click', 'ابحث عن عائلتي'], ['fillId', 'vg', 'فيصل'], ['click', 'طابِق اسمي'], ['see', 'اكتب اسمك واسم أبيك واسم جدك']]],
  ['Visitor: عائلة غير موجودة تبدأ شجرتها', 'Visitor.dc.html', [['click', 'ابحث عن عائلتي'], ['see', 'اكتب اسم العائلة أولاً'], ['fill', 'مثال: الدخيل', 'المطيري'], ['click', 'ابحث عن عائلتي'], ['see', 'لم نجد عائلة «المطيري» بعد'], ['navHas', 'ادعُ قريباً', 'المطيري']]],
  ['Grow: تأكيد طلب انضمام', 'Grow.dc.html', [['click', 'نعم، أعرفه'], ['see', 'يكفي تأكيد قريب آخر']]],
  ['Grow: حيّ أم متوفى يحتاج تأكيداً', 'Grow.dc.html', [['click', 'متوفى، رحمه الله'], ['see', 'ثم تُفتح له صفحة وفاء']]],
  ['Grow: لا تقترح مجدداً مع التراجع', 'Grow.dc.html', [['click', 'لا تقترح هذا مجدداً'], ['see', 'أُخفي اقتراح «ادعُ» نهائياً'], ['click', 'تراجع'], ['seeNot', 'أُخفي اقتراح']]],
  ['Grow: اسأل الكبار في واتساب', 'Grow.dc.html', [['navHas', 'أرسل له السؤال', 'أسماء إخوتك وأخواتك']]],
  ['Tree: ادعُ أحمد يفتح شاشة الدعوة', 'Tree.dc.html', [['nav', 'ادعُ أحمد', 'InviteSend.dc.html']]],
  ['Privacy: خيار المحارم للمرأة فقط', 'Privacy.dc.html', [['see', 'المحارم والنساء فقط'], ['click', 'مثال: حساب رجل'], ['seeNot', 'المحارم والنساء فقط'], ['seeNot', 'من هم محارمي']]],
  ['Privacy: جمهور الجوال يتغير', 'Privacy.dc.html', [['click', 'رقم جوالي'], ['click', 'أنا فقط'], ['see', 'أنا فقط']]],
  ['Privacy: إلغاء الحظر مع التراجع', 'Privacy.dc.html', [['click', 'إلغاء الحظر'], ['see', 'أُلغي الحظر'], ['click', 'تراجع'], ['see', 'مشعل بن سعد']]],
  ['Tree: علامات المسجّل والمتوفى', 'Tree.dc.html', [['see', 'مسجّل في قُربى'], ['see', 'لم ينضم بعد، ادعُه'], ['see', 'متوفى، رحمه الله'], ['click', 'قائمة'], ['see', 'ابن عمك · لم ينضم بعد']]],
  ['Main: ابدأ تفتح رحلة الزائر', 'Main.dc.html', [['nav', 'ابدأ', 'Visitor.dc.html']]],
  ['RequestHelp: لا إرسال بلا نص', 'RequestHelp.dc.html', [['see', 'اكتب سطراً على الأقل أولاً'], ['click', 'اكتب سطراً على الأقل أولاً'], ['seeNot', 'حالة طلبك']]],
  ['RequestHelp: إرسال ثم سحب بتأكيد', 'RequestHelp.dc.html', [['fill', 'اكتب ما يكفي ليفهم الأمين حاجتك', 'عليّ فاتورة كهرباء متأخرة'], ['click', 'أرسل الطلب بسرّية'], ['see', 'حالة طلبك'], ['click', 'اسحب الطلب'], ['see', 'متأكد؟'], ['click', 'تراجع'], ['seeNot', 'سُحب الطلب'], ['click', 'اسحب الطلب'], ['click', 'نعم، اسحبه'], ['see', 'سُحب الطلب']]],
  ['Reconnect: اتصال', 'Reconnect.dc.html', [['click', 'اتصال'], ['click', 'اتصل بها'], ['see', 'اتصلت: سجّل ما دار'], ['nav', 'اتصلت: سجّل ما دار', 'ContactNote.dc.html']]],
  ['Reconnect: زيارة', 'Reconnect.dc.html', [['click', 'زيارة'], ['click', 'نسّق الزيارة مع سعد'], ['nav', 'أرسل لسعد في واتساب', 'https://wa.me/']]],
  ['Reconnect: رسالة', 'Reconnect.dc.html', [['click', 'راجعها وجهّزها للإرسال'], ['nav', 'افتح واتساب بهذا النص', 'https://wa.me/']]],
  ['LineageCard: الخلاف يمنع الإرسال', 'LineageCard.dc.html', [['see', 'أرسله في واتساب'], ['click', 'إلى الجد الجامع'], ['click', 'أضف ما فيه خلاف'], ['seeNot', 'أرسله في واتساب'], ['see', 'لا يُرسل ولا يُنسخ']]],
  ['LineageCard: إلى الجد الجامع', 'LineageCard.dc.html', [['click', 'إلى الجد الجامع'], ['see', 'بن دخيل'], ['seeNot', 'الدخيل،'], ['click', 'انسخ النص'], ['see', 'نُسخ']]],
  ['Mahram: الرضاع يحتاج تأكيدها', 'Mahram.dc.html', [['see', 'يرى حسابك ويراسلك ٥'], ['click', 'أؤكّد هذه الصلة'], ['see', 'يرى حسابك ويراسلك ٦']]],
  ['Mahram: صحّح', 'Mahram.dc.html', [['click', 'غير محارم'], ['click', 'صحّح أحمد بن خالد'], ['see', 'أُرسلت ملاحظتك']]],
  ['TribeTree: بحث', 'TribeTree.dc.html', [['fill', 'ابحث عن عائلة أو فخذ…', 'السياري'], ['see', 'السياري'], ['seeNot', 'الغفيص'], ['fill', 'ابحث عن عائلة أو فخذ…', 'زززز'], ['see', 'لا عائلة بهذا الاسم']]],
  ['Tree: بحث يحوّل للقائمة', 'Tree.dc.html', [['fill', 'ابحث بالاسم…', 'سارة'], ['see', 'أختك'], ['fill', 'ابحث بالاسم…', 'زززز'], ['see', 'لا أحد بهذا الاسم']]],
  ['Tree: النقر على سعد', 'Tree.dc.html', [['nav', 'سعدأخوك', 'Person.dc.html']]],
  ['Tree: إخفاء الإناث', 'Tree.dc.html', [['click', 'إظهار الإناث'], ['seeNot', 'العمّة هيا'], ['see', 'أُخفيت الإناث']]],
  ['Travel: بحث مدينة', 'Travel.dc.html', [['fill', 'اكتب مدينة…', 'جدة'], ['see', 'جدة']]],
  ['Brief: المشاركة بلا ملاحظات صحية', 'Brief.dc.html', [['navNot', 'شارك الملخص', 'ركبته']]],
  ['Notifications: قبول طلب', 'Notifications.dc.html', [['click', 'أؤكّد'], ['see', 'أُكّدت القرابة']]],
  ['NewNews: التعديل يصل لواتساب', 'NewNews.dc.html', [['fillId', 'txt', 'قُبل سلطان في الطب، الحمد لله'], ['see', 'قُبل سلطان في الطب، الحمد لله —'], ['navHas', 'انشر وشارك', 'قُبل سلطان في الطب، الحمد لله']]],
  ['AddPerson: الاسم المكتوب يصل للدعوة', 'AddPerson.dc.html', [['fillId', 'nm', 'سلمان'], ['see', 'سلمان بن أحمد بن خالد الدخيل'], ['navHas', 'واتساب', '«سلمان»'], ['navNot', 'واتساب', '[']]],
  ['LineageCard: لا قفز بين الأجيال', 'LineageCard.dc.html', [['click', 'أضف ما فيه خلاف'], ['seeNot', 'محمد بن حمد'], ['see', 'أرسله في واتساب'], ['click', 'إلى الجد الجامع'], ['see', 'بن دخيل بن حمد'], ['seeNot', 'أرسله في واتساب']]],
  ['Eid: الانتقال لرجب', 'Eid.dc.html', [['clickLabel', 'الشهر التالي'], ['see', 'رجب']]],
];
(async () => {
  const src = {}; for (const f of fs.readdirSync(PROJ)) if (f.endsWith('.dc.html')) src[f] = fs.readFileSync(path.join(PROJ, f), 'utf8');
  const b = await chromium.launch({ executablePath: process.env.CHROME || undefined, args: ['--allow-file-access-from-files'] });
  const page = await b.newPage({ viewport: { width: 390, height: 3000 } });
  const errs = []; page.on('pageerror', e => errs.push(e.message));
  const tmp = path.join(__dirname, '_scn.html');
  fs.writeFileSync(tmp, `<!doctype html><html lang="ar" dir="rtl"><head><meta charset="utf-8"></head><body style="margin:0"><div id="out"></div><script>window.SRC=${JSON.stringify(src).replace(/</g,'\\u003c')};</script><script src="file://${path.join(__dirname,'runtime_live.js')}"></script></body></html>`);
  const root = () => page.locator('#root');
  const clickable = t => root().locator(`a[aria-label*="${t}"],button[aria-label*="${t}"]`).or(root().locator('a,button').filter({ hasText: t })).first();
  let pass = 0; const out = [];
  for (const [name, file, steps] of S) {
    await page.goto('about:blank'); await page.goto('file://' + tmp); await page.evaluate(f => window.mountScreen(f), file);
    let ok = true, why = '', mem = {};
    for (const [op, a, v] of steps) {
      try {
        const text = await root().innerText();
        if (op === 'fillId') await root().locator('#' + a).fill(v);
        else if (op === 'fill') await root().locator(`[placeholder="${a}"]`).fill(v);
        else if (op === 'click') await clickable(a).click({ timeout: 1500 });
        else if (op === 'clickLabel') await root().locator(`[aria-label="${a}"]`).first().click({ timeout: 1500 });
        else if (op === 'disabledBtn') { if ((await clickable(a).getAttribute('aria-disabled')) !== 'true') throw new Error('not marked disabled'); }
        else if (op === 'clickNot') { /* the guard button must be gone */ if (text.includes(a)) throw new Error('still shows ' + a); }
        else if (op === 'see') { if (!text.includes(a)) throw new Error('missing «' + a + '»'); }
        else if (op === 'seeNot') { if (text.includes(a)) throw new Error('still shows «' + a + '»'); }
        else if (op === 'count') mem[v] = await root().locator(a).count();
        else if (op === 'samecount') { const n = await root().locator(a).count(); if (n !== mem[v]) throw new Error('count changed ' + mem[v] + '→' + n); }
        else if (op === 'nav' || op === 'navNot' || op === 'navHas') {
          await page.evaluate(() => { window.__nav = null; });
          await clickable(a).click({ timeout: 1500 });
          const nav = await page.evaluate(() => window.__nav) || '';
          if (op === 'nav' && !nav.startsWith(v)) throw new Error('went to ' + nav);
          if (op === 'navHas' && !decodeURIComponent(nav).includes(v)) throw new Error('link lacks ' + v);
          if (op === 'navNot' && decodeURIComponent(nav).includes(v)) throw new Error('link contains ' + v);
        }
      } catch (e) { ok = false; why = op + ' ' + a + ': ' + e.message.split('\n')[0].slice(0, 90); break; }
    }
    if (ok) pass++;
    out.push((ok ? 'PASS ' : 'FAIL ') + name + (ok ? '' : '  ← ' + why));
  }
  out.forEach(l => console.log(l));
  console.log(`\n${pass}/${S.length} journeys passed, ${errs.length} page errors`); errs.forEach(e => console.log('  ', e));
  await b.close();
  if (pass !== S.length || errs.length) process.exitCode = 1;
})();
