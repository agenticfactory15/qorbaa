import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AddRelativeSheet, DuplicateSheet, MotherSheet } from '../tree/TreeActions';

// Owner's report: his mother among his father's wives, a duplicate merged, her husband's children offered first.
const reply = (body: unknown, status = 200) => Promise.resolve(new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } }));
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });
const body = (c: unknown[]) => JSON.parse(String((c[1] as RequestInit).body));

describe('mother and duplicates (owner’s report)', () => {
  it('«أمه من زوجات أبيه»: lists the wives and records the one chosen', async () => {
    const fetch = vi.fn((url: string, init?: RequestInit) => init?.method === 'PUT' ? reply({ ok: true }) : reply([{ personId: 'w1', name: 'منيرة' }, { personId: 'w2', name: 'هيا' }]));
    vi.stubGlobal('fetch', fetch);
    const saved = vi.fn();
    render(<MotherSheet node={{ id: 'p1', name: 'بدر' }} onClose={() => undefined} onSaved={saved} />);
    expect(await screen.findByText('أيّ زوجات أبيه هي أمه؟')).toBeTruthy();
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'منيرة' })); });
    const put = fetch.mock.calls.find(c => (c[1] as RequestInit)?.method === 'PUT')! as unknown[];
    expect(String(put[0])).toBe('/api/persons/p1/mother');
    expect(body(put)).toEqual({ personId: 'w1' });
    expect(saved).toHaveBeenCalled();
  });

  it('adding «a son» to a wife first offers her husband’s sons who have no mother recorded', async () => {
    const fetch = vi.fn((url: string, init?: RequestInit) => String(url).includes('child-options') ? reply([{ personId: 'b1', name: 'بدر', gender: 'm' }, { personId: 'r1', name: 'ريم', gender: 'f' }]) : init?.method === 'PUT' ? reply({ ok: true }) : reply({}));
    vi.stubGlobal('fetch', fetch);
    render(<AddRelativeSheet node={{ id: 'w1', name: 'منيرة', gender: 'f' }} onClose={() => undefined} onAdded={() => undefined} />);
    fireEvent.click(await screen.findByRole('radio', { name: 'ابن' }));
    expect(await screen.findByText(/هل هو من أبناء زوجها المسجّلين في الشجرة؟/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'نعم، هي ريم' })).toBeNull(); // daughters only under «ابنة»
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'نعم، هو بدر' })); });
    const put = fetch.mock.calls.find(c => (c[1] as RequestInit)?.method === 'PUT')! as unknown[];
    expect([String(put[0]), body(put)]).toEqual(['/api/persons/b1/mother', { personId: 'w1' }]);
    expect(screen.getByText('سُجّلت منيرة أمًّا لـبدر.')).toBeTruthy();
  });

  it('«هذا الشخص مكرر»: choosing the real person sends the merge', async () => {
    const fetch = vi.fn((url: string) => String(url).includes('/same-as') ? reply({ state: 'applied' }) : reply([{ id: 'me', name: 'بدر', nasab: 'بدر بن علي', title: 'أنت', gender: 'm', alive: true, registered: true, saved: true, family: null, degree: 0 }]));
    vi.stubGlobal('fetch', fetch);
    const done = vi.fn();
    render(<DuplicateSheet node={{ id: 'dup', name: 'بدر' }} onClose={() => undefined} onDone={done} />);
    const hit = await screen.findByText('بدر بن علي', {}, { timeout: 2000 });
    await act(async () => { fireEvent.click(hit.closest('button')!); });
    const post = fetch.mock.calls.find(c => String(c[0]).includes('/same-as'))! as unknown[];
    expect([String(post[0]), body(post)]).toEqual(['/api/persons/dup/same-as', { personId: 'me' }]);
    expect(done).toHaveBeenCalledWith('applied');
  });
});

describe('«دمج» for the family moderator (owner, 2026-11-25)', () => {
  it('asks to confirm «سيُدمج السجلان الآن», then merges at once; no request to relatives is promised', async () => {
    const fetch = vi.fn((url: string) => String(url).includes('/same-as') ? reply({ state: 'applied', moderator: true }) : String(url).includes('/merge-mode') ? reply({ moderator: true })
      : reply([{ id: 'real', name: 'بدر', nasab: 'بدر بن علي', title: 'أخوك', gender: 'm', alive: true, registered: false, saved: false, family: null, degree: 1 }]));
    vi.stubGlobal('fetch', fetch);
    const done = vi.fn();
    render(<DuplicateSheet node={{ id: 'dup', name: 'بدر' }} onClose={() => undefined} onDone={done} />);
    const hit = await screen.findByText('بدر بن علي', {}, { timeout: 2000 });
    expect(await screen.findByText('أخوك · دمج')).toBeTruthy();
    await act(async () => { fireEvent.click(hit.closest('button')!); });
    expect(fetch.mock.calls.some(c => String(c[0]).includes('/same-as'))).toBe(false); // not before he confirms
    expect(screen.getByText(/سيُدمج السجلان الآن/)).toBeTruthy();
    expect(screen.queryByText(/سنطلب التأكيد/)).toBeNull();
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'دمج' })); });
    const post = fetch.mock.calls.find(c => String(c[0]).includes('/same-as'))! as unknown[];
    expect([String(post[0]), body(post)]).toEqual(['/api/persons/dup/same-as', { personId: 'real' }]);
    expect(done).toHaveBeenCalledWith('applied');
  });
});

describe('a child’s mother is chosen, never assumed (owner: a father may have two wives)', () => {
  it('adding a son to a man with one wife recorded: no wife preselected; the choice is sent', async () => {
    const fetch = vi.fn((url: string) => String(url).includes('child-options') ? reply([])
      : String(url).endsWith('/preview') ? reply({ outcome: 'will_create', relationText: 'ابن فهد', needsApproval: false, fingerprint: 'fp' })
      : reply({ personId: 'n1', name: 'سعود', alive: true }));
    vi.stubGlobal('fetch', fetch);
    render(<AddRelativeSheet node={{ id: 'f1', name: 'فهد', gender: 'm', spouses: [{ id: 'w1', name: 'ريم' }] }} onClose={() => undefined} onAdded={() => undefined} />);
    fireEvent.click(await screen.findByRole('radio', { name: 'ابن' }));
    expect(screen.getByRole('group', { name: 'من أمه؟' })).toBeTruthy();
    expect((screen.getByRole('radio', { name: 'ريم' }) as HTMLInputElement).checked).toBe(false);
    expect((screen.getByRole('radio', { name: 'زوجة أخرى غير مسجّلة، أو لا أعرف' }) as HTMLInputElement).checked).toBe(true);
    fireEvent.change(screen.getByRole('textbox', { name: 'الاسم الأول' }), { target: { value: 'سعود' } });
    await act(async () => { fireEvent.submit(document.querySelector('form')!); });
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'أكّد الإضافة' })); }); // WP2 (C2): saved only after review
    expect(body(fetch.mock.calls.find(c => String(c[0]).endsWith('/relatives'))! as unknown[])).not.toHaveProperty('otherParent');
    fireEvent.click(screen.getByRole('button', { name: 'أضف قريبًا آخر' }));
    fireEvent.click(screen.getByRole('radio', { name: 'ابن' }));
    fireEvent.click(screen.getByRole('radio', { name: 'ريم' }));
    fireEvent.change(screen.getByRole('textbox', { name: 'الاسم الأول' }), { target: { value: 'خالد' } });
    await act(async () => { fireEvent.submit(document.querySelector('form')!); });
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'أكّد الإضافة' })); });
    expect(body(fetch.mock.calls.filter(c => String(c[0]).endsWith('/relatives')).at(-1)! as unknown[])).toMatchObject({ otherParent: 'w1' });
  });

  it('D-169: reuses an existing matching record for the mother', async () => {
    const fetch = vi.fn((url: string, init?: RequestInit) => String(url).includes('/relatives') && init?.method === 'POST'
      ? (String(url).endsWith('/preview') ? reply({ outcome: 'will_link_existing', relationText: 'أم سعد', needsApproval: false, fingerprint: 'fp1', personId: 'w1' })
        : reply({ personId: 'w1', name: 'لولوه', matched: true }))
      : reply({ father: { personId: 'f1', name: 'خالد' }, mother: null, otherWivesOfFather: [], motherlessChildren: [], hidden: 0 }));
    vi.stubGlobal('fetch', fetch);
    const added = vi.fn();
    render(<AddRelativeSheet node={{ id: 's1', name: 'سعد', gender: 'm', hasFather: true }} onClose={() => undefined} onAdded={added} initial="mother" />);
    fireEvent.change(screen.getByLabelText('الاسم الأول'), { target: { value: 'لولوه' } });
    // Owner, 2026-11-24: the father is recorded, so whether she is his wife is asked first, never assumed.
    expect((await screen.findByRole('button', { name: 'أجب عن السؤال أعلاه أولًا' }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getByRole('radio', { name: 'نعم، زوجته' }));
    fireEvent.click(screen.getByRole('button', { name: 'ابحث عن القريب' }));
    // WP2 (C2, prototype D-267): the match is shown in the review; nothing is saved until «أكّد الربط».
    expect(await screen.findByText('وجدنا سجلًا مطابقًا. تُربط الصلة به، ولا يُنشأ سجل مكرر.')).toBeTruthy();
    expect(fetch.mock.calls.filter(c => c[1]?.method === 'POST' && !String(c[0]).endsWith('/preview'))).toHaveLength(0);
    fireEvent.click(screen.getByRole('button', { name: 'أكّد الربط' }));
    expect(await screen.findByText('رُبطت الصلة بالسجل الموجود.')).toBeTruthy();
    // superseded by prototype parity #265 (rel-done): the personal invitation POST made when the result shows is not a preview or a save
    const posts = fetch.mock.calls.filter(c => c[1]?.method === 'POST' && !String(c[0]).endsWith('/invite'));
    const previews = posts.filter(c => String(c[0]).endsWith('/preview')), saves = posts.filter(c => !String(c[0]).endsWith('/preview'));
    expect(previews.map(item => body(item).options.match)).toEqual(['search']);
    expect(saves.map(item => body(item).options.match)).toEqual(['search']); // the server links the match it showed
    expect(posts.map(item => body(item).options.spouseOfParent)).toEqual([true, true]);
    expect(saves.map(item => body(item).confirm)).toEqual([true]);
    expect(added).toHaveBeenCalledOnce();
  });

  it('D-169: explicitly adds a different relative with the same name', async () => {
    const fetch = vi.fn((url: string, init?: RequestInit) => String(url).includes('/relatives') && init?.method === 'POST'
      ? (!String(url).endsWith('/preview') ? reply({ personId: 'k2', name: 'سعد', alive: true })
        : body([url, init]).options.match === 'new' ? reply({ outcome: 'will_create', relationText: 'ابن خالد', needsApproval: false, fingerprint: 'fp2' })
        : reply({ outcome: 'will_link_existing', relationText: 'ابن خالد', needsApproval: false, fingerprint: 'fp1' }))
      : reply({ father: null, mother: null, otherWivesOfFather: [], motherlessChildren: [], hidden: 0 }));
    vi.stubGlobal('fetch', fetch);
    render(<AddRelativeSheet node={{ id: 'f1', name: 'خالد', gender: 'm' }} onClose={() => undefined} onAdded={() => undefined} initial="son" />);
    fireEvent.change(screen.getByLabelText('الاسم الأول'), { target: { value: 'سعد' } });
    fireEvent.click(screen.getByRole('button', { name: 'ابحث عن القريب' }));
    fireEvent.click(await screen.findByRole('button', { name: 'أضف شخصًا آخر بهذا الاسم' }));
    fireEvent.click(await screen.findByRole('button', { name: 'أكّد الإضافة' }));
    expect(await screen.findByText('أُضيف سعد إلى الشجرة.')).toBeTruthy();
    // superseded by prototype parity #265 (rel-done): the invitation POST made when the result shows is not a preview or a save
    const posts = fetch.mock.calls.filter(c => c[1]?.method === 'POST' && !String(c[0]).endsWith('/invite'));
    expect(posts.filter(c => String(c[0]).endsWith('/preview')).map(item => body(item).options.match)).toEqual(['search', 'new']);
    expect(posts.filter(c => !String(c[0]).endsWith('/preview')).map(item => body(item).options.match)).toEqual(['new']);
  });
});
