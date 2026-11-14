// Client for the tribe catalog (services/api/src/catalog, D-107).
import { ApiError } from '../auth/api';

export interface SourceRef { title: string; author: string; volume: string | null; page: string | null; heading: string }
export interface Claim { id: string; text: string; status: string; source: SourceRef | null; excerpt: string | null; reviewer: string | null; reason: string | null }
export interface CatalogChild { id: string; name: string; kind: string; inQurba: boolean; groupId: string | null; otherParents: number; sources: number }
export interface TribeRow { id: string | null; name: string; families: number; inQurba: number; groupId: string | null; mine: boolean }
export interface Entity {
  id: string; name: string; kind: string; tribe?: string | null;
  qurba: { groupId: string | null } | null;
  parents: { id: string; name: string; kind: string; claim: Claim | null }[];
  children: CatalogChild[]; facts: Claim[]; disputed: Claim[]; pending: Claim[];
  unsettledProfile?: Claim[];
  profile?: { body: string; sources: SourceRef[] }[];
  families?: { id: string; name: string; qualifier: string; aliases: string[]; association: string; disputed?: boolean; locality?: string | null }[];
  linkable: { id: string; name: string; suggested: boolean }[];
}

async function call<T>(path: string, method = 'GET', body?: unknown): Promise<T> {
  let r: Response;
  try { r = await fetch(`/api/${path}`, { method, credentials: 'same-origin', headers: { 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) }); } catch { throw new ApiError(0, 'offline'); }
  const json = (await r.json().catch(() => null)) as { error?: string } | null;
  if (!r.ok) throw new ApiError(r.status, json?.error ?? `http_${r.status}`);
  return json as T;
}
export const getTribes = () => call<TribeRow[]>('catalog/tribes');
export const getEntity = (id: string) => call<Entity>(`catalog/entities/${id}`);
export const reviewClaim = (id: string, decision: 'approve' | 'dispute' | 'reject', reason: string) => call<{ status: string }>(`catalog/assertions/${id}/review`, 'POST', { decision, reason });
export const linkEntity = (id: string, groupId: string) => call<Entity>(`catalog/entities/${id}/link`, 'POST', { groupId });
export function catalogErrorText(code: string): string {
  switch (code) {
    case 'reason_required': return 'اكتب سببًا قصيرًا (٣ أحرف على الأقل).';
    case 'needs_evidence': return 'لا يُعتمد إلا ما له مرجع بصفحة محددة.';
    case 'lineage_cycle': return 'اعتماده يجعل المجموعة جزءًا من نفسها. راجع الروايات الأخرى.';
    case 'not_your_family': return 'تُربط العائلة بعائلتك أنت في قُربى فقط.';
    case 'offline': return 'تعذّر الاتصال. أعد المحاولة.';
    default: return 'تعذّر الحفظ. أعد المحاولة.';
  }
}
