// Shared fetch mock for the ParityFounder* acceptance tests (P2: founder flow after the wizard). Synthetic data only.
import { vi } from 'vitest';

export const GROUP = '11111111-1111-4111-8111-111111111111';
export const json = (body: unknown, status = 200) =>
  Promise.resolve(new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } }));

export interface MockOptions {
  /** 'ok' publishes at once; 'pending' answers 202 and the draft stays a draft until `finish()` is called. */
  publish?: 'ok' | 'pending';
}

/** A stateful server: GET draft is null until the first PUT; publish flips the status (unless pending). */
export function stubServer(opts: MockOptions = {}) {
  let saved: Record<string, unknown> | null = null;
  let status: 'draft' | 'published' = 'draft';
  const calls: { method: string; url: string; body?: unknown }[] = [];
  const draft = () => saved && ({
    id: 'a1', kinGroupId: GROUP, subdomainLabel: String(saved.subdomainLabel ?? 'wadi'), addressLocked: status === 'published',
    status, coBranded: true, mandatoryPush: true, hiddenModules: [], entitlementState: 'active',
    publishedRevisionId: status === 'published' ? 'r1' : null, hasUnpublishedDraft: false, ...saved,
  });
  vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const method = init?.method ?? 'GET';
    calls.push({ method, url, body: init?.body ? JSON.parse(String(init.body)) : undefined });
    if (url.endsWith(`/api/family-apps/${GROUP}/draft`)) {
      if (method === 'PUT') { saved = { ...(saved ?? {}), ...JSON.parse(String(init!.body)) }; return json(draft()); }
      return json(draft());
    }
    if (url.endsWith(`/api/family-apps/${GROUP}/publish`)) {
      if (opts.publish === 'pending') return json({ status: 'pending' }, 202);
      status = 'published';
      return json({ appId: 'a1', version: 1, revisionId: 'r1' });
    }
    if (url.endsWith(`/api/groups/${GROUP}`)) return json({ id: GROUP, kind: 'family', name: 'الوادي' });
    if (url.endsWith(`/api/governance/families/${GROUP}`)) return json({ family: GROUP, name: 'الوادي', rules: {}, templates: {} });
    return json({ error: 'not_found' }, 404);
  }));
  return { calls, finish: () => { status = 'published'; } };
}
