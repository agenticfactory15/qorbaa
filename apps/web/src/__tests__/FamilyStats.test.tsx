import { cleanup, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { FamilyStats } from '../pages/FamilyStats';

// D-118 §7: generations, branches by name (never ranked by size), link quality and incomplete records, with definitions.
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });
const c = (total: number) => ({ total, alive: total, deceased: 0, men: total, women: 0, registered: 0 });

describe('family statistics', () => {
  it('shows the tables and how each is counted', async () => {
    vi.stubGlobal('fetch', vi.fn(() => Promise.resolve(new Response(JSON.stringify({
      definitions: { generations: 'تعريف الأجيال', branches: 'تعريف الفروع', quality: 'تعريف الجودة' }, founder: { personId: 'f', name: 'إبراهيم' },
      generations: [{ generation: 1, ...c(1) }, { generation: 2, ...c(2) }], apart: c(1),
      branches: [{ personId: 'a', name: 'سعد', ...c(3) }, { personId: 'b', name: 'عبدالله', ...c(9) }],
      quality: { members: 8, links: { confirmed: 5, unconfirmed: 1, disputed: 1 }, noFather: 1, unknownStatus: 2, noBirthYear: 8 },
    }), { status: 200 }))));
    render(<FamilyStats groupId="g" />);
    const table = await screen.findByRole('table');
    expect(within(table).getAllByRole('rowheader').map(x => x.textContent)).toEqual(['الجيل الأول (إبراهيم)', 'الجيل الثاني', 'غير متصل بالجد']);
    expect(screen.getAllByText(/^ذرية /).map(x => x.textContent)).toEqual(['ذرية سعد', 'ذرية عبدالله']); // by name, as sent
    expect(screen.getByText('مختلف فيها').previousSibling?.textContent).toBe('١');
    expect(screen.getByRole('link', { name: 'التأكيدات المنتظرة' }).getAttribute('href')).toBe('/confirmations');
    expect(screen.getByText('تعريف الفروع')).toBeTruthy();
  });
});
