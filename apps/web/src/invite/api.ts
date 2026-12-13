// Client for the personal invitation endpoints (services/api, UX-SPEC §8.1). Same-origin; the session arrives as an httpOnly cookie.
export type InviteState = 'open' | 'used' | 'expired' | 'locked' | 'declined';
export interface InviteView {
  kind?: 'personal' | 'recovery';
  state: InviteState;
  inviteeName: string;
  inviterName: string;
  givenName: string;
  familyName: string | null;
  canStartFamily?: boolean;
  attemptsLeft: number;
  returning?: boolean;
  /** Whose first name the check asks for (GAP-R3, D-279); never a name the invite shows. */
  checkWith?: 'father' | 'grandfather' | 'mother' | 'husband' | 'child' | 'sibling' | 'uncle';
  /** No safe question: the relatives confirm instead (F4-04). */
  fallback?: 'relatives_confirm';
}
export type VerifyAnswer = InviteView & { verified: boolean };

export class NotFound extends Error {}

async function call<T>(path: string, init?: RequestInit): Promise<T> {
  const r = await fetch(`/api/invites/${path}`, { credentials: 'same-origin', ...init, headers: { 'content-type': 'application/json', ...(init?.headers ?? {}) } });
  if (r.status === 404) throw new NotFound();
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  return (await r.json()) as T;
}

export const getInvite = (token: string) => call<InviteView>(encodeURIComponent(token));
export const verifyFather = (token: string, fatherName: string) =>
  call<VerifyAnswer>(`${encodeURIComponent(token)}/verify`, { method: 'POST', body: JSON.stringify({ fatherName }) });
export const notMe = (token: string) => call<InviteView>(`${encodeURIComponent(token)}/not-me`, { method: 'POST' });
export const relativesConfirm = (token: string) => call<{ state: 'pending_confirm' }>(`${encodeURIComponent(token)}/relatives-confirm`, { method: 'POST' });
