import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { BookletPage } from '../pages/Booklet';
import { ChatLinks } from '../pages/ChatLinks';

// #87: the family booklet (sections chosen, made in the browser) and the WhatsApp group links.
const reply = (body: unknown, status = 200) => Promise.resolve(new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } }));
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });
const fam = { id: 'g1', kind: 'family', name: 'الاصطناعي', parent: null, founder: { personId: 'f1', name: 'إبراهيم' }, stats: { total: 7, alive: 5, deceased: 2, men: 6, women: 1, registered: 2, cities: [] }, generations: 4, subgroups: [], about: { body: 'نبذة مخترعة', refs: [{ title: 'كتاب', author: null, page: null, url: 'https://example.test/k' }], narrations: [] } };

describe('#87', () => {
  it('the booklet: every section from what the member may see; a section can be left out; printed by the browser', async () => {
    vi.stubGlobal('fetch', vi.fn((u: string) => reply(u.includes('/events') ? [{ id: 'e1', title: 'بناء البيت', body: null, date: { calendar: 'hijri_umq', year: 1390 }, source: 'رواية', url: null }]
      : u.includes('/stats') ? { generations: [{ generation: 1, total: 1, alive: 0 }], branches: [{ personId: 'b', name: 'سعد', total: 3 }] }
      : u.includes('/bios') ? [{ personId: 'p', name: 'عبدالله', body: 'سيرة مخترعة', refs: [] }]
      : u.includes('/tree/print') ? { rootName: 'إبراهيم', generations: 2, cut: 0, hiddenWomen: 1, nodes: [{ id: 'f1', name: 'إبراهيم', gender: 'm', parent: null, depth: 0 }, { id: 's', name: 'سعد', gender: 'm', parent: 'f1', depth: 1 }] } : fam)));
    const print = vi.fn(); vi.stubGlobal('print', print);
    render(<BookletPage id="g1" />);
    expect(await screen.findByText('سيرة مخترعة')).toBeTruthy();
    expect(screen.getByText('نبذة مخترعة')).toBeTruthy();
    expect(screen.getByText('سعد بن إبراهيم')).toBeTruthy();
    expect(screen.getByText(/بناء البيت/)).toBeTruthy();
    fireEvent.click(screen.getByLabelText('السير'));
    expect(screen.queryByText('سيرة مخترعة')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'اطبع أو احفظ PDF' }));
    expect(print).toHaveBeenCalled();
  });

  it('group links: opened, not stored as messages; a bad link is refused with a clear reason', async () => {
    const f = vi.fn((_u: string, init?: RequestInit) => init?.method === 'PUT' ? reply({ error: 'link_invalid' }, 400)
      : reply({ family: { url: 'https://chat.whatsapp.com/AbCdEfGhIj12345', canEdit: true }, branches: [], canAddFor: [{ headPersonId: 'h', name: 'سعد' }] }));
    vi.stubGlobal('fetch', f);
    render(<ChatLinks groupId="g1" />);
    const a = await screen.findByRole('link', { name: 'مجموعة العائلة على واتساب' });
    expect(a.getAttribute('rel')).toContain('noopener');
    fireEvent.click(screen.getByRole('button', { name: 'غيّر رابط العائلة' }));
    fireEvent.change(screen.getByLabelText('رابط الدعوة إلى المجموعة'), { target: { value: 'https://evil.example/x' } });
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'احفظ' })); });
    expect((await screen.findByRole('alert')).textContent).toMatch(/chat\.whatsapp\.com/);
  });
});
