// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Root } from '../Root';
import { FamilyChoices, InFileSame, NamesList } from '../imports/ImportScreen';

// ASSUME: Recovery #260 acceptance tests, written by an independent author BEFORE implementation (D-273); the implementer must not edit them.
// Requirements: REC-11 / F1-01, F1-09 / FB-AC15 («بحث وتصفية بلا سقف») / FB-AC16 («الأعداد صادقة لكل فئة»): no review list silently drops rows beyond a fixed cap
// (ImportScreen.tsx caps: NamesList 300, FamilyChoices 500, InFileSame 50, the per-person «أراجعهم اسمًا اسمًا» list 500), and the review copy does
// not say that the family must confirm each person merely to create their record from an approved file (prototype founder.tsx «ماذا يحدث لكل شخص بعد الاعتماد؟»).
// Shape assumed:
//  - «reachable» = after at most 40 clicks on buttons named /اعرض المزيد|المزيد|التالي/, or after typing the name into a search box (role searchbox, or a textbox whose
//    accessible name matches /ابحث/), the person's name is in the page text. How the implementation pages or filters is its choice.
//  - the existing exports NamesList, FamilyChoices and InFileSame keep their props; the per-person list is the radio «أراجعهم اسمًا اسمًا» of the full screen
//  - the creation-copy test is AMBIGUOUS in wording only: it requires the prototype sentence's meaning (a new person's record is created from the file directly, no
//    per-person confirmation by relatives), matched by /دون أن يُطلب من الأقارب تأكيده|لا يُطلب تأكيد/, and forbids «بعد تأكيد صاحب الشأن أو قريبين» in the «الملتبسون» hint
const ID = '11111111-1111-1111-1111-111111111111';
const reply = (body: unknown, status = 200) => Promise.resolve(new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } }));
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

async function reachable(name: string): Promise<boolean> {
  const has = () => (document.body.textContent ?? '').includes(name);
  for (let i = 0; i < 40 && !has(); i++) {
    const more = screen.queryAllByRole('button', { name: /اعرض المزيد|المزيد|التالي/ })[0];
    if (!more) break;
    await act(async () => { fireEvent.click(more); });
  }
  if (has()) return true;
  const box = screen.queryAllByRole('searchbox')[0] ?? screen.queryAllByRole('textbox', { name: /ابحث/ })[0];
  if (box) { await act(async () => { fireEvent.change(box, { target: { value: name } }); }); await new Promise(r => setTimeout(r, 400)); }
  return has();
}

describe('recovery #260: review lists have no silent cap (REC-11, FB-AC15)', () => {
  it('a folded list of 650 names (was cut at 300) lets the user reach the last name', async () => {
    const people = Array.from({ length: 650 }, (_, i) => ({ xref: `@I${i}@`, nasab: `اسم${i + 1} بن سعود` }));
    render(<NamesList n={650} label="مستبعدون" people={people} />);
    expect(screen.getByText('٦٥٠')).toBeTruthy(); // the count stays truthful
    expect(await reachable('اسم650 ')).toBe(true);
  });

  it('120 in-file duplicate pairs (was cut at 50): the last pair can be decided', async () => {
    const pairs = Array.from({ length: 120 }, (_, i) => ({ a: { xref: `@A${i}@`, name: `مكرر${i + 1}` }, b: { xref: `@B${i}@`, name: `مكرر${i + 1}ب` } }));
    render(<InFileSame pairs={pairs} same={[]} setSame={() => undefined} />);
    // Lead, owner ruling 2026-12-15 (D-295): the file's codes are never shown; the last pair is reached by its name.
    expect(await reachable('مكرر120ب')).toBe(true);
    expect(document.body.textContent).not.toMatch(/@[AB]\d+@/);
  });

  it('600 people needing a family choice (was cut at 500): the last one is reachable', async () => {
    const people = Array.from({ length: 600 }, (_, i) => ({ xref: `@I${i}@`, nasab: `شخص${i + 1} بن سعود`, family: 'أخرى', marriedIn: true }));
    render(<FamilyChoices people={people} family="الاصطناعي" choices={{}} setChoices={() => undefined} spousesOwn={false} setSpousesOwn={() => undefined} />);
    expect(await reachable('شخص600 ')).toBe(true);
  });
});

const counts = { individuals: 7, families: 2, men: 3, women: 3, unknownSex: 1, alive: 7, deceased: 0, parentLinks: 6, maternalLinks: 2, spouseLinks: 1, generations: 3 };
const preview = (over: Record<string, unknown> = {}) => ({
  id: ID, state: 'preview', fileName: 'family.ged', version: '5.5.1', encoding: 'utf-8', needsConfirmation: false, encodingConfirmed: false, sample: [], counts,
  notImported: {}, issues: [], blocking: false, inFileDuplicates: [], candidates: [], people: [], anchorXref: null, anchorPersonId: null, result: null,
  draftExpiresAt: '2026-12-24T10:00:00Z', decisions: [], deferred: [], ...over,
});
const filePeople = [{ xref: '@I1@', nasab: 'فهد بن عبدالله بن سعد الاصطناعي', sex: 'm', birthYear: 1990, deceased: false, sameName: 0, line: [], mother: null }];
const row = (i: number) => ({ xref: `@I${i}@`, nasab: `ابن${i} بن سعود بن فهد`, name: `ابن${i}`, father: 'سعود', grandfather: 'فهد', birthYear: 1900 + i, deathYear: null });
const ask = [{ xref: '@I9@', personId: 'p9', nasab: 'ناصر بن سعود', fileNasab: 'ناصر بن سعود', title: 'ابن عمك', file: null }];
function mount(newCount: number, withAsk = false) {
  const plan = { matched: 1, newPeople: Array.from({ length: newCount }, (_, k) => row(k + 2)), unconnected: [], skipped: [], ask: withAsk ? ask : [], earlierPending: false, planHash: 'h1', totals: { newPeople: newCount, ...(withAsk ? { ask: 1 } : {}) } };
  vi.stubGlobal('fetch', vi.fn((url: string) => {
    if (url.includes('/api/tree/focus/me')) return reply({ me: 'fahd' });
    if (url.includes('/people?q=')) return reply(filePeople);
    if (url.endsWith('/plan')) return reply(plan);
    return reply(preview());
  }));
  render(<Root path={`/import/${ID}`} search="" />);
}

describe('recovery #260: the per-person review and the creation wording', () => {
  it('REC-11: «أراجعهم اسمًا اسمًا» with 650 new people (was cut at 500, «الباقون يُضافون») still lets the user reach the last person', async () => {
    mount(650);
    fireEvent.click(await screen.findByRole('radio', { name: /^فهد بن عبدالله بن سعد الاصطناعي/ }));
    await screen.findByRole('region', { name: /الجدد/ });
    fireEvent.click(await screen.findByRole('radio', { name: 'أراجعهم اسمًا اسمًا' }));
    expect(document.body.textContent).not.toMatch(/الباقون يُضافون/);
    expect(await reachable('ابن651 ')).toBe(true);
  });

  it('F1-09: the review does not say relatives must confirm each person just to create their record, and says the opposite', async () => {
    mount(3, true);
    fireEvent.click(await screen.findByRole('radio', { name: /^فهد بن عبدالله بن سعد الاصطناعي/ }));
    await screen.findByRole('heading', { name: /الملتبسون/ });
    const text = document.body.textContent ?? '';
    expect(text).not.toMatch(/بعد تأكيد صاحب الشأن أو قريبين/);
    expect(text).toMatch(/دون أن يُطلب من الأقارب تأكيده|لا يُطلب تأكيد/);
  });
});
