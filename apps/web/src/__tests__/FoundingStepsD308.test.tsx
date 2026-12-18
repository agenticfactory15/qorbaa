// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Root } from '../Root';
import { AppResumeBanner } from '../family-apps/AppResumeBanner';
import { FoundingStartPage } from '../family-apps/FoundingSteps';
import { AppWizard } from '../family-apps/AppWizard';
import { appPendingMark, markAppPending } from '../family-apps/founding';

// D-308 (owner's report 2026-12-18): creating the family app is one path of three steps. Saving the sign-in happens in place
// and never leads away (no «أكمل بياناتك» detour); Google comes back to /family-app/start; a reminder leads back until the
// app is published; the wizard keeps unpublished edits on this device only and shows each blocker at its field.
// Synthetic data only.
const reply = (body: unknown, status = 200) => Promise.resolve(new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } }));
const DRAFT = { id: 'a1', kinGroupId: 'f1', subdomainLabel: 'alwadi', status: 'draft', branding: { name: 'آل وادي', shortName: 'آل وادي', theme: 0, themeColor: '#1F4E5F', backgroundColor: '#F6F1E7', logoMode: 'name', symbol: 0 }, hiddenModules: [], coBranded: true, mandatoryPush: true, addressLocked: false, publishedRevisionId: null, hasUnpublishedDraft: false, entitlementState: 'trial' };

type Call = { url: string; method?: string; body?: any };
function api({ saved = true, google = false, status = 'draft' as string | null, moderator = true } = {}) {
  const calls: Call[] = [];
  let draft: Record<string, unknown> | null = status ? { ...DRAFT, status } : null;
  vi.stubGlobal('fetch', vi.fn((u: RequestInfo | URL, init?: RequestInit) => {
    const url = String(u);
    calls.push({ url, method: init?.method, body: init?.body ? JSON.parse(String(init.body)) : undefined });
    if (url.endsWith('/api/join/match')) return reply({ match: 'none', tier: 'none' });
    if (url.endsWith('/api/join/start')) return reply({ ok: true });
    if (url.includes('/api/join/status')) return reply({ state: 'none' });
    if (url.endsWith('/api/auth/methods')) return reply({ google, password: true, mail: false });
    if (url.endsWith('/api/auth/me')) return reply({ signedIn: true, password: saved ? { email: 'x@example.test', emailVerified: true } : null, google: false });
    if (url.endsWith('/api/auth/password')) return reply({ email: 'salem@example.test', emailSent: false });
    if (url.includes('/api/tree/focus/me')) return reply({ me: 'p1', canEditFamilySettings: moderator, person: { id: 'p1', familyId: 'f1' } });
    if (url.endsWith('/api/groups/f1')) return reply({ id: 'f1', kind: 'family', name: 'آل وادي', stats: { total: 2 } });
    if (url.endsWith('/api/family-apps/f1/draft') && init?.method === 'PUT') {
      const b = JSON.parse(String(init.body));
      draft = { ...DRAFT, ...(draft ?? {}), subdomainLabel: b.subdomainLabel ?? draft?.subdomainLabel ?? DRAFT.subdomainLabel, branding: b.branding ?? draft?.branding ?? DRAFT.branding };
      return reply(draft);
    }
    if (url.endsWith('/api/family-apps/f1/draft')) return reply(draft);
    if (url.endsWith('/api/family-apps/f1/publish')) { draft = { ...(draft ?? DRAFT), status: 'published', publishedRevisionId: 'r1' }; return reply({ appId: 'a1', version: 1, revisionId: 'r1' }); }
    return reply({});
  }));
  return { calls };
}
async function reachStarted() {
  render(<Root path="/join" search={`?intent=app&ownFamily=1&family=${encodeURIComponent('آل وادي')}&tribe=${encodeURIComponent('عنزة')}`} />);
  fireEvent.change(await screen.findByLabelText(/اسمك الأول/), { target: { value: 'سالم' } });
  fireEvent.change(screen.getByLabelText(/اسم أبيك/), { target: { value: 'ناصر' } });
  fireEvent.click(screen.getByRole('button', { name: 'ابحث عن مكاني' }));
  fireEvent.click(await screen.findByLabelText('ذكر'));
  fireEvent.click(screen.getByRole('button', { name: 'ابدأ شجرتي' }));
  await screen.findByRole('heading', { name: 'أُنشئت شجرة عائلتك' });
}

beforeEach(() => { localStorage.clear(); });
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe('D-308: the founder saves the sign-in and stays on the app path', () => {
  it('saving the email happens in place; publishing then becomes the one primary action, with no detour to the profile', async () => {
    api({ saved: false });
    await reachStarted();
    expect(screen.getByRole('list', { name: /تطبيق عائلتكم: الخطوة ١ من ٣/ })).toBeTruthy();
    // the founding stepper gives way to the app's steps: one step indicator on the screen
    expect(document.querySelectorAll('ol').length).toBe(1);
    const publish = screen.getByRole('button', { name: 'انشر تطبيق عائلتكم بالإعدادات الجاهزة' });
    expect(publish.className).not.toMatch(/primary/);
    fireEvent.click(await screen.findByRole('button', { name: 'البريد الإلكتروني وكلمة المرور' }));
    fireEvent.change(screen.getByLabelText('بريدك الإلكتروني'), { target: { value: 'salem@example.test' } });
    fireEvent.change(screen.getByLabelText('كلمة مرور جديدة'), { target: { value: 'long enough' } });
    fireEvent.change(screen.getByLabelText('أعد كتابة كلمة المرور'), { target: { value: 'long enough' } });
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'احفظ' })); });
    expect(await screen.findByText(/حُفظت طريقة دخولك. تستطيع الآن دخول قُربى من أي جهاز/)).toBeTruthy();
    expect(screen.getByRole('list', { name: /الخطوة ٢ من ٣/ })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'انشر تطبيق عائلتكم بالإعدادات الجاهزة' }).className).toMatch(/primary/);
    expect(document.querySelectorAll('.btn.primary').length).toBe(1);
    expect(screen.queryByRole('link', { name: 'أكمل بياناتك' })).toBeNull();
    expect(appPendingMark()).toBe('f1');
  });

  it('linking Google from the app steps comes back to /family-app/start', async () => {
    api({ saved: false, google: true });
    await reachStarted();
    const google = await screen.findByRole('link', { name: 'المتابعة باستخدام Google' });
    expect(google.getAttribute('href')).toBe('/api/auth/google/start?mode=link&returnTo=%2Ffamily-app%2Fstart');
  });
});

describe('D-308: /family-app/start, the fixed page to come back to', () => {
  it('an unpublished app shows the steps from where the founder stands, and Google\'s answer', async () => {
    api({ saved: true });
    render(<FoundingStartPage search="?google=linked" />);
    expect(await screen.findByRole('list', { name: /الخطوة ٢ من ٣/ })).toBeTruthy();
    expect(screen.getByText(/رُبط حساب Google/)).toBeTruthy();
    expect(screen.getByRole('button', { name: 'انشر تطبيق عائلتكم بالإعدادات الجاهزة' }).className).toMatch(/primary/);
    expect(screen.getByRole('link', { name: 'خصّصه أولًا' }).getAttribute('href')).toBe('/family-app/wizard?groupId=f1');
    expect(appPendingMark()).toBe('f1');
  });

  it('a published app leaves the invitation as the last step and clears the reminder', async () => {
    markAppPending('f1');
    api({ status: 'published' });
    render(<FoundingStartPage search="" />);
    expect(await screen.findByRole('list', { name: /الخطوة ٣ من ٣/ })).toBeTruthy();
    expect(screen.getByRole('link', { name: 'ادعُ أفراد العائلة' }).getAttribute('href')).toBe('/family-app/wizard?groupId=f1&published=1');
    expect(appPendingMark()).toBeNull();
  });

  it('a member who is not a family moderator is told how to start, and nothing is drafted', async () => {
    const { calls } = api({ moderator: false });
    render(<FoundingStartPage search="" />);
    expect((await screen.findByRole('link', { name: 'ابدأ شجرة عائلتك' })).getAttribute('href')).toBe('/join?intent=app');
    expect(calls.some(c => c.method === 'PUT')).toBe(false);
  });
});

describe('D-308: the reminder «أكمل نشر تطبيق عائلتكم»', () => {
  it('without the mark on this device it asks nothing', async () => {
    const { calls } = api();
    render(<AppResumeBanner />);
    await new Promise(r => setTimeout(r, 20));
    expect(calls.length).toBe(0);
    expect(screen.queryByRole('link', { name: 'أكمل نشر تطبيق عائلتكم' })).toBeNull();
  });

  it('with an unpublished app it leads back to the steps; «ليس الآن» clears it', async () => {
    markAppPending('f1');
    api();
    render(<AppResumeBanner />);
    expect((await screen.findByRole('link', { name: 'أكمل نشر تطبيق عائلتكم' })).getAttribute('href')).toBe('/family-app/start');
    fireEvent.click(screen.getByRole('button', { name: 'ليس الآن' }));
    expect(screen.queryByRole('link', { name: 'أكمل نشر تطبيق عائلتكم' })).toBeNull();
    expect(appPendingMark()).toBeNull();
  });

  it('once the app is published, a stale mark is cleared and nothing shows', async () => {
    markAppPending('f1');
    api({ status: 'published' });
    render(<AppResumeBanner />);
    await waitFor(() => expect(appPendingMark()).toBeNull());
    expect(screen.queryByRole('link', { name: 'أكمل نشر تطبيق عائلتكم' })).toBeNull();
  });
});

describe('D-308: the wizard keeps unpublished edits on this device and shows blockers at their fields', () => {
  it('the name and the address come before the theme', async () => {
    api();
    render(<AppWizard groupId="f1" />);
    const name = await screen.findByLabelText('اسم التطبيق');
    const themes = screen.getByRole('heading', { name: 'سمة التطبيق' });
    expect(name.compareDocumentPosition(themes) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('an empty name is flagged at the field, and the list by the publish button links to it', async () => {
    api();
    render(<AppWizard groupId="f1" />);
    const name = await screen.findByLabelText('اسم التطبيق');
    fireEvent.change(name, { target: { value: '' } });
    expect(name.getAttribute('aria-invalid')).toBe('true');
    expect(document.getElementById('fa-name-err')?.textContent).toBe('اكتب اسم التطبيق.');
    expect(screen.getByRole('link', { name: 'اكتب اسم التطبيق.' }).getAttribute('href')).toBe('#fa-name');
  });

  it('edits are kept on this device, never sent, and offered back on the next visit', async () => {
    const { calls } = api();
    const first = render(<AppWizard groupId="f1" />);
    fireEvent.change(await screen.findByLabelText('اسم التطبيق'), { target: { value: 'تطبيق آل وادي' } });
    await waitFor(() => expect(localStorage.getItem('qurba.wizardEdits')).toContain('تطبيق آل وادي'));
    expect(calls.some(c => c.method === 'PUT')).toBe(false);
    first.unmount();
    render(<AppWizard groupId="f1" />);
    const name = await screen.findByLabelText('اسم التطبيق') as HTMLInputElement;
    expect(name.value).toBe('آل وادي'); // not applied without a tap
    fireEvent.click(screen.getByRole('button', { name: 'استرجع تعديلاتي' }));
    expect((screen.getByLabelText('اسم التطبيق') as HTMLInputElement).value).toBe('تطبيق آل وادي');
    expect(screen.getByText(/لم يُنشر شيء منها بعد/)).toBeTruthy();
    expect(calls.some(c => c.method === 'PUT')).toBe(false);
  });

  it('«تجاهلها» drops the kept edits', async () => {
    localStorage.setItem('qurba.wizardEdits', JSON.stringify({ groupId: 'f1', at: Date.now(), edits: { subdomainLabel: 'alwadi', coBranded: true, mandatoryPush: true, hiddenModules: [], branding: { ...DRAFT.branding, name: 'اسم قديم' } } }));
    api();
    render(<AppWizard groupId="f1" />);
    fireEvent.click(await screen.findByRole('button', { name: 'تجاهلها' }));
    expect(localStorage.getItem('qurba.wizardEdits')).toBeNull();
    expect(screen.queryByRole('button', { name: 'استرجع تعديلاتي' })).toBeNull();
  });

  it('publishing clears the kept edits and the reminder, and «مبروك» offers the profile as an optional link', async () => {
    markAppPending('f1');
    const { calls } = api();
    render(<AppWizard groupId="f1" />);
    fireEvent.change(await screen.findByLabelText('اسم التطبيق'), { target: { value: 'تطبيق آل وادي' } });
    await waitFor(() => expect(localStorage.getItem('qurba.wizardEdits')).not.toBeNull());
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'انشر التطبيق' })); });
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'تأكيد النشر' })); });
    expect(await screen.findByRole('heading', { name: /مبروك/ })).toBeTruthy();
    expect(calls.some(c => c.url.endsWith('/api/family-apps/f1/publish'))).toBe(true);
    expect(localStorage.getItem('qurba.wizardEdits')).toBeNull();
    expect(appPendingMark()).toBeNull();
    const profile = screen.getByRole('link', { name: 'أكمل بياناتك الشخصية (اختياري)' });
    expect(profile.getAttribute('href')).toBe('/profile/complete');
    expect(profile.className).not.toMatch(/primary/);
  });
});
