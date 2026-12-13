import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Root } from '../Root';

// Profile completion (UX-SPEC §8.1 steps 4–5, FR-007, D-060, D-063, D-064). services/api/test/profile.test.ts covers the API for real.
const reply = (body: unknown, status = 200) => Promise.resolve(new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } }));
const base = (over = {}) => ({
  gender: 'm', givenName: 'فهد', birth: null, city: null, phone: null, audiences: { phone: 'verified', city: 'verified' },
  audienceOptions: ['verified', 'close', 'self'], mother: null, spouses: [], milkMothers: [], maternalUncles: [],
  personId: 'p1',
  completion: {
    percent: 15, done: ['father', 'sisters'], missing: ['birth', 'city', 'phone', 'mother', 'brothers', 'spouse', 'children', 'paternal_uncles', 'paternal_aunts', 'maternal_uncles', 'maternal_aunts'], relatives: { joined: 0, total: 2 },
    items: [
      { key: 'birth', group: 'self', state: 'missing', weight: 0, declarable: false }, { key: 'city', group: 'self', state: 'missing', weight: 0, declarable: false },
      { key: 'phone', group: 'self', state: 'missing', weight: 0, declarable: false }, { key: 'father', group: 'family', state: 'done', weight: 1, declarable: false },
      { key: 'mother', group: 'family', state: 'missing', weight: 0, declarable: false }, { key: 'brothers', group: 'family', state: 'missing', count: 0, weight: 0, declarable: true },
      { key: 'sisters', group: 'family', state: 'done', count: 1, weight: 1, declarable: true }, { key: 'spouse', group: 'family', state: 'missing', count: 0, weight: 0, declarable: true },
      { key: 'children', group: 'family', state: 'missing', count: 0, weight: 0, declarable: true },
      { key: 'paternal_uncles', group: 'family', state: 'missing', count: 0, weight: 0, declarable: true },
      { key: 'paternal_aunts', group: 'family', state: 'missing', count: 0, weight: 0, declarable: true },
      { key: 'maternal_uncles', group: 'family', state: 'missing', count: 0, weight: 0, declarable: true },
      { key: 'maternal_aunts', group: 'family', state: 'missing', count: 0, weight: 0, declarable: true },
    ],
    next: 'birth', self: { done: 0, total: 3 }, family: { done: 2, total: 10 }, invites: { joined: 0, total: 2 },
  }, ...over,
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe('profile completion', () => {
  it('every question can be skipped, and the end shows the private indicator', async () => {
    vi.stubGlobal('fetch', vi.fn().mockReturnValueOnce(reply(base())));
    render(<Root path="/profile/complete" search="" />);
    expect(await screen.findByRole('heading', { name: 'سنة ميلادك' })).toBeTruthy();
    for (const h of ['مدينتك', 'رقم جوالك', 'لتزداد صلتك بأخوالك وأنسابك']) {
      fireEvent.click(screen.getAllByRole('button', { name: 'تخطَّ' })[0]!);
      expect(screen.getByRole('heading', { name: h })).toBeTruthy();
    }
    fireEvent.click(screen.getByRole('button', { name: 'التالي' }));
    // superseded by prototype parity #265 (completion): the summary heading is «أصبحت أقرب إلى عائلتك»
    expect(screen.getByRole('heading', { name: 'أصبحت أقرب إلى عائلتك' })).toBeTruthy();
    // D-119 / D-273(6): one score over his details and his 13 items, explained; joining shown apart.
    expect(screen.getByText('اكتمال ملفك وعائلتك ١٥٪')).toBeTruthy();
    expect(screen.getByText(/اكتمل ٢ من ١٣ بندًا ينطبق عليك/)).toBeTruthy();
    // Lead, owner ruling 2026-12-13: the «انضمام أقاربك» box and «ليس لي إخوة» are gone; a category is closed with «مكتمل».
    expect(screen.queryByText(/انضمام أقاربك/)).toBeNull();
    expect(screen.getByText(/أخواتك \(١\)/)).toBeTruthy();
    expect(screen.getAllByRole('button', { name: 'مكتمل' }).length).toBeGreaterThan(0);
    expect(screen.getByRole('progressbar').getAttribute('aria-valuenow')).toBe('15');
  });

  it('a man is not offered «المحارم والنساء فقط»; a woman is', async () => {
    vi.stubGlobal('fetch', vi.fn().mockReturnValueOnce(reply(base({ birth: { calendar: 'greg', year: 1990 } }))));
    render(<Root path="/profile/complete" search="" />);
    expect(await screen.findByRole('heading', { name: 'مدينتك' })).toBeTruthy();
    expect(screen.queryByLabelText('المحارم والنساء فقط')).toBeNull();
    cleanup();
    vi.stubGlobal('fetch', vi.fn().mockReturnValueOnce(reply(base({ gender: 'f', givenName: 'نورة', birth: { calendar: 'greg', year: 1990 }, audienceOptions: ['verified', 'close', 'mahrams_women', 'self'] }))));
    render(<Root path="/profile/complete" search="" />);
    expect(await screen.findByLabelText('المحارم والنساء فقط')).toBeTruthy();
  });

  it('saves the birth year with Arabic digits and the phone with its audience', async () => {
    const responses = [
      () => reply(base({ city: 'الرياض' })),
      () => reply(base({ city: 'الرياض', birth: { calendar: 'hijri_umq', year: 1410 } })),
      () => reply({ error: 'phone_invalid' }, 400),
      () => reply(base({ city: 'الرياض', birth: { calendar: 'hijri_umq', year: 1410 }, phone: '+966551234567', audiences: { phone: 'self', city: 'verified' } })),
    ];
    const fetch = vi.fn((url: string, _init?: RequestInit) => url.includes('/locations/') ? reply([]) : responses.shift()!());
    vi.stubGlobal('fetch', fetch);
    render(<Root path="/profile/complete" search="" />);
    fireEvent.change(await screen.findByLabelText('السنة'), { target: { value: '١٤١٠' } });
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'احفظ وتابع' })); });
    expect(JSON.parse(String(fetch.mock.calls.find(([url]) => url.endsWith('/birth'))?.[1]?.body))).toEqual({ calendar: 'hijri_umq', year: 1410 });
    expect(screen.getByRole('heading', { name: 'مدينتك' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'تخطَّ' }));
    fireEvent.change(screen.getByLabelText('رقم الجوال'), { target: { value: '12' } });
    fireEvent.click(screen.getByLabelText('أنا فقط'));
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'احفظ وتابع' })); });
    expect((await screen.findByRole('alert')).textContent).toContain('رقم جوال صحيحًا');
    fireEvent.change(screen.getByLabelText('رقم الجوال'), { target: { value: '0551234567' } });
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'احفظ وتابع' })); });
    expect(JSON.parse(String(fetch.mock.calls.filter(([url]) => url.endsWith('/phone')).at(-1)?.[1]?.body))).toEqual({ phone: '0551234567', audience: 'self' });
    expect(screen.getByRole('heading', { name: 'لتزداد صلتك بأخوالك وأنسابك' })).toBeTruthy();
  });

  it('defaults to Saudi Arabia and saves the selected city without setting a privacy override', async () => {
    const cairo = { id: 360630, country: 'EG', name: 'القاهرة', region: 'محافظة القاهرة' };
    const fetch = vi.fn((url: string, _init?: RequestInit) => {
      if (url.endsWith('/locations/countries')) return reply([{ code: 'SA', name: 'السعودية' }, { code: 'EG', name: 'مصر' }]);
      if (url.includes('/locations/cities')) return reply(url.includes('country=EG') ? [cairo] : []);
      if (url.endsWith('/profile/city')) return reply(base({ city: 'القاهرة، مصر', citySelection: cairo }));
      return reply(base({ birth: { calendar: 'greg', year: 1990 } }));
    });
    vi.stubGlobal('fetch', fetch);
    render(<Root path="/profile/complete" search="" />);
    const country = await screen.findByRole('combobox', { name: 'الدولة' }) as HTMLSelectElement;
    expect(country.value).toBe('SA');
    await screen.findByRole('option', { name: 'مصر' });
    fireEvent.change(country, { target: { value: 'EG' } });
    const search = screen.getByRole('combobox', { name: 'ابحث عن مدينة' });
    expect((screen.getByRole('button', { name: 'اختر مدينة أولًا' }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(search, { target: { value: 'قاهره' } });
    fireEvent.click(await screen.findByRole('option', { name: /^القاهرة/ }));
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'احفظ وتابع' })); });
    const body = fetch.mock.calls.find(([url]) => url.endsWith('/profile/city'))?.[1]?.body;
    expect(JSON.parse(String(body))).toEqual({ cityId: cairo.id });
    expect(screen.getByRole('heading', { name: 'رقم جوالك' })).toBeTruthy();
  });

  it('edits a saved birth year and phone from the profile summary', async () => {
    const profile = base({ birth: { calendar: 'greg', year: 1990 }, phone: '+966551234567', audiences: { city: 'verified', phone: 'self' } });
    const fetch = vi.fn((url: string, _init?: RequestInit) => url.endsWith('/profile/birth')
      ? reply({ ...profile, birth: { calendar: 'greg', year: 1991 } }) : reply(profile));
    vi.stubGlobal('fetch', fetch);
    history.replaceState(null, '', '/profile/complete?summary=1');
    try {
      render(<Root path="/profile/complete" search="?summary=1" />);
      const editor = within(await screen.findByRole('region', { name: 'عدّل بياناتك' }));
      fireEvent.click(editor.getByRole('button', { name: /سنة ميلادك/ }));
      expect((editor.getByLabelText('السنة') as HTMLInputElement).value).toBe('١٩٩٠');
      expect((editor.getByLabelText('ميلادي') as HTMLInputElement).checked).toBe(true);
      fireEvent.change(editor.getByLabelText('السنة'), { target: { value: '١٩٩١' } });
      fireEvent.click(editor.getByRole('button', { name: 'احفظ التعديل' }));
      expect(await editor.findByText('حُفظ تعديل بياناتك.')).toBeTruthy();
      expect(editor.getByRole('button', { name: /سنة ميلادك.*١٩٩١/ })).toBeTruthy();
      fireEvent.click(editor.getByRole('button', { name: /رقم جوالك/ }));
      expect((editor.getByLabelText('رقم الجوال') as HTMLInputElement).value).toBe('+966551234567');
      expect((editor.getByLabelText('أنا فقط') as HTMLInputElement).checked).toBe(true);
      expect(JSON.parse(String(fetch.mock.calls.find(([url]) => url.endsWith('/birth'))?.[1]?.body))).toEqual({ calendar: 'greg', year: 1991 });
    } finally { history.replaceState(null, '', '/'); }
  });

  it('offers to add a milk mother outside the tree after explaining how to add a blood relative', async () => {
    const profile = base({ birth: { calendar: 'greg', year: 1990 }, city: 'جدة', phone: '+966551234567' });
    const fetch = vi.fn((url: string, _init?: RequestInit) => url.endsWith('/profile/kin/preview')
      ? reply({ outcome: 'will_create', relationText: 'أمك من الرضاع لطيفة', needsApproval: false, fingerprint: 'kfp_mm' })
      : url.endsWith('/profile/kin')
      ? reply({ ...profile, milkMothers: [{ given: 'لطيفة', alive: null, confirmed: true }] }) : reply(profile));
    vi.stubGlobal('fetch', fetch);
    render(<Root path="/profile/complete" search="" />);
    fireEvent.click(await screen.findByRole('button', { name: 'أضف أمك من الرضاع' }));
    expect(screen.getByText(/أضفها أولًا بصلة النسب/)).toBeTruthy();
    expect(screen.getByRole('button', { name: 'اختر من الشجرة' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'أضف امرأة غير موجودة في الشجرة' }));
    fireEvent.change(screen.getByLabelText('اسم أمك من الرضاع'), { target: { value: 'لطيفة' } });
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'أضف أمك من الرضاع' })); });
    fireEvent.click(await screen.findByRole('button', { name: 'أكّد الإضافة' }));
    expect(await screen.findByText('سُجّلت صلة الرضاع.')).toBeTruthy();
    expect(JSON.parse(String(fetch.mock.calls.find(([url]) => url.endsWith('/profile/kin'))?.[1]?.body))).toEqual({
      kind: 'milk_mother', name: { given: 'لطيفة' }, alive: null, confirm: true, fingerprint: 'kfp_mm',
    });
  });

  it('adding a deceased mother offers a maternal uncle (D-064)', async () => {
    const done = { birth: { calendar: 'greg', year: 1990 }, city: 'جدة', phone: '+966551234567' };
    const fetch = vi.fn()
      .mockReturnValueOnce(reply(base(done)))
      .mockReturnValueOnce(reply({ outcome: 'will_create', relationText: 'والدتك هيا محمد', needsApproval: false, fingerprint: 'kfp_m' }))
      .mockReturnValueOnce(reply(base({ ...done, mother: { given: 'هيا', alive: false, confirmed: true } })));
    vi.stubGlobal('fetch', fetch);
    render(<Root path="/profile/complete" search="" />);
    fireEvent.click(await screen.findByRole('button', { name: 'أضف والدتك' }));
    fireEvent.change(screen.getByLabelText('اسم والدتك'), { target: { value: 'هيا' } });
    fireEvent.change(screen.getByLabelText('اسم أبيها'), { target: { value: 'محمد' } });
    fireEvent.click(screen.getByLabelText('متوفاة رحمها الله'));
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'أضف والدتك' })); });
    await act(async () => { fireEvent.click(await screen.findByRole('button', { name: 'أكّد الإضافة' })); });
    expect(JSON.parse(fetch.mock.calls[2]![1].body)).toEqual({ kind: 'mother', name: { given: 'هيا', father: 'محمد' }, alive: false, confirm: true, fingerprint: 'kfp_m' });
    expect(await screen.findByRole('button', { name: 'أضف أحد أخوالك' })).toBeTruthy();
    expect(screen.getByText('والدتك: هيا')).toBeTruthy();
  });
});
