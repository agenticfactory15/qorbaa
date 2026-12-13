// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { SoftNav, softTarget } from '../frame/SoftNav';

// Owner report 2026-12-13: top-bar and bottom-bar links reloaded the whole page; in-page buttons did not.
// The frame links now change the page inside the running app.
vi.mock('../frame/analytics', () => ({ pageview: vi.fn() }));
afterEach(() => { cleanup(); history.replaceState(null, '', '/'); });

const page = (path: string) => (
  <>
    <header className="appbar"><a href="/inbox">التنبيهات</a><a href="/account">حسابي</a></header>
    <main>صفحة {path}</main>
    <nav className="bottom-nav"><a href="/tree">الشجرة</a><a href="/api/x">api</a><a href="https://other.example/">خارجي</a><a href="/tree" target="_blank">جديدة</a></nav>
    <a href="/tree">رابط داخل الصفحة</a>
  </>
);

describe('frame links change the page without reloading it', () => {
  it('a tap on a bottom-bar link updates the address and the page, and back returns', async () => {
    render(<SoftNav render={page} />);
    expect(screen.getByText('صفحة /')).toBeTruthy();
    const link = screen.getByRole('link', { name: 'الشجرة' });
    expect(fireEvent.click(link)).toBe(false); // default prevented: the browser does not load a new document
    expect(location.pathname).toBe('/tree');
    expect(await screen.findByText('صفحة /tree')).toBeTruthy();
    await act(async () => { history.back(); await new Promise(r => setTimeout(r, 20)); });
    expect(await screen.findByText('صفحة /')).toBeTruthy();
  });
  it('a top-bar link works the same', async () => {
    render(<SoftNav render={page} />);
    fireEvent.click(screen.getByRole('link', { name: 'حسابي' }));
    expect(await screen.findByText('صفحة /account')).toBeTruthy();
  });
  it('leaves everything else to the browser', () => {
    render(<SoftNav render={page} />);
    for (const name of ['api', 'خارجي', 'جديدة', 'رابط داخل الصفحة']) expect(fireEvent.click(screen.getByRole('link', { name }))).toBe(true);
    const a = screen.getByRole('link', { name: 'الشجرة' });
    expect(softTarget({ button: 0, ctrlKey: true, metaKey: false, shiftKey: false, altKey: false, defaultPrevented: false, target: a }, location)).toBeNull();
    expect(softTarget({ button: 1, ctrlKey: false, metaKey: false, shiftKey: false, altKey: false, defaultPrevented: false, target: a }, location)).toBeNull();
    expect(location.pathname).toBe('/');
  });
});
