// Client for family governance (#152): the family's rules, «طلباتي» and «الموافقات» (services/api/src/governance).
import { ApiError } from '../auth/api';

export type Scope = 'SELF' | 'DEGREE_1' | 'DEGREE_2' | 'CLOSE' | 'ALL' | 'MODERATOR';
export type Approval = 'DIRECT' | 'TWO_RELATIVES' | 'MODERATOR_APPROVAL';
export type Mode = 'flexible' | 'balanced' | 'conservative' | 'custom';
export interface Rule { scope: Scope; approval: Approval }
export type Rules = Record<string, Rule>;
export interface Settings { family: string; name: string; mode: Mode; modeLabel: string; version: number; rules: Rules; canEdit: boolean; templates: Record<'flexible' | 'balanced' | 'conservative', Rules> }
export interface Summary { localActions?: ('new_son' | 'new_daughter')[]; biller?: string; amount?: number; action?: string; excerpt?: string; title?: string; relation?: string; name?: string; to?: string; into?: string; family?: string; reason?: string; changes?: { field: string; before: string | null; after: string | null }[] }
export interface Progress { yes: number; need: number; escalated: boolean }
export interface MyRequest { id: string; category: string; approval: Approval; clarificationPending?: boolean; state: 'pending' | 'executing' | 'applied' | 'rejected' | 'withdrawn' | 'failed'; failure: string | null; summary: Summary; at: string; decidedAt: string | null; progress: Progress | null }
export interface ToApprove { id: string; canDecide?: boolean; partiallyApproved?: boolean; category: string; approval: Approval; summary: Summary; at: string; author: string | null; mine: 'yes' | 'no' | null; progress: Progress }

async function call<T>(path: string, method = 'GET', body?: unknown): Promise<T> {
  let r: Response;
  try { r = await fetch(`/api/governance/${path}`, { method, credentials: 'same-origin', headers: { 'content-type': 'application/json' }, ...(body !== undefined ? { body: JSON.stringify(body) } : {}) }); } catch { throw new ApiError(0, 'offline'); }
  const json = (await r.json().catch(() => null)) as { error?: string } | null;
  if (!r.ok) throw new ApiError(r.status, json?.error ?? `http_${r.status}`);
  return json as T;
}

export const getSettings = (family: string) => call<Settings>(`families/${family}`);
/** D-299: `expectedVersion` is the version the moderator edited; another moderator's save in between answers `policy_changed`. */
export const saveSettings = (family: string, mode: Mode | Rules, rules?: Rules, expectedVersion?: number) =>
  call<Settings>(`families/${family}`, 'PUT', { ...(typeof mode === 'string' ? { mode, rules } : { base: mode, rules }), ...(expectedVersion !== undefined ? { expectedVersion } : {}) });

// «مشرفو العائلة» (D-295 (5), D-299): /api/families/:id/moderators, outside the governance prefix.
export interface FamilyModerator { personId: string | null; name: string; me: boolean; since: string }
export interface FamilyModerators { family: string; name: string; max: number; canManage: boolean; moderators: FamilyModerator[] }
async function modCall<T>(path: string, method = 'GET', body?: unknown): Promise<T> {
  let r: Response;
  try { r = await fetch(`/api/families/${path}`, { method, credentials: 'same-origin', headers: { 'content-type': 'application/json' }, ...(body !== undefined ? { body: JSON.stringify(body) } : {}) }); } catch { throw new ApiError(0, 'offline'); }
  const json = (await r.json().catch(() => null)) as { error?: string } | null;
  if (!r.ok) throw new ApiError(r.status, json?.error ?? `http_${r.status}`);
  return json as T;
}
export const familyModerators = (family: string) => modCall<FamilyModerators>(`${family}/moderators`);
export const addModerator = (family: string, personId: string) => modCall<{ ok: true }>(`${family}/moderators`, 'POST', { personId });
export const removeModerator = (family: string, personId: string) => modCall<{ ok: true }>(`${family}/moderators/${personId}/remove`, 'POST', {});
export const stepDown = (family: string) => modCall<{ ok: true }>(`${family}/moderators/step-down`, 'POST', {});
export function moderatorsErrorText(code: string): string {
  switch (code) {
    case 'person_invalid': return 'اختر قريبًا له حساب في قُربى، ومن أفراد العائلة بالنسب.';
    case 'person_restricted': return 'تعديلات هذا القريب مقيّدة في العائلة، فلا يكون مشرفًا حتى يُرفع التقييد.';
    case 'already_moderator': return 'هو من مشرفي العائلة أصلًا.';
    case 'moderators_full': return 'للعائلة خمسة مشرفين، وهو الحد الأعلى. أزل أحدهم أولًا.';
    case 'last_moderator': return 'أنت آخر مشرف للعائلة. أضف مشرفًا آخر أولًا، ثم تنحَّ.';
    case 'not_moderator': return 'هذا لمشرفي العائلة.';
    case 'not_found': return 'لم يعد هذا المشرف في القائمة. حدّث الصفحة.';
    case 'offline': return 'تعذّر الاتصال. تحقق من اتصالك ثم أعد المحاولة.';
    default: return 'حدث خطأ. أعد المحاولة.';
  }
}
export const myRequests = () => call<MyRequest[]>('requests/mine');
export const toApprove = () => call<ToApprove[]>('requests/approvals');
export const vote = (id: string, answer: 'yes' | 'no') => call<{ state: string }>(`requests/${id}/vote`, 'POST', { answer });
export const withdraw = (id: string) => call<{ state: string }>(`requests/${id}/withdraw`, 'POST', {});

export const CATEGORY_LABEL: Record<string, string> = {
  family_name: 'اسم العائلة أو القبيلة', add_paternal: 'إضافة أب أو ابن أو أخ', add_completion: 'إضافة أم أو بنت أو أخت أو زوج أو زوجة أو رضاعة',
  name_paternal: 'تعديل اسم ضمن النسب الأبوي', name_completion: 'تعديل اسم ضمن استكمال العلاقات', facts: 'البيانات العادية: الميلاد والمدينة وتاريخ الوفاة',
  status_first: 'تحديد الحالة أول مرة (حي أو متوفى)', status_sensitive: 'تغيير الحالة بين حي ومتوفى', relation_change: 'تغيير علاقة قائمة',
  remove: 'حذف شخص أو علاقة', merge: 'دمج شخصين مكررين', import: 'الاستيراد', content: 'المنشورات ونبذة العائلة والمناسبات', direct_help: 'نشر المساعدة المباشرة خارج الصندوق',
};
export const SCOPE_LABEL: Record<Scope, string> = {
  SELF: 'الشخص نفسه', DEGREE_1: 'الدرجة الأولى', DEGREE_2: 'حتى الدرجة الثانية', CLOSE: 'المقرّبون', ALL: 'جميع أفراد العائلة', MODERATOR: 'المشرف',
};
export const APPROVAL_LABEL: Record<Approval, string> = { DIRECT: 'مباشرة', TWO_RELATIVES: 'بموافقة قريبين', MODERATOR_APPROVAL: 'باعتماد المشرف' };
export const MODE_TEXT: Record<'flexible' | 'balanced' | 'conservative', { title: string; text: string }> = {
  flexible: { title: 'مرنة', text: 'يضيف أفراد العائلة ويعدّلون مباشرة، والتغييرات الحساسة مثل الحذف والدمج وتغيير الحالة بموافقة قريبين.' },
  balanced: { title: 'متوازنة', text: 'إضافة الآباء والأبناء والإخوة بموافقة قريبين، وبقية الإضافات للمقرّبين مباشرة، والمنشورات بمراجعة المشرف.' },
  conservative: { title: 'محافظة', text: 'إضافات النسب والتغييرات الحساسة باعتماد المشرف، وبقية الإضافات للدرجة الأولى، والمنشورات بمراجعة المشرف.' },
};
/** Categories the family cannot change: they stay with the moderator in every mode. */
export const FIXED = ['family_name', 'import'];

const REL: Record<string, string> = {
  father: 'أب', mother: 'أم', brother: 'أخ', sister: 'أخت', son: 'ابن', daughter: 'بنت', husband: 'زوج', wife: 'زوجة', milk_mother: 'أم من الرضاع',
  spouse: 'زوج', maternal_uncle: 'خال',
};
/** The request in one sentence, from what the server kept (never a private value). */
export function describe(s: Summary): string {
  switch (s.action) {
    case 'add': return `إضافة ${REL[s.relation ?? ''] ?? 'قريب'} باسم ${s.name ?? ''}${s.to ? ` إلى ${s.to}` : ''}`;
    case 'facts': return `تعديل بيانات ${s.name ?? ''}`;
    case 'remove': return `حذف ${s.name ?? ''} من الشجرة`;
    case 'merge': return `دمج ${s.name ?? ''} في ${s.into ?? ''} لأنهما شخص واحد`;
    case 'set_mother': return `تسجيل ${s.name ?? ''} أمًّا لـ${s.to ?? ''}`;
    case 'link_milk_mother': return `تسجيل ${s.name ?? ''} أمًّا من الرضاع لـ${s.to ?? ''}`;
    case 'leave_family': return `إخراج ${s.name ?? ''} من عائلة ${s.family ?? ''}`;
    case 'family_scope_new_son': return 'إنشاء سجل ابن جديد وربطه بوالده في عائلتك';
    case 'family_scope_new_daughter': return 'إنشاء سجل ابنة جديدة وربطها بوالدها في عائلتك';
    case 'family_scope_compound': return (s.localActions ?? []).map(action =>
      action === 'new_son' ? 'إنشاء سجل ابن وربطه بوالده' : 'إنشاء سجل ابنة وربطها بوالدها').join('، ');
    case 'family_scope': return 'طلب موافقة مشترك بين عائلات';
    case 'family_connection': return `ربط ${s.name ?? ''} بعائلة ${s.family ?? ''}`;
    // D-219: family content waiting for the moderator.
    case 'post': return `نشر خبر${s.excerpt ? `: «${s.excerpt}»` : ''}`;
    case 'memory': return `إضافة ذكرى${s.excerpt ? `: «${s.excerpt}»` : ''}`;
    case 'bio': return 'تعديل سيرة قريب';
    case 'about': return 'تعديل نبذة العائلة';
    case 'chat': return 'رابط مجموعة واتساب للعائلة';
    case 'event': return `إضافة حدث تاريخي: ${s.title ?? ''}`;
    case 'event_edit': return `تعديل حدث تاريخي: ${s.title ?? ''}`;
    case 'gathering': return `دعوة إلى لقاء: ${s.title ?? ''}`;
    case 'direct_help': return `نشر طلب مساعدة مباشرة: ${s.biller ?? ''}`;
    default: return 'تعديل في الشجرة';
  }
}
export function governanceErrorText(code: string): string {
  switch (code) {
    case 'governance_context_required': return 'لم تتوفر تفاصيل موثوقة ضمن صلاحيتك. يبقى الطلب معلقًا حتى توضيحه.';
    case 'not_an_approver': return 'لم يعد هذا الطلب ضمن ما تستطيع الموافقة عليه.';
    case 'fixed_category': return 'اسم العائلة والاستيراد يبقيان للمشرف في كل الأنماط.';
    case 'unworkable': return 'هذا الاختيار لا يمكن تطبيقه. غيّر النطاق أو طريقة الاعتماد.';
    case 'not_moderator': return 'إعدادات العائلة لمشرفيها.';
    case 'policy_changed': return 'غيّر مشرف آخر الإعدادات قبل قليل. حُمّلت أحدث نسخة؛ راجعها ثم احفظ.';
    case 'offline': return 'تعذّر الاتصال. تحقق من اتصالك ثم أعد المحاولة.';
    default: return 'حدث خطأ. أعد المحاولة.';
  }
}
