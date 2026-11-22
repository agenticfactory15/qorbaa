import type { CapacitorConfig } from '@capacitor/cli';

const configured = process.env.QURBA_MOBILE_STAGING_ORIGIN?.trim();
let origin = '';
if (configured) {
  const url = new URL(configured);
  const host = url.hostname.replace(/\.$/, '');
  if (url.protocol !== 'https:' || url.username || url.password || url.pathname !== '/'
    || url.port || url.search || url.hash || url.hostname.endsWith('.') || host === 'qorbaa.com' || host === 'www.qorbaa.com') {
    throw new Error('QURBA_MOBILE_STAGING_ORIGIN must be a dedicated HTTPS staging origin');
  }
  origin = url.origin;
}

const config: CapacitorConfig = {
  appId: 'com.qorbaa.members.preview',
  appName: 'قُربى التجريبي',
  webDir: '../web/mobile-dist',
  loggingBehavior: 'none',
  android: { allowMixedContent: false },
  plugins: { QurbaApi: { origin } },
};

export default config;
