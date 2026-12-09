// Walks every journey and exception of the prototype in Chromium (Playwright) and prints PASS/FAIL per scenario.
// Build, then serve dist on :5181 (python3 -m http.server 5181 -d dist), then: node tests/walk.cjs [filter]
const { chromium } = require('playwright');
const only = process.argv[2];
const results = [];
async function scenario(name, fn, viewport) {
  if (only && !name.includes(only)) return;
  const b = await chromium.launch(); const p = await b.newPage({ viewport: viewport || { width: 1280, height: 900 } });
  const errs = []; p.on('pageerror', e => errs.push('PAGE ' + e.message)); p.on('console', m => (m.type() === 'error' || m.type() === 'warning') && errs.push(m.text()));
  await p.goto('http://localhost:5181/');
  const S = p.locator('.dev-screen');
  const x = {
    p,
    text: async () => (await p.locator('.dev-scroll').innerText()).replace(/\s+/g, ' '),
    click: async (t, w = 900) => { await S.getByRole('button', { name: t }).or(S.getByRole('link', { name: t })).or(S.getByRole('tab', { name: t })).first().click(); await p.waitForTimeout(w); },
    os: async (t, w = 900) => { await p.locator('.dev-scrim').getByRole('button', { name: t, exact: true }).click(); await p.waitForTimeout(w); },
    sel: async (l, v) => p.locator('.proto-panel').getByLabel(l).selectOption(v),
    chk: async l => p.locator('.proto-panel').getByLabel(l).check(),
    start: async j => { await p.locator('.proto-panel').getByRole('button', { name: new RegExp('^' + j + ' · ') }).click(); await p.waitForTimeout(600); },
    fill: async (l, v) => S.getByLabel(l).first().fill(v),
    expect: async (re, label) => { const t = await x.text(); if (!re.test(t)) throw new Error(`${label || re}: not found in «${t.slice(0, 220)}»`); },
    shot: async n => p.screenshot({ path: `${process.env.SHOTS || '.'}/s-${name.replace(/\W+/g, '_')}-${n}.png` }),
    wait: ms => p.waitForTimeout(ms),
  };
  try { await fn(x); results.push(['PASS', name, errs.join(' | ')]); }
  catch (e) { await x.shot('fail').catch(() => {}); results.push(['FAIL', name, e.message.split('\n')[0] + (errs.length ? ' || ' + errs.join(' | ') : '')]); }
  await b.close();
}
// From the WhatsApp message to the push screen in the installed app.
async function toPush(x, dev = 'android') {
  await x.p.locator('.wa-link').click(); await x.wait(500);
  if (await x.p.getByRole('button', { name: /^فتحته في/ }).count()) await x.click(/^فتحته في/);
  await x.click(/ثبّت التطبيق|أضفه إلى الشاشة الرئيسية/); await x.os(/تثبيت|أضفته \(محاكاة\)/.source ? (dev === 'android' ? 'تثبيت' : 'أضفته (محاكاة)') : '');
  await x.p.locator('.hs-tile').last().click(); await x.wait(1900);
}
async function verifyFamily(x) {
  await x.fill(/اسمك الأول/, 'فيصل'); await x.fill(/اسم أبيك/, 'عبدالرحمن'); await x.click(/ابحث عن مكاني/);
  await x.click(/اطلب التحقق/); await x.fill(/ما اسم جدك/, 'سليمان'); await x.click(/تحقّق/);
  await x.click(/المتابعة باستخدام Google/, 1500);
}
(async () => {
  await scenario('C android family happy', async x => { await x.start('C'); await toPush(x); await x.click(/فعّل الإشعارات/); await x.os('السماح'); await verifyFamily(x); await x.wait(1500); await x.expect(/الإشعارات مفعّلة/); await x.click(/^ابدأ$/, 1200); await x.expect(/فيصل/); });
  await scenario('C iphone personal invite', async x => { await x.sel('الجهاز', 'iphone'); await x.sel('نوع الدعوة', 'personal'); await x.start('C'); await toPush(x, 'iphone'); await x.expect(/لا تفوتك/); await x.click(/فعّل الإشعارات/); await x.os('السماح'); await x.shot(1); await x.expect(/فيصل/, 'personal invite'); });
  await scenario('C iphone lost context', async x => { await x.sel('الجهاز', 'iphone'); await x.chk(/ضياع سياق/); await x.start('C'); await toPush(x, 'iphone'); await x.expect(/أكمل من رابط دعوتك/); await x.click(/افتح رابط الدعوة مرة أخرى/); await x.expect(/لا تفوتك/); });
  await scenario('C iOS15 exception', async x => { await x.sel('الجهاز', 'iphone_old'); await x.start('C'); await x.p.locator('.wa-link').click(); await x.wait(500); await x.click(/^فتحته في/); await x.expect(/لا يدعم/); await x.click(/تابع في المتصفح/); await x.expect(/عائلة الوادي/); await x.shot(1); });
  await scenario('C desktop browser', async x => { await x.sel('الجهاز', 'desktop'); await x.sel('فتح الرابط من', 'browser'); await x.start('C'); await x.p.locator('.wa-link').click(); await x.wait(500); await x.click(/تابع في المتصفح/); await x.expect(/لا تفوتك/); await x.click(/فعّل الإشعارات/); await x.os('السماح'); await x.expect(/عائلة الوادي/); });
  await scenario('C deny mandatory → barrier', async x => { await x.start('C'); await toPush(x); await x.click(/فعّل الإشعارات/); await x.os('عدم السماح'); await x.expect(/شرطًا للانضمام/); await x.click(/كيف أفعّلها/); await x.os('فهمت'); await x.click(/لدي عائق/); await x.p.locator('.dev-screen').getByLabel(/جهاز تديره/).check(); await x.p.locator('.dev-screen').getByLabel(/أؤكد/).check(); await x.click(/تأكيد ومتابعة/); await verifyFamily(x); await x.wait(1500); await x.expect(/سُجّل السبب/); });
  await scenario('C deny optional → skip', async x => { await x.sel('سياسة العائلة', 'optional'); await x.start('C'); await toPush(x); await x.expect(/لاحقًا/); await x.click(/فعّل الإشعارات/); await x.os('عدم السماح'); await x.click(/تابع دون إشعارات/); await x.expect(/عائلة الوادي/); });
  await scenario('C provider failure', async x => { await x.chk(/تعطل مؤقت/); await x.start('C'); await toPush(x); await x.click(/فعّل الإشعارات/); await x.os('السماح'); await x.expect(/تعذّر تفعيل الإشعارات/); await x.click(/أعد المحاولة/, 1300); await x.click(/أعد المحاولة/, 1300); await x.click(/تابع الآن/); await verifyFamily(x); await x.wait(1500); await x.expect(/سُجّل السبب|غير مفعّلة/); });
  for (const [v, re] of [['secondary', /تطبيقك الأساسي تطبيق عائلة أبيك/], ['unverified', /لم نؤكد انتماءك/], ['multi', /اختر تطبيقك الأساسي/]])
    await scenario('C eligibility ' + v, async x => { await x.sel('نتيجة الأهلية', v); await x.start('C'); await toPush(x); await x.click(/فعّل الإشعارات/); await x.os('السماح'); await verifyFamily(x); await x.wait(1500); await x.expect(re); if (v === 'multi') { await x.p.locator('.dev-screen').getByLabel(/فخذ آل سليمان/).check(); await x.click(/اعتمد اختياري/); await x.expect(/مرحبًا|أهلًا/); } });
  await scenario('C suspended', async x => { await x.sel('حالة الاشتراك', 'suspended'); await x.start('C'); await x.p.locator('.wa-link').click(); await x.wait(500); await x.expect(/متوقف حاليًا/); await x.click(/افتح قُربى/); });
  await scenario('C offline on real screen', async x => { await x.start('C'); await toPush(x); await x.click(/فعّل الإشعارات/); await x.os('السماح'); await x.chk(/بلا اتصال/); await x.wait(500); await x.expect(/أنت دون اتصال/); await x.click(/أعد المحاولة/); await x.expect(/عائلة الوادي/); });
  await scenario('C expired personal invite', async x => { await x.sel('نوع الدعوة', 'personal'); await x.sel('حالة الدعوة', 'expired'); await x.start('C'); await toPush(x); await x.click(/فعّل الإشعارات/); await x.os('السماح'); await x.shot(1); await x.expect(/انتهت|منتهي/); });
  await scenario('D existing member', async x => { await x.start('D'); await toPush(x); await x.click(/فعّل الإشعارات/); await x.os('السماح'); await x.expect(/لك حساب في قُربى/); await x.click(/المتابعة بحسابي في قُربى/, 2800); await x.expect(/حسابك وبياناتك/); await x.click(/^ابدأ$/, 1200); });
  await scenario('B existing moderator', async x => { await x.start('B'); await x.wait(800); await x.shot(1); await x.click(/فعّل تطبيق العائلة/); await x.expect(/خصص تطبيقك/); await x.click(/^انشر التطبيق$/); await x.os('انشر'); await x.expect(/منشور/); await x.click(/ادعُ عائلتك/); await x.expect(/رابط واحد للعائلة/); await x.click(/شاهد انضمام أول قريب/); await x.expect(/عبدالرحمن|خالد/); });
  await scenario('F console', async x => {
    await x.start('F'); await x.expect(/الاشتراك: فترة تجريبية/);
    await x.click('الهوية'); await x.click(/عدّل الهوية/); await x.click('الشعار والألوان'); await x.p.locator('.palettes button').nth(1).click(); await x.click(/انشر التعديلات/); await x.os('انشر التعديلات');
    await x.click('النسخ'); await x.expect(/النسخة 2 · المنشورة/); await x.click(/ارجع إليها/); await x.expect(/النسخة 3 · المنشورة/);
    await x.click('الأقسام'); await x.p.locator('.dev-screen').getByLabel('الألعاب').uncheck();
    await x.click('الإعلانات'); await x.fill(/إعلان للعائلة/, 'لقاء العائلة الجمعة'); await x.click(/^أرسل$/); await x.expect(/إعلان واحد في اليوم/);
    await x.click('الإحصاءات'); await x.expect(/أعداد إجمالية/);
    await x.click(/افتح التطبيق كما يراه الأعضاء/, 1200); await x.shot(1);
    const games = await x.p.locator('.dev-screen .bottom-nav a[href="/games"]').count(); const vis = games ? await x.p.locator('.dev-screen .bottom-nav a[href="/games"]').isVisible() : false; if (vis) throw new Error('games still visible in nav');
  });
  await scenario('F grace/expired status', async x => { await x.sel('حالة الاشتراك', 'grace'); await x.start('F'); await x.expect(/مهلة/); await x.sel('حالة الاشتراك', 'expired'); await x.wait(300); await x.expect(/منتهٍ/); });
  await scenario('phone viewport launcher+panel', async x => { await x.p.getByRole('button', { name: /عضو جديد مدعو/ }).first().click(); await x.wait(500); await x.shot(1); await x.p.locator('.pp-toggle').click(); await x.wait(400); await x.shot(2); }, { width: 390, height: 844 });
  for (const r of results) console.log(r[0], '·', r[1], r[2] ? '· ' + r[2] : '');
})();
