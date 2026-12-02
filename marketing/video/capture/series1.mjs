// Episode 1 of «تعرّف على قربى»: real screens of the web app (apps/web/dist), every /api call answered by the invented
// family «آل الوادي» (D-057). Phone size, RTL. Usage: node capture/series1.mjs [name ...]
import { createRequire } from 'node:module';
import { mkdir, readFile } from 'node:fs/promises';
import { extname, join } from 'node:path';
const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_PATH ?? 'playwright');

const DIST = new URL('../../../apps/web/dist/', import.meta.url).pathname;
const OUT = new URL('../public/series/ep1/', import.meta.url).pathname;
const ORIGIN = 'https://qorbaa.com';
const TYPES = { '.js': 'text/javascript', '.css': 'text/css', '.html': 'text/html', '.svg': 'image/svg+xml', '.png': 'image/png', '.woff2': 'font/woff2', '.json': 'application/json', '.webmanifest': 'application/manifest+json' };
const FAM = 'f0000000-0000-4000-8000-0000000000aa';
const IMP = 'f0000000-0000-4000-8000-0000000000bb';
const ago = h => new Date(Date.now() - h * 3600_000).toISOString();

const frame = {
  'GET /api/auth/me': { signedIn: true, password: { email: 'demo@example.com', emailVerified: true }, google: false },
  'GET /api/inbox': { items: [], unread: 0 },
  'GET /api/threads/unread': { unread: 0 },
  'GET /api/profile': { completion: { percent: 92, done: [], missing: [], relatives: { joined: 0, total: 0 } } },
  'GET /api/push/config': { enabled: false, publicKey: null },
  'GET /api/join/status': { state: 'none' },
  'GET /api/auth/methods': { google: true, password: true, mail: true },
};
const r = (scope, approval) => ({ scope, approval });
const flexible = { family_name: r('MODERATOR', 'DIRECT'), add_paternal: r('ALL', 'DIRECT'), add_completion: r('ALL', 'DIRECT'), name_paternal: r('ALL', 'DIRECT'), name_completion: r('ALL', 'DIRECT'), facts: r('ALL', 'DIRECT'), status_first: r('ALL', 'DIRECT'), status_sensitive: r('CLOSE', 'TWO_RELATIVES'), relation_change: r('ALL', 'TWO_RELATIVES'), remove: r('ALL', 'TWO_RELATIVES'), merge: r('ALL', 'TWO_RELATIVES'), import: r('MODERATOR', 'DIRECT'), content: r('ALL', 'DIRECT'), direct_help: r('ALL', 'DIRECT') };
const balanced = { ...flexible, add_paternal: r('ALL', 'TWO_RELATIVES'), add_completion: r('CLOSE', 'DIRECT'), name_paternal: r('ALL', 'TWO_RELATIVES'), name_completion: r('CLOSE', 'DIRECT'), facts: r('CLOSE', 'DIRECT'), status_first: r('CLOSE', 'DIRECT'), relation_change: r('CLOSE', 'TWO_RELATIVES'), remove: r('CLOSE', 'TWO_RELATIVES'), merge: r('CLOSE', 'TWO_RELATIVES'), content: r('ALL', 'MODERATOR_APPROVAL'), direct_help: r('ALL', 'MODERATOR_APPROVAL') };
const conservative = { ...balanced, add_paternal: r('CLOSE', 'MODERATOR_APPROVAL') };
const SETTINGS = { family: FAM, name: 'الوادي', mode: 'balanced', modeLabel: 'متوازنة', version: 2, rules: balanced, canEdit: true, templates: { flexible, balanced, conservative } };
const PAGE = { id: FAM, kind: 'family', name: 'الوادي', generations: 7, founder: { personId: 'sulaiman', name: 'سليمان' },
  stats: { total: 148, alive: 103, deceased: 45, men: 79, women: 69, registered: 37, cities: [{ city: 'الرياض', n: 41 }, { city: 'القصيم', n: 22 }] },
  about: { body: 'عائلة الوادي من قبيلة المثال، يجمعها الجد سليمان بن حمد. سكنت القصيم ثم انتشر أبناؤها في الرياض والمنطقة الشرقية، وعُرفت بالتجارة وصلة الرحم.', updatedAt: ago(200), author: 'عبدالرحمن' },
  parent: { id: 'tribe', kind: 'tribe', name: 'قبيلة المثال' }, subgroups: [{ id: 'b1', kind: 'branch', name: 'فرع خالد' }, { id: 'b2', kind: 'branch', name: 'فرع عبدالرحمن' }], canSetTribe: false };
const change = (id, label, person, actor, diff, h) => ({ id, kind: 'person.facts', label, at: ago(h), state: 'applied', person: { personId: person[0], name: person[1] }, actor: { personId: actor[0], name: actor[1] },
  kinship: null, details: { diff, reason: null, revertedAt: null } });
const LOG = { familyId: FAM, next: null, items: [
  change('c1', 'إضافة ابن', ['sulaiman2', 'سليمان بن فيصل الوادي'], ['me', 'فيصل'], [], 1),
  change('c2', 'تعديل بيانات شخص', ['hamad', 'حمد بن راشد الوادي'], ['khalid', 'خالد'], [{ field: 'الوفاة', before: '—', after: '١٣٩٨ هـ' }], 5),
  change('c3', 'إضافة ذكرى', ['sulaiman', 'سليمان بن حمد الوادي'], ['turki', 'تركي'], [], 9),
  change('c4', 'إضافة بنت', ['jawaher', 'جواهر بنت فيصل الوادي'], ['me', 'فيصل'], [], 26),
] };
const APPROVALS = [
  { id: 'q1', category: 'add_paternal', approval: 'TWO_RELATIVES', summary: { action: 'add', relation: 'son', name: 'عبدالعزيز', to: 'تركي بن عبدالرحمن' }, at: ago(2), author: 'تركي', mine: null, progress: { yes: 1, need: 2, escalated: false } },
  { id: 'q2', category: 'content', approval: 'MODERATOR_APPROVAL', summary: { action: 'post', excerpt: 'نهنئكم بتخرج عبدالعزيز من كلية الطب' }, at: ago(3), author: 'خالد', mine: null, progress: { yes: 0, need: 1, escalated: false } },
];
const PREVIEW = { id: IMP, state: 'committed', fileName: 'الوادي.ged', version: '5.5.1', encoding: 'UTF-8', needsConfirmation: false, encodingConfirmed: true, sample: [],
  counts: { individuals: 148, families: 52, men: 79, women: 69, unknownSex: 0, alive: 103, deceased: 45, parentLinks: 140, maternalLinks: 96, spouseLinks: 52, generations: 7 },
  notImported: {}, issues: [], blocking: false, inFileDuplicates: [], candidates: [], people: [], anchorXref: '@I1@', anchorPersonId: 'me',
  result: { persons: 146, relations: 238, pendingLinks: 0, skipped: 0, matched: 0 } };
const INVITE = { suggestedSlug: 'alwadi', invite: { slug: 'alwadi', link: 'https://qorbaa.com/f/alwadi', text: 'ندعوك للانضمام إلى عائلة الوادي في قُربى، لتجد مكانك في شجرتها وتتابع أخبار أقاربك: https://qorbaa.com/f/alwadi' },
  canEdit: true, about: null, publishedAbout: false, aboutUpToDate: false };

const typeInto = async (page, label, text) => { const f = page.getByLabel(label); await f.click(); await f.pressSequentially(text, { delay: 60 }); };
export const SHOTS = {
  joinFamily: { path: '/join', act: async p => { await typeInto(p, /^اسم العائلة/, 'الوادي'); } },
  joinTribe: { path: '/join', api: { 'GET /api/join/families': [], 'GET /api/join/tribes': [] }, act: async p => {
    await typeInto(p, /^اسم العائلة/, 'الوادي'); await p.getByRole('button', { name: 'التالي' }).click(); await p.waitForTimeout(500);
    await p.getByRole('button', { name: /إنشاء عائلة جديدة|إدخال بيانات العائلة/ }).click(); await p.waitForTimeout(300);
    await typeInto(p, 'اسم القبيلة', 'المثال'); } },
  founderStart: { path: '/join', api: { 'GET /api/join/families': [], 'GET /api/join/tribes': [], 'POST /api/join/start': { ok: true } }, act: async p => {
    await typeInto(p, /^اسم العائلة/, 'الوادي'); await p.getByRole('button', { name: 'التالي' }).click(); await p.waitForTimeout(400);
    await p.getByRole('button', { name: /إنشاء عائلة جديدة|إدخال بيانات العائلة/ }).click(); await p.waitForTimeout(300);
    await typeInto(p, 'اسم القبيلة', 'المثال'); await p.getByRole('button', { name: 'التالي' }).click(); await p.waitForTimeout(300);
    await typeInto(p, /^اسمك الأول/, 'عبدالرحمن'); await typeInto(p, /^اسم أبيك/, 'سليمان');
    await p.getByRole('button', { name: 'تابع إنشاء العائلة' }).click(); await p.waitForTimeout(300);
    await p.getByLabel('ذكر').check(); await p.getByRole('button', { name: 'ابدأ شجرتي' }).click(); await p.waitForTimeout(800); } },
  founderSource: { path: '/join', api: { 'GET /api/join/families': [], 'GET /api/join/tribes': [], 'POST /api/join/start': { ok: true } }, act: async p => {
    await SHOTS.founderStart.act(p); await p.getByRole('button', { name: 'أضف أفراد العائلة' }).click(); await p.waitForTimeout(500); } },
  treePhoto: { path: '/help/tree-photo', api: { 'GET /api/help/tree-photo': [{ id: 'h1', note: 'شجرة الجد سليمان، مصوّرة من لوحة قديمة', state: 'in_progress', answer: null, createdAt: ago(20), image: true }] } },
  importDone: { path: `/import/${IMP}`, api: { [`GET /api/imports/${IMP}`]: PREVIEW, 'GET /api/family/share': INVITE } },
  familyPage: { path: `/family/${FAM}`, api: { [`GET /api/groups/${FAM}`]: PAGE, [`GET /api/groups/${FAM}/events`]: [], [`GET /api/groups/${FAM}/chat`]: { links: [] } } },
  settings: { path: `/family-settings?family=${FAM}`, api: { [`GET /api/governance/families/${FAM}`]: SETTINGS } },
  approvals: { path: '/approvals', api: { 'GET /api/governance/requests/approvals': APPROVALS } },
  changes: { path: `/tree/changes?family=${FAM}`, api: { 'GET /api/changes/family': LOG } },
  ready: { path: '/family-setup', api: { 'GET /api/tree/focus/me': { person: { id: 'abdulrahman', familyId: FAM } }, [`GET /api/groups/${FAM}`]: PAGE,
    'GET /api/family/share': INVITE, [`GET /api/governance/families/${FAM}`]: SETTINGS } },
};

async function run(names) {
  await mkdir(OUT, { recursive: true });
  const browser = await chromium.launch({ args: ['--lang=ar'] });
  for (const name of names) {
    const shot = SHOTS[name];
    const ctx = await browser.newContext({ viewport: { width: 390, height: 796 }, deviceScaleFactor: 3, locale: 'ar-SA' });
    await ctx.addInitScript(() => { localStorage.setItem('qurba.signed', '1'); localStorage.setItem('qurba.tour', 'done'); localStorage.setItem('qurba.install.later', String(Date.now() + 9e9)); });
    const page = await ctx.newPage();
    const misses = new Set();
    await page.route('**/*', async route => {
      const url = new URL(route.request().url());
      if (url.origin !== ORIGIN) return route.abort();
      if (url.pathname.startsWith('/api/')) {
        const key = `${route.request().method()} ${url.pathname}`;
        const api = shot.api ?? {};
        const body = api[key + url.search] ?? api[key] ?? frame[key];
        if (body === undefined) { misses.add(key + url.search); return route.fulfill({ status: 404, contentType: 'application/json', body: '{"error":"not_found"}' }); }
        return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });
      }
      let file = join(DIST, url.pathname);
      if (!extname(url.pathname)) file = join(DIST, 'index.html');
      try { return route.fulfill({ status: 200, contentType: TYPES[extname(file)] ?? 'application/octet-stream', body: await readFile(file) }); }
      catch { return route.fulfill({ status: 200, contentType: 'text/html', body: await readFile(join(DIST, 'index.html')) }); }
    });
    await page.goto(ORIGIN + shot.path);
    await page.waitForTimeout(1300);
    try { if (shot.act) await shot.act(page); } catch (e) { console.log(name, 'act failed:', e.message.split('\n')[0]); }
    await page.waitForTimeout(400);
    await page.screenshot({ path: join(OUT, `${name}.png`), fullPage: !!shot.full });
    console.log(name, 'missing:', [...misses].join(' , ') || 'none');
    await ctx.close();
  }
  await browser.close();
}
run(process.argv.slice(2).length ? process.argv.slice(2) : Object.keys(SHOTS));
