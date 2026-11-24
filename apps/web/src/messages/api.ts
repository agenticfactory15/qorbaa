// D-124: conversations about one subject, and general needs; private messages between relatives (owner, 2026-11-24)
// (services/api/src/messages).
import { ApiError } from '../auth/api';

export type Context = 'direct' | 'need' | 'gathering' | 'kin';
/** personId: only for a relative who wrote with his name (a hidden sender has none, by design). */
export interface ThreadRow { id: string; context: Context; contextId: string | null; title: string; with: string; withNamed: boolean; personId: string | null; meNamed: boolean; last: { body: string; mine: boolean; at: string } | null; unread: boolean }
export interface ThreadView { id: string; context: Context; contextId: string | null; title: string; with: string; withNamed: boolean; personId: string | null; meNamed: boolean; messages: { id: string; mine: boolean; body: string; at: string }[] }
export interface Recipient { personId: string; name: string }
export type NeedKind = 'job' | 'loan' | 'transport' | 'other';
export interface Need { id: string; kind: NeedKind; kindName: string; title: string; note: string | null; state: string; audience: string; showName: boolean; mine: boolean; requester: string; createdAt: string; offers?: number }

async function call<T>(path: string, method = 'GET', body?: unknown): Promise<T> {
  let r: Response;
  try { r = await fetch(`/api/${path}`, { method, credentials: 'same-origin', headers: { 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) }); } catch { throw new ApiError(0, 'offline'); }
  const json = (await r.json().catch(() => null)) as { error?: string } | null;
  if (!r.ok) throw new ApiError(r.status, json?.error ?? `http_${r.status}`);
  return json as T;
}
export const threads = (scope?: 'kin' | 'subjects') => call<ThreadRow[]>(scope ? `threads?scope=${scope}` : 'threads');
export const unreadThreads = () => call<{ unread: number }>('threads/unread');
export const recipients = (q: string) => call<Recipient[]>(`threads/recipients?q=${encodeURIComponent(q)}`);
/** A conversation with a relative, with my name or without it (two separate conversations). */
export const openKin = (personId: string, named: boolean) => call<{ id: string }>('threads', 'POST', { context: 'kin', personId, named });
export const blockThread = (id: string) => call<{ blocked: boolean }>(`threads/${id}/block`, 'POST');
export const thread = (id: string) => call<ThreadView>(`threads/${id}`);
export const openThread = (context: Exclude<Context, 'kin'>, id: string, named = false) => call<{ id: string }>('threads', 'POST', { context, id, named });
export const sendMessage = (id: string, body: string) => call<{ id: string }>(`threads/${id}/messages`, 'POST', { body });
export const reveal = (id: string) => call<{ named: boolean }>(`threads/${id}/reveal`, 'POST');
export const needs = () => call<Need[]>('needs');
export const createNeed = (b: { kind: NeedKind; title: string; note: string; audience: 'close' | 'verified'; showName: boolean }) => call<{ id: string }>('needs', 'POST', b);
export const closeNeed = (id: string, state: 'met' | 'closed') => call<{ state: string }>(`needs/${id}/close`, 'POST', { state });
