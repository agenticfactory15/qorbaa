// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Root } from '../Root';

// ASSUME: R1 parity P4 acceptance tests, written by an independent author BEFORE implementation (D-273); the implementer must not edit them.
// Source of truth: prototype completion.tsx Completion / InviteList / LifeReview (screens p-completion-*, p-invite-list-*, p-life-review-*).
// Production: /profile/complete?summary=1 (CompletionSummary), /invite (BulkInvite), and a NEW route /relatives/life-review.
// Not asserted on purpose (kept as they are today): the heading «خطوتك الأولى» (pinned by ProfileCompletion.test.tsx), the bulk-select invite flow (FR-094).
// Completion summary asserted (prototype copy verbatim):
//  - the lead line «اكتمال بياناتك وروابط أقاربك. تذكير خاص بك، لا يقارنك بأحد.»
//  - «نقترح الآن: <label of completion.next>» with «يرفع مؤشرك نحو ٤٠٪»-style text (the percentage the index would reach is shown in Arabic digits)
//  - each unfinished family row says what finishing it adds: «ناقص · +N٪» / «جزئي · +N٪»
//  - a partial row (some relatives registered) asks «هل جميع <group> مسجلات/مسجلون؟» with the chips «نعم، جميعهم مسجلون», «أضف المزيد» (opens the add dialog
//    for that relation, saving nothing) and «لاحقًا» (changes nothing: no write request)
//  - finished items are collapsed in <details> «مكتمل (N)» (N in Arabic digits) instead of ticked in the main list
//  - each unfinished row keeps its own «أضف» button (guard; verified present in production)
//  - «تذكيرات أخرى»: each reminder has its call to action by key: invite «ادعُهم» (link, as the reminder's href), life «راجع», personal «حدّث»
// Life review (route /relatives/life-review; ASSUMED API: GET /api/persons/life-review -> [{personId,name,title}], answers are saved through the existing
// PUT /api/persons/:id/facts {life}; a gov-pending answer is shown as sent for review):
//  - heading «مراجعة حالة الأقارب», the hint «ما تعرفه يُرسل للمراجعة قبل اعتماده، ولا يدخل في مؤشر اكتمالك.»
//  - per person three buttons «على قيد الحياة», «متوفى رحمه الله», «لا أعرف»; nothing is written on load; «لا أعرف» writes nothing
// Invite list /invite: intro «لكل قريب دعوته الخاصة تحدد مكانه في الشجرة. أنت من يرسلها من جوالك.»; after the member opens WhatsApp for someone the row says
//  «فُتحت المشاركة» and the page explains «فُتحت المشاركة» لا تعني أن الدعوة أُرسلت؛ يتغير وضعه حين ينضم.
const reply = (body: unknown, status = 200) => Promise.resolve(new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } }));
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });
type Call = [string, RequestInit | undefined];
const writes = (fetch: ReturnType<typeof vi.fn>) => (fetch.mock.calls as unknown as Call[]).filter(([, init]) => init?.method && init.method !== 'GET');
const AUTH = { signedIn: true, password: { email: 'f@example.test', emailVerified: true }, google: false };

const it13 = (key: string, group: string, state: string, extra: Record<string, unknown> = {}) => ({ key, group, state, weight: state === 'done' ? 1 : state === 'partial' ? 0.5 : 0, declarable: group === 'family' && key !== 'father' && key !== 'mother', ...extra });
const ITEMS = [
  it13('birth', 'self', 'done'), it13('city', 'self', 'done'), it13('phone', 'self', 'missing'),
  it13('father', 'family', 'done'), it13('mother', 'family', 'missing'), it13('spouse', 'family', 'missing', { count: 0 }),
  it13('brothers', 'family', 'missing', { count: 0 }), it13('sisters', 'family', 'partial', { count: 1 }), it13('children', 'family', 'missing', { count: 0 }),
  it13('paternal_uncles', 'family', 'missing', { count: 0 }), it13('paternal_aunts', 'family', 'missing', { count: 0 }),
  it13('maternal_uncles', 'family', 'missing', { count: 0 }), it13('maternal_aunts', 'family', 'missing', { count: 0 }),
];
const profile = (items = ITEMS, next: string | null = 'mother') => {
  const applies = items.filter(i => i.state !== 'none');
  const percent = Math.round((100 * applies.reduce((s, i) => s + i.weight, 0)) / applies.length);
  return { personId: 'fahd', gender: 'm', givenName: 'فهد', nickname: null, kunya: null, birth: '1410', city: null, citySelection: null, phone: null,
    audiences: { phone: 'verified', city: 'verified' }, audienceOptions: ['verified', 'close', 'self'], mother: null, spouses: [], milkMothers: [], maternalUncles: [],
    completion: { percent, allDone: false, items, next, done: items.filter(i => i.state === 'done').map(i => i.key), missing: items.filter(i => i.state !== 'done').map(i => i.key),
      self: { done: 2, total: 3 }, family: { done: 1, total: 10 }, invites: { joined: 1, total: 3 }, relatives: { joined: 1, total: 3 } } };
};
const REMINDERS = {
  active: [
    { key: 'invite', kind: 'general', title: 'ادعُ أقاربك غير المنضمين', detail: '٢ من أقاربك لم ينضموا بعد', href: '/invite' },
    { key: 'life', kind: 'general', title: 'حدّث حالة الحياة لكبار السن', detail: '٣ من أقاربك حالتهم غير مسجلة', href: '/relatives/life-review' },
    { key: 'personal', kind: 'general', title: 'حدّث بياناتك الشخصية', detail: 'المدينة والجوال وتاريخ الميلاد', href: '/profile/complete' },
  ], closed: [], hasActive: true,
};

function mountSummary() {
  const fetch = vi.fn((url: string) => {
    if (url.endsWith('/api/auth/me')) return reply(AUTH);
    if (url.endsWith('/api/profile')) return reply(profile());
    if (url.endsWith('/api/reminders')) return reply(REMINDERS);
    if (url.endsWith('/api/tree/focus/me')) return reply({ me: 'fahd', person: { id: 'fahd', name: 'فهد', gender: 'm', mother: null, spouses: [] }, fatherId: null, fatherGeneration: [] });
    if (url.endsWith('/add-options')) return reply({ father: null, mother: null, motherlessChildren: [], otherWivesOfFather: [], hidden: 0, spouses: [], existingByCategory: {} });
    return reply({});
  });
  vi.stubGlobal('fetch', fetch);
  render(<Root path="/profile/complete" search="?summary=1" />);
  return { fetch };
}
const rowOf = (label: RegExp) => screen.getByText(label, { selector: '.grow' }).closest('li')!;

describe('P4 completion summary (prototype completion.tsx, p-completion-*)', () => {
  it('lead line explains it is private and never compares', async () => {
    mountSummary();
    expect(await screen.findByText('اكتمال بياناتك وروابط أقاربك. تذكير خاص بك، لا يقارنك بأحد.')).toBeTruthy();
  });

  it('«نقترح الآن» names the next item and what it would raise the index to', async () => {
    mountSummary();
    expect(await screen.findByText(/نقترح الآن: الأم/)).toBeTruthy();
    expect(screen.getByText(/يرفع مؤشرك نحو [٠-٩]+٪/)).toBeTruthy();
  });

  it('each unfinished family row says what finishing it adds', async () => {
    mountSummary();
    await screen.findByText(/^أقاربك في الشجرة/);
    // Lead, owner ruling 2026-12-13: «ناقص» / «جزئي» are not shown; the gain stays.
    expect(rowOf(/^أمك/).textContent).toMatch(/\+[٠-٩]+٪/);
    expect(rowOf(/^أخواتك/).textContent).toMatch(/\+[٠-٩]+٪/);
    expect(rowOf(/^أمك/).textContent).not.toMatch(/ناقص|جزئي/);
  });

  it('GUARD: every unfinished family row keeps its own «أضف»', async () => {
    mountSummary();
    await screen.findByText(/^أقاربك في الشجرة/);
    for (const l of [/^أمك/, /^إخوتك/, /^أبناؤك/, /^أعمامك/, /^عماتك/, /^أخوالك/, /^خالاتك/]) {
      expect(within(rowOf(l)).getByRole('button', { name: 'أضف' }), String(l)).toBeTruthy();
    }
  });

  // Lead, owner ruling 2026-12-13: a row offers only «أضف», «مكتمل» and «لا تذكرني» («أضف المزيد», «لاحقًا», «لا أعرف» are gone).
  it('a partial row offers «أضف», «مكتمل» and «لا تذكرني» only', async () => {
    const { fetch } = mountSummary();
    await screen.findByText(/^أقاربك في الشجرة/);
    const row = rowOf(/^أخواتك/);
    expect(within(row).getByRole('button', { name: 'مكتمل' })).toBeTruthy();
    expect(within(row).getByRole('button', { name: 'لا تذكرني' })).toBeTruthy();
    for (const gone of ['أضف المزيد', 'لاحقًا', 'لا أعرف', 'انتهيت منها']) expect(within(row).queryByRole('button', { name: gone })).toBeNull();
    expect(writes(fetch)).toHaveLength(0);
    await act(async () => { fireEvent.click(within(row).getByRole('button', { name: 'أضف' })); });
    expect(await screen.findByRole('dialog', { name: /أضف قريبًا/ })).toBeTruthy();
    expect(writes(fetch)).toHaveLength(0);
  });

  it('finished items are collapsed under «مكتمل (٣)»', async () => {
    mountSummary();
    await screen.findByText(/^أقاربك في الشجرة/);
    const summary = screen.getByText('مكتمل (٣)', { selector: 'summary' });
    expect(summary.closest('details')).toBeTruthy();
    expect(screen.queryByText(/^أبوك/, { selector: '.grow' })).toBeNull();
  });

  it('«تذكيرات أخرى»: «ادعُهم», «راجع» (life review) and «حدّث» lead where the reminder points', async () => {
    mountSummary();
    await screen.findByRole('heading', { name: 'تذكيرات أخرى' });
    expect(screen.getByRole('link', { name: 'ادعُهم' }).getAttribute('href')).toBe('/invite');
    expect(screen.getByRole('link', { name: 'راجع' }).getAttribute('href')).toBe('/relatives/life-review');
    // Lead, owner ruling 2026-12-13: «حدّث بياناتك الشخصية» is not shown on this page (it repeats «بياناتك»).
    expect(screen.queryByRole('link', { name: 'حدّث' })).toBeNull();
  });
});

describe('P4 life review (prototype LifeReview, p-life-review-*)', () => {
  const elders = [{ personId: 'e1', name: 'ناصر بن حمد', title: 'جد أبيك' }, { personId: 'e2', name: 'منيرة بنت صالح', title: 'جدتك لأبيك' }];
  function mountLife() {
    const fetch = vi.fn((url: string, init?: RequestInit) => {
      if (url.endsWith('/api/auth/me')) return reply(AUTH);
      if (url.endsWith('/api/persons/life-review')) return reply(elders);
      if (url.endsWith('/api/persons/e1/facts') && init?.method === 'PUT') return reply({ pending: { id: 'g9', approval: 'TWO_RELATIVES', category: 'facts' } }, 202);
      return reply({});
    });
    vi.stubGlobal('fetch', fetch);
    render(<Root path="/relatives/life-review" search="" />);
    return { fetch };
  }

  it('shows the heading, the hint and the three answers per person, and writes nothing on load', async () => {
    const { fetch } = mountLife();
    expect(await screen.findByRole('heading', { name: 'مراجعة حالة الأقارب' })).toBeTruthy();
    expect(screen.getByText('ما تعرفه يُرسل للمراجعة قبل اعتماده، ولا يدخل في مؤشر اكتمالك.')).toBeTruthy();
    const li = (await screen.findByText('ناصر بن حمد')).closest('li')!;
    for (const l of ['على قيد الحياة', 'متوفى رحمه الله', 'لا أعرف']) expect(within(li).getByRole('button', { name: l })).toBeTruthy();
    expect(writes(fetch)).toHaveLength(0);
  });

  it('an answer is sent through the facts endpoint and shown as sent for review; «لا أعرف» writes nothing', async () => {
    const { fetch } = mountLife();
    const first = (await screen.findByText('ناصر بن حمد')).closest('li')!;
    await act(async () => { fireEvent.click(within(first).getByRole('button', { name: 'على قيد الحياة' })); });
    const sent = writes(fetch);
    expect(sent).toHaveLength(1);
    expect(sent[0]![0]).toBe('/api/persons/e1/facts');
    expect(JSON.parse(String(sent[0]![1]!.body))).toMatchObject({ life: 'alive' });
    expect(first.textContent).toMatch(/أُرسل للمراجعة/);
    const second = screen.getByText('منيرة بنت صالح').closest('li')!;
    await act(async () => { fireEvent.click(within(second).getByRole('button', { name: 'لا أعرف' })); });
    expect(writes(fetch)).toHaveLength(1);
    expect(second.textContent).toMatch(/لا أعرف/);
  });
});

describe('P4 invite list (prototype InviteList, p-invite-list-*)', () => {
  it('explains the personal invitation, and after WhatsApp is opened says «فُتحت المشاركة» without claiming it was sent', async () => {
    const fetch = vi.fn((url: string) => {
      if (url.endsWith('/api/auth/me')) return reply(AUTH);
      if (url.endsWith('/api/persons/invitable')) return reply([{ personId: 'a', name: 'خالد', father: 'سليمان', title: 'عمك', degree: 2, invitedBefore: false }]);
      if (url.endsWith('/api/persons/invite')) return reply([{ personId: 'a', name: 'خالد', link: 'https://qurba.test/i/t1', text: 'ادخل https://qurba.test/i/t1' }]);
      return reply({});
    });
    vi.stubGlobal('fetch', fetch);
    render(<Root path="/invite" search="" />);
    expect(await screen.findByText('لكل قريب دعوته الخاصة تحدد مكانه في الشجرة. أنت من يرسلها من جوالك.')).toBeTruthy();
    fireEvent.click(await screen.findByRole('checkbox'));
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: /جهّز/ })); });
    const send = await screen.findByRole('link', { name: /أرسل إلى خالد/ });
    send.addEventListener('click', e => e.preventDefault());
    fireEvent.click(send);
    const row = screen.getByText(/خالد/, { selector: '.nm' }).closest('li')!;
    expect(row.textContent).toMatch(/فُتحت المشاركة/);
    expect(screen.getByText(/«فُتحت المشاركة» لا تعني أن الدعوة أُرسلت؛ يتغير وضعه حين ينضم\./)).toBeTruthy();
  });
});
