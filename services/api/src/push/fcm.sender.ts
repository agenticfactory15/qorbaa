import { createPrivateKey, sign, type KeyObject } from 'node:crypto';

export const ANDROID_PUSH_SENDER = Symbol('ANDROID_PUSH_SENDER');
export type AndroidPushRoute = 'inbox' | 'test';
export type AndroidPushDevice = { token: string; binding: string };
type Delivery = 'ok' | 'gone' | 'error';
export interface AndroidPushSender {
  readonly enabled: boolean;
  send(device: AndroidPushDevice, route: AndroidPushRoute): Promise<Delivery>;
}

const TOKEN_URL = 'https://oauth2.googleapis.com/token';
const SCOPE = 'https://www.googleapis.com/auth/firebase.messaging';
const encode = (value: object) => Buffer.from(JSON.stringify(value)).toString('base64url');

export class FcmSender implements AndroidPushSender {
  readonly enabled = true;
  private value: { token: string; expires: number } | null = null;
  private refresh: Promise<string> | null = null;

  constructor(private readonly project: string, private readonly email: string, private readonly key: KeyObject, private readonly http: typeof fetch = fetch) {}

  private async issueToken(): Promise<string> {
    const iat = Math.floor(Date.now() / 1000);
    const claims = encode({ iss: this.email, scope: SCOPE, aud: TOKEN_URL, iat, exp: iat + 3600 });
    const message = `${encode({ alg: 'RS256', typ: 'JWT' })}.${claims}`;
    const assertion = `${message}.${sign('RSA-SHA256', Buffer.from(message), this.key).toString('base64url')}`;
    const response = await this.http(TOKEN_URL, {
      method: 'POST', signal: AbortSignal.timeout(8000), redirect: 'error',
      body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion }),
    });
    if (!response.ok) throw new Error('FCM credentials unavailable');
    const result = await response.json() as { access_token?: unknown; expires_in?: unknown };
    if (typeof result.access_token !== 'string' || typeof result.expires_in !== 'number') throw new Error('Invalid FCM credentials response');
    this.value = { token: result.access_token, expires: Date.now() + result.expires_in * 1000 };
    return this.value.token;
  }

  private accessToken(): Promise<string> {
    if (this.value && this.value.expires > Date.now() + 60_000) return Promise.resolve(this.value.token);
    return this.refresh ??= this.issueToken().finally(() => { this.refresh = null; });
  }

  async send(device: AndroidPushDevice, route: AndroidPushRoute): Promise<Delivery> {
    try {
      const token = await this.accessToken();
      const result = await this.http(`https://fcm.googleapis.com/v1/projects/${this.project}/messages:send`, {
        method: 'POST', signal: AbortSignal.timeout(8000), redirect: 'error',
        headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
        body: JSON.stringify({ message: {
          token: device.token,
          data: { route, binding: device.binding },
          android: { priority: 'high', ttl: '600s' },
        } }),
      });
      if (result.ok) return 'ok';
      if (result.status === 401) this.value = null;
      if (result.status === 404) {
        const body = await result.json() as { error?: { details?: { errorCode?: string }[] } };
        if (body.error?.details?.some(d => d.errorCode === 'UNREGISTERED')) return 'gone';
      }
      return 'error';
    } catch { return 'error'; }
  }
}

const disabledAndroidPush: AndroidPushSender = { enabled: false, async send() { return 'error'; } };

export function androidPushSenderFromEnv(env = process.env): AndroidPushSender {
  // A configured credential is not approval to send. Read the explicit switch when the API starts.
  if (env.FCM_ENABLED !== 'on') return disabledAndroidPush;
  try {
    const cfg = JSON.parse(Buffer.from(env.FCM_SERVICE_ACCOUNT_B64 ?? '', 'base64').toString('utf8')) as Record<string, unknown>;
    if (typeof cfg.project_id === 'string' && /^[a-z][a-z0-9-]{4,61}[a-z0-9]$/.test(cfg.project_id)
      && typeof cfg.client_email === 'string' && typeof cfg.private_key === 'string') {
      return new FcmSender(cfg.project_id, cfg.client_email, createPrivateKey(cfg.private_key));
    }
  } catch { /* an unconfigured provider stays unavailable */ }
  return disabledAndroidPush;
}
