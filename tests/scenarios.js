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
  ['Invite: رقم فارغ مرفوض', 'Invite.dc.html', [['click', 'أرسل رمز التحقق'], ['see', 'اكتب رقم جوال سعودياً']]],
  ['Invite: المسار الكامل', 'Invite.dc.html', [['fill', '05xxxxxxxx', '0551234567'], ['click', 'أرسل رمز التحقق'], ['click', 'تحقّق'], ['see', 'الرمز ٤ أرقام'], ['fill', '• • • •', '1234'], ['click', 'تحقّق'], ['click', 'هذا أنا'], ['see', 'أُرسل طلب الربط']]],
  ['Invite: التصحيح يتطلب نصاً', 'Invite.dc.html', [['fill', '05xxxxxxxx', '٠٥٥١٢٣٤٥٦٧'], ['click', 'أرسل رمز التحقق'], ['fill', '• • • •', '٤٤٤٤'], ['click', 'تحقّق'], ['click', 'تحتاج تصحيحاً'], ['click', 'أرسل التصحيح'], ['see', 'اكتب ما يحتاج تصحيحاً'], ['fill', 'مثال: اسم جدي من جهة أمي غير صحيح', 'اسم جدي ناصر لا نصار'], ['click', 'أرسل التصحيح'], ['see', 'وصل تصحيحك']]],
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
