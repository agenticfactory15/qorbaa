import type { PostHog } from 'posthog-js';

// Usage analytics (D-098), PostHog, only when VITE_POSTHOG_KEY is set at build time. Privacy first:
// - no autocapture (it would read names on the page), no session recording, no surveys, no extra scripts;
// - page views are sent by route only: tokens and ids in addresses are replaced (/i/<token> → /i/:token);
// - the person is known only by the server's keyed hash (/api/auth/me → analytics), never by name or account id;
// - a member who opts out (privacy page) sends nothing.

const KEY = import.meta.env.VITE_POSTHOG_KEY as string | undefined;
const HOST = (import.meta.env.VITE_POSTHOG_HOST as string | undefined) || 'https://eu.i.posthog.com';
let ready: Promise<PostHog | null> | null = null;

/** /i/<token>, /join/<token>, /reset/<token>, /verify-email/<token>, and any uuid → placeholders. */
export function route(path: string): string {
  return path
    .replace(/^\/(i|join|reset|verify-email)\/[A-Za-z0-9_-]+/, '/$1/:token')
    .replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g, ':id')
    .replace(/\?.*$/, '');
}

const URL_KEYS = ['$current_url', '$pathname', '$referrer', '$initial_current_url', '$initial_pathname', '$initial_referrer', '$referring_domain', '$initial_referring_domain'];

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
      sanitize_properties: props => {
        for (const k of URL_KEYS) {
          const v = props[k];
          if (typeof v === 'string') props[k] = v.startsWith('http') ? (() => { try { const u = new URL(v); return `${u.origin}${route(u.pathname)}`; } catch { return ''; } })() : route(v);
        }
        return props;
      },
    });
    return posthog;
  }, () => null));
}

/** Called once the session is known: the server's hash, or null when he opted out. */
export function identify(analytics: string | null): void {
  void start().then(ph => { if (!ph) return; if (analytics) { ph.opt_in_capturing(); ph.identify(analytics); } else ph.opt_out_capturing(); });
}

export function pageview(path: string): void {
  void start().then(ph => ph?.capture('$pageview', { $current_url: `${location.origin}${route(path)}`, route: route(path) }));
}

/** A named event with counts or fixed words only. */
export function track(event: string, props: Record<string, number | boolean | string> = {}): void {
  void start().then(ph => ph?.capture(event, Object.fromEntries(Object.entries(props).filter(([, v]) => typeof v !== 'string' || /^[a-z_]{1,32}$/.test(v)))));
}

export function optOut(v: boolean): void { void start().then(ph => { if (!ph) return; if (v) ph.opt_out_capturing(); else ph.opt_in_capturing(); }); }
