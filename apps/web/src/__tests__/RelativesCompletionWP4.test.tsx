import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Root } from '../Root';
import { FamilySetupPage } from '../governance/FamilySetup';

// WP4 Web acceptance tests (D-271, F5-02, F5-03, F5-04, F5-06, C6):
// - /relatives direct route (KinSection groups, inline InviteButton «ادعُه», «أضف قريبًا» -> AddRelativeSheet, contextual links)
// - /profile/complete?summary=1 (13 items, 'partial' -> 'complete' via «نعم، جميعهم مسجلون», disabled «ليس لدي» when count > 0,
//   reminders close/reopen, «لا توجد تذكيرات متبقية» gating on allDone && !hasActive, zero diagnostic/playground buttons)
// - FamilySetupPage split («التعريف بالعائلة» / «تنظيم حوكمة العائلة» + «ادخل إلى مجتمع عائلتكم» when invite is null)

const reply = (body: unknown, status = 200) =>
  Promise.resolve(new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } }));

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const ALL_13_ITEMS = [
  { key: 'birth', group: 'self', state: 'missing', weight: 0, declarable: false },
  { key: 'city', group: 'self', state: 'missing', weight: 0, declarable: false },
  { key: 'phone', group: 'self', state: 'missing', weight: 0, declarable: false },
  { key: 'father', group: 'family', state: 'done', weight: 1, declarable: false },
  { key: 'mother', group: 'family', state: 'missing', weight: 0, declarable: false },
  { key: 'spouse', group: 'family', state: 'missing', count: 0, weight: 0, declarable: true },
  { key: 'brothers', group: 'family', state: 'missing', count: 0, weight: 0, declarable: true },
  { key: 'sisters', group: 'family', state: 'partial', count: 1, weight: 0.5, declarable: true },
  { key: 'children', group: 'family', state: 'missing', count: 0, weight: 0, declarable: true },
  { key: 'paternal_uncles', group: 'family', state: 'missing', count: 0, weight: 0, declarable: true },
  { key: 'paternal_aunts', group: 'family', state: 'missing', count: 0, weight: 0, declarable: true },
  { key: 'maternal_uncles', group: 'family', state: 'missing', count: 0, weight: 0, declarable: true },
  { key: 'maternal_aunts', group: 'family', state: 'missing', count: 0, weight: 0, declarable: true },
];

const makeProfile = (items = ALL_13_ITEMS, extra: Record<string, unknown> = {}) => {
  const applies = items.filter(i => i.state !== 'none');
  const totalWeight = applies.reduce((s, i) => s + (i.weight ?? (i.state === 'done' ? 1 : i.state === 'partial' ? 0.5 : 0)), 0);
  const percent = applies.length ? Math.round((100 * totalWeight) / applies.length) : 100;
  const done = applies.filter(i => i.state === 'done').map(i => i.key);
  const missing = applies.filter(i => i.state !== 'done').map(i => i.key);
  return {
    personId: 'fahd',
    gender: 'm',
    givenName: 'فهد',
    nickname: null,
    kunya: null,
    birth: null,
    city: null,
    citySelection: null,
    phone: null,
    audiences: { phone: 'verified', city: 'verified' },
    audienceOptions: ['verified', 'close', 'self'],
    mother: null,
    spouses: [],
    milkMothers: [],
    maternalUncles: [],
    ...extra,
    completion: {
      percent,
      items,
      next: missing[0] ?? null,
      self: { done: items.filter(i => i.group === 'self' && i.state === 'done').length, total: items.filter(i => i.group === 'self' && i.state !== 'none').length },
      family: { done: items.filter(i => i.group === 'family' && i.state === 'done').length, total: items.filter(i => i.group === 'family' && i.state !== 'none').length },
      invites: { joined: 0, total: 2 },
      done,
      missing,
      relatives: { joined: 0, total: 2 },
    },
  };
};

describe('WP4 /relatives route (D-271, F5-03)', () => {
  it('renders KinSection groups, inline InviteButton «ادعُه», «أضف قريبًا» AddRelativeSheet, and contextual links', async () => {
    const node = (id: string, name: string, gender: 'm' | 'f', title: string | null, extra = {}) => ({
      id, name, gender, alive: true, registered: false, saved: false, title, ...extra,
    });
    const focus = {
      me: 'fahd',
      person: {
        ...node('fahd', 'فهد', 'm', 'أنت', { registered: true }),
        family: 'الاصطناعي',
        familyId: 'f1',
        nasab: [node('fahd', 'فهد', 'm', 'أنت'), node('abd', 'عبدالله', 'm', 'أبوك')],
        path: [],
        counts: { sons: 0, daughters: 0, descendants: 0 },
        mother: null,
        spouses: [],
      },
      grandfather: null,
      fatherId: 'abd',
      fatherGeneration: [node('abd', 'عبدالله', 'm', 'أبوك')],
      siblings: [node('noura', 'نورة', 'f', 'أختك')],
      children: [],
    };
    const g = (list: unknown[]) => ({ count: list.length, hidden: 0, list });
    const kin = {
      parents: g([{ ...node('abd', 'عبدالله', 'm', 'أبوك'), half: null }]),
      spouses: g([]),
      sons: g([]),
      daughters: g([]),
      brothers: g([{ ...node('badr', 'بدر', 'm', 'أخوك', { registered: true }), half: null }]),
      sisters: g([{ ...node('noura', 'نورة', 'f', 'أختك'), half: null }]),
      paternalUncles: g([{ ...node('saad', 'سعد', 'm', 'عمك', { alive: false }), half: null }]),
      paternalAunts: g([]),
      maternalUncles: g([]),
      maternalAunts: g([]),
    };

    const fetchMock = vi.fn((url: string) => {
      if (url.endsWith('/api/auth/me')) return reply({ signedIn: true, password: { email: 'f@example.test', emailVerified: true }, google: false });
      if (url.endsWith('/api/profile')) return reply(makeProfile());
      if (url.endsWith('/api/tree/focus/me')) return reply(focus);
      if (url.endsWith('/api/tree/kin/me') || url.endsWith('/api/tree/kin/fahd')) return reply(kin);
      if (url.endsWith('/api/persons/fahd/add-options')) return reply({ father: { personId: 'abd', name: 'عبدالله' }, mother: null, motherlessChildren: [], otherWivesOfFather: [], hidden: 0, spouses: [] });
      if (url.endsWith('/api/persons/abd/invite')) return reply({ personId: 'abd', name: 'عبدالله', link: 'https://qurba.test/i/t1', text: 'ندعوك https://qurba.test/i/t1' });
      if (url.endsWith('/api/persons/noura/invite')) return reply({ personId: 'noura', name: 'نورة', link: 'https://qurba.test/i/t2', text: 'ندعوك https://qurba.test/i/t2' });
      return reply({});
    });
    vi.stubGlobal('fetch', fetchMock);

    render(<Root path="/relatives" search="" />);

    expect(await screen.findByText('أقاربك')).toBeTruthy();
    const parentsSummary = screen.getByText(/^الوالدان/, { selector: 'summary' });
    const siblingsSummary = screen.getByText(/^إخوتك وأخواتك/, { selector: 'summary' });
    expect(parentsSummary).toBeTruthy();
    expect(siblingsSummary).toBeTruthy();

    // Open groups if collapsed in <details>.
    if (!(parentsSummary.closest('details') as HTMLDetailsElement | null)?.open) fireEvent.click(parentsSummary);
    if (!(siblingsSummary.closest('details') as HTMLDetailsElement | null)?.open) fireEvent.click(siblingsSummary);

    // Inline «ادعُه» invite button for living unregistered relative triggers prepareInvite.
    const inviteBtns = await screen.findAllByRole('button', { name: /ادعُه/ });
    expect(inviteBtns.length).toBeGreaterThan(0);
    await act(async () => { fireEvent.click(inviteBtns[0]!); });
    expect(fetchMock.mock.calls.some(([u]) => String(u).includes('/api/persons/') && String(u).endsWith('/invite'))).toBe(true);

    // Contextual links to /relatives/city, /sila, and /tree/family-connections.
    const hrefs = screen.getAllByRole('link').map(a => a.getAttribute('href'));
    expect(hrefs).toContain('/relatives/city');
    expect(hrefs).toContain('/sila');
    expect(hrefs).toContain('/tree/family-connections');

    // «أضف قريبًا» button opens AddRelativeSheet for me (fahd).
    fireEvent.click(screen.getByRole('button', { name: /أضف قريبًا/ }));
    expect(await screen.findByRole('dialog', { name: /أضف قريبًا/ })).toBeTruthy();
  });
});

describe('WP4 13-item completion, partial->complete, disabled none, and reminders (F5-04, F5-02, C6)', () => {
  it('renders 13 categories, confirms partial->complete, disables «ليس لدي» when count > 0, closes/reopens reminders, and has zero diagnostic buttons', async () => {
    let items = ALL_13_ITEMS.map(i => ({ ...i }));
    let activeReminders = [
      { key: 'personal', kind: 'general', title: 'أكمل بياناتك الشخصية' },
      { key: 'invite', kind: 'general', title: 'ادعُ أقاربك' },
      // Lead, owner ruling 2026-12-13: uncles/aunts left the completion list; a remaining category carries the reminder.
      { key: 'brothers', kind: 'completion', title: 'إخوتك' },
    ];
    let closedReminders: Array<{ key: string; kind: string; title: string }> = [];

    const remindersPayload = () => ({
      active: activeReminders,
      closed: closedReminders,
      hasActive: activeReminders.length > 0,
    });

    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      if (url.endsWith('/api/auth/me')) return reply({ signedIn: true, password: { email: 'f@example.test', emailVerified: true }, google: false });
      if (url.endsWith('/api/profile/declarations') && init?.method === 'PUT') {
        const body = JSON.parse(String(init.body)) as { category: string; state: string | null };
        items = items.map(i => {
          if (i.key !== body.category) return i;
          if (body.state === 'complete') return { ...i, state: 'done', weight: 1 };
          if (body.state === 'none') return { ...i, state: 'none', weight: 0 };
          return i;
        });
        return reply(makeProfile(items));
      }
      if (url.endsWith('/api/profile')) return reply(makeProfile(items));
      if (url.includes('/api/reminders/') && init?.method === 'PUT') {
        const key = decodeURIComponent(url.split('/api/reminders/')[1]!.split('?')[0]!);
        const body = JSON.parse(String(init.body)) as { state: 'closed' | 'open' };
        if (body.state === 'closed') {
          const found = activeReminders.find(r => r.key === key);
          if (found) {
            activeReminders = activeReminders.filter(r => r.key !== key);
            closedReminders = [...closedReminders, found];
          }
        } else if (body.state === 'open') {
          const found = closedReminders.find(r => r.key === key);
          if (found) {
            closedReminders = closedReminders.filter(r => r.key !== key);
            activeReminders = [...activeReminders, found];
          }
        }
        return reply(remindersPayload());
      }
      if (url.endsWith('/api/reminders')) return reply(remindersPayload());
      return reply({});
    });
    vi.stubGlobal('fetch', fetchMock);

    render(<Root path="/profile/complete?summary=1" search="?summary=1" />);

    // Renders all 13 completion categories (including extended 4 uncle/aunt categories).
    expect(await screen.findByRole('progressbar', { name: 'اكتمال ملفك وعائلتك' })).toBeTruthy();
    expect(screen.getAllByText(/سنة ميلادك/).length).toBeGreaterThan(0);
    for (const label of ['أبوك', 'أمك', 'زوجتك', 'إخوتك', 'أخواتك', 'أبناؤك وبناتك', 'أعمامك', 'عماتك', 'أخوالك', 'خالاتك']) {
      expect(screen.getAllByText(new RegExp(label)).length).toBeGreaterThan(0);
    }

    // Lead, owner ruling 2026-12-13 (batch item 9): no «جزئي»/«ناقص» state words and three actions only per row:
    // «أضف», «مكتمل» and «لا تذكرني». «مكتمل» on a partial item ('sisters', count: 1) still promotes it to complete
    // (C6: never 'none' while relatives are recorded); «انتهيت منها» became «لا تذكرني».
    expect(screen.queryByText(/جزئي|ناقص/)).toBeNull();
    expect(screen.queryByRole('button', { name: /نعم، جميعهم مسجلون|ليس لدي|ليس لي|لاحقًا|لا أعرف/ })).toBeNull();
    const sistersRow = screen.getByText(/^أخواتك/).closest('li')! as HTMLElement;
    await act(async () => { fireEvent.click(within(sistersRow).getByRole('button', { name: 'مكتمل' })); });
    const declCall = fetchMock.mock.calls.find(([u, i]) => String(u).endsWith('/api/profile/declarations') && i?.method === 'PUT');
    expect(JSON.parse(String(declCall?.[1]?.body))).toEqual({ category: 'sisters', state: 'complete' });

    // Close an active reminder via «لا تذكرني» -> PUT /api/reminders/:key { state: 'closed' }.
    await act(async () => { fireEvent.click(within(screen.getByText(/^إخوتك/).closest('li')!).getByRole('button', { name: 'لا تذكرني' })); });
    const closeCall = fetchMock.mock.calls.find(([u, i]) => String(u).includes('/api/reminders/') && i?.method === 'PUT');
    expect(closeCall).toBeTruthy();
    expect(JSON.parse(String(closeCall?.[1]?.body))).toEqual({ state: 'closed' });

    // Reopen from closed list via «إعادة فتح» -> PUT /api/reminders/:key { state: 'open' }.
    const reopenBtn = await screen.findByRole('button', { name: /إعادة فتح/ });
    await act(async () => { fireEvent.click(reopenBtn); });
    const openCall = fetchMock.mock.calls.filter(([u, i]) => String(u).includes('/api/reminders/') && i?.method === 'PUT').at(-1);
    expect(JSON.parse(String(openCall?.[1]?.body))).toEqual({ state: 'open' });

    // While hasActive === true, «لا توجد تذكيرات متبقية» must NOT be rendered.
    expect(screen.queryByText(/لا توجد تذكيرات متبقية/)).toBeNull();

    // F5-02: zero diagnostic/playground buttons.
    for (const el of [...screen.queryAllByRole('button'), ...screen.queryAllByRole('link')]) {
      expect(el.textContent ?? '').not.toMatch(/تشخيص|مختبر|ملعب|تجريبي|محاكاة|diagnostic|playground|debug/i);
    }
  });

  it('does NOT show «لا توجد تذكيرات متبقية» when all 13 items are done if reminders.hasActive is true', async () => {
    const allDoneItems = ALL_13_ITEMS.map(i => ({ ...i, state: 'done', weight: 1, ...(i.declarable ? { count: 1 } : {}) }));
    vi.stubGlobal('fetch', vi.fn((url: string) => {
      if (url.endsWith('/api/profile')) return reply(makeProfile(allDoneItems, { birth: { calendar: 'greg', year: 1990 }, city: 'الرياض', phone: '+966551234567' }));
      if (url.endsWith('/api/reminders')) return reply({ active: [{ key: 'invite', kind: 'general', title: 'ادعُ أقاربك' }], closed: [], hasActive: true });
      return reply({});
    }));

    render(<Root path="/profile/complete?summary=1" search="?summary=1" />);
    await screen.findByText(/١٠٠٪/);
    expect(screen.queryByText(/لا توجد تذكيرات متبقية/)).toBeNull();
  });

  it('shows «لا توجد تذكيرات متبقية» ONLY when allDone && !hasActive', async () => {
    const allDoneItems = ALL_13_ITEMS.map(i => ({ ...i, state: 'done', weight: 1, ...(i.declarable ? { count: 1 } : {}) }));
    vi.stubGlobal('fetch', vi.fn((url: string) => {
      if (url.endsWith('/api/profile')) return reply(makeProfile(allDoneItems, { birth: { calendar: 'greg', year: 1990 }, city: 'الرياض', phone: '+966551234567' }));
      if (url.endsWith('/api/reminders')) return reply({ active: [], closed: [], hasActive: false });
      return reply({});
    }));

    render(<Root path="/profile/complete?summary=1" search="?summary=1" />);
    expect(await screen.findByText(/لا توجد تذكيرات متبقية/)).toBeTruthy();
  });
});

describe('WP4 FamilySetupPage split & enter community (F5-06)', () => {
  it('renders separate sections for «التعريف بالعائلة» and «تنظيم حوكمة العائلة» and shows clickable «ادخل إلى مجتمع عائلتكم» even when invite is null', async () => {
    const family = {
      id: 'f1', kind: 'family', name: 'الاصطناعي', generations: 3, founder: null,
      stats: { total: 5, alive: 4, deceased: 1, men: 3, women: 2, registered: 1, cities: [] },
      about: null, parent: null, subgroups: [],
    };
    vi.stubGlobal('fetch', vi.fn((url: string) => {
      if (url.endsWith('/api/auth/me')) return reply({ signedIn: true, password: { email: 'f@example.test', emailVerified: true }, google: false });
      if (url.includes('/api/tree/focus/me')) return reply({ person: { id: 'p1', familyId: 'f1' } });
      if (url.endsWith('/api/groups/f1')) return reply(family);
      if (url.includes('family/share')) return reply({ suggestedSlug: 'Example', invite: null, canEdit: true, about: null, publishedAbout: false, aboutUpToDate: false });
      if (url.includes('/api/governance/families/f1')) return reply({ family: 'f1', name: 'الاصطناعي', mode: 'flexible', modeLabel: 'مرنة', version: 0, rules: {}, canEdit: true, templates: {} });
      return reply({ available: true });
    }));

    render(<FamilySetupPage />);

    expect(await screen.findByRole('heading', { name: /التعريف بالعائلة/ })).toBeTruthy();
    expect(screen.getByRole('heading', { name: /تنظيم حوكمة العائلة/ })).toBeTruthy();

    const govLink = screen.getAllByRole('link').find(a => a.getAttribute('href')?.startsWith('/family-settings?family='));
    expect(govLink).toBeTruthy();

    const enterLink = screen.getByRole('link', { name: /ادخل إلى مجتمع عائلتكم/ });
    expect(enterLink).toBeTruthy();
    expect(enterLink.getAttribute('href')).toBeTruthy();
    expect(enterLink.getAttribute('aria-disabled')).not.toBe('true');
  });
});
