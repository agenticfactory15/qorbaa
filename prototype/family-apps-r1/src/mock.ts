// The prototype's API: every /api request of the real screens is answered here, in memory, with the invented family
// «آل الوادي» (D-057, reused from the film's capture kit). Nothing leaves the browser. Answers follow the scenario.
import { P, FEED, focusMe, GAMES_SUMMARY, CHAMPIONS, IHSAN_HOME } from '../../../marketing/video/capture/cast.mjs';
import { get, note, set } from './store';

const FAM = 'fam';
const ago = (h: number) => new Date(Date.now() - h * 3600_000).toISOString();
const r = (scope: string, approval: string) => ({ scope, approval });
const flexible = { family_name: r('MODERATOR', 'DIRECT'), add_paternal: r('ALL', 'DIRECT'), add_completion: r('ALL', 'DIRECT'), name_paternal: r('ALL', 'DIRECT'), name_completion: r('ALL', 'DIRECT'), facts: r('ALL', 'DIRECT'), status_first: r('ALL', 'DIRECT'), status_sensitive: r('CLOSE', 'TWO_RELATIVES'), relation_change: r('ALL', 'TWO_RELATIVES'), remove: r('ALL', 'TWO_RELATIVES'), merge: r('ALL', 'TWO_RELATIVES'), import: r('MODERATOR', 'DIRECT'), content: r('ALL', 'DIRECT'), direct_help: r('ALL', 'DIRECT') };
const balanced = { ...flexible, add_paternal: r('ALL', 'TWO_RELATIVES'), add_completion: r('CLOSE', 'DIRECT'), content: r('ALL', 'MODERATOR_APPROVAL'), direct_help: r('ALL', 'MODERATOR_APPROVAL') };
const conservative = { ...balanced, add_paternal: r('CLOSE', 'MODERATOR_APPROVAL') };
const page = () => ({ id: FAM, kind: 'family', name: 'الوادي', generations: 7, founder: { personId: 'sulaiman', name: 'سليمان' },
  stats: { total: 148, alive: 103, deceased: 45, men: 79, women: 69, registered: 37, cities: [{ city: 'الرياض', n: 41 }, { city: 'القصيم', n: 22 }] },
  about: { body: 'عائلة الوادي من قبيلة المثال، يجمعها الجد سليمان بن حمد. سكنت القصيم ثم انتشر أبناؤها في الرياض والمنطقة الشرقية.', updatedAt: ago(200), author: 'عبدالرحمن' },
  parent: { id: 'tribe', kind: 'tribe', name: 'قبيلة المثال' }, subgroups: [], canSetTribe: false });
const preview = { id: 'imp', state: 'committed', fileName: 'الوادي.ged', version: '5.5.1', encoding: 'UTF-8', needsConfirmation: false, encodingConfirmed: true, sample: [],
  counts: { individuals: 148, families: 52, men: 79, women: 69, unknownSex: 0, alive: 103, deceased: 45, parentLinks: 140, maternalLinks: 96, spouseLinks: 52, generations: 7 },
  notImported: {}, issues: [], blocking: false, inFileDuplicates: [], candidates: [], people: [], anchorXref: '@I1@', anchorPersonId: 'me',
  result: { persons: 146, relations: 238, pendingLinks: 0, skipped: 0, matched: 0 } };
const share = () => { const c = get().live; return { suggestedSlug: c.slug, invite: { slug: c.slug, link: `https://${c.slug}.qorbaa.com/f/${c.slug}`, text: `${c.invite}: https://${c.slug}.qorbaa.com/f/${c.slug}` }, canEdit: true, about: null, publishedAbout: false, aboutUpToDate: false }; };
const inviteView = () => {
  const s = get();
  return { kind: 'personal', state: s.inviteState === 'open' ? 'open' : s.inviteState, inviteeName: 'فيصل', inviterName: 'عبدالرحمن', givenName: 'فيصل', familyName: 'الوادي', attemptsLeft: 3 };
};
const members = [{ personId: 'turki', name: 'تركي', father: 'عبدالرحمن', title: 'أخوك', degree: 2, invitedBefore: false }, { personId: 'khalid', name: 'خالد', father: 'سليمان', title: 'عمك', degree: 3, invitedBefore: true }, { personId: 'majid', name: 'ماجد', father: 'سعد', title: 'ابن عمك', degree: 4, invitedBefore: false }];

type Handler = (body: Record<string, unknown>, q: URLSearchParams) => unknown;
const routes: Record<string, Handler> = {
  // The real frame asks for the session once per page load and keeps the answer; the join and invite flows never ask it,
  // so the prototype always answers with a member and the flows decide what is shown.
  'GET /api/auth/me': () => ({ signedIn: get().signedIn, password: null, google: true }),
  'GET /api/auth/methods': () => ({ google: true, password: true, mail: true }),
  'GET /api/inbox': () => ({ items: get().announcements.map((a, i) => ({ id: `a${i}`, kind: 'announcement', text: a.text, href: '/inbox', createdAt: a.at, read: false })), unread: get().announcements.length }),
  'GET /api/threads/unread': () => ({ unread: 0 }),
  'GET /api/profile': () => ({ completion: { percent: 60, done: [], missing: [], relatives: { joined: 3, total: 9 } } }),
  'GET /api/push/config': () => ({ enabled: false, publicKey: null }),
  'GET /api/public/stats': () => ({ people: 23814 }),
  'GET /api/join/status': () => ({ state: 'none' }),
  'GET /api/join/families': (_b, q) => (/الوادي|وادي/.test(String(q.get('name'))) && get().journey !== 'A' ? [{ name: 'الوادي', tribe: 'قبيلة المثال', trees: 1 }] : []),
  'GET /api/join/tribes': () => ['قبيلة المثال'],
  'POST /api/join/start': () => { set({ signedIn: true }); note('أُنشئت العائلة والحساب، وصار المؤسس مشرفًا (محاكاة الخادم)'); return { ok: true }; },
  'GET /api/join/link/family:alwadi': () => ({ family: 'الوادي', count: 148, overview: { tribe: 'قبيلة المثال', about: page().about.body, stats: { total: 148, men: 79, women: 69, alive: 103, deceased: 45, registered: 37 } } }),
  'POST /api/join/match': () => ({ match: 'one' }),
  'POST /api/join/claim': () => ({ state: 'question', token: 't', attempt: 1, question: 1, total: 2, prompt: 'ما اسم جدك لأبيك؟' }),
  'POST /api/join/answer': () => { set({ signedIn: true }); return { state: 'verified' }; },
  'GET /api/invites/inv-faisal': () => inviteView(),
  'POST /api/invites/inv-faisal/verify': b => { const ok = String(b.fatherName ?? '').includes('عبدالرحمن'); if (ok) set({ signedIn: true }); return { ...inviteView(), verified: ok, attemptsLeft: ok ? 3 : 2 }; },
  'POST /api/invites/inv-faisal/not-me': () => ({ ...inviteView(), state: 'not_me' }),
  'GET /api/imports/imp': () => preview,
  'GET /api/family/share': () => share(),
  'GET /api/tree/focus/me': () => ({ ...focusMe, person: { ...focusMe.person, family: 'الوادي', familyId: FAM, tribe: { id: 'tribe', name: 'قبيلة المثال' } }, canImport: true }),
  'GET /api/tree/recent': () => [],
  [`GET /api/groups/${FAM}`]: () => page(),
  [`GET /api/governance/families/${FAM}`]: () => ({ family: FAM, name: 'الوادي', mode: 'flexible', modeLabel: 'مرنة', version: 0, rules: flexible, canEdit: get().member === 'admin' || get().member === 'founder', templates: { flexible, balanced, conservative } }),
  'GET /api/help/tree-photo': () => [],
  'GET /api/persons/invitable': () => members,
  'POST /api/persons/invite': b => (b.personIds as string[]).map(id => { const m = members.find(x => x.personId === id)!; return { personId: id, name: m.name, link: `https://${get().live.slug}.qorbaa.com/i/inv-${id}`, text: `${m.name}، ${get().live.invite}. هذا رابطك الخاص: https://${get().live.slug}.qorbaa.com/i/inv-${id}` }; }),
  'GET /api/feed': () => FEED, 'GET /api/feed/scopes': () => ['all', 'close', 'family'], 'GET /api/timeline/shares': () => [],
  'GET /api/games': () => GAMES_SUMMARY, 'GET /api/games/champions': () => CHAMPIONS,
  'GET /api/tree/branch/me': () => branch(),
  'GET /api/persons/me/bio': () => ({ can: true, own: true, bio: null }),
  'GET /api/ihsan': () => IHSAN_HOME(2700), 'GET /api/ihsan/direct': () => [], 'GET /api/needs': () => [], 'GET /api/threads': () => [],
};

// The drawn tree: Sulaiman's sons and grandsons (the invented family, as in the tree view).
function branch() {
  const node = (x: Record<string, unknown>, parent: string | null, depth: number) => ({ ...x, parent, depth });
  const nodes = [
    node(P.grandfather, null, 0),
    ...[P.uncle1, P.father, P.uncle2, P.aunt].map(x => node(x, 'sulaiman', 1)),
    ...[P.brother, P.me, P.sister].map(x => node(x, 'abdulrahman', 2)),
    ...[P.son, P.daughter].map(x => node(x, 'me', 3)),
  ];
  return { focus: 'me', me: 'me', top: 'sulaiman', nodes, collapsed: {}, canUp: false };
}

const real = window.fetch.bind(window);
export function installMock() {
  window.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url, location.href);
    if (!url.pathname.startsWith('/api/')) return real(input as RequestInfo, init);
    await new Promise(res => setTimeout(res, 120)); // a little latency, so busy states show
    if (get().offline) throw new TypeError('offline');
    const method = (init?.method ?? 'GET').toUpperCase();
    const h = routes[`${method} ${decodeURIComponent(url.pathname)}`];
    let body: Record<string, unknown> = {};
    try { body = init?.body ? JSON.parse(String(init.body)) : {}; } catch { /* raw upload */ }
    if (!h) console.warn('mock: no route', method, url.pathname);
    if (!h) return new Response(JSON.stringify({ error: 'not_found' }), { status: 404, headers: { 'content-type': 'application/json' } });
    const out = h(body, url.searchParams);
    if (out === null) return new Response('null', { status: 401, headers: { 'content-type': 'application/json' } });
    return new Response(JSON.stringify(out), { status: 200, headers: { 'content-type': 'application/json' } });
  };
}
