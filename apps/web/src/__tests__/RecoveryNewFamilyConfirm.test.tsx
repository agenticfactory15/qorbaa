import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Root } from '../Root';

// Recovery #260 REC-06 / prototype UX02 (founder.tsx search): when families of the typed name were found, creating a new tree asks first,
// naming how many families the user reviewed, because a second tree of the same family splits its members. With no family found it
// goes straight on. Written before the implementation.
const reply = (body: unknown, status = 200) => Promise.resolve(new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } }));
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

async function search(families: unknown[]) {
  vi.stubGlobal('fetch', vi.fn((url: string) => url.includes('join/families') ? reply(families) : url.includes('join/tribes') ? reply([]) : reply({ google: false, password: true, mail: false })));
  render(<Root path="/join" search="" />);
  fireEvent.change(screen.getByLabelText(/^اسم العائلة/), { target: { value: 'الدخيل' } });
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'التالي' })); });
}

describe('recovery #260 REC-06 UX02: confirm before a new tree', () => {
  it('asks, with the reviewed count, before leaving the found families', async () => {
    await search([{ tribe: 'بني خالد', trees: 1 }, { tribe: 'تميم', trees: 2 }]);
    fireEvent.click(await screen.findByRole('button', { name: /إنشاء عائلة جديدة/ }));
    const dialog = screen.getByRole('alertdialog');
    expect(dialog.textContent).toMatch(/راجعت ٢ عائلات|راجعت عائلتين/);
    expect(dialog.textContent).toMatch(/يفرّق|يفرق/);
    expect(screen.queryByLabelText('اسم القبيلة')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /رجوع|لا،/ }));
    expect(screen.queryByRole('alertdialog')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /إنشاء عائلة جديدة/ }));
    fireEvent.click(screen.getByRole('button', { name: /نعم/ }));
    expect(screen.getByRole('radio', { name: 'أعرف قبيلتها' })).toBeTruthy();
  });

  it('goes straight on when no family of that name was found', async () => {
    await search([]);
    fireEvent.click(await screen.findByRole('button', { name: /إنشاء عائلة جديدة/ }));
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(screen.getByRole('radio', { name: 'أعرف قبيلتها' })).toBeTruthy();
  });
});
