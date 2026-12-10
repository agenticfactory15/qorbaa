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
    click: async (t, w = 700) => { await S.getByRole('button', { name: t }).or(S.getByRole('link', { name: t })).or(S.getByRole('tab', { name: t })).or(S.getByRole('radio', { name: t })).first().click(); await p.waitForTimeout(w); },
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
  catch (e) { await x.shot('fail').catch(() => {}); results.push(["FAIL", name, e.message.split("\n").slice(0,4).join(" ")]); }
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
    const sel = await x.p.locator('.lp-dots [aria-selected="true"]').getAttribute('aria-label'); if (sel !== 'اعرف صلتك بكل قريب') throw new Error('arrow did not move: ' + sel);
    await x.p.locator('.lp-dots button').nth(3).click(); await x.wait(500); await x.shot(1);
    if (/شجرتك[^ي]/.test(await x.text())) throw new Error('«شجرتك» alone on the public page');
    await x.absent(/مجان|دقائق/, 'no time or free-of-charge promise');
  });
  await scenario('P reduced motion: no autoplay', async x => { await x.wait(6800); const sel = await x.p.locator('.lp-dots [aria-selected="true"]').getAttribute('aria-label'); if (sel !== 'شجرة عائلتك... وعالم أقاربك') throw new Error('moved under reduced motion'); }, { reduced: true });
  await scenario('P keyboard: arrows move the carousel, focus visible', async x => {
    await x.p.getByRole('button', { name: 'البطاقة التالية' }).focus(); await x.p.keyboard.press('Enter'); await x.wait(500);
    await x.p.locator('.lp-car').press('ArrowLeft'); await x.wait(500);
    const sel = await x.p.locator('.lp-dots [aria-selected="true"]').getAttribute('aria-label'); if (sel !== 'لست مجرد اسم في شجرة') throw new Error('keyboard: ' + sel);
  });
  await scenario('A full: public → tree import → customize → publish → invite', async x => {
    await toImport(x);
    await x.click(/الوادي\.ged/, 1300); await x.expect(/الملف سليم/); await x.click(/التالي: أين أنت/);
    await x.expect(/أين أنت في شجرة العائلة/); await x.click(/نعم، هذا أنا/);
    await x.expect(/راجع واعتمد/); await x.expect(/١٬٢٦٤ اسمًا في الملف/, 'summary first'); await x.expect(/تحتاج ٢٦ حالة قرارك فقط/); await x.absent(/الصفحة التالية/, 'paging is not the experience');
    await x.click(/^١٬٢٦٤ جميع الأسماء$/); await x.fill(/ابحث في هذه الفئة/, 'فيصل بن'); await x.expect(/فيصل بن/);
    await x.click(/^١٬١١٠ جاهزون للإضافة$/); await x.expect(/لا تحتاج مراجعتك/); await x.shot('cats');
    await x.click(/اعتمد الاستيراد/, 1600); await x.expect(/انتقلت شجرة عائلة الوادي/); await x.expect(/١٬١١٠/, 'real added count'); await x.expect(/٢٦\s*أُجّلوا/, 'undecided are deferred'); await x.shot('import');
    await x.click(/التالي: تطبيق العائلة/); await x.expect(/كيف تريد أن يجتمع أفراد عائلتكم/); await x.expect(/اكتفِ بقُربى العام الآن/, 'the app is optional');
    await x.click(/خصص تطبيق العائلة المستقل/); await x.expect(/تطبيق عائلتكم أصبح جاهزًا للمعاينة!/); await x.expect(/يمكنك اعتماده كما هو، أو تخصيصه/); await x.expect(/اختر عنوان تطبيق عائلتكم بعناية/);
    await x.click(/^انشر التطبيق$/); await x.os('انشر', 900); await x.expect(/مبروك! أصبح لعائلتكم تطبيقها الخاص/); await x.absent(/فريق قُربى/, 'no «team activates»'); await x.absent(/الاشتراك|تجريبي/, 'no subscription in the founding journey');
    await x.click(/التالي: ادعُ أفراد العائلة/); if (!/أبشركم، أصبح لعائلتنا تطبيق خاص/.test(await x.p.locator('.dev-screen textarea').first().inputValue())) throw new Error('invite text');
    await x.click(/شارك عبر واتساب/); await x.expect(/فُتحت المشاركة\. لا نعرف إن أُرسلت/); await x.shot('invite');
    await x.click(/أنت تجمع عائلتكم/); await x.expect(/فتحت المشاركة، ولم ينضم أحد بعد/, 'opening share is not «joined»'); await x.expect(/تنظيم حوكمة العائلة/);
    await x.click(/^ادخل إلى تطبيق عائلتكم$/, 1200); await x.expect(/إدارة التطبيق/, 'admin reaches the console from inside the app'); await x.click(/^إدارة التطبيق$/); await x.expect(/نظرة عامة/);
  });
  await scenario('A entry tree (H): manual start, real counts, invite first', async x => {
    await x.click(/^استورد أو أنشئ شجرة عائلتك$/); await x.expect(/شجرة عائلتك/); await x.absent(/جهّز شجرة العائلة.*خصص تطبيق/, 'no app stepper for the tree intent');
    await x.click(/^ابحث عن عائلتك$/, 1000); await x.click(/التالي: جهّز شجرة العائلة/); await x.click(/ابدأ بنفسك/); await x.click(/البريد الإلكتروني/);
    await x.fill('اسم جدك', 'ناصر'); await x.click(/أنشئ الشجرة/); await x.expect(/بدأت شجرة عائلة الوادي/); await x.expect(/٣ أُضيفوا|٣\s*أُضيفوا/);
    await x.expect(/ادعُ عائلتك برابط واحد/); await x.expect(/دعوات شخصية لأقارب محددين/); await x.expect(/أنشئ تطبيق عائلتكم/); await x.absent(/تراجع عن هذا الاستيراد/, 'manual start has no import undo');
  });
  await scenario('A entry join: existing family, member gets no admin rights', async x => {
    await x.sel('نتيجة البحث عن العائلة', 'one'); await x.sel('دورك في العائلة الموجودة', 'member');
    await x.click(/^ابحث عن عائلتك وانضم إليها$/); await x.click(/^ابحث عن عائلتك$/, 1000); await x.expect(/وجدنا عائلتك/); await x.absent(/فيصل|عبدالرحمن بن/, 'no member names in results');
    await x.click(/عائلة الوادي/); await x.fill('اسمك الأول', 'تركي'); await x.fill('اسم والدك', 'خالد'); await x.click(/^تحقق$/, 1200);
    await x.expect(/الانضمام لا يمنح صلاحية الإدارة/);
  });
  await scenario('A existing family, moderator → customize', async x => { await x.sel('نتيجة البحث عن العائلة', 'multi'); await x.click(/أنشئ تطبيق عائلتكم الآن/); await x.click(/^ابحث عن عائلتك$/, 1000); await x.expect(/أكثر من عائلة/); await x.click(/الرياض/); await x.fill('اسمك الأول', 'عبدالرحمن'); await x.fill('اسم والدك', 'سليمان'); await x.click(/^تحقق$/, 1200); await x.expect(/عائلة الوادي \(الرياض\)/, 'the chosen family is kept'); await x.click(/التالي: تطبيق العائلة/); await x.click(/خصص تطبيق العائلة المستقل/); await x.expect(/جاهزًا للمعاينة/); });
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
    await x.p.locator('.wa-link').click(); await x.wait(500); await x.expect(/أقرب إليك من أي وقت/); await x.expect(/٢٤٨ فردًا من عائلتك في شجرتها/); await x.absent(/انضموا/, 'no joined count for the invitee'); await x.expect(/اكتشف صلة القرابة بينكم/); await x.expect(/شارك في التحديات والألعاب/); await x.shot('wa');
    await x.absent(/فتحته في/, 'no fake confirm button');
    await x.p.locator('.sim-menu').click(); await x.p.locator('.sim-item').click(); await x.wait(500);
    await x.click(/ثبّت تطبيق عائلتك وانضم إليهم/); await x.os('تثبيت'); await x.p.locator('.hs-tile').last().click(); await x.wait(1800);
    await x.expect(/لا تفوّتك أخبار من تحب/); await x.expect(/لديك إشعار جديد/); await x.expect(/اختارت عائلتك تفعيل الإشعارات/); await x.absent(/فور حدوثها/);
    await allow(x); await x.expect(/لنتعرف عليك/); await x.absent(/اسم العائلة/, 'no family field');
    await verifyPublic(x); await x.expect(/وجدنا مكانًا مطابقًا لاسمك/); await answer(x); await x.expect(/احفظ حسابك لتعود إليه/); await save(x);
    await x.expect(/حيّاك الله يا فيصل/); await x.expect(/أصبحت الآن أقرب إلى أهلك وأقاربك/); await x.expect(/إشعارات العائلة مفعّلة/); await x.shot('welcome');
    await x.click(/تصفح أقاربي الآن/, 1200); await x.expect(/اكتمال بياناتك/, 'ring on relatives');
  });
  await scenario('C motivation: tree size when suitable, never joined counts', async x => { for (const [v, re] of [['large', /١٬٢٦٤ فردًا من عائلتك في شجرتها/], ['new', /ساهم في استكمال شجرة العائلة/]]) { await x.sel('مجتمع العائلة', v); await x.start('C'); await x.p.locator('.wa-link').click(); await x.wait(400); await x.expect(re); await x.absent(/انضموا|عضوًا/); } await x.absent(/فردًا من عائلتك/, 'small tree: no number'); });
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
  await scenario('C deny mandatory → real general Qorbaa', async x => { await x.start('C'); await toPush(x); await x.click(/فعّل الإشعارات/); await x.os('عدم السماح'); await x.expect(/لم يتم تفعيل إشعارات العائلة/); await x.click(/لدي عائق/); await x.expect(/لا يمنح استثناءً تلقائيًا/); await x.click(/^تابع عبر قربى العام$/, 1200); const host = await x.p.locator('.dev-chrome').innerText(); if (!/^\W*qorbaa\.com/.test(host.replace(/\s/g, ''))) throw new Error('not on general Qorbaa: ' + host); await x.expect(/محفوظ: دعوة إلى تطبيق عائلة الوادي/, 'invite context kept'); await x.expect(/أكمل التعرف على مكانك/); await x.click(/أكمل التعرف على مكانك/); await x.expect(/لنتعرف عليك/, 'verification is not bypassed'); });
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
    await x.start('F'); await x.expect(/٢٤٨ في شجرة العائلة/); await x.absent(/الاشتراك|تجريبي/, 'subscription not prominent'); await x.expect(/ادعُ المزيد من الأقارب/); await x.expect(/ساهم في جمع المزيد من أفراد العائلة/); await x.shot(1);
    await x.click('الإعلانات'); await x.fill(/إعلان للعائلة/, 'لقاء العائلة الجمعة'); await x.click(/عاين الإعلان/); await x.expect(/سياسة التوقيت/); await x.absent(/أُرسل الإعلان/);
    await x.click(/تأكيد الإرسال/); await x.expect(/أُرسل الإعلان/); await x.click(/إعلان جديد/); await x.fill(/إعلان للعائلة/, 'إعلان ثانٍ'); await x.click(/عاين الإعلان/); await x.click(/تأكيد الإرسال/); await x.expect(/إعلان ثانٍ/, 'no daily limit');
    await x.click('الهوية'); await x.click(/عدّل الهوية/); await x.p.locator('.themes button').nth(1).click(); await x.click(/انشر التعديلات/); await x.os('انشر التعديلات');
    await x.click('الإعدادات'); await x.expect(/النسخة 2 · المنشورة/); await x.click(/ارجع إليها/); await x.os('رجوع'); await x.expect(/النسخة 2 · المنشورة/); await x.click(/ارجع إليها/); await x.os('ارجع إليها'); await x.expect(/النسخة 3 · المنشورة/);
    await x.click(/أبطل الرابط الحالي/); await x.os('أبطله');
    await x.absent(/٧ أيام|٢١ يومًا/, 'no unapproved durations'); await x.expect(/يمكن تغييره ما دام لم يثبّت أحد/);
    await x.sel('تثبيت التطبيق لدى الأعضاء', 'unknown'); await x.wait(200); await x.expect(/لا نستطيع التأكد الآن/);
    await x.click('الأقسام والإشعارات'); await x.expect(/أقل من ٥/); await x.absent(/أحد الأعضاء:/, 'no individual reasons');
    await x.p.locator('.dev-screen').getByLabel('الألعاب والتحديات').uncheck();
    await x.click(/^ادخل إلى تطبيق عائلتكم$/, 1200);
    const g = x.p.locator('.dev-screen .bottom-nav a[href="/games"]'); if ((await g.count()) && (await g.isVisible())) throw new Error('games still visible in nav');
  });
  await scenario('F address locked after install (read-only with reason)', async x => { await x.sel('تثبيت التطبيق لدى الأعضاء', 'installed'); await x.start('F'); await x.click('الهوية'); await x.click(/عدّل الهوية/); const ro = await x.p.locator('.dev-screen .slug input').getAttribute('readonly'); if (ro === null) throw new Error('slug editable after install'); await x.expect(/ثبّت أفراد من العائلة التطبيق/); });
  await scenario('F grace / expired / suspended + reactivation', async x => { await x.sel('حالة الاشتراك', 'grace'); await x.start('F'); await x.absent(/فترة السماح/, 'grace is not in the overview'); await x.click('الإعدادات'); await x.p.locator('details.r1-adv').filter({ hasText: 'حالة التطبيق' }).locator('summary').click(); await x.expect(/فترة السماح التي تحددها قُربى مركزيًا/); await x.click('نظرة عامة'); await x.sel('حالة الاشتراك', 'suspended'); await x.wait(200); await x.expect(/أُوقف التطبيق وإشعاراته/); await x.click('الإعدادات'); await x.p.locator('details.r1-adv').filter({ hasText: 'حالة التطبيق' }).locator('summary').click(); await x.click(/اطلب إعادة التفعيل/); await x.expect(/مفعّل/); });

  // ---- Relatives, completion, setup
  await scenario('G add mother from father\'s wives → review → saved → delta → invite', async x => {
    await x.start('G'); const before = await x.p.locator('.rel-head .ring').getAttribute('aria-label');
    await x.click(/أضف أمك/); await x.radio(/لطيفة بنت سعد/); await x.click(/متابعة الإضافة/); await x.expect(/راجع الصلة قبل الحفظ/); await x.expect(/لم يُحفظ شيء بعد/);
    await x.click(/أكّد الإضافة/); await x.expect(/تمت الإضافة/); await x.expect(/في اكتمال بياناتك/); await x.expect(/والآن، ادعه لينضم/);
    await x.p.locator('.dev-screen textarea').fill('هلا أمي، هذه دعوتك'); await x.expect(/هلا أمي، هذه دعوتك/, 'editable text + preview'); await x.click(/شارك الدعوة عبر واتساب/); await x.expect(/فُتحت المشاركة\. لا نعرف إن أُرسلت/);
    await x.click(/^أقاربي$/); const after = await x.p.locator('.rel-head .ring').getAttribute('aria-label'); if (before === after) throw new Error('no real delta: ' + after);
  });
  await scenario('G sister: parent has no default; ambiguous → defer → requests', async x => {
    await x.sel('نتيجة المطابقة', 'ambiguous'); await x.start('G'); await x.click(/^أضف قريبًا$/); await x.click(/^أخت$/);
    const checked = await x.p.locator('.dev-screen input[name="parent"]:checked').count(); if (checked) throw new Error('parent has a default');
    await x.radio(/من أبي فقط/); await x.fill('الاسم الأول', 'نورة'); await x.expect(/من عائلة الوادي/); await x.click(/متابعة الإضافة/);
    await x.click(/لا أعرف، أجّل المطابقة/); await x.expect(/يحتاج استكمال المطابقة/); await x.absent(/ادعه لينضم/);
    await x.click(/عرض طلباتي/); await x.expect(/نورة/);
  });
  await scenario('G duplicate / pending / rejected / deceased', async x => {
    await x.sel('نتيجة المطابقة', 'duplicate'); await x.start('G'); await x.click(/^أضف قريبًا$/); await x.click(/^أخ$/); await x.radio(/من أبي وأمي/); await x.fill('الاسم الأول', 'خالد'); await x.click(/متابعة الإضافة/); await x.click(/^حسنًا$/); await x.expect(/مسجّل من قبل، لم يُضف شيء/);
    await x.sel('نتيجة المطابقة', 'new'); await x.sel('قرار الحوكمة', 'pending'); await x.click(/أضف قريبًا آخر/); await x.click(/^زوجة$/); await x.fill('الاسم', 'سارة'); await x.fill(/اسم عائلتها/, 'الراشد'); await x.click(/متابعة الإضافة/); await x.click(/أكّد الإضافة/); await x.expect(/أُرسلت للمراجعة/); await x.absent(/ادعه لينضم/);
    await x.sel('قرار الحوكمة', 'saved'); await x.click(/أضف قريبًا آخر/); await x.click(/^ابن$/); await x.radio(/لا أعرف/); await x.fill('الاسم الأول', 'محمد'); await x.radio(/متوفى/); await x.click(/متابعة الإضافة/); await x.click(/أكّد الإضافة/); await x.expect(/تمت الإضافة/); await x.absent(/ادعه لينضم/, 'no invite for the deceased'); await x.expect(/لا تُرسل دعوة لمتوفى/);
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
    await x.start('I'); await x.expect(/أصبحت أقرب إلى عائلتك/); await x.expect(/تذكير خاص بك/); await x.expect(/نقترح الآن/);
    const pct = async () => x.p.locator('.cmp-head .ring').getAttribute('aria-label');
    const a = await pct(); await x.p.locator('.cmp-q').filter({ hasText: 'إخوتك' }).getByRole('button', { name: 'نعم، جميعهم مسجلون' }).click(); await x.wait(200); const b = await pct(); if (a === b) throw new Error('no change after confirm');
    await x.p.locator('.cmp-q').filter({ hasText: 'خالاتك' }).getByRole('button', { name: 'ليس لدي' }).click(); await x.wait(200);
    await x.p.locator('.cmp-list > li').filter({ hasText: 'رقم الجوال' }).getByRole('button', { name: 'انتهيت منها' }).click(); await x.expect(/تذكيرات أغلقتها/);
    await x.p.locator('details.r1-adv').filter({ hasText: 'تذكيرات أغلقتها' }).locator('summary').click(); await x.click(/إعادة فتح/);
    await x.expect(/نسبة انضمام أقاربك/); await x.absent(/ترتيب|الأول بين/, 'no ranking');
    await x.click(/^ادعُهم$/); await x.expect(/رحمه الله/); await x.click(/^ادعُ$/); await x.expect(/فُتحت المشاركة/);
  });
  await scenario('I completion reaches the positive message', async x => {
    await x.start('I');
    for (let i = 0; i < 14; i++) { const btn = x.p.locator('.cmp-list > li').first().getByRole('button', { name: 'انتهيت منها' }); if (!(await btn.count())) break; await btn.click(); await x.wait(120); }
    await x.absent(/لا تذكيرات متبقية/, 'other reminders are still active'); await x.expect(/اكتملت بيانات أقاربك\. بقيت تذكيرات أخرى/);
    for (let i = 0; i < 3; i++) { await x.p.locator('.cmp-list > li').getByRole('button', { name: /^أغلق تذكير/ }).first().click(); await x.wait(150); }
    await x.expect(/لا تذكيرات متبقية/); const l = await x.p.locator('.cmp-head .ring').getAttribute('aria-label'); if (/٪/.test(l)) throw new Error('percentage shown with no reminders');
    await x.p.locator('details.r1-adv').filter({ hasText: 'تذكيرات أغلقتها' }).locator('summary').click(); await x.p.locator('.cmp-list > li').filter({ hasText: 'حدّث حالة الحياة' }).getByRole('button', { name: 'إعادة فتح' }).click(); await x.wait(150);
    await x.absent(/لا تذكيرات متبقية/, 'reopened reminder is active again'); await x.expect(/حدّث حالة الحياة لكبار السن/);
  });
  await scenario('J setup from real state', async x => { await x.start('J'); await x.expect(/أنت تجمع عائلتكم/); await x.expect(/لم تبدأ/); await x.expect(/التعريف بالعائلة/); await x.expect(/تنظيم حوكمة العائلة/); await x.expect(/ادخل إلى تطبيق عائلتكم/); await x.fill(/نبذة عن العائلة/, 'عائلة من القصيم'); await x.click(/^احفظ$/); await x.expect(/مكتوب/); await x.click(/^ادعُ$/); await x.expect(/ادعُ أفراد العائلة/); await x.start('J'); await x.click(/افتح الإعدادات/, 1200); await x.expect(/إعدادات|الحوكمة|المشرف/, 'the current governance settings (#152)'); });

  // ---- Round 2 (owner's directive 2026-12-10)
  await scenario('P2 carousel cards: kinship (Qorbaa card), news tied to services, games; app section', async x => {
    const card = async (t, re) => { await x.p.locator('.lp-dots').getByRole('tab', { name: t }).click(); await x.wait(450); const txt = (await x.p.locator('.lp-card[aria-hidden="false"]').innerText()).replace(/\s+/g, ' '); if (!re.test(txt)) throw new Error(t + ': ' + txt.slice(0, 200)); };
    await card('اعرف صلتك بكل قريب', /من جهة أبيك.*من جهة أمك.*أصهارك.*ابن عمك/); await x.shot('kin');
    await card('لست مجرد اسم في شجرة', /يحتاج مساعدة في سداد فاتورة.*يبقى الاسم مستورًا.*المركز الأول في لعبة الذاكرة.*مولود.*شجرة العائلة.*لقاء العائلة/);
    await card('ألعاب وتحديات تجمع العائلة', /بطل الأسبوع.*العائلة البطلة/); await x.shot('games');
    await x.expect(/أيقونة تطبيق عائلتكم باسمها على جوالاتكم/); await x.expect(/ثلاث خطوات سهلة لإنشاء تطبيق عائلتكم/);
    if (await x.p.locator('.lp-reassure button, .lp-reassure a, .lp-steps button').count()) throw new Error('reassurance or steps look clickable');
    await x.p.locator('.lp-init').scrollIntoViewIfNeeded(); await x.shot('init');
  });
  await scenario('A2 search: exact first, then possible with the tribe difference; no duplicate before review', async x => {
    await x.sel('نتيجة البحث عن العائلة', 'multi'); await x.click(/أنشئ تطبيق عائلتكم الآن/); await x.fill('القبيلة', 'عنزة'); await x.click(/^ابحث عن عائلتك$/, 1000);
    await x.expect(/مطابقة لبحثك.*عائلة الوادي.*القصيم · عنزة.*قد تكون عائلتك/); await x.expect(/وجدنا عائلة بهذا الاسم، لكن القبيلة المسجلة «شمر»\. هل تقصد هذه العائلة؟/); await x.expect(/الاسم مشابه: «آل وادي»/); await x.shot(1);
    await x.click(/ليست عائلتي، أنشئ شجرة جديدة/); await x.expect(/راجعت ٣ عائلات/); await x.os('رجوع'); await x.expect(/قد تكون عائلتك/, 'nothing created on back');
    await x.sel('نتيجة البحث عن العائلة', 'one'); await x.click(/عدّل البحث/); await x.fill('القبيلة', 'شمر'); await x.click(/^ابحث عن عائلتك$/, 1000); await x.expect(/وجدنا عائلات قد تكون عائلتك/); await x.expect(/القبيلة المسجلة «عنزة»/, 'a different tribe is not excluded');
  });
  await scenario('A2 general Qorbaa instead of the app: invites go on, enter the community', async x => {
    await x.click(/أنشئ تطبيق عائلتكم الآن/); await x.click(/^ابحث عن عائلتك$/, 1000); await x.click(/التالي: جهّز شجرة العائلة/); await x.click(/ابدأ بنفسك/); await x.click(/البريد الإلكتروني/); await x.click(/أنشئ الشجرة/);
    await x.click(/التالي: تطبيق العائلة/); await x.click(/اكتفِ بقُربى العام الآن/); await x.expect(/ادعُ أفراد العائلة/); await x.expect(/qorbaa\.com\/j\/alwadi|qorbaa\.com/); await x.expect(/اسم العائلة وشعار قُربى/); await x.absent(/فيثبّت التطبيق/);
    await x.click(/شارك عبر واتساب/); await x.click(/^ادخل إلى مجتمع عائلتكم$/, 1200); await x.expect(/إدارة العائلة/); await x.click(/^إدارة العائلة$/); await x.expect(/أنت تجمع عائلتكم/); await x.expect(/تطبيق العائلة \(اختياري\)/);
  });
  await scenario('A2 import review: categories, decisions with dependents, undo, updated plan, safe import undo', async x => {
    await toImport(x); await x.click(/الوادي\.ged/, 1300); await x.click(/التالي: أين أنت/); await x.click(/نعم، هذا أنا/);
    await x.click(/^١٦ يحتاجون مراجعة$/); await x.expect(/له ٣ أبناء في الملف يعتمدون عليه/); await x.expect(/زوجة من عائلة أخرى \(ليست من النسب\)/); await x.expect(/اسم ملتبس/);
    await x.p.locator('.imp-rows > li').filter({ hasText: 'له ٣ أبناء' }).first().getByRole('button', { name: 'استبعده' }).click(); await x.wait(200);
    await x.expect(/استبعده ومعه ٣ يعتمدون عليه\. الخطة محدّثة/); await x.expect(/يُستبعد ١٢/); await x.shot('decide');
    await x.click(/^تراجع$/); await x.expect(/يُستبعد ٨/, 'undo restores the plan');
    await x.click(/^١٢٠ مطابقون لسجلات موجودة$/); await x.expect(/أكّد المطابقة/); await x.expect(/ليس هو/);
    await x.click(/^١٠ مكررون أو محتمل تكرارهم$/); await x.p.locator('.imp-rows > li').first().getByRole('button', { name: 'شخصان مختلفان' }).click(); await x.wait(150); await x.expect(/يُضاف ١٬١١١/);
    await x.click(/^٠ مؤجلون$/); await x.expect(/لا أسماء في هذه الفئة/);
    await x.p.locator('details.r1-adv').filter({ hasText: 'ماذا يحدث لكل شخص' }).locator('summary').click(); await x.expect(/دون أن يُطلب من الأقارب تأكيده واحدًا واحدًا/); await x.expect(/يطالب كل شخص بمكانه/);
    await x.click(/اعتمد الاستيراد/, 1600); await x.expect(/١٬١١١/); await x.click(/تراجع عن هذا الاستيراد/); await x.expect(/يُحذف ما أنشأه هذا الاستيراد فقط/); await x.os('تراجع عن الاستيراد'); await x.expect(/انقل شجرة عائلتك/);
  });
  await scenario('A2 import into an existing family needs a verified anchor (#234); Excel columns', async x => {
    await x.sel('نتيجة البحث عن العائلة', 'one'); await x.click(/^استورد أو أنشئ شجرة عائلتك$/); await x.click(/^ابحث عن عائلتك$/, 1000); await x.click(/عائلة الوادي/);
    await x.fill('اسمك الأول', 'عبدالرحمن'); await x.fill('اسم والدك', 'سليمان'); await x.click(/^تحقق$/, 1200); await x.click(/أضف إلى الشجرة القائمة من ملف/);
    await x.click(/ملف Excel/); await x.click(/شجرة الوادي\.xlsx/, 1300); await x.expect(/الاسم ✓.*اسم الأب ✓.*الجنس ✓/); await x.click(/التالي: أين أنت/);
    await x.expect(/استيراد إلى عائلة الوادي \(القصيم\)/); await x.click(/لا أنا ولا أقاربي في الملف/); await x.expect(/لا يمكن ربط هذا الملف بشجرة عائلة الوادي \(القصيم\) دون موضع موثّق/); await x.absent(/راجع واعتمد/);
  });
  await scenario('A2 wizard: ready preview, themes change the whole look, logo modes, AI prompt, cover, messages, policy, lock', async x => {
    await x.start('B'); await x.click(/أنشئ تطبيق عائلتكم/); await x.expect(/يمكنك اعتماده كما هو، أو تخصيصه/); await x.expect(/شاهد كيف سيظهر تطبيق عائلتكم/); await x.expect(/معاينة فقط: لا تثبّت شيئًا ولا تنشر/); await x.absent(/جرّب التطبيق بهذه الهوية/);
    if (await x.p.locator('.dev-screen .themes button').count() < 6) throw new Error('fewer than 6 themes');
    await x.click(/^👁 داخل التطبيق$|داخل التطبيق/); const bg = async () => x.p.locator('.dev-screen .pv-app-home').evaluate(e => getComputedStyle(e).backgroundColor + '|' + getComputedStyle(e.querySelector('.pv-card')).backgroundColor);
    const b1 = await bg(); await x.p.locator('.dev-screen .themes button').filter({ hasText: 'التراثي' }).click(); await x.wait(200); const b2 = await bg(); if (b1 === b2) throw new Error('theme did not change backgrounds: ' + b1); await x.shot('theme');
    await x.click(/الاسم مع رمز/); await x.expect(/دوائر/); await x.click(/شعار العائلة الخاص/); await x.expect(/رُفع شعار العائلة/); await x.click(/اسم العائلة فقط/); await x.expect(/لا يلزم رمز/);
    await x.click(/ساعدني في تصميم شعار/); await x.expect(/1024×1024/); await x.expect(/«الوادي»/); await x.expect(/مساحة آمنة/); await x.expect(/مقروءًا حين تصغر الأيقونة/); await x.click(/انسخ الوصف/);
    await x.expect(/قبل أول تثبيت: يمكن تغييره/); await x.expect(/بعد أول تثبيت: ثابت نهائيًا/);
    await x.p.locator('details.r1-adv summary').click(); await x.expect(/يظهر الغلاف أعلى شاشة الدخول/); await x.expect(/تظهر لكل فرد عند دخوله التطبيق/); await x.expect(/حين يُشارك رابطه في واتساب/); await x.expect(/النص الذي ترسله أنت/);
    await x.expect(/هل تشترط على أفراد العائلة تفعيل الإشعارات عند انضمامهم إلى تطبيق العائلة؟/); await x.expect(/ينضم الفرد ويؤجل تفعيل الإشعارات/); await x.absent(/تفعيل الإشعارات عند الانضمام$/);
    await x.fill('رسالة الترحيب', 'أهلًا بكم في دار الوادي'); await x.expect(/أهلًا بكم في دار الوادي.*أهلًا بكم في دار الوادي/, 'contextual preview follows'); await x.shot('adv');
    await x.click(/معاينة تطبيق عائلتكم/, 1200); await x.expect(/معاينة بهوية المسودة/);
  });
  await scenario('C2 install is the main action; browser only as a text link when optional', async x => {
    await x.start('C'); await x.p.locator('.wa-link').click(); await x.wait(400); await x.p.locator('.sim-menu').click(); await x.p.locator('.sim-item').click(); await x.wait(400);
    if (await x.p.locator('.dev-screen .link-btn').filter({ hasText: 'تابع في المتصفح' }).count()) throw new Error('browser path offered while mandatory'); await x.expect(/المتابعة عبر قُربى العام/);
    await x.sel('سياسة العائلة', 'optional'); await x.start('C'); await x.p.locator('.wa-link').click(); await x.wait(400); await x.p.locator('.sim-menu').click(); await x.p.locator('.sim-item').click(); await x.wait(400);
    const l = x.p.locator('.dev-screen .link-btn').filter({ hasText: 'تابع في المتصفح' }); if (!(await l.count())) throw new Error('no text link when optional'); if (await x.p.locator('.dev-screen .btn').filter({ hasText: 'تابع في المتصفح' }).count()) throw new Error('browser is a competing button'); await x.shot(1);
  });
  await scenario('C2 notifications revoked later: membership kept, re-enable path', async x => {
    await x.start('G'); await x.p.locator('.proto-panel').getByRole('button', { name: /اسحب إذن الإشعارات/ }).click(); await x.wait(400);
    await x.expect(/توقفت إشعارات العائلة على هذا الجوال/); await x.expect(/عضويتك وبياناتك كما هي/); await x.click(/^لاحقًا$/, 1200); await x.expect(/الإشعارات متوقفة/); await x.click(/^الإشعارات متوقفة$/); await x.click(/^فعّلتها/, 1000); await x.absent(/الإشعارات متوقفة/);
  });
  await scenario('C2 non-lineage and unmatched explain next steps', async x => {
    await x.sel('نتيجة التحقق', 'nonlineage'); await x.start('C'); await toPush(x); await allow(x); await verifyPublic(x); await answer(x); await save(x); await x.expect(/لست من نسب عائلة الوادي/); await x.expect(/أنشئ تطبيق عائلتكم/);
    await x.sel('نتيجة التحقق', 'unmatched'); await x.start('C'); await toPush(x); await allow(x); await verifyPublic(x); await save(x); await x.expect(/لم يُربط بك شيء/); await x.click(/اطلب من صاحب الدعوة إضافتك/);
  });
  await scenario('G2 add for another person from the person card: only allowed relations, known father, registered list, relation in context', async x => {
    await x.start('G'); await x.expect(/أقاربي/); await x.click(/خالد بن سليمان/); await x.expect(/عمك، أخو أبيك/); await x.click(/أضف قريبًا لخالد/);
    await x.expect(/أضف قريبًا لعمك خالد/); const n = await x.p.locator('.dev-screen .rel-opt').count(); if (n !== 3) throw new Error('relations shown: ' + n);
    await x.click(/^ابن/); await x.expect(/تضيف لعمك خالد/); await x.expect(/المسجلون حاليًا: سعد/); await x.expect(/أبوه: خالد بن سليمان \(معروف، فلا نسألك عنه\)/); await x.absent(/اسم العائلة/, 'family not asked');
    await x.fill('الاسم الأول', 'عبدالله'); await x.p.locator('details.r1-adv summary').click(); await x.fill('الكنية', 'أبو محمد'); await x.click(/متابعة الإضافة/);
    await x.expect(/عبدالله بن خالد الوادي/); await x.expect(/ابن خالد، أي ابن عمك/); await x.expect(/لم نجد هذا الشخص مسجلًا في قُربى\. يمكنك إضافته الآن/); await x.expect(/لم يُحفظ شيء بعد/);
    await x.click(/أكّد الإضافة/); await x.expect(/تحت خالد/); await x.expect(/بصفته ابن عمك/); await x.click(/أضف قريبًا آخر لعمك خالد/); await x.expect(/أضف قريبًا لعمك خالد/);
  });
  await scenario('G2 aunt = sister of the father (inferred), maternal uncle after the mother\'s death', async x => {
    await x.start('G'); const a = await x.p.locator('.rel-head .ring').getAttribute('aria-label');
    await x.click(/أضف عمة \(أخت أبيك\)/); await x.expect(/تضيف لأبيك عبدالرحمن/); await x.expect(/أخت عبدالرحمن \(عمتك\)/); await x.fill('الاسم الأول', 'هيا'); await x.click(/متابعة الإضافة/); await x.click(/أكّد الإضافة/); await x.expect(/بصفته عمتك/);
    await x.click(/^أقاربي$/); const b = await x.p.locator('.rel-head .ring').getAttribute('aria-label'); if (a === b) throw new Error('aunts not counted');
    await x.click(/أضف أمك/); await x.radio(/لطيفة بنت سعد/); await x.radio(/متوفى/); await x.click(/متابعة الإضافة/); await x.click(/أكّد الإضافة/); await x.click(/^أقاربي$/);
    await x.p.evaluate(() => { const k = 'qurba.proto.r1'; const v = JSON.parse(localStorage.getItem(k)); v.s.life.mother = 'deceased'; localStorage.setItem(k, JSON.stringify(v)); }); await x.p.reload(); await x.wait(700);
    await x.click(/أضف خالًا \(أخا أمك\)/); await x.expect(/أمك متوفاة رحمها الله، وتستطيع إضافة إخوتها/);
  });
  await scenario('G2 matching: spouse found in her own family tree, several families, existing account (no invite)', async x => {
    await x.sel('نتيجة المطابقة', 'found'); await x.start('G'); await x.click(/^أضف قريبًا$/); await x.click(/^زوجة/); await x.fill('الاسم', 'نورة'); await x.fill(/اسم عائلتها/, 'آل محمد'); await x.click(/متابعة الإضافة/);
    await x.expect(/وجدنا نورة في شجرة عائلتها الأصلية/); await x.expect(/اربط أبناءها المسجلين معها/); await x.click(/أكّد الربط/); await x.expect(/رُبطت الصلة بالسجل الموجود/); await x.expect(/والآن، ادعه لينضم/);
    await x.click(/أضف قريبًا آخر/); await x.click(/^أخ$/); await x.radio(/من أبي وأمي/); await x.fill('الاسم الأول', 'فهد'); await x.click(/متابعة الإضافة/); await x.click(/أكّد الربط/); await x.expect(/له حساب في قُربى، فلا حاجة لدعوته/); await x.absent(/ادعه لينضم/);
    await x.sel('نتيجة المطابقة', 'multiFamily'); await x.click(/أضف قريبًا آخر/); await x.click(/^زوجة/); await x.fill('الاسم', 'سارة'); await x.fill(/اسم عائلتها/, 'الراشد'); await x.click(/متابعة الإضافة/);
    await x.expect(/في أكثر من عائلة/); if (await x.p.getByRole('button', { name: /^أكّد/ }).isEnabled()) throw new Error('confirm before choosing the family'); await x.radio(/الراشد · الرياض/); await x.click(/أكّد الربط/); await x.expect(/رُبطت الصلة/);
    await x.sel('نتيجة المطابقة', 'noRecord'); await x.click(/أضف قريبًا آخر/); await x.click(/^بنت/); await x.radio(/شخص آخر/); await x.fill('اسم الأم', 'هند'); await x.fill('الاسم الأول', 'ريم'); await x.click(/متابعة الإضافة/); await x.expect(/موجودة في قُربى، لكن لا سجل لهذا الشخص فيها/);
  });
  await scenario('G2 natural access: tree slot, person card, admin console from inside the app', async x => {
    await x.start('F'); await x.click(/^ادخل إلى تطبيق عائلتكم$/, 1200); await x.expect(/أقاربي/); await x.expect(/إدارة التطبيق/);
    await x.p.locator('.dev-screen a[href="/tree"]').first().click(); await x.wait(1200); await x.click(/خانة فارغة: زوجة عمك خالد/); await x.expect(/تضيف لعمك خالد/); await x.expect(/أضف زوجة خالد/);
    await x.click(/^رجوع$/, 900); await x.click(/بطاقة عمك خالد/); await x.expect(/أضف قريبًا لخالد/);
  });
  await scenario('I2 completion: «ليس لدي» blocked with confirmed relatives, expected effect, personal data with privacy', async x => {
    await x.start('I'); const row = x.p.locator('.cmp-q').filter({ hasText: 'إخوتك' }); if (await row.getByRole('button', { name: 'ليس لدي' }).isEnabled()) throw new Error('«ليس لدي» allowed with confirmed brothers'); await x.expect(/شخص واحد لا يكمل الفئة/);
    await x.expect(/يرفع مؤشرك نحو/); await x.expect(/أخو أبيك عمك/);
    const a = await x.p.locator('.cmp-head .ring').getAttribute('aria-label'); await x.p.locator('.cmp-list > li').filter({ hasText: 'رقم الجوال' }).getByRole('button', { name: 'أضف' }).click(); await x.wait(400);
    await x.expect(/من يرى رقم جوالك؟/); await x.fill('رقم الجوال', '0500000000'); await x.click(/^احفظ$/); const b = await x.p.locator('.cmp-head .ring').getAttribute('aria-label'); if (a === b) throw new Error('personal data did not count');
  });
  await scenario('negative: nothing saved before confirm; share ≠ sent; dark wizard', async x => {
    await x.start('G'); await x.click(/^أضف قريبًا$/); await x.click(/^أخ$/); await x.radio(/من أبي وأمي/); await x.fill('الاسم الأول', 'ماجد'); await x.click(/متابعة الإضافة/); await x.click(/عدّل البيانات/); await x.click(/^رجوع$/); await x.click(/^رجوع$/);
    const t = await x.text(); if (/أضفتهم مؤخرًا.*ماجد/.test(t)) throw new Error('saved without confirm');
    await x.start('B'); await x.click(/أنشئ تطبيق عائلتكم/); await x.p.locator('.dev-screen .themes button').filter({ hasText: 'الليلي' }).click(); await x.wait(200); await x.shot('dark-wizard');
  }, { dark: true });

  // ---- Layouts
  await scenario('phone 390 light: public + panel drawer', async x => { await x.shot(1); await x.p.locator('.pp-toggle').click(); await x.wait(400); await x.shot(2); }, { viewport: { width: 390, height: 844 } });
  await scenario('phone 320 dark: public, no horizontal scroll', async x => { const w = await x.p.evaluate(() => document.documentElement.scrollWidth); if (w > 321) throw new Error('horizontal scroll: ' + w); await x.shot(1); await x.p.locator('.lp-entries').scrollIntoViewIfNeeded(); await x.shot(2); }, { viewport: { width: 320, height: 700 }, dark: true });
  await scenario('phone 430 dark: invitee welcome', async x => { await x.p.locator('.pp-toggle').click(); await x.start('C'); await x.p.locator('.pp-toggle').click(); await toPush(x); await allow(x); await verifyPublic(x); await answer(x); await save(x); await x.expect(/حيّاك الله يا فيصل/); await x.shot(1); }, { viewport: { width: 430, height: 932 }, dark: true });
  await scenario('desktop: console', async x => { await x.sel('الجهاز', 'desktop'); await x.start('F'); await x.shot(1); });

  let fail = 0;
  if (results.length === 0) { console.log('FAIL · no scenario ran (empty suite or a filter that matches nothing)'); process.exit(1); }
  for (const r of results) { if (r[0] === 'FAIL') fail++; console.log(r[0], '·', r[1], r[2] ? '· ' + r[2] : ''); }
  console.log(`${results.length - fail}/${results.length} passed`);
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
