import { createHmac } from 'node:crypto';
import type { Pool } from 'pg';
import { PostHog } from 'posthog-node';

// Usage analytics (D-098). PostHog only when POSTHOG_KEY is set. What leaves the server: an event name, a keyed hash
// of the account id (never the id, a name, a phone or an e-mail) and a few counts or fixed words. No personal data is
// captured, so there is no per-member switch (owner's decision, D-100). Tests and development without a key send nothing.

let client: PostHog | null = null;

export function startAnalytics(_p: Pool): void {
  const key = process.env.POSTHOG_KEY;
  if (!key || process.env.NODE_ENV === 'test' || process.env.VITEST) return;
  client = new PostHog(key, { host: process.env.POSTHOG_HOST || 'https://eu.i.posthog.com', flushAt: 20, flushInterval: 10_000 });
}

export async function stopAnalytics(): Promise<void> { await client?.shutdown(); client = null; }

/** The same client sends server errors to PostHog Error tracking (observability/log.ts, D-300). */
export const analyticsClient = (): PostHog | null => client;

/** The same opaque id the app gets from /api/auth/me, so web and server events join up. */
export function analyticsId(accountId: string): string {
  const salt = process.env.ANALYTICS_SALT || process.env.NOTES_KEY || 'qurba-dev';
  return createHmac('sha256', salt).update(`analytics:${accountId}`).digest('hex').slice(0, 32);
}

type Props = Record<string, number | boolean | string>;
/** Values are kept only when they are numbers, booleans or short fixed words; anything longer is dropped. */
const clean = (p: Props): Props => Object.fromEntries(Object.entries(p).filter(([, v]) => typeof v !== 'string' || /^[a-z_]{1,32}$/.test(v)));

type Captured = { distinctId: string; event: string; properties: Record<string, unknown> };
let testSink: ((e: Captured) => void) | null = null;
/** Tests only: receive every event instead of PostHog (null turns it off). */
export function setTrackSink(s: ((e: Captured) => void) | null): void { testSink = s; }

function capture(distinctId: string, event: string, props: Props): void {
  const e = { distinctId, event, properties: { ...clean(props), $process_person_profile: false } };
  if (testSink) { testSink(e); return; }
  client?.capture(e);
}

export function track(accountId: string | null, event: string, props: Props = {}): void {
  if ((!client && !testSink) || !accountId) return;
  capture(analyticsId(accountId), event, props);
}

/** Events that belong to no member (D-311): the notification worker's heartbeat, a step taken before signing in.
 *  `who` is a fixed word or an opaque id (a request id), never a person. */
export function trackSystem(event: string, props: Props = {}, who = 'qorbaa-api'): void {
  if (!client && !testSink) return;
  capture(who, event, props);
}
