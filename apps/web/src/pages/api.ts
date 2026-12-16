// Client for relationship memory, وفاء, elders, the lineage card and family pages (services/api/src/relatives).
import { governed } from '../tree/api';
import { ApiError } from '../auth/api';

export interface Note { id: string; text: string; sensitive: boolean; updatedAt: string }
export interface Memory { id: string; body: string; state: string; author: string; authorTitle: string | null; mine: boolean; createdAt: string; share?: { id: string; audience: string } | null }
export interface Wafa { personId: string; name: string; nasab: string; title: string | null; gender: 'm' | 'f'; birth: { calendar: string; year: number } | null; death: { calendar: string; year: number } | null; memories: Memory[] }
export interface Elder { personId: string; name: string; title: string | null; age: number; city: string | null; gender?: 'm' | 'f' }
export interface Card { personId: string; gender?: 'm' | 'f'; names: string[]; family: string | null; tribe: string | null; text: string; shareable: boolean; blockedReason: string | null }
/** The public, read-only card behind the QR code (no sign-in): only what the card itself shows. */
export type PublicCard = Pick<Card, 'personId' | 'gender' | 'names' | 'family' | 'tribe' | 'text'>;
export interface FamilyPage {
  id: string; kind: string; name: string; generations: number; founder: { personId: string; name: string } | null;
  stats: { total: number; alive: number; deceased: number; men: number; women: number; registered: number; cities: { city: string; n: number }[] };
  about: { revisionId?: string; body: string; refs?: Ref[]; narrations?: Narration[]; revisions?: number; updatedAt: string; author: string | null; share?: { id: string; audience: string } | null } | null;
  parent: { id: string; kind: string; name: string } | null; subgroups: { id: string; kind: string; name: string; members?: number; open?: boolean }[]; families?: number | null; canSetTribe?: boolean; catalogId?: string | null;
}

async function call<T>(path: string, method = 'GET', body?: unknown): Promise<T> {
  let r: Response;
  try { r = await fetch(`/api/${path}`, { method, credentials: 'same-origin', headers: { 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) }); } catch { throw new ApiError(0, 'offline'); }
  const json = (await r.json().catch(() => null)) as { error?: string } | null;
  if (!r.ok) throw new ApiError(r.status, json?.error ?? `http_${r.status}`);
  return governed<T>(json);
}
export const getNotes = (id: string) => call<Note[]>(`persons/${id}/notes`);
export const addNote = (id: string, text: string, sensitive: boolean) => call<{ id: string }>(`persons/${id}/notes`, 'POST', { text, sensitive });
export const deleteNote = (id: string) => call<{ ok: true }>(`notes/${id}`, 'DELETE');
export const getWafa = (id: string) => call<Wafa>(`persons/${id}/wafa`);
export const addMemory = (id: string, body: string, share: 'verified' | 'close' | null = null) => call<{ id: string; shared: boolean }>(`persons/${id}/memories`, 'POST', { body, ...(share ? { share } : {}) });
export const objectMemory = (id: string, reason: string) => call<{ state: string }>(`memories/${id}/objection`, 'POST', { reason });
export const getElders = (min: number) => call<Elder[]>(`elders?min=${min}`);
export const getCard = (id: string) => call<Card>(`persons/${id}/lineage-card`);
export const shareCard = (id: string) => call<{ token: string }>(`persons/${id}/lineage-card/link`, 'POST');
export const getPublicCard = (token: string) => call<PublicCard>(`public/cards/${encodeURIComponent(token)}`);
export const myGroups = () => call<{ id: string; kind: string; name: string }[]>('groups/mine');
export const getFamily = (id: string) => call<FamilyPage>(`groups/${id}`);

/** D-298 «أصهار العائلة»: names, ids and counts come from the server under each person's privacy; «كريمة» has no id. */
export interface InLawPerson { personId: string | null; name: string }
export interface InLawFamily { key: string; name: string; couples: { ours: InLawPerson; theirs: InLawPerson }[] }
export interface InLaws { family: { id: string; name: string }; daughters: InLawFamily[]; sons: InLawFamily[] }
export const getInLaws = (id: string) => call<InLaws>(`groups/${id}/in-laws`);
export const setTribe = (groupId: string, name: string) => call<{ tribeId: string }>(`groups/${groupId}/tribe`, 'PUT', { name });
export const editAbout = (id: string, body: string, reason: string, source: string, share: 'verified' | 'close' | null = null, refs: Ref[] = [], narrations: Narration[] = []) =>
  call<FamilyPage>(`groups/${id}/about`, 'PUT', { body, reason, source, refs, narrations, ...(share ? { share } : {}) });
// D-118 §4: references, narrations, history.
export interface Ref { title: string; author: string | null; page: string | null; url: string | null; sourceId?: string | null; kind?: 'photo' | 'document' | 'video' | 'other'; note?: string }
export interface Narration { text: string; refs: number[] }
export interface HistoryRow { id: string; at: string; reason: string; source: string | null; length: number; reverts: string | null; author: string | null; current: boolean }
export interface RevisionView { id: string; body: string; refs: Ref[]; narrations: Narration[]; previous: { id: string; body: string; refs: Ref[]; narrations: Narration[] } | null }
export const getHistory = (id: string) => call<HistoryRow[]>(`groups/${id}/history`);
export const getRevision = (id: string, rev: string) => call<RevisionView>(`groups/${id}/revisions/${rev}`);
export const revertTo = (id: string, revisionId: string, reason: string) => call<FamilyPage>(`groups/${id}/revert`, 'POST', { revisionId, reason });
export const getSources = () => call<{ id: string; title: string; author: string }[]>('sources');
