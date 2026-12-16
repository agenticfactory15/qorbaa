// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Root } from '../Root';
import { FamilySetupPage } from '../governance/FamilySetup';

// ASSUME: Recovery #260 acceptance tests, written by an independent author BEFORE implementation (D-273); the implementer must not edit them.
// Requirements: REC-08 / UX02-05, UX30, UX35 / #234 B02, D10 / F5-06 (founder continuity: the visitor's intent from the public landing survives
// into the founder flow; after the tree is created he chooses between «خصص تطبيق العائلة المستقل» and «اكتفِ بقُربى العام الآن»; invitation
// continues in both; the family setup checklist offers app creation to the moderator in addition to the general feed). Copy from prototype founder.tsx.
// API / UI shape assumed:
//  - the landing links are /join?intent=app|tree|join (already shipped); Root passes the intent to JoinFlow; the test enters at /join?intent=X&ownFamily=1&family=..&tribe=..
//    so the flow opens on the name step, then POST /api/join/match answers {match:'none'} and POST /api/join/start answers {ok:true} (existing contracts)
//  - the choice appears on the 'started' screen («أُنشئت شجرة عائلتك»). Each choice is a link or a button whose accessible name contains the prototype text.
//    «primary» = the element's class contains "primary" (the other one does not).
//  - AMBIGUOUS, not asserted: where the app choice navigates (the tree's id is unknown at this point in the flow); only that it is an actionable element.
//  - with intent=app the three fixed steps of prototype STEPS (جهّز شجرة العائلة / خصص تطبيق العائلة / ادعُ أفراد العائلة) are shown from the first founder screen;
//    with other intents they are not (prototype Stepper shows only for the app intent)
//  - FamilySetupPage: for a moderator (settings.canEdit) an anchor to /family-app/wizard?groupId=<family id> is offered, and the existing «ادخل إلى مجتمع عائلتكم»
//    link to /feed stays; a non-moderator gets no such anchor
const reply = (body: unknown, status = 200) => Promise.resolve(new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } }));
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

// Lead, owner ruling 2026-12-15 (D-295 (1), items 1, 3, 6, 8): the founder's next step is the family app (focus, sign-in and
// app draft are answered here); `saved` says whether the account already has a sign-in method.
function joinApi({ saved = true }: { saved?: boolean } = {}) {
  const calls: { url: string; method?: string; body?: any }[] = [];
  let draft: Record<string, unknown> | null = null;
  vi.stubGlobal('fetch', vi.fn((u: RequestInfo | URL, init?: RequestInit) => {
    const url = String(u);
    calls.push({ url, method: init?.method, body: init?.body ? JSON.parse(String(init.body)) : undefined });
    if (url.endsWith('/api/join/match')) return reply({ match: 'none', tier: 'none' });
    if (url.endsWith('/api/join/start')) return reply({ ok: true });
    if (url.includes('/api/join/status')) return reply({ state: 'none' });
    if (url.endsWith('/api/auth/me')) return reply({ signedIn: true, password: saved ? { email: 'x@example.test', emailVerified: true } : null, google: false });
    if (url.includes('/api/tree/focus/me')) return reply({ me: 'p1', canEditFamilySettings: true, person: { id: 'p1', familyId: 'f1' } });
    if (url.endsWith('/api/groups/f1')) return reply({ id: 'f1', kind: 'family', name: 'آل وادي', stats: { total: 2 } });
    if (url.endsWith('/api/family-apps/f1/draft') && init?.method === 'PUT') {
      const b = JSON.parse(String(init.body));
      draft = { id: 'a1', kinGroupId: 'f1', subdomainLabel: b.subdomainLabel ?? draft?.subdomainLabel, status: 'draft', branding: b.branding ?? draft?.branding, hiddenModules: [], coBranded: true, mandatoryPush: true, addressLocked: false, publishedRevisionId: null, hasUnpublishedDraft: false, entitlementState: 'trial' };
      return reply(draft);
    }
    if (url.endsWith('/api/family-apps/f1/draft')) return reply(draft);
    if (url.endsWith('/api/family-apps/f1/publish')) { draft = { ...draft, status: 'published' }; return reply({ appId: 'a1', version: 1, revisionId: 'r1' }); }
    return reply({});
  }));
  return { calls };
}
async function reachStarted(intent: string) {
  render(<Root path="/join" search={`?intent=${intent}&ownFamily=1&family=${encodeURIComponent('آل وادي')}&tribe=${encodeURIComponent('عنزة')}`} />);
  fireEvent.change(await screen.findByLabelText(/اسمك الأول/), { target: { value: 'سالم' } });
  fireEvent.change(screen.getByLabelText(/اسم أبيك/), { target: { value: 'ناصر' } });
  fireEvent.click(screen.getByRole('button', { name: 'ابحث عن مكاني' }));
  fireEvent.click(await screen.findByLabelText('ذكر'));
  fireEvent.click(screen.getByRole('button', { name: 'ابدأ شجرتي' }));
  await screen.findByRole('heading', { name: 'أُنشئت شجرة عائلتك' });
}
const actionable = (name: RegExp) => screen.queryByRole('link', { name }) ?? screen.queryByRole('button', { name });

describe('recovery #260: founder continuity (REC-08)', () => {
  // Lead, owner ruling 2026-12-15 (D-295, item 6): one step indicator with fixed names; the second, three-step list is gone.
  it('UX02-05/B02 (amended): with intent=app the founder sees one step indicator, with the same names as any path', async () => {
    joinApi();
    const { container } = render(<Root path="/join" search={`?intent=app&ownFamily=1&family=${encodeURIComponent('آل وادي')}&tribe=${encodeURIComponent('عنزة')}`} />);
    await screen.findByLabelText(/اسمك الأول/);
    expect(container.querySelectorAll('ol').length).toBe(1);
    expect(screen.getByRole('list', { name: 'الخطوة ٢ من ٤: اسمك' })).toBeTruthy();
  });

  it('UX02: the app steps are not shown for the tree or join intents', async () => {
    joinApi();
    render(<Root path="/join" search={`?intent=tree&ownFamily=1&family=${encodeURIComponent('آل وادي')}&tribe=${encodeURIComponent('عنزة')}`} />);
    await screen.findByLabelText(/اسمك الأول/);
    expect(screen.queryByText(/خصص تطبيق العائلة/)).toBeNull();
  });

  // Lead, owner ruling 2026-12-15 (D-295 (1), items 3, 8, 1): one primary «انشر تطبيق عائلتكم بالإعدادات الجاهزة», then
  // «خصّصه أولًا», then a small «لاحقًا»; the general feed and the other ways are small links. Whatever the intent.
  it('UX35/D10 (amended): after the tree is created the one primary action publishes the app with the ready settings', async () => {
    for (const intent of ['app', 'tree', 'join']) {
      joinApi();
      await reachStarted(intent);
      const publish = await screen.findByRole('button', { name: 'انشر تطبيق عائلتكم بالإعدادات الجاهزة' });
      expect(publish.className, intent).toMatch(/primary/);
      expect(screen.getByRole('link', { name: 'خصّصه أولًا' }).getAttribute('href')).toBe('/family-app/wizard?groupId=f1');
      expect(screen.getByRole('button', { name: 'لاحقًا' }).className).not.toMatch(/primary/);
      const general = actionable(/اكتفِ بقُربى العام الآن/)!;
      expect(general.className).not.toMatch(/primary/);
      expect(document.querySelectorAll('.btn.primary').length, intent).toBe(1);
      cleanup();
    }
  });

  it('F5-06/UX35 (amended): the invitation continues, and «لاحقًا» leaves adding the family members as the next step', async () => {
    joinApi();
    await reachStarted('app');
    expect(await screen.findByText(/تدعو عائلتك برابط واحد/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'لاحقًا' }));
    expect(screen.queryByRole('button', { name: 'انشر تطبيق عائلتكم بالإعدادات الجاهزة' })).toBeNull();
    expect(screen.getByRole('button', { name: 'أضف أفراد العائلة' }).className).toMatch(/primary/);
  });

  it('item 3: an account without a sign-in method is asked to save it before the app', async () => {
    joinApi({ saved: false });
    await reachStarted('app');
    const save = await screen.findByRole('heading', { name: 'احفظ دخولك' });
    const publish = await screen.findByRole('button', { name: 'انشر تطبيق عائلتكم بالإعدادات الجاهزة' });
    expect(save.compareDocumentPosition(publish) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('items 1 and 2: the app intent is kept with the family, and one tap publishes it and opens «مبروك»', async () => {
    const { calls } = joinApi();
    const assign = vi.fn();
    vi.stubGlobal('location', { ...window.location, assign });
    await reachStarted('app');
    // the intent is kept on the server as the family's unpublished app draft, named after the family alone
    await waitFor(() => expect(calls.some(c => c.url.endsWith('/api/family-apps/f1/draft') && c.method === 'PUT')).toBe(true));
    expect(calls.find(c => c.method === 'PUT')!.body.branding.name).toBe('آل وادي');
    fireEvent.click(await screen.findByRole('button', { name: 'انشر تطبيق عائلتكم بالإعدادات الجاهزة' }));
    await waitFor(() => expect(assign).toHaveBeenCalledWith('/family-app/wizard?groupId=f1&published=1'));
    expect(calls.some(c => c.url.endsWith('/api/family-apps/f1/publish') && c.method === 'POST')).toBe(true);
  });

  it('a founder who did not come for the app does not get a draft made for him', async () => {
    const { calls } = joinApi();
    await reachStarted('tree');
    await screen.findByRole('button', { name: 'انشر تطبيق عائلتكم بالإعدادات الجاهزة' });
    expect(calls.some(c => c.method === 'PUT')).toBe(false);
  });
});

describe('recovery #260: family setup offers the app (UX30, F5-06)', () => {
  const family = { id: 'f1', kind: 'family', name: 'الاصطناعي', generations: 3, founder: null, stats: { total: 12, alive: 9, deceased: 3, men: 7, women: 5, registered: 1, cities: [] }, about: null, parent: null, subgroups: [] };
  const api = (canEdit: boolean) => vi.stubGlobal('fetch', vi.fn((u: string) => {
    const url = String(u);
    if (url.endsWith('/api/auth/me')) return reply({ signedIn: true, password: { email: 'x@example.test', emailVerified: true }, google: false });
    if (url.includes('/api/tree/focus/me')) return reply({ person: { id: 'p1', familyId: 'f1' } });
    if (url.endsWith('/api/groups/f1')) return reply(family);
    if (url.includes('family/share')) return reply({ suggestedSlug: 'Example', invite: null, canEdit, about: null, publishedAbout: false, aboutUpToDate: false });
    if (url.includes('/api/governance/families/f1')) return reply({ family: 'f1', name: 'الاصطناعي', mode: 'flexible', modeLabel: 'مرنة', version: 1, rules: {}, canEdit, templates: {} });
    return reply({ available: true });
  }));

  it('the moderator gets an app-creation entry to the wizard of this family, and the general feed entry stays', async () => {
    api(true);
    const { container } = render(<FamilySetupPage />);
    await screen.findByRole('heading', { name: /تجهيز العائلة|عائلتك جاهزة للبداية/ });
    await waitFor(() => expect(container.querySelector('a[href="/family-app/wizard?groupId=f1"]')).toBeTruthy());
    expect(screen.getByRole('link', { name: 'ادخل إلى مجتمع عائلتكم' }).getAttribute('href')).toBe('/feed');
  });

  it('a non-moderator is not offered app creation', async () => {
    api(false);
    const { container } = render(<FamilySetupPage />);
    await screen.findByRole('heading', { name: /تجهيز العائلة|عائلتك جاهزة للبداية/ });
    expect(container.querySelector('a[href^="/family-app/wizard"]')).toBeNull();
  });
});
