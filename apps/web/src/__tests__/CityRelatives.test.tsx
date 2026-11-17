import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Root } from '../Root';

// D-118 §6: «أقاربي في مدينة» lists what the server allows; call and WhatsApp only with a shared phone; an invitation to
// a gathering only for a relative who joined.
const reply = (body: unknown) => Promise.resolve(new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } }));
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });
const A = '11111111-1111-1111-1111-111111111111', B = '22222222-2222-2222-2222-222222222222';

describe('relatives by city', () => {
  it('shows the shared cities, then each relative with only the actions he allows', async () => {
    const fetch = vi.fn((url: string) => url.endsWith('/api/relatives/cities') ? reply([{ name: 'الرياض', n: 2 }, { name: 'الأحساء', n: 1 }])
      : url.includes('name=%D8%A7%D9%84%D8%A3%D8%AD%D8%B3%D8%A7%D8%A1') ? reply([])
      : reply([{ personId: A, name: 'فهد', nasab: 'فهد بن عبدالله', title: 'ابن عمك', phone: '+966501234567', registered: true }, { personId: B, name: 'سعد', nasab: 'سعد بن محمد', title: 'قريبك', phone: null, registered: false }]));
    vi.stubGlobal('fetch', fetch);
    render(<Root path="/relatives/city" search="" />);
    expect(await screen.findByText('فهد بن عبدالله')).toBeTruthy();
    expect(screen.getByRole('button', { name: /الرياض/ }).getAttribute('aria-pressed')).toBe('true');
    expect(screen.getAllByRole('link', { name: 'اتصل' })).toHaveLength(1);
    expect(screen.getByRole('link', { name: 'واتساب' }).getAttribute('href')).toBe('https://wa.me/966501234567');
    expect(screen.getAllByRole('link', { name: 'ادعُه إلى لقاء' }).map(a => a.getAttribute('href'))).toEqual([`/gatherings/new?with=${A}`]);
    fireEvent.click(screen.getByRole('button', { name: /الأحساء/ }));
    expect(await screen.findByText('لا أحد من أقاربك يظهر لك في الأحساء.')).toBeTruthy();
  });
});
