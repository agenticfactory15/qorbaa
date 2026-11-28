import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Root } from '../Root';
import { resetSignedIn } from '../frame/AppFrame';

// One frame on every signed-in page (owner's review 2026-11-13): top bar with the profile ring and the bell, and the
// same bottom navigation; public pages stay plain.
const reply = (body: unknown, status = 200) => Promise.resolve(new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } }));
afterEach(() => { cleanup(); vi.unstubAllGlobals(); delete (globalThis as { __frameFetch?: boolean }).__frameFetch; resetSignedIn(); localStorage.clear(); });

describe('app frame', () => {
  it('a signed-in page has one inbox icon counting notifications and messages, the ring, the profile in the corner, and the five-item navigation (D-115)', async () => {
    (globalThis as { __frameFetch?: boolean }).__frameFetch = true;
    vi.stubGlobal('fetch', vi.fn((url: string) => {
      if (url.endsWith('/api/auth/me')) return reply({ signedIn: true, password: null, google: false });
      if (url.endsWith('/api/inbox')) return reply({ items: [], unread: 2 });
      if (url.endsWith('/api/threads/unread')) return reply({ unread: 1 });
      if (url.endsWith('/api/profile')) return reply({ completion: { percent: 43, done: [], missing: [], relatives: { joined: 0, total: 0 } } });
      return reply({ error: 'not_found' }, 404);
    }));
    render(<Root path="/elders" search="" />);
    // owner, 2026-11-24: notifications and messages merged behind one icon; the badge counts both
    const inbox = await screen.findByRole('link', { name: 'التنبيهات والرسائل، ٣ جديدة' });
    expect(inbox.getAttribute('href')).toBe('/inbox');
    expect(inbox.querySelector('.badge')?.textContent).toBe('٣');
    expect(screen.queryByRole('link', { name: /^الإشعارات/ })).toBeNull();
    // the profile sits in the corner: the last item of the top bar's end group
    const bar = screen.getByRole('navigation', { name: 'الحساب' });
    expect([...bar.querySelectorAll('a')].map(a => a.getAttribute('aria-label'))).toEqual(['اكتمال ملفك وعائلتك ٤٣٪، أكمله', 'التنبيهات والرسائل، ٣ جديدة', 'حسابي']);
    expect(screen.getByRole('link', { name: 'اكتمال ملفك وعائلتك ٤٣٪، أكمله' }).getAttribute('href')).toBe('/profile/complete?summary=1');
    const nav = screen.getByRole('navigation', { name: 'التنقل الرئيسي' });
    expect([...nav.querySelectorAll('a, button')].map(a => a.textContent)).toEqual(['الرئيسية', 'الشجرة', 'بادر', 'الألعاب', 'الإحسان']);
    // D-118: «بادر» opens only the actions that exist, each with its page.
    fireEvent.click(screen.getByRole('button', { name: 'بادر' }));
    const sheet = screen.getByRole('dialog', { name: 'بادر' });
    expect([...sheet.querySelectorAll('a b')].map(b => b.textContent)).toEqual(['انشر خبرًا أو مناسبة', 'اكتب ذكرى أو محاسن متوفى', 'ساعد محتاجًا', 'صِل قريبًا', 'اقترح لقاءً', 'ادعُ قريبًا']); // owner's notes 11 and 12
    expect(screen.getByRole('link', { name: /انشر خبرًا/ }).getAttribute('href')).toBe('/publish');
    expect(screen.getByRole('link', { name: /اقترح لقاءً/ }).getAttribute('href')).toBe('/gatherings/new'); // #30
    expect(screen.getByRole('link', { name: 'حسابي' }).getAttribute('href')).toBe('/account'); // D-115: moved to the top bar
  });

  it('signed out: no app chrome', async () => {
    (globalThis as { __frameFetch?: boolean }).__frameFetch = true;
    vi.stubGlobal('fetch', vi.fn(() => reply({ error: 'signed_out' }, 401)));
    render(<Root path="/" search="" />);
    expect(screen.getByRole('heading', { name: 'قُربى' })).toBeTruthy();
    await new Promise(r => setTimeout(r, 20));
    expect(screen.queryByRole('navigation', { name: 'التنقل الرئيسي' })).toBeNull();
  });
});

describe('#68-27: a short tour', () => {
  it('six steps: the five tabs, then the top bar as one stop', async () => {
    const { TOUR_STEPS } = await import('../frame/Tour');
    expect(TOUR_STEPS.map(s => s.title)).toEqual(['الرئيسية', 'الشجرة', 'بادر', 'الألعاب', 'الإحسان', 'في الأعلى']);
  });
});

describe('#72: bars publish their heights', () => {
  it('useBarHeight sets the CSS variable and removes it when the bar goes', async () => {
    const { useBarHeight } = await import('../frame/useBarHeight');
    const { useRef } = await import('react');
    function Bar() { const r = useRef<HTMLDivElement>(null); useBarHeight(r, '--test-h'); return <div ref={r}>x</div>; }
    const v = render(<Bar />);
    expect(document.documentElement.style.getPropertyValue('--test-h')).toMatch(/^\d+px$/);
    v.unmount();
    expect(document.documentElement.style.getPropertyValue('--test-h')).toBe('');
  });
});
