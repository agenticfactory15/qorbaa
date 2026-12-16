import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Root } from '../Root';
import { AddRelativeSheet, FactsSheet, InviteSheet } from '../tree/TreeActions';

// Adding relatives (FR-013) and invitations from any node or in bulk (FR-094, UX-SPEC §4 WhatsApp rules).
const reply = (body: unknown, status = 200) => Promise.resolve(new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } }));
const LINK = 'https://qurba.test/i/' + 'a'.repeat(43);
const TEXT = `السلام عليكم يا نورة، أدعوك إلى «قُربى» لنبقى على صلة ونعرف أخبار العائلة أولًا بأول. هذا رابطك الخاص: ${LINK} — فهد`;
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe('invite sheet', () => {
  it('the WhatsApp text equals the visible, editable preview; without the link sending explains itself', () => {
    render(<InviteSheet invite={{ personId: 'n', name: 'نورة', link: LINK, text: TEXT }} onClose={() => {}} />);
    const send = screen.getByRole('link', { name: 'أرسل عبر واتساب' });
    expect(send.getAttribute('href')).toBe(`https://wa.me/?text=${encodeURIComponent(TEXT)}`);
    expect(send.getAttribute('rel')).toBe('noopener');
    const box = screen.getByLabelText('نص الرسالة (يمكنك تعديله)');
    fireEvent.change(box, { target: { value: `${TEXT} حفظك الله` } });
    expect(screen.getByRole('link', { name: 'أرسل عبر واتساب' }).getAttribute('href')).toBe(`https://wa.me/?text=${encodeURIComponent(`${TEXT} حفظك الله`)}`);
    fireEvent.change(box, { target: { value: 'بلا رابط' } });
    expect(screen.queryByRole('link', { name: 'أرسل عبر واتساب' })).toBeNull();
    expect(screen.getByRole('button', { name: 'أعد الرابط إلى النص أولًا' }).getAttribute('aria-disabled')).toBe('true');
  });
});

describe('add a relative', () => {
  it('guards the button until relation and name exist, then offers the invitation', async () => {
    const fetch = vi.fn((url: string) => url.endsWith('/add-options')
      ? reply({ father: null, mother: null, motherlessChildren: [], otherWivesOfFather: [], hidden: 0 })
      : url.endsWith('/relatives/preview') ? reply({ outcome: 'will_create', relationText: 'ابن خالد', needsApproval: false, fingerprint: 'fp1' })
      : url.endsWith('/relatives') ? reply({ personId: 'p9', name: 'مازن', alive: true })
      : reply({ personId: 'p9', name: 'مازن', link: LINK, text: TEXT.replace('نورة', 'مازن') }));
    vi.stubGlobal('fetch', fetch);
    const added = vi.fn();
    render(<AddRelativeSheet node={{ id: 'k', name: 'خالد', gender: 'm' }} onClose={() => {}} onAdded={added} />);
    expect(screen.getByRole('button', { name: 'اختر صلته أولًا' })).toBeTruthy();
    expect(screen.getByLabelText('زوجة')).toBeTruthy();
    expect(screen.queryByLabelText('زوج')).toBeNull();
    fireEvent.click(screen.getByLabelText('ابن'));
    expect(screen.getByRole('button', { name: 'اكتب الاسم أولًا' })).toBeTruthy();
    fireEvent.change(screen.getByLabelText('الاسم الأول'), { target: { value: 'مازن' } });
    fireEvent.click(screen.getByLabelText('على قيد الحياة')); // #260 F3-06: life is chosen, never assumed
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'أضف' })); });
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'أكّد الإضافة' })); }); // saved only after review
    // WP2 (C2): the addition is previewed first, then saved with confirm and the preview's fingerprint.
    const sent = { relation: 'son', name: { given: 'مازن', father: '' }, alive: true, options: { match: 'search', ancestors: [] } }; // #260: shareFather only for siblings
    const pv = fetch.mock.calls.find(c => c[0] === '/api/persons/k/relatives/preview')! as unknown as [string, RequestInit];
    expect(JSON.parse(String(pv[1].body))).toEqual(sent);
    const call = fetch.mock.calls.find(c => c[0] === '/api/persons/k/relatives')! as unknown as [string, RequestInit];
    expect(JSON.parse(String(call[1].body))).toEqual({ ...sent, confirm: true, fingerprint: 'fp1' });
    expect(added).toHaveBeenCalled();
    // superseded by prototype parity #265 (rel-done): the personal invitation is a card with an editable text and a WhatsApp link, no longer a button opening a dialog
    expect(await screen.findByText('والآن، ادعه لينضم')).toBeTruthy();
    expect(((await screen.findByLabelText('نص الدعوة الشخصية')) as HTMLTextAreaElement).value).toContain(LINK);
  });

  it('owner’s review: no «أب» when he has a father, no «أم» when he has a mother; siblings need a parent', () => {
    const { unmount } = render(<AddRelativeSheet node={{ id: 'k', name: 'خالد', gender: 'm', hasFather: true, hasMother: false }} onClose={() => {}} onAdded={() => {}} />);
    expect(screen.queryByLabelText('أب')).toBeNull();
    expect(screen.getByLabelText('أم')).toBeTruthy();
    expect(screen.getByLabelText('أخ')).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'أضف قريبًا لـخالد' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'إغلاق' })).toBeTruthy();
    unmount();
    render(<AddRelativeSheet node={{ id: 'k', name: 'خالد', gender: 'm' }} onClose={() => {}} onAdded={() => {}} />);
    expect(screen.queryByLabelText('أخ')).toBeNull();
    expect(screen.getByText('لإضافة إخوة خالد أضف أباه أو أمه أولًا.')).toBeTruthy();
  });
});

describe('bulk invitations', () => {
  it('chooses relatives, then prepares one personal message each', async () => {
    const fetch = vi.fn()
      .mockReturnValueOnce(reply([
        { personId: 'a', name: 'عبدالله', father: 'إبراهيم', title: 'أبوك', degree: 1, invitedBefore: false },
        { personId: 'n', name: 'نورة', father: 'عبدالله', title: 'أختك', degree: 2, invitedBefore: true },
      ]))
      .mockReturnValueOnce(reply([{ personId: 'n', name: 'نورة', link: LINK, text: TEXT }]));
    vi.stubGlobal('fetch', fetch);
    render(<Root path="/invite" search="" />);
    expect(await screen.findByText(/دعوته من قبل/)).toBeTruthy();
    expect(screen.getByRole('button', { name: 'اختر أقاربك أولًا' })).toBeTruthy();
    fireEvent.click(screen.getByRole('checkbox', { name: /نورة/ }));
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'جهّز ١ رسالة' })); });
    expect(JSON.parse(fetch.mock.calls[1]![1].body)).toEqual({ personIds: ['n'] });
    const send = await screen.findByRole('link', { name: 'أرسل إلى نورة' });
    expect(send.getAttribute('href')).toBe(`https://wa.me/?text=${encodeURIComponent(TEXT)}`);
    const familyLink = 'https://qurba.test/f/ExampleFamily';
    const familyText = `ندعوك للانضمام إلى عائلة المثال في قُربى. ${familyLink}`;
    fetch.mockReturnValueOnce(reply({ suggestedSlug: 'SuggestedFamily', invite: null, canEdit: true, about: null, publishedAbout: false, aboutUpToDate: false }))
      .mockReturnValueOnce(reply({ available: true })) // #154: the proposed name is checked at once
      .mockReturnValueOnce(reply({ available: true }))
      .mockReturnValueOnce(reply({ slug: 'ExampleFamily', link: familyLink, text: familyText }));
    fireEvent.click(screen.getByRole('button', { name: 'ادعُ العائلة برابط واحد' }));
    const slug = await screen.findByLabelText('اسم رابط العائلة');
    expect((slug as HTMLInputElement).value).toBe('SuggestedFamily');
    fireEvent.change(slug, { target: { value: 'ExampleFamily' } });
    fireEvent.click(screen.getByRole('button', { name: 'تحقق من توفر الاسم' }));
    expect(await screen.findByText('اسم الرابط متاح.')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'أنشئ رابط دعوة العائلة' }));
    expect((await screen.findByRole('link', { name: 'شارك دعوة العائلة عبر واتساب' })).getAttribute('href')).toBe(`https://wa.me/?text=${encodeURIComponent(familyText)}`);
    expect(fetch.mock.calls[2]![0]).toBe('/api/family/share');
    expect(JSON.parse(fetch.mock.calls[5]![1].body)).toEqual({ slug: 'ExampleFamily' });
    expect(screen.getByText(/الرابط دائم/)).toBeTruthy();
  });
});

describe('a relative’s facts (D-104)', () => {
  it('links an existing relative without a saved family from the relationships section', async () => {
    const fetch = vi.fn((url: string, init?: RequestInit) => {
      if (url.endsWith('/facts')) return reply({ life: 'alive', birth: null, death: null, can: 'all',
        familyConnection: { node: 'husband', family: null, ancestors: [] } });
      if (url.endsWith('/relative-families')) return reply([{ id: 'family', name: 'آل المثال', tribe: null, home: false }]);
      const body = JSON.parse(String(init?.body));
      if (body.ancestors.length === 1) return reply({ error: 'relative_ask_name', ask: 3 }, 409);
      return reply({ matched: false, linkRequest: true });
    });
    vi.stubGlobal('fetch', fetch);
    const linked = vi.fn();
    const addRelative = vi.fn();
    render(<FactsSheet node={{ id: 'wife', name: 'ريم', gender: 'f' }} onClose={() => {}} onSaved={() => {}}
      onLinked={linked} onAddRelative={addRelative} />);
    fireEvent.click(await screen.findByRole('button', { name: 'أضف صلة قرابة' }));
    expect(addRelative).toHaveBeenCalledOnce();
    fireEvent.click(screen.getByRole('button', { name: 'اربط بشجرة العائلة' }));
    fireEvent.change(screen.getByLabelText('اسم عائلته'), { target: { value: 'آل المثال' } });
    fireEvent.click(screen.getByRole('button', { name: 'ابحث عن عائلته' }));
    fireEvent.change(await screen.findByLabelText('اسم الأب'), { target: { value: 'زيد' } });
    // Lead, owner ruling 2026-12-13 (D-293): matching a record in another family is one step that sends a link request
    // (that family accepts it); no «found» probe, and the request is sent with link: true.
    fireEvent.click(screen.getByRole('button', { name: 'أرسل طلب الربط' }));
    fireEvent.change(await screen.findByLabelText('اسم الجد'), { target: { value: 'سعد' } });
    expect(linked).not.toHaveBeenCalled();
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'أرسل طلب الربط' })); });
    expect(linked).toHaveBeenCalledExactlyOnceWith(false);
    expect(await screen.findByText(/أُرسل طلب الربط إلى عائلة آل المثال/)).toBeTruthy();
    const [url, init] = fetch.mock.lastCall!;
    expect(url).toBe('/api/persons/wife/family-connection');
    expect(JSON.parse(String(init?.body))).toEqual({ familyName: 'آل المثال', familyId: 'family', ancestors: ['زيد', 'سعد'], link: true });
  });
  it('links a relative to a chosen family without entering ancestor names', async () => {
    const fetch = vi.fn((url: string, _init?: RequestInit) => {
      if (url.endsWith('/facts')) return reply({ life: 'alive', birth: null, death: null, can: 'all',
        familyConnection: { node: 'grandmother', family: null, ancestors: [], linkedFamily: null } });
      if (url.endsWith('/relative-families')) return reply([{ id: 'family', name: 'آل المثال', tribe: null, home: false }]);
      return reply({ matched: false });
    });
    vi.stubGlobal('fetch', fetch);
    const linked = vi.fn();
    render(<FactsSheet node={{ id: 'grandmother', name: 'ريم', gender: 'f' }} onClose={() => {}}
      onSaved={() => {}} onLinked={linked} />);
    fireEvent.click(await screen.findByRole('button', { name: 'اربط بشجرة العائلة' }));
    fireEvent.change(screen.getByLabelText('اسم عائلته'), { target: { value: 'آل المثال' } });
    fireEvent.click(screen.getByRole('button', { name: 'ابحث عن عائلته' }));
    const save = await screen.findByRole('button', { name: 'اربط بالعائلة' });
    await act(async () => { fireEvent.click(save); });
    const [url, init] = fetch.mock.lastCall!;
    expect(url).toBe('/api/persons/grandmother/family-connection');
    expect(JSON.parse(String(init?.body))).toEqual({ familyName: 'آل المثال', familyId: 'family', ancestors: [''], link: true, familyOnly: true });
    expect(linked).toHaveBeenCalledExactlyOnceWith(false);
  });

  it('shows the relatives shortcut for a saved person match', async () => {
    vi.stubGlobal('fetch', vi.fn(() => reply({ life: 'alive', birth: null, death: null, can: 'all',
      familyConnection: { node: 'n', family: null, ancestors: [], linkedFamily: 'آل المثال', matchedRecord: true } })));
    render(<FactsSheet node={{ id: 'n', name: 'ريم', gender: 'f' }} onClose={() => {}} onSaved={() => {}} onLinked={() => {}} />);
    expect((await screen.findByRole('link', { name: 'أقاربي عبر العائلات' })).getAttribute('href')).toBe('/tree/family-connections');
    expect(screen.queryByText(/حُفظت العائلة/)).toBeNull();
  });

  // Owner note 2026-12-16: a son's family comes from his father, so editing him does not ask for it; a wife from another
  // family (no father in the tree) still has the field.
  it('asks for the family only when it does not come from the father', async () => {
    const names = { given: 'زيد', family: 'آل المثال', kunya: null, nickname: null };
    vi.stubGlobal('fetch', vi.fn(() => reply({ life: 'alive', birth: null, death: null, can: 'all', names, familyFromFather: true })));
    const { unmount } = render(<FactsSheet node={{ id: 's', name: 'زيد', gender: 'm' }} onClose={() => {}} onSaved={() => {}} />);
    expect(await screen.findByLabelText('الاسم الأول')).toBeTruthy();
    expect(screen.queryByLabelText(/^العائلة/)).toBeNull();
    unmount();
    vi.stubGlobal('fetch', vi.fn(() => reply({ life: 'alive', birth: null, death: null, can: 'all', names, familyFromFather: false })));
    render(<FactsSheet node={{ id: 'w', name: 'ريم', gender: 'f' }} onClose={() => {}} onSaved={() => {}} />);
    expect(await screen.findByLabelText(/^العائلة/)).toBeTruthy();
  });

  it('records a death with its year (Arabic digits accepted); a joined member offers only the death', async () => {
    const fetch = vi.fn((url: string, init?: RequestInit) => init?.method === 'PUT'
      ? reply({ life: 'deceased', birth: null, death: { calendar: 'hijri_umq', year: 1440 }, can: 'all' })
      : reply({ life: 'alive', birth: null, death: null, can: 'all' }));
    vi.stubGlobal('fetch', fetch);
    const saved = vi.fn();
    const { unmount } = render(<FactsSheet node={{ id: 'a', name: 'عبدالله', gender: 'm' }} onClose={() => {}} onSaved={saved} />);
    fireEvent.click(await screen.findByLabelText('متوفى، رحمه الله'));
    fireEvent.change(screen.getByLabelText('سنة الوفاة (اختياري)'), { target: { value: '١٤٤٠' } });
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'احفظ' })); });
    const put = fetch.mock.calls.find(c => (c[1] as RequestInit | undefined)?.method === 'PUT')! as unknown[];
    expect(put[0]).toBe('/api/persons/a/facts');
    expect(JSON.parse(String((put[1] as RequestInit).body))).toEqual({ life: 'deceased', birth: null, death: { calendar: 'hijri_umq', year: 1440 } });
    expect(saved).toHaveBeenCalled();
    unmount();
    vi.stubGlobal('fetch', vi.fn(() => reply({ life: 'alive', birth: null, death: null, can: 'death' })));
    render(<FactsSheet node={{ id: 'n', name: 'نورة', gender: 'f' }} onClose={() => {}} onSaved={() => {}} />);
    expect(await screen.findByLabelText('متوفاة، رحمها الله')).toBeTruthy();
    expect(screen.queryByLabelText('على قيد الحياة')).toBeNull();
    expect(screen.queryByLabelText('سنة الميلاد (اختياري)')).toBeNull();
  });
});

describe('the family connections list', () => {
  it('offers a read-only retry for a failed list request', async () => {
    const fetch = vi.fn()
      .mockReturnValueOnce(reply({ error: 'internal_error' }, 500))
      .mockReturnValueOnce(reply({ relatives: [{ id: 'father', name: 'زيد', relation: 'والد زوجتك', invitable: false }], changes: [], pending: [] }));
    vi.stubGlobal('fetch', fetch);
    render(<Root path="/tree/family-connections" search="" />);
    expect((await screen.findByRole('alert')).textContent).toBe('تعذّر تحميل قائمة الأقارب عبر العائلات.');
    fireEvent.click(screen.getByRole('button', { name: 'أعد تحميل القائمة' }));
    expect(await screen.findByText('والد زوجتك')).toBeTruthy();
    // Lead, owner ruling 2026-12-13 (D-293): the page also reads «طلبات الربط التي أرسلتها» (a read).
    expect(fetch.mock.calls.map(([url]) => url).filter(u => u !== '/api/persons/link-requests/mine')).toEqual(['/api/persons/limited-relatives', '/api/persons/limited-relatives']);
    expect(fetch.mock.calls.every(([, init]) => !init?.method || init.method === 'GET')).toBe(true);
  });

  it('asks for sign-in when the current session has ended', async () => {
    vi.stubGlobal('fetch', vi.fn(() => reply({ error: 'signed_out' }, 401)));
    render(<Root path="/tree/family-connections" search="" />);
    expect((await screen.findByRole('link', { name: 'سجّل الدخول' })).getAttribute('href')).toBe('/sign-in');
  });
});
