// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Root } from '../Root';

// ASSUME: Recovery #260 acceptance tests, written by an independent author BEFORE implementation (D-273); the implementer must not edit them.
// Requirements: REC-12 / UX31-34 / F5-01, F5-03 (the relatives page is integrated with additions and invitations; prototype relatives.tsx Relatives():
// «ينقص شجرتك» missing slots each with a contextual add, join state per relative «انضم» / «لم ينضم بعد» with «ادعُه» only for the not-yet-joined living,
// the completion link kept). Only what relatives.tsx shows is asserted.
// API / UI shape assumed:
//  - route /relatives (existing); the missing slots are derived from the existing GET /api/profile completion.items (state 'missing' or 'partial' for
//    mother, sisters, brothers, children; an item with state 'done' or 'none' yields no slot)
//  - the section heading is «ينقص شجرتك»; slot entries are buttons or links named «أضف أمك», «أضف أختًا», «أضف ابنًا أو بنتًا» (prototype texts)
//  - choosing a slot opens the add-relative dialog for me («أضف قريبًا ...») with that relation preselected (radio «أم» / «أخت» / «ابن» checked)
//  - the join state is text on the relative's row: «انضم» for a registered one, «لم ينضم بعد» for a living unregistered one; a deceased relative shows neither and has no invite
//  - AMBIGUOUS, not asserted: the prototype's «عرض طلباتي», the «اقتراح» card and slots for uncles/aunts (they need another person as the add target)
const reply = (body: unknown, status = 200) => Promise.resolve(new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } }));
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

const node = (id: string, name: string, gender: 'm' | 'f', title: string | null, extra = {}) => ({ id, name, gender, alive: true, registered: false, saved: false, title, ...extra });
const g = (list: unknown[]) => ({ count: list.length, hidden: 0, list });
const item = (key: string, group: string, state: string, extra = {}) => ({ key, group, state, weight: state === 'done' ? 1 : 0, declarable: false, ...extra });
const profile = (items: unknown[]) => ({
  personId: 'fahd', gender: 'm', givenName: 'فهد', nickname: null, kunya: null, birth: null, city: null, citySelection: null, phone: null,
  audiences: { phone: 'verified', city: 'verified' }, audienceOptions: ['verified', 'close', 'self'], mother: null, spouses: [], milkMothers: [], maternalUncles: [],
  completion: { percent: 40, items, next: null, self: { done: 0, total: 3 }, family: { done: 1, total: 10 }, invites: { joined: 0, total: 2 }, done: [], missing: [], relatives: { joined: 1, total: 3 } },
});
function mount(items: unknown[]) {
  const focus = {
    me: 'fahd',
    person: { ...node('fahd', 'فهد', 'm', 'أنت', { registered: true }), family: 'الاصطناعي', familyId: 'f1', nasab: [node('fahd', 'فهد', 'm', 'أنت'), node('abd', 'عبدالله', 'm', 'أبوك')], path: [], counts: { sons: 0, daughters: 0, descendants: 0 }, mother: null, spouses: [] },
    grandfather: null, fatherId: 'abd', fatherGeneration: [node('abd', 'عبدالله', 'm', 'أبوك')], siblings: [], children: [],
  };
  const kin = {
    parents: g([{ ...node('abd', 'عبدالله', 'm', 'أبوك', { registered: true }), half: null }]), spouses: g([]), sons: g([]), daughters: g([]),
    brothers: g([{ ...node('badr', 'بدر', 'm', 'أخوك', { registered: true }), half: null }]),
    sisters: g([{ ...node('noura', 'نورة', 'f', 'أختك'), half: null }]),
    paternalUncles: g([{ ...node('saad', 'سعد', 'm', 'عمك', { alive: false }), half: null }]), paternalAunts: g([]), maternalUncles: g([]), maternalAunts: g([]),
  };
  vi.stubGlobal('fetch', vi.fn((url: string) => {
    if (url.endsWith('/api/auth/me')) return reply({ signedIn: true, password: { email: 'f@example.test', emailVerified: true }, google: false });
    if (url.endsWith('/api/profile')) return reply(profile(items));
    if (url.endsWith('/api/tree/focus/me')) return reply(focus);
    if (url.endsWith('/api/tree/kin/me') || url.endsWith('/api/tree/kin/fahd')) return reply(kin);
    if (url.endsWith('/api/persons/fahd/add-options')) return reply({ father: { personId: 'abd', name: 'عبدالله' }, mother: null, motherlessChildren: [], otherWivesOfFather: [], hidden: 0, spouses: [] });
    return reply({});
  }));
  render(<Root path="/relatives" search="" />);
}
const entry = (name: RegExp) => screen.queryByRole('button', { name }) ?? screen.queryByRole('link', { name });

describe('recovery #260: relatives page integrates missing slots, add and invite state (REC-12)', () => {
  // Lead, owner ruling 2026-12-13 (batch item 10): the relatives page keeps only the relatives, collapsed. The
  // «ينقص شجرتك» slots and the completion part left it (completion stays on /profile/complete). Superseded assertions
  // now check the slots are gone and that the general add still opens the dialog.
  it('owner 2026-12-13: no «ينقص شجرتك» slots even when categories are missing; «أضف قريبًا» still opens the dialog', async () => {
    mount([item('mother', 'family', 'missing'), item('sisters', 'family', 'missing', { count: 0, declarable: true }), item('children', 'family', 'missing', { count: 0, declarable: true }), item('father', 'family', 'done')]);
    await screen.findByRole('heading', { name: 'أقاربي' });
    expect(screen.queryByRole('heading', { name: 'ينقص شجرتك' })).toBeNull();
    expect(entry(/أضف أمك/)).toBeNull();
    expect(entry(/أضف أختًا/)).toBeNull();
    fireEvent.click(entry(/^أضف قريبًا$/)!);
    expect(await screen.findByRole('dialog', { name: /أضف قريبًا/ })).toBeTruthy();
  });

  it('UX31: a completed or not-applicable category yields no slot', async () => {
    mount([item('mother', 'family', 'done'), item('sisters', 'family', 'none'), item('children', 'family', 'done')]);
    await screen.findByRole('heading', { name: 'أقاربي' });
    expect(entry(/أضف أمك/)).toBeNull();
    expect(entry(/أضف أختًا/)).toBeNull();
    expect(screen.queryByRole('heading', { name: 'ينقص شجرتك' })).toBeNull();
  });

  it('UX34/F5-03: each relative shows «انضم» or «لم ينضم بعد»; «ادعُه» only for the living who have not joined; the deceased shows neither', async () => {
    mount([item('mother', 'family', 'done')]);
    await screen.findByText('بدر');
    const row = (n: string) => screen.getByText(n).closest('li')!;
    expect(row('بدر').textContent).toMatch(/انضم/);
    expect(row('بدر').textContent).not.toMatch(/لم ينضم/);
    expect(row('نورة').textContent).toMatch(/لم ينضم بعد/);
    expect(within(row('نورة')).getByRole('button', { name: /ادعُها|ادعُه/ })).toBeTruthy();
    expect(within(row('بدر')).queryByRole('button', { name: /ادعُ/ })).toBeNull();
    expect(row('سعد').textContent).not.toMatch(/انضم/);
    expect(within(row('سعد')).queryByRole('button', { name: /ادعُ/ })).toBeNull();
  });

  // Lead, owner ruling 2026-12-13 (batch item 10): the completion part left the relatives page.
  it('owner 2026-12-13: the relatives page no longer carries the completion part', async () => {
    mount([item('mother', 'family', 'done')]);
    await screen.findByRole('heading', { name: 'أقاربي' });
    expect(screen.queryByRole('link', { name: /اكتمال بياناتك/ })).toBeNull();
  });
});
