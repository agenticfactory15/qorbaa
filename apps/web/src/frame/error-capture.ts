import { ERROR_REF_PATTERN, showErrorRef } from './error-ref';
// Web error capture (D-300). Unhandled errors and promise rejections go to PostHog Error tracking as `$exception`,
// only when PostHog is configured (frame/analytics.ts), with no session recording and no extra scripts. What leaves
// the browser: the error's class, its message after the scrubber (no Arabic text, e-mail, phone or other long digit
// run, id, token, IP address or URL path), code locations in the app's own bundle (no host, so no family app name),
// the page's route label, the release and environment, and the request id of the app's last failed API call, so the
// server's record of that request can be found. Capped per page load.

const ARABIC = /[؀-ۿݐ-ݿࢠ-ࣿﭐ-﷿ﹰ-﻿]+(?:[\s‌‏؜]+[؀-ۿݐ-ݿࢠ-ࣿﭐ-﷿ﹰ-﻿]+)*/g;
const EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;
const URL_RE = /\b(?:https?|wss?):\/\/[^\s"'<>)]+/gi;
const UUID = /\b[0-9a-f]{8}-?[0-9a-f]{4}-?[0-9a-f]{4}-?[0-9a-f]{4}-?[0-9a-f]{12}\b/gi;
const JWT = /\beyJ[A-Za-z0-9_-]{5,}\.[A-Za-z0-9_-]{5,}\.[A-Za-z0-9_-]*/g;
const TOKEN = /\b[A-Za-z0-9_\-+/=]{24,}\b/g;
const IPV4 = /\b(?:\d{1,3}\.){3}\d{1,3}\b/g;
const DIGITS = /\+?\d(?:[\d\s().-]{4,}\d)/g;
const QUOTED = /(["'`«])([^"'`»\n]{0,200})(["'`»])/g;
const IDENTIFIER = /^[a-z_$][\w$.]{0,62}$/;

/** Same rules as the API's scrubber (services/api/src/observability/scrub.ts). */
export function scrubText(input: unknown, max = 300): string {
  let s = typeof input === 'string' ? input : input == null ? '' : String(input);
  s = s.slice(0, 4 * max);
  s = s.replace(URL_RE, '‹url›').replace(EMAIL, '‹email›').replace(JWT, '‹token›').replace(UUID, '‹id›').replace(IPV4, '‹ip›')
    .replace(ARABIC, '‹ar›')
    .replace(QUOTED, (_m, a: string, body: string, b: string) => (IDENTIFIER.test(body) ? `${a}${body}${b}` : `${a}‹q›${b}`))
    .replace(TOKEN, m => (/^[a-z_]+$/i.test(m) ? m : '‹token›'))
    .replace(DIGITS, m => (m.replace(/\D/g, '').length >= 6 ? '‹num›' : m));
  return s.length > max ? s.slice(0, max) + '…' : s;
}

export interface Frame { platform: 'web:javascript'; function: string; filename: string; lineno: number; colno: number; in_app: boolean }

// Chrome/Edge: "    at fn (https://host/assets/index-ab12.js:1:2345)"; Safari/Firefox: "fn@https://host/assets/index-ab12.js:1:2345".
const FRAME = /^\s*(?:at (?:(.+?) \()?|(.*?)@)(.+?):(\d+):(\d+)\)?\s*$/;

/** Only frames in the app's own bundle (/assets/*.js, /sw.js), by path without host. Everything else is dropped. */
export function scrubStack(stack: unknown, limit = 30): Frame[] {
  if (typeof stack !== 'string') return [];
  const out: Frame[] = [];
  for (const line of stack.split('\n')) {
    const m = FRAME.exec(line);
    if (!m) continue;
    let path = m[3]!;
    try { path = new URL(path).pathname; } catch { /* already a path */ }
    if (!/^\/(?:assets\/[\w.-]{1,120}\.js|sw\.js|registerSW\.js)$/.test(path)) continue;
    const fn = (m[1] ?? m[2] ?? '').trim();
    out.push({ platform: 'web:javascript', function: /^[\w$.<>\[\] ]{1,120}$/.test(fn) ? fn : '<anonymous>', filename: path, lineno: Number(m[4]), colno: Number(m[5]), in_app: true });
    if (out.length >= limit) break;
  }
  return out;
}

const RELEASE = (import.meta.env.VITE_QURBA_RELEASE as string | undefined) || 'dev';

type Props = Record<string, unknown>;

/** The `$exception` properties for one error. `page` is a route label from analytics.route(). */
export function exceptionProps(err: unknown, page: string, requestId: string | null, handled = false, errorRef: string | null = null): Props {
  const e = err instanceof Error ? err : new Error(typeof err === 'string' ? err : 'non_error_rejection');
  const type = /^[A-Za-z_$][\w$]{0,60}$/.test(e.name) ? e.name : 'Error';
  return {
    $exception_list: [{
      type,
      value: scrubText(e.message),
      mechanism: { handled, synthetic: !(err instanceof Error), type: 'generic' },
      stacktrace: { type: 'raw', frames: scrubStack(e.stack).reverse() },
    }],
    $exception_level: 'error',
    service: 'qorbaa-web',
    release: RELEASE,
    environment: import.meta.env.MODE,
    route: page,
    ...(requestId ? { request_id: requestId } : {}),
    ...(errorRef ? { error_ref: errorRef } : {}),
  };
}

/** Last line of defence in the SDK hook: an `$exception` keeps only these properties, re-scrubbed. */
export function redactException(props: Props): Props {
  const list = Array.isArray(props.$exception_list) ? props.$exception_list as Array<Record<string, unknown>> : [];
  const keep = ['$exception_level', 'service', 'release', 'environment', 'route', 'request_id', 'error_ref', '$current_url', '$pathname', '$lib', '$lib_version',
    'distinct_id', 'token', '$session_id', '$window_id', '$device_id', '$insert_id', '$time', '$browser', '$browser_version', '$os', '$os_version',
    '$device_type', '$screen_width', '$screen_height', '$process_person_profile'];
  return {
    ...Object.fromEntries(Object.entries(props).filter(([k, v]) => keep.includes(k) && (typeof v !== 'string' || /^[\w:./ -]{0,80}$/.test(v)))),
    $exception_list: list.slice(0, 3).map(x => {
      const st = x.stacktrace as { frames?: unknown } | undefined;
      const frames = Array.isArray(st?.frames) ? (st!.frames as Frame[]).filter(f => /^\/(?:assets\/[\w.-]+\.js|sw\.js|registerSW\.js)$/.test(String(f?.filename))) : [];
      return {
        type: /^[A-Za-z_$][\w$]{0,60}$/.test(String(x.type)) ? x.type : 'Error',
        value: scrubText(x.value),
        mechanism: x.mechanism,
        stacktrace: { type: 'raw', frames },
      };
    }),
  };
}

// ---------- request id of the last failed API call ----------

let lastFailure: { id: string; at: number; ref: string | null } | null = null;

/** Wraps fetch once to remember the `x-request-id` of the last API call that failed (status 500 and up). */
export function watchApiFailures(w: { fetch: typeof fetch }): void {
  const original = w.fetch.bind(w);
  if ((original as unknown as { __qurbaWatched?: boolean }).__qurbaWatched) return;
  const wrapped = (async (...args: Parameters<typeof fetch>) => {
    const res = await original(...args);
    if (res.status >= 500) {
      const id = res.headers.get('x-request-id');
      const ref = res.headers.get('x-error-ref');
      const okRef = ref && ERROR_REF_PATTERN.test(ref) ? ref : null;
      if (id && /^[A-Za-z0-9_-]{8,64}$/.test(id)) lastFailure = { id, at: Date.now(), ref: okRef };
      if (okRef) showErrorRef(okRef); // D-311: the member sees the number of this server error
    }
    return res;
  }) as typeof fetch;
  (wrapped as unknown as { __qurbaWatched: boolean }).__qurbaWatched = true;
  w.fetch = wrapped;
}

export function recentFailedRequestId(now = Date.now()): string | null {
  return lastFailure && now - lastFailure.at < 60_000 ? lastFailure.id : null;
}

/** D-311: the number of the last server error, if it was within a minute (so an app error it caused shares it). */
export function recentFailedErrorRef(now = Date.now()): string | null {
  return lastFailure && now - lastFailure.at < 60_000 ? lastFailure.ref : null;
}

/** D-311: an app error that is ours (its stack has a frame in our own files) is shown with a number; a browser
 *  extension's error or a bare message is not. */
export const isOwnError = (err: unknown): boolean => err instanceof Error && scrubStack(err.stack).length > 0;

export function resetErrorCaptureForTests(): void { lastFailure = null; }
