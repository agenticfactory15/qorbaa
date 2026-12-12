// @vitest-environment jsdom
import { cleanup, fireEvent, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CENTRAL, SLOW } from './parityMemberHarness';

vi.setConfig({ testTimeout: 30000 });

// P1 acceptance tests (D-273), prototype screens `suspended` and `offline`, written BEFORE the implementation. The
// implementer must not edit them. They drive the real entry point (main.tsx: it loads GET /api/family-apps/by-host and
// renders a screen when the host's app cannot open), so a fresh module instance is imported per test.
// MISSING API (reported): by-host answers 404 {error:'app_unavailable', generalOrigin} for a suspended / expired app and
// carries no branding, so «تطبيق <الاسم> متوقف حاليًا» cannot be named. Assumed shape for these tests:
//   HTTP 403 {error:'app_suspended', generalOrigin, branding:{name, shortName}} (the lifecycle state, not the secrets).
const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers: { 'content-type': 'application/json' } });
async function start(by: () => Response | Promise<Response>) {
  vi.resetModules();
  document.body.innerHTML = '<div id="root"></div>';
  const by_host = vi.fn(async (input: RequestInfo | URL) => {
    const p = new URL(String(input), 'https://almhmd.qorbaa.com').pathname;
    if (p === '/api/family-apps/by-host') return by();
    if (p === '/api/auth/me') return json({ error: 'unauthenticated' }, 401);
    return json({ error: 'not_found' }, 404);
  });
  vi.stubGlobal('fetch', by_host);
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() { /* */ }, removeEventListener() { /* */ }, addListener() { /* */ }, removeListener() { /* */ } }));
  await import('../main');
  return by_host;
}
beforeEach(() => { localStorage.clear(); });
afterEach(() => { cleanup(); document.body.innerHTML = ''; vi.unstubAllGlobals(); });

describe('suspended: «تطبيق <الاسم> متوقف حاليًا»', () => {
  // Lead ruling R1 (implementer adaptation): by-host keeps its existing 404 {error:'app_unavailable', generalOrigin}; the
  // family is named from the identity this device cached when by-host last succeeded on this host.
  const suspended = () => json({ error: 'app_unavailable', generalOrigin: CENTRAL }, 404);

  it('says the family\'s data is safe, that no notifications arrive meanwhile, and offers general Qorbaa', async () => {
    localStorage.setItem('qurba.app.identity', JSON.stringify({ name: 'تطبيق عائلة المحمد', shortName: 'المحمد' }));
    await start(suspended);
    expect(await screen.findByRole('heading', { name: 'تطبيق المحمد متوقف حاليًا' }, SLOW)).toBeTruthy();
    expect(screen.getByText('بيانات العائلة محفوظة كلها، وتستطيع الوصول إليها في قُربى العام بحسب صلاحياتك. لا تصل إشعارات التطبيق أثناء التوقف.')).toBeTruthy();
    const a = screen.getByRole('link', { name: 'تابع عبر قربى العام' });
    expect(new URL(a.getAttribute('href')!, CENTRAL).origin).toBe(CENTRAL);
  });

  it('an unknown host keeps its plain «التطبيق غير متاح» page (existing behaviour)', async () => {
    await start(() => json({ error: 'app_unavailable', generalOrigin: CENTRAL }, 404));
    expect(await screen.findByRole('heading', { name: 'التطبيق غير متاح' }, SLOW)).toBeTruthy();
  });
});

describe('offline: «أنت دون اتصال»', () => {
  it('when the app cannot reach the server it says so calmly and offers a retry that asks again', async () => {
    let up = false;
    const f = await start(() => { if (!up) throw new TypeError('Failed to fetch'); return json({ id: 'x' }, 404); });
    expect(await screen.findByRole('heading', { name: 'أنت دون اتصال' }, SLOW)).toBeTruthy();
    expect(screen.getByText('تظهر أخبار العائلة وبياناتها حين يعود الاتصال، وتكمل من حيث توقفت. لا نحفظ بيانات العائلة الخاصة على الجهاز.')).toBeTruthy();
    const before = f.mock.calls.filter(([u]) => String(u).includes('by-host')).length;
    up = true;
    fireEvent.click(screen.getByRole('button', { name: 'أعد المحاولة' }));
    await vi.waitFor(() => expect(f.mock.calls.filter(([u]) => String(u).includes('by-host')).length).toBeGreaterThan(before));
  });
});
