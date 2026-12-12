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

function joinApi() {
  const calls: { url: string; body?: any }[] = [];
  vi.stubGlobal('fetch', vi.fn((u: RequestInfo | URL, init?: RequestInit) => {
    const url = String(u);
    calls.push({ url, body: init?.body ? JSON.parse(String(init.body)) : undefined });
    if (url.endsWith('/api/join/match')) return reply({ match: 'none', tier: 'none' });
    if (url.endsWith('/api/join/start')) return reply({ ok: true });
    if (url.includes('/api/join/status')) return reply({ state: 'none' });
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
  it('UX02-05/B02: with intent=app the three fixed steps are shown from the first founder screen', async () => {
    joinApi();
    render(<Root path="/join" search={`?intent=app&ownFamily=1&family=${encodeURIComponent('آل وادي')}&tribe=${encodeURIComponent('عنزة')}`} />);
    await screen.findByLabelText(/اسمك الأول/);
    for (const s of ['جهّز شجرة العائلة', 'خصص تطبيق العائلة', 'ادعُ أفراد العائلة']) expect(screen.getAllByText(new RegExp(s)).length).toBeGreaterThan(0);
  });

  it('UX02: the app steps are not shown for the tree or join intents', async () => {
    joinApi();
    render(<Root path="/join" search={`?intent=tree&ownFamily=1&family=${encodeURIComponent('آل وادي')}&tribe=${encodeURIComponent('عنزة')}`} />);
    await screen.findByLabelText(/اسمك الأول/);
    expect(screen.queryByText(/خصص تطبيق العائلة/)).toBeNull();
  });

  it('UX35/D10: after the tree is created with intent=app he chooses «خصص تطبيق العائلة المستقل» (primary) or «اكتفِ بقُربى العام الآن»', async () => {
    joinApi();
    await reachStarted('app');
    const app = actionable(/خصص تطبيق العائلة المستقل/)!;
    const general = actionable(/اكتفِ بقُربى العام الآن/)!;
    expect(app).toBeTruthy();
    expect(general).toBeTruthy();
    expect(app.className).toMatch(/primary|choice-card/);
    expect(app.className).toMatch(/primary/);
    expect(general.className).not.toMatch(/primary/);
  });

  it('F5-06/UX35: in both cases the invitation continues (stated, and the add-members / setup entries stay)', async () => {
    joinApi();
    await reachStarted('app');
    expect(screen.getByText(/في الحالتين تدعو عائلتك برابط واحد/)).toBeTruthy();
    expect(screen.getByRole('button', { name: 'أضف أفراد العائلة' })).toBeTruthy();
  });

  it('UX02: with intent=tree or join the app choice is not the primary action', async () => {
    for (const intent of ['tree', 'join']) {
      joinApi();
      await reachStarted(intent);
      const app = actionable(/خصص تطبيق العائلة المستقل/);
      if (app) expect(app.className, intent).not.toMatch(/primary/);
      expect(screen.getByRole('button', { name: 'أضف أفراد العائلة' }).className, intent).toMatch(/primary/);
      cleanup();
    }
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
