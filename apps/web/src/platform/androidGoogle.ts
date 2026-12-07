import { ApiError, redeemAndroidGoogle, startAndroidGoogle } from '../auth/api';
import { previewApi } from './previewApi';
import { afterPreviewSignIn } from './previewLinks';
import { clearAndroidPush } from './androidPush';

const PENDING = 'qurba.android.google';
const tokenPattern = /^[A-Za-z0-9_-]{43}$/;
type PendingGoogle = { proof: string; mode: 'link' | 'signin'; search: string; started: number };

function base64url(bytes: Uint8Array): string {
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export async function openAndroidGoogle(mode: PendingGoogle['mode']): Promise<void> {
  const proof = base64url(crypto.getRandomValues(new Uint8Array(32)));
  const challenge = base64url(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(proof))));
  const { state } = await startAndroidGoogle(mode, challenge);
  if (!tokenPattern.test(state)) throw new Error('Invalid Google state');
  const pending: PendingGoogle = { proof, mode, search: location.search, started: Date.now() };
  localStorage.setItem(PENDING, JSON.stringify(pending));
  try {
    await previewApi.openGoogle({ state });
  } catch (error) {
    localStorage.removeItem(PENDING);
    throw error;
  }
}

export function androidGoogleTicket(input: string, origin: string): string | null {
  let url: URL;
  try { url = new URL(input); } catch { return null; }
  const protocol = origin === 'https://qorbaa.com' ? 'qorbaa:' : 'qorbaa-preview:';
  if (url.protocol !== protocol || url.host !== 'auth' || url.pathname !== '/google'
    || url.username || url.password || url.hash) return null;
  const ticket = url.searchParams.get('ticket') ?? '';
  return tokenPattern.test(ticket) ? ticket : null;
}

let redeeming = false;

export async function finishAndroidGoogle(ticket: string): Promise<string | null> {
  if (redeeming) return null;
  let pending: PendingGoogle;
  try {
    const saved = localStorage.getItem(PENDING);
    if (!saved) return null;
    pending = JSON.parse(saved);
    if (!pending || !tokenPattern.test(pending.proof) || Date.now() - pending.started > 15 * 60_000) {
      localStorage.removeItem(PENDING);
      return '/sign-in?google=expired';
    }
  } catch {
    return '/sign-in?google=expired';
  }
  redeeming = true;
  try {
    if (pending.mode === 'signin') await clearAndroidPush();
    const { mode } = await redeemAndroidGoogle(ticket, pending.proof);
    return mode === 'link' ? '/account?google=linked' : afterPreviewSignIn(pending.search);
  } catch (error) {
    const query = new URLSearchParams(pending.mode === 'signin' ? pending.search : '');
    query.set('google', error instanceof ApiError ? error.code : 'failed');
    return `${pending.mode === 'link' ? '/account' : '/sign-in'}?${query}`;
  } finally {
    localStorage.removeItem(PENDING);
    redeeming = false;
  }
}
