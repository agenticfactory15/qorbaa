// Walks the prototype's journeys in Chromium (Playwright): the three public entries, all of journey A, the invitee
// (C/D), the existing moderator (B), the console (F), adding relatives (G), completion (I), setup (J), resume after a
// reload, reduced motion, keyboard and phone/desktop/dark layouts. A scenario fails on any page error or console error.
// The process exits non-zero when any scenario fails. Chromium simulation only: not a real-device test.
// Build, serve dist on :5181 (python3 -m http.server 5181 -d dist), then: node tests/walk.cjs [filter]
const { chromium } = require('playwright');
const only = process.argv[2];
const results = [];
async function scenario(name, fn, opts = {}) {
  if (only && !name.includes(only)) return;
  const b = await chromium.launch();
  const ctx = await b.newContext({ viewport: opts.viewport || { width: 1280, height: 900 }, colorScheme: opts.dark ? 'dark' : 'light', reducedMotion: opts.reduced ? 'reduce' : 'no-preference' });
  const p = await ctx.newPage();
  const errs = [];
  p.on('pageerror', e => errs.push('pageerror: ' + e.message));
  p.on('console', m => { if (m.type() === 'error') errs.push('console.error: ' + m.text()); });
  await p.goto('http://localhost:5181/');
  await p.waitForTimeout(300);
  const S = p.locator('.dev-screen');
  const x = {
    p,
    text: async () => (await p.locator('.dev-scroll').innerText()).replace(/\s+/g, ' '),
    click: async (t, w = 700) => { await S.getByRole('button', { name: t }).or(S.getByRole('link', { name: t })).or(S.getByRole('tab', { name: t })).first().click(); await p.waitForTimeout(w); },
    os: async (t, w = 700) => { await p.locator('.dev-scrim').getByRole('button', { name: t, exact: true }).click(); await p.waitForTimeout(w); },
    sel: async (l, v) => p.locator('.proto-panel').getByLabel(l).selectOption(v),
    chk: async l => p.locator('.proto-panel').getByLabel(l).check(),
    start: async j => { await p.locator('.proto-panel').getByRole('button', { name: new RegExp('^' + j + ' · ') }).click(); await p.waitForTimeout(600); },
    fill: async (l, v) => S.getByLabel(l).first().fill(v),
    radio: async l => S.getByLabel(l).first().check(),
    expect: async (re, label) => { const t = await x.text(); if (!re.test(t)) throw new Error(`${label || re}: not found in «${t.slice(0, 260)}»`); },
    absent: async (re, label) => { const t = await x.text(); if (re.test(t)) throw new Error(`${label || re}: should not appear`); },
    shot: async n => p.screenshot({ path: `${process.env.SHOTS || '.'}/s-${name.replace(/[^\w؀-ۿ]+/g, '_')}-${n}.png` }),
    wait: ms => p.waitForTimeout(ms),
  };
  try { await fn(x); if (errs.length) throw new Error('unexpected errors: ' + errs.join(' | ')); results.push(['PASS', name, '']); }
  catch (e) { await x.shot('fail').catch(() => {}); results.push(['FAIL', name, e.message.split('\n')[0]]); }
  await b.close();
}

// Invitee: from the WhatsApp message to the push screen in the installed app.
async function toPush(x, dev = 'android') {
  await x.p.locator('.wa-link').click(); await x.wait(500);
  if (await x.p.locator('.sim-menu').count()) { await x.p.locator('.sim-menu').click(); await x.p.locator('.sim-item').click(); await x.wait(500); }
  await x.click(/ثبّت تطبيق عائلتك وانضم إليهم/); await x.os(dev === 'android' ? 'تثبيت' : 'أضفته (محاكاة)');
  await x.p.locator('.hs-tile').last().click(); await x.wait(1800);
}
async function allow(x) { await x.click(/فعّل الإشعارات/); await x.os('السماح'); }
async function verifyPublic(x) { await x.fill('اسمك الأول', 'فيصل'); await x.fill('اسم والدك', 'عبدالرحمن'); await x.click(/ابحث عن مكاني/, 1100); }
async function answer(x, v = 'منيرة') { await x.fill(/ما اسم جدتك لأبيك/, v); await x.click(/^تأكيد$/); }
async function save(x) { await x.click(/المتابعة باستخدام Google/, 1500); }
// Founder: the public page to an approved GEDCOM import.
async function toImport(x) {
  await x.click(/أنشئ تطبيق عائلتكم الآن/); await x.expect(/لنبدأ بعائلتك/); await x.expect(/جهّز شجرة العائلة/, 'stepper from the first screen');
  await x.click(/^ابحث عن عائلتك$/, 1000); await x.expect(/لم نجد عائلة الوادي/);
  await x.click(/التالي: جهّز شجرة العائلة/); await x.click(/ملف GEDCOM/); await x.expect(/احفظ حسابك قبل/);
  await x.click(/المتابعة باستخدام Google/); await x.expect(/المرحلة ١ من ٣/);
}

(async () => {
  // ---- The public page and its three entries
  await scenario('P public default + carousel', async x => {
    await x.expect(/صِل رحمك يصلك ربك/); await x.expect(/شجرة عائلتك\.\.\. وعالم أقاربك/); await x.expect(/وَاتَّقُوا اللَّهَ/); await x.expect(/متفق عليه/);
    await x.expect(/كن صاحب المبادرة في عائلتك/); await x.expect(/استورد أو أنشئ شجرة عائلتك/); await x.expect(/ابحث عن عائلتك وانضم إليها/);
    if (await x.p.locator('.lp-card button, .lp-card a').count()) throw new Error('CTA inside a carousel card');
    await x.p.getByRole('button', { name: 'البطاقة التالية' }).click(); await x.wait(500);
    const sel = await x.p.locator('.lp-dots [aria-selected="true"]').getAttribute('aria-label'); if (sel !== 'لست مجرد اسم في شجرة') throw new Error('arrow did not move: ' + sel);
    await x.p.locator('.lp-dots button').nth(3).click(); await x.wait(500); await x.shot(1);
    if (/شجرتك[^ي]/.test(await x.text())) throw new Error('«شجرتك» alone on the public page');
    await x.absent(/مجان|دقائق/, 'no time or free-of-charge promise');
  });
  await scenario('P reduced motion: no autoplay', async x => { await x.wait(6800); const sel = await x.p.locator('.lp-dots [aria-selected="true"]').getAttribute('aria-label'); if (sel !== 'شجرة عائلتك... وعالم أقاربك') throw new Error('moved under reduced motion'); }, { reduced: true });
  await scenario('P keyboard: arrows move the carousel, focus visible', async x => {
    await x.p.getByRole('button', { name: 'البطاقة التالية' }).focus(); await x.p.keyboard.press('Enter'); await x.wait(500);
    await x.p.locator('.lp-car').press('ArrowLeft'); await x.wait(500);
    const sel = await x.p.locator('.lp-dots [aria-selected="true"]').getAttribute('aria-label'); if (sel !== 'مجتمع عائلي ينبض بالحياة') throw new Error('keyboard: ' + sel);
  });
  await scenario('A full: public → tree import → customize → publish → invite', async x => {
    await toImport(x);
    await x.click(/الوادي\.ged/, 1300); await x.expect(/الملف سليم/); await x.click(/التالي: أين أنت/);
    await x.expect(/أين أنت في شجرة العائلة/); await x.click(/نعم، هذا أنا/);
    await x.expect(/راجع واعتمد/); await x.expect(/١٬٢٦٤ صفًا|1,264|١٢٦٤/, 'all rows, no cap'); await x.click(/الصفحة التالية/); await x.expect(/صفحة ٢ من/);
    await x.fill(/ابحث في الأسماء/, 'مستبعد'); await x.expect(/^(?!.*صفحة ٢).*مستبعد/);
    await x.click(/اعتمد الاستيراد/, 1600); await x.expect(/انتقلت شجرة عائلة الوادي/); await x.expect(/١٬١٢٠|١١٢٠/, 'real added count'); await x.shot('import');
    await x.click(/التالي: خصص تطبيق العائلة/); await x.expect(/تطبيق عائلتكم أصبح جاهزًا للمعاينة!/); await x.expect(/اختر عنوان تطبيق عائلتكم بعناية/);
    await x.click(/^انشر التطبيق$/); await x.os('انشر', 900); await x.expect(/مبروك! أصبح لعائلتكم تطبيقها الخاص/); await x.absent(/فريق قُربى/, 'no «team activates»');
    await x.click(/ادعُ أفراد العائلة/); if (!/أبشركم، أصبح لعائلتنا تطبيق خاص/.test(await x.p.locator('.dev-screen textarea').first().inputValue())) throw new Error('invite text');
    await x.click(/شارك عبر واتساب/); await x.expect(/فُتحت المشاركة\. لا نعرف إن أُرسلت/); await x.shot('invite');
    await x.click(/أنت تجمع عائلتكم/); await x.expect(/فتحت المشاركة، ولم ينضم أحد بعد/, 'opening share is not «joined»');
  });
  await scenario('A entry tree (H): manual start, real counts, invite first', async x => {
    await x.click(/^استورد أو أنشئ شجرة عائلتك$/); await x.expect(/شجرة عائلتك/); await x.absent(/جهّز شجرة العائلة.*خصص تطبيق/, 'no app stepper for the tree intent');
    await x.click(/^ابحث عن عائلتك$/, 1000); await x.click(/التالي: جهّز شجرة العائلة/); await x.click(/ابدأ بنفسك/); await x.click(/البريد الإلكتروني/);
    await x.fill('اسم جدك', 'ناصر'); await x.click(/أنشئ الشجرة/); await x.expect(/بدأت شجرة عائلة الوادي/); await x.expect(/٣ أُضيفوا|٣\s*أُضيفوا/);
    await x.expect(/ادعُ أقاربك/); await x.expect(/أنشئ تطبيق عائلتكم/);
  });
  await scenario('A entry join: existing family, member gets no admin rights', async x => {
    await x.sel('نتيجة البحث عن العائلة', 'one'); await x.sel('دورك في العائلة الموجودة', 'member');
    await x.click(/^ابحث عن عائلتك وانضم إليها$/); await x.click(/^ابحث عن عائلتك$/, 1000); await x.expect(/وجدنا عائلتك/); await x.absent(/فيصل|عبدالرحمن بن/, 'no member names in results');
    await x.click(/عائلة الوادي/); await x.fill('اسمك الأول', 'تركي'); await x.fill('اسم والدك', 'خالد'); await x.click(/^تحقق$/, 1200);
    await x.expect(/الانضمام لا يمنح صلاحية الإدارة/);
  });
  await scenario('A existing family, moderator → customize', async x => { await x.sel('نتيجة البحث عن العائلة', 'multi'); await x.click(/أنشئ تطبيق عائلتكم الآن/); await x.click(/^ابحث عن عائلتك$/, 1000); await x.expect(/أكثر من عائلة/); await x.click(/الرياض/); await x.fill('اسمك الأول', 'عبدالرحمن'); await x.fill('اسم والدك', 'سليمان'); await x.click(/^تحقق$/, 1200); await x.click(/خصص تطبيق العائلة/); await x.expect(/جاهزًا للمعاينة/); });
  await scenario('A search error → retry', async x => { await x.sel('نتيجة البحث عن العائلة', 'error'); await x.click(/أنشئ تطبيق عائلتكم الآن/); await x.click(/^ابحث عن عائلتك$/, 1000); await x.expect(/تعذّر البحث الآن/); await x.click(/أعد المحاولة/, 1000); await x.expect(/لم نجد عائلة/); });
  await scenario('A encoding + draft resume + discard confirm + back keeps intent', async x => {
    await x.sel('ترميز ملف GEDCOM', 'bad'); await toImport(x); await x.click(/الوادي\.ged/, 1300); await x.expect(/هل تظهر الأسماء صحيحة/);
    await x.click(/لا، الأسماء غير مقروءة/); await x.expect(/سليمان بن ناصر/); await x.click(/نعم، الأسماء صحيحة الآن/); await x.click(/التالي: أين أنت/);
    await x.click(/لست في الملف، لكن قريبي فيه/); await x.click(/سليمان بن ناصر/);
    await x.click(/احفظ مسودة وأكمل لاحقًا/); await x.expect(/حُفظت مسودة الاستيراد/); await x.expect(/١٤ يومًا/);
    await x.p.reload(); await x.wait(800); await x.expect(/حُفظت مسودة الاستيراد/, 'resume after reload');
    await x.click(/احذف المسودة/); await x.os('رجوع'); await x.expect(/حُفظت مسودة/); await x.click(/احذف المسودة/); await x.os('احذف'); await x.expect(/انقل شجرة عائلتك/);
    await x.click(/^رجوع$/); await x.expect(/جهّز شجرة العائلة/);
  });
  await scenario('A anchor ambiguous names', async x => { await x.chk(/أسماء متشابهة/); await toImport(x); await x.click(/الوادي\.ged/, 1300); await x.click(/التالي: أين أنت/); await x.expect(/أكثر من شخص بهذا الاسم/); await x.click(/مواليد ١٤٠٢/); await x.expect(/راجع واعتمد/); });
  await scenario('A photo is help, not an import', async x => { await x.click(/أنشئ تطبيق عائلتكم الآن/); await x.click(/^ابحث عن عائلتك$/, 1000); await x.click(/التالي: جهّز شجرة العائلة/); await x.click(/صورة لشجرة العائلة/); await x.click(/Google/); await x.click(/شجرة الوادي\.jpg/); await x.expect(/قيد المعالجة/); await x.expect(/لم يُضف أحد/); await x.absent(/مبروك|تمت/); });
  await scenario('A publish pending ≠ success; error keeps nothing', async x => {
    await x.sel('نتيجة النشر', 'error'); await x.start('B'); await x.click(/أنشئ تطبيق عائلتكم/); await x.click(/^انشر التطبيق$/); await x.os('انشر'); await x.expect(/تعذّر النشر الآن، ولم يتغير شيء/);
    await x.sel('نتيجة النشر', 'pending'); await x.click(/^انشر التطبيق$/); await x.os('انشر'); await x.expect(/طلب النشر قيد المعالجة/); await x.absent(/مبروك/);
    await x.click(/تحقق من الحالة/, 1300); await x.expect(/مبروك/);
  });
  await scenario('A wizard validation: name, taken address, contrast, entitlement', async x => {
    await x.start('B'); await x.click(/أنشئ تطبيق عائلتكم/);
    await x.fill('عنوان التطبيق', 'alrashid'); await x.expect(/العنوان محجوز/); await x.fill('اسم التطبيق', ''); await x.expect(/اكتب اسم التطبيق/);
    if (await x.p.getByRole('button', { name: /^انشر التطبيق$/ }).isEnabled()) throw new Error('publish enabled with problems');
    await x.fill('اسم التطبيق', 'تطبيق عائلة الوادي'); await x.fill('عنوان التطبيق', 'alwadi'); await x.sel('حالة الاشتراك', 'expired'); await x.wait(200); await x.expect(/اشتراك العائلة لا يسمح بالنشر/);
  });

  // ---- The invitee
  await scenario('C android family link: value first → install → push → verify → welcome', async x => {
    await x.start('C'); await x.expect(/السلام عليكم ورحمة الله وبركاته/);
    await x.p.locator('.wa-link').click(); await x.wait(500); await x.expect(/أقرب إليك من أي وقت/); await x.expect(/٨٦ عضوًا من عائلتك انضموا بالفعل/); await x.shot('wa');
    await x.absent(/فتحته في/, 'no fake confirm button');
    await x.p.locator('.sim-menu').click(); await x.p.locator('.sim-item').click(); await x.wait(500);
    await x.click(/ثبّت تطبيق عائلتك وانضم إليهم/); await x.os('تثبيت'); await x.p.locator('.hs-tile').last().click(); await x.wait(1800);
    await x.expect(/لا تفوّتك أخبار من تحب/); await x.expect(/لديك إشعار جديد/); await x.expect(/اختارت عائلتك تفعيل الإشعارات/); await x.absent(/فور حدوثها/);
    await allow(x); await x.expect(/لنتعرف عليك/); await x.absent(/اسم العائلة/, 'no family field');
    await verifyPublic(x); await x.expect(/وجدنا مكانًا مطابقًا لاسمك/); await answer(x); await x.expect(/احفظ حسابك لتعود إليه/); await save(x);
    await x.expect(/حيّاك الله يا فيصل/); await x.expect(/أصبحت الآن أقرب إلى أهلك وأقاربك/); await x.expect(/إشعارات العائلة مفعّلة/); await x.shot('welcome');
    await x.click(/تصفح أقاربك/, 1200); await x.expect(/اكتمال بياناتك/, 'ring on the tree');
  });
  await scenario('C social proof by community', async x => { for (const [v, re] of [['large', /٢٤٨ فردًا في شجرة عائلتك/], ['new', /كن من أوائل المنضمين/]]) { await x.sel('مجتمع العائلة', v); await x.start('C'); await x.p.locator('.wa-link').click(); await x.wait(400); await x.expect(re); } });
  await scenario('C similar names → grandfather; wrong answers → no enumeration, locked', async x => {
    await x.chk(/أسماء متشابهة/); await x.start('C'); await toPush(x); await allow(x); await verifyPublic(x); await x.expect(/بقي اسم جدك/); await x.fill('اسم جدك', 'سليمان'); await x.click(/^متابعة$/);
    await answer(x, 'نورة'); await x.expect(/بقيت محاولتان/); await answer(x, 'هيا'); await x.expect(/بقيت محاولة واحدة/); await answer(x, 'سارة'); await x.expect(/تعذّر التأكد من هويتك الآن/);
  });
  await scenario('C iphone personal invite + not mine', async x => {
    await x.sel('الجهاز', 'iphone'); await x.sel('نوع الدعوة', 'personal'); await x.start('C'); await x.expect(/هلا فيصل، حياك الله/);
    await toPush(x, 'iphone'); await allow(x); await x.expect(/دعوتك تحدد مكانك في الشجرة/); await x.click(/هذه الدعوة ليست لي/); await x.expect(/شكرًا لإبلاغنا/);
  });
  await scenario('C iphone lost context validates the link', async x => {
    await x.sel('الجهاز', 'iphone'); await x.chk(/ضياع سياق/); await x.start('C'); await toPush(x, 'iphone'); await x.expect(/لم يبقَ سوى إكمال دعوتك/);
    await x.fill(/الصق رابط الدعوة/, 'مرحبا'); await x.click(/^متابعة$/); await x.expect(/هذا ليس رابط دعوة/);
    await x.fill(/الصق رابط الدعوة/, 'https://alwadi.qorbaa.com/f/alwadi'); await x.click(/^متابعة$/); await x.expect(/لا تفوّتك أخبار من تحب/);
  });
  await scenario('C iOS 15: install works, push is a documented exception', async x => { await x.sel('الجهاز', 'iphone_old'); await x.start('C'); await toPush(x, 'iphone'); await x.expect(/الإشعارات غير مدعومة على جهازك/); await x.click(/^متابعة$/); await x.expect(/لنتعرف عليك/); });
  await scenario('C desktop browser', async x => { await x.sel('الجهاز', 'desktop'); await x.sel('فتح الرابط من', 'browser'); await x.start('C'); await x.p.locator('.wa-link').click(); await x.wait(400); await x.click(/^تابع في المتصفح$/); await allow(x); await x.expect(/لنتعرف عليك/); });
  await scenario('C deny mandatory → real general Qorbaa', async x => { await x.start('C'); await toPush(x); await x.click(/فعّل الإشعارات/); await x.os('عدم السماح'); await x.expect(/لم يتم تفعيل إشعارات العائلة/); await x.click(/لدي عائق/); await x.expect(/لا يمنح استثناءً تلقائيًا/); await x.click(/^تابع عبر قربى العام$/, 1200); const host = await x.p.locator('.dev-chrome').innerText(); if (!/^\W*qorbaa\.com/.test(host.replace(/\s/g, ''))) throw new Error('not on general Qorbaa: ' + host); });
  await scenario('C deny optional → continue', async x => { await x.sel('سياسة العائلة', 'optional'); await x.start('C'); await toPush(x); await x.click(/فعّل الإشعارات/); await x.os('عدم السماح'); await x.click(/تابع دون إشعارات/); await x.expect(/لنتعرف عليك/); });
  await scenario('C provider failure → bounded retry → exception', async x => { await x.chk(/تعطل مؤقت/); await x.start('C'); await toPush(x); await allow(x); await x.expect(/تعذّر تفعيل الإشعارات/); await x.click(/أعد المحاولة/, 1100); await x.click(/أعد المحاولة/, 1100); await x.click(/تابع الآن/); await verifyPublic(x); await answer(x); await save(x); await x.expect(/استثناء موثّق/); });
  for (const [v, re] of [['pending', /علاقتك بالعائلة تحت التأكيد/], ['nonlineage', /أهلًا بك بين أقاربك/], ['unmatched', /رحلتك مع قُربى تبدأ هنا/], ['multi', /اختر تطبيقك الأساسي/]])
    await scenario('C outcome ' + v, async x => { await x.sel('نتيجة التحقق', v); await x.start('C'); await toPush(x); await allow(x); await verifyPublic(x); if (v !== 'unmatched') await answer(x); await save(x); await x.expect(re); await x.absent(/فخذ/); if (v === 'multi') { await x.radio(/الراشد/); await x.click(/اعتمد اختياري/); await x.expect(/حيّاك الله يا فيصل/); } if (v === 'nonlineage') await x.expect(/كن صاحب المبادرة في عائلتك/); });
  await scenario('C invite expired / used', async x => { await x.sel('حالة الدعوة', 'expired'); await x.start('C'); await x.p.locator('.wa-link').click(); await x.wait(400); await x.expect(/انتهت صلاحية هذه الدعوة/); await x.sel('حالة الدعوة', 'used'); await x.start('C'); await x.p.locator('.wa-link').click(); await x.wait(400); await x.expect(/استُعملت هذه الدعوة/); await x.click(/ادخل بحسابك/); await x.expect(/لك حساب في قُربى/); });
  await scenario('C suspended app', async x => { await x.sel('حالة الاشتراك', 'suspended'); await x.start('C'); await x.p.locator('.wa-link').click(); await x.wait(400); await x.expect(/متوقف حاليًا/); await x.click(/تابع عبر قربى العام/, 1000); });
  await scenario('C install cancel, offline, resume after reload', async x => {
    await x.start('C'); await x.p.locator('.wa-link').click(); await x.wait(400); await x.p.locator('.sim-menu').click(); await x.p.locator('.sim-item').click(); await x.wait(400);
    await x.click(/ثبّت تطبيق عائلتك/); await x.os('إلغاء'); await x.expect(/لم يُثبّت التطبيق/);
    await x.click(/ثبّت تطبيق عائلتك/); await x.os('تثبيت'); await x.p.locator('.hs-tile').last().click(); await x.wait(1800); await allow(x); await x.expect(/لنتعرف عليك/);
    await x.p.reload(); await x.wait(800); await x.expect(/لنتعرف عليك/, 'resumed at verification');
    await x.chk(/بلا اتصال/); await x.wait(300); await x.expect(/أنت دون اتصال/); await x.click(/أعد المحاولة/); await x.expect(/لنتعرف عليك/);
  });
  await scenario('D existing member keeps the account', async x => { await x.start('D'); await toPush(x); await allow(x); await x.expect(/لك حساب في قُربى/); await x.click(/المتابعة بحسابي في قُربى/, 2300); await x.expect(/حيّاك الله يا تركي/); await x.expect(/حسابك وبياناتك وعلاقاتك كما هي/); });

  // ---- Moderator, console
  await scenario('B existing moderator → publish → invite', async x => { await x.start('B'); await x.wait(600); await x.shot(1); await x.click(/أنشئ تطبيق عائلتكم/); await x.expect(/جاهزًا للمعاينة/); await x.click(/^انشر التطبيق$/); await x.os('انشر'); await x.expect(/مبروك/); await x.click(/ادعُ أفراد العائلة/); await x.expect(/رابط واحد للعائلة/); });
  await scenario('F console: metrics first, announcement preview+confirm, rollback/revoke confirm, address lock', async x => {
    await x.start('F'); await x.expect(/٢٤٨ في شجرة العائلة/); await x.expect(/ادعُ المزيد من الأقارب/); await x.expect(/ساهم في جمع المزيد من أفراد العائلة/); await x.shot(1);
    await x.click('الإعلانات'); await x.fill(/إعلان للعائلة/, 'لقاء العائلة الجمعة'); await x.click(/عاين الإعلان/); await x.expect(/سياسة التوقيت/); await x.absent(/أُرسل الإعلان/);
    await x.click(/تأكيد الإرسال/); await x.expect(/أُرسل الإعلان/); await x.click(/إعلان جديد/); await x.fill(/إعلان للعائلة/, 'إعلان ثانٍ'); await x.click(/عاين الإعلان/); await x.click(/تأكيد الإرسال/); await x.expect(/إعلان ثانٍ/, 'no daily limit');
    await x.click('الهوية'); await x.click(/عدّل الهوية/); await x.p.locator('details.r1-adv summary').click(); await x.p.locator('.palettes button').nth(1).click(); await x.click(/انشر التعديلات/); await x.os('انشر التعديلات');
    await x.click('الإعدادات'); await x.expect(/النسخة 2 · المنشورة/); await x.click(/ارجع إليها/); await x.os('رجوع'); await x.expect(/النسخة 2 · المنشورة/); await x.click(/ارجع إليها/); await x.os('ارجع إليها'); await x.expect(/النسخة 3 · المنشورة/);
    await x.click(/أبطل الرابط الحالي/); await x.os('أبطله');
    await x.absent(/٧ أيام|٢١ يومًا/, 'no unapproved durations'); await x.expect(/يمكن تغييره ما دام لم يثبّت أحد/);
    await x.sel('تثبيت التطبيق لدى الأعضاء', 'unknown'); await x.wait(200); await x.expect(/لا نستطيع التأكد الآن/);
    await x.click('الأقسام والإشعارات'); await x.expect(/أقل من ٥/); await x.absent(/أحد الأعضاء:/, 'no individual reasons');
    await x.p.locator('.dev-screen').getByLabel('الألعاب والتحديات').uncheck();
    await x.click(/افتح التطبيق كما يراه الأعضاء/, 1200);
    const g = x.p.locator('.dev-screen .bottom-nav a[href="/games"]'); if ((await g.count()) && (await g.isVisible())) throw new Error('games still visible in nav');
  });
  await scenario('F address locked after install (read-only with reason)', async x => { await x.sel('تثبيت التطبيق لدى الأعضاء', 'installed'); await x.start('F'); await x.click('الهوية'); await x.click(/عدّل الهوية/); const ro = await x.p.locator('.dev-screen .slug input').getAttribute('readonly'); if (ro === null) throw new Error('slug editable after install'); await x.expect(/ثبّت أفراد من العائلة التطبيق/); });
  await scenario('F grace / expired / suspended + reactivation', async x => { await x.sel('حالة الاشتراك', 'grace'); await x.start('F'); await x.expect(/فترة السماح التي تحددها قُربى مركزيًا/); await x.sel('حالة الاشتراك', 'suspended'); await x.wait(200); await x.expect(/أُوقف التطبيق وإشعاراته/); await x.click('الإعدادات'); await x.click(/اطلب إعادة التفعيل/); await x.expect(/مفعّل/); });

  // ---- Relatives, completion, setup
  await scenario('G add mother from father\'s wives → review → saved → delta → invite', async x => {
    await x.start('G'); const before = await x.p.locator('.rel-head .ring').getAttribute('aria-label');
    await x.click(/أضف أمك/); await x.radio(/لطيفة بنت سعد/); await x.click(/متابعة الإضافة/); await x.expect(/راجع الصلة قبل الحفظ/); await x.expect(/لم يُحفظ شيء بعد/);
    await x.click(/أكّد الإضافة/); await x.expect(/تمت الإضافة/); await x.expect(/في اكتمال بياناتك/); await x.expect(/والآن، قرّبه إليك/); await x.click(/^ادعه$/); await x.expect(/فُتحت المشاركة\. لا نعرف إن أُرسلت/);
    await x.click(/^أقاربك$/); const after = await x.p.locator('.rel-head .ring').getAttribute('aria-label'); if (before === after) throw new Error('no real delta: ' + after);
  });
  await scenario('G sister: parent has no default; ambiguous → defer → requests', async x => {
    await x.sel('نتيجة المطابقة', 'ambiguous'); await x.start('G'); await x.click(/^أضف قريبًا$/); await x.click(/^أخت$/);
    const checked = await x.p.locator('.dev-screen input[name="parent"]:checked').count(); if (checked) throw new Error('parent has a default');
    await x.radio(/من أبي فقط/); await x.fill('الاسم الأول', 'نورة'); await x.expect(/من عائلة الوادي/); await x.click(/متابعة الإضافة/);
    await x.click(/لا أعرف، أجّل المطابقة/); await x.expect(/يحتاج استكمال المطابقة/); await x.absent(/قرّبه إليك/);
    await x.click(/عرض طلباتي/); await x.expect(/نورة/);
  });
  await scenario('G duplicate / pending / rejected / deceased', async x => {
    await x.sel('نتيجة المطابقة', 'duplicate'); await x.start('G'); await x.click(/^أضف قريبًا$/); await x.click(/^أخ$/); await x.radio(/من أبي وأمي/); await x.fill('الاسم الأول', 'خالد'); await x.click(/متابعة الإضافة/); await x.click(/^حسنًا$/); await x.expect(/مسجّل من قبل، لم يُضف شيء/);
    await x.sel('نتيجة المطابقة', 'new'); await x.sel('قرار الحوكمة', 'pending'); await x.click(/أضف قريبًا آخر/); await x.click(/^زوجة$/); await x.fill('الاسم', 'سارة'); await x.fill('اسم العائلة', 'الراشد'); await x.click(/متابعة الإضافة/); await x.click(/أكّد الإضافة/); await x.expect(/أُرسلت للمراجعة/); await x.absent(/قرّبه إليك/);
    await x.sel('قرار الحوكمة', 'saved'); await x.click(/أضف قريبًا آخر/); await x.click(/^ابن$/); await x.radio(/لا أعرف/); await x.fill('الاسم الأول', 'محمد'); await x.radio(/متوفى/); await x.click(/متابعة الإضافة/); await x.click(/أكّد الإضافة/); await x.expect(/تمت الإضافة/); await x.absent(/قرّبه إليك/, 'no invite for the deceased');
  });
  await scenario('G bulk: per-row results, idempotent retry', async x => {
    await x.start('G'); await x.click(/أضف عدة أبناء/);
    const sels = x.p.locator('.dev-screen .bulk-row select'); const n = await sels.count(); for (let i = 0; i < n; i++) await sels.nth(i).selectOption({ index: 1 });
    await x.click(/راجع الصلة قبل الحفظ/); await x.click(/أكّد الإضافة/);
    for (const re of [/تمت الإضافة/, /أُرسلت للمراجعة/, /يحتاج استكمال المطابقة/, /معلّق: يعتمد/]) await x.expect(re);
    await x.click(/أعد محاولة الصفوف/); await x.expect(/لم يتكرر أي صف محفوظ/); await x.expect(/معلّق/);
    await x.click(/اختر السجل الصحيح/); await x.click(/أعد محاولة الصفوف/); await x.expect(/حُفظ ١ صف/); await x.absent(/معلّق/);
  });
  await scenario('I completion: category confirm, not-applicable, close/reopen, join ratio separate', async x => {
    await x.start('I'); await x.expect(/أصبحت أقرب إلى عائلتك/); await x.expect(/هذا المؤشر خاص بك/); await x.expect(/نقترح الآن/);
    const pct = async () => x.p.locator('.cmp-head .ring').getAttribute('aria-label');
    const a = await pct(); await x.p.locator('.cmp-q').filter({ hasText: 'إخوتك' }).getByRole('button', { name: 'نعم، جميعهم مسجلون' }).click(); await x.wait(200); const b = await pct(); if (a === b) throw new Error('no change after confirm');
    await x.p.locator('.cmp-q').filter({ hasText: 'خالاتك' }).getByRole('button', { name: 'ليس لدي' }).click(); await x.wait(200);
    await x.p.locator('.cmp-list > li').filter({ hasText: 'رقم الجوال' }).getByRole('button', { name: 'انتهيت منها' }).click(); await x.expect(/تذكيرات أغلقتها/);
    await x.p.locator('details.r1-adv').filter({ hasText: 'تذكيرات أغلقتها' }).locator('summary').click(); await x.click(/إعادة فتح/);
    await x.expect(/أقاربك ليسوا مجرد أسماء/); await x.absent(/ترتيب|الأول بين/, 'no ranking');
    await x.click(/ادعُ أقاربك الآن/); await x.expect(/رحمه الله/); await x.click(/^ادعُ$/); await x.expect(/فُتحت المشاركة/);
  });
  await scenario('I completion reaches the positive message', async x => {
    await x.start('I');
    for (let i = 0; i < 14; i++) { const btn = x.p.locator('.cmp-list > li').first().getByRole('button', { name: 'انتهيت منها' }); if (!(await btn.count())) break; await btn.click(); await x.wait(120); }
    await x.expect(/لا تذكيرات متبقية/); const l = await x.p.locator('.cmp-head .ring').getAttribute('aria-label'); if (/٪/.test(l)) throw new Error('percentage shown with no reminders');
  });
  await scenario('J setup from real state', async x => { await x.start('J'); await x.expect(/أنت تجمع عائلتكم/); await x.expect(/لم تبدأ/); await x.fill(/نبذة عن العائلة/, 'عائلة من القصيم'); await x.click(/^احفظ$/); await x.expect(/مكتوب/); await x.click(/^ادعُ$/); await x.expect(/ادعُ أفراد العائلة/); });

  // ---- Layouts
  await scenario('phone 390 light: public + panel drawer', async x => { await x.shot(1); await x.p.locator('.pp-toggle').click(); await x.wait(400); await x.shot(2); }, { viewport: { width: 390, height: 844 } });
  await scenario('phone 320 dark: public, no horizontal scroll', async x => { const w = await x.p.evaluate(() => document.documentElement.scrollWidth); if (w > 321) throw new Error('horizontal scroll: ' + w); await x.shot(1); await x.p.locator('.lp-entries').scrollIntoViewIfNeeded(); await x.shot(2); }, { viewport: { width: 320, height: 700 }, dark: true });
  await scenario('phone 430 dark: invitee welcome', async x => { await x.p.locator('.pp-toggle').click(); await x.start('C'); await x.p.locator('.pp-toggle').click(); await toPush(x); await allow(x); await verifyPublic(x); await answer(x); await save(x); await x.expect(/حيّاك الله يا فيصل/); await x.shot(1); }, { viewport: { width: 430, height: 932 }, dark: true });
  await scenario('desktop: console', async x => { await x.sel('الجهاز', 'desktop'); await x.start('F'); await x.shot(1); });

  let fail = 0;
  for (const r of results) { if (r[0] === 'FAIL') fail++; console.log(r[0], '·', r[1], r[2] ? '· ' + r[2] : ''); }
  console.log(`${results.length - fail}/${results.length} passed`);
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
