import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import http from 'node:http';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { chromium } = require(process.env.PW_MODULE_PATH || '/tmp/pw/node_modules/playwright');

const sha256 = (s) => crypto.createHash('sha256').update(s).digest('hex');

// In-memory synthetic state for isolated browser + cross-origin handoff + preview/push tests
const tickets = new Map(); // ticketHash -> { challengeHash, targetOrigin, accountId, expiresAt, used }
const sessions = new Map(); // token -> { accountId, origin }
const invites = new Map([
  ['personal-tok-1', { kind: 'personal', inviteeDisplayName: 'سالم بن فهد', familyAppId: 'fam1', consumed: false }],
  ['family-slug-1', { kind: 'family', familyName: 'أسرة آل مثال', familyAppId: 'fam1', consumed: false }],
]);
const devices = new Map(); // endpoint -> { accountId, appId }
const eligibleMap = new Map([
  ['acc-eligible', new Set(['fam1'])],
  ['acc-ineligible', new Set()],
]);

const SW_SCRIPT = (cacheName) => `
const CACHE = '${cacheName}';
self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(['/manifest.webmanifest'])));
  self.skipWaiting();
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', e => {
  const u = new URL(e.request.url);
  if (u.pathname.startsWith('/api/')) return; // SA7: never cache /api/
});
`;

function parseCookies(req) {
  const out = {};
  for (const part of (req.headers.cookie || '').split(';')) {
    const i = part.indexOf('=');
    if (i > 0) out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  }
  return out;
}

function readJson(req) {
  return new Promise((resolve) => {
    let raw = '';
    req.on('data', (c) => { raw += c; });
    req.on('end', () => { try { resolve(JSON.parse(raw || '{}')); } catch { resolve({}); } });
  });
}

const server = http.createServer(async (req, res) => {
  const host = req.headers.host || 'localhost';
  const isFam1 = host.startsWith('fam1.');
  const origin = `http://${host}`;
  const url = new URL(req.url, origin);

  if (url.pathname === '/manifest.webmanifest') {
    const manifest = isFam1
      ? { id: '/', name: 'تطبيق آل مثال', short_name: 'آل مثال', start_url: '/', scope: '/', display: 'standalone', theme_color: '#1C5953', icons: [{ src: '/icon-fam1.png', sizes: '192x192', type: 'image/png' }] }
      : { id: '/', name: 'قُربى', short_name: 'قُربى', start_url: '/', scope: '/', display: 'standalone', theme_color: '#1C5953', icons: [{ src: '/icon-qurba.png', sizes: '192x192', type: 'image/png' }] };
    res.writeHead(200, { 'content-type': 'application/manifest+json' });
    return res.end(JSON.stringify(manifest));
  }

  if (url.pathname === '/sw.js') {
    res.writeHead(200, { 'content-type': 'application/javascript', 'cache-control': 'no-cache' });
    return res.end(SW_SCRIPT(isFam1 ? 'qurba-fam1-shell-v1' : 'qurba-shell-v2'));
  }

  // Branded invite page: GET/HEAD must return sanitized static branding ONLY (never inviteeDisplayName, never consume)
  if (url.pathname.startsWith('/i/') || url.pathname.startsWith('/f/')) {
    const tok = url.pathname.slice(3);
    const inv = invites.get(tok);
    if (!inv) { res.writeHead(404); return res.end('not found'); }
    const html = `<!doctype html><html lang="ar" dir="rtl"><head>
      <meta property="og:title" content="تطبيق آل مثال">
      <meta property="og:description" content="حمّل تطبيق عائلتنا وكن على تواصل دائم مع أهلك وأقاربك">
      <link rel="manifest" href="/manifest.webmanifest">
    </head><body><h1>تطبيق آل مثال</h1></body></html>`;
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'referrer-policy': 'no-referrer' });
    return res.end(req.method === 'HEAD' ? '' : html);
  }

  // Simulated authenticated private API (never cached per SA7)
  if (url.pathname === '/api/me') {
    const sid = parseCookies(req).qurba_session;
    const s = sid ? sessions.get(sid) : null;
    if (!s || s.origin !== origin) { res.writeHead(401); return res.end(JSON.stringify({ error: 'unauthorized' })); }
    res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'private, no-store' });
    return res.end(JSON.stringify({ accountId: s.accountId, origin }));
  }

  // Central login on root origin (sets host-only cookie — NO Domain= attribute)
  if (url.pathname === '/api/test-login' && req.method === 'POST') {
    const body = await readJson(req);
    const sid = crypto.randomBytes(16).toString('hex');
    sessions.set(sid, { accountId: body.accountId || 'acc-eligible', origin });
    res.writeHead(200, {
      'content-type': 'application/json',
      'set-cookie': `qurba_session=${sid}; HttpOnly; SameSite=Lax; Path=/`,
    });
    return res.end(JSON.stringify({ ok: true }));
  }

  // Cross-origin one-time ticket issue (adapted from 057_android_google_handoff.sql)
  if (url.pathname === '/api/auth/handoff/issue' && req.method === 'POST') {
    const sid = parseCookies(req).qurba_session;
    const s = sid ? sessions.get(sid) : null;
    if (!s || isFam1) { res.writeHead(401); return res.end(JSON.stringify({ error: 'unauthorized' })); }
    const body = await readJson(req);
    const allowedTargets = new Set([`http://fam1.localhost:${server.address().port}`]);
    if (!allowedTargets.has(body.targetOrigin) || typeof body.challengeHash !== 'string') {
      res.writeHead(400); return res.end(JSON.stringify({ error: 'invalid_target' }));
    }
    const ticket = crypto.randomBytes(24).toString('base64url');
    tickets.set(sha256(ticket), {
      challengeHash: body.challengeHash,
      targetOrigin: body.targetOrigin,
      accountId: s.accountId,
      expiresAt: Date.now() + (body.ttlMs ?? 60_000),
      used: false,
    });
    res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' });
    return res.end(JSON.stringify({ ticket }));
  }

  // Cross-origin one-time ticket redeem on target branded origin
  if (url.pathname === '/api/auth/handoff/redeem' && req.method === 'POST') {
    const body = await readJson(req);
    const rec = typeof body.ticket === 'string' ? tickets.get(sha256(body.ticket)) : null;
    if (!rec || rec.used || rec.expiresAt < Date.now()) {
      res.writeHead(400); return res.end(JSON.stringify({ error: 'ticket_invalid_or_expired' }));
    }
    if (rec.targetOrigin !== origin) {
      res.writeHead(403); return res.end(JSON.stringify({ error: 'wrong_origin' }));
    }
    if (typeof body.verifier !== 'string' || sha256(body.verifier) !== rec.challengeHash) {
      res.writeHead(403); return res.end(JSON.stringify({ error: 'invalid_proof' }));
    }
    rec.used = true;
    const newSid = crypto.randomBytes(16).toString('hex');
    sessions.set(newSid, { accountId: rec.accountId, origin });
    res.writeHead(200, {
      'content-type': 'application/json',
      'set-cookie': `qurba_session=${newSid}; HttpOnly; SameSite=Lax; Path=/`,
    });
    return res.end(JSON.stringify({ ok: true, accountId: rec.accountId }));
  }

  // SA1: Authenticated push subscribe (never anonymous; checks eligibility + endpoint ownership)
  if (url.pathname === '/api/push/subscribe' && req.method === 'POST') {
    const sid = parseCookies(req).qurba_session;
    const s = sid ? sessions.get(sid) : null;
    if (!s || s.origin !== origin) { res.writeHead(401); return res.end(JSON.stringify({ error: 'auth_required' })); }
    const body = await readJson(req);
    const appId = isFam1 ? 'fam1' : null;
    if (appId && !(eligibleMap.get(s.accountId)?.has(appId))) {
      res.writeHead(403); return res.end(JSON.stringify({ error: 'ineligible_app' }));
    }
    const existing = devices.get(body.endpoint);
    if (existing && existing.accountId !== s.accountId) {
      res.writeHead(400); return res.end(JSON.stringify({ error: 'endpoint_owned_by_another_account' }));
    }
    devices.set(body.endpoint, { accountId: s.accountId, appId });
    res.writeHead(200, { 'content-type': 'application/json' });
    return res.end(JSON.stringify({ ok: true, appId, welcomeDiagnosticQueued: true }));
  }

  // Default shell HTML
  res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
  res.end(`<!doctype html><html lang="ar" dir="rtl"><head><link rel="manifest" href="/manifest.webmanifest"></head><body><h1>${isFam1 ? 'تطبيق آل مثال' : 'قُربى'}</h1></body></html>`);
});

await new Promise((r) => server.listen(0, '127.0.0.1', r));
const port = server.address().port;
const rootOrigin = `http://localhost:${port}`;
const fam1Origin = `http://fam1.localhost:${port}`;

const results = { e1: {}, e2: {} };
const browser = await chromium.launch();
try {
  const context = await browser.newContext();

  // --- E1.1: Distinct manifests & isolated ServiceWorker + CacheStorage across localhost vs fam1.localhost ---
  const pRoot = await context.newPage();
  await pRoot.goto(rootOrigin, { waitUntil: 'networkidle' });
  const rootMan = await pRoot.evaluate(() => fetch('/manifest.webmanifest').then((r) => r.json()));
  await pRoot.evaluate(async () => {
    const reg = await navigator.serviceWorker.register('/sw.js');
    await navigator.serviceWorker.ready;
    await fetch('/api/me').catch(() => {});
    return reg.scope;
  });

  const pFam1 = await context.newPage();
  await pFam1.goto(fam1Origin, { waitUntil: 'networkidle' });
  const fam1Man = await pFam1.evaluate(() => fetch('/manifest.webmanifest').then((r) => r.json()));
  await pFam1.evaluate(async () => {
    const reg = await navigator.serviceWorker.register('/sw.js');
    await navigator.serviceWorker.ready;
    return reg.scope;
  });

  const rootCaches = await pRoot.evaluate(() => caches.keys());
  const fam1Caches = await pFam1.evaluate(() => caches.keys());
  const rootApiCached = await pRoot.evaluate(async () => !!(await caches.match('/api/me')));

  assert.equal(rootMan.name, 'قُربى');
  assert.equal(fam1Man.name, 'تطبيق آل مثال');
  assert.deepEqual(rootCaches, ['qurba-shell-v2']);
  assert.deepEqual(fam1Caches, ['qurba-fam1-shell-v1']);
  assert.equal(rootApiCached, false, 'SA7: /api/ must never be cached');
  results.e1.manifestAndCacheIsolation = { pass: true, rootCaches, fam1Caches, rootApiCached };

  // --- E1.2: Secure cross-origin ticket handoff + negative security checks ---
  await pRoot.evaluate(() => fetch('/api/test-login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ accountId: 'acc-eligible' }) }));
  const cookiesAfterRootLogin = await context.cookies();
  const rootCookie = cookiesAfterRootLogin.find((c) => c.name === 'qurba_session');
  assert.equal(rootCookie.domain, 'localhost', 'Must be host-only cookie, no wildcard domain');
  assert.equal(rootCookie.httpOnly, true);

  // Confirm fam1 does NOT receive root's host-only cookie
  const fam1BeforeHandoff = await pFam1.evaluate(() => fetch('/api/me').then((r) => r.status));
  assert.equal(fam1BeforeHandoff, 401);

  const verifier = crypto.randomBytes(32).toString('base64url');
  const challengeHash = sha256(verifier);
  const { ticket } = await pRoot.evaluate(
    ([targetOrigin, ch]) => fetch('/api/auth/handoff/issue', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ targetOrigin, challengeHash: ch }) }).then((r) => r.json()),
    [fam1Origin, challengeHash],
  );
  assert.ok(ticket);

  // Negative 1: wrong proof verifier rejected (403)
  const wrongProofStatus = await pFam1.evaluate(
    (t) => fetch('/api/auth/handoff/redeem', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ ticket: t, verifier: 'wrong' }) }).then((r) => r.status),
    ticket,
  );
  assert.equal(wrongProofStatus, 403);

  // Negative 2: wrong origin (redeeming on root instead of fam1) rejected (403)
  const wrongOriginStatus = await pRoot.evaluate(
    ([t, v]) => fetch('/api/auth/handoff/redeem', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ ticket: t, verifier: v }) }).then((r) => r.status),
    [ticket, verifier],
  );
  assert.equal(wrongOriginStatus, 403);

  // Positive: valid redeem on fam1 sets host-only cookie
  const redeemRes = await pFam1.evaluate(
    ([t, v]) => fetch('/api/auth/handoff/redeem', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ ticket: t, verifier: v }) }).then(async (r) => ({ status: r.status, body: await r.json() })),
    [ticket, verifier],
  );
  assert.equal(redeemRes.status, 200);
  const fam1AfterHandoff = await pFam1.evaluate(() => fetch('/api/me').then((r) => r.status));
  assert.equal(fam1AfterHandoff, 200);

  // Negative 3: replay rejected (400)
  const replayStatus = await pFam1.evaluate(
    ([t, v]) => fetch('/api/auth/handoff/redeem', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ ticket: t, verifier: v }) }).then((r) => r.status),
    [ticket, verifier],
  );
  assert.equal(replayStatus, 400);

  // Negative 4: expired ticket rejected (400)
  const { ticket: expTicket } = await pRoot.evaluate(
    ([targetOrigin, ch]) => fetch('/api/auth/handoff/issue', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ targetOrigin, challengeHash: ch, ttlMs: -10 }) }).then((r) => r.json()),
    [fam1Origin, challengeHash],
  );
  const expiredStatus = await pFam1.evaluate(
    ([t, v]) => fetch('/api/auth/handoff/redeem', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ ticket: t, verifier: v }) }).then((r) => r.status),
    [expTicket, verifier],
  );
  assert.equal(expiredStatus, 400);
  results.e1.crossOriginHandoff = { pass: true, wrongProofStatus, wrongOriginStatus, redeemStatus: redeemRes.status, replayStatus, expiredStatus };

  // --- E2.1: WhatsApp / OpenGraph GET & HEAD preview privacy (no private name, no token burn) ---
  const headRes = await fetch(`${fam1Origin}/i/personal-tok-1`, { method: 'HEAD' });
  const getHtml = await (await fetch(`${fam1Origin}/i/personal-tok-1`)).text();
  assert.equal(headRes.status, 200);
  assert.ok(getHtml.includes('تطبيق آل مثال'));
  assert.equal(getHtml.includes('سالم بن فهد'), false, 'Personal invitee name must never leak in public preview');
  assert.equal(invites.get('personal-tok-1').consumed, false, 'GET/HEAD must never consume single-use invite');
  results.e2.whatsappPreviewPrivacy = { pass: true, headStatus: headRes.status, leakedName: false, consumedOnGet: false };

  // --- E2.2: SA1 Authenticated push binding + ownership + eligibility + SA8 exception matrix ---
  // Unauthenticated bind rejected (401)
  const anonStatus = (await fetch(`${fam1Origin}/api/push/subscribe`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ endpoint: 'https://fcm.googleapis.com/ep1' }) })).status;
  assert.equal(anonStatus, 401);

  // Eligible authenticated bind succeeds (200)
  const eligibleBind = await pFam1.evaluate(() => fetch('/api/push/subscribe', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ endpoint: 'https://fcm.googleapis.com/ep1' }) }).then((r) => r.status));
  assert.equal(eligibleBind, 200);

  // Ineligible account rejected (403) and cannot hijack ep1
  const ctx2 = await browser.newContext();
  const p2 = await ctx2.newPage();
  await p2.goto(fam1Origin);
  await p2.evaluate(() => fetch('/api/test-login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ accountId: 'acc-ineligible' }) }));
  const ineligibleBind = await p2.evaluate(() => fetch('/api/push/subscribe', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ endpoint: 'https://fcm.googleapis.com/ep2' }) }).then((r) => r.status));
  assert.equal(ineligibleBind, 403);

  // Another eligible account cannot hijack ep1 (400)
  eligibleMap.set('acc-eligible-2', new Set(['fam1']));
  await p2.evaluate(() => fetch('/api/test-login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ accountId: 'acc-eligible-2' }) }));
  const hijackStatus = await p2.evaluate(() => fetch('/api/push/subscribe', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ endpoint: 'https://fcm.googleapis.com/ep1' }) }).then((r) => r.status));
  assert.equal(hijackStatus, 400);
  await ctx2.close();

  results.e2.authenticatedPushBinding = { pass: true, anonStatus, eligibleBind, ineligibleBind, hijackStatus };

  console.log('E1_E2_RESULTS_JSON=' + JSON.stringify(results));
} finally {
  await browser.close();
  server.close();
}
