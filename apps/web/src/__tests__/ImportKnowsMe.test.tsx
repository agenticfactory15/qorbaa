import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Root } from '../Root';

// Owner report 2026-12-13: the import asked for his name to find him in the file although Qurba already knows him.
// His own name, father and grandfather are filled in, and when one person in the file carries them, he is chosen.
const reply = (body: unknown) => Promise.resolve(new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } }));
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });
const counts = { individuals: 3, families: 1, men: 2, women: 1, unknownSex: 0, alive: 3, deceased: 0, parentLinks: 2, maternalLinks: 1, spouseLinks: 1, generations: 2 };
const preview = { id: '11111111-1111-1111-1111-111111111111', state: 'preview', fileName: 'f.ged', version: '5.5.1', encoding: 'utf-8', needsConfirmation: false, encodingConfirmed: false,
  sample: [], counts, notImported: {}, issues: [], blocking: false, inFileDuplicates: [], candidates: [], people: [], anchorXref: null, anchorPersonId: null, result: null };
const plan = { matched: 0, newPeople: [], unconnected: [], skipped: [], ask: [], earlierPending: false };

function stub(people: unknown[]) {
  const fetch = vi.fn((url: string) => {
    const u = String(url);
    if (u.endsWith('/api/profile')) return reply({ givenName: 'فهد', ancestorNames: ['عبدالله', 'سعد'] });
    if (u.includes('/api/tree/focus/me')) return reply({ me: 'fahd' });
    if (u.includes('/people?q=')) return reply(people);
    if (u.endsWith('/plan')) return reply(plan);
    return reply(preview);
  });
  vi.stubGlobal('fetch', fetch);
  return fetch;
}

describe('import: Qurba already knows who he is', () => {
  it('fills his name, searches the file with it and chooses the only match', async () => {
    const fetch = stub([{ xref: '@I1@', nasab: 'فهد بن عبدالله بن سعد الاصطناعي', sex: 'm', birthYear: 1990, deceased: false, sameName: 1, line: [], mother: null }]);
    render(<Root path="/import/11111111-1111-1111-1111-111111111111" search="" />);
    await waitFor(() => expect((screen.getByLabelText('اسمك', { exact: true }) as HTMLInputElement).value).toBe('فهد'));
    expect((screen.getByLabelText('اسم أبيك', { exact: true }) as HTMLInputElement).value).toBe('عبدالله');
    expect((screen.getByLabelText('اسم جدك', { exact: true }) as HTMLInputElement).value).toBe('سعد');
    await waitFor(() => expect((screen.getByRole('radio', { name: /^فهد بن عبدالله بن سعد الاصطناعي/ }) as HTMLInputElement).checked).toBe(true));
    expect(fetch.mock.calls.some(c => decodeURIComponent(String(c[0])).includes('people?q=فهد عبدالله سعد'))).toBe(true);
  });

  it('chooses no one when several people in the file carry his name', async () => {
    stub([
      { xref: '@I1@', nasab: 'فهد بن عبدالله بن سعد الاصطناعي', sex: 'm', birthYear: 1990, deceased: false, sameName: 2, line: [], mother: null },
      { xref: '@I9@', nasab: 'فهد بن عبدالله بن سعد بن ناصر', sex: 'm', birthYear: 2001, deceased: false, sameName: 2, line: [], mother: null },
    ]);
    render(<Root path="/import/11111111-1111-1111-1111-111111111111" search="" />);
    const radios = await screen.findAllByRole('radio', { name: /^فهد بن عبدالله بن سعد/ });
    expect(radios.every(r => !(r as HTMLInputElement).checked)).toBe(true);
  });
});
