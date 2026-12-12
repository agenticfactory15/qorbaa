import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Root } from '../Root';

// P5 acceptance tests (D-273): prototype founder.tsx Review (stage 3), Draft, ImportDone. Real shapes (services/api/src/imports):
// POST /api/imports/:id/plan → Plan, DELETE /api/imports/:id → { state }, GET /api/imports/:id → Preview with draftExpiresAt (GAP-R6, 14 days).
// Decisions kept: import undo with preview + fingerprint (D-152), bulk decisions (GAP-R4), 14-day drafts, «انتهت مدة هذه المسودة» (ImportDecisions.test),
// the button «استورد» (D08) and the link «اذهب إلى الشجرة» (ImportScreen.test): the prototype's wording «اعتمد الاستيراد» / «اعرض الشجرة» is NOT pinned.
const reply = (body: unknown, status = 200) => Promise.resolve(new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } }));
const counts = { individuals: 7, families: 2, men: 3, women: 3, unknownSex: 1, alive: 7, deceased: 0, parentLinks: 6, maternalLinks: 2, spouseLinks: 1, generations: 3 };
const ID = '11111111-1111-1111-1111-111111111111';
const preview = (over = {}) => ({
  id: ID, state: 'preview', fileName: 'family.xlsx', version: '5.5.1', encoding: 'utf-8', needsConfirmation: false, encodingConfirmed: false, sample: [],
  counts, notImported: {}, issues: [], blocking: false, inFileDuplicates: [], candidates: [], people: [], anchorXref: null, anchorPersonId: null, result: null,
  draftExpiresAt: '2026-12-26T10:00:00Z', ...over,
});
const filePeople = [{ xref: '@I1@', nasab: 'فهد بن عبدالله بن سعد الاصطناعي', sex: 'm', birthYear: 1990, deceased: false, sameName: 0, line: [], mother: null }];
const plan = { matched: 2, newPeople: [{ xref: '@I3@', nasab: 'سعود بن فهد' }], unconnected: [], skipped: [], ask: [], earlierPending: false, planHash: 'h' };
const share = { suggestedSlug: 'alwadi', invite: { slug: 'alwadi', link: 'https://qorbaa.com/f/alwadi', text: 'شجرة عائلة الاصطناعي في قُربى https://qorbaa.com/f/alwadi' }, canEdit: false, about: null, publishedAbout: false, aboutUpToDate: true };
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });
const stub = (p: unknown) => {
  const f = vi.fn((url: string, init?: RequestInit) => url.includes('/api/tree/focus/me') ? reply({ me: 'fahd' }) : url.includes('/api/family/share') ? reply(share)
    : url.includes('/people?q=') ? reply(filePeople) : url === '/api/imports' ? reply([]) : init?.method === 'DELETE' ? reply({ state: 'discarded' })
    : url.endsWith('/plan') ? reply(plan) : reply(p));
  vi.stubGlobal('fetch', f); return f;
};
const toReview = async () => {
  fireEvent.click(await screen.findByRole('radio', { name: /^فهد بن عبدالله بن سعد الاصطناعي/ }));
  await screen.findByRole('button', { name: 'استورد' });
};

describe('stage 3: review and approve (prototype «review»)', () => {
  it('names the stage «المرحلة ٣ من ٣ · راجع واعتمد» once the plan is there, and explains what happens to each person', async () => {
    stub(preview());
    render(<Root path={`/import/${ID}`} search="" />);
    await toReview();
    expect(screen.getByText('المرحلة ٣ من ٣ · راجع واعتمد')).toBeTruthy();
    const more = screen.getByText('ماذا يحدث لكل شخص بعد الاعتماد؟').closest('details')!;
    for (const t of ['جديد:', 'مطابق:', 'عند انضمامه:', 'من ليس في الشجرة:']) expect(more.textContent).toContain(t);
    expect(more.textContent).toMatch(/عند انضمامه:.*يطالب كل شخص بمكانه وحسابه بعد التحقق منه/);
  });
});

describe('draft (prototype «draft»): saved for 14 days, continue or delete', () => {
  const open = async () => {
    const f = stub(preview());
    render(<Root path={`/import/${ID}`} search="" />);
    await toReview();
    fireEvent.click(screen.getByRole('button', { name: 'احفظ مسودة وأكمل لاحقًا' }));
    return f;
  };

  it('«احفظ مسودة وأكمل لاحقًا» shows «حُفظت مسودة الاستيراد» with the 14 days and the two ways on', async () => {
    await open();
    expect(await screen.findByRole('heading', { name: 'حُفظت مسودة الاستيراد' })).toBeTruthy();
    expect(screen.getByText(/١٤ يومًا/)).toBeTruthy();
    expect(screen.getByRole('button', { name: 'أكمل المراجعة' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'احذف المسودة' })).toBeTruthy();
  });

  it('«أكمل المراجعة» goes back to the review with the choices; nothing is deleted', async () => {
    const f = await open();
    fireEvent.click(await screen.findByRole('button', { name: 'أكمل المراجعة' }));
    expect(await screen.findByRole('button', { name: 'استورد' })).toBeTruthy();
    expect(screen.queryByRole('heading', { name: 'حُفظت مسودة الاستيراد' })).toBeNull();
    expect(f.mock.calls.some(c => c[1]?.method === 'DELETE')).toBe(false);
  });

  it('«احذف المسودة» asks first («لن يُحذف شيء من شجرة…»), then deletes only the draft on the server', async () => {
    const f = await open();
    fireEvent.click(await screen.findByRole('button', { name: 'احذف المسودة' }));
    const dialog = await screen.findByRole('alertdialog', { name: 'حذف مسودة الاستيراد؟' });
    expect(dialog.textContent).toMatch(/لن يُحذف شيء من شجرة/);
    expect(f.mock.calls.some(c => c[1]?.method === 'DELETE')).toBe(false);
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'احذف' })); });
    await waitFor(() => expect(f.mock.calls.some(c => c[1]?.method === 'DELETE' && String(c[0]) === `/api/imports/${ID}`)).toBe(true));
    expect(screen.queryByRole('heading', { name: 'حُفظت مسودة الاستيراد' })).toBeNull();
  });

  it('declining the confirmation keeps the draft', async () => {
    const f = await open();
    fireEvent.click(await screen.findByRole('button', { name: 'احذف المسودة' }));
    const dialog = await screen.findByRole('alertdialog', { name: 'حذف مسودة الاستيراد؟' });
    fireEvent.click(within(dialog).getByRole('button', { name: /رجوع|لا/ }));
    expect(screen.getByRole('heading', { name: 'حُفظت مسودة الاستيراد' })).toBeTruthy();
    expect(f.mock.calls.some(c => c[1]?.method === 'DELETE')).toBe(false);
  });
});



describe('import done (prototype «import-done»): the next steps', () => {
  const committed = preview({ state: 'committed', result: { persons: 5, relations: 6, pendingLinks: 0, skipped: 0, matched: 2, created: 3, linked: 2, deferred: 1 } });

  it('offers personal invitations for named relatives and completing the direct relatives, besides the family link', async () => {
    stub(committed);
    render(<Root path={`/import/${ID}`} search="" />);
    expect((await screen.findByRole('link', { name: 'دعوات شخصية لأقارب محددين' })).getAttribute('href')).toBe('/invite');
    expect(screen.getByRole('link', { name: 'أكمل أقاربك المباشرين' }).getAttribute('href')).toBe('/relatives');
    expect(screen.getByRole('link', { name: 'شارك دعوة العائلة عبر واتساب' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'تراجع عن هذا الاستيراد' })).toBeTruthy(); // D-152 stays
  });

  it('in the family-app intent «التالي: تطبيق العائلة» leads to the app setup; otherwise it is not shown', async () => {
    stub(committed);
    render(<Root path={`/import/${ID}`} search="?intent=app" />);
    expect((await screen.findByRole('link', { name: 'التالي: تطبيق العائلة' })).getAttribute('href')).toBe('/family-setup?intent=app');
    // Lead, owner report 2026-12-13: creating the app, no invite link or message is offered here (D-292).
    expect(screen.queryByRole('heading', { name: 'ادعُ أقاربك إليها بهذا الرابط' })).toBeNull();
    expect(screen.queryByRole('link', { name: 'دعوات شخصية لأقارب محددين' })).toBeNull();
    cleanup();
    stub(committed);
    render(<Root path={`/import/${ID}`} search="" />);
    await screen.findByRole('link', { name: 'دعوات شخصية لأقارب محددين' });
    expect(screen.queryByRole('link', { name: 'التالي: تطبيق العائلة' })).toBeNull();
  });
});
