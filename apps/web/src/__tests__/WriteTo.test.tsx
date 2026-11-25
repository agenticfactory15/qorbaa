import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Root } from '../Root';

// «راسله» / «راسليها» (owner, 2026-11-25): a named conversation from the tree card, the «انضمّ» notice («رحّب به»),
// a post's ⋯ menu, the games result and a gathering's organiser. Each shows only when the server's `canMessage` says so;
// who may write to whom is decided and tested on the server (services/api/test/write-to.test.ts). Synthetic people only.
const reply = (body: unknown, status = 200) => Promise.resolve(new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } }));
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });
const ID = '11111111-2222-3333-4444-555555555555', T = 'eeeeeeee-eeee-eeee-eeee-eeeeeeeeeeee', C = '22222222-2222-2222-2222-222222222222';
beforeEach(() => { Object.defineProperty(window, 'innerWidth', { configurable: true, value: 390 }); });

const n = (id: string, name: string, gender: 'm' | 'f', title: string | null, extra = {}) => ({ id, name, gender, alive: true, registered: true, saved: true, title, ...extra });
const card = (canMessage?: boolean, gender: 'm' | 'f' = 'm') => ({
  me: 'me', person: { ...n(ID, 'سعد', gender, 'عمك'), family: 'المثال', familyId: null, tribe: null, alone: false, nasab: [n(ID, 'سعد', gender, 'عمك')], commonAncestor: null, path: [],
    counts: { sons: 0, daughters: 0, descendants: 0 }, mother: null, milkMothers: [], spouses: [], ...(canMessage === undefined ? {} : { canMessage }) },
  grandfather: null, fatherId: null, fatherGeneration: [], siblings: [n(ID, 'سعد', gender, 'عمك')], children: [],
});

describe('«راسله» entry points', () => {
  it('the person card: shown only when the server allows it; opens the named conversation', async () => {
    const assign = vi.fn(); vi.stubGlobal('location', { ...window.location, assign });
    const fetch = vi.fn((url: string, init?: RequestInit) => url.includes('/api/threads') && init?.method === 'POST' ? reply({ id: T }) : url.includes('/tree/focus/') ? reply(card(true)) : reply({}));
    vi.stubGlobal('fetch', fetch);
    render(<Root path={`/tree/${ID}`} search="" />);
    fireEvent.click(await screen.findByRole('button', { name: 'راسله' }));
    await waitFor(() => expect(assign).toHaveBeenCalledWith(`/messages/${T}`));
    expect(JSON.parse(String((fetch.mock.calls.find(c => (c[1] as RequestInit | undefined)?.method === 'POST')![1] as RequestInit).body))).toEqual({ context: 'kin', personId: ID, named: true });
  });
  it('the person card: a woman gets «راسليها»; nothing when the server did not allow it', async () => {
    vi.stubGlobal('fetch', vi.fn((url: string) => url.includes('/tree/focus/') ? reply(card(true, 'f')) : reply({})));
    render(<Root path={`/tree/${ID}`} search="" />);
    expect(await screen.findByRole('button', { name: 'راسليها' })).toBeTruthy();
    cleanup();
    vi.stubGlobal('fetch', vi.fn((url: string) => url.includes('/tree/focus/') ? reply(card(false)) : reply({})));
    render(<Root path={`/tree/${ID}`} search="" />);
    await screen.findByRole('heading', { name: 'سعد' });
    expect(screen.queryByRole('button', { name: /راسل/ })).toBeNull();
    cleanup();
    vi.stubGlobal('fetch', vi.fn((url: string) => url.includes('/tree/focus/') ? reply(card()) : reply({}))); // an older server: nothing guessed on the client
    render(<Root path={`/tree/${ID}`} search="" />);
    await screen.findByRole('heading', { name: 'سعد' });
    expect(screen.queryByRole('button', { name: /راسل/ })).toBeNull();
  });

  const notice = (welcome?: object) => ({ items: [{ id: 'i1', kind: 'invitee_joined', text: 'انضم ابن عمك فهد بدعوتك. شكرًا لك على الصلة.', href: '/tree', createdAt: new Date().toISOString(), read: false, ...(welcome ? { welcome } : {}) }], unread: 1 });
  it('the «joined» notice: «رحّب به» opens the conversation with an editable draft that is not sent', async () => {
    const assign = vi.fn(); vi.stubGlobal('location', { ...window.location, assign });
    const fetch = vi.fn((url: string, init?: RequestInit) => url.includes('/api/threads') && init?.method === 'POST' ? reply({ id: T }) : url.endsWith('/api/inbox') ? reply(notice({ personId: ID, name: 'فهد', gender: 'm' })) : reply({}));
    vi.stubGlobal('fetch', fetch);
    render(<Root path="/inbox" search="" />);
    fireEvent.click(await screen.findByRole('button', { name: 'رحّب به' }));
    await waitFor(() => expect(assign).toHaveBeenCalledWith(`/messages/${T}?draft=${encodeURIComponent('حيّاك الله في قُربى يا فهد')}`));
    expect(fetch.mock.calls.some(c => String(c[0]).includes('/messages') && (c[1] as RequestInit | undefined)?.method === 'POST')).toBe(false); // nothing sent
  });
  it('the «joined» notice: «رحّبي بها» for a woman; no button without the server\'s welcome', async () => {
    vi.stubGlobal('fetch', vi.fn((url: string) => url.endsWith('/api/inbox') ? reply(notice({ personId: ID, name: 'ريم', gender: 'f' })) : reply({})));
    render(<Root path="/inbox" search="" />);
    expect(await screen.findByRole('button', { name: 'رحّبي بها' })).toBeTruthy();
    cleanup();
    vi.stubGlobal('fetch', vi.fn((url: string) => url.endsWith('/api/inbox') ? reply(notice()) : reply({})));
    render(<Root path="/inbox" search="" />);
    await screen.findByText(/انضم ابن عمك فهد/);
    expect(screen.queryByRole('button', { name: /رحّب/ })).toBeNull();
  });
  it('the conversation page puts the draft in the box and sends nothing', async () => {
    const fetch = vi.fn(() => reply({ id: T, context: 'kin', contextId: null, title: '', with: 'فهد', withNamed: true, personId: ID, meNamed: true, messages: [] }));
    vi.stubGlobal('fetch', fetch);
    vi.stubGlobal('location', { ...window.location, search: `?draft=${encodeURIComponent('حيّاك الله في قُربى يا فهد')}` });
    render(<Root path={`/messages/${T}`} search="" />);
    expect(((await screen.findByRole('textbox', { name: 'رسالتك' })) as HTMLInputElement).value).toBe('حيّاك الله في قُربى يا فهد');
    expect(fetch.mock.calls.some(c => ((c as unknown[])[1] as RequestInit | undefined)?.method === 'POST')).toBe(false); // nothing is sent
  });

  const feedPost = (canMessage?: boolean) => ({ id: '99999999-9999-9999-9999-999999999999', kind: 'occasion', subtype: null, body: 'عشاء العائلة', author: { personId: ID, name: 'فهد', title: 'أخوك', gender: 'm', ...(canMessage === undefined ? {} : { canMessage }) }, about: null,
    occurs: null, place: null, audience: 'verified', state: 'published', createdAt: '2026-11-12T10:00:00Z', likes: 0, liked: false, saved: false, comments: 0, mine: false });
  it('a post\'s ⋯ menu: «راسله» for the author only when the server allows it', async () => {
    vi.stubGlobal('fetch', vi.fn((url: string) => url.includes('/api/feed') ? reply([feedPost(true)]) : reply({ items: [], unread: 0 })));
    render(<Root path="/" search="" />);
    fireEvent.click(await screen.findByRole('button', { name: 'خيارات الخبر' }));
    expect(screen.getByRole('menuitem', { name: 'راسله' })).toBeTruthy();
    cleanup();
    vi.stubGlobal('fetch', vi.fn((url: string) => url.includes('/api/feed') ? reply([feedPost(false)]) : reply({ items: [], unread: 0 })));
    render(<Root path="/" search="" />);
    fireEvent.click(await screen.findByRole('button', { name: 'خيارات الخبر' }));
    expect(screen.queryByRole('menuitem', { name: 'راسله' })).toBeNull();
    expect(screen.getByRole('button', { name: 'إبلاغ' })).toBeTruthy();
  });

  const challenge = (extra = {}) => ({ id: 'c1', game: 'rotate', dir: 'out', other: { personId: ID, name: 'سعد', title: 'عمك' }, myScore: 600, theirScore: 900, state: 'done', viaWhatsApp: false, seed: 3, canCall: true, ...extra });
  it('the games result: «راسله» next to «اتصل به» when allowed, absent when not', async () => {
    vi.stubGlobal('fetch', vi.fn(() => reply(challenge({ canMessage: true, otherGender: 'm' }))));
    render(<Root path={`/games/challenge/${C}`} search="" />);
    expect(await screen.findByRole('link', { name: 'اتصل به' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'راسله' })).toBeTruthy();
    cleanup();
    vi.stubGlobal('fetch', vi.fn(() => reply(challenge({ canMessage: false }))));
    render(<Root path={`/games/challenge/${C}`} search="" />);
    await screen.findByRole('link', { name: 'اتصل به' });
    expect(screen.queryByRole('button', { name: /راسل/ })).toBeNull();
  });

  const G = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';
  const gathering = (organizer: object, over = {}) => ({ id: G, kindName: 'رياضة', title: 'مباراة الأقارب', idea: null, state: 'idea', mine: false, hideOrganizer: false, organizer,
    target: { ancestor: 'إبراهيم', city: null, gender: 'm', minors: false, invited: 3 }, when: null, cancelReason: null, attended: null, questions: [], responses: 0, help: 0, helpers: [],
    coming: { yes: 0, maybe: 0, no: 0 }, me: null, share: null, ...over });
  it('a gathering: «راسله» for a named organiser when allowed; never when he hid his name or the server refuses', async () => {
    vi.stubGlobal('fetch', vi.fn(() => reply(gathering({ name: 'خالد', title: 'عمك', personId: ID, gender: 'm', canMessage: true }))));
    render(<Root path={`/gatherings/${G}`} search="" />);
    expect(await screen.findByRole('button', { name: 'راسله' })).toBeTruthy();
    cleanup();
    vi.stubGlobal('fetch', vi.fn(() => reply(gathering({ name: 'خالد', title: 'عمك', personId: ID, gender: 'm', canMessage: false }))));
    render(<Root path={`/gatherings/${G}`} search="" />);
    await screen.findByText('مباراة الأقارب');
    expect(screen.queryByRole('button', { name: 'راسله' })).toBeNull();
    cleanup();
    vi.stubGlobal('fetch', vi.fn(() => reply(gathering({ name: 'أحد أقاربك', title: null }, { hideOrganizer: true }))));
    render(<Root path={`/gatherings/${G}`} search="" />);
    await screen.findByText('مباراة الأقارب');
    expect(screen.queryByRole('button', { name: 'راسله' })).toBeNull();
  });
});
