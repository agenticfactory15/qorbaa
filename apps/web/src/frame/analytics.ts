import type { PostHog } from 'posthog-js';
import { exceptionProps, isOwnError, recentFailedErrorRef, recentFailedRequestId, redactException, watchApiFailures } from './error-capture';
import { newErrorRef, showErrorRef } from './error-ref';

// Usage analytics (D-098), PostHog, only when VITE_POSTHOG_KEY is set at build time. Privacy first:
// - no autocapture (it would read names on the page), no session recording, no surveys, no extra scripts;
// - page views are sent by route only: tokens and ids in addresses are replaced (/i/<token> → /i/:token);
// - the person is known only by the server's keyed hash (/api/auth/me → analytics), never by name or account id;
// - no personal data is captured, so there is no per-member switch (D-100).

const KEY = import.meta.env.VITE_POSTHOG_KEY as string | undefined;
const HOST = (import.meta.env.VITE_POSTHOG_HOST as string | undefined) || 'https://eu.i.posthog.com';
let ready: Promise<PostHog | null> | null = null;

// These are report labels, not authorization rules. Keep fixed labels aligned with Root.tsx.
// Unknown pages deliberately collapse instead of putting their pathname into analytics.
const STATIC_ROUTES = new Set([
  '/', '/feed', '/join', '/sign-in', '/account', '/profile/complete', '/tree',
  '/tree/family-connections', '/tree/edits', '/tree/quality', '/tree/print', '/tree/changes',
  '/family-settings', '/requests', '/approvals', '/family-setup', '/help/tree-photo',
  '/admin/tree-photo', '/import', '/confirmations', '/invite', '/privacy', '/publish',
  '/family', '/elders', '/tribes', '/ihsan/request', '/ihsan/referrals',
  '/ihsan', '/fund', '/fund/approvals', '/fund/settings', '/sila', '/relatives/city',
  '/gatherings', '/gatherings/new', '/messages', '/games', '/games/abilities',
  '/games/champions', '/games/privacy', '/games/challenge', '/moderation', '/feedback',
  '/admin', '/notifications', '/consents', '/inbox', '/family-app/start',
]);

/** Return only a fixed route label; never preserve an origin, query, fragment, or user input. */
export function route(value: string): string {
  let path = value;
  if (/^https?:\/\//i.test(path)) {
    try { path = new URL(path).pathname; } catch { return '/other'; }
  }
  if (!path.startsWith('/') || path.startsWith('//')) return '/other';
  path = (path.split(/[?#]/, 1)[0] ?? '').replace(/\/+$/, '') || '/';
  if (STATIC_ROUTES.has(path) || /^\/games\/(?:matrix|seq|eagle|color|pattern|rotate)(?:\/play)?$/.test(path)) return path;
  const bearer = /^\/(i|join|reset|verify-email|g|c)\/[^/]+$/.exec(path);
  if (bearer) return '/' + bearer[1] + '/:token';
  if (/^\/f\/[^/]+$/.test(path)) return '/f/:family';
  const record = /^\/(tree|import|post|notes|wafa|card|family|lineage|ihsan\/case|gatherings|messages|games\/challenge)\/[^/]+$/.exec(path);
  if (record) return '/' + record[1] + '/:id';
  if (/^\/family\/[^/]+\/booklet$/.test(path)) return '/family/:id/booklet';
  if (/^\/family\/[^/]+\/in-laws$/.test(path)) return '/family/:id/in-laws';
  return '/other';
}

const ROUTE_PROPS = new Set(['route', '$current_url', '$pathname']);
const PRIVATE_CONTEXT = /(?:url|pathname|referr|campaign|domain|utm_|(?:^|[_$])click_id|(?:^|[_$])(?:gclid|dclid|fbclid|msclkid|ttclid|gbraid|wbraid|twclid|li_fat_id|mc_cid|igshid|rdt_cid|sccid)$|search_keyword|(?:^|[_$])(?:host|title|href|query|hash)$)/i;

type Capture = { event?: string; properties: Record<string, unknown>; $set?: unknown; $set_once?: unknown };

/** Last SDK hook before enqueue/send; also strips person context assembled after sanitize_properties. */
export function redactCapture<T extends Capture>(payload: T | null): T | null {
  if (!payload) return null;
  const { $set: _set, $set_once: _setOnce, ...clean } = payload;
  const properties = Object.fromEntries(Object.entries(payload.properties).flatMap(([key, value]) => {
    if (ROUTE_PROPS.has(key)) return typeof value === 'string' ? [[key, route(value)]] : [];
    if (key === '$set' || key === '$set_once' || PRIVATE_CONTEXT.test(key)) return [];
    return [[key, value]];
  }));
  // Errors (D-300): only the allowed properties, with the message and stack scrubbed again.
  return { ...clean, properties: payload.event === '$exception' ? redactException(properties) : properties } as T;
}

/** Loads PostHog only when a key is configured (it is not in the bundle otherwise). */
function start(): Promise<PostHog | null> {
  if (ready) return ready;
  if (!KEY || typeof window === 'undefined' || import.meta.env.MODE === 'test') return (ready = Promise.resolve(null));
  return (ready = import('posthog-js').then(({ default: posthog }) => {
    posthog.init(KEY, {
      api_host: HOST,
      autocapture: false,
      capture_pageview: false,
      capture_pageleave: false,
      disable_session_recording: true,
      disable_surveys: true,
      disable_external_dependency_loading: true,
      advanced_disable_decide: true,
      person_profiles: 'identified_only',
      persistence: 'localStorage',
      ip: false,
      save_referrer: false,
      store_google: false,
      before_send: redactCapture,
    });
    return posthog;
  }, () => null));
}

/** Called once the session is known, with the server's hash. */
export function identify(analytics: string | null): void {
  void start().then(ph => { if (!ph) return; if (analytics) ph.identify(analytics); });
}

export function pageview(path: string): void {
  void start().then(ph => ph?.capture('$pageview', { $current_url: route(path), route: route(path) }));
}

/** A named event with counts or fixed words only. */
export function track(event: string, props: Record<string, number | boolean | string> = {}): void {
  void start().then(ph => ph?.capture(event, Object.fromEntries(Object.entries(props).filter(([, v]) => typeof v !== 'string' || /^[a-z_]{1,32}$/.test(v)))));
}


// ---------- Error capture (D-300), only when PostHog is configured ----------

let captured = 0;
const seen = new Set<string>();

/** Sends one error to PostHog Error tracking, scrubbed (frame/error-capture.ts). At most 20 per page load. An error
 *  of our own also shows the member its number (D-311): the server error's when it caused it, else a new one. */
export function captureException(err: unknown, handled = false): void {
  const key = err instanceof Error ? `${err.name}:${err.message}` : String(err);
  if (seen.has(key)) return;
  seen.add(key);
  const ref = isOwnError(err) ? recentFailedErrorRef() ?? newErrorRef() : null;
  if (ref && !handled) showErrorRef(ref);
  if (!KEY || captured >= 20) return;
  captured++;
  const page = typeof location === 'undefined' ? '/other' : route(location.pathname);
  void start().then(ph => ph?.capture('$exception', exceptionProps(err, page, recentFailedRequestId(), handled, ref)));
}

/** Called once at startup: unhandled errors and promise rejections, and the request id of failed API calls. */
export function installErrorCapture(): void {
  if (typeof window === 'undefined' || import.meta.env.MODE === 'test') return;
  watchApiFailures(window); // always: the member sees a server error's number even without PostHog (D-311)
  window.addEventListener('error', ev => { if (ev.error || ev.message) captureException(ev.error ?? ev.message); });
  window.addEventListener('unhandledrejection', ev => captureException(ev.reason));
}
