// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SoftNav, softDepth, softNavigate, softTarget } from '../frame/SoftNav';
import { useLeaveGuard } from '../frame/useLeaveGuard';

// Owner report 2026-12-13: top-bar and bottom-bar links reloaded the whole page; in-page buttons did not.
// The frame links now change the page inside the running app.
vi.mock('../frame/analytics', () => ({ pageview: vi.fn() }));
const scrolls: number[] = [];
beforeEach(() => {
  scrolls.length = 0;
  vi.spyOn(window, 'scrollTo').mockImplementation(((x: number, y: number) => { scrolls.push(y); }) as typeof window.scrollTo);
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); history.replaceState(null, '', '/'); });
const tick = (ms = 20) => act(async () => { await new Promise(r => setTimeout(r, ms)); });

const page = (path: string) => (
  <>
    <header className="appbar"><a href="/inbox">التنبيهات</a><a href="/account">حسابي</a></header>
    <main>صفحة {path}</main>
    <nav className="bottom-nav"><a href="/tree">الشجرة</a><a href="/api/x">api</a><a href="https://other.example/">خارجي</a><a href="/tree" target="_blank">جديدة</a></nav>
    <a href="/tree">رابط داخل الصفحة</a>
    <div data-hard-nav><a href="/sign-in">تحميل كامل</a></div>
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
    // Lead, owner ruling 2026-12-15 (D-295): every same-origin link is now in-app (batch 5), so «رابط داخل الصفحة»
    // left this list; a link inside `data-hard-nav` still goes to the browser.
    for (const name of ['api', 'خارجي', 'جديدة', 'تحميل كامل']) expect(fireEvent.click(screen.getByRole('link', { name }))).toBe(true);
    const a = screen.getByRole('link', { name: 'الشجرة' });
    expect(softTarget({ button: 0, ctrlKey: true, metaKey: false, shiftKey: false, altKey: false, defaultPrevented: false, target: a }, location)).toBeNull();
    expect(softTarget({ button: 1, ctrlKey: false, metaKey: false, shiftKey: false, altKey: false, defaultPrevented: false, target: a }, location)).toBeNull();
    expect(location.pathname).toBe('/');
  });
});

describe('D-295 (8): the whole app moves like a phone app', () => {
  it('a link inside a page opens its page in the app, and the in-app depth counts it', async () => {
    render(<SoftNav render={page} />);
    expect(softDepth()).toBe(0);
    expect(fireEvent.click(screen.getByRole('link', { name: 'رابط داخل الصفحة' }))).toBe(false);
    expect(await screen.findByText('صفحة /tree')).toBeTruthy();
    expect(softDepth()).toBe(1);
  });

  it('softNavigate opens an address in the app; another origin is left to the caller', async () => {
    render(<SoftNav render={page} />);
    act(() => { expect(softNavigate('/account')).toBe(true); });
    expect(await screen.findByText('صفحة /account')).toBeTruthy();
    expect(softNavigate('https://other.example/')).toBe(false);
  });

  it('while a page guards unsent writing, links go through the browser (which asks first)', async () => {
    function Guarded(path: string) { return <><Guard />{page(path)}</>; }
    function Guard() { useLeaveGuard(true); return null; }
    render(<SoftNav render={Guarded} />);
    expect(fireEvent.click(screen.getByRole('link', { name: 'الشجرة' }))).toBe(true);
    expect(softNavigate('/tree')).toBe(false);
    expect(location.pathname).toBe('/');
  });

  it('the back button closes an open sheet first, and the sheet closed by its button leaves no extra step', async () => {
    function WithSheet(path: string) {
      const [open, setOpen] = useState(false);
      return <>
        {page(path)}
        <button type="button" onClick={() => setOpen(true)}>افتح</button>
        {open && <div role="dialog" aria-modal="true" aria-label="ورقة" onKeyDown={e => e.key === 'Escape' && setOpen(false)}>
          <button type="button" onClick={() => setOpen(false)}>إغلاق</button>
        </div>}
      </>;
    }
    render(<SoftNav render={WithSheet} />);
    const before = history.length;
    fireEvent.click(screen.getByRole('button', { name: 'افتح' }));
    await tick();
    expect(history.length).toBe(before + 1);
    await act(async () => { history.back(); });
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await waitFor(() => expect(history.state?.qurbaSheet).toBeUndefined());
    await tick();
    expect(screen.getByText('صفحة /')).toBeTruthy(); // still on the same page
    // Opened again and closed with its own button: its history step is dropped.
    fireEvent.click(screen.getByRole('button', { name: 'افتح' }));
    await waitFor(() => expect(history.state?.qurbaSheet).toBe(true));
    fireEvent.click(screen.getByRole('button', { name: 'إغلاق' }));
    await waitFor(() => expect(history.state?.qurbaSheet).toBeUndefined());
    expect(screen.getByText('صفحة /')).toBeTruthy();
  });

  it('going back returns to where the page was scrolled; a new page opens at the top', async () => {
    render(<SoftNav render={page} />);
    await tick();
    Object.defineProperty(window, 'scrollY', { configurable: true, value: 640 });
    fireEvent.scroll(window);
    fireEvent.click(screen.getByRole('link', { name: 'الشجرة' }));
    expect(await screen.findByText('صفحة /tree')).toBeTruthy();
    expect(scrolls.at(-1)).toBe(0);
    Object.defineProperty(window, 'scrollY', { configurable: true, value: 0 });
    await act(async () => { history.back(); await new Promise(r => setTimeout(r, 60)); });
    expect(await screen.findByText('صفحة /')).toBeTruthy();
    await waitFor(() => expect(scrolls).toContain(640));
  });
});
