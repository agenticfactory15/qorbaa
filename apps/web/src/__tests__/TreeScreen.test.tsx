import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Root } from '../Root';

// Tree focus view (FR-012, D-068). services/api/test/tree.test.ts covers the data and privacy for real.
const reply = (body: unknown, status = 200) => Promise.resolve(new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } }));
const n = (id: string, name: string, gender: 'm' | 'f', title: string | null, extra = {}) => ({ id, name, gender, alive: true, registered: false, title, ...extra });
const me = {
  me: 'fahd',
  person: { ...n('fahd', 'فهد', 'm', 'أنت', { registered: true }), family: 'الاصطناعي', nasab: [n('fahd', 'فهد', 'm', 'أنت'), n('abd', 'عبدالله', 'm', 'أبوك'), n('ibr', 'إبراهيم', 'm', 'جدك لأبيك')],
    path: [], counts: { sons: 1, daughters: 1, descendants: 2 }, mother: { ...n('haya', 'هيا', 'f', 'أمك'), family: 'المثالي' }, spouses: [] },
  grandfather: n('ibr', 'إبراهيم', 'm', 'جدك لأبيك', { alive: false }),
  fatherId: 'abd',
  fatherGeneration: [n('saad', 'سعد', 'm', 'عمك'), n('abd', 'عبدالله', 'm', 'أبوك'), n('aunt', 'لطيفة', 'f', 'عمتك')],
  siblings: [n('fahd', 'فهد', 'm', 'أنت'), n('noura', 'نورة', 'f', 'أختك')],
  children: [{ ...n('s1', 'سعود', 'm', 'ابنك'), motherName: null, kids: 0 }, { ...n('d1', 'سارة', 'f', 'ابنتك'), motherName: null, kids: 0 }],
};
const khalid = { ...me, person: { ...me.person, ...n('khalid', 'خالد', 'm', 'ابن عمك'), nasab: [n('khalid', 'خالد', 'm', 'ابن عمك'), n('saad', 'سعد', 'm', 'عمك'), n('ibr', 'إبراهيم', 'm', 'جدك لأبيك')],
  path: [{ id: 'abd', name: 'عبدالله', title: 'أبوك' }, { id: 'ibr', name: 'إبراهيم', title: 'جدك لأبيك' }, { id: 'saad', name: 'سعد', title: 'عمك' }, { id: 'khalid', name: 'خالد', title: 'ابن عمك' }], mother: null,
  meeting: { up: 2, down: 2, ancestor: { id: 'ibr', name: 'إبراهيم', gender: 'm', title: 'جدك لأبيك' },
    mine: [{ id: 'abd', name: 'عبدالله', gender: 'm', title: 'أبوك' }], theirs: [{ id: 'saad', name: 'سعد', gender: 'm', title: 'عمك' }, { id: 'khalid', name: 'خالد', gender: 'm', title: 'ابن عمك' }] } },
  fatherId: 'saad', siblings: [n('khalid', 'خالد', 'm', 'ابن عمك')], children: [] };
afterEach(() => { cleanup(); vi.unstubAllGlobals(); try { localStorage.clear(); } catch { /* */ } });
beforeEach(() => { Object.defineProperty(window, 'innerWidth', { configurable: true, value: 390 }); }); // a phone: the focus view (D-068)

describe('tree focus view', () => {
  it('shows the nasab line, grandfather, father among his brothers, the person, siblings and children', async () => {
    vi.stubGlobal('fetch', vi.fn().mockReturnValueOnce(reply(me)));
    render(<Root path="/tree" search="" />);
    expect(await screen.findByRole('heading', { name: 'فهد' })).toBeTruthy();
    expect(screen.getByRole('navigation', { name: 'النسب' }).textContent).toBe('عائلة الاصطناعيفهدأنت بن عبدالله بن إبراهيماضغط اسم أي جد لترى أبناءه وبقية فرعه.'); // notes 7, 28
    expect(screen.getByText('أبوك وأعمامك وعماتك')).toBeTruthy();
    expect(screen.getByText('مسجّل في قُربى')).toBeTruthy();
    expect(screen.getByRole('button', { name: /هيا/ }).textContent).toContain('عائلة المثالي');
    expect(screen.getByRole('button', { name: 'أنا' }).hasAttribute('disabled')).toBe(true);
    expect(screen.getByRole('button', { name: 'رجوع' }).hasAttribute('disabled')).toBe(true);
  });

  it('keeps a masked daughter and opens her lineage card despite the old local display preference', async () => {
    localStorage.setItem('qurba-women', '0');
    const daughter = { ...me.children[0]!, id: 'masked', name: 'كريمة', gender: 'f' as const, title: 'ابنة عمك', veiled: true };
    const parent = { ...me, children: [daughter] };
    const masked = { ...me, person: { ...me.person, ...daughter, nasab: [daughter, me.person.nasab[0]!] } };
    try {
      vi.stubGlobal('fetch', vi.fn().mockReturnValueOnce(reply(parent)).mockReturnValueOnce(reply(masked)));
      render(<Root path="/tree" search="" />);
      const row = await screen.findByRole('button', { name: /^كريمة/ });
      await act(async () => { fireEvent.click(row); });
      expect(await screen.findByRole('heading', { name: 'كريمة' })).toBeTruthy();
      expect(screen.getByRole('navigation', { name: 'النسب' }).textContent).toContain('كريمة بنت فهد');
      expect(screen.queryByRole('button', { name: '⋯ المزيد' })).toBeNull();
    } finally {
      localStorage.removeItem('qurba-women');
    }
  });

  it('owner’s note 2026-11-24: on another person’s view every title stays relative to the viewer, not to the focused person', async () => {
    // The server sends both; the one-person view shows the viewer's own relation (title), never the focused person's.
    const rel = (x: ReturnType<typeof n>, focused: string) => ({ ...x, relationshipTitle: focused });
    const view = { ...khalid,
      grandfather: rel(n('ibr', 'إبراهيم', 'm', 'جدك لأبيك'), 'جدك لأبيك'),
      fatherGeneration: [rel(n('saad', 'سعد', 'm', 'عمك'), 'أبوك'), rel(n('abd', 'عبدالله', 'm', 'أبوك'), 'عمك')],
      siblings: [rel(n('khalid', 'خالد', 'm', 'ابن عمك'), 'أنت'), rel(n('sami', 'سامي', 'm', 'ابن عمك'), 'أخوك')],
      children: [{ ...rel(n('k1', 'زياد', 'm', 'ابن ابن عمك'), 'ابنك'), motherName: null, kids: 0 }] };
    vi.stubGlobal('fetch', vi.fn().mockReturnValueOnce(reply(view)));
    render(<Root path="/tree/00000000-0000-4000-8000-000000000001" search="" />);
    await screen.findByRole('heading', { name: 'خالد' });
    expect(screen.getByRole('button', { name: /^عبدالله/ }).textContent).toBe('عبداللهأبوك');
    expect(screen.getByRole('button', { name: /^سامي/ }).textContent).toBe('ساميابن عمك');
    expect(screen.getByRole('button', { name: /^زياد/ }).textContent).toContain('ابن ابن عمك');
    expect(document.querySelector('button.up')!.textContent).toContain('جده، جدك لأبيك');
    expect(screen.queryByText('عمه')).toBeNull();
    expect(screen.queryByText('أخوه')).toBeNull();
    expect(screen.queryByText('ابنه')).toBeNull();
  });

  it('owner’s note 2026-11-24: maternal uncles and aunts are not in the one-person view (they stay in «أقاربه»)', async () => {
    const withMaternal = { ...me, maternalGeneration: [n('m1', 'ناصر', 'm', 'خالك')] };
    vi.stubGlobal('fetch', vi.fn().mockReturnValueOnce(reply(withMaternal)));
    render(<Root path="/tree" search="" />);
    await screen.findByRole('heading', { name: 'فهد' });
    expect(screen.queryByText('أخوالك وخالاتك')).toBeNull();
    expect(screen.queryByRole('button', { name: /ناصر/ })).toBeNull();
  });

  it('owner’s note 2026-11-24: the person card has no «ادعُه إلى لقاء»', async () => {
    const rel = { ...khalid, person: { ...khalid.person, registered: true } };
    vi.stubGlobal('fetch', vi.fn((url: string) => String(url).includes('/profile') || String(url).includes('/persons/')
      ? reply({ personId: 'khalid', name: 'خالد', registered: true, blockedByMe: false, canBlock: true, phone: '+966500000000', city: null, birth: null })
      : reply(rel)));
    render(<Root path="/tree/00000000-0000-4000-8000-000000000001" search="" />);
    await screen.findByRole('heading', { name: 'خالد' });
    await act(async () => { await Promise.resolve(); });
    expect(screen.queryByRole('link', { name: 'ادعُه إلى لقاء' })).toBeNull();
    expect(screen.queryByText('ادعُه إلى لقاء')).toBeNull();
  });

  it('tapping a relative shows «صلة القرابة», and «رجوع» and «أنا» come back', async () => {
    const fetch = vi.fn().mockReturnValueOnce(reply(me)).mockReturnValueOnce(reply(khalid)).mockReturnValueOnce(reply(me));
    vi.stubGlobal('fetch', fetch);
    render(<Root path="/tree" search="" />);
    await screen.findByRole('heading', { name: 'فهد' });
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: /^سعد/ })); });
    expect(await screen.findByRole('heading', { name: 'خالد' })).toBeTruthy();
    expect(fetch.mock.calls[1]![0]).toBe('/api/tree/focus/saad');
    const card = screen.getByRole('heading', { name: 'خالد' }).closest('article')!;
    expect(within(card).getAllByText('ابن عمك')).toHaveLength(1);
    expect(within(card).queryByText('أبوك عبدالله')).toBeNull();
    expect(screen.queryByText(/الطريق إلي/)).toBeNull();
    fireEvent.click(within(card).getByRole('button', { name: '⋯ المزيد' }));
    expect(screen.queryByRole('button', { name: /الطريق إلي/ })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'صلة القرابة' }));
    const path = screen.getByRole('dialog', { name: 'صلة القرابة' });
    expect(within(path).getByText('ابن عمك', { selector: '.kin-hero-title' })).toBeTruthy();
    expect(within(path).getByText('تلتقيان عند إبراهيم، جدك لأبيك. بينك وبينه جيلان، وبين خالد وبينه جيلان.')).toBeTruthy();
    expect(within(within(path).getByRole('list', { name: /^خطّك/ })).getAllByRole('listitem').map(step => step.textContent)).toEqual(['عبداللهأبوك', 'أنت']);
    expect(within(within(path).getByRole('list', { name: /^خطّ خالد/ })).getAllByRole('listitem').map(step => step.textContent)).toEqual(['سعدعمك', 'خالدابن عمك']);
    fireEvent.click(within(path).getByRole('button', { name: 'إغلاق' }));
    // The card's compact box opens the same page.
    fireEvent.click(within(card).getByRole('button', { name: /ابن عمك.*صلة القرابة/ }));
    expect(screen.getByRole('dialog', { name: 'صلة القرابة' })).toBeTruthy();
    fireEvent.click(within(screen.getByRole('dialog', { name: 'صلة القرابة' })).getByRole('button', { name: 'إغلاق' }));
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'رجوع' })); });
    expect(await screen.findByRole('heading', { name: 'فهد' })).toBeTruthy();
  });

  it('owner’s note 2026-11-24: the fifth common ancestor in one box; the box opens «صلة القرابة» and the name is not a link', async () => {
    const relative = { ...khalid, person: { ...khalid.person, title: 'من ذرية أجدادك قبل ٥ أجيال',
      commonAncestor: { gender: 'm', generations: 5, person: { id: 'ancestor', name: 'ناصر' } } } };
    const fetch = vi.fn().mockReturnValueOnce(reply(relative));
    vi.stubGlobal('fetch', fetch);
    render(<Root path="/tree/00000000-0000-4000-8000-000000000001" search="" />);
    const line = await screen.findByText('تلتقيان عند جدّك الخامس، ناصر.');
    expect(screen.queryByRole('button', { name: 'ناصر' })).toBeNull();
    expect(within(line).queryByRole('button')).toBeNull();
    expect(screen.queryByText('من ذرية أجدادك قبل ٥ أجيال')).toBeNull();
    const box = line.closest('button')!;
    expect(box.textContent).toContain('صلة القرابة');
    fireEvent.click(box);
    expect(screen.getByRole('dialog', { name: 'صلة القرابة' })).toBeTruthy();
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it('«صلة القرابة» through a marriage lists the steps when there are no blood lines', async () => {
    const wife = { ...khalid, person: { ...khalid.person, ...n('w', 'ريم', 'f', 'زوجة ابن عمك'), meeting: null,
      path: [...khalid.person.path, { id: 'w', name: 'ريم', title: 'زوجة ابن عمك' }] } };
    vi.stubGlobal('fetch', vi.fn().mockReturnValueOnce(reply(wife)));
    render(<Root path="/tree/00000000-0000-4000-8000-000000000001" search="" />);
    fireEvent.click(await screen.findByRole('button', { name: /زوجة ابن عمك.*صلة القرابة/ }));
    const page = screen.getByRole('dialog', { name: 'صلة القرابة' });
    expect(within(page).getAllByRole('listitem').map(li => li.textContent)).toEqual(['أنت', 'عبداللهأبوك', 'إبراهيمجدك لأبيك', 'سعدعمك', 'خالدابن عمك', 'ريمزوجة ابن عمك']);
  });

  it('does not offer an ancestor name link when her name is masked', async () => {
    const relative = { ...khalid, person: { ...khalid.person,
      commonAncestor: { gender: 'f', generations: 5, person: null } } };
    vi.stubGlobal('fetch', vi.fn().mockReturnValueOnce(reply(relative)));
    render(<Root path="/tree/00000000-0000-4000-8000-000000000001" search="" />);
    const line = await screen.findByText('تلتقيان عند جدّتك الخامسة.');
    expect(within(line).queryByRole('button')).toBeNull();
  });

  it('opens a linked father from a local spouse’s one-person view with restricted navigation', async () => {
    // Titles are the viewer's (owner's note 2026-11-24); relationshipTitle is the wife's own relation and is not shown.
    const father = { ...n('remote-father', 'زيد', 'm', 'والد زوجتك'), relationshipTitle: 'أبوك', restricted: true };
    const mother = { ...n('remote-mother', 'هند', 'f', 'أم زوجتك'), relationshipTitle: 'أمك', restricted: true, family: null };
    const brother = { ...n('remote-brother', 'ناصر', 'm', 'أخو زوجتك'), relationshipTitle: 'أخوك', restricted: true };
    const daughter = { ...n('remote-daughter', 'سارة', 'f', 'بنت زوجتك'), relationshipTitle: 'ابنتك', restricted: true, motherName: null, kids: 0 };
    const wife = { ...me.person, ...n('wife', 'ريم', 'f', 'زوجتك'), mother };
    const spouse = { ...me, person: wife, fatherId: father.id, fatherGeneration: [father],
      siblings: [wife, brother], children: [daughter] };
    const remote = { ...me, restricted: true, person: { ...me.person, ...father, mother: null }, fatherId: null, fatherGeneration: [], children: [] };
    const fetch = vi.fn().mockReturnValueOnce(reply(spouse)).mockReturnValueOnce(reply(remote)).mockReturnValueOnce(reply(spouse));
    vi.stubGlobal('fetch', fetch);
    render(<Root path="/tree" search="" />);
    const link = await screen.findByRole('button', { name: /زيد أبوها/ }); // her father is the strip's current person
    const card = screen.getByRole('heading', { name: 'ريم' }).closest('article')!;
    const motherLink = within(card).getByRole('button', { name: /أمها هند أم زوجتك/ });
    const sibling = screen.getByRole('button', { name: /ناصر أخو زوجتك/ });
    const child = screen.getByRole('button', { name: /سارة بنت زوجتك/ });
    expect(screen.queryByText('أخوها')).toBeNull();
    expect(screen.queryByText('ابنتها')).toBeNull();
    expect(link.compareDocumentPosition(card) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(card.compareDocumentPosition(sibling) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(card.compareDocumentPosition(child) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(motherLink).toBeTruthy();
    expect(screen.queryByText('الأقارب المقرّبون عبر العائلات')).toBeNull();
    fireEvent.click(link);
    expect(await screen.findByRole('heading', { name: 'زيد' })).toBeTruthy();
    expect(fetch.mock.calls[1]![0]).toBe('/api/tree/family-focus/remote-father');
    expect(screen.queryByRole('button', { name: '⋯ المزيد' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'رسم' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'رجوع' }));
    expect(await screen.findByRole('heading', { name: 'ريم' })).toBeTruthy();
  });

  it('search shows nasab and relation, and opens the person', async () => {
    const hit = { ...n('khalid', 'خالد', 'm', 'ابن عمك'), nasab: 'خالد بن سعد بن إبراهيم', family: 'الاصطناعي', degree: 4 };
    const fetch = vi.fn().mockReturnValueOnce(reply(me)).mockReturnValueOnce(reply([hit])).mockReturnValueOnce(reply(khalid));
    vi.stubGlobal('fetch', fetch);
    render(<Root path="/tree" search="" />);
    await screen.findByRole('heading', { name: 'فهد' });
    fireEvent.click(screen.getByRole('button', { name: 'ابحث' }));
    fireEvent.change(screen.getByLabelText('اسم القريب'), { target: { value: 'خالد' } });
    const result = await screen.findByRole('button', { name: /خالد بن سعد بن إبراهيم/ }, { timeout: 2000 });
    expect(result.textContent).toContain('ابن عمك');
    await act(async () => { fireEvent.click(result); });
    expect(await screen.findByRole('heading', { name: 'خالد' })).toBeTruthy();
  });

  it('edits the current member’s own phone without rewriting its privacy', async () => {
    const profile = { birth: null, city: null, phone: '+966551234567', audiences: { phone: 'self', city: 'verified' }, audienceOptions: ['verified', 'self'] };
    const fetch = vi.fn((url: string, _init?: RequestInit) => url.endsWith('/profile/phone') ? reply({ ...profile, phone: '+966552345678' })
      : url.endsWith('/api/profile') ? reply(profile) : url.includes('/tree/focus/') ? reply(me) : reply({}));
    vi.stubGlobal('fetch', fetch);
    render(<Root path="/tree" search="" />);
    fireEvent.click(await screen.findByRole('button', { name: 'عدّل بياناتك' }));
    const dialog = within(screen.getByRole('dialog', { name: 'عدّل بياناتك' }));
    fireEvent.click(await dialog.findByRole('button', { name: /رقم جوالك/ }));
    expect((dialog.getByLabelText('رقم الجوال') as HTMLInputElement).value).toBe('+966551234567');
    fireEvent.change(dialog.getByLabelText('رقم الجوال'), { target: { value: '0552345678' } });
    fireEvent.click(dialog.getByRole('button', { name: 'احفظ التعديل' }));
    expect(await dialog.findByText('حُفظ تعديل بياناتك.')).toBeTruthy();
    expect(JSON.parse(String(fetch.mock.calls.find(([url]) => url.endsWith('/profile/phone'))?.[1]?.body))).toEqual({ phone: '0552345678' });
    fireEvent.click(dialog.getByRole('button', { name: 'أضف صلة قرابة' }));
    expect(await screen.findByRole('radio', { name: 'أم من الرضاع' })).toBeTruthy();
  });

  it('links an existing woman as a milk mother from the tree without creating a record', async () => {
    const aunt = { ...n('aunt', 'لطيفة', 'f', 'عمتك'), nasab: 'لطيفة بنت إبراهيم' };
    let saved = false;
    const fetch = vi.fn((url: string, _init?: RequestInit) => {
      if (url.endsWith('/milk-mother')) { saved = true; return reply({ state: 'confirmed' }); }
      if (url.includes('/tree/focus/')) return reply(saved ? { ...me, person: { ...me.person, milkMothers: [aunt] } } : me);
      return url.includes('/tree/search?') ? reply([aunt]) : reply({});
    });
    vi.stubGlobal('fetch', fetch);
    render(<Root path="/tree" search="" />);
    fireEvent.click(await screen.findByRole('button', { name: 'أضف قريبًا' }));
    fireEvent.click(screen.getByRole('radio', { name: 'أم من الرضاع' }));
    expect(screen.getByText(/أضفها أولًا بصلة النسب/)).toBeTruthy();
    expect(screen.getByLabelText('الاسم الأول')).toBeTruthy(); // smart name search is available before choosing the existing-tree shortcut
    fireEvent.click(screen.getByRole('button', { name: 'اختر من الشجرة' }));
    fireEvent.change(screen.getByLabelText('ابحث عن اسمها في الشجرة'), { target: { value: 'لطيفة' } });
    fireEvent.click(await screen.findByRole('button', { name: 'لطيفة بنت إبراهيم · عمتك' }));
    fireEvent.click(screen.getByRole('button', { name: 'اربطها كأم من الرضاع' }));
    expect(await screen.findByText('سُجّلت صلة الرضاع.')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'تم' }));
    expect(await screen.findByRole('button', { name: /أمك من الرضاع.*لطيفة/ })).toBeTruthy();
    expect(fetch.mock.calls.some(([url]) => url.includes('&gender=f'))).toBe(true);
    expect(JSON.parse(String(fetch.mock.calls.find(([url]) => url.endsWith('/persons/fahd/milk-mother'))?.[1]?.body))).toEqual({ personId: 'aunt' });
    expect(fetch.mock.calls.some(([url]) => url.endsWith('/relatives'))).toBe(false);
  });

  it('signed out', async () => {
    vi.stubGlobal('fetch', vi.fn().mockReturnValueOnce(reply({ error: 'signed_out' }, 401)));
    render(<Root path="/tree" search="" />);
    expect((await screen.findByRole('link', { name: 'الدخول' })).getAttribute('href')).toBe('/sign-in');
  });
});

describe('larger screens (FR-012)', () => {
  it('open on the drawn tree; the list by generation shows the same people; a tap opens the focus view', async () => {
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1280 });
    const branch = { focus: 'fahd', me: 'fahd', top: 'ibr', collapsed: {}, nodes: [
      { ...n('ibr', 'إبراهيم', 'm', 'جدك لأبيك'), parent: null, depth: 0 }, { ...n('abd', 'عبدالله', 'm', 'أبوك'), parent: 'ibr', depth: 1 },
      { ...n('fahd', 'فهد', 'm', 'أنت'), parent: 'abd', depth: 2 }, { ...n('noura', 'كريمة', 'f', 'أختك'), veiled: true, parent: 'abd', depth: 2 } ] };
    vi.stubGlobal('fetch', vi.fn((url: string) => url.includes('/branch/') ? reply(branch) : reply(me)));
    render(<Root path="/tree" search="" />);
    expect((await screen.findByRole('button', { name: 'رسم' })).getAttribute('aria-pressed')).toBe('true');
    expect(await screen.findByRole('button', { name: 'فهد بن عبدالله، أنت' })).toBeTruthy();
    expect(screen.getByRole('button', { name: /^كريمة بنت عبدالله/ })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'قائمة' }));
    expect(await screen.findByRole('heading', { name: 'الجيل الثالث (٢)' })).toBeTruthy();
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: /^كريمة بنت عبدالله/ })); });
    expect(screen.getByRole('button', { name: 'شخص واحد' }).getAttribute('aria-pressed')).toBe('true');
    // #68-9: the way back to where he was
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: '→ عُد إلى القائمة حيث كنت' })); });
    expect(screen.getByRole('button', { name: 'قائمة' }).getAttribute('aria-pressed')).toBe('true');
    expect(await screen.findByRole('heading', { name: 'الجيل الثالث (٢)' })).toBeTruthy();
    expect(screen.queryByRole('switch', { name: 'إظهار النساء' })).toBeNull();
  });
});

describe('D-126: tree tabs', () => {
  it('«الشجرة · الجدد · عائلتي»: new relatives with a count, and the family tools together', async () => {
    (globalThis as { __frameFetch?: boolean }).__frameFetch = true;
    try { localStorage.clear(); } catch { /* */ }
    const recent = [{ id: 'sal', name: 'سلمان', gender: 'm', title: 'حفيد عمك', nasab: 'سلمان بن خالد بن سعد', joined: true, at: new Date(Date.now() - 5 * 60_000).toISOString() }];
    vi.stubGlobal('fetch', vi.fn((url: string) => url.includes('/api/tree/recent') ? reply(recent) : url.includes('/api/tree/focus') ? reply({ ...me, person: { ...me.person, familyId: 'fam', tribe: null } })
      : url.includes('/api/groups/fam') ? reply({ id: 'fam', kind: 'family', name: 'الاصطناعي', generations: 3, founder: { personId: 'ibr', name: 'إبراهيم' }, stats: { total: 12, alive: 9, deceased: 3, men: 7, women: 5, registered: 4, cities: [] }, about: null, parent: null, subgroups: [] })
      : url.includes('/api/me') ? reply({ password: 'x' }) : reply({ items: [], unread: 0 })));
    render(<Root path="/tree" search="" />);
    const tab = await screen.findByRole('tab', { name: 'الجدد، ١ جديد' });
    await act(async () => { fireEvent.click(tab); });
    expect(screen.getByText('سلمان بن خالد بن سعد')).toBeTruthy();
    expect(screen.getByText('حفيد عمك · انضم')).toBeTruthy();
    expect(screen.getByText('قبل ٥ دقائق').getAttribute('datetime')).toBe(recent[0]!.at);
    await act(async () => { fireEvent.click(screen.getByRole('tab', { name: 'عائلتي' })); });
    expect(await screen.findByText('١٢ اسمًا في ٣ أجيال')).toBeTruthy();
    expect(screen.getByRole('link', { name: /اطبع الشجرة/ }).getAttribute('href')).toBe('/tree/print?root=fahd');
    expect(screen.getByRole('tab', { name: 'الجدد' })).toBeTruthy(); // seen
    delete (globalThis as { __frameFetch?: boolean }).__frameFetch;
    history.replaceState(null, '', '/');
  });
});

describe('owner, 2026-11-17: remove an unregistered person', () => {
  it('«احذفه من الشجرة» with a reason; not offered for himself', async () => {
    const other = { ...me, me: 'fahd', person: { ...me.person, id: '11111111-2222-3333-4444-555555555555', name: 'خطأ', registered: false, title: 'ابنك' }, children: [] };
    const fetch = vi.fn((url: string, _init?: RequestInit) => url.endsWith('/remove') ? reply({ state: 'applied' }) : url.includes('/api/tree/focus/11111111-2222-3333-4444-555555555555') ? reply(other) : reply(me));
    vi.stubGlobal('fetch', fetch);
    render(<Root path="/tree/11111111-2222-3333-4444-555555555555" search="" />);
   
    // D-151: corrections are in the person's «المزيد».
    fireEvent.click(await screen.findByRole('button', { name: '⋯ المزيد' }));
    const rm = await screen.findByRole('button', { name: 'احذفه من الشجرة' });
    await act(async () => { fireEvent.click(rm); });
    fireEvent.click(screen.getByLabelText('ليس من العائلة'));
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'احذف خطأ' })); });
    expect(JSON.parse(fetch.mock.calls.find(c => String(c[0]).endsWith('/remove'))![1]!.body as string)).toEqual({ reason: 'ليس من العائلة' });
    expect(await screen.findByText('حُذف خطأ من الشجرة.')).toBeTruthy();
  });
});
