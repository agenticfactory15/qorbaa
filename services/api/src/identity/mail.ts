// Email sending sits behind this adapter (D-041: the provider and its hosting are not chosen yet).
// Until a provider is configured, NO mail is sent: the API says so (emailSent: false) and the app tells the member honestly.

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

export function mailSenderFromEnv(env = process.env): MailSender {
  if (env.MAIL_TRANSPORT === 'dev-console') {
    if (env.NODE_ENV === 'production') throw new Error('MAIL_TRANSPORT=dev-console is not allowed in production');
    return new DevConsoleMailSender();
  }
  return new NoMailSender();
}

/** Public origin for links in mails and for the Google redirect (e.g. https://qurba.example). */
export const appOrigin = (env = process.env): string => (env.APP_ORIGIN ?? 'http://localhost:5173').replace(/\/+$/, '');
