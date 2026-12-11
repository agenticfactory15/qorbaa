import { inviteReturnPath } from './api';

const RETURN_KEY = 'qurba:handoff-return';
const PROOF_KEY = 'qurba:handoff-proof';
const HANDOFF_PATH = '/auth/family-handoff';
const RESULT_PATH = '/auth/family-handoff-result';
const TOKEN = /^[a-z0-9_-]{43}$/i;
const encode = (value: ArrayBuffer) => btoa(String.fromCharCode(...new Uint8Array(value)))
  .replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '');

async function post(path: string, body: object): Promise<Response> {
  return fetch(path, {
    method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
  });
}

export async function signInFromGeneral(centralOrigin: string, returnTo: string | null) {
  const verifier = encode(crypto.getRandomValues(new Uint8Array(32)).buffer);
  sessionStorage.setItem(PROOF_KEY, verifier);
  sessionStorage.removeItem(RETURN_KEY);
  const destination = inviteReturnPath(returnTo);
  if (destination) sessionStorage.setItem(RETURN_KEY, destination);
  const challengeHash = encode(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier)));
  const central = new URL(HANDOFF_PATH, centralOrigin);
  central.hash = new URLSearchParams({ origin: location.origin, challenge: challengeHash }).toString();
  location.assign(central);
}

export async function completeFamilyHandoff(): Promise<'navigating' | 'sign_in_needed' | null> {
  if (location.pathname !== HANDOFF_PATH && location.pathname !== RESULT_PATH) return null;
  const fragment = location.hash.slice(1);
  history.replaceState(null, '', location.pathname);
  if (location.pathname === HANDOFF_PATH) {
    const params = new URLSearchParams(fragment);
    const targetOrigin = params.get('origin');
    const challengeHash = params.get('challenge');
    const response = await post('/api/auth/handoff', { targetOrigin, challengeHash });
    if (!response.ok || !targetOrigin) return 'sign_in_needed';
    const { ticket } = await response.json() as { ticket?: string };
    if (!ticket || !TOKEN.test(ticket)) return 'sign_in_needed';
    const target = new URL(RESULT_PATH, targetOrigin);
    target.hash = ticket;
    location.replace(target);
    return 'navigating';
  }
  const verifier = sessionStorage.getItem(PROOF_KEY);
  sessionStorage.removeItem(PROOF_KEY);
  const destination = inviteReturnPath(sessionStorage.getItem(RETURN_KEY));
  sessionStorage.removeItem(RETURN_KEY);
  const response = verifier && TOKEN.test(fragment) ? await post('/api/auth/handoff/redeem', { ticket: fragment, verifier }) : null;
  location.replace(response?.ok ? destination ?? '/account' : `/sign-in?google=expired${destination ? `&returnTo=${encodeURIComponent(destination)}` : ''}`);
  return 'navigating';
}
