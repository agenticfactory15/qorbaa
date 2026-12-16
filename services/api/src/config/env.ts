import { smtpSettingsFromEnv } from '../identity/mail';

// Runtime settings check (docs/operations/DEPLOYMENT-REQUIREMENTS.md). In production the API refuses to start when a
// required setting is missing or unsafe; optional integrations only produce warnings (the app then hides them).

export interface EnvReport { errors: string[]; warnings: string[] }

export function checkEnv(env: NodeJS.ProcessEnv = process.env): EnvReport {
  const errors: string[] = [], warnings: string[] = [];
  const prod = env.NODE_ENV === 'production';
  if (!env.DATABASE_URL) errors.push('DATABASE_URL is required');
  if (prod) {
    if (!env.APP_ORIGIN || !/^https:\/\/[^/]+$/.test(env.APP_ORIGIN)) errors.push('APP_ORIGIN must be the public https origin without a trailing slash, e.g. https://qurba.example');
    const k = env.NOTES_KEY ? Buffer.from(env.NOTES_KEY, 'base64') : null;
    if (!k || k.length !== 32) errors.push('NOTES_KEY must be 32 random bytes, base64 (openssl rand -base64 32)');
    if (env.MAIL_TRANSPORT === 'dev-console') errors.push('MAIL_TRANSPORT=dev-console is for development only');
    else if (env.MAIL_TRANSPORT === 'smtp') errors.push(...smtpSettingsFromEnv(env).errors);
    else if (env.MAIL_TRANSPORT) errors.push('MAIL_TRANSPORT must be smtp, or unset for no mail');
    if (!env.GOOGLE_CLIENT_ID || !env.GOOGLE_CLIENT_SECRET) warnings.push('Google sign-in is off (GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET not set)');
    if (!env.VAPID_PUBLIC_KEY || !env.VAPID_PRIVATE_KEY) warnings.push('Web Push is off (VAPID_PUBLIC_KEY / VAPID_PRIVATE_KEY not set)');
    if (env.VAPID_SUBJECT) {
      const raw = env.VAPID_SUBJECT.trim();
      const m = /^(?:mailto:[^@\s]+@([^\s@]+)|https:\/\/([^/\s:]+)(?::\d+)?(?:\/.*)?)$/i.exec(raw);
      const host = (m?.[1] ?? m?.[2] ?? '').replace(/\.+$/, '').toLowerCase();
      const tld = host.split('.').pop() ?? '';
      if (!m || !host.includes('.') || tld === 'invalid') {
        errors.push('VAPID_SUBJECT must be a verified domain mailto: or https:// contact and must not use .invalid');
      }
    } else if (env.VAPID_PUBLIC_KEY) {
      warnings.push('VAPID_SUBJECT should be a mailto: or https: contact for the push services');
    }
    if (!env.MAIL_TRANSPORT) warnings.push('No mail provider: verification and reset mails are not sent (the app says so)');
  }
  return { errors, warnings };
}

/** TRUST_PROXY: Express "trust proxy" (default "loopback": Caddy on the same host or in the same container network). */
export function trustProxy(env: NodeJS.ProcessEnv = process.env): string | number | boolean {
  const v = env.TRUST_PROXY ?? 'loopback';
  if (v === 'false') return false;
  if (/^\d+$/.test(v)) return Number(v);
  return v;
}
