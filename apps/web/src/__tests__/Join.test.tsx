import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Root } from '../Root';

// Public journey (UX-SPEC §8.2, FR-006, FR-008) and relatives' answers.
const reply = (body: unknown, status = 200) => Promise.resolve(new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } }));
const TOKEN = 'b'.repeat(43);
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe('public journey', () => {
  it('family link → match → ask for a relative’s name → retry → verified sign-in', async () => {
    const fetch = vi.fn((url: string, init?: RequestInit) => {
      if (url.includes('join/link/')) return reply({ family: 'الاصطناعي', count: 7 });
      if (url.endsWith('join/match')) return reply({ match: 'one' });
      const question = { state: 'question', token: TOKEN, question: 1, total: 3, prompt: 'ما الاسم الأول لوالدتك؟' };
      if (url.endsWith('join/claim')) return reply({ ...question, attempt: 0 });
      if (url.endsWith('join/answer')) return reply(JSON.parse(String(init?.body)).answer === 'هدى' ? { state: 'verified' } : { ...question, attempt: 1 });
      if (url.endsWith('auth/methods')) return reply({ google: false, password: true, mail: false });
      return reply({}, 404);
    });
    vi.stubGlobal('fetch', fetch);
    render(<Root path={`/join/${TOKEN}`} search="" />);
    expect(await screen.findByRole('heading', { name: 'شجرة آل الاصطناعي' })).toBeTruthy();
    expect(screen.getByText(/* Lead, owner ruling 2026-12-15: Arabic number agreement (ui/count). */ 'فيها ٧ أسماء. اكتب اسمك لنبحث عن مكانك.')).toBeTruthy();
    expect((screen.getByRole('button', { name: 'ابحث عن مكاني' }) as HTMLButtonElement).disabled).toBe(true); // #68-24: a stable name
    expect(screen.getByText('اكتب اسمك واسم أبيك للبحث.')).toBeTruthy();
    fireEvent.change(screen.getByLabelText(/^اسمك الأول/), { target: { value: 'سلمان' } });
    fireEvent.change(screen.getByLabelText(/^اسم أبيك/), { target: { value: 'خالد' } });
    fireEvent.change(screen.getByLabelText(/^اسم جدك/), { target: { value: 'سعد' } });
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'ابحث عن مكاني' })); });
    const m = fetch.mock.calls.find(c => String(c[0]).endsWith('join/match'))! as unknown[];
    expect(JSON.parse(String((m[1] as RequestInit).body))).toEqual({ token: TOKEN, name: { given: 'سلمان', father: 'خالد', grandfather: 'سعد', family: 'الاصطناعي' } });
    expect(await screen.findByRole('heading', { name: 'وجدنا مكانًا محتملًا لك' })).toBeTruthy();
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'اطلب التحقق' })); });
    expect(await screen.findByRole('heading', { name: 'التحقق من مكانك في الشجرة' })).toBeTruthy();
    expect(screen.getByText('السؤال ١ من ٣')).toBeTruthy();
    const input = screen.getByLabelText('ما الاسم الأول لوالدتك؟');
    fireEvent.change(input, { target: { value: 'خالد' } });
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'تحقّق' })); });
    expect(screen.getByRole('status').textContent).toBe('لم يتطابق الاسم. جرّب مرة أخرى.');
    fireEvent.change(input, { target: { value: 'هدى' } });
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'تحقّق' })); });
    expect(await screen.findByRole('heading', { name: 'تم التحقق' })).toBeTruthy();
    expect(await screen.findByRole('heading', { name: 'احفظ دخولك' })).toBeTruthy();
    expect(fetch.mock.calls.some(([url]) => url.endsWith('auth/logout'))).toBe(false);
  });

  it('shows recorded deaths in the family invitation statistics', async () => {
    vi.stubGlobal('fetch', vi.fn(() => reply({
      family: 'الاصطناعي', count: 7,
      overview: { tribe: null, about: null, stats: { total: 7, men: 4, women: 3, alive: 1, deceased: 2, registered: 1 } },
    })));
    render(<Root path="/f/ExampleFamily" search="" />);
    const deaths = await screen.findByText('المتوفون');
    expect(deaths.nextElementSibling?.textContent).toBe('٢');
    expect(screen.queryByText('الأحياء')).toBeNull();
  });

  it('family invitation statistics leave out the registered-members row; the other rows stay', async () => {
    vi.stubGlobal('fetch', vi.fn(() => reply({
      family: 'الاصطناعي', count: 7,
      overview: { tribe: null, about: null, stats: { total: 7, men: 4, women: 3, alive: 1, deceased: 2, registered: 1 } },
    })));
    render(<Root path="/f/ExampleFamily" search="" />);
    expect(await screen.findByText('أفراد الشجرة')).toBeTruthy(); // #154: shown as tiles
    expect(screen.getByText('الذكور').nextElementSibling?.textContent).toBe('٤');
    expect(screen.getByText('الإناث').nextElementSibling?.textContent).toBe('٣');
    expect(screen.queryByText('المسجّلون في قُربى')).toBeNull();
  });

  it('signs out a conflicting browser session and retries the same family match automatically', async () => {
    let signedIn = true;
    const fetch = vi.fn((url: string, _init?: RequestInit) => {
      if (url.includes('join/link/')) return reply({ family: 'الاصطناعي', count: 7 });
      if (url.endsWith('join/match')) return reply({ match: 'one' });
      if (url.endsWith('auth/logout')) {
        signedIn = false;
        return reply({ ok: true });
      }
      if (url.endsWith('join/claim')) {
        if (signedIn) return reply({ error: 'already_member' }, 409);
        return reply({ state: 'question', token: TOKEN, attempt: 0, question: 1, total: 1, prompt: 'ما الاسم الأول لوالدتك؟' });
      }
      return reply({}, 404);
    });
    vi.stubGlobal('fetch', fetch);
    render(<Root path="/f/ExampleFamily" search="" />);
    fireEvent.change(await screen.findByLabelText(/^اسمك الأول/), { target: { value: 'سلمان' } });
    fireEvent.change(screen.getByLabelText(/^اسم أبيك/), { target: { value: 'خالد' } });
    fireEvent.click(screen.getByRole('button', { name: 'ابحث عن مكاني' }));
    const verify = await screen.findByRole('button', { name: 'اطلب التحقق' });
    expect(signedIn).toBe(true);
    fireEvent.click(verify);
    expect(await screen.findByLabelText('ما الاسم الأول لوالدتك؟')).toBeTruthy();
    expect(signedIn).toBe(false);
    expect(fetch.mock.calls.map(([url]) => url.split('/').slice(-2).join('/')).slice(-3)).toEqual(['join/claim', 'auth/logout', 'join/claim']);
    const requests = fetch.mock.calls.filter(([url]) => url.endsWith('join/claim'));
    expect(requests).toHaveLength(2);
    expect(requests[1]?.[1]?.body).toBe(requests[0]?.[1]?.body);
  });

  it.each([false, true].flatMap(search => [{ google: true, password: false }, { google: false, password: true },
    { google: true, password: true }, { google: false, password: false }].map(methods => ({ ...methods, search }))))(
    'guides verified returning members (search $search, Google $google, password $password)', async ({ google, password, search }) => {
      vi.stubGlobal('fetch', vi.fn((url: string) => {
        if (url.endsWith('join/status')) return reply({ state: 'none' });
        if (url.includes('join/families')) return reply([{ name: 'الاصطناعي', tribe: 'قبيلة المثال', trees: 1 }]);
        if (url.includes('join/link/')) return reply({ family: 'الاصطناعي', count: 7 });
        if (url.endsWith('join/match')) return reply({ match: 'one' });
        if (url.endsWith('join/claim')) return reply({ state: 'question', token: TOKEN, attempt: 0, question: 1, total: 1, prompt: 'ما الاسم الأول لوالدتك؟' });
        if (url.endsWith('join/answer')) return reply(google || password ? { state: 'sign_in', google, password }
          : search ? { state: 'invite', guide: null } : { state: 'reopened' });
        return reply({}, 404);
      }));
      render(<Root path={search ? '/join' : '/f/ExampleFamily'} search="" />);
      if (search) {
        fireEvent.change(screen.getByLabelText(/^اسم العائلة/), { target: { value: 'الاصطناعي' } });
        fireEvent.click(screen.getByRole('button', { name: 'التالي' }));
        fireEvent.click(await screen.findByRole('button', { name: /من قبيلة المثال/ }));
      } else {
        expect((await screen.findByRole('link', { name: /لديك حساب في قُربى/ })).getAttribute('href')).toBe('/sign-in');
      }
      fireEvent.change(screen.getByLabelText(/^اسمك الأول/), { target: { value: 'سلمان' } });
      fireEvent.change(screen.getByLabelText(/^اسم أبيك/), { target: { value: 'خالد' } });
      fireEvent.click(screen.getByRole('button', { name: 'ابحث عن مكاني' }));
      fireEvent.click(await screen.findByRole('button', { name: 'اطلب التحقق' }));
      fireEvent.change(await screen.findByLabelText('ما الاسم الأول لوالدتك؟'), { target: { value: 'هدى' } });
      fireEvent.click(screen.getByRole('button', { name: 'تحقّق' }));
      if (google || password) {
        expect(await screen.findByRole('heading', { name: 'لديك حساب في قُربى' })).toBeTruthy();
        expect(screen.queryByRole('link', { name: 'تسجيل الدخول باستخدام Google' })?.getAttribute('href') ?? null)
          .toBe(google ? '/api/auth/google/start?mode=signin' : null);
        expect(screen.queryByRole('link', { name: 'ادخل بالبريد الإلكتروني وكلمة المرور' })?.getAttribute('href') ?? null)
          .toBe(password ? '/sign-in' : null);
      } else if (search) {
        expect(await screen.findByRole('heading', { name: 'اطلب دعوة شخصية' })).toBeTruthy();
      } else {
        expect(await screen.findByText('تم التحقق ودخلت إلى حسابك السابق.')).toBeTruthy();
      }
    },
  );

  it('clears an earlier wrong-answer message when a later attempt returns a conflict', async () => {
    let attempts = 0;
    const question = { state: 'question', token: TOKEN, attempt: 0, question: 1, total: 3, prompt: 'ما الاسم الأول لوالدتك؟' };
    vi.stubGlobal('fetch', vi.fn((url: string) => {
      if (url.includes('join/link/')) return reply({ family: 'الاصطناعي', count: 7 });
      if (url.endsWith('join/match')) return reply({ match: 'one' });
      if (url.endsWith('join/claim')) return reply(question);
      if (url.endsWith('join/answer')) return ++attempts === 1 ? reply({ ...question, attempt: 1 }) : reply({ error: 'already_claimed' }, 409);
      return reply({}, 404);
    }));
    render(<Root path="/f/ExampleFamily" search="" />);
    fireEvent.change(await screen.findByLabelText(/^اسمك الأول/), { target: { value: 'سلمان' } });
    fireEvent.change(screen.getByLabelText(/^اسم أبيك/), { target: { value: 'خالد' } });
    fireEvent.click(screen.getByRole('button', { name: 'ابحث عن مكاني' }));
    fireEvent.click(await screen.findByRole('button', { name: 'اطلب التحقق' }));
    fireEvent.change(await screen.findByLabelText(question.prompt), { target: { value: 'اسم مختلف' } });
    fireEvent.click(screen.getByRole('button', { name: 'تحقّق' }));
    expect(await screen.findByRole('status')).toBeTruthy();
    fireEvent.change(screen.getByLabelText(question.prompt), { target: { value: 'هدى' } });
    fireEvent.click(screen.getByRole('button', { name: 'تحقّق' }));
    expect(await screen.findByRole('alert')).toBeTruthy();
    expect(screen.queryByText('لم يتطابق الاسم. جرّب مرة أخرى.')).toBeNull();
  });

  it('shows the registered relative’s first name and relation when an invitation is needed', async () => {
    vi.stubGlobal('fetch', vi.fn((url: string) => {
      if (url.includes('join/link/')) return reply({ family: 'الاصطناعي', count: 7 });
      if (url.endsWith('join/match')) return reply({ match: 'parent' });
      if (url.endsWith('join/claim-child')) return reply({ state: 'invite', guide: { name: 'محمد', relation: 'ابن عمك' } });
      return reply({}, 404);
    }));
    render(<Root path={`/join/${TOKEN}`} search="" />);
    await screen.findByRole('heading', { name: 'شجرة آل الاصطناعي' });
    fireEvent.change(screen.getByLabelText(/^اسمك الأول/), { target: { value: 'ريم' } });
    fireEvent.change(screen.getByLabelText(/^اسم أبيك/), { target: { value: 'فهد' } });
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'ابحث عن مكاني' })); });
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'نعم، أنا ابنته' })); });
    expect(await screen.findByRole('heading', { name: 'اطلب دعوة شخصية' })).toBeTruthy();
    expect(screen.getByText('ابن عمك محمد')).toBeTruthy();
    expect(screen.queryByRole('heading', { name: 'احفظ دخولك' })).toBeNull();
  });

  it('D-094: several people share the names → it asks for the 4th name, then the 5th, and sends them in order', async () => {
    const answers = [{ match: 'many', ask: 4 }, { match: 'many', ask: 5 }, { match: 'one' }];
    const fetch = vi.fn((url: string) => {
      if (url.includes('join/link/')) return reply({ family: 'التجربة', count: 30 });
      if (url.endsWith('join/match')) return reply(answers.shift());
      return reply({}, 404);
    });
    vi.stubGlobal('fetch', fetch);
    render(<Root path={`/join/${TOKEN}`} search="" />);
    await screen.findByRole('heading', { name: 'شجرة آل التجربة' });
    fireEvent.change(screen.getByLabelText(/^اسمك الأول/), { target: { value: 'بدر' } });
    fireEvent.change(screen.getByLabelText(/^اسم أبيك/), { target: { value: 'محمد' } });
    fireEvent.change(screen.getByLabelText(/^اسم جدك/), { target: { value: 'عبدالله' } });
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'ابحث عن مكاني' })); });
    expect(screen.getByRole('status').textContent).toBe('يوجد في العائلة أكثر من شخص بهذه الأسماء. اكتب اسمك الرابع (والد جدك) ليتضح مكانك.');
    fireEvent.change(screen.getByLabelText('الاسم الرابع (والد جدك)'), { target: { value: 'سعد' } });
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'ابحث عن مكاني' })); });
    fireEvent.change(screen.getByLabelText('الاسم الخامس (جد جدك)'), { target: { value: 'خالد' } });
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'ابحث عن مكاني' })); });
    const sent = fetch.mock.calls.filter(c => String(c[0]).endsWith('join/match')).map(c => JSON.parse(String(((c as unknown[])[1] as RequestInit).body)).name.ancestors);
    expect(sent).toEqual([undefined, ['سعد'], ['سعد', 'خالد']]);
    expect(await screen.findByRole('heading', { name: 'وجدنا مكانًا محتملًا لك' })).toBeTruthy();
    expect(screen.getByText('بدر بن محمد بن عبدالله بن سعد بن خالد')).toBeTruthy();
  });

  it('offers a catalog tribe after a tree search misses and starts a family under the chosen tribe', async () => {
    const fetch = vi.fn((url: string) => url.includes('join/families') ? reply([{ name: 'آل البعيد', tribe: 'قبيلة المثال', trees: 0, suggested: true }])
      : url.endsWith('join/status') ? reply({ state: 'none' }) : url.endsWith('join/start') ? reply({ ok: true }) : reply([]));
    vi.stubGlobal('fetch', fetch);
    render(<Root path="/join" search="" />);
    fireEvent.change(screen.getByLabelText(/^اسم العائلة/), { target: { value: 'البعيد' } });
    fireEvent.click(screen.getByRole('button', { name: 'التالي' }));
    expect(await screen.findByRole('heading', { name: 'لم نجد شجرة لعائلة البعيد' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'إدخال بيانات العائلة يدويًا' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /عائلة آل البعيد.*من قبيلة المثال/ }));
    expect(screen.getByRole('heading', { name: 'اكتب اسمك' })).toBeTruthy();
    fireEvent.change(screen.getByLabelText(/^اسمك الأول/), { target: { value: 'زيد' } });
    fireEvent.change(screen.getByLabelText(/^اسم أبيك/), { target: { value: 'عمرو' } });
    fireEvent.click(screen.getByRole('button', { name: 'تابع إنشاء العائلة' }));
    fireEvent.click(screen.getByLabelText('ذكر'));
    fireEvent.click(screen.getByRole('button', { name: 'ابدأ شجرتي' }));
    expect(await screen.findByRole('heading', { name: 'أُنشئت شجرة عائلتك' })).toBeTruthy();
    const start = fetch.mock.calls.find(([url]) => url.endsWith('join/start'));
    expect(JSON.parse(String((start as unknown as [string, RequestInit])[1].body))).toMatchObject({ family: 'البعيد', tribe: 'قبيلة المثال', newFamily: true });
    expect(fetch.mock.calls.some(([url]) => url.endsWith('join/match'))).toBe(false);
  });

  it('owner\'s note (2026-11-17): matches show the tribes and a new family offers import and help', async () => {
    const fetch = vi.fn((url: string) => url.includes('join/families') ? reply([{ tribe: 'بني خالد', trees: 1 }, { tribe: 'تميم', trees: 2 }])
      : url.endsWith('join/status') ? reply({ state: 'none' }) : url.endsWith('join/match') ? reply({ match: 'none' }) : url.endsWith('join/start') ? reply({ ok: true }) : url.includes('join/tribes') ? reply([]) : reply({ google: false, password: true, mail: false }));
    vi.stubGlobal('fetch', fetch);
    render(<Root path="/join" search="" />);
    expect(screen.getByRole('list', { name: 'الخطوة ١ من ٤: العائلة' })).toBeTruthy(); // #68-20, #154 §6
    fireEvent.change(screen.getByLabelText(/^اسم العائلة/), { target: { value: 'الدخيل' } });
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'التالي' })); });
    expect(await screen.findByRole('heading', { name: 'في قُربى أكثر من عائلة باسم الدخيل' })).toBeTruthy();
    expect(screen.getByRole('button', { name: /من قبيلة تميم · ٢ أشجار/ })).toBeTruthy();
    // Not his: another tribe → a separate family with that tribe.
    fireEvent.click(screen.getByRole('button', { name: 'إنشاء عائلة جديدة' }));
    // #260 REC-06 (prototype UX02): with families found, a new tree is confirmed first (superseded direct step).
    fireEvent.click(screen.getByRole('button', { name: 'نعم، ليست أيًّا منها' }));
    expect((screen.getByRole('button', { name: 'التالي' }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(screen.getByLabelText('اسم القبيلة'), { target: { value: 'عنزة' } });
    fireEvent.click(screen.getByRole('button', { name: 'التالي' }));
    expect(screen.getByText(/في عائلة/).textContent).toContain('من عنزة');
    fireEvent.change(screen.getByLabelText(/^اسمك الأول/), { target: { value: 'زيد' } });
    fireEvent.change(screen.getByLabelText(/^اسم أبيك/), { target: { value: 'عمرو' } });
    fireEvent.click(screen.getByRole('button', { name: 'تابع إنشاء العائلة' }));
    expect(await screen.findByRole('heading', { name: 'أنشئ عائلتك' })).toBeTruthy();
    expect((screen.getByRole('button', { name: 'ابدأ شجرتي' }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getByLabelText('ذكر'));
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'ابدأ شجرتي' })); });
    expect(await screen.findByRole('heading', { name: 'أُنشئت شجرة عائلتك' })).toBeTruthy();
    const st = fetch.mock.calls.find(c => String(c[0]).endsWith('join/start'))! as unknown[];
    expect(JSON.parse(String((st[1] as RequestInit).body))).toMatchObject({ family: 'الدخيل', tribe: 'عنزة', newFamily: true });
    // #154 §1: the founder sees his tree first, then chooses where the people come from.
    expect(screen.getByRole('link', { name: 'افتح الشجرة' }).getAttribute('href')).toBe('/tree');
    fireEvent.click(screen.getByRole('button', { name: 'أضف أفراد العائلة' }));
    expect(screen.getByRole('link', { name: /ملف GEDCOM/ }).getAttribute('href')).toBe('/import');
    expect(screen.getByRole('link', { name: /ملف Excel/ }).getAttribute('href')).toBe('/import');
    expect(screen.getByRole('link', { name: /لدي صورة للشجرة/ }).getAttribute('href')).toBe('/help/tree-photo');
  });

  it('picking a family with its tribe searches within that tribe', async () => {
    const fetch = vi.fn((url: string) => url.includes('join/families') ? reply([{ tribe: 'بني خالد', trees: 1 }]) : url.endsWith('join/status') ? reply({ state: 'none' }) : url.endsWith('join/match') ? reply({ match: 'one' }) : reply([]));
    vi.stubGlobal('fetch', fetch);
    render(<Root path="/join" search="" />);
    fireEvent.change(screen.getByLabelText(/^اسم العائلة/), { target: { value: 'آل دخيل' } });
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'التالي' })); });
    expect(await screen.findByRole('heading', { name: 'وجدنا عائلة آل دخيل في قُربى' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /من قبيلة بني خالد/ }));
    fireEvent.change(screen.getByLabelText(/^اسمك الأول/), { target: { value: 'بدر' } });
    fireEvent.change(screen.getByLabelText(/^اسم أبيك/), { target: { value: 'خالد' } });
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'ابحث عن مكاني' })); });
    const m = fetch.mock.calls.find(c => String(c[0]).endsWith('join/match'))! as unknown[];
    expect(JSON.parse(String((m[1] as RequestInit).body))).toMatchObject({ family: 'آل دخيل', tribe: 'بني خالد' });
  });
});

describe('relatives answer «هل تعرف فلانًا؟»', () => {
  it('shows only what he typed and records the answer', async () => {
    const fetch = vi.fn((url: string) => url.endsWith('changes/pending') ? reply([]) : url.endsWith('claims/pending') ? reply([{ id: 'k1', nasab: 'سلمان بن خالد بن سعد', father: 'خالد', given: 'سلمان', targetId: 'p-salman' }]) : reply({ state: 'open' }));
    vi.stubGlobal('fetch', fetch);
    render(<Root path="/confirmations" search="" />);
    expect((await screen.findByText(/هل تعرف/)).textContent).toBe('هل تعرف سلمان بن خالد بن سعد؟ يقول إنه ابن خالد.');
    expect(screen.getByRole('link', { name: 'سلمان بن خالد بن سعد' }).getAttribute('href')).toBe('/tree/p-salman'); // owner's note 27
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'نعم، أعرفه' })); });
    expect((await screen.findByRole('status')).textContent).toBe('سُجّل جوابك. شكرًا لك.');
  });
});

