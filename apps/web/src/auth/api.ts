// Client for the sign-in endpoints (services/api/src/identity, D-084, D-088). Same-origin; the session is an httpOnly cookie.
export interface Methods { google: boolean; password: boolean; mail: boolean }
export interface Me { signedIn: true; password: { email: string; emailVerified: boolean } | null; google: boolean; analytics?: string | null }

/** The API's error code ({ error }) and HTTP status. */
export class ApiError extends Error {
  constructor(readonly status: number, readonly code: string, readonly detail: Record<string, unknown> = {}) { super(code); }
}

async function call<T>(path: string, body?: unknown): Promise<T> {
  let r: Response;
  try {
    r = await fetch(`/api/auth/${path}`, {
      method: body === undefined ? 'GET' : 'POST', credentials: 'same-origin',
      headers: { 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    throw new ApiError(0, 'offline');
  }
  const json = (await r.json().catch(() => null)) as { error?: string } | null;
  if (!r.ok) throw new ApiError(r.status, json?.error ?? `http_${r.status}`);
  return json as T;
}

export const getMethods = () => call<Methods>('methods');
export const getMe = () => call<Me>('me');
export const addPassword = (email: string, password: string) => call<{ email: string; emailSent: boolean }>('password', { email, password });
export const resendVerify = () => call<{ emailSent: boolean }>('email/resend', {});
export const verifyEmail = (token: string) => call<{ ok: true }>('email/verify', { token });
export const login = (email: string, password: string) => call<{ ok: true }>('login', { email, password });
export const forgot = (email: string) => call<{ ok: true; mail: boolean }>('password/forgot', { email });
export const resetPassword = (token: string, password: string) => call<{ ok: true }>('password/reset', { token, password });
export const logout = () => { try { sessionStorage.removeItem('qurba.push.synced'); } catch { /* ignore */ } return call<{ ok: true }>('logout', {}); };
export interface SessionRow { id: string; device: string | null; createdAt: string; lastSeen: string; current: boolean }
export const getSessions = () => call<SessionRow[]>('sessions');
export async function endSession(id: string): Promise<void> {
  const r = await fetch(`/api/auth/sessions/${id}`, { method: 'DELETE', credentials: 'same-origin' }).catch(() => null);
  if (!r?.ok) throw new ApiError(r?.status ?? 0, 'failed');
}
export const changePassword = (password: string, current: string) => call<{ ok: true }>('password/change', { password, current });

/** A short, plain name for a device from its user agent (no fingerprinting, just what the member recognises). */
export function deviceName(ua: string | null): string {
  if (!ua) return 'جهاز';
  const os = /iPhone/.test(ua) ? 'آيفون' : /iPad/.test(ua) ? 'آيباد' : /Android/.test(ua) ? 'أندرويد' : /Mac OS X/.test(ua) ? 'ماك' : /Windows/.test(ua) ? 'ويندوز' : 'جهاز';
  const br = /WhatsApp/.test(ua) ? 'واتساب' : /CriOS|Chrome/.test(ua) ? 'كروم' : /Safari/.test(ua) ? 'سفاري' : /Firefox/.test(ua) ? 'فايرفوكس' : '';
  return br ? `${os} · ${br}` : os;
}

export function inviteReturnPath(path: string | null): string | null {
  return path && /^\/(?:i|f)\/[a-z0-9_-]{1,150}$/i.test(path) ? path : null;
}

const currentPath = () => typeof window !== 'undefined' ? window.location.pathname : '';

export function signInHref() {
  const path = inviteReturnPath(currentPath());
  return path ? `/sign-in?returnTo=${encodeURIComponent(path)}` : '/sign-in';
}

/** Browser navigation (not fetch): the server redirects to Google and back. */
export function googleHref(mode: 'link' | 'signin', path: string | null = currentPath()) {
  const destination = inviteReturnPath(path);
  return `/api/auth/google/start?mode=${mode}${destination ? `&returnTo=${encodeURIComponent(destination)}` : ''}`;
}

/** Arabic wording for the API's error codes (UX-SPEC §5: short, warm, no blame). */
export function errorText(code: string): string {
  switch (code) {
    case 'email_invalid': return 'اكتب بريدًا إلكترونيًا صحيحًا.';
    case 'password_short': return 'كلمة المرور ثمانية أحرف على الأقل.';
    case 'password_long': return 'كلمة المرور طويلة جدًا.';
    case 'email_taken': return 'هذا البريد مستخدم لعضو آخر في قُربى.';
    case 'already_set': return 'لديك بريد وكلمة مرور من قبل.';
    case 'too_many': return 'محاولات كثيرة. انتظر قليلًا ثم أعد المحاولة.';
    case 'wrong_credentials': return 'البريد أو كلمة المرور غير صحيحة.';
    case 'link_invalid': return 'الرابط غير صالح أو انتهت صلاحيته.';
    case 'wrong_current_password': return 'كلمة المرور الحالية غير صحيحة. إن نسيتها فاستعمل «نسيت كلمة المرور».';
    case 'signed_out': return 'انتهى دخولك. ادخل من جديد.';
    case 'offline': return 'تعذّر الاتصال. تحقق من اتصالك بالإنترنت ثم أعد المحاولة.';
    default: return 'حدث خطأ. أعد المحاولة.';
  }
}

/** Results of the Google round trip (?google=… after the redirect). */
export function googleText(reason: string): { ok: boolean; text: string } | null {
  switch (reason) {
    case 'linked': return { ok: true, text: 'رُبط حساب Google. تستطيع الدخول به من أي جهاز.' };
    case 'app_ineligible': return { ok: false, text: 'هذا الحساب غير مؤهّل لدخول تطبيق العائلة.' };
    case 'not_linked': return { ok: false, text: 'حساب Google هذا غير مرتبط بقُربى. جرّب حسابًا آخر أو ادخل بالبريد وكلمة المرور.' };
    case 'taken': return { ok: false, text: 'حساب Google هذا مرتبط بعضو آخر في قُربى.' };
    case 'already_set': return { ok: false, text: 'لديك حساب Google مرتبط من قبل.' };
    case 'expired': return { ok: false, text: 'انتهت مهلة الدخول مع Google. أعد المحاولة.' };
    case 'cancelled': return { ok: false, text: 'أُلغي الدخول مع Google.' };
    case 'off': return { ok: false, text: 'الدخول مع Google غير مفعّل بعد.' };
    case 'failed': return { ok: false, text: 'تعذّر الدخول مع Google. أعد المحاولة.' };
    default: return null;
  }
}

/** WhatsApp, Facebook, Instagram and Android web views: Google may refuse sign-in there (D-080; measured in Spike C). */
export const isInAppBrowser = (ua: string): boolean => /WhatsApp|FBAN|FBAV|Instagram|Line\/|; wv\)/i.test(ua);
