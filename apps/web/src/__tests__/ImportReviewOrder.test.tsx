import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Root } from '../Root';
import { laterLine } from '../imports/ImportReview';
import { RootQuestion } from '../imports/ImportScreen';

// D-295 batch 3 (items 13, 14): the review asks «من أنت في الملف؟» first, then says what will happen in one sentence, then the
// decisions; no GEDCOM code is shown; the long list of «أجّل» is one folded line; the root is a plain question. Synthetic names (D-057).
const ID = '11111111-1111-1111-1111-111111111111';
const reply = (body: unknown) => Promise.resolve(new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } }));
const counts = { individuals: 7, families: 2, men: 3, women: 3, unknownSex: 1, alive: 7, deceased: 0, parentLinks: 6, maternalLinks: 2, spouseLinks: 1, generations: 3 };
const row = (i: number) => ({ xref: `@I${i}@`, name: `ابن${i}`, father: 'سعود', grandfather: 'فهد', birthYear: 1900 + i, deathYear: null, family: 'الاصطناعي', nasab: `ابن${i} بن سعود بن فهد الاصطناعي` });
const dups = [{ a: { xref: '@I31@', name: 'خالد بن محمد بن سليمان' }, b: { xref: '@I32@', name: 'خالد بن محمد بن سليمان' } }];
const preview = {
  id: ID, state: 'preview', fileName: 'family.ged', version: '5.5.1', encoding: 'utf-8', needsConfirmation: false, encodingConfirmed: false, sample: [], counts,
  notImported: {}, issues: [{ code: 'no_sex', text: 'لم يُحدَّد هل هو ذكر أم أنثى', xref: '@I7@', name: 'مجهول' }, { code: 'no_sex', text: 'لم يُحدَّد الجنس', xref: '@I8@' }], blocking: false, inFileDuplicates: dups, candidates: [],
  people: [{ xref: '@I1@', name: 'فهد', family: 'الاصطناعي', father: 'عبدالله', sex: 'm', birthYear: 1990 }, { xref: '@I31@', name: 'خالد', family: 'الاصطناعي', father: 'محمد', sex: 'm', birthYear: 1960 }, { xref: '@I32@', name: 'خالد', family: 'الاصطناعي', father: 'محمد', sex: 'm', birthYear: 1962 }],
  anchorXref: null, anchorPersonId: null, result: null, draftExpiresAt: '2026-12-24T10:00:00Z', decisions: [], deferred: [],
};
const filePeople = [{ xref: '@I1@', nasab: 'فهد بن عبدالله بن سعد الاصطناعي', sex: 'm', birthYear: 1990, deceased: false, sameName: 1, line: [], mother: null }];
const plan = (n: number, over = {}) => ({ matched: 1, newPeople: Array.from({ length: n }, (_, i) => row(i + 1)), unconnected: [], skipped: [], ask: [], earlierPending: false, planHash: 'h', totals: { newPeople: n },
  root: { xref: '@I9@', fileNasab: 'سليمان', personId: null, name: null, on: false, choices: [{ personId: 'abd', name: 'عبدالله', agree: false }] }, ...over });
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });
function mount(p: unknown) {
  const fetch = vi.fn((url: string) => {
    if (url.includes('/api/tree/focus/me')) return reply({ me: 'fahd' });
    if (url.includes('/people?q=')) return reply(filePeople);
    if (url === '/api/imports') return reply([]);
    if (url.endsWith('/plan')) return reply(p);
    return reply(preview);
  });
  vi.stubGlobal('fetch', fetch);
  render(<Root path={`/import/${ID}`} search="" />);
  return fetch;
}
const before = (a: Node, b: Node) => !!(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING);

describe('import review order and wording (D-295, items 13 and 14)', () => {
  it('asks who he is first, then the summary sentence, then the decisions; no GEDCOM code anywhere', async () => {
    mount(plan(3));
    const who = await screen.findByRole('heading', { name: 'من أنت في هذا الملف؟' });
    fireEvent.click(await screen.findByRole('radio', { name: /^فهد بن عبدالله بن سعد الاصطناعي/ }));
    const summary = await screen.findByText(/سيُضاف ٣ شخصًا جديدًا، ويُربط ١ بمن في الشجرة/);
    const decisions = await screen.findByRole('heading', { name: /ما سيحدث عند الاستيراد/ });
    const pairs = screen.getByText('أسماء متشابهة داخل الملف');
    expect(before(who, summary)).toBe(true);
    expect(before(summary, pairs)).toBe(true);
    expect(before(summary, decisions)).toBe(true);
    // The sentence is no longer at the bottom, beside «يتم كله دفعة واحدة».
    expect(summary.textContent).not.toContain('يتم كله دفعة واحدة');
    expect(document.body.textContent).not.toMatch(/@[A-Z]?\d+@/);
    // Two people of the same name and father are told apart by birth year.
    expect(screen.getByText(/خالد بن محمد بن سليمان \(مولود ١٩٦٠\) وخالد بن محمد بن سليمان \(مولود ١٩٦٢\)/)).toBeTruthy();
  });

  it('folds the rows with «أجّل» under one line «N … يمكن مراجعتها لاحقًا», and opens them on tap', async () => {
    mount(plan(120));
    fireEvent.click(await screen.findByRole('radio', { name: /^فهد بن عبدالله بن سعد الاصطناعي/ }));
    const line = await screen.findByText('١٢٠ اسمًا يمكن مراجعتها لاحقًا');
    const fold = line.closest('details')!;
    expect(fold.open).toBe(false);
    expect(within(fold).getAllByRole('button', { name: /^أجّل ابن/ }).length).toBe(100);
    fireEvent.click(line);
    expect(fold.open).toBe(true);
  });

  it('agrees the number with the noun', () => {
    expect(laterLine(1)).toBe('اسم واحد يمكن مراجعته لاحقًا');
    expect(laterLine(2)).toBe('اسمان يمكن مراجعتهما لاحقًا');
    expect(laterLine(5)).toBe('٥ أسماء يمكن مراجعتها لاحقًا');
    expect(laterLine(149)).toBe('١٤٩ اسمًا يمكن مراجعتها لاحقًا');
  });

  it('the root is a plain question: «نعم» picks the person, «لا أعرف» picks nobody', () => {
    const picks: string[] = [];
    const root = { xref: '@I9@', fileNasab: 'سليمان', personId: null, name: null, on: false, choices: [{ personId: 'abd', name: 'عبدالله', agree: false }] };
    const { rerender } = render(<RootQuestion root={root} pick="" setPick={v => picks.push(v)} />);
    expect(screen.getByRole('group', { name: /هل جذر الملف \(سليمان\) هو عبدالله في شجرتكم/ })).toBeTruthy();
    expect((screen.getByRole('radio', { name: 'لا أعرف' }) as HTMLInputElement).checked).toBe(true);
    fireEvent.click(screen.getByRole('radio', { name: 'نعم' }));
    expect(picks).toEqual(['abd']);
    rerender(<RootQuestion root={root} pick="abd" setPick={v => picks.push(v)} />);
    fireEvent.click(screen.getByRole('radio', { name: 'لا أعرف' }));
    expect(picks).toEqual(['abd', '']);
  });

  it('with several possible people and none of the same name, each is an answer', () => {
    const root = { xref: '@I9@', fileNasab: 'سليمان', personId: null, name: null, on: false, choices: [{ personId: 'a', name: 'سعد', agree: false }, { personId: 'b', name: 'عبدالله', agree: false }] };
    render(<RootQuestion root={root} pick="" setPick={() => undefined} />);
    expect(screen.getAllByRole('radio').map(r => r.closest('label')?.textContent)).toEqual(['نعم، هو سعد', 'نعم، هو عبدالله', 'لا أعرف']);
  });
});
