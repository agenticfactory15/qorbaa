import { useState } from 'react';
import { isStoreBuild } from '../platform/buildTarget';
import { ApiError, googleText } from './api';
import './google-button.css';

// «Sign in with Google» as Google's branding guidelines ask (owner, 2026-11-24): the standard light button (dark on the
// dark theme) with the full-colour «G» and one of Google's approved labels. The four logo colours are Google's brand,
// an exception to the design-system token rule allowed only in this file and google-button.css
// (scripts/check-design-system.mjs, BRAND_EXCEPTIONS).

/** Google's approved Arabic labels: sign in, sign up, continue. */
export const GOOGLE_LABEL = {
  signin: 'تسجيل الدخول باستخدام Google',
  signup: 'الاشتراك باستخدام Google',
  continue: 'المتابعة باستخدام Google',
} as const;

export function GoogleLogo({ size = 20 }: { size?: number }) {
  return (
    <svg className="gsi-logo" width={size} height={size} viewBox="0 0 48 48" aria-hidden="true" focusable="false">
      <path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z" />
      <path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z" />
      <path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z" />
      <path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z" />
    </svg>
  );
}

/** A link to the Google sign-in start; the accessible name is the visible label, which always contains «Google». */
export function GoogleButton({ href, kind = 'continue' }: { href: string; kind?: keyof typeof GOOGLE_LABEL }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const label = <><GoogleLogo /><span className="gsi-label">{GOOGLE_LABEL[kind]}</span></>;
  if (isStoreBuild) {
    async function open() {
      setBusy(true);
      setError(null);
      try {
        const { openAndroidGoogle } = await import('../platform/androidGoogle');
        await openAndroidGoogle(href.endsWith('mode=link') ? 'link' : 'signin');
      } catch (cause) {
        setError(googleText(cause instanceof ApiError ? cause.code : 'failed')?.text ?? 'تعذّر فتح تسجيل الدخول مع Google.');
      } finally {
        setBusy(false);
      }
    }
    return <><button className="gsi-btn" type="button" disabled={busy} onClick={() => void open()}>{label}</button>
      {error && <p className="alert" role="alert">{error}</p>}</>;
  }
  return (
    <a className="gsi-btn" href={href}>{label}</a>
  );
}
