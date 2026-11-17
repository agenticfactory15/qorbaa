import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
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
  path: [{ id: 'abd', name: 'عبدالله', title: 'أبوك' }, { id: 'ibr', name: 'إبراهيم', title: 'جدك لأبيك' }, { id: 'saad', name: 'سعد', title: 'عمك' }, { id: 'khalid', name: 'خالد', title: 'ابن عمك' }], mother: null },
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

  it('«النساء» hides women and still counts them', async () => {
    vi.stubGlobal('fetch', vi.fn().mockReturnValueOnce(reply(me)));
    render(<Root path="/tree" search="" />);
    await screen.findByRole('heading', { name: 'فهد' });
    fireEvent.click(screen.getByRole('switch'));
    expect(screen.queryByRole('button', { name: /^لطيفة/ })).toBeNull();
    expect(screen.queryByRole('button', { name: /^سارة/ })).toBeNull();
    expect(screen.getAllByText(/مخفية/).map(e => e.textContent)).toEqual(['وامرأة مخفية', 'وامرأة مخفية', 'وبنت مخفية']);
  });

  it('tapping a relative shows the path to him, and «رجوع» and «أنا» come back', async () => {
    const fetch = vi.fn().mockReturnValueOnce(reply(me)).mockReturnValueOnce(reply(khalid)).mockReturnValueOnce(reply(me));
    vi.stubGlobal('fetch', fetch);
    render(<Root path="/tree" search="" />);
    await screen.findByRole('heading', { name: 'فهد' });
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: /^سعد/ })); });
    expect(await screen.findByRole('heading', { name: 'خالد' })).toBeTruthy();
    expect(fetch.mock.calls[1]![0]).toBe('/api/tree/focus/saad');
    expect(screen.getByText(/الطريق إليه/).textContent).toBe('الطريق إليه: أنت ← أبوك عبدالله ← جدك لأبيك إبراهيم ← عمك سعد ← ابن عمك خالد');
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'رجوع' })); });
    expect(await screen.findByRole('heading', { name: 'فهد' })).toBeTruthy();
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
      { ...n('fahd', 'فهد', 'm', 'أنت'), parent: 'abd', depth: 2 }, { ...n('noura', 'نورة', 'f', 'أختك'), parent: 'abd', depth: 2 } ] };
    vi.stubGlobal('fetch', vi.fn((url: string) => url.includes('/branch/') ? reply(branch) : reply(me)));
    render(<Root path="/tree" search="" />);
    expect((await screen.findByRole('tab', { name: 'الشجرة' })).getAttribute('aria-selected')).toBe('true');
    expect(await screen.findByRole('button', { name: 'فهد بن عبدالله، أنت' })).toBeTruthy();
    fireEvent.click(screen.getByRole('tab', { name: 'القائمة' }));
    expect(await screen.findByRole('heading', { name: 'الجيل الثالث (٢)' })).toBeTruthy();
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: /^نورة بنت عبدالله/ })); });
    expect(screen.getByRole('tab', { name: 'شخص واحد' }).getAttribute('aria-selected')).toBe('true');
    // #68-9: the way back to where he was
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: '→ عُد إلى القائمة حيث كنت' })); });
    expect(screen.getByRole('tab', { name: 'القائمة' }).getAttribute('aria-selected')).toBe('true');
    expect(await screen.findByRole('heading', { name: 'الجيل الثالث (٢)' })).toBeTruthy();
    // #68-26: the women switch says it only changes this view
    expect(screen.getByRole('switch', { name: 'إظهار النساء' }).getAttribute('aria-describedby')).toBe('women-note');
  });
});
