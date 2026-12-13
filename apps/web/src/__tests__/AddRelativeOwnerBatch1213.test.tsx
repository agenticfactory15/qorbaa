import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AddRelativeSheet } from '../tree/TreeActions';

// Owner report 2026-12-13 (add relative):
//  - a brother or sister through the father is not asked the father's name;
//  - the «not found in a found family» message suggests the grandfather only with a field to type him, and speaks of a
//    woman as one; nothing reveals whether the person exists or is protected;
//  - the life status «لا أعرف» reads «غير محدد»; no «(إن كنت تعرفها)», no «(معروف، فلا نسألك عنه)», no «يبحث قربى…»;
//  - «المضافون» lists the names already added in the category.
const reply = (body: unknown, status = 200) => Promise.resolve(new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } }));
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

function setup(existing: Record<string, { personId: string; name: string }[]> = {}) {
  const node = { id: 'k', name: 'خالد', gender: 'm' as const, hasFather: true, hasMother: true, spouses: [] };
  const addOptions = { father: { personId: 'f1', name: 'سعد' }, mother: { personId: 'm1', name: 'هيا' }, motherlessChildren: [], otherWivesOfFather: [], hidden: 0,
    allowedRelations: ['son', 'daughter', 'wife', 'brother', 'sister'], existingByCategory: existing };
  const fetch = vi.fn((url: string) => {
    if (url === '/api/persons/k/add-options') return reply(addOptions);
    if (url === '/api/persons/k/relatives/preview' || url === '/api/persons/k/relatives') return reply({ error: 'relative_match_missing' }, 409);
    if (url === '/api/persons/k/relative-families') return reply([]);
    return reply({});
  });
  vi.stubGlobal('fetch', fetch);
  render(<AddRelativeSheet node={node} onClose={() => {}} onAdded={() => {}} />);
  return fetch;
}

describe('add relative, owner batch 2026-12-13', () => {
  it('a brother through the father (or both parents) is not asked the father', async () => {
    setup();
    fireEvent.click(await screen.findByLabelText('أخ'));
    fireEvent.click(screen.getByLabelText('من أبيه وأمه'));
    expect(screen.queryByLabelText('اسم الأب')).toBeNull();
    fireEvent.click(screen.getByLabelText('من أبيه فقط'));
    expect(screen.queryByLabelText('اسم الأب')).toBeNull();
    expect(document.body.textContent).not.toMatch(/معروف، فلا نسألك عنه|يبحث قربى في العائلة المسجّلة/);
  });

  it('a wife not found in a found family: feminine wording and a grandfather field to act on', async () => {
    setup();
    fireEvent.click(await screen.findByLabelText('زوجة'));
    fireEvent.change(screen.getByLabelText('الاسم الأول'), { target: { value: 'لانا' } });
    fireEvent.change(screen.getByLabelText('اسم الأب'), { target: { value: 'محمد' } });
    fireEvent.change(screen.getByLabelText('اسم العائلة'), { target: { value: 'المثال' } });
    fireEvent.click(screen.getByLabelText('غير محدد'));
    await act(async () => { fireEvent.click(document.querySelector('form button[type="submit"]') as HTMLButtonElement); });
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toMatch(/لم نجد لانا فيها، فلم تُربط بشجرتها ولن تُربط بها/);
    expect(alert.textContent).toMatch(/اسم جدها/);
    expect(screen.getByLabelText('اسم الجد')).toBeTruthy();
    expect(alert.textContent).not.toMatch(/محمي|خصوصي|موجود/);
  });

  it('labels: «اسم العائلة» without «(إن كنت تعرفها)» and life «غير محدد»', async () => {
    setup();
    fireEvent.click(await screen.findByLabelText('زوجة'));
    expect(screen.getByLabelText('اسم العائلة')).toBeTruthy();
    expect(document.body.textContent).not.toMatch(/إن كنت تعرفها/);
    expect(screen.getByLabelText('غير محدد')).toBeTruthy();
  });

  it('«المضافون» shows the names already in the category', async () => {
    setup({ son: [{ personId: 's1', name: 'سعد' }, { personId: 's2', name: 'فهد' }] });
    fireEvent.click(await screen.findByLabelText('ابن'));
    const region = screen.getByRole('region', { name: 'المضافون' });
    expect(region.textContent).toMatch(/المضافون/);
    expect(region.querySelectorAll('li')).toHaveLength(2);
    expect(document.body.textContent).not.toMatch(/لتجنب التكرار/);
  });
});
