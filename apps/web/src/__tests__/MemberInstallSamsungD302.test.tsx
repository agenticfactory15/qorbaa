// @vitest-environment jsdom
import { screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { androidBrowser, chromeIntentUrl } from '../notifications/push';
import { FAMILY_PATH, boot, heading, tap, tearDown } from './parityMemberHarness';

vi.setConfig({ testTimeout: 40000 });

// Owner report 2026-12-17 (D-302 (4)), synthetic data only: Samsung Internet, like Edge, does not install the family app
// from our screen. The install line and steps speak of that browser's own menu, a link opens the address in Chrome, and
// analytics name the browser with fixed words.
afterEach(tearDown);

const SAMSUNG = 'Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) SamsungBrowser/31.0 Chrome/148.0.0.0 Mobile Safari/537.36';
const EDGE = 'Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/159.0.0.0 Mobile Safari/537.36 EdgA/159.0.0.0';
const as = (ua: string) => Object.defineProperty(navigator, 'userAgent', { configurable: true, get: () => ua });

describe('D-302 (4) Samsung Internet and Edge install steps', () => {
  it('names the browser with fixed words', () => {
    as(SAMSUNG); expect(androidBrowser()).toBe('samsung');
    as(EDGE); expect(androidBrowser()).toBe('edge');
  });

  it('the Chrome link keeps the same address and falls back to it', () => {
    const u = chromeIntentUrl('https://example-family.example.test/?x=1');
    expect(u).toBe('intent://example-family.example.test/?x=1#Intent;scheme=https;package=com.android.chrome;S.browser_fallback_url=https%3A%2F%2Fexample-family.example.test%2F%3Fx%3D1;end');
  });

  it('Samsung: the install line, the steps and the Chrome link speak of its bottom menu', async () => {
    const w = boot({ mandatory: true });
    as(SAMSUNG);
    w.render(FAMILY_PATH);
    await heading('عائلتك على جوالك');
    expect(screen.getByText(/من القائمة/).textContent).toContain('الشاشة الرئيسية');
    expect(document.body.textContent).not.toContain('⋮');
    const link = screen.getByRole('link', { name: 'افتح الرابط في Chrome' });
    expect(link.getAttribute('href')).toMatch(/^intent:\/\/.*package=com\.android\.chrome;.*end$/);
    await tap('ثبّت تطبيق عائلتك وانضم إليهم');
    const help = await screen.findByRole('dialog');
    expect(within(help).getByText(/أسفل الشاشة/)).toBeTruthy();
    expect(within(help).queryByText(/أعلى الشاشة/)).toBeNull();
  });

  it('Chrome keeps its own line and no Chrome link', async () => {
    boot({ mandatory: true }).render(FAMILY_PATH);
    await heading('عائلتك على جوالك');
    expect(screen.getByText(/من قائمة/).textContent).toContain('⋮');
    expect(screen.queryByRole('link', { name: 'افتح الرابط في Chrome' })).toBeNull();
  });
});
