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
        QurbaPush: ['status', 'enable', 'activate', 'refresh'],
      };
      let binding = '';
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
            if (method === 'status') return { configured: true, permission: binding ? 'granted' : 'prompt', binding };
            if (method === 'activate') { binding = options.binding; return {}; }
            return { permission: 'granted', token: 'synthetic_android_token', binding: 'synthetic-binding' };
          }
          if (method === 'configuration') return { origin: 'https://staging.example.test' };
          await window.recordNativeCall(options.path);
          const replies = {
            '/api/auth/me': { signedIn: true, password: null, google: true },
            '/api/push/config': { enabled: false, publicKey: null, androidEnabled: true },
            '/api/push/android': { ok: true, binding },
            '/api/push/android/test': { sent: 1 },
          };
          const data = replies[options.path];
          const bytes = new TextEncoder().encode(JSON.stringify(data ?? { error: 'not_found' }));
          return { status: data ? 200 : 404, contentType: 'application/json', body: btoa(String.fromCharCode(...bytes)) };
        },
      };
    });
    await page.goto(origin + '/notifications');
    const enable = page.getByRole('button', { name: 'فعّل التنبيهات' });
    await enable.waitFor();
    assert(!calls.includes('enable'), 'Android permission must wait for the member’s tap');
    await enable.tap();
    await page.getByRole('button', { name: 'أرسل تنبيهًا تجريبيًا' }).tap();
    await page.getByText(/أُرسل تنبيه تجريبي/).waitFor();
    assert(calls.includes('/api/push/android/test'));
    assert(!calls.includes('/api/push/subscribe'));
    assert.deepEqual(errors, []);
    console.log('PASS Android FCM journey: enable on tap, then send a test to the registered device.');
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
