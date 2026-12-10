import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Root } from '../Root';

// WP1 import UI acceptance tests (U1..U8), written test-first from FAMILY-BUILDING-234 (D07, D08, GAP-R6, FB-AC15) and
// GEDCOM-IMPORT.md §8, not from any implementation. Synthetic Arabic names only (D-057). The server is mocked (the contract is
// pinned by services/api/test/import-decisions.test.ts). Everything the requirements do not fix is named here, in ONE place.
const ASSUME = {
  /** Plan (POST /plan) lists carry, per row: { xref, nasab, name, father, grandfather, birthYear, deathYear, family }.
   *  plan.totals[list] = true size; plan.paged[list] === true when the list shown is shorter than its total. */
  /** Lists are regions, named by their heading; the first words are matched: «الجدد» (newPeople), «الملتبسون» (ask). */
  listRegion: { newPeople: /الجدد/, ask: /الملتبسون/ },
  /** Each row has a checkbox; its accessible name holds name, father, grandfather and years (e.g. «سعد بن سعود بن فهد … ١٩٦٠»). */
  /** Select-all control of a list: a checkbox named «حدّد الكل». */
  selectAll: 'حدّد الكل',
  /** The bulk bar: a group named «الإجراء على المحدّدين» with buttons «أضفهم» (add), «لا تضفهم» (leave_out), «أجّلهم» (defer).
   *  It has NO «هو نفسه» / «ادمج» control. Choosing a button POSTs /bulk-preview ONLY, and shows a status (role=status) sentence:
   *  «سيشمل هذا {count} ويتبعهم {dependents}»; ambiguous rows: «سيُترك {n} دون تغيير لأن لكل منهم أكثر من مرشح».
   *  Then the button «أكّد القرار» POSTs /decisions (same body as the preview). Nothing is POSTed to /decisions before that. */
  bulkBar: 'الإجراء على المحدّدين', addAll: 'أضفهم', deferAll: 'أجّلهم', confirm: 'أكّد القرار',
  /** Decisions list: view.decisions [{id, action, count}] in a region «قراراتك» ; each item has a button «ألغِ القرار» (POST …/undo),
   *  then the view is fetched again. */
  decisionsRegion: 'قراراتك', undo: 'ألغِ القرار',
  /** Row identity: the xref is NOT the visible label. Years are shown in Arabic-Indic digits. */
  /** «هو نفسه» comparison: for a plan.ask entry { xref, personId, name, nasab, fileNasab, file:{name,father,birthYear,deathYear},
   *  tree:{name,father,birthYear,deathYear} } the row shows two groups named «في الملف» and «في الشجرة» with father and years. */
  fileGroup: 'في الملف', treeGroup: 'في الشجرة',
  /** Defer on one row: button «أجّل» (named with the person) -> textbox «سبب التأجيل» + button «أجّل هذا السجل مع السبب»
   *  -> POST /decisions { action:'defer', xrefs:[xref], reason }. After commit, view.deferred [{xref,name,reason}] shows in a region
   *  «بقي عليك إكمالها (n)» with name and reason. */
  deferOne: 'أجّل', deferReason: 'سبب التأجيل', deferSubmit: 'أجّل هذا السجل مع السبب', deferredRegion: /بقي عليك إكمالها/,
  /** Committed result (result.created/linked/deferred) in a region «نتيجة الاستيراد»: «أُضيف {created}», «رُبط {linked}», «أُجّل {deferred}». */
  resultRegion: 'نتيجة الاستيراد',
  /** Expiry: «تنتهي مسودتك في {Umm al-Qura date}» for an open draft. On 410 draft_expired (commit) or view.state 'expired':
   *  the alert says «انتهت مدة هذه المسودة» and a link «ارفع الملف من جديد» to /import. */
  expiryPrefix: /تنتهي مسودتك في/, expiredText: /انتهت مدة هذه المسودة/, reupload: 'ارفع الملف من جديد',
  /** Paging: «يُعرض {shown} من {total}» and a button «اعرض المزيد» -> GET /api/imports/:id/rows?list=newPeople&offset={shown}. */
  more: 'اعرض المزيد',
};

const ID = '11111111-1111-1111-1111-111111111111';
const reply = (body: unknown, status = 200) => Promise.resolve(new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } }));
const num = (n: number) => new Intl.NumberFormat('ar-SA-u-nu-arab', { useGrouping: false }).format(n);
const counts = { individuals: 7, families: 2, men: 3, women: 3, unknownSex: 1, alive: 7, deceased: 0, parentLinks: 6, maternalLinks: 2, spouseLinks: 1, generations: 3 };
const row = (xref: string, name: string, father: string, grandfather: string, birthYear: number | null, deathYear: number | null = null) =>
  ({ xref, name, father, grandfather, birthYear, deathYear, family: 'الاصطناعي', nasab: `${name} بن ${father} بن ${grandfather} الاصطناعي` });
const preview = (over: Record<string, unknown> = {}) => ({
  id: ID, state: 'preview', fileName: 'family.ged', version: '5.5.1', encoding: 'utf-8', needsConfirmation: false, encodingConfirmed: false, sample: [], counts,
  notImported: {}, issues: [], blocking: false, inFileDuplicates: [], candidates: [],
  people: [{ xref: '@I1@', name: 'فهد', family: 'الاصطناعي', father: 'عبدالله', sex: 'm', birthYear: 1990 }],
  anchorXref: null, anchorPersonId: null, result: null, draftExpiresAt: '2026-12-24T10:00:00Z', decisions: [], deferred: [], ...over,
});
const filePeople = [{ xref: '@I1@', nasab: 'فهد بن عبدالله بن سعد الاصطناعي', sex: 'm', birthYear: 1990, deceased: false, sameName: 1, line: [], mother: null }];
const basePlan = (over: Record<string, unknown> = {}) => ({ matched: 1, newPeople: [], unconnected: [], skipped: [], ask: [], earlierPending: false, planHash: 'h1', ...over });

const share = { suggestedSlug: 'alwadi', invite: { slug: 'alwadi', link: 'https://qorbaa.com/f/alwadi', text: 'شجرة عائلة الاصطناعي في قُربى https://qorbaa.com/f/alwadi' }, canEdit: false, about: null, publishedAbout: false, aboutUpToDate: true };
type Handler = (url: string, init?: RequestInit) => Promise<Response> | null;
function mount(handlers: Handler[], path = `/import/${ID}`) {
  const fetch = vi.fn((url: string, init?: RequestInit) => {
    for (const h of handlers) { const r = h(String(url), init); if (r) return r; }
    if (url.includes('/api/tree/focus/me')) return reply({ me: 'fahd' });
    if (url.includes('/api/family/share')) return reply(share);
    if (url.includes('/people?q=')) return reply(filePeople);
    if (url === '/api/imports') return reply([]);
    if (url.endsWith('/plan')) return reply(basePlan());
    return reply(preview());
  });
  vi.stubGlobal('fetch', fetch);
  render(<Root path={path} search="" />);
  return fetch;
}
const posts = (fetch: ReturnType<typeof vi.fn>, suffix: string) => (fetch.mock.calls as unknown[][]).filter(c => String(c[0]).endsWith(suffix) && (c[1] as RequestInit | undefined)?.method === 'POST');
const bodyOf = (c: unknown[]) => JSON.parse(String((c[1] as RequestInit).body));
const chooseAnchor = async () => { fireEvent.click(await screen.findByRole('radio', { name: /^فهد بن عبدالله بن سعد الاصطناعي/ })); };
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

const newThree = [row('@I3@', 'سعد', 'سعود', 'فهد', 1960), row('@I4@', 'سعد', 'سعود', 'فهد', 1965), row('@I5@', 'ماجد', 'سعود', 'فهد', 1990, 2040)];

describe('WP1 import decisions (UI)', () => {
  it('U1: a bulk action on a list previews its count and dependents first; nothing is posted until the member confirms', async () => {
    const fetch = mount([
      u => u.endsWith('/plan') ? reply(basePlan({ newPeople: newThree, totals: { newPeople: 3 } })) : null,
      u => u.endsWith('/bulk-preview') ? reply({ count: 3, dependents: 2, ambiguous: [] }) : null,
      u => u.endsWith('/decisions') ? reply({ id: 'd1', action: 'defer', count: 3, dependents: 2 }) : null,
    ]);
    await chooseAnchor();
    const list = within(await screen.findByRole('region', { name: ASSUME.listRegion.newPeople }));
    fireEvent.click(list.getByRole('checkbox', { name: ASSUME.selectAll }));
    const bar = within(screen.getByRole('group', { name: ASSUME.bulkBar }));
    fireEvent.click(bar.getByRole('button', { name: ASSUME.deferAll }));
    const sentence = await screen.findByRole('status');
    expect(sentence.textContent).toContain(num(3));
    expect(sentence.textContent).toContain(num(2));
    expect(posts(fetch, '/bulk-preview')).toHaveLength(1);
    expect(bodyOf(posts(fetch, '/bulk-preview')[0]!)).toMatchObject({ action: 'defer', anchorXref: '@I1@', anchorPersonId: 'fahd' });
    expect(posts(fetch, '/decisions')).toHaveLength(0); // nothing before the confirmation
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: ASSUME.confirm })); });
    await waitFor(() => expect(posts(fetch, '/decisions')).toHaveLength(1));
    expect(bodyOf(posts(fetch, '/decisions')[0]!)).toMatchObject({ action: 'defer', anchorXref: '@I1@', anchorPersonId: 'fahd' });
  });

  it('U2: no merge-all is offered; ambiguous rows are reported as left untouched', async () => {
    const ask = [{ xref: '@I6@', personId: 'noura', name: 'نورة', nasab: 'نورة بنت عبدالله بن سعد', fileNasab: 'نورة بنت عبدالله بن سعد الاصطناعي', title: 'أختك' },
      { xref: '@I8@', personId: 'huda', name: 'هدى', nasab: 'هدى بنت عبدالله بن سعد', fileNasab: 'هدى بنت عبدالله بن سعد الاصطناعي', title: null }];
    const fetch = mount([
      u => u.endsWith('/plan') ? reply(basePlan({ ask, totals: { ask: 2 } })) : null,
      u => u.endsWith('/bulk-preview') ? reply({ count: 1, dependents: 0, ambiguous: ['@I8@'] }) : null,
    ]);
    await chooseAnchor();
    const list = within(await screen.findByRole('region', { name: ASSUME.listRegion.ask }));
    fireEvent.click(list.getByRole('checkbox', { name: ASSUME.selectAll }));
    const bar = within(screen.getByRole('group', { name: ASSUME.bulkBar }));
    expect(bar.queryByRole('button', { name: /هو نفسه|ادمج/ })).toBeNull();
    expect(bar.queryByRole('radio', { name: /هو نفسه|ادمج/ })).toBeNull();
    fireEvent.click(bar.getByRole('button', { name: ASSUME.deferAll }));
    const sentence = await screen.findByRole('status');
    expect(sentence.textContent).toMatch(new RegExp(`${num(1)}.*دون تغيير`));
    expect(posts(fetch, '/bulk-preview').every(c => bodyOf(c).action !== 'same')).toBe(true);
  });

  it('U3: active decisions are listed; undoing one calls the undo endpoint and the list refreshes', async () => {
    let decisions = [{ id: 'd1', action: 'defer', count: 3 }];
    const fetch = mount([
      u => u.endsWith('/decisions/d1/undo') ? (decisions = [], reply({ id: 'd1' })) : null,
      u => u.endsWith('/plan') ? reply(basePlan()) : null,
      u => u === `/api/imports/${ID}` ? reply(preview({ decisions })) : null,
    ]);
    const region = within(await screen.findByRole('region', { name: ASSUME.decisionsRegion }));
    expect(region.getByText(new RegExp(num(3)))).toBeTruthy();
    await act(async () => { fireEvent.click(region.getByRole('button', { name: ASSUME.undo })); });
    await waitFor(() => expect(posts(fetch, '/decisions/d1/undo')).toHaveLength(1));
    await waitFor(() => expect(screen.queryByRole('button', { name: ASSUME.undo })).toBeNull());
  });

  it('U4: rows are told apart by name, father, grandfather and birth/death years (no xref as label)', async () => {
    mount([u => u.endsWith('/plan') ? reply(basePlan({ newPeople: newThree, totals: { newPeople: 3 } })) : null]);
    await chooseAnchor();
    const list = within(await screen.findByRole('region', { name: ASSUME.listRegion.newPeople }));
    const a = list.getByRole('checkbox', { name: new RegExp(`سعد.*سعود.*فهد.*${num(1960)}`) });
    const b = list.getByRole('checkbox', { name: new RegExp(`سعد.*سعود.*فهد.*${num(1965)}`) });
    expect(a).not.toBe(b);
    const c = list.getByRole('checkbox', { name: new RegExp(`ماجد.*${num(1990)}.*${num(2040)}`) });
    expect(c.getAttribute('aria-label') ?? c.closest('label')?.textContent ?? '').not.toContain('@I5@');
  });

  it('U5: a «same» choice shows the file person and the tree person side by side with father and years', async () => {
    const ask = [{ xref: '@I6@', personId: 'noura', name: 'نورة', nasab: 'نورة بنت عبدالله بن سعد', fileNasab: 'نورة بنت عبدالله بن سعد الاصطناعي', title: 'أختك',
      file: { name: 'نورة', father: 'عبدالله', birthYear: 1993, deathYear: null }, tree: { name: 'نورة', father: 'عبدالله', birthYear: 1994, deathYear: null } }];
    mount([u => u.endsWith('/plan') ? reply(basePlan({ ask, totals: { ask: 1 } })) : null]);
    await chooseAnchor();
    const file = within(await screen.findByRole('group', { name: ASSUME.fileGroup }));
    const tree = within(screen.getByRole('group', { name: ASSUME.treeGroup }));
    expect(file.getByText(/عبدالله/)).toBeTruthy();
    expect(file.getByText(new RegExp(num(1993)))).toBeTruthy();
    expect(tree.getByText(/عبدالله/)).toBeTruthy();
    expect(tree.getByText(new RegExp(num(1994)))).toBeTruthy();
  });

  it('U6: a row can be deferred with a reason, and deferred items show after commit as items to finish', async () => {
    const fetch = mount([
      u => u.endsWith('/plan') ? reply(basePlan({ newPeople: newThree, totals: { newPeople: 3 } })) : null,
      u => u.endsWith('/decisions') ? reply({ id: 'd2', action: 'defer', count: 1, dependents: 0 }) : null,
    ]);
    await chooseAnchor();
    const list = within(await screen.findByRole('region', { name: ASSUME.listRegion.newPeople }));
    fireEvent.click(list.getAllByRole('button', { name: new RegExp(ASSUME.deferOne) })[0]!);
    fireEvent.change(screen.getByRole('textbox', { name: ASSUME.deferReason }), { target: { value: 'أحتاج أسأل عمي' } });
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: ASSUME.deferSubmit })); });
    await waitFor(() => expect(posts(fetch, '/decisions')).toHaveLength(1));
    expect(bodyOf(posts(fetch, '/decisions')[0]!)).toMatchObject({ action: 'defer', xrefs: ['@I3@'], reason: 'أحتاج أسأل عمي' });
    cleanup(); vi.unstubAllGlobals();
    mount([u => u === `/api/imports/${ID}` ? reply(preview({ state: 'committed', staged: false, result: { persons: 4, relations: 4, pendingLinks: 0, skipped: 0, created: 4, linked: 0, deferred: 1 },
      deferred: [{ xref: '@I3@', name: 'سعد بن سعود بن فهد', reason: 'أحتاج أسأل عمي' }] })) : null]);
    const done = within(await screen.findByRole('region', { name: ASSUME.deferredRegion }));
    expect(done.getByText(/سعد بن سعود بن فهد/)).toBeTruthy();
    expect(done.getByText(/أحتاج أسأل عمي/)).toBeTruthy();
  });

  it('U7: the result after commit shows what the commit did (created / linked / deferred), not the file totals', async () => {
    mount([u => u === `/api/imports/${ID}` ? reply(preview({ state: 'committed', staged: false, counts: { ...counts, individuals: 900 },
      result: { persons: 5, relations: 6, pendingLinks: 2, skipped: 0, matched: 2, created: 5, linked: 2, deferred: 1 } })) : null]);
    const res = within(await screen.findByRole('region', { name: ASSUME.resultRegion }));
    expect(res.getByText(new RegExp(`أُضيف ${num(5)}`))).toBeTruthy();
    expect(res.getByText(new RegExp(`رُبط ${num(2)}`))).toBeTruthy();
    expect(res.getByText(new RegExp(`أُجّل ${num(1)}`))).toBeTruthy();
    expect(screen.queryByText(new RegExp(num(900)))).toBeNull();
  });

  it('U8: an open draft shows its expiry date', async () => {
    mount([]);
    const fmt = new Intl.DateTimeFormat('ar-SA-u-ca-islamic-umalqura-nu-arab', { day: 'numeric', month: 'long', year: 'numeric' }).format(new Date('2026-12-24T10:00:00Z'));
    const t = await screen.findByText(ASSUME.expiryPrefix);
    expect(t.textContent).toContain(fmt);
  });

  it('U8: a commit answered 410 draft_expired says the draft expired and offers to upload again (no silent failure)', async () => {
    mount([
      u => u.endsWith('/plan') ? reply(basePlan({ newPeople: newThree, totals: { newPeople: 3 } })) : null,
      u => u.endsWith('/commit') ? reply({ error: 'draft_expired' }, 410) : null,
    ]);
    await chooseAnchor();
    fireEvent.click(await screen.findByRole('button', { name: 'استورد' }));
    expect((await screen.findByRole('alert')).textContent).toMatch(ASSUME.expiredText);
    expect(screen.getByRole('link', { name: ASSUME.reupload }).getAttribute('href')).toBe('/import');
  });

  it('U8: a draft the server already marks expired opens as expired with the way to upload again', async () => {
    mount([u => u === `/api/imports/${ID}` ? reply(preview({ state: 'expired', staged: false, people: [] })) : null]);
    expect((await screen.findByText(ASSUME.expiredText))).toBeTruthy();
    expect(screen.getByRole('link', { name: ASSUME.reupload }).getAttribute('href')).toBe('/import');
  });

  it('paging (D07): a list longer than what is shown says its true total and loads more by offset', async () => {
    const fetch = mount([
      u => u.endsWith('/plan') ? reply(basePlan({ newPeople: newThree, totals: { newPeople: 1200 }, paged: { newPeople: true } })) : null,
      u => u.includes('/rows?') ? reply({ total: 1200, offset: 3, limit: 100, rows: [row('@I9@', 'خالد', 'سعود', 'فهد', 1971)] }) : null,
    ]);
    await chooseAnchor();
    const list = within(await screen.findByRole('region', { name: ASSUME.listRegion.newPeople }));
    expect(list.getByText(new RegExp(`${num(3)} من ${num(1200)}`))).toBeTruthy();
    await act(async () => { fireEvent.click(list.getByRole('button', { name: ASSUME.more })); });
    await waitFor(() => expect(fetch.mock.calls.some(c => /\/rows\?.*list=newPeople/.test(String(c[0])) && /offset=3/.test(String(c[0])))).toBe(true));
    expect(await list.findByRole('checkbox', { name: new RegExp(`خالد.*${num(1971)}`) })).toBeTruthy();
  });
});
