import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Root } from '../Root';
import { AddRelativeSheet } from '../tree/TreeActions';

// WP2 part 3 Web acceptance (F3-02, F3-04, F3-05, F3-10, C8, batch UI, invite-after-add, ProfileCompletion kin preview+confirm).
// Every UI label/pattern that can vary slightly lives in ASSUME so only ASSUME needs alignment if copy differs.
const ASSUME = {
  heading: 'راجع الصلة قبل الحفظ',
  confirmAdd: 'أكّد الإضافة',
  searchBtn: 'أضف',
  nameLabel: 'الاسم الأول',
  approvalNote: 'تحتاج هذه الإضافة موافقة وفق قواعد العائلة، فتُرسل للمراجعة بعد التأكيد.',
  possibleFamilyText: /العائلة|سجل محلي|لم نجد/,
  optionalToggle: /تفاصيل اختيارية|تفاصيل إضافية|خيارات إضافية|المزيد/,
  optionalFieldLabel: /سنة الميلاد|المدينة|اسم العائلة|ملاحظات/,
  extraAncestorLabel: /اسم الجد|اسم الجد|الجد|الأب الثاني/,
  batchToggle: /دفعة|أكثر من قريب|جماعية/,
  batchAddRow: /أضف صف|إضافة صف|أضف إلى القائمة|قريب آخر/,
  batchPreviewBtn: /معاينة الدفعة|معاينة الكل|راجع الكل|ابحث عن الكل/,
  batchConfirmBtn: /أكّد الكل|أكّد الإضافات|احفظ الدفعة|أكّد الدفعة/,
  batchStatuses: {
    // superseded by prototype parity #265 (bulk-done): «تمت الإضافة», «أُرسلت للمراجعة», «يحتاج استكمال المطابقة»
    saved: /تمت الإضافة/,
    gov_request: /أُرسلت للمراجعة/,
    review: /يحتاج استكمال المطابقة/,
    held: /معلّق|موقوف/,
    refused: /مرفوض|تعذّر|رُفض|لم تُقبل الإضافة/,
  },
  kinConfirmBtn: /أكّد الإضافة|أكّد/,
};

const reply = (body: unknown, status = 200) =>
  Promise.resolve(new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } }));

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

type Call = [string, RequestInit | undefined];
const callsTo = (fetch: ReturnType<typeof vi.fn>, path: string) =>
  (fetch.mock.calls as unknown as Call[]).filter(([u]) => u === path);

function setupSheet({
  node = { id: 'k', name: 'خالد', gender: 'm' as const },
  addOptions = {
    father: null,
    mother: null,
    motherlessChildren: [],
    otherWivesOfFather: [],
    hidden: 0,
    allowedRelations: ['son', 'daughter', 'wife', 'mother', 'brother', 'sister'],
    existingByCategory: {},
  },
  preview = () => reply({ outcome: 'will_create', relationText: 'ابن خالد', needsApproval: false, fingerprint: 'fp1' }),
  save = () => reply({ personId: 'p9', name: 'مازن', alive: true }),
  batch = () => reply({ rows: [] }),
}: {
  node?: { id: string; name: string; gender: 'm' | 'f' };
  addOptions?: Record<string, unknown>;
  preview?: (init?: RequestInit) => Promise<Response>;
  save?: (init?: RequestInit) => Promise<Response>;
  batch?: (init?: RequestInit) => Promise<Response>;
} = {}) {
  const fetch = vi.fn((url: string, init?: RequestInit) => {
    if (url === `/api/persons/${node.id}/add-options`) return reply(addOptions);
    if (url === `/api/persons/${node.id}/relatives/preview`) return preview(init);
    if (url === `/api/persons/${node.id}/relatives`) return save(init);
    if (url === `/api/persons/${node.id}/relatives/batch`) return batch(init);
    return reply({ personId: 'p9', name: 'مازن', link: 'https://qurba.test/i/' + 'a'.repeat(43), text: 'x' });
  });
  vi.stubGlobal('fetch', fetch);
  const added = vi.fn();
  render(<AddRelativeSheet node={node} onClose={() => {}} onAdded={added} />);
  return { fetch, added };
}

describe('AddRelativeSheet & ProfileCompletion (WP2 part 3)', () => {
  it('F3-02: AddRelativeSheet renders target-aware allowedRelations from add-options', async () => {
    setupSheet({
      addOptions: {
        father: { id: 'f1', name: 'سعد' },
        mother: null,
        motherlessChildren: [],
        otherWivesOfFather: [],
        hidden: 0,
        allowedRelations: ['son', 'daughter', 'wife'],
        existingByCategory: {},
      },
    });
    expect(await screen.findByLabelText('ابن')).toBeTruthy();
    expect(screen.getByLabelText('بنت')).toBeTruthy();
    expect(screen.getByLabelText('زوجة')).toBeTruthy();
    expect(screen.queryByLabelText('أب')).toBeNull();
    expect(screen.queryByLabelText('زوج')).toBeNull();
  });

  it('F3-04: displays existingByCategory relatives for the selected relation before typing', async () => {
    setupSheet({
      addOptions: {
        father: null,
        mother: null,
        motherlessChildren: [],
        otherWivesOfFather: [],
        hidden: 0,
        allowedRelations: ['son', 'daughter', 'wife'],
        existingByCategory: {
          son: [{ id: 's1', name: 'سعد' }],
          wife: [{ id: 'w1', name: 'سارة' }],
        },
      },
    });
    fireEvent.click(await screen.findByLabelText('ابن'));
    expect(await screen.findByText(/سعد/)).toBeTruthy();
    expect(screen.queryByText(/سارة/)).toBeNull();

    fireEvent.click(screen.getByLabelText('زوجة'));
    expect(await screen.findByText(/سارة/)).toBeTruthy();
  });

  it('F3-05: starts minimal (optional details collapsed; extra ancestor fields hidden until ask_more_names)', async () => {
    let call = 0;
    setupSheet({
      preview: () => {
        call += 1;
        return reply(
          call === 1
            ? { outcome: 'ask_more_names', relationText: 'يحتاج اسم الجد للتمييز', needsApproval: false }
            : { outcome: 'will_create', relationText: 'ابن خالد', needsApproval: false, fingerprint: 'fp2' },
        );
      },
    });
    fireEvent.click(await screen.findByLabelText('ابن'));
    expect(screen.getByLabelText(ASSUME.nameLabel)).toBeTruthy();
    expect(screen.queryByLabelText(ASSUME.extraAncestorLabel)).toBeNull();

    // Optional details start collapsed (closed <details> or not rendered).
    const toggleEl = screen.getByText(ASSUME.optionalToggle);
    const detailsEl = toggleEl.closest('details');
    if (detailsEl) {
      expect(detailsEl.open).toBe(false);
    } else {
      expect(screen.queryByLabelText(ASSUME.optionalFieldLabel)).toBeNull();
    }

    // Expanding optional details reveals optional controls.
    fireEvent.click(toggleEl);
    if (detailsEl) {
      expect(detailsEl.open).toBe(true);
    }
    expect(screen.getByLabelText(ASSUME.optionalFieldLabel)).toBeTruthy();

    // Submitting and receiving ask_more_names reveals extra ancestor field(s).
    fireEvent.change(screen.getByLabelText(ASSUME.nameLabel), { target: { value: 'مازن' } });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: ASSUME.searchBtn }));
    });
    expect(await screen.findByLabelText(ASSUME.extraAncestorLabel)).toBeTruthy();
  });

  it('shows clear Arabic review text and confirms cleanly for possible_family_not_person and needs_approval', async () => {
    // 1. possible_family_not_person
    const first = setupSheet({
      preview: () =>
        reply({
          outcome: 'possible_family_not_person',
          relationText: 'زوجة خالد',
          needsApproval: false,
          fingerprint: 'fp_fam',
        }),
    });
    fireEvent.click(await screen.findByLabelText('زوجة'));
    fireEvent.change(screen.getByLabelText(ASSUME.nameLabel), { target: { value: 'سلمى' } });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: ASSUME.searchBtn }));
    });
    expect(await screen.findByText(ASSUME.heading)).toBeTruthy();
    expect(screen.getByText(ASSUME.possibleFamilyText)).toBeTruthy();
    expect(screen.queryByText(/possible_family_not_person/)).toBeNull();
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: ASSUME.confirmAdd }));
    });
    expect(callsTo(first.fetch, '/api/persons/k/relatives')).toHaveLength(1);
    expect(JSON.parse(String(callsTo(first.fetch, '/api/persons/k/relatives')[0]![1]!.body))).toMatchObject({
      confirm: true,
      fingerprint: 'fp_fam',
    });
    expect(first.added).toHaveBeenCalled();

    cleanup();

    // 2. needs_approval
    const second = setupSheet({
      preview: () =>
        reply({
          outcome: 'needs_approval',
          relationText: 'ابن خالد',
          needsApproval: true,
          fingerprint: 'fp_app',
        }),
      save: () => reply({ status: 'gov_request', pending: true, govRequestId: 'g1' }),
    });
    fireEvent.click(await screen.findByLabelText('ابن'));
    fireEvent.change(screen.getByLabelText(ASSUME.nameLabel), { target: { value: 'مازن' } });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: ASSUME.searchBtn }));
    });
    expect(await screen.findByText(ASSUME.approvalNote)).toBeTruthy();
    expect(screen.queryByText(/needs_approval/)).toBeNull();
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: ASSUME.confirmAdd }));
    });
    expect(callsTo(second.fetch, '/api/persons/k/relatives')).toHaveLength(1);
    expect(JSON.parse(String(callsTo(second.fetch, '/api/persons/k/relatives')[0]![1]!.body))).toMatchObject({
      confirm: true,
      fingerprint: 'fp_app',
    });
  });

  it('batch add UI queues rows, previews without saving, confirms, and renders all 5 final statuses', async () => {
    let batchStep = 0;
    const { fetch } = setupSheet({
      batch: () => {
        batchStep += 1;
        if (batchStep === 1) {
          return reply({
            rows: [
              { outcome: 'will_create', relationText: 'ابن خالد', needsApproval: false, fingerprint: 'bfp1' },
              { outcome: 'needs_approval', relationText: 'ابنة خالد', needsApproval: true, fingerprint: 'bfp2' },
              { outcome: 'will_link_existing', relationText: 'أخ خالد', needsApproval: false, fingerprint: 'bfp3' },
              { outcome: 'will_create', relationText: 'ابن أخ خالد', needsApproval: false, fingerprint: 'bfp4' },
              { outcome: 'not_allowed', relationText: 'غير مسموح', needsApproval: false },
            ],
          });
        }
        return reply({
          rows: [
            { status: 'saved', personId: 'p10' },
            { status: 'gov_request', govRequestId: 'g10' },
            { status: 'review' },
            { status: 'held' },
            { status: 'refused' },
          ],
        });
      },
    });

    fireEvent.click(await screen.findByRole('button', { name: ASSUME.batchToggle }));

    // Queue multiple rows in the batch builder.
    const fillLastRow = (given: string) => {
      const inputs = screen.getAllByLabelText(ASSUME.nameLabel);
      fireEvent.change(inputs[inputs.length - 1]!, { target: { value: given } });
      // #260 REC-02 (superseded shape): each row now states relation, parent and life explicitly.
      const row = screen.getAllByTestId('batch-row').at(-1)!;
      fireEvent.change(within(row).getByLabelText('الصلة'), { target: { value: 'son' } });
      // Lead, owner ruling 2026-12-13: the life choice «لا أعرف» reads «غير محدد» (the parent choice keeps «لا أعرف»).
      for (const g of within(row).getAllByRole('group')) fireEvent.click(within(g).getAllByLabelText(/^(لا أعرف|غير محدد)$/)[0]!);
    };
    fillLastRow('مازن');
    for (const given of ['لمى', 'سعد', 'تميم', 'بدر']) {
      fireEvent.click(screen.getByRole('button', { name: ASSUME.batchAddRow }));
      fillLastRow(given);
    }

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: ASSUME.batchPreviewBtn }));
    });

    const batchCallsAfterPreview = callsTo(fetch, '/api/persons/k/relatives/batch');
    expect(batchCallsAfterPreview).toHaveLength(1);
    const previewReq = JSON.parse(String(batchCallsAfterPreview[0]![1]!.body));
    expect(previewReq.confirm).toBeUndefined();
    expect(previewReq.rows).toHaveLength(5);

    // Per-row outcomes are shown before confirming.
    expect(await screen.findByText(/ابن خالد/)).toBeTruthy();
    expect(screen.getByText(/ابنة خالد/)).toBeTruthy();

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: ASSUME.batchConfirmBtn }));
    });

    const batchCallsAfterConfirm = callsTo(fetch, '/api/persons/k/relatives/batch');
    expect(batchCallsAfterConfirm).toHaveLength(2);
    const confirmReq = JSON.parse(String(batchCallsAfterConfirm[1]![1]!.body));
    expect(confirmReq.confirm).toBe(true);
    expect(confirmReq.rows[0]).toMatchObject({ fingerprint: 'bfp1' });
    expect(confirmReq.rows[1]).toMatchObject({ fingerprint: 'bfp2' });

    // All 5 final statuses rendered.
    expect(await screen.findByText(ASSUME.batchStatuses.saved)).toBeTruthy();
    expect(screen.getByText(ASSUME.batchStatuses.gov_request)).toBeTruthy();
    expect(screen.getByText(ASSUME.batchStatuses.review)).toBeTruthy();
    expect(screen.getByText(ASSUME.batchStatuses.held)).toBeTruthy();
    expect(screen.getByText(ASSUME.batchStatuses.refused)).toBeTruthy();
  });

  it('invite-after-add renders «ادعُ <name> الآن» only for living non-hidden relatives', async () => {
    const cases = [
      { saveBody: { personId: 'p9', name: 'مازن', alive: true }, given: 'مازن', expectBtn: true },
      { saveBody: { personId: 'p10', name: 'سارة', alive: true, hiddenFromYou: true }, given: 'سارة', expectBtn: false },
      { saveBody: { personId: 'p11', name: 'سالم', alive: false }, given: 'سالم', expectBtn: false },
    ] as const;

    for (const c of cases) {
      setupSheet({
        preview: () => reply({ outcome: 'will_create', relationText: 'قريب خالد', needsApproval: false, fingerprint: 'fp_i' }),
        save: () => reply(c.saveBody),
      });
      fireEvent.click(await screen.findByLabelText('ابن'));
      fireEvent.change(screen.getByLabelText(ASSUME.nameLabel), { target: { value: c.given } });
      await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: ASSUME.searchBtn }));
      });
      await act(async () => {
        fireEvent.click(await screen.findByRole('button', { name: ASSUME.confirmAdd }));
      });
      // superseded by prototype parity #265 (rel-done): the invitation is the card «والآن، ادعه لينضم», no longer a button
      if (c.expectBtn) {
        expect(await screen.findByText('والآن، ادعه لينضم')).toBeTruthy();
      } else {
        expect(screen.queryByText('والآن، ادعه لينضم')).toBeNull();
      }
      cleanup();
    }
  });

  it('ProfileCompletion step kin calls /api/profile/kin/preview before saving /api/profile/kin with confirm+fingerprint', async () => {
    const profileBase = {
      gender: 'm',
      givenName: 'فهد',
      birth: { calendar: 'greg', year: 1990 },
      city: 'جدة',
      phone: '+966551234567',
      audiences: { phone: 'verified', city: 'verified' },
      audienceOptions: ['verified', 'close', 'self'],
      mother: null,
      spouses: [],
      milkMothers: [],
      maternalUncles: [],
      personId: 'p1',
      completion: {
        percent: 55,
        done: ['birth', 'city', 'phone', 'father', 'sisters'],
        missing: ['mother', 'brothers', 'spouse', 'children'],
        relatives: { joined: 0, total: 2 },
        items: [],
        next: 'mother',
        self: { done: 3, total: 3 },
        family: { done: 2, total: 6 },
        invites: { joined: 0, total: 2 },
      },
    };

    const fetch = vi.fn((url: string) => {
      if (url === '/api/profile') return reply(profileBase);
      if (url === '/api/profile/kin/preview') {
        return reply({ outcome: 'will_create', relationText: 'والدتك هيا محمد', needsApproval: false, fingerprint: 'kfp1' });
      }
      if (url === '/api/profile/kin') {
        return reply({ ...profileBase, mother: { given: 'هيا', alive: false, confirmed: true } });
      }
      return reply({});
    });
    vi.stubGlobal('fetch', fetch);

    render(<Root path="/profile/complete" search="" />);
    fireEvent.click(await screen.findByRole('button', { name: 'أضف والدتك' }));
    fireEvent.change(screen.getByLabelText('اسم والدتك'), { target: { value: 'هيا' } });
    fireEvent.change(screen.getByLabelText('اسم أبيها'), { target: { value: 'محمد' } });
    fireEvent.click(screen.getByLabelText('متوفاة رحمها الله'));
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'أضف والدتك' }));
    });

    // Must preview first and NOT save yet.
    expect(callsTo(fetch, '/api/profile/kin/preview')).toHaveLength(1);
    expect(callsTo(fetch, '/api/profile/kin')).toHaveLength(0);
    expect(await screen.findByText(/والدتك هيا محمد/)).toBeTruthy();

    // Confirm sends /api/profile/kin with confirm: true and fingerprint.
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: ASSUME.kinConfirmBtn }));
    });
    const kinSaves = callsTo(fetch, '/api/profile/kin');
    expect(kinSaves).toHaveLength(1);
    expect(JSON.parse(String(kinSaves[0]![1]!.body))).toEqual({
      kind: 'mother',
      name: { given: 'هيا', father: 'محمد' },
      alive: false,
      confirm: true,
      fingerprint: 'kfp1',
    });
    expect(await screen.findByText('والدتك: هيا')).toBeTruthy();
  });
});
