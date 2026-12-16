import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Root } from '../Root';
import { importFileProblem } from '../imports/importFile';

// GEDCOM import journey (UX-SPEC §8.4) and confirmations (FR-026). services/api/test/imports.test.ts covers the server for real.
const reply = (body: unknown, status = 200) => Promise.resolve(new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } }));
const counts = { individuals: 7, families: 2, men: 3, women: 3, unknownSex: 1, alive: 7, deceased: 0, parentLinks: 6, maternalLinks: 2, spouseLinks: 1, generations: 3 };
const preview = (over = {}) => ({
  id: '11111111-1111-1111-1111-111111111111', state: 'preview', fileName: 'family.ged', version: '5.5.1', encoding: 'utf-8', needsConfirmation: false, encodingConfirmed: false, sample: [],
  counts, notImported: { PHON: 2, NOTE: 1 }, issues: [{ code: 'no_sex', text: 'لم يُحدَّد هل هو ذكر أم أنثى', xref: '@I7@', name: 'مجهول' }], blocking: false, inFileDuplicates: [],
  candidates: [{ xref: '@I6@', personId: 'noura', name: 'نورة', nasab: 'نورة بنت عبدالله بن سعد بن ناصر', fileNasab: 'نورة بنت عبدالله بن سعد بن ناصر الاصطناعي', title: 'أختك' }, { xref: '@I5@', personId: 'abdullah', name: 'عبدالله', nasab: 'عبدالله بن سعد', title: 'أبوك' }],
  people: [{ xref: '@I1@', name: 'فهد', family: 'الاصطناعي', father: 'عبدالله', sex: 'm', birthYear: 1990 }, { xref: '@I6@', name: 'نورة', family: 'الاصطناعي', father: 'عبدالله', sex: 'f', birthYear: 1993 }],
  anchorXref: null, anchorPersonId: null, result: null, ...over,
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });
const filePeople = [
  { xref: '@I1@', nasab: 'فهد بن عبدالله بن سعد الاصطناعي', sex: 'm', birthYear: 1990, deceased: false, sameName: 1, line: ['@I5@'], mother: null },
  { xref: '@I9@', nasab: 'فهد بن عبدالله بن سعد بن ناصر الاصطناعي', sex: 'm', birthYear: 2001, deceased: false, sameName: 1, line: [], mother: null },
];
const share = { suggestedSlug: 'alwadi', invite: { slug: 'alwadi', link: 'https://qorbaa.com/f/alwadi', text: 'شجرة عائلة الاصطناعي في قُربى https://qorbaa.com/f/alwadi' }, canEdit: false, about: null, publishedAbout: false, aboutUpToDate: true };
const route = (url: string) => url.includes('/api/tree/focus/me') ? reply({ me: 'fahd' }) : url.includes('/api/family/share') ? reply(share) : url.includes('/people?q=') ? reply(filePeople) : url === '/api/imports' ? reply([{ id: '22222222-2222-2222-2222-222222222222', state: 'committed', fileName: 'old.ged', individuals: 12 }]) : null;

describe('GEDCOM import journey', () => {
  it('says what is and is not imported before upload, then previews counts, skipped data and problems', async () => {
    const fetch = vi.fn((url: string) => route(url) ?? reply(preview()));
    vi.stubGlobal('fetch', fetch);
    render(<Root path="/import" search="" />);
    expect(screen.getByText(/الهواتف والعناوين والبريد والملاحظات والصور/)).toBeTruthy();
    // Earlier imports are listed, so a wrong one can be found and undone.
    expect((await screen.findByRole('link', { name: /old\.ged/ })).getAttribute('href')).toBe('/import/22222222-2222-2222-2222-222222222222');
    const input = document.querySelector('input[type=file]') as HTMLInputElement;
    await act(async () => { fireEvent.change(input, { target: { files: [new File(['0 HEAD'], 'family.ged')] } }); });
    expect(await screen.findByRole('heading', { name: 'ما في الملف' })).toBeTruthy();
    const up = fetch.mock.calls.find(c => String(c[0]).startsWith('/api/imports?name='))!;
    expect(up[0]).toBe('/api/imports?name=family.ged');
    expect(((up as unknown[])[1] as { headers: Record<string, string> }).headers['content-type']).toBe('application/octet-stream');
    expect(screen.getByText(/أرقام هواتف \(٢\)، ملاحظات \(١\)/)).toBeTruthy();
    expect(screen.getByText(/لم يُحدَّد هل هو ذكر أم أنثى: مجهول/)).toBeTruthy();
    expect(screen.queryByText(/ادمج/)).toBeNull(); // no «ادمج الكل»
  });

  it('owner’s report: the file input does not filter by type (phones grey out «.ged»); an unsupported file is refused with a clear message', async () => {
    const fetch = vi.fn((url: string) => route(url) ?? reply(preview()));
    vi.stubGlobal('fetch', fetch);
    render(<Root path="/import" search="" />);
    const input = document.querySelector('input[type=file]') as HTMLInputElement;
    expect(input.hasAttribute('accept')).toBe(false);
    await act(async () => { fireEvent.change(input, { target: { files: [new File(['x'], 'photo.jpg')] } }); });
    expect((await screen.findByRole('alert')).textContent).toMatch(/غير مدعوم/);
    expect(fetch.mock.calls.some(c => String(c[0]).startsWith('/api/imports?name='))).toBe(false);
  });

  it('checks the chosen file by extension: .ged in any case, .txt, .xlsx and .csv pass; others and empty files do not', () => {
    for (const name of ['family.ged', 'FAMILY.GED', 'family.Ged', 'family.txt', 'a.xlsx', 'a.csv', 'شجرة العائلة.ged']) expect(importFileProblem({ name, size: 10 })).toBeNull();
    for (const name of ['photo.jpg', 'family', 'family.ged.pdf', '.hidden', 'doc.docx']) expect(importFileProblem({ name, size: 10 })).toMatch(/غير مدعوم/);
    expect(importFileProblem({ name: 'family.ged', size: 0 })).toMatch(/فارغ/);
  });

  it('D-106: once the anchor is chosen, says who is already in the tree, who is new and who stays apart; only unsettled people are asked', async () => {
    const plan = { matched: 4, newPeople: [{ xref: '@I3@', nasab: 'سعود بن فهد' }], unconnected: [{ xref: '@I8@', nasab: 'عبدالعزيز بن صالح' }], skipped: [{ xref: '@I7@', nasab: 'مجهول' }], ask: [], earlierPending: true };
    const fetch = vi.fn((url: string) => route(url) ?? (String(url).endsWith('/plan') ? reply(plan) : reply(preview())));
    vi.stubGlobal('fetch', fetch);
    render(<Root path="/import/11111111-1111-1111-1111-111111111111" search="" />);
    fireEvent.click(await screen.findByRole('radio', { name: /^فهد بن عبدالله بن سعد الاصطناعي/ }));
    expect(await screen.findByText('الموجودون في الشجرة (٤)')).toBeTruthy();
    const sent = fetch.mock.calls.find(c => String(c[0]).endsWith('/plan'))! as unknown[];
    expect(JSON.parse(String((sent[1] as RequestInit).body))).toEqual({ anchorXref: '@I1@', anchorPersonId: 'fahd', same: [], skip: [], families: {}, spousesOwn: true, sameInFile: [], leaveNew: [] });
    expect(screen.getByText('عبدالعزيز بن صالح')).toBeTruthy();
    expect(screen.getByText(/استيرادك السابق ما زال ينتظر تأكيد ربطه/)).toBeTruthy();
    expect(screen.queryAllByRole('radio', { name: 'هو نفسه' })).toHaveLength(0); // the walk settled them
    expect(screen.getByText(/سيُضاف ١ شخصًا جديدًا، ويُربط ٤ بمن في الشجرة دون تغيير ما فيها/)).toBeTruthy();
    // D-152: people with no tie to the family are excluded, and said so.
    expect(screen.getByText('بلا صلة بالعائلة')).toBeTruthy(); // #154: a tile
  });

  it('D-149/D-152: the root chosen (optional); found people kept or completed; new people all, none or one by one with a correction', async () => {
    const plan = { matched: 3, newPeople: [{ xref: '@I3@', nasab: 'سعود بن فهد' }, { xref: '@I4@', nasab: 'نايف بن فهد' }], unconnected: [], skipped: [], ask: [], earlierPending: false,
      root: { xref: '@I9@', fileNasab: 'إبراهيم الاصطناعي', personId: null, name: null, on: false, choices: [{ personId: 'ibr', name: 'إبراهيم', agree: true }, { personId: 'abd', name: 'عبدالله', agree: false }] },
      matchedPeople: [{ xref: '@I1@', nasab: 'فهد بن عبدالله', personId: 'fahd', name: 'فهد', fills: [] }, { xref: '@I2@', nasab: 'عبدالله بن سعد', personId: 'abd', name: 'عبدالله', fills: ['سنة الميلاد'] }], planHash: 'h' };
    const fetch = vi.fn((url: string) => route(url) ?? (String(url).endsWith('/plan') || String(url).endsWith('/commit') ? reply(String(url).endsWith('/plan') ? plan : preview({ state: 'committed', result: { persons: 1, relations: 1, pendingLinks: 1, skipped: 1, matched: 3 } })) : reply(preview())));
    vi.stubGlobal('fetch', fetch);
    render(<Root path="/import/11111111-1111-1111-1111-111111111111" search="" />);
    fireEvent.click(await screen.findByRole('radio', { name: /^فهد بن عبدالله بن سعد الاصطناعي/ }));
    // D-152: optional; nothing chosen until he chooses.
    // Lead, owner ruling 2026-12-15 (D-295): the root is a plain question («نعم / لا أعرف») instead of a list headed «لا أحدد»; «نعم» has the effect the choice had.
    const root = within(await screen.findByRole('group', { name: /هل جذر الملف \(إبراهيم الاصطناعي\) هو إبراهيم في شجرتكم/ }));
    expect((root.getByRole('radio', { name: 'لا أعرف' }) as HTMLInputElement).checked).toBe(true);
    expect(root.getAllByRole('radio').map(o => o.closest('label')?.textContent)).toEqual(['نعم', 'لا أعرف']);
    fireEvent.click(root.getByRole('radio', { name: 'نعم' }));
    await waitFor(() => expect(JSON.parse(String(((fetch.mock.calls as unknown[][]).filter(c => String(c[0]).endsWith('/plan')).pop()![1] as RequestInit).body)).rootPersonId).toBe('ibr'));
    fireEvent.click(screen.getByRole('radio', { name: /أكمل من الملف ما ينقص الشجرة فقط/ }));
    fireEvent.click(screen.getByRole('radio', { name: 'أراجعهم اسمًا اسمًا' }));
    fireEvent.click(screen.getByRole('checkbox', { name: /نايف بن فهد/ })); // leave him out
    fireEvent.click(screen.getAllByRole('button', { name: 'عدّل' })[0]!);
    fireEvent.change(screen.getByRole('textbox', { name: 'الاسم' }), { target: { value: 'سعد' } });
    fireEvent.change(screen.getByRole('textbox', { name: 'سنة الميلاد (اختياري)' }), { target: { value: '١٤٢٠' } });
    expect(screen.getByText(/سيُضاف ١ شخصًا جديدًا، ويُربط ٣ بمن في الشجرة مع إكمال ما ينقصها/)).toBeTruthy();
    fireEvent.click(await screen.findByRole('button', { name: 'استورد' })); // D08: once the plan of these choices is back
    await screen.findAllByText(/./);
    const sent = fetch.mock.calls.find(c => String(c[0]).endsWith('/commit'))! as unknown[];
    expect(JSON.parse(String((sent[1] as RequestInit).body))).toEqual({ anchorXref: '@I1@', anchorPersonId: 'fahd', same: [], skip: ['@I4@'], rootPersonId: 'ibr', fill: 'all', edits: { '@I3@': { given: 'سعد', birthYear: 1420 } }, families: {}, spousesOwn: true, sameInFile: [], planHash: 'h' });
  });

  it('WP1 (D08): the commit sends back the plan hash; a stale plan is refused, explained and planned again', async () => {
    const plan = { matched: 1, newPeople: [{ xref: '@I3@', nasab: 'سعود بن فهد' }], unconnected: [], skipped: [], ask: [], earlierPending: false, planHash: 'h1' };
    let stale = true;
    const fetch = vi.fn((url: string) => route(url) ?? (String(url).endsWith('/plan') ? reply(plan)
      : String(url).endsWith('/commit') ? (stale ? (stale = false, reply({ error: 'plan_changed' }, 409)) : reply(preview({ state: 'committed', result: { persons: 1, relations: 1, pendingLinks: 0, skipped: 0, matched: 1 } }))) : reply(preview())));
    vi.stubGlobal('fetch', fetch);
    render(<Root path="/import/11111111-1111-1111-1111-111111111111" search="" />);
    fireEvent.click(await screen.findByRole('radio', { name: /^فهد بن عبدالله بن سعد الاصطناعي/ }));
    await waitFor(() => expect(fetch.mock.calls.some(c => String(c[0]).endsWith('/plan'))).toBe(true));
    const plans = () => fetch.mock.calls.filter(c => String(c[0]).endsWith('/plan')).length;
    const before = plans();
    fireEvent.click(await screen.findByRole('button', { name: 'استورد' }));
    expect(await screen.findByText(/تغيّرت الشجرة أو قراراتك بعد مراجعة الخطة/)).toBeTruthy();
    await waitFor(() => expect(plans()).toBeGreaterThan(before));
    const sent = fetch.mock.calls.find(c => String(c[0]).endsWith('/commit'))! as unknown[];
    expect(JSON.parse(String((sent[1] as RequestInit).body)).planHash).toBe('h1');
  });

  it('WP1 (D08): the import button waits for the plan of the current choices and its hash', async () => {
    const plan = (hash?: string) => ({ matched: 1, newPeople: [{ xref: '@I3@', nasab: 'سعود بن فهد' }], unconnected: [], skipped: [], ask: [], earlierPending: false, ...(hash ? { planHash: hash } : {}) });
    const answers: (() => Promise<Response>)[] = [() => reply(plan())];
    let release: (() => void) | null = null;
    const fetch = vi.fn((url: string) => route(url) ?? (String(url).endsWith('/plan')
      ? (answers.shift() ?? (() => new Promise<Response>(res => { release = () => { void reply(plan('h2')).then(res); }; })))()
      : String(url).endsWith('/commit') ? reply(preview({ state: 'committed', result: { persons: 1, relations: 1, pendingLinks: 0, skipped: 0, matched: 1 } })) : reply(preview())));
    vi.stubGlobal('fetch', fetch);
    render(<Root path="/import/11111111-1111-1111-1111-111111111111" search="" />);
    fireEvent.click(await screen.findByRole('radio', { name: /^فهد بن عبدالله بن سعد الاصطناعي/ }));
    // A plan without a hash: the import stays disabled.
    const waiting = await screen.findByRole('button', { name: 'جارٍ تحديث الخطة…' });
    expect((waiting as HTMLButtonElement).disabled).toBe(true);
    // A new choice asks for a new plan; until it is back, the button stays disabled (no stale or missing hash).
    fireEvent.click(await screen.findByRole('radio', { name: 'لا تضف أحدًا منهم' }));
    await waitFor(() => expect(release).not.toBeNull());
    expect((screen.getByRole('button', { name: 'جارٍ تحديث الخطة…' }) as HTMLButtonElement).disabled).toBe(true);
    await act(async () => { release!(); });
    const go = await screen.findByRole('button', { name: 'استورد' });
    expect((go as HTMLButtonElement).disabled).toBe(false);
    await act(async () => { fireEvent.click(go); });
    const sent = fetch.mock.calls.find(c => String(c[0]).endsWith('/commit'))! as unknown[];
    expect(JSON.parse(String((sent[1] as RequestInit).body))).toMatchObject({ skip: ['@I3@'], planHash: 'h2' });
    const lastPlan = JSON.parse(String(((fetch.mock.calls as unknown[][]).filter(c => String(c[0]).endsWith('/plan')).pop()![1] as RequestInit).body));
    expect(lastPlan.leaveNew).toEqual(['@I3@']); // planned with the choice the commit sends
  });

  it('D-106: after the import, a person can be looked up in the file to see where he went', async () => {
    const found = [{ ...filePeople[0], status: 'apart' }];
    const fetch = vi.fn((url: string) => url.includes('/people?q=') ? reply(found) : route(url) ?? reply(preview({ state: 'committed', result: { persons: 6, relations: 7, pendingLinks: 1, skipped: 1, matched: 3 } })));
    vi.stubGlobal('fetch', fetch);
    render(<Root path="/import/11111111-1111-1111-1111-111111111111" search="" />);
    fireEvent.change(await screen.findByRole('textbox', { name: 'ابحث عن شخص في الملف' }), { target: { value: 'فهد عبدالله' } });
    expect(await screen.findByText(/أُضيف منفصلًا: لا يتصل بك في الملف/)).toBeTruthy();
  });

  it('a cancelled import opened again says so instead of showing an empty preview (owner’s report)', async () => {
    vi.stubGlobal('fetch', vi.fn((url: string) => route(url) ?? reply(preview({ state: 'discarded', staged: false }))));
    render(<Root path="/import/11111111-1111-1111-1111-111111111111" search="" />);
    expect(await screen.findByRole('heading', { name: 'أُلغي هذا الاستيراد' })).toBeTruthy();
    expect(screen.queryByRole('radio', { name: 'هو نفسه' })).toBeNull();
  });

  it('the import button explains itself until the anchor is chosen; «هو نفسه» is sent per person', async () => {
    const plan = { matched: 2, newPeople: [], unconnected: [], skipped: [], ask: [preview().candidates[0]], earlierPending: false, planHash: 'h' };
    const fetch = vi.fn((url: string, init?: RequestInit) => route(url) ?? (String(url).endsWith('/plan') ? reply(plan) : String(url).endsWith('/commit') ? reply(preview({ state: 'committed', result: { persons: 6, relations: 7, pendingLinks: 2, skipped: 1 } })) : reply(preview())));
    vi.stubGlobal('fetch', fetch);
    render(<Root path="/import/11111111-1111-1111-1111-111111111111" search="" />);
    const go = await screen.findByRole('button', { name: 'اختر من أنت في الملف أولًا' });
    expect((go as HTMLButtonElement).disabled).toBe(true);
    // Owner's report: two people with the same three-part name are shown with their lineage and a warning.
    fireEvent.click(await screen.findByRole('radio', { name: /^فهد بن عبدالله بن سعد الاصطناعي/ }));
    expect(screen.getAllByText(/شخص آخر بالاسم الثلاثي نفسه/)).toHaveLength(2);
    // WP1 UI: the anchor note is announced with aria-live (polite), not role=status: the bulk preview is the screen's one status.
    expect(screen.getByText(/^اخترت:/).getAttribute('aria-live')).toBe('polite');
    expect(screen.getByText(/^اخترت:/).textContent).toContain('تأكد من الجد الرابع');
    // Owner's rule: his father in the file (@I5@) is matched with him, never asked as «هو نفسه»; the list waits for the plan.
    expect(await screen.findAllByRole('radio', { name: 'هو نفسه' })).toHaveLength(1);
    expect(screen.getByText('نورة بنت عبدالله بن سعد بن ناصر الاصطناعي')).toBeTruthy(); // the file side, full lineage
    expect(screen.getByText('نورة بنت عبدالله بن سعد بن ناصر')).toBeTruthy(); // the tree side
    expect(screen.getByText(/^اخترت:/).textContent).toContain('يُربط معه أبوه وأجداده وأمه');
    // Owner, 2026-11-17: three choices for each one asked.
    // #154 §3: the unsettled record is deferred by default, and counted as «ملتبسون».
    expect((screen.getByRole('radio', { name: /أجّل هذا السجل/ }) as HTMLInputElement).checked).toBe(true);
    expect(screen.getByText('ملتبسون')).toBeTruthy();
    fireEvent.click(screen.getByRole('radio', { name: 'هو نفسه' }));
    const importButton = await screen.findByRole('button', { name: 'استورد' }); // D08: once the plan of these choices is back
    await act(async () => { fireEvent.click(importButton); });
    const commit = fetch.mock.calls.find(c => String(c[0]).endsWith('/commit'))! as unknown[];
    expect(JSON.parse(String((commit[1] as RequestInit).body))).toEqual({ anchorXref: '@I1@', anchorPersonId: 'fahd', same: [{ xref: '@I6@', personId: 'noura' }], skip: [], families: {}, spousesOwn: true, sameInFile: [], planHash: 'h' });
    // Owner, 2026-12-01: a congratulation, the summary, and the family invitation with WhatsApp and copy.
    expect(await screen.findByRole('heading', { name: 'مبارك! أنشأت شجرة العائلة' })).toBeTruthy();
    expect(screen.getByText(/ربطًا بانتظار تأكيد/).textContent).toContain('٢');
    expect((await screen.findByRole('link', { name: 'شارك دعوة العائلة عبر واتساب' })).getAttribute('href')).toContain('wa.me');
    expect(screen.getByRole('button', { name: 'انسخ رابط دعوة العائلة' })).toBeTruthy();
    expect(screen.getByRole('link', { name: 'اذهب إلى الشجرة' }).getAttribute('href')).toBe('/tree');
    expect(screen.getByRole('button', { name: 'تراجع عن هذا الاستيراد' })).toBeTruthy();
  });

  it('a Windows-1256 file asks whether the names read correctly', async () => {
    vi.stubGlobal('fetch', vi.fn((url: string) => route(url) ?? reply(preview({ encoding: 'windows-1256', needsConfirmation: true, sample: ['فهد الاصطناعي'] }))));
    render(<Root path="/import/11111111-1111-1111-1111-111111111111" search="" />);
    expect(await screen.findByRole('heading', { name: 'هل تقرأ هذه الأسماء صحيحة؟' })).toBeTruthy();
    expect(screen.getByText('فهد الاصطناعي')).toBeTruthy();
  });

  it('D-280: previews removed and retained records before submitting the rollback fingerprint', async () => {
    const committed = preview({ state: 'committed', result: { persons: 6, relations: 7, pendingLinks: 1, skipped: 0 } });
    const fetch = vi.fn((url: string, init?: RequestInit) => {
      if (route(url)) return route(url)!;
      if (url.endsWith('/rollback/preview')) return reply({ fingerprint: 'reviewed-plan', removed: 4, kept: 2, transfers: 0, redundantRemoved: 0, ambiguous: [], laterEdits: { total: 3 } });
      if (url.endsWith('/rollback')) return reply({ ...committed, state: 'rolled_back' });
      return reply(committed);
    });
    vi.stubGlobal('fetch', fetch);
    render(<Root path="/import/11111111-1111-1111-1111-111111111111" search="" />);
    const undo = await screen.findByRole('button', { name: 'تراجع عن هذا الاستيراد' });
    await act(async () => { fireEvent.click(undo); });
    const text = (await screen.findByRole('alert')).textContent!;
    expect(text).toContain('سيُحذف ٤');
    expect(text).toContain('ويبقى ٢');
    expect(fetch.mock.calls.some(([url]) => url.endsWith('/rollback'))).toBe(false);
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'تراجع رغم ذلك' })); });
    expect(await screen.findByText('اكتمل التراجع الانتقائي عن الاستيراد.')).toBeTruthy();
    expect(JSON.parse(String(((fetch.mock.calls as unknown[][]).filter(c => String(c[0]).endsWith('/rollback')).pop()![1] as RequestInit).body))).toEqual({ confirm: true, fingerprint: 'reviewed-plan' });
  });
});

describe('confirmations', () => {
  it('lists pending links and answers them', async () => {
    const fetch = vi.fn((url: string) => url.endsWith('changes/pending')
      ? reply([{ id: 'c1', kind: 'identity_link', author: 'فهد', targetName: 'عبدالله', detail: 'هو نفسه (استيراد)', yes: 0, required: 2, mine: null,
        authorNasab: 'فهد بن عبدالله بن إبراهيم الاصطناعي', targetNasab: 'عبدالله بن إبراهيم الاصطناعي', source: { file: 'family.ged', at: '2026-11-13T10:00:00Z' },
        links: [{ file: 'عبدالله بن إبراهيم بن زيد', tree: 'عبدالله بن إبراهيم الاصطناعي', reason: 'هو نفسه (استيراد)' }] }])
      : url.endsWith('claims/pending') ? reply([]) : reply({ state: 'pending' }));
    vi.stubGlobal('fetch', fetch);
    render(<Root path="/confirmations" search="" />);
    // Owner's review: who asked, from which file, and the pair with full lineages.
    expect((await screen.findByText(/طلبه:/)).textContent).toContain('فهد بن عبدالله بن إبراهيم الاصطناعي');
    expect(screen.getByText(/طلبه:/).textContent).toContain('family.ged');
    expect(screen.getByText('عبدالله بن إبراهيم بن زيد')).toBeTruthy();
    expect(screen.getByText('عبدالله بن إبراهيم الاصطناعي')).toBeTruthy();
    expect(screen.getByText(/يحتاج تأكيد قريبين \(٠ من ٢\)/)).toBeTruthy();
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'نعم، هو نفسه' })); });
    expect((await screen.findByRole('status')).textContent).toBe('سُجّل تأكيدك، وننتظر تأكيد قريب آخر.');
  });

  it('#82: the Excel way is folded under the file button; a table with problems lists them by row', async () => {
    const problems = [{ row: 3, column: 'المعرف', message: 'المعرّف «1» مكرر (أول مرة في السطر 2).' }, { row: 4, column: 'معرف الأب', message: 'لا يوجد شخص بالمعرّف «9» في الملف.' }];
    const fetch = vi.fn((url: string) => route(url) ?? reply({ error: 'table_invalid', message: 'في الملف 2 ملاحظة تمنع الاستيراد. صحّحها في الملف ثم ارفعه من جديد.', problems }, 400));
    vi.stubGlobal('fetch', fetch);
    render(<Root path="/import" search="" />);
    const more = screen.getByText('ليست عندك إلا قائمة في Excel؟');
    expect((more.closest('details') as HTMLDetailsElement).open).toBe(false);
    expect(screen.getByRole('link', { name: 'نزّل قالب Excel' }).getAttribute('href')).toBe('/api/imports/template.xlsx');
    const input = document.querySelector('input[type=file]') as HTMLInputElement;
    expect(input.accept).toBe(''); // no type filter: phones grey out .ged; .xlsx and .csv pass the check after the choice
    await act(async () => { fireEvent.change(input, { target: { files: [new File(['x'], 'عائلتي.xlsx')] } }); });
    expect((await screen.findByRole('alert')).textContent).toContain('تمنع الاستيراد');
    expect(screen.getByText('تفاصيل الأخطاء (٢)')).toBeTruthy();
    expect(screen.getByText(/لا يوجد شخص بالمعرّف «9»/)).toBeTruthy();
    expect(screen.getByText('السطر ٤ · معرف الأب')).toBeTruthy();
  });
});
