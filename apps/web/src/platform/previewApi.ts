import { registerPlugin } from '@capacitor/core';
import { beginAndroidSessionChange, changesAndroidSession } from './androidPushSession';

type NativeRequest = { path: string; method: string; contentType?: string; body?: string };
type NativeResponse = { status: number; contentType: string; body: string };

export const previewApi = registerPlugin<{
  saveImportTemplate(): Promise<{ status: 'saved' | 'cancelled' | 'sign_in' | 'session_changed' | 'busy' | 'error' }>;
  configuration(): Promise<{ origin: string }>;
  openGoogle(options: { state: string }): Promise<void>;
  request(options: NativeRequest): Promise<NativeResponse>;
}>('QurbaApi');

const maxBody = 8 * 1024 * 1024;
function checkAbort(signal: AbortSignal): void {
  if (signal.aborted) throw signal.reason ?? new DOMException('Request aborted', 'AbortError');
}

const apiRequestBase = 'https://packaged.qorbaa.invalid';

/** Fetch callers keep their normal semantics. Cookies and HTTP redirects stay entirely in the native layer. */
export function withPreviewApi(fetchWeb: typeof fetch, requestNative: typeof previewApi.request): typeof fetch {
  return async (input, init) => {
    if (typeof input !== 'string' || !input.startsWith('/api/')) return fetchWeb(input, init);

    const url = new URL(input, apiRequestBase);
    if (url.origin !== apiRequestBase || !url.pathname.startsWith('/api/') || url.hash) {
      throw new TypeError('Invalid preview API path');
    }
    const request = new Request(url, init);
    checkAbort(request.signal);

    const payload: NativeRequest = {
      path: url.pathname + url.search,
      method: request.method,
      contentType: request.headers.get('content-type') ?? undefined,
    };
    if (request.body) {
      const bytes = new Uint8Array(await request.arrayBuffer());
      if (bytes.length > maxBody) throw new TypeError('Preview request is too large');
      let binary = '';
      for (let i = 0; i < bytes.length; i += 8192) {
        binary += String.fromCharCode(...bytes.subarray(i, i + 8192));
      }
      payload.body = btoa(binary);
    }

    checkAbort(request.signal);
    const done = changesAndroidSession(request.method, decodeURIComponent(url.pathname))
      ? beginAndroidSessionChange() : undefined;
    let response: NativeResponse;
    try {
      response = await requestNative(payload);
    } finally {
      done?.();
    }
    checkAbort(request.signal);
    if (response.status >= 300 && response.status < 400) throw new TypeError('Preview API redirects are disabled');

    const noBody = request.method === 'HEAD' || response.status === 204 || response.status === 205;
    const body = noBody ? null : Uint8Array.from(atob(response.body), byte => byte.charCodeAt(0));
    return new Response(body, {
      status: response.status,
      headers: response.contentType ? { 'content-type': response.contentType } : {},
    });
  };
}
