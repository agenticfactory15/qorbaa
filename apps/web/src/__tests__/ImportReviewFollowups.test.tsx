import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Root } from '../Root';

// WP1 review follow-ups of the import UI (GEDCOM-IMPORT.md §8): S3 (the screen's rows are decided, never a category the
// server rebuilds), S4 (selection cleared after a decision), S5 (the checkboxes are for a bulk action), N1 (no row twice
// after «اعرض المزيد»), N2 (focus on «قراراتك»). Synthetic names only (D-057).
const ID = '11111111-1111-1111-1111-111111111111';
const reply = (body: unknown, status = 200) => Promise.resolve(new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } }));
const counts = { individuals: 7, families: 2, men: 3, women: 3, unknownSex: 1, alive: 7, deceased: 0, parentLinks: 6, maternalLinks: 2, spouseLinks: 1, generations: 3 };
const preview = (over: Record<string, unknown> = {}) => ({
  id: ID, state: 'preview', fileName: 'family.ged', version: '5.5.1', encoding: 'utf-8', needsConfirmation: false, encodingConfirmed: false, sample: [], counts,
  notImported: {}, issues: [], blocking: false, inFileDuplicates: [], candidates: [], people: [], anchorXref: null, anchorPersonId: null, result: null,
  draftExpiresAt: '2026-12-24T10:00:00Z', decisions: [], deferred: [], ...over,
});
const filePeople = [{ xref: '@I1@', nasab: 'فهد بن عبدالله بن سعد الاصطناعي', sex: 'm', birthYear: 1990, deceased: false, sameName: 0, line: [], mother: null }];
const row = (i: number) => ({ xref: `@I${i}@`, nasab: `ابن${i} بن سعود بن فهد`, name: `ابن${i}`, father: 'سعود', grandfather: 'فهد', birthYear: 1900 + i, deathYear: null });
// 150 new people in the plan (more than one screen page of 100), the true total larger still (the server pages).
const plan = { matched: 1, newPeople: Array.from({ length: 150 }, (_, k) => row(k + 2)), unconnected: [], skipped: [], ask: [], earlierPending: false, planHash: 'h1', totals: { newPeople: 151 }, paged: { newPeople: true } };
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

function mount(decisions: () => unknown[]) {
  const fetch = vi.fn((url: string) => {
    if (url.includes('/api/tree/focus/me')) return reply({ me: 'fahd' });
    if (url.includes('/people?q=')) return reply(filePeople);
    if (url.endsWith('/plan')) return reply(plan);
    if (url.endsWith('/bulk-preview')) return reply({ count: 150, dependents: 0, ambiguous: [] });
    if (url.endsWith('/decisions')) return reply({ id: 'd1', action: 'leave_out', count: 150, dependents: 0, ambiguous: [] });
    // the next page repeats a row already on screen (@I151@) and brings one new row
    if (url.includes('/rows?')) return reply({ total: 151, offset: 150, limit: 100, rows: [row(151), row(152)] });
    return reply(preview({ decisions: decisions() }));
  });
  vi.stubGlobal('fetch', fetch);
  render(<Root path={`/import/${ID}`} search="" />);
  return fetch;
}

describe('WP1 import review follow-ups', () => {
  it('S3/S5/S4/N2: «حدّد الكل» picks every row the screen holds, sent as xrefs; after «أكّد القرار» the selection is cleared and focus is on «قراراتك»', async () => {
    let decided = false;
    const fetch = mount(() => (decided ? [{ id: 'd1', action: 'leave_out', count: 150 }] : []));
    fireEvent.click(await screen.findByRole('radio', { name: /^فهد بن عبدالله بن سعد الاصطناعي/ }));
    const list = within(await screen.findByRole('region', { name: /الجدد/ }));
    expect(list.getByText(/١٠٠ من ١٥١/)).toBeTruthy();
    // S5: the checkboxes are labelled as a pick for a bulk action, and the bar shows only once something is picked.
    const pick = within(list.getByRole('group', { name: 'حدّد للإجراء الجماعي' }));
    expect(screen.queryByRole('group', { name: 'الإجراء على المحدّدين' })).toBeNull();
    fireEvent.click(pick.getByRole('checkbox', { name: 'حدّد الكل' }));
    const bar = within(screen.getByRole('group', { name: 'الإجراء على المحدّدين' }));
    fireEvent.click(bar.getByRole('button', { name: 'لا تضفهم' }));
    await screen.findByRole('status');
    const body = JSON.parse(String(((fetch.mock.calls as unknown[][]).find(c => String(c[0]).endsWith('/bulk-preview'))![1] as RequestInit).body));
    expect(body.category).toBeUndefined();
    expect(body.xrefs).toHaveLength(150); // the 50 not shown yet included
    decided = true;
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'أكّد القرار' })); });
    await waitFor(() => expect(screen.queryByRole('group', { name: 'الإجراء على المحدّدين' })).toBeNull());
    await waitFor(() => expect(document.activeElement?.textContent).toBe('قراراتك'));
    expect((list.getByRole('checkbox', { name: 'حدّد الكل' }) as HTMLInputElement).checked).toBe(false);
  });

  it('N1: «اعرض المزيد» never lists a row twice', async () => {
    mount(() => []);
    fireEvent.click(await screen.findByRole('radio', { name: /^فهد بن عبدالله بن سعد الاصطناعي/ }));
    const list = within(await screen.findByRole('region', { name: /الجدد/ }));
    await act(async () => { fireEvent.click(list.getByRole('button', { name: 'اعرض المزيد' })); }); // the plan's own rows: 150
    await act(async () => { fireEvent.click(list.getByRole('button', { name: 'اعرض المزيد' })); }); // then the server's page
    await waitFor(() => expect(list.getAllByRole('checkbox', { name: /ابن152/ })).toHaveLength(1));
    expect(list.getAllByRole('checkbox', { name: /ابن151 / })).toHaveLength(1);
    expect(list.queryByRole('button', { name: 'اعرض المزيد' })).toBeNull(); // all 151 are shown
  });
});
