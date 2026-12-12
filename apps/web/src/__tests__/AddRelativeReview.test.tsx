import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AddRelativeSheet } from '../tree/TreeActions';

// WP2 (C2): the addition is previewed and reviewed; nothing is saved until the member confirms.
const T = {
  heading: 'راجع الصلة قبل الحفظ',
  hint: 'لم يُحفظ شيء بعد. الحفظ بعد التأكيد فقط.',
  linkExisting: 'وجدنا سجلًا مطابقًا. تُربط الصلة به، ولا يُنشأ سجل مكرر.',
  linkOther: 'وجدنا سجله في شجرة عائلته الأصلية. تُربط الصلة بسجله بدل إنشاء سجل جديد، ويبقى في شجرة عائلته.',
  approval: 'تحتاج هذه الإضافة موافقة وفق قواعد العائلة، فتُرسل للمراجعة بعد التأكيد.',
  confirmAdd: 'أكّد الإضافة',
  confirmLink: 'أكّد الربط',
  edit: 'عدّل البيانات',
  search: 'ابحث عن القريب',
  nameLabel: 'الاسم الأول',
  stale: 'تغيّرت البيانات',
  sameNameDialog: 'الاسم موجود',
  invite: 'ادعُ مازن الآن',
};
const reply = (body: unknown, status = 200) => Promise.resolve(new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } }));
const RELATION_TEXT = 'ابن خالد';
const SENT = { relation: 'son', name: { given: 'مازن', father: '' }, alive: null, options: { match: 'search', ancestors: [] } }; // #260 F3-06: life «لا أعرف» by default; shareFather only for siblings
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

type Call = [string, RequestInit | undefined];
function setup(preview: Record<string, unknown>, save: () => Promise<Response> = () => reply({ personId: 'p9', name: 'مازن', alive: true })) {
  const fetch = vi.fn((url: string) => url.endsWith('/add-options')
    ? reply({ father: null, mother: null, motherlessChildren: [], otherWivesOfFather: [], hidden: 0 })
    : url.endsWith('/relatives/preview') ? reply(preview)
    : url.endsWith('/relatives') ? save()
    : reply({ personId: 'p9', name: 'مازن', link: 'https://qurba.test/i/' + 'a'.repeat(43), text: 'x' }));
  vi.stubGlobal('fetch', fetch);
  const added = vi.fn();
  render(<AddRelativeSheet node={{ id: 'k', name: 'خالد', gender: 'm' }} onClose={() => {}} onAdded={added} />);
  return { fetch, added };
}
const calls = (fetch: ReturnType<typeof vi.fn>, suffix: string) => (fetch.mock.calls as unknown as Call[]).filter(c => c[0] === `/api/persons/k${suffix}`);
const saves = (fetch: ReturnType<typeof vi.fn>) => calls(fetch, '/relatives');
const previews = (fetch: ReturnType<typeof vi.fn>) => calls(fetch, '/relatives/preview');
async function fillAndSubmit() {
  fireEvent.click(screen.getByLabelText('ابن'));
  fireEvent.change(screen.getByLabelText(T.nameLabel), { target: { value: 'مازن' } });
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: T.search })); });
}
const create = { outcome: 'will_create', relationText: RELATION_TEXT, needsApproval: false, fingerprint: 'fp1' };

describe('add a relative: review before saving (C2)', () => {
  it('R1 shows the review step after the preview and saves nothing yet', async () => {
    const { fetch, added } = setup(create);
    await fillAndSubmit();
    expect(await screen.findByText(T.heading)).toBeTruthy();
    expect(screen.getAllByText(/مازن/).length).toBeGreaterThan(0);
    expect(screen.getByText(new RegExp(RELATION_TEXT))).toBeTruthy();
    expect(screen.getByText(T.hint)).toBeTruthy();
    expect(screen.getByRole('button', { name: T.confirmAdd })).toBeTruthy();
    expect(screen.getByRole('button', { name: T.edit })).toBeTruthy();
    expect(previews(fetch)).toHaveLength(1);
    expect(saves(fetch)).toHaveLength(0);
    expect(added).not.toHaveBeenCalled();
  });

  it('R2 confirm sends exactly one save: preview body plus confirm and fingerprint', async () => {
    const { fetch } = setup(create);
    await fillAndSubmit();
    await act(async () => { fireEvent.click(await screen.findByRole('button', { name: T.confirmAdd })); });
    expect(saves(fetch)).toHaveLength(1);
    expect(JSON.parse(String(previews(fetch)[0]![1]!.body))).toEqual(SENT);
    expect(JSON.parse(String(saves(fetch)[0]![1]!.body))).toEqual({ ...SENT, confirm: true, fingerprint: 'fp1' });
  });

  it('R3 «عدّل البيانات» returns to the form with the typed name and saves nothing', async () => {
    const { fetch } = setup(create);
    await fillAndSubmit();
    fireEvent.click(await screen.findByRole('button', { name: T.edit }));
    expect((screen.getByLabelText(T.nameLabel) as HTMLInputElement).value).toBe('مازن');
    expect(screen.queryByText(T.heading)).toBeNull();
    expect(saves(fetch)).toHaveLength(0);
  });

  it('R4 each note appears only for its outcome or flag', async () => {
    const { fetch } = setup(create);
    await fillAndSubmit();
    await screen.findByText(T.heading);
    for (const note of [T.linkExisting, T.linkOther, T.approval]) expect(screen.queryByText(note)).toBeNull();
    expect(screen.queryByRole('button', { name: T.confirmLink })).toBeNull();
    expect(saves(fetch)).toHaveLength(0);
  });

  it('R4/R5 will_link_existing: its note only, and the button says «أكّد الربط»', async () => {
    setup({ ...create, outcome: 'will_link_existing' });
    await fillAndSubmit();
    expect(await screen.findByText(T.linkExisting)).toBeTruthy();
    expect(screen.queryByText(T.linkOther)).toBeNull();
    expect(screen.queryByText(T.approval)).toBeNull();
    expect(screen.getByRole('button', { name: T.confirmLink })).toBeTruthy();
    expect(screen.queryByRole('button', { name: T.confirmAdd })).toBeNull();
  });

  it('R4/R5 will_link_other_family: its note only, and the button says «أكّد الربط»', async () => {
    setup({ ...create, outcome: 'will_link_other_family' });
    await fillAndSubmit();
    expect(await screen.findByText(T.linkOther)).toBeTruthy();
    expect(screen.queryByText(T.linkExisting)).toBeNull();
    expect(screen.queryByText(T.approval)).toBeNull();
    expect(screen.getByRole('button', { name: T.confirmLink })).toBeTruthy();
  });

  it('R4 needsApproval shows the approval note and no link note', async () => {
    setup({ ...create, needsApproval: true });
    await fillAndSubmit();
    expect(await screen.findByText(T.approval)).toBeTruthy();
    expect(screen.queryByText(T.linkExisting)).toBeNull();
    expect(screen.queryByText(T.linkOther)).toBeNull();
    expect(screen.getByRole('button', { name: T.confirmAdd })).toBeTruthy();
  });

  it('R6 a successful save runs the existing success path', async () => {
    const { added } = setup(create);
    await fillAndSubmit();
    await act(async () => { fireEvent.click(await screen.findByRole('button', { name: T.confirmAdd })); });
    expect(added).toHaveBeenCalled();
    // superseded by prototype parity #265 (rel-done): the invitation is the card «والآن، ادعه لينضم», no longer a button
    expect(await screen.findByText('والآن، ادعه لينضم')).toBeTruthy();
    expect(screen.queryByText(T.heading)).toBeNull();
  });

  it('R7 a 409 stale_preview says the data changed and returns to the form', async () => {
    const { added } = setup(create, () => reply({ error: 'stale_preview' }, 409));
    await fillAndSubmit();
    await act(async () => { fireEvent.click(await screen.findByRole('button', { name: T.confirmAdd })); });
    expect(await screen.findByText(new RegExp(T.stale))).toBeTruthy();
    expect(screen.getByLabelText(T.nameLabel)).toBeTruthy();
    expect(screen.queryByText(T.heading)).toBeNull();
    expect(added).not.toHaveBeenCalled();
    expect(screen.queryByRole('button', { name: T.invite })).toBeNull();
  });

  it('R8 a same-name question at preview (no fingerprint) keeps today’s prompt, no review step', async () => {
    const { fetch } = setup({ outcome: 'will_create', relationText: RELATION_TEXT, needsApproval: false, reason: { error: 'same_name', personId: 'x', hidden: false } });
    await fillAndSubmit();
    expect(await screen.findByRole('alertdialog', { name: T.sameNameDialog })).toBeTruthy();
    expect(screen.queryByText(T.heading)).toBeNull();
    expect(saves(fetch)).toHaveLength(0);
  });
});
