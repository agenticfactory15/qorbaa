import type { CapacitorConfig } from '@capacitor/cli';

const androidProduction = process.env.QURBA_ANDROID_PRODUCTION === '1';
const configured = process.env.QURBA_MOBILE_STAGING_ORIGIN?.trim();
if (androidProduction && (configured || process.argv.slice(2).join(' ') !== 'sync android')) {
  throw new Error('Android production requires cap sync android with no staging origin');
}

let origin = '';
if (configured) {
  const url = new URL(configured);
  const host = url.hostname.replace(/\.$/, '');
  if (url.protocol !== 'https:' || url.username || url.password || url.pathname !== '/'
    || (url.port && configured !== 'https://localhost:18443') || url.search || url.hash || url.hostname.endsWith('.') || host === 'qorbaa.com' || host === 'www.qorbaa.com') {
    throw new Error('QURBA_MOBILE_STAGING_ORIGIN must be a dedicated HTTPS staging origin');
  }
  origin = url.origin;
}
if (androidProduction) origin = 'https://qorbaa.com';

const config: CapacitorConfig = {
  appId: androidProduction ? 'com.qorbaa' : 'com.qorbaa.members.preview',
  appName: androidProduction ? 'قُربى' : 'قُربى التجريبي',
  webDir: '../web/mobile-dist',
  loggingBehavior: 'none',
  android: { allowMixedContent: false },
  plugins: { QurbaApi: { origin } },
};

export default config;
