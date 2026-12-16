// @vitest-environment jsdom
import { fireEvent, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { APP_ID, answerQuestion, CENTRAL, FAMILY_PATH, OTHER_APP_ID, boot, eligibleFor, hasTappable, heading, noHeading, nonLineage, pendingConfirm, tap, tappable, tearDown, text, toOutcome, toSaveAccount, searchMyPlace, toVerify, type World } from './parityMemberHarness';

vi.setConfig({ testTimeout: 40000 });

// P1 acceptance tests (D-273), prototype screens `checking`, `welcome`, `pending`, `nonlineage`, `unmatched`, `choose-app`,
// `general`, written BEFORE the implementation. The implementer must not edit them.
// Contract assumed for «checking»: after the account step the app asks the server where this member stands:
//   GET /api/join/status {state, name, hasPerson…} and GET /api/join/eligibility {eligibleApps:[FamilyAppPublic…], primaryAppId}.
//   eligible (this app in eligibleApps) → welcome; two or more eligibleApps → choose-app (PUT /api/account/selected-app {appId});
//   status pending_confirm → pending; verified person but this app not eligible → nonlineage; no place found → unmatched.
// The local push subscription made before verification is bound to the account and the app (POST /api/push/subscribe {appId})
// only after eligibility is known, never in any other outcome (SA1).
afterEach(tearDown);

const goesToQorbaa = async (name: string) => {
  const a = await tappable(name);
  expect(a.tagName).toBe('A');
  const url = new URL(a.getAttribute('href')!, CENTRAL);
  expect(url.origin).toBe(CENTRAL);
  return url;
};

describe('checking: «نتأكد من مكانك في عائلة المحمد…»', () => {
  it('is announced to assistive tech while the server decides', async () => {
    const w = await toSaveAccount();
    let release: (v: unknown) => void = () => undefined;
    const gate = new Promise(r => { release = r; });
    w.on('GET /api/join/status', async () => { await gate; return { state: 'none', name: null, yes: 0, required: 0, asked: false, canRetry: false, hasPerson: false }; });
    await tap('لاحقًا');
    expect((await screen.findByRole('status')).textContent).toContain('نتأكد من مكانك في عائلة المحمد…');
    release(null);
  });
});

describe('welcome: «حيّاك الله يا <الاسم الأول>»', () => {
  const eligible = (w: World) => eligibleFor(APP_ID)(w);

  it('greets by first name, says the member is closer to the relatives and offers the first steps', async () => {
    await toOutcome(eligible);
    await heading('حيّاك الله يا فيصل');
    expect(screen.getByText('أصبحت الآن أقرب إلى أهلك وأقاربك.')).toBeTruthy();
    expect(screen.getByText(/من أقاربك في شجرة العائلة، تعرّف عليهم واكتشف صلتك بهم/)).toBeTruthy();
    expect((await tappable('تصفح أقاربي الآن')).getAttribute('href')).toBe('/relatives');
    expect((await tappable('اعرض مكانك في الشجرة')).getAttribute('href')).toBe('/tree');
    expect((await tappable('أخبار العائلة')).getAttribute('href')).toBe('/feed');
    expect((await tappable(/أكمل بيانات عائلتك/)).getAttribute('href')).toBe('/profile/complete');
    expect(screen.getByText('(اختياري)')).toBeTruthy();
  });

  it('hides «أخبار العائلة» when the family turned the feed module off', async () => {
    await toOutcome(eligible, { hiddenModules: ['feed'] });
    await heading('حيّاك الله يا فيصل');
    expect(hasTappable('أخبار العائلة')).toBe(false);
  });

  it('binds the local push subscription to the account and the app only after eligibility, and says notifications are on', async () => {
    const w = await toOutcome(eligible);
    await heading('حيّاك الله يا فيصل');
    expect(await text('✓ إشعارات العائلة مفعّلة')).toBeTruthy();
    const subscribe = w.find('POST', '/api/push/subscribe');
    expect(subscribe.length).toBe(1);
    expect(subscribe[0]!.body.appId).toBe(APP_ID);
    expect(subscribe[0]!.seq).toBeGreaterThan(w.seqOf('GET', '/api/join/eligibility'));
  });

  it('without notifications (optional policy, «لاحقًا») the line says they are off', async () => {
    const w = boot({ installed: true });
    eligibleFor(APP_ID)(w);
    w.render(FAMILY_PATH);
    await heading('لا تفوّتك أخبار من تحب');
    await tap('لاحقًا');
    await heading('لنتعرف عليك');
    await searchMyPlace();
    await heading('وجدنا مكانًا مطابقًا لاسمك');
    await answerQuestion('منيرة');
    await heading('احفظ حسابك');
    await tap('لاحقًا');
    await heading('حيّاك الله يا فيصل');
    expect(screen.getByText('الإشعارات غير مفعّلة')).toBeTruthy();
    expect(w.find('POST', '/api/push/subscribe').length).toBe(0);
  });
});

describe('pending: «علاقتك بالعائلة تحت التأكيد»', () => {
  it('explains the limited confirmation, offers general Qorbaa and adding spouse and children, and binds nothing', async () => {
    const w = await toOutcome(pendingConfirm);
    await heading('علاقتك بالعائلة تحت التأكيد');
    expect(screen.getByText('صلتك بالعائلة عن طريق الزواج أو الأبناء، فيؤكدها أقاربك قبل الربط.')).toBeTruthy();
    expect(screen.getByText('نطلب التأكيد من ٣ أقارب كحد أقصى في كل دفعة.')).toBeTruthy();
    expect(screen.getByText('دفعتان على الأكثر، خلال ٧ أيام.')).toBeTruthy();
    expect(screen.getByText('أي اعتراض يوقف الربط، ونخبرك.')).toBeTruthy();
    expect(screen.getByText('تبقى إضافاتك في نطاقك الشخصي، ولا تتكرر بعد التأكيد. لا يُفعَّل تطبيق العائلة ولا إشعاراته قبل التأكيد.')).toBeTruthy();
    await goesToQorbaa('تابع عبر قربى العام');
    expect((await tappable('أضف زوجتك وأبناءك الآن')).getAttribute('href')).toBe('/tree');
    expect(w.find('POST', '/api/push/subscribe').length).toBe(0);
    expect(noHeading('حيّاك الله يا فيصل')).toBeNull();
  });
});

describe('nonlineage: «أهلًا بك بين أقاربك»', () => {
  it('says the app is for the lineage, sends the member to general Qorbaa, invites to start his own family app', async () => {
    const w = await toOutcome(nonLineage);
    await heading('أهلًا بك بين أقاربك');
    expect(screen.getByText(/لست من نسب عائلة المحمد، لكنك قريب لها \(بالمصاهرة أو من جهة الأم\)\. تطبيق العائلة لأهل نسبها، وأقاربك كلهم حولك في قُربى العام\./)).toBeTruthy();
    await goesToQorbaa('تابع إلى أقاربك في قُربى العام');
    expect(screen.getByText('ما الخطوة التالية؟ ترى أقاربك من جميع الجهات بحسب خصوصية كل منهم، وتستطيع إضافة أقاربك المباشرين.')).toBeTruthy();
    expect(screen.getByText('ولماذا لا تجمع أفراد عائلتك أيضًا؟')).toBeTruthy();
    expect(screen.getByText('كن صاحب المبادرة في عائلتك.')).toBeTruthy();
    expect((await tappable('أنشئ تطبيق عائلتكم')).getAttribute('href')).toMatch(/\/join\?(.*&)?intent=app/);
    expect(w.find('POST', '/api/push/subscribe').length).toBe(0);
  });
});

describe('unmatched: «رحلتك مع قُربى تبدأ هنا»', () => {
  async function unmatched() {
    const w = await toVerify();
    w.on('POST /api/join/match', () => ({ match: 'none' }));
    await searchMyPlace();
    // Lead, owner ruling 2026-12-13: a relative who is not found is told so at once, never asked to save an account first.
    await heading('رحلتك مع قُربى تبدأ هنا');
    expect(screen.queryByRole('heading', { name: 'احفظ حسابك' })).toBeNull();
    return w;
  }

  it('says nothing was linked and the invite stays valid, with three next steps', async () => {
    const w = await unmatched();
    expect(screen.getByText('لم نجد مكانك في شجرة هذه العائلة. لم يُربط بك شيء، ودعوتك ما زالت صالحة إن أضافك أحد أقاربك لاحقًا.')).toBeTruthy();
    expect(hasTappable('اطلب من صاحب الدعوة إضافتك')).toBe(true);
    expect((await tappable('استورد أو أنشئ شجرة عائلتك')).getAttribute('href')).toMatch(/\/join\?(.*&)?intent=tree/);
    expect((await tappable('ابحث عن عائلتك وانضم إليها')).getAttribute('href')).toMatch(/\/join\?(.*&)?intent=join/);
    expect(w.find('POST', '/api/push/subscribe').length).toBe(0);
  });

  // Owner report 2026-12-14: a name typed wrongly could not be corrected from here.
  it('«عدّل اسمك وابحث مجددًا» goes back to the name', async () => {
    await unmatched();
    await tap('عدّل اسمك وابحث مجددًا');
    await heading('لنتعرف عليك');
  });

  // Owner report 2026-12-16: a wrong grandfather first, then the right names, ended on «لم نجد مكانك» although the join
  // had succeeded; reopening the app then welcomed him. A verified retry must reach the welcome.
  it('a wrong name, then the right one, reaches the welcome and not «لم نجد مكانك»', async () => {
    const w = await unmatched();
    await tap('عدّل اسمك وابحث مجددًا');
    await heading('لنتعرف عليك');
    w.on('POST /api/join/match', () => ({ match: 'one' }));
    eligibleFor(APP_ID)(w);
    await searchMyPlace();
    await heading('وجدنا مكانًا مطابقًا لاسمك');
    await answerQuestion('منيرة');
    await heading('احفظ حسابك');
    await tap('لاحقًا');
    await heading('حيّاك الله يا فيصل');
    expect(screen.queryByRole('heading', { name: 'رحلتك مع قُربى تبدأ هنا' })).toBeNull();
  });

  it('«اطلب من صاحب الدعوة إضافتك» confirms the request was sent', async () => {
    await unmatched();
    await tap('اطلب من صاحب الدعوة إضافتك');
    expect(await text(/أُرسل الطلب/)).toBeTruthy();
  });
});

describe('choose-app: «اختر تطبيقك الأساسي»', () => {
  it('lists the apps the member belongs to, needs a choice, and saves it before the welcome', async () => {
    const w = await toOutcome(eligibleFor(OTHER_APP_ID, 'ccc-app'));
    await heading('اختر تطبيقك الأساسي');
    expect(screen.getByText('أنت من أهل أكثر من تطبيق عائلة. اختر واحدًا تصلك إشعاراته، ويبقى أقاربك في الجهتين متاحين لك في قُربى.')).toBeTruthy();
    const apply = screen.getByRole('button', { name: 'اعتمد اختياري' }) as HTMLButtonElement;
    expect(apply.disabled).toBe(true);
    expect(screen.getAllByRole('radio').length).toBe(2);
    fireEvent.click(screen.getByRole('radio', { name: 'تطبيق عائلة الوادي' }));
    await tap('اعتمد اختياري');
    await heading(/حيّاك الله/);
    expect(w.find('PUT', '/api/account/selected-app')[0]!.body.appId).toBe(OTHER_APP_ID);
  });
});

describe('general: «أنت في قُربى العام»', () => {
  const opened = async (verifiedEligible = false) => {
    const w = boot({ device: 'android', signedIn: verifiedEligible });
    if (verifiedEligible) eligibleFor(APP_ID)(w);
    // The general host: no family branding; the invite path travels in returnTo (the existing /sign-in?returnTo= convention).
    const { resetHostBranding } = await import('../family-apps/branding');
    resetHostBranding();
    w.render('/general', `?returnTo=${encodeURIComponent(FAMILY_PATH)}`);
    await heading('أنت في قُربى العام');
    return w;
  };

  it('keeps the invite visible and explains the next steps', async () => {
    await opened();
    expect(screen.getByText(/^محفوظ:/).textContent).toContain('المحمد');
    expect(screen.getByText('قُربى العام فيه شجرة عائلتك وأقاربك وخدماتها كلها. نبقي دعوتك محفوظة، فلا تحتاج أن تطلبها من جديد.')).toBeTruthy();
    expect(screen.getByText('ما الذي يمكنك فعله؟')).toBeTruthy();
    expect(screen.getByText('تعود إلى تطبيق العائلة متى شئت بفتح الدعوة نفسها.')).toBeTruthy();
    expect(screen.getByText('إن لم تكن من نسب هذه العائلة: ابدأ شجرة عائلتك أو تطبيقها.')).toBeTruthy();
    expect((await tappable('ابدأ شجرة عائلتك')).getAttribute('href')).toMatch(/intent=tree/);
    expect((await tappable('أنشئ تطبيق عائلتكم')).getAttribute('href')).toMatch(/intent=app/);
    expect((await tappable('تصفح أقاربك')).getAttribute('href')).toBe('/tree');
  });

  it('a not-yet-verified member is offered to finish identifying his place first; identity checks do not change', async () => {
    await opened();
    expect(await tappable('أكمل التعرف على مكانك في الشجرة')).toBeTruthy();
    expect(screen.getByText('التحقق من هويتك ومن انتمائك لا يتغير بالانتقال إلى قُربى العام.')).toBeTruthy();
  });

  it('a member already verified does not get the «complete identification» action', async () => {
    await opened(true);
    expect(hasTappable('أكمل التعرف على مكانك في الشجرة')).toBe(false);
  });
});
