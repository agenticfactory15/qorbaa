// Real production UI with synthetic data. The browser makes no requests to production.
const assert = require('node:assert/strict');
const { chromium } = require('playwright');

(async () => {
  const origin = process.env.QORBAA_TEST_ORIGIN || 'http://127.0.0.1:5173';
  assert.match(origin, /^http:\/\/(127\.0\.0\.1|localhost):\d+$/);
  const browser = await chromium.launch({ executablePath: process.env.CHROME || undefined, args: ['--no-sandbox'] });
  try {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
    const errors = [];
    const uploads = [];
    let registration;
    const hash = 'a'.repeat(64);
    const trial = { state: 'trial', file: { sha256: hash, sample: [] }, counts: { individuals: 2, parentLinks: 1, spouseLinks: 0 },
      issues: [], reconciliation: { ok: true, trees: 1, written: { persons: 2 }, expected: { skipped: 0 } } };
    const link = 'https://qorbaa.test/f/ExampleImport';
    const familyLink = 'https://qorbaa.test/f/ExampleFamily';
    const personalInvite = { personId: 'test-relative', name: 'أمين', link: 'https://qorbaa.test/i/synthetic', text: 'دعوة شخصية https://qorbaa.test/i/synthetic' };
    const familyMessage = `دعوة عائلة المثال ${familyLink}`;
    const about = { id: 'test-revision', body: 'نبذة تجريبية عن العائلة.' };
    let familyInvitation = null;
    let publishedAbout = false;
    const group = '11111111-1111-4111-a111-111111111111';
    const allFields = audience => Object.fromEntries(['profile', 'media', 'messaging', 'phone', 'city'].map(key => [key, audience]));
    let defaults = { men: allFields('verified'), women: { ...allFields('mahrams_women'), presence: 'mahrams_women' } };
    let individualPhone = null;

    page.on('pageerror', error => errors.push(error.message));
    await page.route('**/api/**', route => {
      const request = route.request();
      const url = new URL(request.url());
      const path = url.pathname;
      if (path === '/api/join/status') return route.fulfill({ json: { state: 'none' } });
      if (path === '/api/persons/invitable') return route.fulfill({ json: [{ personId: personalInvite.personId, name: personalInvite.name }] });
      if (path === '/api/persons/invite') return route.fulfill({ json: [personalInvite] });
      if (path === '/api/family/share/availability') return route.fulfill({ json: { available: request.postDataJSON().slug !== 'TakenName' } });
      if (path === '/api/family/share') {
        if (request.method() === 'GET') return route.fulfill({ json: { suggestedSlug: 'SuggestedFamily', invite: familyInvitation,
          canEdit: true, about, publishedAbout, aboutUpToDate: publishedAbout } });
        const { slug, aboutRevision } = request.postDataJSON();
        assert.ok(['ExampleFamily', 'RenamedFamily'].includes(slug));
        if (aboutRevision !== undefined) publishedAbout = aboutRevision === about.id;
        familyInvitation = { slug, link: `https://qorbaa.test/f/${slug}`, text: familyMessage.replace('ExampleFamily', slug) };
        return route.fulfill({ json: familyInvitation });
      }
      if (/\/api\/join\/link\/family:(ExampleFamily|RenamedFamily)$/.test(decodeURIComponent(path))) {
        return route.fulfill({ json: { family: 'المثال', count: 7, overview: { tribe: 'قبيلة المثال',
          about: publishedAbout ? about.body : null, stats: { total: 7, men: 4, women: 3, alive: 5, deceased: 2, registered: 3 } } } });
      }
      if (path === '/api/join/families') {
        const suggestions = [{ name: 'آل البعيد', tribe: 'قبيلة المثال', trees: 0, suggested: true }];
        const matches = [{ name: 'آل المثال', tribe: 'قبيلة أخرى', trees: 2 }];
        return route.fulfill({ json: url.searchParams.get('name') === 'البعيد' && url.searchParams.get('suggestTribe') === '1' ? suggestions : matches });
      }
      if (path === '/api/join/tribes') return route.fulfill({ json: ['قبيلة المثال'] });
      if (path === '/api/join/start') {
        registration = request.postDataJSON();
        return route.fulfill({ json: { ok: true } });
      }
      if (path === '/api/auth/methods') return route.fulfill({ json: { google: false, password: true, mail: false } });
      if (path === '/api/admin/reports') return route.fulfill({ json: [] });
      if (path === '/api/admin/families') return route.fulfill({ json: [{ id: group, name: 'آل المثال', members: 2 }] });
      if (path === `/api/admin/families/${group}/privacy-defaults`) {
        if (request.method() === 'PUT') defaults = request.postDataJSON();
        return route.fulfill({ json: defaults });
      }
      if (path === '/api/privacy') {
        if (request.method() === 'PUT') individualPhone = request.postDataJSON().audience;
        return route.fulfill({ json: {
          audiences: { ...defaults.women, phone: individualPhone ?? defaults.women.phone },
          presence: defaults.women.presence, options: ['verified', 'close', 'mahrams_women', 'self'],
          reach: { verified: 8, close: 4, mahrams_women: 2, self: 0 }, blocked: [],
          inherited: { profile: true, media: true, messaging: true, phone: individualPhone === null, city: true, presence: true },
        } });
      }
      if (path.startsWith('/api/imports/founding/family/')) {
        uploads.push(JSON.parse(decodeURIComponent(request.headers()['x-qorbaa-import'])));
        return route.fulfill({ json: path.endsWith('/preview') ? trial : { ...trial, state: 'committed', invitation: { link, slug: 'ExampleImport' } } });
      }
      return route.fulfill({ status: 404, json: { error: 'not_found' } });
    });

    await page.goto(`${origin}/join`);
    await page.getByLabel(/^اسم العائلة/).fill('المثال');
    await page.getByRole('button', { name: 'التالي' }).click();
    await page.getByRole('button', { name: /قبيلة أخرى.*٢ أشجار/ }).waitFor();
    await page.getByRole('button', { name: 'إنشاء عائلة جديدة' }).click();
    await page.getByLabel('اسم القبيلة').fill('قبيلة المث');
    await page.getByRole('button', { name: 'قبيلة المثال' }).click();
    await page.getByRole('button', { name: 'التالي' }).click();
    await page.getByLabel(/^اسمك الأول/).fill('زيد');
    await page.getByLabel(/^اسم أبيك/).fill('عمرو');
    await page.getByRole('button', { name: 'تابع إنشاء العائلة' }).click();
    await page.getByLabel('ذكر').check();
    await page.getByRole('button', { name: 'ابدأ شجرتي' }).click();
    assert.equal(await page.getByRole('link', { name: 'استورد ملف العائلة من Excel أو GEDCOM' }).getAttribute('href'), '/import');
    assert.equal(await page.getByRole('link', { name: 'اطلب مساعدة المشرف العام' }).getAttribute('href'), '/feedback?subject=family_import');
    assert.equal(registration.tribe, 'قبيلة المثال');

    await page.goto(`${origin}/join`);
    await page.getByLabel(/^اسم العائلة/).fill('البعيد');
    await page.getByRole('button', { name: 'التالي' }).click();
    await page.getByRole('heading', { name: 'لم نجد شجرة لعائلة البعيد' }).waitFor();
    await page.getByRole('button', { name: /آل البعيد.*من قبيلة المثال/ }).click();
    await page.getByLabel(/^اسمك الأول/).fill('زيد');
    await page.getByLabel(/^اسم أبيك/).fill('عمرو');
    await page.getByRole('button', { name: 'تابع إنشاء العائلة' }).click();
    await page.getByLabel('ذكر').check();
    await page.getByRole('button', { name: 'ابدأ شجرتي' }).click();
    await page.getByRole('heading', { name: 'بدأت شجرتك' }).waitFor();
    assert.equal(registration.family, 'البعيد');
    assert.equal(registration.tribe, 'قبيلة المثال');
    assert.equal(registration.newFamily, true);

    await page.goto(`${origin}/invite`);
    await page.getByRole('checkbox', { name: 'أمين' }).check();
    await page.getByRole('button', { name: 'جهّز ١ رسالة' }).click();
    await page.getByRole('link', { name: 'أرسل إلى أمين' }).waitFor();
    await page.getByRole('button', { name: 'ادعُ العائلة برابط واحد' }).click();
    assert.equal(await page.getByLabel('اسم رابط العائلة').inputValue(), 'SuggestedFamily');
    await page.getByLabel('اسم رابط العائلة').fill('TakenName');
    await page.getByRole('button', { name: 'تحقق من توفر الاسم' }).click();
    await page.getByText('اسم الرابط مستخدم. اختر اسمًا آخر.').waitFor();
    assert.equal(await page.getByRole('button', { name: 'احفظ رابط العائلة' }).isDisabled(), true);
    await page.getByLabel('اسم رابط العائلة').fill('ExampleFamily');
    await page.getByRole('button', { name: 'تحقق من توفر الاسم' }).click();
    await page.getByText('اسم الرابط متاح.').waitFor();
    await page.getByLabel('اعرض هذه النبذة في صفحة الدعوة العامة').check();
    await page.getByRole('button', { name: 'احفظ رابط العائلة' }).click();
    const whatsapp = page.getByRole('link', { name: 'شارك دعوة العائلة عبر واتساب' });
    assert.equal(await whatsapp.getAttribute('href'), `https://wa.me/?text=${encodeURIComponent(familyMessage)}`);
    assert.equal(await page.getByLabel('نص دعوة العائلة').inputValue(), familyMessage);

    await page.getByRole('button', { name: 'عدّل رابط الدعوة والنبذة' }).click();
    await page.getByLabel('اسم رابط العائلة').fill('RenamedFamily');
    await page.getByRole('button', { name: 'تحقق من توفر الاسم' }).click();
    await page.getByRole('button', { name: 'احفظ رابط العائلة' }).click();
    await page.getByLabel('نص دعوة العائلة').waitFor();
    assert.match(await page.getByLabel('نص دعوة العائلة').inputValue(), /\/f\/RenamedFamily/);
    await page.goto(`${origin}/f/ExampleFamily`);
    await page.getByRole('heading', { name: 'عائلة المثال' }).waitFor();
    const overview = page.getByRole('region', { name: 'عن العائلة' });
    await overview.getByText(about.body).waitFor();
    await overview.getByText('قبيلة المثال').waitFor();
    await overview.getByText('الإناث').waitFor();
    await page.getByRole('button', { name: 'ابحث عن مكاني' }).waitFor();

    await page.goto(`${origin}/admin`);
    await page.getByRole('tab', { name: 'العائلات' }).click();
    await page.getByLabel('اسم العائلة').fill('آل المثال');
    await page.getByLabel('اسم رابط العائلة').fill('ExampleImport');
    await page.getByLabel('اسم القبيلة').fill('قبيلة المثال');
    await page.getByLabel('خصّص افتراضيات الخصوصية للعائلة').check();
    await page.getByRole('group', { name: 'افتراضيات النساء' }).getByLabel('من يرى اسمي في الشجرة؟').selectOption('verified');
    await page.getByLabel('ملف العائلة (Excel أو GEDCOM)').setInputFiles({ name: 'synthetic.ged', mimeType: 'application/octet-stream', buffer: Buffer.from('0 HEAD') });
    await page.getByRole('button', { name: 'عاين الاستيراد' }).click();
    await page.getByRole('button', { name: 'اعتمد الاستيراد وأنشئ رابط الدعوة' }).click();
    await page.getByRole('heading', { name: 'تم استيراد عائلة آل المثال' }).waitFor();
    assert.equal(await page.getByLabel('رابط دعوة العائلة').inputValue(), link);
    assert.equal(uploads[0].family, 'آل المثال');
    assert.equal(uploads[1].sha256, hash);
    assert.equal(uploads[1].inviteSlug, 'ExampleImport');
    assert.equal(uploads[1].privacy.women.presence, 'verified');
    await page.getByRole('button', { name: 'افتراضيات الخصوصية', exact: true }).click();
    await page.getByRole('group', { name: 'افتراضيات النساء' }).getByLabel('من يرى رقم جوالي؟').selectOption('close');
    await page.getByRole('button', { name: 'احفظ افتراضيات الخصوصية' }).click();
    await page.getByText('حُفظت افتراضيات العائلة.').waitFor();
    assert.equal(defaults.women.phone, 'close');

    await page.goto(`${origin}/privacy`);
    const phone = page.locator('details').filter({ hasText: 'من يرى رقم جوالي؟' });
    await phone.locator('summary').click();
    await phone.getByRole('radio', { name: /افتراضي العائلة/ }).waitFor();
    assert.equal(await phone.getByRole('radio', { name: /افتراضي العائلة/ }).isChecked(), true);
    await phone.getByRole('radio', { name: 'أنا فقط' }).click();
    await phone.getByText('حُفظ: أنا فقط.').waitFor();
    assert.equal(individualPhone, 'self');
    await phone.getByRole('radio', { name: /افتراضي العائلة/ }).click();
    await phone.getByText('حُفظ: أقاربي المقرّبون.').waitFor();
    assert.equal(individualPhone, null);
    assert.deepEqual(errors, []);
    console.log('PASS D-159, D-161, D-164: family registration, link availability and rename, public biography and stats, founding import and privacy defaults.');
  } finally {
    await browser.close();
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
