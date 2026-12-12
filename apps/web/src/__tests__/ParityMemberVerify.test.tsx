// @vitest-environment jsdom
import { fireEvent, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PERSONAL_PATH, PERSONAL_TOKEN, QUESTION, SLUG, answerQuestion, boot, fill, hasTappable, heading, noHeading, searchMyPlace, tap, tappable, tearDown, text, toChallenge, toSaveAccount, toVerify } from './parityMemberHarness';

vi.setConfig({ testTimeout: 40000 });

// P1 acceptance tests (D-273), prototype screens `verify`, `grand`, `challenge`, `personal`, `save-account`, `handoff`,
// written BEFORE the implementation. The implementer must not edit them.
// Order under test: notifications → verify (name + father) → [grand: grandfather when several share the names] → challenge
// (one safe question, three attempts, identical message for any wrong answer) → save-account (may be skipped) → checking.
// API used (real shapes): POST /api/join/match {token:'family:<slug>', name:{given,father,grandfather?}} → {match:'one'|'many'|'none', ask:3};
// POST /api/join/claim → {state:'question', token, attempt, question, total, prompt}; POST /api/join/answer {token, attempt, answer}.
afterEach(tearDown);

describe('verify: «لنتعرف عليك» (public family link)', () => {
  it('asks only for the first name and the father\'s name; the family is known from the link', async () => {
    await toVerify();
    expect(screen.getByText('اكتب اسمك واسم والدك لنعثر على مكانك بين أقاربك.')).toBeTruthy();
    expect(screen.getByLabelText('اسمك الأول')).toBeTruthy();
    expect(screen.getByLabelText('اسم والدك')).toBeTruthy();
    expect(screen.queryByLabelText(/اسم العائلة/)).toBeNull();
    expect(screen.getByText('العائلة معروفة من الدعوة، فلا نسألك عنها.')).toBeTruthy();
  });

  it('«ابحث عن مكاني» is disabled until both names are written', async () => {
    await toVerify();
    const b = screen.getByRole('button', { name: 'ابحث عن مكاني' }) as HTMLButtonElement;
    expect(b.disabled).toBe(true);
    await fill('اسمك الأول', 'فيصل');
    expect(b.disabled).toBe(true);
    await fill('اسم والدك', 'عبدالرحمن');
    expect(b.disabled).toBe(false);
  });

  it('searches the family of the link by name and father, then shows the matching place', async () => {
    const w = await toVerify();
    await searchMyPlace();
    await heading('وجدنا مكانًا مطابقًا لاسمك');
    const match = w.find('POST', '/api/join/match')[0]!;
    expect(match.body.token).toBe(`family:${SLUG}`);
    expect(match.body.name).toMatchObject({ given: 'فيصل', father: 'عبدالرحمن' });
  });
});

describe('grand: «بقي اسم جدك»', () => {
  it('is asked only when several people share the name and father, then the search continues', async () => {
    const w = await toVerify();
    let n = 0;
    w.on('POST /api/join/match', () => (n++ === 0 ? { match: 'many', ask: 3 } : { match: 'one' }));
    await searchMyPlace();
    await heading('بقي اسم جدك');
    expect(screen.getByText('في العائلة أكثر من شخص بهذا الاسم واسم الأب.')).toBeTruthy();
    expect((screen.getByRole('button', { name: 'متابعة' }) as HTMLButtonElement).disabled).toBe(true);
    await fill('اسم جدك', 'سالم');
    await tap('متابعة');
    await heading('وجدنا مكانًا مطابقًا لاسمك');
    expect(w.find('POST', '/api/join/match')[1]!.body.name).toMatchObject({ given: 'فيصل', father: 'عبدالرحمن', grandfather: 'سالم' });
  });

  it('is skipped when the name is unique', async () => {
    await toChallenge();
    expect(noHeading('بقي اسم جدك')).toBeNull();
  });
});

describe('challenge: «وجدنا مكانًا مطابقًا لاسمك»', () => {
  it('explains the privacy reason and asks the safe question from the server', async () => {
    const w = await toChallenge();
    expect(screen.getByText('بقيت خطوة بسيطة للتأكد من هويتك، حفاظًا على خصوصيتك وخصوصية أقاربك.')).toBeTruthy();
    expect(screen.getByLabelText(QUESTION)).toBeTruthy();
    expect((screen.getByRole('button', { name: 'تأكيد' }) as HTMLButtonElement).disabled).toBe(true);
    expect(w.find('POST', '/api/join/claim')[0]!.body.token).toBe(`family:${SLUG}`);
  });

  it('a wrong answer gives the same message every time and counts down three attempts', async () => {
    const w = await toChallenge();
    let attempt = 1;
    w.on('POST /api/join/answer', () => ({ state: 'question', token: 'claim-token-1', attempt: ++attempt, question: 1, total: 3, prompt: QUESTION }));
    await answerQuestion('خطأ');
    expect((await screen.findByRole('alert')).textContent).toBe('الإجابة لا تطابق ما لدينا. بقيت محاولتان.');
    expect((screen.getByLabelText(QUESTION) as HTMLInputElement).value).toBe('');
    await answerQuestion('خطأ آخر');
    await screen.findByText('الإجابة لا تطابق ما لدينا. بقيت محاولة واحدة.');
    expect(noHeading('احفظ حسابك')).toBeNull();
  });

  it('after the third wrong answer: «تعذّر التأكد من هويتك الآن…» with only the general Qorbaa way out', async () => {
    const w = await toChallenge();
    w.on('POST /api/join/answer', () => new Response(JSON.stringify({ error: 'no_more_retries' }), { status: 403, headers: { 'content-type': 'application/json' } }));
    await answerQuestion('خطأ');
    expect((await screen.findByRole('alert')).textContent).toBe('تعذّر التأكد من هويتك الآن. اطلب من قريبك دعوة شخصية، أو حاول بعد ٢٤ ساعة.');
    await tappable('تابع عبر قربى العام');
    expect(screen.queryByLabelText(QUESTION)).toBeNull();
    expect(noHeading('احفظ حسابك')).toBeNull();
  });

  it('a correct answer goes on to «احفظ حسابك»', async () => {
    const w = await toSaveAccount();
    expect(w.find('POST', '/api/join/answer')[0]!.body).toMatchObject({ token: 'claim-token-1', answer: 'منيرة' });
  });
});

describe('personal: «أهلًا <اسم المدعو>» (identity check only)', () => {
  const view = { kind: 'personal', state: 'open', inviteeName: 'فيصل بن عبدالرحمن', inviterName: 'عبدالرحمن', givenName: 'فيصل', familyName: 'المحمد', attemptsLeft: 3, checkWith: 'grandfather' };
  const open = async () => {
    const w = boot({ installed: true, pushDone: true });
    w.on(`GET /api/invites/${PERSONAL_TOKEN}`, () => view);
    w.render(PERSONAL_PATH);
    await heading('أهلًا فيصل بن عبدالرحمن');
    return w;
  };

  it('the invite already fixes the place: no name search, only the identity check and «هذه الدعوة ليست لي»', async () => {
    await open();
    expect(screen.getByText('دعوتك تحدد مكانك في الشجرة. نحتاج فقط إلى التحقق من هويتك.')).toBeTruthy();
    expect(noHeading('لنتعرف عليك')).toBeNull();
    expect(screen.queryByLabelText('اسمك الأول')).toBeNull();
    expect(screen.getAllByRole('textbox').length).toBe(1);
    expect(hasTappable('هذه الدعوة ليست لي')).toBe(true);
  });

  it('a correct check goes to «احفظ حسابك»; a wrong one shows the same mismatch message', async () => {
    const w = await open();
    w.on(`POST /api/invites/${PERSONAL_TOKEN}/verify`, c => (c.body.fatherName === 'سالم' ? { ...view, verified: true } : { ...view, verified: false, attemptsLeft: 2 }));
    fireEvent.change(await screen.findByRole('textbox'), { target: { value: 'غلط' } });
    await tap('تأكيد');
    expect((await screen.findByRole('alert')).textContent).toContain('بقيت محاولتان');
    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'سالم' } });
    await tap('تأكيد');
    await heading('احفظ حسابك');
  });
});

describe('save-account: «احفظ حسابك»', () => {
  it('offers Google, e-mail and «لاحقًا», in that order of weight', async () => {
    await toSaveAccount();
    expect(screen.getByText('احفظ حسابك لتعود إليه بسهولة من أي جوال، وتبقى أخبارك وعلاقاتك وبياناتك معك.')).toBeTruthy();
    expect(hasTappable('المتابعة باستخدام Google')).toBe(true);
    expect(hasTappable('البريد الإلكتروني')).toBe(true);
    expect(hasTappable('لاحقًا')).toBe(true);
  });

  it('«لاحقًا» is allowed here and moves to the server check', async () => {
    await toSaveAccount();
    await tap('لاحقًا');
    await text(/نتأكد من مكانك في عائلة المحمد/);
  });

  it('Google keeps the invite path through the sign-in round trip', async () => {
    await toSaveAccount();
    const g = await tappable('المتابعة باستخدام Google');
    expect(g.tagName).toBe('A');
    expect(decodeURIComponent(g.getAttribute('href')!)).toContain('/api/auth/google/start');
  });
});

describe('handoff: «لك حساب في قُربى» (an existing Qurba member)', () => {
  const used = async () => {
    const w = boot({ installed: true, pushDone: true });
    w.on(`GET /api/invites/${PERSONAL_TOKEN}`, () => ({ kind: 'personal', state: 'used', inviteeName: 'تركي بن سالم', inviterName: 'خالد', givenName: 'تركي', familyName: 'المحمد', attemptsLeft: 0 }));
    w.render(PERSONAL_PATH);
    await heading('استُعملت هذه الدعوة من قبل');
    await tap('ادخل بحسابك');
    await heading('لك حساب في قُربى');
    return w;
  };

  it('reuses the previous account instead of creating a new one', async () => {
    await used();
    expect(screen.getByText('ادخل به، فتبقى بياناتك وعلاقاتك وإعداداتك كما هي.')).toBeTruthy();
    expect(hasTappable('المتابعة بحسابي في قُربى')).toBe(true);
    expect(hasTappable('المتابعة باستخدام Google')).toBe(true);
    expect(screen.queryByLabelText('اسمك الأول')).toBeNull();
  });

  it('«المتابعة بحسابي في قُربى» starts the one-time handoff between the two addresses', async () => {
    await used();
    await tap('المتابعة بحسابي في قُربى');
    await screen.findByText(/نتحقق من دخولك/);
    expect(Object.keys(sessionStorage).some(k => /handoff/.test(k))).toBe(true);
  });
});

