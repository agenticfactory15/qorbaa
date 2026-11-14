// Client for relationship memory, وفاء, elders, the lineage card and family pages (services/api/src/relatives).
import { ApiError } from '../auth/api';

export interface Note { id: string; text: string; sensitive: boolean; updatedAt: string }
export interface Memory { id: string; body: string; state: string; author: string; authorTitle: string | null; mine: boolean; createdAt: string; share?: { id: string; audience: string } | null }
export interface Wafa { personId: string; name: string; nasab: string; title: string | null; gender: 'm' | 'f'; birth: { calendar: string; year: number } | null; death: { calendar: string; year: number } | null; memories: Memory[] }
export interface Elder { personId: string; name: string; title: string | null; age: number; city: string | null }
export interface Card { personId: string; names: string[]; family: string | null; tribe: string | null; text: string; shareable: boolean; blockedReason: string | null }
export interface FamilyPage {
  id: string; kind: string; name: string; generations: number; founder: { personId: string; name: string } | null;
  stats: { total: number; alive: number; deceased: number; men: number; women: number; registered: number; cities: { city: string; n: number }[] };
  about: { body: string; updatedAt: string; author: string | null; share?: { id: string; audience: string } | null } | null;
  parent: { id: string; kind: string; name: string } | null; subgroups: { id: string; kind: string; name: string }[]; canSetTribe?: boolean; catalogId?: string | null;
}

async function call<T>(path: string, method = 'GET', body?: unknown): Promise<T> {
  let r: Response;
  try { r = await fetch(`/api/${path}`, { method, credentials: 'same-origin', headers: { 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) }); } catch { throw new ApiError(0, 'offline'); }
  const json = (await r.json().catch(() => null)) as { error?: string } | null;
  if (!r.ok) throw new ApiError(r.status, json?.error ?? `http_${r.status}`);
  return json as T;
}
export const getNotes = (id: string) => call<Note[]>(`persons/${id}/notes`);
export const addNote = (id: string, text: string, sensitive: boolean) => call<{ id: string }>(`persons/${id}/notes`, 'POST', { text, sensitive });
export const deleteNote = (id: string) => call<{ ok: true }>(`notes/${id}`, 'DELETE');
export const getWafa = (id: string) => call<Wafa>(`persons/${id}/wafa`);
export const addMemory = (id: string, body: string, share: 'verified' | 'close' | null = null) => call<{ id: string; shared: boolean }>(`persons/${id}/memories`, 'POST', { body, ...(share ? { share } : {}) });
export const objectMemory = (id: string, reason: string) => call<{ state: string }>(`memories/${id}/objection`, 'POST', { reason });
export const getElders = (min: number) => call<Elder[]>(`elders?min=${min}`);
export const getCard = (id: string) => call<Card>(`persons/${id}/lineage-card`);
export const myGroups = () => call<{ id: string; kind: string; name: string }[]>('groups/mine');
export const getFamily = (id: string) => call<FamilyPage>(`groups/${id}`);
export const setTribe = (groupId: string, name: string) => call<{ tribeId: string }>(`groups/${groupId}/tribe`, 'PUT', { name });
export const editAbout = (id: string, body: string, reason: string, source: string, share: 'verified' | 'close' | null = null) => call<FamilyPage>(`groups/${id}/about`, 'PUT', { body, reason, source, ...(share ? { share } : {}) });
