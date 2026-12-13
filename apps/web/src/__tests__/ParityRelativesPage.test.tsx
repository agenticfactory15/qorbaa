// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Root } from '../Root';

// ASSUME: R1 parity P4 acceptance tests, written by an independent author BEFORE implementation (D-273); the implementer must not edit them.
// Source of truth: prototype relatives.tsx `Relatives()` (screens p-relatives-*), issue #265. Production: /relatives (RelativesPage).
// What is asserted (prototype copy, verbatim):
//  - the completion ring shows the percentage of the member's own completion (profile completion.percent) next to «اكتمال بياناتك»
//  - «ينقص شجرتك» also offers «أضف عمة (أخت أبيك)» (target: the father) when paternal_aunts is missing, and «أضف خالًا (أخا أمك)»
//    (target: the mother) when maternal_uncles is missing AND the mother is registered; each opens the add dialog FOR THAT PARENT
//    (the dialog name contains the parent's name), nothing is saved by opening it
//  - «أضف عدة أبناء أو إخوة معًا» opens the add dialog straight in the bulk mode (rows with data-testid="batch-row")
//  - «عرض طلباتي» is a link to /requests; with pending requests it carries their count in Arabic digits «(٢)»
//    (count = items of GET /api/requests/mine whose state is 'pending'); without any, no count
//  - D-273(3): opening the add dialog from here never writes anything (no POST/PUT/DELETE)
const reply = (body: unknown, status = 200) => Promise.resolve(new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } }));
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

const node = (id: string, name: string, gender: 'm' | 'f', title: string | null, extra = {}) => ({ id, name, gender, alive: true, registered: false, saved: false, title, ...extra });
const g = (list: unknown[]) => ({ count: list.length, hidden: 0, list });
const item = (key: string, group: string, state: string, extra = {}) => ({ key, group, state, weight: state === 'done' ? 1 : 0, declarable: false, ...extra });
const profile = (items: unknown[], percent = 40) => ({
  personId: 'fahd', gender: 'm', givenName: 'فهد', nickname: null, kunya: null, birth: null, city: null, citySelection: null, phone: null,
  audiences: { phone: 'verified', city: 'verified' }, audienceOptions: ['verified', 'close', 'self'], mother: null, spouses: [], milkMothers: [], maternalUncles: [],
  completion: { percent, items, next: null, self: { done: 0, total: 3 }, family: { done: 1, total: 10 }, invites: { joined: 0, total: 2 }, done: [], missing: [], relatives: { joined: 1, total: 3 } },
});

type Call = [string, RequestInit | undefined];
function mount(items: unknown[], opts: { mother?: boolean; requests?: unknown[]; percent?: number } = {}) {
  const mother = opts.mother ? { ...node('um', 'لطيفة', 'f', 'أمك'), family: 'الاصطناعي' } : null;
  const focus = {
    me: 'fahd',
    person: { ...node('fahd', 'فهد', 'm', 'أنت', { registered: true }), family: 'الاصطناعي', familyId: 'f1', nasab: [node('fahd', 'فهد', 'm', 'أنت'), node('abd', 'عبدالله', 'm', 'أبوك')], path: [], counts: { sons: 0, daughters: 0, descendants: 0 }, mother, spouses: [] },
    grandfather: null, fatherId: 'abd', fatherGeneration: [node('abd', 'عبدالله', 'm', 'أبوك')], siblings: [], children: [],
  };
  const kin = {
    parents: g([{ ...node('abd', 'عبدالله', 'm', 'أبوك', { registered: true }), half: null }]), spouses: g([]), sons: g([]), daughters: g([]),
    brothers: g([]), sisters: g([]), paternalUncles: g([]), paternalAunts: g([]), maternalUncles: g([]), maternalAunts: g([]),
  };
  const addOpts = { father: null, mother: null, motherlessChildren: [], otherWivesOfFather: [], hidden: 0, spouses: [], existingByCategory: {} };
  const fetch = vi.fn((url: string) => {
    if (url.endsWith('/api/auth/me')) return reply({ signedIn: true, password: { email: 'f@example.test', emailVerified: true }, google: false });
    if (url.endsWith('/api/profile')) return reply(profile(items, opts.percent));
    if (url.endsWith('/api/tree/focus/me')) return reply(focus);
    if (url.endsWith('/api/tree/kin/me') || url.endsWith('/api/tree/kin/fahd')) return reply(kin);
    if (url.endsWith('/add-options')) return reply(addOpts);
    // lead #265: the real route; no alias was added
    if (url.endsWith('/api/governance/requests/mine')) return reply(opts.requests ?? []);
    return reply({});
  });
  vi.stubGlobal('fetch', fetch);
  render(<Root path="/relatives" search="" />);
  return { fetch };
}
const writes = (fetch: ReturnType<typeof vi.fn>) => (fetch.mock.calls as unknown as Call[]).filter(([, init]) => init?.method && init.method !== 'GET');
const entry = (name: RegExp | string) => screen.queryByRole('button', { name }) ?? screen.queryByRole('link', { name });
const req = (id: string, state: string) => ({ id, state, category: 'tree', summary: { kind: 'add_relative' }, at: '2026-12-01T10:00:00Z' });

describe('P4 /relatives (prototype relatives.tsx, p-relatives-*)', () => {
  // Lead, owner ruling 2026-12-13 (batch item 10): the relatives page keeps only the relatives, collapsed. The
  // completion percentage, the «ينقص شجرتك» slots (aunts, khals …) and the separate bulk-add entry left it; the
  // superseded assertions now check they are absent and that the page writes nothing on load.
  it('owner 2026-12-13: no completion percentage, no missing-slot entries, no separate bulk-add entry', async () => {
    const { fetch } = mount([item('mother', 'family', 'missing'), item('paternal_aunts', 'family', 'missing', { count: 0, declarable: true }), item('maternal_uncles', 'family', 'missing', { count: 0, declarable: true })], { percent: 40, mother: true });
    await screen.findByRole('heading', { name: 'أقاربي' });
    expect(screen.queryByText(/٤٠٪/)).toBeNull();
    expect(screen.queryByRole('link', { name: /اكتمال بياناتك/ })).toBeNull();
    expect(screen.queryByRole('heading', { name: 'ينقص شجرتك' })).toBeNull();
    expect(entry('أضف عمة (أخت أبيك)')).toBeNull();
    expect(entry('أضف خالًا (أخا أمك)')).toBeNull();
    expect(entry('أضف عدة أبناء أو إخوة معًا')).toBeNull();
    expect(writes(fetch)).toHaveLength(0);
  });

  it('«عرض طلباتي» links to /requests and carries the pending count in Arabic digits', async () => {
    mount([item('mother', 'family', 'done')], { requests: [req('r1', 'pending'), req('r2', 'pending'), req('r3', 'applied')] });
    await screen.findByRole('heading', { name: 'أقاربي' });
    const link = await screen.findByRole('link', { name: /عرض طلباتي \(٢\)/ });
    expect(link.getAttribute('href')).toBe('/requests');
  });

  // Lead, owner ruling 2026-12-13 (batch item 10): the page shows only the relatives; the requests link appears only
  // while something is pending.
  it('owner 2026-12-13: no «عرض طلباتي» link when nothing is pending', async () => {
    mount([item('mother', 'family', 'done')], { requests: [req('r3', 'applied')] });
    await screen.findByRole('heading', { name: 'أقاربي' });
    expect(screen.queryByRole('link', { name: /عرض طلباتي/ })).toBeNull();
  });
});
