import { webcrypto } from 'node:crypto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { androidGoogleTicket, finishAndroidGoogle, openAndroidGoogle } from '../platform/androidGoogle';
import { redeemAndroidGoogle, startAndroidGoogle } from '../auth/api';
import { previewApi } from '../platform/previewApi';

vi.mock('../auth/api', () => ({
  ApiError: class extends Error {},
  startAndroidGoogle: vi.fn(),
  redeemAndroidGoogle: vi.fn(),
}));
vi.mock('../platform/previewApi', () => ({ previewApi: { openGoogle: vi.fn() } }));

const state = 'a'.repeat(43);
const ticket = 'b'.repeat(43);

afterEach(() => {
  vi.clearAllMocks();
  vi.unstubAllGlobals();
  localStorage.clear();
  history.replaceState(null, '', '/');
});

describe('Android Google sign-in', () => {
  it('opens Chrome with only the state and redeems the ticket with the proof from the original app', async () => {
    vi.stubGlobal('crypto', webcrypto);
    vi.mocked(startAndroidGoogle).mockResolvedValue({ state });
    vi.mocked(redeemAndroidGoogle).mockResolvedValue({ mode: 'signin' });
    const destination = '/post/3afbc671-8ff5-4531-b307-17b2d8582a6a';
    history.replaceState(null, '', `/sign-in?next=${encodeURIComponent(destination)}`);

    await openAndroidGoogle('signin');
    expect(startAndroidGoogle).toHaveBeenCalledWith('signin', expect.stringMatching(/^[A-Za-z0-9_-]{43}$/));
    expect(previewApi.openGoogle).toHaveBeenCalledWith({ state });
    expect(await finishAndroidGoogle(ticket)).toBe(destination);
    expect(redeemAndroidGoogle).toHaveBeenCalledWith(ticket, expect.stringMatching(/^[A-Za-z0-9_-]{43}$/));
    const proof = vi.mocked(redeemAndroidGoogle).mock.calls[0]?.[1];
    expect(proof).not.toBe(vi.mocked(startAndroidGoogle).mock.calls[0]?.[1]);
    expect(await finishAndroidGoogle(ticket)).toBeNull();
    expect(redeemAndroidGoogle).toHaveBeenCalledTimes(1);
  });

  it('keeps the production and staging return schemes separate', () => {
    expect(androidGoogleTicket(`qorbaa://auth/google?ticket=${ticket}`, 'https://qorbaa.com')).toBe(ticket);
    expect(androidGoogleTicket(`qorbaa-preview://auth/google?ticket=${ticket}`, 'https://qorbaa.com')).toBeNull();
    expect(androidGoogleTicket(`qorbaa://auth/other?ticket=${ticket}`, 'https://qorbaa.com')).toBeNull();
  });
});
