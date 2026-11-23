import { execFileSync } from 'node:child_process';
import { setTimeout as wait } from 'node:timers/promises';

const apk = process.argv[2];
const app = 'com.qorbaa.members.preview';
const devtools = 'http://127.0.0.1:39222';
const fixture = 'أسرة اختبار تطبيق الألعاب ' + process.env.GITHUB_RUN_ID;
const email = process.env.QURBA_MOBILE_TEST_EMAIL;
const password = process.env.QURBA_MOBILE_TEST_PASSWORD;

if (Boolean(email) !== Boolean(password)) {
  throw new Error('Set both credentials for the synthetic staging account');
}

function adb(...args) {
  return execFileSync('adb', args, { encoding: 'utf8', timeout: 20_000 }).trim();
}

async function eventually(probe, label, timeout = 25_000) {
  const until = Date.now() + timeout;
  let lastError;
  do {
    try {
      const result = await probe();
      if (result) return result;
    } catch (error) { lastError = error; }
    await wait(300);
  } while (Date.now() < until);
  throw new Error(label, { cause: lastError });
}

adb('install', '-r', apk);
adb('shell', 'am', 'start', '-W', '-n', app + '/.MainActivity');
const target = await eventually(async () => {
  const pid = adb('shell', 'pidof', app).split(' ')[0];
  adb('forward', 'tcp:39222', 'localabstract:webview_devtools_remote_' + pid);
  const response = await fetch(devtools + '/json/list', { signal: AbortSignal.timeout(3000) });
  return (await response.json()).find(page => page.type === 'page' && page.webSocketDebuggerUrl);
}, 'Android WebView did not expose a debugger');

const cdp = new WebSocket(target.webSocketDebuggerUrl);
await new Promise((resolve, reject) => {
  cdp.addEventListener('open', resolve, { once: true });
  cdp.addEventListener('error', reject, { once: true });
});
let sequence = 0;
const exceptions = [];
const waiting = new Map();
cdp.addEventListener('message', event => {
  const message = JSON.parse(event.data);
  if (message.method === 'Runtime.exceptionThrown') {
    const detail = message.params.exceptionDetails;
    exceptions.push((detail.exception?.description ?? detail.text).split('\n')[0]);
  }
  const pending = waiting.get(message.id);
  if (pending) {
    waiting.delete(message.id);
    clearTimeout(pending.timer);
    if (message.error) pending.reject(new Error(message.error.message));
    else pending.resolve(message.result);
  }
});
function command(method, params = {}, timeout = 15_000) {
  return new Promise((resolve, reject) => {
    const id = ++sequence;
    const timer = setTimeout(() => { waiting.delete(id); reject(new Error(method + ' did not respond')); }, timeout);
    waiting.set(id, { resolve, reject, timer });
    cdp.send(JSON.stringify({ id, method, params }));
  });
}
async function evaluate(expression, timeout) {
  const r = await command('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true }, timeout);
  if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text);
  return r.result.value;
}
async function tap(selector) {
  const coords = await eventually(() => evaluate(`(() => {
    const el = document.querySelector(${JSON.stringify(selector)});
    if (!el) return;
    el.scrollIntoView({ block: 'center' });
    const r = el.getBoundingClientRect();
    const x = r.x + r.width / 2, y = r.y + r.height / 2;
    const hit = document.elementFromPoint(x, y);
    return hit && el.contains(hit) ? { x, y } : null;
  })()`), 'Link is missing or covered: ' + selector);
  await command('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [coords] });
  await command('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
}

try {
  await command('Runtime.enable');
  await eventually(() => evaluate("document.querySelector('a[href=\"/sign-in\"]') !== null"), 'Welcome screen did not open');
  const config = await evaluate("Capacitor.nativePromise('QurbaApi', 'configuration', {})");
  if (config.origin !== 'https://mobile-test.qorbaa.com') throw new Error('Unexpected staging origin');
  const authPath = email ? '/api/auth/login' : '/api/join/start';
  const authBody = email ? { email, password } : {
    name: { given: 'مختبر', father: 'تجريبي' }, family: fixture, gender: 'm', newFamily: true, noTribe: true,
  };
  const account = await evaluate(`(async () => {
    const response = await fetch(${JSON.stringify(authPath)}, {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: ${JSON.stringify(JSON.stringify(authBody))}
    });
    return { status: response.status, error: (await response.json()).error };
  })()`, 65_000);
  if (account.status === 429 && !email) {
    throw new Error('Staging account creation was rate limited. Set QURBA_MOBILE_TEST_EMAIL and QURBA_MOBILE_TEST_PASSWORD for an existing synthetic member.');
  }
  if (account.status !== 200) throw new Error('Synthetic staging authentication failed: ' + JSON.stringify(account));
  await command('Page.navigate', { url: new URL('/account', target.url).href });
  await eventually(() => evaluate("!!document.querySelector('.bottom-nav a[href=\"/games\"]')"), 'Signed-in accounts did not display the games link');
  await tap('.bottom-nav a[href="/games"]');
  await eventually(() => evaluate('location.pathname === "/games"'), 'Games did not open on tap');
  await eventually(() => evaluate(`!!document.querySelector('.gm-strip .gm-champrow, .gm-strip [role="status"]')`), 'The games screen did not stay open through the champions response');
  await tap('.gm-games a[href="/games/matrix"]');
  await eventually(() => evaluate('location.pathname === "/games/matrix"'), 'The first game did not open on touch');
  await tap('a[href="/games/matrix/play?mode=tutorial"]');
  await eventually(() => evaluate('!!document.querySelector(".gm-arena")'), 'The first game tutorial did not render');
  if (exceptions.length) throw new Error('WebView exceptions: ' + exceptions.join(' | '));
  console.log('The installed APK opened Games and the first tutorial on Android with a synthetic staging account.');
} catch (error) {
  console.error('WebView exceptions:', exceptions.join(' | ') || 'none received');
  try {
    console.error('Last WebView state:', await evaluate(`({path: location.pathname, ready: document.readyState, links: document.querySelectorAll('.gm-games a').length, alert: Boolean(document.querySelector('.gm-page [role=alert]'))})`, 4000));
  } catch (stateError) { console.error('WebView state unavailable:', stateError.message); }
  throw error;
} finally {
  cdp.close();
}
