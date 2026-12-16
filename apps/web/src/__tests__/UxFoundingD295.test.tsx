// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Root } from '../Root';
import { App } from '../App';
import { TreeScreen } from '../tree/TreeScreen';
import { AppWizard } from '../family-apps/AppWizard';
import { AppNext } from '../family-apps/AppNext';

// UX batch 1 (D-295, owner's journey study; synthetic names only, D-057): founding and the family app.
const reply = (body: unknown, status = 200) => Promise.resolve(new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } }));
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe('items 4 and 11: the family name is letters only, refused at its own step', () => {
  it('«الوادي2» is refused at the family step with its own message; the search is not sent', async () => {
    const fetch = vi.fn((_u: string) => reply({ state: 'none' }));
    vi.stubGlobal('fetch', fetch);
    render(<Root path="/join" search="" />);
    const input = await screen.findByLabelText(/اسم العائلة/);
    expect(input.getAttribute('placeholder')).toBe('مثل: آل سعد');
    fireEvent.change(input, { target: { value: 'الوادي2' } });
    expect(screen.getByRole('alert').textContent).toMatch(/اسم العائلة بالحروف فقط/);
    expect((screen.getByRole('button', { name: 'التالي' }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.submit(input.closest('form')!);
    expect(fetch.mock.calls.some(c => String(c[0]).includes('join/families'))).toBe(false);
    fireEvent.change(input, { target: { value: 'آل سعد' } });
    expect(screen.queryByRole('alert')).toBeNull();
    expect((screen.getByRole('button', { name: 'التالي' }) as HTMLButtonElement).disabled).toBe(false);
  });
});

describe('item 12: a separate tree in plain words', () => {
  it('says the tree stays separate and can be linked later with their consent', async () => {
    vi.stubGlobal('fetch', vi.fn((u: string) => String(u).endsWith('/api/join/match') ? reply({ match: 'none', tier: 'none' }) : reply({ state: 'none' })));
    render(<Root path="/join" search={`?family=${encodeURIComponent('آل سعد')}&tribe=${encodeURIComponent('المثال')}`} />);
    fireEvent.change(await screen.findByLabelText(/اسمك الأول/), { target: { value: 'سالم' } });
    fireEvent.change(screen.getByLabelText(/اسم أبيك/), { target: { value: 'ناصر' } });
    fireEvent.click(screen.getByRole('button', { name: 'ابحث عن مكاني' }));
    expect(await screen.findByText(/تبقى شجرتك منفصلة، ويمكن ربطها لاحقًا بموافقتكم/)).toBeTruthy();
    expect(document.body.textContent).not.toMatch(/لا تُدمجان تلقائيًا/);
    expect(screen.getByRole('list', { name: 'الخطوة ٣ من ٤: التأكيد' })).toBeTruthy();
  });
});

describe('item 5: the «بدأت شجرتك وحدك» banner', () => {
  const node = (id: string, name: string) => ({ id, name, gender: 'm', alive: true, registered: true, saved: true, title: null });
  const view = (moderator: boolean) => ({
    me: 'me1', canEditFamilySettings: moderator,
    person: { ...node('me1', 'فهد'), family: 'الاصطناعي', familyId: 'g1', alone: true, nasab: [], path: [], counts: { sons: 0, daughters: 0, descendants: 0 }, mother: null, spouses: [] },
    grandfather: null, fatherId: null, fatherGeneration: [], siblings: [], children: [],
  });
  for (const moderator of [true, false]) {
    it(moderator ? 'is never shown to the family\'s founder (its moderator)' : 'still shows to a member who is not the moderator', async () => {
      vi.stubGlobal('fetch', vi.fn((u: string) => String(u).includes('/tree/focus/') ? reply(view(moderator)) : reply([])));
      Object.defineProperty(window, 'innerWidth', { value: 500, configurable: true });
      render(<TreeScreen start="me1" />);
      await screen.findByRole('heading', { name: /فهد/ });
      expect(!!screen.queryByText(/بدأت شجرتك وحدك/)).toBe(!moderator);
    });
  }
});

describe('item 7: one start button in the first screen of the public home', () => {
  it('the first action after the header leads to founding', () => {
    const { container } = render(<App />);
    const actions = [...container.querySelectorAll('main > a.btn, main > section a.btn, main > header a.btn')];
    const start = actions.find(a => !a.closest('header'))!;
    expect(start.textContent).toBe('ابدأ الآن: أنشئ تطبيق عائلتكم');
    expect(start.getAttribute('href')).toBe('/join?intent=app');
    // it comes before the carousel of value cards
    const carousel = container.querySelector('main > :not(header):not(a)')!;
    expect(start.compareDocumentPosition(carousel) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });
});

describe('items 9 and 10: the wizard', () => {
  const GROUP = '11111111-1111-4111-8111-111111111111';
  const draft = (status: string) => ({ id: 'a1', kinGroupId: GROUP, subdomainLabel: 'alwadi', addressLocked: false, status, coBranded: true, mandatoryPush: true, hiddenModules: [], entitlementState: 'trial', publishedRevisionId: status === 'published' ? 'r1' : null, hasUnpublishedDraft: false,
    branding: { name: 'الوادي', shortName: 'الوادي', description: '', themeColor: '#1F5C4A', backgroundColor: '#FAF7F0', theme: 0, logoMode: 'name' } });
  const api = (d: unknown, total: number) => vi.stubGlobal('fetch', vi.fn((u: string) => {
    const url = String(u);
    if (url.endsWith(`/api/family-apps/${GROUP}/draft`)) return reply(d);
    if (url.endsWith(`/api/groups/${GROUP}`)) return reply({ id: GROUP, kind: 'family', name: 'الوادي', stats: { total } });
    return reply({});
  }));

  it('a first app is named after the family alone', async () => {
    api(null, 2);
    render(<AppWizard groupId={GROUP} search="" />);
    expect(((await screen.findByLabelText('اسم التطبيق')) as HTMLInputElement).value).toBe('الوادي');
  });
  it('published from the founder screen, it opens on «مبروك»; a tree with people gets «ادعُ أفراد العائلة» first', async () => {
    api(draft('published'), 40);
    render(<AppWizard groupId={GROUP} search="?published=1" />);
    await screen.findByRole('heading', { name: /مبروك/ });
    const links = screen.getAllByRole('link');
    expect(links[0]!.textContent).toBe('ادعُ أفراد العائلة');
    expect(links[0]!.className).toMatch(/primary/);
    expect(screen.queryByRole('link', { name: 'التالي: أضف شجرة العائلة' })).toBeNull();
    expect(screen.getByText(/في شجرة العائلة ٤٠ شخصًا/)).toBeTruthy();
  });
  it('a tree with only the founder\'s line keeps «التالي: أضف شجرة العائلة»', async () => {
    api(draft('published'), 3);
    render(<AppWizard groupId={GROUP} search="?published=1" />);
    expect((await screen.findByRole('link', { name: 'التالي: أضف شجرة العائلة' })).className).toMatch(/primary/);
  });
  it('without «published=1» a published app opens the edit form, not the celebration', async () => {
    api(draft('published'), 40);
    render(<AppWizard groupId={GROUP} search="" />);
    await screen.findByLabelText('اسم التطبيق');
    expect(screen.queryByRole('heading', { name: /مبروك/ })).toBeNull();
  });
});

describe('item 2: the app intent survives a detour (import from the tree menu)', () => {
  const api = (status: string | null, moderator = true) => vi.stubGlobal('fetch', vi.fn((u: string) => {
    const url = String(u);
    if (url.includes('/api/tree/focus/me')) return reply({ me: 'p1', canEditFamilySettings: moderator, person: { id: 'p1', familyId: 'g1' } });
    if (url.endsWith('/api/family-apps/g1/draft')) return reply(status ? { id: 'a1', status } : null);
    return reply({});
  }));
  const shown = () => render(<AppNext>{app => <p>{app ? 'التالي: تطبيق العائلة' : 'ادعُ أقاربك'}</p>}</AppNext>);
  it('a kept, unpublished app draft makes the family app the next step', async () => {
    api('draft');
    shown();
    expect(await screen.findByText('التالي: تطبيق العائلة')).toBeTruthy();
  });
  for (const [label, status, moderator] of [['no draft', null, true], ['a published app', 'published', true], ['not the moderator', 'draft', false]] as const) {
    it(`${label}: the usual invitation`, async () => {
      api(status, moderator);
      shown();
      expect(await screen.findByText('ادعُ أقاربك')).toBeTruthy();
    });
  }
  it('with ?intent=app it is the next step at once', () => {
    vi.stubGlobal('fetch', vi.fn(() => reply({})));
    render(<AppNext intent="app">{app => <p>{app ? 'نعم' : 'لا'}</p>}</AppNext>);
    expect(screen.getByText('نعم')).toBeTruthy();
  });
});
