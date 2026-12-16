// Email sending sits behind this adapter. D-301: the owner chose Resend through its SMTP relay; any SMTP service works
// by changing the settings only (SMTP_HOST, SMTP_PORT, SMTP_USER, SMTP_PASS, MAIL_FROM).
// Until a transport is configured, NO mail is sent: the API says so (emailSent: false) and the app tells the member honestly.
// Only the recipient's address and the message (its link) leave the server; nothing else about the member.

import { createTransport } from 'nodemailer';

export const MAIL_SENDER = Symbol('MAIL_SENDER');

export type MailKind = 'verify' | 'reset';

export interface MailSender {
  /** True only if the message was handed to a real transport. Only the address and the link leave the server. */
  readonly enabled: boolean;
  send(to: string, kind: MailKind, link: string): Promise<boolean>;
}

/** Default: no provider chosen. Sends nothing. */
export class NoMailSender implements MailSender {
  readonly enabled = false;
  async send(): Promise<boolean> { return false; }
}

/** Development only (MAIL_TRANSPORT=dev-console): prints the link to the server console. Refused in production. */
export class DevConsoleMailSender implements MailSender {
  readonly enabled = true;
  async send(to: string, kind: MailKind, link: string): Promise<boolean> {
    console.log(`[dev mail] ${kind} → ${to}: ${link}`); // console-ok: development-only sender, refused in production
    return true;
  }
}

export interface MailMessage { subject: string; text: string; html: string }

const escapeHtml = (s: string): string =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');

/** The Arabic messages (UX-SPEC §5: warm, short, second person, honest). Plain text and a small right-to-left HTML part. */
export function composeMail(kind: MailKind, link: string): MailMessage {
  const c = kind === 'reset'
    ? {
        subject: 'رابط تغيير كلمة المرور في قربى',
        lines: ['طلبتَ تغيير كلمة المرور لحسابك في قربى.', 'افتح الرابط واختر كلمة مرور جديدة. يعمل الرابط مرة واحدة خلال ساعة.'],
        button: 'اختر كلمة مرور جديدة',
        after: 'إن لم تطلب ذلك فتجاهل هذه الرسالة، وتبقى كلمة مرورك كما هي.',
      }
    : {
        subject: 'أكّد بريدك في قربى',
        lines: ['أضفتَ هذا البريد لتدخل به إلى قربى.', 'افتح الرابط لتأكيده، فيصلك عليه رابط الاسترجاع إن نسيت كلمة المرور. يعمل الرابط خلال ثلاثة أيام.'],
        button: 'أكّد بريدي',
        after: 'إن لم تضف هذا البريد فتجاهل هذه الرسالة.',
      };
  const text = [...c.lines, '', link, '', c.after, '', 'قربى'].join('\n');
  const a = escapeHtml(link);
  const html = `<!doctype html><html lang="ar" dir="rtl"><body style="font-family:Tahoma,Arial,sans-serif;line-height:1.8;direction:rtl;text-align:right">`
    + c.lines.map(l => `<p>${escapeHtml(l)}</p>`).join('')
    + `<p><a href="${a}">${escapeHtml(c.button)}</a></p>`
    + `<p dir="ltr" style="text-align:left;word-break:break-all">${a}</p>`
    + `<p>${escapeHtml(c.after)}</p><p>قربى</p></body></html>`;
  return { subject: c.subject, text, html };
}

/** What the SMTP sender needs from a transport (nodemailer's, or a stand-in in tests). */
export interface MailTransport { sendMail(message: { from: string; to: string; subject: string; text: string; html: string }): Promise<unknown> }

/** Sends through an SMTP service. A failure returns false and is logged without the address or the provider's text. */
export class SmtpMailSender implements MailSender {
  readonly enabled = true;
  constructor(private readonly transport: MailTransport, private readonly from: string) {}

  async send(to: string, kind: MailKind, link: string): Promise<boolean> {
    try {
      await this.transport.sendMail({ from: this.from, to, ...composeMail(kind, link) });
      return true;
    } catch (e) {
      // The provider's message can quote the recipient, so only its codes are logged.
      const x = e as { code?: unknown; responseCode?: unknown };
      console.error(`mail send failed: kind=${kind} code=${String(x?.code ?? 'unknown')} response=${String(x?.responseCode ?? '-')}`); // console-ok: no address or provider text
      return false;
    }
  }
}

export interface SmtpSettings { host: string; port: number; user: string; pass: string; from: string }

/** Reads and checks the SMTP settings. Returns the problems found; never echoes a secret. */
export function smtpSettingsFromEnv(env: NodeJS.ProcessEnv = process.env): { settings: SmtpSettings | null; errors: string[] } {
  const errors: string[] = [];
  const host = (env.SMTP_HOST ?? '').trim();
  const port = Number(env.SMTP_PORT ?? '587');
  const user = env.SMTP_USER ?? '';
  const pass = env.SMTP_PASS ?? '';
  const from = (env.MAIL_FROM ?? '').trim();
  if (!/^[a-z0-9.-]+\.[a-z]{2,}$/i.test(host)) errors.push('SMTP_HOST must be the provider\'s SMTP host name, e.g. smtp.resend.com');
  if (![465, 587, 2465, 2587].includes(port)) errors.push('SMTP_PORT must be 465 or 2465 (TLS), or 587 or 2587 (STARTTLS)');
  if (!user) errors.push('SMTP_USER is required with MAIL_TRANSPORT=smtp');
  if (!pass) errors.push('SMTP_PASS is required with MAIL_TRANSPORT=smtp');
  if (!/<[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+>$|^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(from)) errors.push('MAIL_FROM must be a sender address on the verified domain, e.g. قربى <no-reply@qorbaa.com>');
  return { settings: errors.length ? null : { host, port, user, pass, from }, errors };
}

export function mailSenderFromEnv(env = process.env): MailSender {
  if (env.MAIL_TRANSPORT === 'dev-console') {
    if (env.NODE_ENV === 'production') throw new Error('MAIL_TRANSPORT=dev-console is not allowed in production');
    return new DevConsoleMailSender();
  }
  if (env.MAIL_TRANSPORT === 'smtp') {
    const { settings: s, errors } = smtpSettingsFromEnv(env);
    if (!s) throw new Error(`MAIL_TRANSPORT=smtp: ${errors.join('; ')}`);
    const implicitTls = s.port === 465 || s.port === 2465;
    const transport = createTransport({
      host: s.host, port: s.port, secure: implicitTls, requireTLS: !implicitTls,
      auth: { user: s.user, pass: s.pass },
      tls: { minVersion: 'TLSv1.2' },
      // Short limits so a slow provider cannot hold a request for long.
      connectionTimeout: 10_000, greetingTimeout: 10_000, socketTimeout: 15_000,
    });
    return new SmtpMailSender(transport, s.from);
  }
  return new NoMailSender();
}

/** Public origin for links in mails and for the Google redirect (e.g. https://qurba.example). */
export const appOrigin = (env = process.env): string => (env.APP_ORIGIN ?? 'http://localhost:5173').replace(/\/+$/, '');
