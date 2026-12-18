import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Root } from '../Root';
import { FoundingImport } from '../moderation/FoundingImport';
import { FactsSheet } from '../tree/TreeActions';
import { FamilyHub } from '../tree/FamilyHub';

// Owner's notes of 2026-11-24 (synthetic names, D-057). The server is covered by services/api/test/imports-quality-export.test.ts.
const reply = (body: unknown, status = 200) => Promise.resolve(new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } }));
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe('«جودة البيانات»', () => {
  it('lists problems by kind, each with the action that opens the right editor', async () => {
    vi.stubGlobal('fetch', vi.fn(() => reply({ people: 9, counts: { death_before_birth: 1, no_father: 1, spouse_in_family: 1, maybe_hijri: 1 }, issues: [
      { code: 'death_before_birth', personId: 'p1', name: 'ناصر', nasab: 'ناصر بن عبدالله', detail: '٢٠٠٠م · ١٩٩٠م', fix: 'facts', href: null, own: false },
      { code: 'no_father', personId: 'p2', name: 'يتيم', nasab: 'يتيم', detail: null, fix: 'father', href: null, own: false },
      { code: 'spouse_in_family', personId: 'p3', name: 'هند', nasab: 'هند', detail: 'الاصطناعي', fix: 'family', href: null, own: false },
      { code: 'maybe_hijri', personId: 'p4', name: 'خالد', nasab: 'خالد بن سعد', detail: '١٤٠٠م', fix: null, href: null, own: true },
    ] })));
    render(<Root path="/tree/quality" search="" />);
    expect(await screen.findByRole('heading', { name: 'جودة البيانات' })).toBeTruthy();
    expect(screen.getByText('الوفاة قبل الميلاد (١)')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'صحّح البيانات' }).getAttribute('href')).toBe('/tree/p1?fix=facts');
    expect(screen.getByRole('link', { name: 'أضف الأب' }).getAttribute('href')).toBe('/tree/p2?fix=father');
    expect(screen.getByRole('link', { name: 'غيّر العائلة' }).getAttribute('href')).toBe('/tree/p3?fix=facts');
    expect(screen.getByText(/يصحّحه بنفسه من ملفه/)).toBeTruthy();
  });

  it('tells his own entries outside his tree apart and opens their editor on the page (D-307)', async () => {
    const fetch = vi.fn((url: string) => {
      if (url.endsWith('/persons/p9/facts')) return reply({ life: 'alive', birth: null, death: null, names: { given: 'ماجد', family: 'الغريب', kunya: null, nickname: null }, city: null, citySelection: null, can: 'all' });
      return reply({ people: 5, counts: { not_connected: 2 }, issues: [
        { code: 'not_connected', personId: 'p9', name: 'ماجد', nasab: 'ماجد بن زيد بن سعد', detail: 'زوج نورة بنت عبدالله · عائلة الغريب', fix: null, href: null, own: false, gender: 'm', edit: true },
        { code: 'not_connected', personId: 'p8', name: 'رائد', nasab: 'رائد', detail: 'من الاستيراد «أسرة.ged»', fix: 'import', href: '/import/b1', own: false, gender: 'm', edit: true },
      ] });
    });
    vi.stubGlobal('fetch', fetch);
    render(<Root path="/tree/quality" search="" />);
    expect(await screen.findByText('ماجد بن زيد بن سعد')).toBeTruthy();
    expect(screen.getByText(/زوج نورة بنت عبدالله · عائلة الغريب/)).toBeTruthy();
    expect(screen.getByRole('link', { name: 'افتح الاستيراد' }).getAttribute('href')).toBe('/import/b1');
    fireEvent.click(screen.getByRole('button', { name: 'عدّل بيانات ماجد بن زيد بن سعد' }));
    await waitFor(() => expect(fetch.mock.calls.some(c => String(c[0]).endsWith('/persons/p9/facts'))).toBe(true));
  });

  it('says so when nothing needs correcting', async () => {
    vi.stubGlobal('fetch', vi.fn(() => reply({ people: 4, counts: {}, issues: [] })));
    render(<Root path="/tree/quality" search="" />);
    expect(await screen.findByText(/* Lead, owner ruling 2026-12-15: Arabic number agreement (ui/count). */ /لم نجد ما يحتاج تصحيحًا لدى ٤ أشخاص/)).toBeTruthy();
  });
});

describe('changing the family of someone saved in it', () => {
  it('asks once, ends that family, then opens the family link (D-171)', async () => {
    let left = false;
    const fetch = vi.fn((url: string, init?: RequestInit) => {
      if (url.endsWith('/leave-family')) { left = true; return reply({ id: 'c1', family: 'الاصطناعي' }); }
      if (url.endsWith('/facts')) return reply({ life: 'alive', birth: null, death: null, names: { given: 'هند', family: 'الآخر', kunya: null, nickname: null }, city: null, citySelection: null, can: 'all',
        familyLeave: left ? null : 'الاصطناعي', familyConnection: left ? { node: 'w', family: 'الآخر', ancestors: [], linkedFamily: null } : null });
      return reply({}, init ? 200 : 200);
    });
    vi.stubGlobal('fetch', fetch);
    render(<FactsSheet node={{ id: 'w', name: 'هند', gender: 'f' }} onClose={() => undefined} onSaved={() => undefined} onLinked={() => undefined} />);
    fireEvent.click(await screen.findByRole('button', { name: 'ليست من هذه العائلة؟ غيّر العائلة' }));
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'نعم، ليست من عائلة الاصطناعي' })); });
    expect(fetch.mock.calls.some(c => String(c[0]).endsWith('/persons/w/leave-family'))).toBe(true);
    expect(await screen.findByRole('button', { name: 'ابحث عن عائلته' })).toBeTruthy(); // RelativeFamilyMatch opened
  });
});

describe('tree tools', () => {
  const n = (id: string, name: string, gender: 'm' | 'f', title: string | null, extra = {}) => ({ id, name, gender, alive: true, registered: false, title, ...extra });
  const focus = (id: string, name: string) => ({
    me: 'fahd',
    person: { ...n(id, name, 'm', id === 'fahd' ? 'أنت' : 'أخوك'), family: 'الاصطناعي', nasab: [n(id, name, 'm', null)], path: [], counts: { sons: 0, daughters: 0, descendants: 0 }, mother: null, spouses: [], milkMothers: [] },
    grandfather: null, fatherId: null, fatherGeneration: [], siblings: [], children: [],
  });
  it('offer data quality and both exports', async () => {
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: 390 });
    vi.stubGlobal('fetch', vi.fn(() => reply(focus('fahd', 'فهد'))));
    // D-298: these tools moved from the tree's «⋯» menu into «عائلتي».
    render(<FamilyHub person={{ id: 'fahd', family: 'الاصطناعي', familyId: null }} canImport={false} canSettings={false} onShare={() => undefined} />);
    expect(screen.getByRole('link', { name: /جودة البيانات/ }).getAttribute('href')).toBe('/tree/quality');
    expect(screen.getByRole('link', { name: 'ملف Excel' }).getAttribute('href')).toBe('/api/tree/export.xlsx');
    expect(screen.getByRole('link', { name: 'ملف GEDCOM' }).getAttribute('href')).toBe('/api/tree/export.ged');
  });
  it('a fix link opens the person with the editor that fixes it (adding the father)', async () => {
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: 390 });
    const id = '11111111-2222-3333-4444-555555555555';
    vi.stubGlobal('fetch', vi.fn((url: string) => (url.includes('/api/tree/focus/') ? reply(focus(id, 'يتيم')) : reply({}))));
    render(<Root path={`/tree/${id}`} search="?fix=father" />);
    expect(await screen.findByRole('heading', { name: 'يتيم' })).toBeTruthy();
    expect(await screen.findByRole('dialog', { name: /يتيم/ })).toBeTruthy();
  });
});

describe('the admin’s import offers the member’s mechanisms', () => {
  it('reads the file, shows the plan, «هو نفسه» in the file, each family, search, then trial and commit with the answers', async () => {
    const stage = { id: 's1', fileName: 'f.ged', sha256: 'x', needsConfirmation: false, sample: [], blocking: false, counts: { individuals: 5, parentLinks: 3, spouseLinks: 1 }, issues: [],
      inFileDuplicates: [{ a: { xref: '@I3@', name: 'محمد بن سعد' }, b: { xref: '@I4@', name: 'محمد بن سعد' } }] };
    const plan = { newPeople: [{ xref: '@I1@', nasab: 'سعد', family: 'الجديدة', marriedIn: false }, { xref: '@I5@', nasab: 'منيرة السابق', family: null, marriedIn: true }],
      unconnected: [{ xref: '@I8@', nasab: 'ناصر البعيد', family: 'الجديدة', marriedIn: false }], skipped: [], left: [], sameInFile: [], ask: stage.inFileDuplicates, family: 'الجديدة' };
    const fetch = vi.fn((url: string, init?: RequestInit) => {
      if (url.startsWith('/api/imports/founding/stage?name=')) return reply(stage);
      if (url.endsWith('/plan')) return reply(plan);
      if (url.includes('/people?q=')) return reply([{ xref: '@I8@', nasab: 'ناصر البعيد', sex: 'm', birthYear: null, deceased: false, sameName: 0, line: [], mother: null }]);
      if (url.endsWith('/trial')) return reply({ state: 'trial', refused: null, file: { sha256: 'x', sample: [] }, counts: stage.counts, issues: [], reconciliation: { ok: true, trees: 2, written: { persons: 4 }, expected: { skipped: 0 } } });
      if (url.endsWith('/commit')) return reply({ state: 'committed', refused: null, file: { sha256: 'x', sample: [] }, counts: stage.counts, issues: [], reconciliation: null, invitation: { link: 'https://x/f/New', slug: 'New' } });
      if (url.includes('invite-availability')) return reply({ available: true });
      return reply([]);
      void init;
    });
    vi.stubGlobal('fetch', fetch);
    const onImported = vi.fn();
    render(<FoundingImport onImported={onImported} />);
    fireEvent.change(screen.getByLabelText('اسم العائلة'), { target: { value: 'الجديدة' } });
    fireEvent.click(screen.getByLabelText('لم تُحدَّد قبيلة العائلة'));
    const input = document.querySelector('input[type=file]') as HTMLInputElement;
    fireEvent.change(input, { target: { files: [new File(['0 HEAD'], 'f.ged')] } });
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'اقرأ الملف' })); });
    expect(await screen.findByText('ما سيحدث عند الاستيراد')).toBeTruthy();
    fireEvent.click(screen.getByRole('radio', { name: 'هو نفسه' }));
    expect(screen.getByText(/تزوّج من العائلة/)).toBeTruthy();
    fireEvent.click(screen.getByRole('checkbox', { name: /منيرة السابق/ })); // she is of the family after all
    fireEvent.change(screen.getByLabelText('ابحث عن شخص في الملف'), { target: { value: 'ناصر' } });
    expect(await screen.findByText('ناصر البعيد', { selector: 'b' })).toBeTruthy();
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'عاين الاستيراد' })); });
    const trial = fetch.mock.calls.find(c => String(c[0]).endsWith('/s1/trial'))! as unknown[];
    expect(JSON.parse(String((trial[1] as RequestInit).body))).toMatchObject({ family: 'الجديدة', noTribe: true, sameInFile: [{ a: '@I3@', b: '@I4@' }], families: { '@I5@': 'family' }, spousesOwn: true, skip: [] });
    await act(async () => { fireEvent.click(await screen.findByRole('button', { name: 'اعتمد الاستيراد وأنشئ رابط الدعوة' })); });
    expect(await screen.findByText('تم استيراد عائلة الجديدة')).toBeTruthy();
    expect(onImported).toHaveBeenCalled();
    await waitFor(() => expect(fetch.mock.calls.some(c => String(c[0]).endsWith('/s1/commit'))).toBe(true));
  });
});
