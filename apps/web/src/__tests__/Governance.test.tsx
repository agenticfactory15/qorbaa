import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ApprovalsPage, FamilySettingsPage, GovPendingSheet, RequestsPage } from '../governance/Governance';
import { setFacts } from '../tree/api';
import { createPost, feedErrorText } from '../feed/api';
import { describe as describeRequest } from '../governance/api';

// #152 phase 1 screens, synthetic data (D-057).
const reply = (body: unknown, status = 200) => Promise.resolve(new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } }));
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

const r = (scope: string, approval: string) => ({ scope, approval });
const flexible = {
  family_name: r('MODERATOR', 'DIRECT'), add_paternal: r('ALL', 'DIRECT'), add_completion: r('ALL', 'DIRECT'), name_paternal: r('ALL', 'DIRECT'), name_completion: r('ALL', 'DIRECT'),
  facts: r('ALL', 'DIRECT'), status_first: r('ALL', 'DIRECT'), status_sensitive: r('CLOSE', 'TWO_RELATIVES'), relation_change: r('ALL', 'TWO_RELATIVES'), remove: r('ALL', 'TWO_RELATIVES'),
  merge: r('ALL', 'TWO_RELATIVES'), import: r('MODERATOR', 'DIRECT'), content: r('ALL', 'DIRECT'), direct_help: r('ALL', 'DIRECT'),
};
const balanced = { ...flexible, add_paternal: r('ALL', 'TWO_RELATIVES'), add_completion: r('CLOSE', 'DIRECT'), content: r('ALL', 'MODERATOR_APPROVAL'), direct_help: r('ALL', 'MODERATOR_APPROVAL') };
const conservative = { ...flexible, add_paternal: r('CLOSE', 'MODERATOR_APPROVAL') };
const settings = (over: object = {}) => ({ family: 'f1', name: 'الاصطناعي', mode: 'flexible', modeLabel: 'مرنة', version: 0, rules: flexible, canEdit: true, templates: { flexible, balanced, conservative }, ...over });

describe('«إعدادات العائلة»', () => {
  it('shows «مرنة» as the default; choosing a mode and saving sends the full rules; one changed rule reads «مخصص»', async () => {
    const f = vi.fn((_u: string, init?: RequestInit) => reply(init?.method === 'PUT' ? settings({ mode: 'balanced', rules: balanced, version: 1 }) : settings()));
    vi.stubGlobal('fetch', f);
    render(<FamilySettingsPage search="?family=f1" />);
    expect(await screen.findByRole('heading', { name: 'إعدادات العائلة' })).toBeTruthy();
    expect((screen.getByRole('radio', { name: /مرنة/ }) as HTMLInputElement).checked).toBe(true);
    expect(screen.getByText('(الافتراضي)')).toBeTruthy();
    const save = screen.getByRole('button', { name: 'احفظ الإعدادات' }) as HTMLButtonElement;
    expect(save.disabled).toBe(true); // nothing changed yet
    fireEvent.click(screen.getByRole('radio', { name: /متوازنة/ }));
    fireEvent.click(save);
    await screen.findByText(/حُفظت الإعدادات/);
    const put = f.mock.calls.find(c => c[1]?.method === 'PUT')!;
    expect(String(put[0])).toContain('/api/governance/families/f1');
    expect(JSON.parse(String(put[1]!.body)).base.add_paternal).toEqual(r('ALL', 'TWO_RELATIVES'));
    // advanced: one rule changed → «مخصص», the other rules kept
    const selects = screen.getAllByRole('combobox');
    fireEvent.change(selects[selects.length - 1]!, { target: { value: 'DIRECT' } }); // content approval
    expect(screen.getByText('مخصص')).toBeTruthy();
    expect(screen.getAllByText('للمشرف في كل الأنماط.')).toHaveLength(2); // family name and import are fixed
  });

  it('a member sees the rules read-only', async () => {
    vi.stubGlobal('fetch', vi.fn(() => reply(settings({ canEdit: false }))));
    render(<FamilySettingsPage search="?family=f1" />);
    // Lead, owner ruling 2026-12-15 (D-295): a family may have several moderators (D-299), so the wording is plural.
    expect(await screen.findByText('يغيّر هذه الإعدادات مشرفو العائلة. يمكنك الاطلاع عليها.')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'احفظ الإعدادات' })).toBeNull();
    expect((screen.getByRole('radio', { name: /متوازنة/ }) as HTMLInputElement).disabled).toBe(true);
  });
});

describe('«طلباتي» and «الموافقات»', () => {
  it('lists my requests with their state and progress, and withdraws a waiting one', async () => {
    const mine = [
      { id: 'q1', category: 'add_paternal', approval: 'TWO_RELATIVES', state: 'pending', failure: null, summary: { action: 'add', relation: 'son', name: 'ماجد', to: 'فهد بن عبدالله' }, at: '2026-12-01T10:00:00Z', decidedAt: null, progress: { yes: 1, need: 2, escalated: false } },
      { id: 'q2', category: 'facts', approval: 'TWO_RELATIVES', state: 'failed', failure: 'not_allowed', summary: { action: 'facts', name: 'سامي', changes: [{ field: 'الحالة', before: 'حي', after: 'متوفى' }] }, at: '2026-12-01T09:00:00Z', decidedAt: null, progress: null },
    ];
    const f = vi.fn((u: string) => reply(String(u).includes('withdraw') ? { state: 'withdrawn' } : mine));
    vi.stubGlobal('fetch', f);
    render(<RequestsPage />);
    expect(await screen.findByText('إضافة ابن باسم ماجد إلى فهد بن عبدالله')).toBeTruthy();
    expect(screen.getByText('وافق ١ من ٢.')).toBeTruthy();
    expect(screen.getByText('تعذّر تنفيذه')).toBeTruthy();
    expect(screen.getByText('حي ← متوفى')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'اسحب الطلب' }));
    await waitFor(() => expect(f.mock.calls.some(c => String(c[0]).includes('/api/governance/requests/q1/withdraw'))).toBe(true));
  });

  it('shows scoped decisions and keeps unattributed mixed requests read-only', async () => {
    const row = { category: 'add_paternal', approval: 'MODERATOR_APPROVAL', at: '2026-12-01T10:00:00Z', author: null, mine: null,
      progress: { yes: 0, need: 1, escalated: false } };
    vi.stubGlobal('fetch', vi.fn(() => reply([
      { ...row, id: 'local', summary: { action: 'family_scope_new_son' } },
      { ...row, id: 'legacy', summary: { action: 'family_scope' } },
    ])));
    render(<ApprovalsPage />);
    expect(await screen.findByText('إنشاء سجل ابن جديد وربطه بوالده في عائلتك')).toBeTruthy();
    expect(screen.getByText('لا تتوفر تفاصيل موثوقة ضمن صلاحيتك لاتخاذ قرار بشأن هذا الطلب.')).toBeTruthy();
    expect(screen.getAllByRole('button', { name: /^أوافق$/ })).toHaveLength(1);
    expect(screen.getAllByRole('button', { name: /^لا أوافق$/ })).toHaveLength(1);
  });

  it('shows the retained approval and offers a fresh decision only when the additional scope is reviewable', async () => {
    let canDecide = false;
    vi.stubGlobal('fetch', vi.fn(() => reply([{
      id: 'q1', category: 'add_paternal', approval: 'MODERATOR_APPROVAL', at: '2026-12-01T10:00:00Z',
      author: null, mine: null, partiallyApproved: true, canDecide,
      progress: { yes: 0, need: 1, escalated: false },
      summary: canDecide ? { action: 'family_scope_compound', localActions: ['new_son', 'new_daughter'] } : { action: 'family_scope' },
    }])));
    const initial = render(<ApprovalsPage />);
    const retained = /موافقتك السابقة ما زالت سارية لنطاقها/;
    expect(await screen.findByText(retained)).toBeTruthy();
    expect(screen.queryByRole('button', { name: /^أوافق$/ })).toBeNull();
    initial.unmount();
    canDecide = true;
    render(<ApprovalsPage />);
    expect(await screen.findByText(retained)).toBeTruthy();
    expect(screen.queryByText(/وافقت عليه/)).toBeNull();
    expect(screen.getByRole('button', { name: /^أوافق$/ })).toBeTruthy();
  });

  it('approves; a «لا» asks to confirm first', async () => {
    const list = [{ id: 'q1', category: 'remove', approval: 'TWO_RELATIVES', summary: { action: 'remove', name: 'سامي بن عبدالله', reason: 'مكرر' }, at: '2026-12-01T10:00:00Z', author: 'فهد', mine: null, progress: { yes: 0, need: 2, escalated: false } }];
    const f = vi.fn((u: string, _i?: RequestInit) => reply(String(u).includes('vote') ? { state: 'pending' } : list));
    vi.stubGlobal('fetch', f);
    render(<ApprovalsPage />);
    expect(await screen.findByText('حذف سامي بن عبدالله من الشجرة')).toBeTruthy();
    expect(screen.getByText(/طلبه فهد/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'لا أوافق' }));
    expect(screen.getByText('رفضك يُنهي الطلب فلا يُنفّذ.')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'أوافق' }));
    expect(await screen.findByText('سُجّلت موافقتك.')).toBeTruthy();
    const v = f.mock.calls.find(c => String(c[0]).includes('/vote'))!;
    expect(JSON.parse(String(v[1]!.body))).toEqual({ answer: 'yes' });
  });
});

describe('a save sent for approval', () => {
  it('the tree client reports «gov_pending» and the frame shows «أُرسل للمراجعة» with a way to «طلباتي»', async () => {
    vi.stubGlobal('fetch', vi.fn(() => reply({ pending: { id: 'q9', approval: 'MODERATOR_APPROVAL', category: 'status_sensitive' } })));
    render(<GovPendingSheet />);
    let code = '';
    await act(async () => { await setFacts('p1', { life: 'deceased' }).catch((e: { code: string }) => { code = e.code; }); });
    expect(code).toBe('gov_pending');
    expect(screen.getByRole('dialog', { name: 'أُرسل للمراجعة' })).toBeTruthy();
    // Lead, owner ruling 2026-12-15 (D-295): any one of several moderators approves (D-299), so the wording is plural.
    expect(screen.getByText(/ينتظر اعتماد أحد مشرفي العائلة/)).toBeTruthy();
    expect(screen.getByRole('link', { name: 'طلباتي' }).getAttribute('href')).toBe('/requests');
  });

  it('D-219: a post held for the moderator reads as sent for review, not as an error, and is described in «طلباتي»', async () => {
    vi.stubGlobal('fetch', vi.fn(() => reply({ pending: { id: 'q8', approval: 'MODERATOR_APPROVAL', category: 'content' } })));
    let code = '';
    await createPost({ kind: 'text', body: 'خبر', audience: 'close' }).catch((e: { code: string }) => { code = e.code; });
    expect(code).toBe('gov_pending');
    expect(feedErrorText(code)).toContain('أُرسل للمراجعة');
    expect(describeRequest({ action: 'post', excerpt: 'خبر' })).toBe('نشر خبر: «خبر»');
    expect(describeRequest({ action: 'about' })).toBe('تعديل نبذة العائلة');
  });
});
