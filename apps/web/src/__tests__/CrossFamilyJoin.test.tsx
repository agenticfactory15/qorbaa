import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Root } from '../Root';

// Owner's report (2026-11-24): «لم يظهر لي ان زوجتي انضمت عندما سجلت في عائلتها». The API tests
// (services/api/test/cross-family.test.ts) cover the data and privacy; these cover what he sees.
const reply = (body: unknown, status = 200) => Promise.resolve(new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } }));
const n = (id: string, name: string, gender: 'm' | 'f', title: string | null, extra = {}) => ({ id, name, gender, alive: true, registered: false, saved: false, title, ...extra });
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });
beforeEach(() => { Object.defineProperty(window, 'innerWidth', { configurable: true, value: 390 }); });

describe('a relative who joined through another family', () => {
  it('asks «هل هي زوجتك ريم؟» on the family connections page and saves «نعم»', async () => {
    let answered = false;
    const fetch = vi.fn((url: string, init?: RequestInit) => {
      if (url.includes('/link-suggestions/s1')) { answered = true; return reply({ linked: true }); }
      return reply({ relatives: [], changes: answered ? [{ id: 'c1', relation: 'صلة بين عائلتين' }] : [], pending: [],
        suggestions: answered ? [] : [{ id: 's1', node: '11111111-2222-3333-4444-555555555555', name: 'ريم', family: 'المثال', gender: 'f', title: 'زوجتك' }] });
      void init;
    });
    vi.stubGlobal('fetch', fetch);
    render(<Root path="/tree/family-connections" search="" />);
    expect(await screen.findByText('انضمّت ريم من عائلة المثال إلى قُربى. هل هي زوجتك ريم في شجرتك؟')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'نعم، هي' }));
    expect(await screen.findByText('صلة بين عائلتين')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'نعم، هي' })).toBeNull();
    const call = fetch.mock.calls.find(([url]) => url.includes('/link-suggestions/s1'))!;
    expect(call[1]).toMatchObject({ method: 'POST', body: JSON.stringify({ answer: 'yes' }) });
  });

  it('shows the wife he recorded as joined, without inviting her again, and keeps one card for her with only a link to her family tree', async () => {
    const wife = {
      me: 'fahd',
      person: { ...n('11111111-2222-3333-4444-555555555555', 'ريم', 'f', 'زوجتك', { registered: true, saved: true, linked: '99999999-2222-3333-4444-555555555555' }), family: 'المثال', familyId: null, tribe: null, alone: false,
        nasab: [n('11111111-2222-3333-4444-555555555555', 'ريم', 'f', 'زوجتك')], commonAncestor: null, path: [], counts: { sons: 0, daughters: 0, descendants: 0 }, mother: null, milkMothers: [],
        spouses: [{ ...n('fahd', 'فهد', 'm', 'أنت', { registered: true }), family: 'الاصطناعي' }] },
      grandfather: null, fatherId: null, fatherGeneration: [], siblings: [n('11111111-2222-3333-4444-555555555555', 'ريم', 'f', 'زوجتك')], children: [],
    };
    const remote = { ...wife, restricted: true, person: { ...wife.person, ...n('99999999-2222-3333-4444-555555555555', 'ريم', 'f', 'زوجتك', { registered: true, restricted: true }), linked: undefined, spouses: [] } };
    const fetch = vi.fn((url: string) => reply(url.includes('/family-focus/99999999-2222-3333-4444-555555555555') ? remote : url.includes('/tree/focus/') ? wife : {}));
    vi.stubGlobal('fetch', fetch);
    render(<Root path="/tree/11111111-2222-3333-4444-555555555555" search="" />);
    expect(await screen.findByRole('heading', { name: 'ريم' })).toBeTruthy();
    expect(screen.getByText('مسجّلة في قُربى')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'ادعُها' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'بطاقتها في عائلتها' })).toBeNull(); // no second card offered
    fireEvent.click(screen.getByRole('button', { name: 'شجرة عائلتها' }));
    await screen.findByText((_, el) => el?.tagName === 'SPAN' && el.className === 'state' && !!el.textContent?.includes('مسجّلة في قُربى') && !!document.querySelector('.focus:not([class*="st-"])'));
    expect(fetch.mock.calls.some(([url]) => url.includes('/family-focus/99999999-2222-3333-4444-555555555555'))).toBe(true);
  });
});
