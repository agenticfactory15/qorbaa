import { App } from '@capacitor/app';
import { Capacitor } from '@capacitor/core';
import { ApiError, getMe } from '../auth/api';
import { setPreviewOrigin } from './buildTarget';
import { previewApi, withPreviewApi } from './previewApi';
import { isMemberDestination, previewLinkPath } from './previewLinks';
import { androidGoogleTicket, finishAndroidGoogle } from './androidGoogle';
import { androidPushDestination } from './androidPush';

export async function startPreview(): Promise<boolean> {
  if (!Capacitor.isNativePlatform()) return false;
  const { origin } = await previewApi.configuration();
  if (!origin) return false;
  setPreviewOrigin(origin);
  window.fetch = withPreviewApi(window.fetch.bind(window), request => previewApi.request(request));

  let latest = 0;
  async function route(url: string) {
    const pushDestination = Capacitor.getPlatform() === 'android' ? androidPushDestination(url, origin) : null;
    if (pushDestination) {
      latest++;
      if (location.pathname !== pushDestination) location.replace(pushDestination);
      return;
    }
    const googleTicket = Capacitor.getPlatform() === 'android' ? androidGoogleTicket(url, origin) : null;
    if (googleTicket) {
      latest++;
      const destination = await finishAndroidGoogle(googleTicket);
      if (destination) location.replace(destination);
      return;
    }
    const path = previewLinkPath(url, origin);
    if (!path) return;
    const ordinal = ++latest;
    let destination = path;
    if (isMemberDestination(path)) {
      try {
        await getMe();
      } catch (error) {
        if (error instanceof ApiError && error.status === 401) {
          destination = `/sign-in?next=${encodeURIComponent(path)}`;
        }
      }
    }

    // An earlier session check must not reopen a link the member has already moved away from.
    if (ordinal === latest && destination !== location.pathname + location.search) {
      location.replace(destination);
    }
  }

  await App.addListener('appUrlOpen', ({ url }) => void route(url));
  // The native launch URL stays available after full-page navigations in the same WebView.
  // Consume it once so opening another screen cannot replay the original invitation.
  let firstPage = location.pathname === '/' && !location.search;
  try {
    const launchMarker = 'qurba.preview.launch-handled';
    firstPage = sessionStorage.getItem(launchMarker) === null;
    sessionStorage.setItem(launchMarker, '1');
  } catch { /* the initial local page remains the fallback */ }
  if (firstPage) {
    const launch = await App.getLaunchUrl();
    if (launch?.url && latest === 0) void route(launch.url);
  }
  return true;
}
