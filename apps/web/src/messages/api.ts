// D-124: conversations about one subject, and general needs (services/api/src/messages).
import { ApiError } from '../auth/api';

export type Context = 'direct' | 'need' | 'gathering';
export interface ThreadRow { id: string; context: Context; contextId: string; title: string; with: string; meNamed: boolean; last: { body: string; mine: boolean; at: string } | null; unread: boolean }
export interface ThreadView { id: string; context: Context; contextId: string; title: string; with: string; meNamed: boolean; messages: { id: string; mine: boolean; body: string; at: string }[] }
export type NeedKind = 'job' | 'loan' | 'transport' | 'other';
export interface Need { id: string; kind: NeedKind; kindName: string; title: string; note: string | null; state: string; audience: string; showName: boolean; mine: boolean; requester: string; createdAt: string; offers?: number }

async function call<T>(path: string, method = 'GET', body?: unknown): Promise<T> {
  let r: Response;
  try { r = await fetch(`/api/${path}`, { method, credentials: 'same-origin', headers: { 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) }); } catch { throw new ApiError(0, 'offline'); }
  const json = (await r.json().catch(() => null)) as { error?: string } | null;
  if (!r.ok) throw new ApiError(r.status, json?.error ?? `http_${r.status}`);
  return json as T;
}
export const threads = () => call<ThreadRow[]>('threads');
export const thread = (id: string) => call<ThreadView>(`threads/${id}`);
export const openThread = (context: Context, id: string, named = false) => call<{ id: string }>('threads', 'POST', { context, id, named });
export const sendMessage = (id: string, body: string) => call<{ id: string }>(`threads/${id}/messages`, 'POST', { body });
export const reveal = (id: string) => call<{ named: boolean }>(`threads/${id}/reveal`, 'POST');
export const needs = () => call<Need[]>('needs');
export const createNeed = (b: { kind: NeedKind; title: string; note: string; audience: 'close' | 'verified'; showName: boolean }) => call<{ id: string }>('needs', 'POST', b);
export const closeNeed = (id: string, state: 'met' | 'closed') => call<{ state: string }>(`needs/${id}/close`, 'POST', { state });
