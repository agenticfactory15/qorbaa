const assert = require('node:assert/strict');
const path = require('node:path');
const { chromium } = require('playwright');

const origin = 'https://packaged.qorbaa.invalid';
const dist = path.join(__dirname, '../apps/web/mobile-dist');
const calls = [];

(async () => {
  const browser = await chromium.launch({ executablePath: process.env.CHROME || undefined });
  try {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.route(origin + '/**', route => {
      const pathname = new URL(route.request().url()).pathname;
      const file = /^\/(assets|icons)\//.test(pathname) || pathname === '/launch.js' ? pathname : 'index.html';
      return route.fulfill({ path: path.join(dist, file) });
    });
    await page.exposeFunction('recordNativeCall', value => calls.push(value));
    await page.addInitScript(() => {
      const methods = {
        App: ['addListener', 'getLaunchUrl'],
        QurbaApi: ['configuration', 'request'],
        QurbaPush: ['status', 'requestOnFirstOpen', 'enable', 'activate', 'refresh'],
      };
      window.androidBridge = {};
      window.Capacitor = {
        PluginHeaders: Object.entries(methods).map(([name, list]) => ({
          name, methods: list.map(name => ({ name, rtype: name === 'addListener' ? 'callback' : 'promise' })),
        })),
        nativeCallback() { return Promise.resolve('listener'); },
        async nativePromise(plugin, method, options) {
          if (plugin === 'App') return {};
          if (plugin === 'QurbaPush') {
            await window.recordNativeCall(method);
            if (method === 'requestOnFirstOpen') {
              if (localStorage.getItem('synthetic-prompted')) return { granted: false };
              await window.recordNativeCall('android-system-prompt');
              localStorage.setItem('synthetic-pending', 'synthetic-binding');
              localStorage.setItem('synthetic-prompted', 'yes');
              return { granted: true };
            }
            if (method === 'status') return {
              configured: true,
              permission: localStorage.getItem('synthetic-prompted') ? 'granted' : 'prompt',
              binding: localStorage.getItem('synthetic-binding') ?? '',
              pendingBinding: localStorage.getItem('synthetic-pending') ?? '',
            };
            if (method === 'activate') {
              localStorage.setItem('synthetic-binding', options.binding);
              localStorage.removeItem('synthetic-pending');
              return {};
            }
            return { permission: 'granted', token: 'synthetic_android_token', binding: 'synthetic-binding' };
          }
          if (method === 'configuration') return { origin: 'https://staging.example.test' };
          await window.recordNativeCall(options.path);
          const replies = {
            '/api/auth/me': localStorage.getItem('synthetic-signed-in') ? { signedIn: true, password: null, google: true } : null,
            '/api/push/config': { enabled: false, publicKey: null, androidEnabled: true },
            '/api/push/android': { ok: true, binding: localStorage.getItem('synthetic-binding') },
            '/api/push/android/test': { sent: 1 },
          };
          const data = replies[options.path];
          const bytes = new TextEncoder().encode(JSON.stringify(data ?? { error: 'not_found' }));
          return { status: data ? 200 : options.path === '/api/auth/me' ? 401 : 404, contentType: 'application/json', body: btoa(String.fromCharCode(...bytes)) };
        },
      };
    });
    await page.goto(origin);
    await page.waitForFunction(() => localStorage.getItem('synthetic-prompted') === 'yes');
    assert(!calls.includes('refresh'), 'A signed-out device must not obtain an FCM token');
    assert(!calls.includes('/api/push/android'), 'A signed-out device must not register with the member API');
    await page.evaluate(() => localStorage.setItem('synthetic-signed-in', 'yes'));
    await page.goto(origin + '/notifications');
    await page.getByRole('button', { name: 'أرسل تنبيهًا تجريبيًا' }).tap();
    await page.getByText(/أُرسل تنبيه تجريبي/).waitFor();
    assert(calls.includes('/api/push/android/test'));
    assert(!calls.includes('/api/push/subscribe'));
    assert.equal(calls.filter(call => call === 'android-system-prompt').length, 1);
    assert.deepEqual(errors, []);
    console.log('PASS Android FCM journey: first-open permission, register after sign-in, and send a test alert.');
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
