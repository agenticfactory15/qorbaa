import { track, trackSystem } from '../analytics/analytics';
import type { WorkContext } from './context';

// The key services, followed end to end on the server (D-311). Each request to one of these routes sends one
// `flow_step` event to PostHog with the flow, the step, the outcome and, when refused, the server's own error word
// (`family_exists`, `wrong_answer`). Nothing else: no ids from the address, no names, no text. The events carry the
// member's opaque analytics id, so the funnels in PostHog join them with the app's own screen events; a step taken
// before signing in carries no member and counts only in totals.
//
// Outcome: ok (2xx/3xx), refused (4xx: the app said no, as designed), denied (401/403), limited (429), failed (5xx).

type Step = { flow: string; step: string };
const FLOWS: Record<string, Step> = {
  // Create a family (founding) and bring its tree in
  'POST /join/start': { flow: 'create_family', step: 'start' },
  'POST /imports/:id/plan': { flow: 'import_tree', step: 'plan' },
  'POST /imports/:id/commit': { flow: 'import_tree', step: 'commit' },
  // Create and publish the family app, then install it
  'PUT /family-apps/:groupId/draft': { flow: 'family_app', step: 'draft_saved' },
  'POST /family-apps/:groupId/publish': { flow: 'family_app', step: 'publish' },
  'PUT /account/selected-app': { flow: 'family_app', step: 'select_app' },
  'POST /push/subscribe': { flow: 'notifications', step: 'subscribe' },
  'POST /push/test': { flow: 'notifications', step: 'test' },
  // Invite relatives, and answer an invitation
  'POST /persons/invite': { flow: 'invite', step: 'prepare' },
  'POST /persons/:id/invite': { flow: 'invite', step: 'prepare' },
  'POST /family/share': { flow: 'invite', step: 'family_link' },
  'POST /invites/:token/verify': { flow: 'invite', step: 'verify' },
  'POST /invites/:token/not-me': { flow: 'invite', step: 'not_me' },
  'POST /invites/:token/relatives-confirm': { flow: 'invite', step: 'relatives_confirm' },
  // Join a family without a personal invitation
  'POST /join/match': { flow: 'join', step: 'match' },
  'POST /join/claim': { flow: 'join', step: 'claim' },
  'POST /join/claim-child': { flow: 'join', step: 'claim_child' },
  'POST /join/answer': { flow: 'join', step: 'answer' },
  'POST /claims/:id/vote': { flow: 'join', step: 'vote' },
  'POST /claims/:id/not-him': { flow: 'join', step: 'not_him' },
  // Add a relative, and the confirmations it can need
  'POST /persons/:id/relatives/preview': { flow: 'add_relative', step: 'preview' },
  'POST /persons/:id/relatives': { flow: 'add_relative', step: 'save' },
  'POST /persons/:id/relatives/batch': { flow: 'add_relative', step: 'batch' },
  'POST /persons/link-requests/:id/answer': { flow: 'add_relative', step: 'link_answer' },
  'POST /changes/:id/answer': { flow: 'add_relative', step: 'confirm_answer' },
  'POST /governance/requests/:id/vote': { flow: 'add_relative', step: 'approval_vote' },
  // Messages and posts
  'POST /threads': { flow: 'messages', step: 'start' },
  'POST /threads/:id/messages': { flow: 'messages', step: 'send' },
  'POST /posts': { flow: 'posts', step: 'publish' },
};

export function flowOf(method: string | undefined, route: string | undefined): Step | null {
  if (!method || !route) return null;
  return FLOWS[`${method} ${route.replace(/^\/api(?=\/)/, '')}`] ?? null;
}

export function outcomeOf(status: number): 'ok' | 'refused' | 'denied' | 'limited' | 'failed' {
  if (status >= 500) return 'failed';
  if (status === 429) return 'limited';
  if (status === 401 || status === 403) return 'denied';
  return status >= 400 ? 'refused' : 'ok';
}

/** Called once per finished request (request-log.ts). */
export function trackFlow(ctx: WorkContext, status: number): void {
  const f = flowOf(ctx.method, ctx.route);
  if (!f) return;
  const props = {
    flow: f.flow, step: f.step, outcome: outcomeOf(status), status,
    duration_ms: Date.now() - ctx.startedAt,
    ...(status >= 400 && ctx.errorCode ? { error: ctx.errorCode } : {}),
  };
  if (ctx.accountId) track(ctx.accountId, 'flow_step', props);
  else trackSystem('flow_step', { ...props, signed_in: false }, `anon:${ctx.requestId}`);
}
