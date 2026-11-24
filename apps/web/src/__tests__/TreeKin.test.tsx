import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { Root } from '../Root';

// #83: «أقاربه» (counts first, names on demand) and «عرض ذريته كشجرة» with branches that open and close.
const reply = (body: unknown, status = 200) => Promise.resolve(new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } }));
const n = (id: string, name: string, gender: 'm' | 'f', title: string | null, extra = {}) => ({ id, name, gender, alive: true, registered: false, saved: false, title, ...extra });
const focus = {
  me: 'fahd',
  person: { ...n('fahd', 'فهد', 'm', 'أنت', { registered: true }), family: 'الاصطناعي', nasab: [n('fahd', 'فهد', 'm', 'أنت'), n('abd', 'عبدالله', 'm', 'أبوك')], path: [], counts: { sons: 2, daughters: 0, descendants: 3 }, mother: null, spouses: [] },
  grandfather: null, fatherId: 'abd', fatherGeneration: [n('abd', 'عبدالله', 'm', 'أبوك')], siblings: [n('fahd', 'فهد', 'm', 'أنت')],
  children: [{ ...n('s1', 'سعود', 'm', 'ابنك'), motherName: null, kids: 1 }, { ...n('s2', 'ماجد', 'm', 'ابنك'), motherName: null, kids: 0 }],
};
const g = (list: unknown[], hidden = 0) => ({ count: list.length, hidden, list });
const kin = {
  sons: g([n('child', 'سعود', 'm', 'ابنك')]), daughters: g([n('daughter', 'سارة', 'f', 'ابنتك')]),
  brothers: g([{ ...n('b1', 'بدر', 'm', 'أخوك'), half: 'لأب' }]), sisters: g([{ ...n('sis1', 'كريمة', 'f', 'أختك', { veiled: true }), half: null }]),
  paternalUncles: g([{ ...n('u1', 'سعد', 'm', 'عمك'), half: null }]), paternalAunts: g([]),
  maternalUncles: g([{ ...n('m1', 'ناصر', 'm', 'خالك'), half: null }]), maternalAunts: g([{ ...n('m2', 'منى', 'f', 'خالتك'), half: null }]),
};
const branch = { focus: 'fahd', me: 'fahd', top: 'fahd', canUp: true, collapsed: {}, nodes: [
  { ...n('fahd', 'فهد', 'm', 'أنت'), parent: null, depth: 0 }, { ...n('s1', 'سعود', 'm', 'ابنك'), parent: 'fahd', depth: 1 },
  { ...n('s2', 'ماجد', 'm', 'ابنك'), parent: 'fahd', depth: 1 }, { ...n('g1', 'تركي', 'm', 'حفيدك'), parent: 's1', depth: 2 },
] };
const route = vi.fn((url: string) => reply(String(url).includes('/kin/') ? kin : String(url).includes('/branch/') ? branch : focus));
beforeAll(() => { (globalThis as { __kinFetch?: boolean }).__kinFetch = true; });
afterAll(() => { delete (globalThis as { __kinFetch?: boolean }).__kinFetch; });
beforeEach(() => { Object.defineProperty(window, 'innerWidth', { configurable: true, value: 390 }); vi.stubGlobal('fetch', route); try { sessionStorage.clear(); } catch { /* */ } });
afterEach(() => { cleanup(); vi.unstubAllGlobals(); route.mockClear(); });

describe('#83', () => {
  it('«أقاربك»: the counts in one line first, each group opens to its names; shows a woman’s tree record under the substitute name', async () => {
    render(<Root path="/tree" search="" />);
    // D-151: «أقاربك» opens from the person's «المزيد».
    fireEvent.click(await screen.findByRole('button', { name: '⋯ المزيد' }));
    fireEvent.click(screen.getByRole('button', { name: 'أقاربك' }));
    expect(await screen.findByText('الأبناء والبنات ٢ · إخوتك وأخواتك ٢ · أعمامك وعماتك ١ · أخوالك وخالاتك ٢')).toBeTruthy();
    const siblings = screen.getByText(/^إخوتك وأخواتك/, { selector: 'summary' });
    fireEvent.click(siblings);
    expect(screen.getByRole('button', { name: /كريمة/ })).toBeTruthy();
    expect(screen.getByText(/أخ لأب/)).toBeTruthy();
  });

  it('opens an uncle from another family in restricted one-person view and loads his relatives', async () => {
    const uncle = n('m1', 'ناصر', 'm', 'خالك', { restricted: true, half: null });
    const remote = { ...focus, restricted: true, person: { ...focus.person, ...uncle } };
    const fetch = vi.fn((url: string) => {
      if (url.endsWith('/family-focus/m1')) return reply(remote);
      if (url.endsWith('/kin/m1')) return reply({ parents: g([n('g1', 'سالم', 'm', 'أبوك')]) });
      if (url.endsWith('/kin/fahd')) return reply({ ...kin, maternalUncles: g([uncle]), parents: g([n('abd', 'عبدالله', 'm', 'أبوك')]) });
      return route(url);
    });
    vi.stubGlobal('fetch', fetch);
    render(<Root path="/tree" search="" />);
    fireEvent.click(await screen.findByRole('button', { name: '⋯ المزيد' }));
    fireEvent.click(screen.getByRole('button', { name: 'أقاربك' }));
    const dialog = await screen.findByRole('dialog', { name: 'أقارب فهد' });
    expect(await within(dialog).findByText(/^الوالدان/, { selector: 'summary' })).toBeTruthy();
    fireEvent.click(within(dialog).getByText(/^أخوالك/, { selector: 'summary' }));
    fireEvent.click(within(dialog).getByRole('button', { name: /ناصر/ }));
    await screen.findByRole('heading', { name: 'ناصر' });
    expect(fetch).toHaveBeenCalledWith('/api/tree/family-focus/m1', expect.anything());
    fireEvent.click(screen.getByRole('button', { name: 'أقاربه' }));
    const remoteDialog = await screen.findByRole('dialog', { name: 'أقارب ناصر' });
    expect(await within(remoteDialog).findByText(/^الوالدان/, { selector: 'summary' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'رسم' })).toBeNull();
  });

  it('«عرض ذريته كشجرة» starts at him; a branch closes and opens, and stays closed while browsing', async () => {
    render(<Root path="/tree" search="" />);
    await screen.findByRole('heading', { name: 'فهد' });
    fireEvent.click(await screen.findByRole('button', { name: '⋯ المزيد' }));
    await act(async () => { fireEvent.click(await screen.findByRole('button', { name: 'ذريتك كشجرة' })); });
    expect(route.mock.calls.some(c => String(c[0]).includes('/branch/fahd?up=0'))).toBe(true);
    expect(await screen.findByText('ذرية فهد.', { exact: false })).toBeTruthy();
    expect(screen.getByRole('button', { name: /تركي/ })).toBeTruthy();
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: /اطوِ فرع سعود/ })); });
    expect(screen.queryByRole('button', { name: /تركي/ })).toBeNull();
    expect(screen.getByRole('button', { name: /افتح فرع سعود \(١ أبناء\)/ })).toBeTruthy();
    expect(JSON.parse(sessionStorage.getItem('qurba.tree.closed') ?? '[]')).toEqual(['s1']);
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: /افتح فرع سعود/ })); });
    expect(screen.getByRole('button', { name: /تركي/ })).toBeTruthy();
  });

  it('owner’s note 2026-11-24: «القائمة» has no fold option and lists branches closed in the drawing', async () => {
    sessionStorage.setItem('qurba.tree.closed', JSON.stringify(['s1']));
    render(<Root path="/tree" search="" />);
    fireEvent.click(await screen.findByRole('button', { name: 'قائمة' }));
    expect(await screen.findByRole('button', { name: /تركي/ })).toBeTruthy();
    expect(screen.queryByRole('button', { name: /^اطوِ/ })).toBeNull();
    expect(screen.queryByRole('button', { name: /^افتح/ })).toBeNull();
    expect(screen.queryByText(/اطوِ/)).toBeNull();
  });

  it('shows fold and open directly in الرسم even when only the root has children', async () => {
    const shallow = { ...branch, nodes: branch.nodes.slice(0, 3) };
    vi.stubGlobal('fetch', vi.fn((url: string) => String(url).includes('/branch/') ? reply(shallow) : route(url)));
    render(<Root path="/tree" search="" />);
    fireEvent.click(await screen.findByRole('button', { name: 'رسم' }));
    const fold = await screen.findByRole('button', { name: 'اطوِ الفروع' });
    expect(screen.getByRole('button', { name: /سعود بن فهد/ })).toBeTruthy();
    fireEvent.click(fold);
    expect(screen.queryByRole('button', { name: /سعود بن فهد/ })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'افتح الفروع' }));
    expect(screen.getByRole('button', { name: /سعود بن فهد/ })).toBeTruthy();
  });

  it('D-151: «سيرتك» is a link on the card only when there is one; writing it is in «المزيد»', async () => {
    let bio: unknown = { can: true, own: true, bio: null };
    vi.stubGlobal('fetch', vi.fn((url: string) => String(url).endsWith('/bio') ? reply(bio) : route(url)));
    const { unmount } = render(<Root path="/tree" search="" />);
    await screen.findByRole('heading', { name: 'فهد' });
    await act(async () => { await Promise.resolve(); });
    expect(screen.queryByRole('button', { name: 'سيرتك' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: '⋯ المزيد' }));
    expect(screen.getByRole('button', { name: 'اكتب سيرتك' })).toBeTruthy();
    unmount();
    bio = { can: true, own: true, bio: { body: 'وُلد في القرية.', refs: [], author: null, updatedAt: '2026-11-18', revisions: 1 } };
    render(<Root path="/tree" search="" />);
    fireEvent.click(await screen.findByRole('button', { name: 'سيرتك' }));
    expect(await screen.findByRole('dialog', { name: 'سيرة فهد' })).toBeTruthy();
    expect(screen.getByText('وُلد في القرية.')).toBeTruthy();
  });
});
