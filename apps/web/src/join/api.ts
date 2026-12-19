// Client for the public journey (services/api/src/join, FR-006, FR-008).
import { ApiError } from '../auth/api';

export interface ClaimName { given: string; father: string; grandfather?: string; family?: string; ancestors?: string[] }
export interface JoinStatus {
  state: 'none' | 'open' | 'verified' | 'paused' | 'expired' | 'rejected' | 'pending_confirm' | 'disputed' | 'expired_unlinked';
  name: string | null; yes: number; required: number; asked: boolean; canRetry: boolean; hasPerson: boolean;
  wave?: 1 | 2; waveExpiresAt?: string; label?: string; inviteContext?: { via: 'family_link' | 'personal_invite'; inviterRelation: string | null };
}
export type JoinChallenge =
  | { state: 'question'; token: string; attempt: number; question: number; total: number; prompt: string; /** D-296: right answers so far. */ passed?: number }
  | { state: 'invite'; guide: { name: string; relation: string } | null }
  | { state: 'verified' }
  | { state: 'sign_in'; google: boolean; password: boolean }
  | { state: 'reopened' }
  | { state: 'pending_confirm' };
export interface ClaimAsk {
  id: string; nasab: string; father: string; given: string; askedAt: string; targetId?: string; asChild?: boolean; gender?: 'm' | 'f';
  wave?: number; expiresAt?: string; inviteContext?: { via: 'family_link' | 'personal_invite'; inviterRelation: string | null };
}
export interface SameNameFamily {
  ref: string; name: string; tribe: string | null; trees: number;
  card?: { about?: string | null; stats?: { total?: number; men?: number; women?: number; deceased?: number; registered?: number } } | null;
}
export interface ClaimQueueItem {
  id: string; state: string; name?: string; nasab: string; father?: string; relation?: string; targetId: string;
  family?: string | null; asChild?: boolean; openedAt?: string; askedAt?: string; disputedAt?: string; expiredAt?: string; closedAt?: string;
}

async function call<T>(path: string, body?: unknown): Promise<T> {
  let r: Response;
  try {
    r = await fetch(`/api/${path}`, { method: body === undefined ? 'GET' : 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
  } catch { throw new ApiError(0, 'offline'); }
  const json = (await r.json().catch(() => null)) as ({ error?: string } & Record<string, unknown>) | null;
  if (!r.ok) throw new ApiError(r.status, json?.error ?? `http_${r.status}`, json ?? {});
  return json as T;
}
export interface FamilyInviteOverview {
  tribe: string | null;
  about: string | null;
  stats: { total: number; men: number; women: number; alive: number; deceased: number; registered: number };
}
export const linkInfo = (token: string) => call<{ family: string | null; count: number; overview?: FamilyInviteOverview }>(`join/link/${encodeURIComponent(token)}`);
export const match = (scope: { token?: string; family?: string; tribe?: string; exactTribe?: boolean; familyRef?: string }, name: ClaimName) => call<{ match: 'one' | 'many' | 'none' | 'parent'; tier?: 'exact' | 'possible' | 'none'; ask?: number | null }>('join/match', { ...scope, name });
export const claimChild = (scope: { token?: string; family?: string; tribe?: string; exactTribe?: boolean; familyRef?: string }, name: ClaimName, gender: 'm' | 'f') => call<JoinChallenge>('join/claim-child', { ...scope, name, gender });
export const mergeHint = (): Promise<{ family: string; tribe: string | null } | null> => fetch('/api/join/merge-hint', { credentials: 'same-origin' })
  .then(r => (r.ok ? r.text() : '')).then(t => { const v = t ? JSON.parse(t) as { family?: string; tribe?: string | null } : null; return v?.family ? { family: v.family, tribe: v.tribe ?? null } : null; }).catch(() => null);
export const claim = (scope: { token?: string; family?: string; tribe?: string; exactTribe?: boolean; familyRef?: string }, name: ClaimName) => call<JoinChallenge>('join/claim', { ...scope, name });
export const answerClaim = (challenge: Extract<JoinChallenge, { state: 'question' }>, answer: string) =>
  call<JoinChallenge>('join/answer', { token: challenge.token, attempt: challenge.attempt, answer });
export const getTribes = (q: string) => call<string[]>(`join/tribes?q=${encodeURIComponent(q)}`);
export const getFamilies = (name: string) => call<{ name?: string; tribe: string | null; trees: number; suggested?: true }[]>(`join/families?name=${encodeURIComponent(name)}&suggestTribe=1`);
export const startTree = (b: { family: string; tribe?: string; noTribe?: boolean; newFamily?: boolean; gender: 'm' | 'f'; name: ClaimName; ancestors: string[]; ownFamily?: boolean; differentFamily?: boolean }) => call<{ ok: true }>('join/start', b);
export const joinStatus = () => call<JoinStatus>('join/status');
export const pendingClaims = () => call<ClaimAsk[]>('claims/pending');
export const disputedClaims = () => call<ClaimQueueItem[]>('claims/disputes');
export const unlinkedClaims = () => call<ClaimQueueItem[]>('claims/unlinked');
export const voteClaim = (id: string, answer: 'yes' | 'dont_know' | 'not_him') => call<{ state: string }>(`claims/${id}/vote`, { answer });
export interface FamilyInvite { slug: string; link: string; text: string; preview?: { title: string; description: string; image?: string } }
export interface FamilyInviteSettings {
  suggestedSlug: string;
  invite: FamilyInvite | null;
  canEdit: boolean;
  /** D-291: the link's creator, the family moderator or an admin. */
  canRevoke?: boolean;
  about: { id: string; body: string } | null;
  publishedAbout: boolean;
  aboutUpToDate: boolean;
}
const familyInvitePath = (groupId?: string) => groupId ? `admin/families/${encodeURIComponent(groupId)}/invite` : 'family/share';
export const familyInvite = (groupId?: string) => call<FamilyInviteSettings>(familyInvitePath(groupId));
export const saveFamilyInvite = (slug: string, aboutRevision?: string | null, groupId?: string) => call<FamilyInvite>(familyInvitePath(groupId), { slug, aboutRevision });
/** D-291: revoke every name of the family link and get a new one. */
export const revokeFamilyInvite = (groupId?: string) => call<FamilyInvite>(`${familyInvitePath(groupId)}/revoke`, {});
export const checkFamilyInvite = (slug: string, groupId?: string) => call<{ available: boolean }>(`${familyInvitePath(groupId)}/availability`, { slug });
export const checkNewFamilyInvite = (slug: string) => call<{ available: boolean }>('admin/families/invite-availability', { slug });

export function joinErrorText(code: string): string {
  switch (code) {
    case 'same_name_family_exists': return 'توجد في قُربى عائلة بهذا الاسم. ابحث عن اسمك فيها أولًا.';
    case 'claim_pending': return 'لديك طلب انتساب ينتظر تأكيد أقاربك.';
    case 'pending_scope': return 'حتى يتأكد انتسابك تضيف زوجتك أو زوجك وأبناءك فقط.';
    case 'family_share_unavailable': return 'يتوفر الرابط عندما يكون حسابك مرتبطًا بعائلة واحدة في الشجرة.';
    case 'family_slug_invalid': return 'اختر اسمًا من ٣ إلى ٣٢ حرفًا إنجليزيًا أو رقمًا. يمكنك استخدام شرطة بين الكلمات.';
    case 'family_slug_taken': return 'اسم الرابط مستخدم. اختر اسمًا آخر.';
    case 'family_link_edit_forbidden': return 'يمكن لمن أنشأ الرابط أو مشرف العائلة أو المشرف العام تعديله.';
    case 'family_link_missing': return 'لا يوجد رابط عائلة لإبطاله بعد.';
    case 'family_about_changed': return 'تغيّرت نبذة العائلة. افتح إعدادات الرابط من جديد وراجع النص قبل عرضه.';
    case 'name_invalid': return 'اكتب اسمك واسم أبيك بالحروف.';
    case 'family_name_invalid': return 'اكتب اسم العائلة بالحروف فقط، دون أرقام أو رموز، مثل: آل سعد.';
    case 'relative_name_invalid': return 'اكتب الاسم الأول بالحروف.';
    case 'question_expired': return 'انتهت صلاحية السؤال. ارجع إلى البحث عن مكانك وابدأ من جديد.';
    case 'family_exists': return 'هذه العائلة موجودة بالفعل بالاسم والقبيلة نفسيهما. ارجع إلى البحث واخترها.';
    case 'family_required': return 'اكتب اسم العائلة.';
    case 'tribe_required': return 'اكتب قبيلة العائلة، أو اختر «لا أعرف قبيلة عائلتي».';
    case 'gender_required': return 'اختر: ذكر أم أنثى.';
    case 'link_invalid': return 'رابط العائلة غير صالح أو انتهت صلاحيته. اطلب رابطًا جديدًا.';
    case 'already_claimed': return 'هذا المكان في الشجرة مسجّل باسم عضو آخر. إن كان هذا خطأً فاطلب المراجعة.';
    case 'claim_pending_by_other': return 'هناك طلب آخر على هذا المكان ينتظر التأكيد. حاول بعد أيام.';
    case 'no_more_retries': return 'استنفدت محاولات التحقق. اطلب من أحد أقاربك رابط دعوة خاصًا.';
    case 'already_member': return 'هذا المتصفح مفتوح بحساب مرتبط بشخص في الشجرة.';
    case 'own_family_unavailable': return 'افتح المسار من حسابك الذي سجّلت به عبر الدعوة الخاصة، وتأكد من كتابة اسمك المسجّل.';
    // Owner report 2026-12-19: say how long, and that another network works (the limit is per connection).
    case 'too_many': return 'محاولات كثيرة من هذا الاتصال. حاول بعد ساعة، أو من شبكة أخرى.';
    case 'offline': return 'تعذّر الاتصال. تحقق من اتصالك ثم أعد المحاولة.';
    default: return 'حدث خطأ. أعد المحاولة.';
  }
}
/** D-296: recent public joins of the moderator's families, and «ليس هو» (moderators of that family only). */
export interface PublicJoin { id: string; nasab: string; relation?: string; targetId: string; family: string | null; joinedAt: string }
export const publicJoins = () => call<PublicJoin[]>('claims/joined');
export const notHim = (id: string) => call<{ state: 'detached' }>(`claims/${id}/not-him`, {});
