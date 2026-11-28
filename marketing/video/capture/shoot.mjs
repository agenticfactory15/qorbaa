// Renders real screens of the قُربى web app (apps/web/dist) in Chromium with every /api call
// answered by invented data, and saves phone-size screenshots for the film.
// Usage: node capture/shoot.mjs <name> [<name> ...]   (names from SHOTS below)
import { createRequire } from 'node:module';
const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_PATH ?? 'playwright');
import { readFile } from 'node:fs/promises';
import { extname, join } from 'node:path';
import { printTree, focusMe, focusMajid, FEED, ID, GAMES_SUMMARY, CHAMPIONS, CHALLENGE, GATHERING, GATHERING_CONFIRMED, IHSAN_HOME, CASE, BILL } from './cast.mjs';

const DIST = new URL('../../../apps/web/dist/', import.meta.url).pathname;
const OUT = new URL('../public/screens/', import.meta.url).pathname;
const ORIGIN = 'https://qorbaa.com';
const TYPES = { '.js': 'text/javascript', '.css': 'text/css', '.html': 'text/html', '.svg': 'image/svg+xml', '.png': 'image/png', '.woff2': 'font/woff2', '.json': 'application/json', '.webmanifest': 'application/manifest+json' };

const frame = {
  'GET /api/auth/me': { signedIn: true, password: { email: 'demo@example.com', emailVerified: true }, google: false },
  'GET /api/inbox': { items: [], unread: 2 },
  'GET /api/threads/unread': { unread: 1 },
  'GET /api/profile': { completion: { percent: 86, done: [], missing: [], relatives: { joined: 0, total: 0 } } },
  'GET /api/push/config': { enabled: false, publicKey: null },
};

const games = { 'GET /api/games': GAMES_SUMMARY, 'GET /api/games/champions': CHAMPIONS };
const ihsan = raised => ({ 'GET /api/ihsan': IHSAN_HOME(raised), 'GET /api/ihsan/direct': [], 'GET /api/needs': [], 'GET /api/threads': [] });
const caseShot = (raised, donors) => ({ path: `/ihsan/case/${ID.fundCase}`, api: { ...ihsan(raised), [`GET /api/ihsan/cases/${ID.fundCase}`]: CASE(raised, donors), [`GET /api/ihsan/cases/${ID.fundCase}/messages`]: [] } });

export const SHOTS = {
  printNow: { wide: true, path: '/tree/print?root=r', api: { 'GET /api/tree/print/r': printTree() }, act: async page => { await page.waitForTimeout(1500); } },
  tree: { path: '/tree', api: { 'GET /api/tree/focus/me': focusMe, 'GET /api/tree/recent': [] } },
  feed2: { path: '/', api: { 'GET /api/feed?tab=all&scope=all': FEED, 'GET /api/feed/scopes': ['all', 'close', 'family'], 'GET /api/timeline/shares': [] },
    act: async page => { await page.mouse.move(195, 400); await page.mouse.wheel(0, 640); await page.waitForTimeout(600); } },
  teams: { path: '/games', api: games, act: async page => { await page.getByRole('tab', { name: 'الأبطال' }).click(); await page.waitForTimeout(500); await page.mouse.move(195, 400); await page.mouse.wheel(0, 560); await page.waitForTimeout(600); } },
  feed: { path: '/', api: { 'GET /api/feed?tab=all&scope=all': FEED, 'GET /api/feed/scopes': ['all', 'close', 'family'], 'GET /api/timeline/shares': [] } },
  cousin: { path: `/tree/${ID.majid}`, api: { [`GET /api/tree/focus/${ID.majid}`]: focusMajid, 'GET /api/tree/recent': [] } },
  kinship: { path: `/tree/${ID.majid}`, api: { [`GET /api/tree/focus/${ID.majid}`]: focusMajid, 'GET /api/tree/recent': [] },
    act: async page => { await page.locator('.kin-box').first().click(); await page.waitForTimeout(700); } },
  games: { path: '/games', api: games },
  play: { path: '/games/matrix/play?mode=play', api: games, act: async page => { await page.waitForTimeout(1200); } },
  challenge: { path: `/games/challenge/${ID.challenge}`, api: { ...games, [`GET /api/games/challenges/${ID.challenge}`]: CHALLENGE } },
  champions: { path: '/games', api: games, act: async page => { await page.getByRole('tab', { name: 'الأبطال' }).click(); await page.waitForTimeout(700); } },
  gathering: { path: `/gatherings/${ID.gathering}`, api: { [`GET /api/gatherings/${ID.gathering}`]: GATHERING } },
  gatheringOk: { path: `/gatherings/${ID.gathering}`, api: { [`GET /api/gatherings/${ID.gathering}`]: GATHERING_CONFIRMED } },
  case0: caseShot(0, []),
  case1: caseShot(1200, []),
  case2: caseShot(2700, ['تركي']),
  case3: caseShot(4100, ['تركي', 'حصة']),
  case4: caseShot(5000, ['تركي', 'حصة', 'ماجد']),
  ihsan: { path: '/ihsan', api: ihsan(2700) },
  bill: { path: '/ihsan', api: { ...ihsan(5000), 'GET /api/ihsan/direct': BILL('confirmed', 860) } },
};

async function run(names) {
  const browser = await chromium.launch();
  for (const name of names) {
    const shot = SHOTS[name];
    const ctx = await browser.newContext({ viewport: shot.wide ? { width: 1200, height: 1500 } : { width: 390, height: 796 }, deviceScaleFactor: shot.wide ? 1 : 3, locale: 'ar-SA', serviceWorkers: 'block' });
    await ctx.addInitScript(() => {
      localStorage.setItem('qurba.signed', '1');
      localStorage.setItem('qurba.tour', 'done');
      localStorage.setItem('qurba.install.later', String(Date.now() + 9e9));
      for (const [k, v] of Object.entries(window.__seed ?? {})) localStorage.setItem(k, v);
    });
    const page = await ctx.newPage();
    const misses = new Set();
    await page.route('**/*', async route => {
      const url = new URL(route.request().url());
      if (url.origin !== ORIGIN) return route.abort();
      if (url.pathname.startsWith('/api/')) {
        const key = `${route.request().method()} ${url.pathname}`;
        const keyQ = `${key}${url.search}`;
        const body = shot.api[keyQ] ?? shot.api[key] ?? frame[key];
        if (body === undefined) { misses.add(keyQ); return route.fulfill({ status: 404, contentType: 'application/json', body: '{"error":"not_found"}' }); }
        return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });
      }
      let file = join(DIST, url.pathname);
      if (!extname(url.pathname)) file = join(DIST, 'index.html');
      try {
        return route.fulfill({ status: 200, contentType: TYPES[extname(file)] ?? 'application/octet-stream', body: await readFile(file) });
      } catch {
        return route.fulfill({ status: 200, contentType: 'text/html', body: await readFile(join(DIST, 'index.html')) });
      }
    });
    await page.goto(ORIGIN + shot.path);
    await page.waitForTimeout(1500);
    if (shot.act) await shot.act(page);
    await page.screenshot({ path: join(OUT, `${name}.png`), fullPage: !!shot.full });
    if (shot.measure) console.log(name, JSON.stringify(await shot.measure(page)));
    console.log(name, 'missing:', [...misses].join(' , ') || 'none');
    await ctx.close();
  }
  await browser.close();
}

run(process.argv.slice(2).length ? process.argv.slice(2) : Object.keys(SHOTS));
