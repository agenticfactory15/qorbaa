// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import { androidPushSignal } from '../platform/androidPushSession';
import { withPreviewApi } from '../platform/previewApi';
import { afterPreviewSignIn, previewLinkPath } from '../platform/previewLinks';

describe('packaged preview API', () => {
  it('passes the invitation check as UTF-8 and reconstructs the response without cookie headers', async () => {
    const expected = { fatherName: 'عبدالله' };
    const bridge = vi.fn<typeof import('../platform/previewApi').previewApi.request>().mockResolvedValue({
      status: 200,
      contentType: 'application/json',
      body: btoa('{"verified":true}'),
    });
    const fetchWeb = vi.fn();
    const response = await withPreviewApi(fetchWeb, bridge)('/api/invites/synthetic/verify', {
      method: 'POST', headers: {
        'content-type': 'application/json',
        cookie: 'must-not-be-forwarded',
        origin: 'https://unrelated.example.test',
      }, body: JSON.stringify(expected),
    });

    const request = bridge.mock.calls[0]?.[0];
    expect(request).toEqual({
      path: '/api/invites/synthetic/verify', method: 'POST', contentType: 'application/json',
      body: Buffer.from(JSON.stringify(expected)).toString('base64'),
    });
    expect(await response.json()).toEqual({ verified: true });
    expect(response.headers.has('set-cookie')).toBe(false);
    expect(fetchWeb).not.toHaveBeenCalled();
  });

  it.each([
    ['POST', '/api/auth/login'],
    ['POST', '/api/auth/logout'],
    ['DELETE', '/api/auth/sessions/synthetic'],
    ['POST', '/api/auth/password/reset'],
    ['POST', '/api/auth/google/android/redeem'],
    ['GET', '/api/auth/google/callback?code=synthetic'],
    ['POST', '/api/join/start'],
    ['POST', '/api/join/answer'],
    ['POST', '/api/invites/synthetic/verify'],
  ])('fences prior push work through %s %s', async (method, path) => {
    const previous = androidPushSignal();
    let complete!: () => void;
    const bridge = vi.fn(() => new Promise<{ status: number; contentType: string; body: string }>(resolve => {
      complete = () => resolve({ status: 200, contentType: 'application/json', body: btoa('{}') });
    }));
    const transition = withPreviewApi(vi.fn(), bridge)(path, { method });
    expect(previous.aborted).toBe(true);
    expect(androidPushSignal().aborted).toBe(true);
    complete();
    await transition;
    expect(previous.aborted).toBe(true);
    expect(androidPushSignal().aborted).toBe(false);
  });

  it('holds a fresh generation until all auth requests settle, including failures', async () => {
    let complete!: () => void;
    const bridge = vi.fn()
      .mockImplementationOnce(() => new Promise(resolve => {
        complete = () => resolve({ status: 200, contentType: 'application/json', body: btoa('{}') });
      }))
      .mockRejectedValueOnce(new Error('offline'));
    const fetch = withPreviewApi(vi.fn(), bridge);
    const original = androidPushSignal();
    const login = fetch('/api/auth/login', { method: 'POST' });
    await expect(fetch('/api/auth/logout', { method: 'POST' })).rejects.toThrow('offline');
    expect(androidPushSignal().aborted).toBe(true);
    expect(original.aborted).toBe(true);
    complete();
    await login;
    expect(androidPushSignal().aborted).toBe(false);
  });

  it('does not fence a read or a Google-link start', async () => {
    const signal = androidPushSignal();
    const bridge = vi.fn(async () => ({ status: 200, contentType: '', body: '' }));
    const fetch = withPreviewApi(vi.fn(), bridge);
    await fetch('/api/auth/me');
    await fetch('/api/auth/google/android/start', { method: 'POST' });
    expect(androidPushSignal()).toBe(signal);
    expect(signal.aborted).toBe(false);
  });

  it('uses normal browser fetch for resources outside the API namespace and refuses an API redirect', async () => {
    const web = vi.fn(async () => new Response('web'));
    const bridge = vi.fn(async () => ({ status: 302, contentType: '', body: '' }));
    const request = withPreviewApi(web, bridge);
    expect(await (await request('/assets/main.js')).text()).toEqual('web');
    expect(await (await request('https://unrelated.example.test/api/auth/me')).text()).toEqual('web');
    expect(bridge).not.toHaveBeenCalled();
    await expect(request('/api/../admin')).rejects.toThrow('Invalid preview API path');
    await expect(request('/api/auth/me')).rejects.toThrow('redirects');
  });
});

describe('preview links and session return', () => {
  const stage = 'https://preview.example.test';
  const post = '/post/00000000-0000-4000-8000-000000000001';
  it('keeps links scoped to the staged host and recognizes the existing verification and recovery routes', () => {
    for (const path of ['/i/synthetic', '/f/family', '/join/synthetic', '/reset/synthetic', '/verify-email/synthetic', post]) {
      expect(previewLinkPath(`${stage}${path}?ignored=1#ignored`, stage)).toEqual(path);
    }
    expect(previewLinkPath(`${stage}/join?family=Qurba&next=https://elsewhere.test&tribe=Example`, stage))
      .toEqual('/join?family=Qurba&tribe=Example');
    for (const url of ['https://qorbaa.com/i/synthetic', `${stage}/admin`, `${stage}/i/a%2Fb`, 'qorbaa://preview.example.test/i/synthetic']) {
      expect(previewLinkPath(url, stage)).toBeNull();
    }
  });

  it('returns to a protected member route after sign-in and uses the account page for other destinations', () => {
    expect(afterPreviewSignIn(`?next=${encodeURIComponent(post)}`)).toEqual(post);
    expect(afterPreviewSignIn('?next=//other.example.test')).toEqual('/account');
    expect(afterPreviewSignIn('?next=/i/synthetic')).toEqual('/account');
  });
});
