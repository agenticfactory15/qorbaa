// Client for the tree endpoints (services/api/src/tree, FR-012, D-068).
import { ApiError } from '../auth/api';

export interface TreeNode { id: string; name: string; gender: 'm' | 'f'; alive: boolean | null; registered: boolean; title: string | null }
export interface FocusView {
  me: string;
  person: TreeNode & {
    family: string | null;
    nasab: TreeNode[];
    path: { id: string; name: string; title: string }[];
    counts: { sons: number; daughters: number; descendants: number };
    mother: (TreeNode & { family: string | null }) | null;
    spouses: (TreeNode & { family: string | null })[];
  };
  grandfather: TreeNode | null;
  fatherId: string | null;
  fatherGeneration: TreeNode[];
  siblings: TreeNode[];
  children: (TreeNode & { motherName: string | null; kids: number })[];
}
export interface SearchHit extends TreeNode { nasab: string; family: string | null; degree: number | null }

async function get<T>(path: string): Promise<T> {
  let r: Response;
  try { r = await fetch(`/api/tree/${path}`, { credentials: 'same-origin' }); } catch { throw new ApiError(0, 'offline'); }
  const json = (await r.json().catch(() => null)) as { error?: string } | null;
  if (!r.ok) throw new ApiError(r.status, json?.error ?? `http_${r.status}`);
  return json as T;
}
export const getFocus = (id: string) => get<FocusView>(`focus/${encodeURIComponent(id)}`);
export const searchTree = (q: string) => get<SearchHit[]>(`search?q=${encodeURIComponent(q)}`);

// Adding relatives (FR-013) and invitations (FR-094).
export type RelationKind = 'father' | 'mother' | 'brother' | 'sister' | 'son' | 'daughter' | 'husband' | 'wife' | 'milk_mother';
export interface PreparedInvite { personId: string; name: string; link: string; text: string }
export interface Invitable { personId: string; name: string; father: string | null; title: string | null; degree: number | null; invitedBefore: boolean }
async function post<T>(path: string, body?: unknown): Promise<T> {
  let r: Response;
  try { r = await fetch(`/api/${path}`, { method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body ?? {}) }); } catch { throw new ApiError(0, 'offline'); }
  const json = (await r.json().catch(() => null)) as { error?: string } | null;
  if (!r.ok) throw new ApiError(r.status, json?.error ?? `http_${r.status}`);
  return json as T;
}
export const addRelative = (nodeId: string, relation: RelationKind, name: { given: string; family?: string }, alive: boolean | null) =>
  post<{ personId: string; name: string; alive: boolean | null }>(`persons/${nodeId}/relatives`, { relation, name, alive });
export const prepareInvite = (personId: string) => post<PreparedInvite>(`persons/${personId}/invite`);
export const prepareRecovery = (personId: string) => post<PreparedInvite>(`persons/${personId}/recovery`);
export const prepareInvites = (personIds: string[]) => post<PreparedInvite[]>('persons/invite', { personIds });
export async function getInvitable(): Promise<Invitable[]> {
  let r: Response;
  try { r = await fetch('/api/persons/invitable', { credentials: 'same-origin' }); } catch { throw new ApiError(0, 'offline'); }
  if (!r.ok) throw new ApiError(r.status, `http_${r.status}`);
  return (await r.json()) as Invitable[];
}
export function relativesErrorText(code: string): string {
  switch (code) {
    case 'name_invalid': return 'اكتب الاسم بالحروف فقط.';
    case 'father_exists': return 'له أب في الشجرة. لتصحيح النسب اطلب تصحيحًا من المشرف.';
    case 'mother_exists': return 'لها أم في الشجرة. لتصحيح النسب اطلب تصحيحًا من المشرف.';
    case 'parent_missing': return 'أضف أباه أولًا، ثم إخوته.';
    case 'close_relatives_only': return 'رابط الاستعادة يرسله أحد الأقارب المقرّبين فقط.';
    case 'deceased': return 'لا تُرسل دعوة لمن توفي رحمه الله.';
    case 'already_joined': return 'انضم إلى قُربى من قبل.';
    case 'daily_limit': return 'بلغت حد الدعوات اليوم (٥٠ دعوة). أكمل غدًا.';
    case 'too_many_selected': return 'اختر ٢٠ قريبًا على الأكثر في المرة الواحدة.';
    case 'offline': return 'تعذّر الاتصال. تحقق من اتصالك ثم أعد المحاولة.';
    default: return 'حدث خطأ. أعد المحاولة.';
  }
}
export const waLink = (text: string) => `https://wa.me/?text=${encodeURIComponent(text)}`;
