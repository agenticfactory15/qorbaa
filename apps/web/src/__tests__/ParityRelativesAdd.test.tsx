// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AddRelativeSheet } from '../tree/TreeActions';

// ASSUME: R1 parity P4 acceptance tests, written by an independent author BEFORE implementation (D-273); the implementer must not edit them.
// Source of truth: prototype relatives.tsx RelForm / RelReview / RelDone / Bulk / BulkReview / BulkDone / Requests
// (screens p-rel-form-*, p-rel-review-*, p-rel-done-*, p-bulk-*, p-bulk-review-*, p-bulk-done-*). Production: AddRelativeSheet (tree/TreeActions.tsx).
// Rules that must stay (guards, they pass today): D-273(3) search and preview never save, save only on «أكّد الإضافة» with the preview fingerprint;
// the deceased are never offered an invitation.
// New behaviour asserted (prototype copy verbatim):
//  single add, after a real save of a living relative
//   - a heading «تمت الإضافة»; the card «والآن، ادعه لينضم» with an editable textarea named «نص الدعوة الشخصية» holding the personal invite text
//     (POST /api/persons/:id/invite, made as soon as the result shows) and a WhatsApp link (href https://wa.me/?text=...) named /واتساب/; nothing is opened or sent by itself
//   - «+٥٪ في اكتمال بياناتك» when the member's completion (GET /api/profile completion.percent) rose by 5 because of the save
//   - the next steps «أضف قريبًا آخر» and a link «أقاربي» to /relatives
//  single add sent for approval (the save answers {pending:{id,...}}): the sheet does NOT silently close; it shows the heading «أُرسلت للمراجعة»
//   and a link «عرض طلباتي» to /requests, and no invitation card
//  the form: the optional details summary reads «تفاصيل اختيارية (الكنية، سنة الميلاد)»; a known father is shown as «... (معروف، فلا نسألك عنه)»
//  bulk: the preview screen heading is «راجع قبل الحفظ» (the button that leads there keeps its current name); after confirming, the heading is «نتيجة كل صف»
//   with per-row texts «أُرسلت للمراجعة» (gov_request), «يحتاج استكمال المطابقة» (review), «معلّق: يعتمد على صف لم تكتمل مطابقته» (held);
//   «أعد محاولة الصفوف غير المكتملة» appears only while a row is held, re-sends ONLY the held rows (confirm:true, saved rows never re-sent) and then shows
//   «لم يتكرر أي صف محفوظ» in a status region; «+٥٪ في اكتمال بياناتك» as for a single add.
const reply = (body: unknown, status = 200) => Promise.resolve(new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } }));
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });
type Call = [string, RequestInit | undefined];
const callsTo = (fetch: ReturnType<typeof vi.fn>, path: string) => (fetch.mock.calls as unknown as Call[]).filter(([u]) => u === path);
const bodyOf = (c: Call) => JSON.parse(String(c[1]!.body));

const LINK = 'https://qurba.test/i/' + 'a'.repeat(43);
const INVITE_TEXT = `هلا مازن، حياك الله. ادخل من هذا الرابط ${LINK}`;
const addOptions = { father: { id: 'f1', name: 'سعد' }, mother: { id: 'm1', name: 'هيا' }, motherlessChildren: [], otherWivesOfFather: [], hidden: 0,
  allowedRelations: ['son', 'daughter', 'wife', 'brother', 'sister', 'mother', 'father', 'milk_mother'], existingByCategory: {} };
const preview = { outcome: 'will_create', relationText: 'ابن خالد', needsApproval: false, fingerprint: 'fp1' };

function setup(opts: { save?: () => Promise<Response>; batch?: (body: Record<string, any>) => Response | Promise<Response>; spouses?: { id: string; name: string }[]; percentAfter?: number } = {}) {
  let saved = false;
  const onClose = vi.fn();
  const fetch = vi.fn((url: string, init?: RequestInit) => {
    if (url === '/api/persons/k/add-options') return reply(addOptions);
    if (url === '/api/persons/k/relatives/preview') return reply(preview);
    if (url === '/api/persons/k/relatives') { saved = true; return (opts.save ?? (() => reply({ personId: 'p9', name: 'مازن', alive: true })))(); }
    if (url === '/api/persons/k/relatives/batch') {
      const body = JSON.parse(String(init!.body));
      if (body.confirm) saved = true;
      return Promise.resolve(opts.batch ? opts.batch(body) : new Response(JSON.stringify({ rows: [] })));
    }
    if (url === '/api/persons/p9/invite') return reply({ personId: 'p9', name: 'مازن', link: LINK, text: INVITE_TEXT });
    if (url === '/api/profile') return reply({ completion: { percent: saved ? (opts.percentAfter ?? 45) : 40, items: [], done: [], missing: [], relatives: { joined: 0, total: 0 } } });
    return reply({});
  });
  vi.stubGlobal('fetch', fetch);
  const open = vi.spyOn(window, 'open').mockImplementation(() => null);
  render(<AddRelativeSheet node={{ id: 'k', name: 'خالد', gender: 'm', hasFather: true, hasMother: true, spouses: opts.spouses ?? [] }} onClose={onClose} onAdded={() => {}} />);
  return { fetch, onClose, open };
}
const submitButton = () => document.querySelector('form button[type="submit"]') as HTMLButtonElement;
async function toReview() {
  fireEvent.click(await screen.findByLabelText('ابن'));
  fireEvent.change(screen.getByLabelText('الاسم الأول'), { target: { value: 'مازن' } });
  fireEvent.click(within(screen.getByText('الحالة').closest('fieldset')!).getByLabelText('على قيد الحياة'));
  await act(async () => { fireEvent.click(submitButton()); });
  await screen.findByRole('heading', { name: 'راجع الصلة قبل الحفظ' });
}
const confirm = async () => { await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'أكّد الإضافة' })); }); };

describe('P4 single add (prototype RelForm / RelReview / RelDone)', () => {
  it('GUARD D-273(3): search and preview never save; the save carries confirm:true and the preview fingerprint', async () => {
    const { fetch } = setup();
    await toReview();
    expect(callsTo(fetch, '/api/persons/k/relatives')).toHaveLength(0);
    await confirm();
    const saves = callsTo(fetch, '/api/persons/k/relatives');
    expect(saves).toHaveLength(1);
    expect(bodyOf(saves[0]!)).toMatchObject({ confirm: true, fingerprint: 'fp1' });
  });

  it('form: the optional details summary names what is inside', async () => {
    setup();
    fireEvent.click(await screen.findByLabelText('ابن'));
    expect(screen.getByText('تفاصيل اختيارية (الكنية، سنة الميلاد)', { selector: 'summary' })).toBeTruthy();
  });

  // Lead, owner ruling 2026-12-13: the known father is no longer written out («فلا حاجة لها»); he is still not asked.
  it('form: a known father is not asked', async () => {
    setup();
    fireEvent.click(await screen.findByLabelText('ابن'));
    expect(screen.queryByLabelText('اسم الأب')).toBeNull();
    expect(document.body.textContent).not.toMatch(/معروف، فلا نسألك عنه/);
  });

  it('result: heading «تمت الإضافة» after a real save', async () => {
    setup();
    await toReview(); await confirm();
    expect(await screen.findByRole('heading', { name: 'تمت الإضافة' })).toBeTruthy();
  });

  it('result: «والآن، ادعه لينضم» with the editable personal text and a WhatsApp link, opened by the member only', async () => {
    const { fetch, open } = setup();
    await toReview(); await confirm();
    expect(await screen.findByText('والآن، ادعه لينضم')).toBeTruthy();
    const box = (await screen.findByLabelText('نص الدعوة الشخصية')) as HTMLTextAreaElement;
    expect(box.value).toBe(INVITE_TEXT);
    fireEvent.change(box, { target: { value: `${INVITE_TEXT} حياك` } });
    const wa = screen.getByRole('link', { name: /واتساب/ });
    expect(wa.getAttribute('href')).toBe(`https://wa.me/?text=${encodeURIComponent(`${INVITE_TEXT} حياك`)}`);
    expect(callsTo(fetch, '/api/persons/p9/invite')).toHaveLength(1);
    expect(open).not.toHaveBeenCalled();
  });

  it('result: the gain in completion is shown when the save raised it', async () => {
    setup({ percentAfter: 45 });
    await toReview(); await confirm();
    expect(await screen.findByText('+٥٪ في اكتمال بياناتك')).toBeTruthy();
  });

  it('result: next steps «أضف قريبًا آخر» and a link «أقاربي»', async () => {
    setup();
    await toReview(); await confirm();
    await screen.findByRole('heading', { name: 'تمت الإضافة' });
    expect(screen.getByRole('button', { name: /أضف قريبًا آخر/ })).toBeTruthy();
    expect(screen.getByRole('link', { name: 'أقاربي' }).getAttribute('href')).toBe('/relatives');
  });

  it('GUARD: a deceased relative is not offered an invitation', async () => {
    const { fetch } = setup({ save: () => reply({ personId: 'p9', name: 'مازن', alive: false }) });
    await toReview(); await confirm();
    await screen.findByText(/لا تُرسل دعوة/);
    expect(screen.queryByText('والآن، ادعه لينضم')).toBeNull();
    expect(callsTo(fetch, '/api/persons/p9/invite')).toHaveLength(0);
  });

  it('sent for approval: the sheet stays open with «أُرسلت للمراجعة» and a link «عرض طلباتي», and offers no invitation', async () => {
    const { onClose } = setup({ save: () => reply({ pending: { id: 'g1', approval: 'TWO_RELATIVES', category: 'add_relative' } }, 202) });
    await toReview(); await confirm();
    expect(await screen.findByRole('heading', { name: 'أُرسلت للمراجعة' })).toBeTruthy();
    expect(screen.getByRole('link', { name: 'عرض طلباتي' }).getAttribute('href')).toBe('/requests');
    expect(screen.queryByText('والآن، ادعه لينضم')).toBeNull();
    expect(onClose).not.toHaveBeenCalled();
  });
});

// ───────── bulk ─────────
const rowsOf = () => screen.getAllByTestId('batch-row');
const fieldsets = (row: HTMLElement) => Array.from(row.querySelectorAll('fieldset'));
const lifeSet = (row: HTMLElement) => fieldsets(row).find(f => f.querySelector('legend')?.textContent?.includes('الحالة'))!;
const parentSet = (row: HTMLElement) => fieldsets(row).find(f => !f.querySelector('legend')?.textContent?.includes('الحالة'))!;
const spouses = [{ id: 'w1', name: 'نورة' }];
const NAMES = ['ماجد', 'وضحى', 'ناصر', 'لطيفة'];
const stat = (status: string, i: number) => ({ outcome: 'will_create', relationText: 'ابن خالد', fingerprint: `bfp${i}`, status, personId: status === 'saved' ? `p${i}` : null });

async function fillBulk(n: number) {
  fireEvent.click(await screen.findByRole('button', { name: 'إضافة عدة أقارب دفعة واحدة' }));
  for (let i = 0; i < n; i++) {
    if (i > 0) fireEvent.click(screen.getByRole('button', { name: 'أضف صفًا' }));
    const row = rowsOf()[i]!;
    fireEvent.change(within(row).getByLabelText('الاسم الأول'), { target: { value: NAMES[i] } });
    fireEvent.change(within(row).getByLabelText('الصلة'), { target: { value: 'son' } });
    fireEvent.click(within(parentSet(row)).getByLabelText(/نورة/));
    fireEvent.click(within(lifeSet(row)).getByLabelText('على قيد الحياة'));
  }
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'معاينة الدفعة' })); });
}
const confirmBulk = async () => { await act(async () => { fireEvent.click(await screen.findByRole('button', { name: 'أكّد الدفعة' })); }); };

describe('P4 bulk add (prototype Bulk / BulkReview / BulkDone)', () => {
  it('review screen: heading «راجع قبل الحفظ», each row named, nothing saved yet', async () => {
    const { fetch } = setup({ spouses, batch: b => new Response(JSON.stringify({ rows: b.rows.map((_: unknown, i: number) => stat('saved', i)) })) });
    await fillBulk(2);
    expect(await screen.findByRole('heading', { name: 'راجع قبل الحفظ' })).toBeTruthy();
    expect(screen.getByText(/ماجد/)).toBeTruthy();
    expect(screen.getByText(/وضحى/)).toBeTruthy();
    expect(screen.getByText(/لم يُحفظ شيء بعد/)).toBeTruthy();
    expect((callsTo(fetch, '/api/persons/k/relatives/batch') as Call[]).every(c => !bodyOf(c).confirm)).toBe(true);
  });

  it('result screen: heading «نتيجة كل صف» with one wording per outcome', async () => {
    setup({ spouses, batch: b => new Response(JSON.stringify({ rows: b.rows.map((_: unknown, i: number) => stat(['saved', 'gov_request', 'review', 'held'][i]!, i)) })) });
    await fillBulk(4); await confirmBulk();
    expect(await screen.findByRole('heading', { name: 'نتيجة كل صف' })).toBeTruthy();
    const li = (n: string) => screen.getByText(n, { selector: 'b' }).closest('li')!;
    expect(li('وضحى').textContent).toMatch(/أُرسلت للمراجعة/);
    expect(li('ناصر').textContent).toMatch(/يحتاج استكمال المطابقة/);
    expect(li('لطيفة').textContent).toMatch(/معلّق: يعتمد على صف لم تكتمل مطابقته/);
  });

  it('GUARD: no retry button when every row is final (saved or sent for approval)', async () => {
    setup({ spouses, batch: b => new Response(JSON.stringify({ rows: b.rows.map((_: unknown, i: number) => stat(i === 0 ? 'saved' : 'gov_request', i)) })) });
    await fillBulk(2); await confirmBulk();
    await screen.findAllByText(/ماجد/);
    expect(screen.queryByRole('button', { name: 'أعد محاولة الصفوف غير المكتملة' })).toBeNull();
  });

  it('retry re-sends only the held rows, never a saved one, and says nothing was repeated', async () => {
    const { fetch } = setup({ spouses, batch: b => {
      if (b.confirm && b.rows.length === 1) return new Response(JSON.stringify({ rows: [stat('saved', 1)] }));
      return new Response(JSON.stringify({ rows: b.rows.map((_: unknown, i: number) => stat(i === 0 ? 'saved' : 'held', i)) }));
    } });
    await fillBulk(2); await confirmBulk();
    await screen.findAllByText(/ماجد/);
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'أعد محاولة الصفوف غير المكتملة' })); });
    const confirms = callsTo(fetch, '/api/persons/k/relatives/batch').filter(c => bodyOf(c).confirm);
    expect(confirms).toHaveLength(2);
    const retry = bodyOf(confirms[1]!);
    expect(retry.rows).toHaveLength(1);
    expect(retry.rows[0].name.given).toBe('وضحى');
    expect((await screen.findByRole('status')).textContent).toMatch(/لم يتكرر أي صف محفوظ/);
    expect(screen.queryByRole('button', { name: 'أعد محاولة الصفوف غير المكتملة' })).toBeNull();
  });

  it('result screen: the gain in completion', async () => {
    setup({ spouses, percentAfter: 45, batch: b => new Response(JSON.stringify({ rows: b.rows.map((_: unknown, i: number) => stat('saved', i)) })) });
    await fillBulk(1); await confirmBulk();
    expect(await screen.findByText('+٥٪ في اكتمال بياناتك')).toBeTruthy();
  });
});
