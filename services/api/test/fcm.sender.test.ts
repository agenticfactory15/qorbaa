import { generateKeyPairSync } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import { androidPushSenderFromEnv, FcmSender } from '../src/push/fcm.sender';

describe('Android FCM sender', () => {
  it('uses the FCM scope and sends only an opaque binding and app route', async () => {
    const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
    const http = vi.fn<typeof fetch>();
    http.mockResolvedValueOnce(Response.json({ access_token: 'synthetic-access-token', expires_in: 3600 }));
    http.mockResolvedValueOnce(Response.json({ name: 'synthetic-message' }));
    http.mockResolvedValueOnce(Response.json({ error: { details: [{ errorCode: 'UNREGISTERED' }] } }, { status: 404 }));
    const sender = new FcmSender('qorbaa-test', 'sender@example.test', privateKey, http);
    const device = { token: 'synthetic-token', binding: 'synthetic-binding' };
    expect(await sender.send(device, 'inbox')).toBe('ok');
    expect(await sender.send(device, 'test')).toBe('gone');
    expect(http).toHaveBeenCalledTimes(3);
    const [oauthUrl, oauthRequest] = http.mock.calls[0]!;
    expect(oauthUrl).toBe('https://oauth2.googleapis.com/token');
    const assertion = (oauthRequest?.body as URLSearchParams).get('assertion')!.split('.')[1]!;
    expect(JSON.parse(Buffer.from(assertion, 'base64url').toString('utf8'))).toMatchObject({
      scope: 'https://www.googleapis.com/auth/firebase.messaging', aud: oauthUrl,
    });
    const [sendUrl, sendRequest] = http.mock.calls[1]!;
    expect(sendUrl).toBe('https://fcm.googleapis.com/v1/projects/qorbaa-test/messages:send');
    expect(JSON.parse(String(sendRequest?.body))).toEqual({
      message: { token: device.token, data: { route: 'inbox', binding: device.binding }, android: { priority: 'high', ttl: '600s' } },
    });
  });

  it('requires explicit lowercase on as well as valid credentials; only mocked HTTP can be used here', async () => {
    const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
    const config = Buffer.from(JSON.stringify({
      project_id: 'qorbaa-test', client_email: 'sender@example.test',
      private_key: privateKey.export({ type: 'pkcs8', format: 'pem' }),
    })).toString('base64');
    const http = vi.fn<typeof fetch>();
    vi.stubGlobal('fetch', http);
    try {
      for (const value of [undefined, '', 'off', 'true', 'ON', 'unexpected']) {
        const sender = androidPushSenderFromEnv({ FCM_ENABLED: value, FCM_SERVICE_ACCOUNT_B64: config });
        expect(sender.enabled).toBe(false);
        expect(await sender.send({ token: 'synthetic-token', binding: 'synthetic-binding' }, 'test')).toBe('error');
      }
      expect(androidPushSenderFromEnv({ FCM_ENABLED: 'on' }).enabled).toBe(false);
      expect(androidPushSenderFromEnv({ FCM_ENABLED: 'on', FCM_SERVICE_ACCOUNT_B64: 'invalid' }).enabled).toBe(false);
      expect(http).not.toHaveBeenCalled();
      http.mockResolvedValueOnce(Response.json({ access_token: 'synthetic-access-token', expires_in: 3600 }));
      http.mockResolvedValueOnce(Response.json({ name: 'synthetic-message' }));
      const sender = androidPushSenderFromEnv({ FCM_ENABLED: 'on', FCM_SERVICE_ACCOUNT_B64: config });
      expect(sender.enabled).toBe(true);
      expect(await sender.send({ token: 'synthetic-token', binding: 'synthetic-binding' }, 'test')).toBe('ok');
      expect(http).toHaveBeenCalledTimes(2);
    } finally { vi.unstubAllGlobals(); }
  });
});
