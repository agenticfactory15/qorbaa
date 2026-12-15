import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { FamilyStats } from '../pages/FamilyStats';

// #85: branch bars in the same order, first names, a person's descendants through sons and daughters on demand.
const reply = (body: unknown) => Promise.resolve(new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } }));
const cell = (total: number) => ({ total, alive: total, deceased: 0, men: total, women: 0, registered: 1 });
const stats = {
  definitions: { generations: 'g', branches: 'b', quality: 'q' }, founder: { personId: 'f', name: 'إبراهيم' },
  generations: [{ generation: 1, ...cell(1) }], apart: cell(0),
  branches: [{ personId: 'a', name: 'سعد', ...cell(3) }, { personId: 'b', name: 'عبدالله', ...cell(6) }],
  quality: { members: 10, links: { confirmed: 9, unconfirmed: 0, disputed: 0 }, noFather: 0, unknownStatus: 0, noBirthYear: 10 },
  firstNames: { men: [{ name: 'محمد', n: 4 }], women: [], counted: 10 },
};
const desc = { person: { personId: 'b', name: 'عبدالله' }, total: { ...cell(5), men: 3, women: 2 }, generations: [{ generation: 1, ...cell(3) }, { generation: 2, ...cell(2) }], viaDaughters: 1, firstNames: { men: [], women: [], counted: 5 }, definition: 'تعريف' };
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe('#85', () => {
  it('bars keep the branches in their order; names behind «المزيد»; descendants loaded when opened', async () => {
    const f = vi.fn((url: string) => reply(String(url).includes('/descendants') ? desc : stats));
    vi.stubGlobal('fetch', f);
    render(<FamilyStats groupId="g1" />);
    const items = await screen.findAllByText(/^ذرية /, { selector: 'b' });
    expect(items.map(x => x.textContent)).toEqual(['ذرية سعد', 'ذرية عبدالله']); // by name, not by size
    // Lead, owner ruling 2026-12-15: Arabic number agreement (ui/count): six reads «٦ أسماء».
    expect(screen.getByRole('img', { name: '٦ أسماء' })).toBeTruthy();
    expect(screen.getByText('أكثر الأسماء الأولى في العائلة')).toBeTruthy();
    expect(f.mock.calls.some(c => String(c[0]).includes('/descendants'))).toBe(false);
    const det = screen.getAllByText('ذريته بالأبناء والبنات')[1]!.closest('details')!;
    await act(async () => { det.open = true; fireEvent(det, new Event('toggle')); });
    expect(await screen.findByText(/١ منهم عن طريق البنات/)).toBeTruthy();
    expect(screen.getByText('أحفاده')).toBeTruthy();
  });
});
