// Client for Ihsan and the family fund (services/api/src/ihsan, FR-060–065, D-082).
import { ApiError } from '../auth/api';

export type Category = 'debt' | 'bills' | 'orphan' | 'services' | 'empowerment';
export type Visibility = 'public' | 'beneficiary_only' | 'treasurer_only' | 'hidden';
export interface CaseRow { id: string; title: string; category: Category; target: number; raised: number; state: string }
export interface IhsanHome { fund: { legalName: string; accounts: { purpose: 'sadaqa' | 'zakat'; bank: string; iban: string }[] }; cases: CaseRow[]; isTreasurer: boolean; hasZakat: boolean; summary?: unknown }
export interface CaseView extends CaseRow { donors: string[]; mine: { amount: number; state: string; code: string }[]; owner: boolean }
export interface MyRequest { id: string; category: Category; state: string; consent: string; createdAt: string; timeline: { state: string; at: string }[]; referral?: boolean; amount?: number | null; caseTarget?: number; targetNote?: string | null }

async function call<T>(path: string, method = 'GET', body?: unknown): Promise<T> {
  let r: Response;
  try { r = await fetch(`/api/${path}`, { method, credentials: 'same-origin', headers: { 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) }); } catch { throw new ApiError(0, 'offline'); }
  const json = (await r.json().catch(() => null)) as { error?: string } | null;
  if (!r.ok) throw new ApiError(r.status, json?.error ?? `http_${r.status}`);
  return json as T;
}
export const getIhsan = () => call<IhsanHome>('ihsan');
export const getCase = (id: string) => call<CaseView>(`ihsan/cases/${id}`);
export const contribute = (id: string, b: { amount: string; transferReference: string; purpose: 'sadaqa' | 'zakat'; visibility: Visibility }) => call<{ code: string; state: string }>(`ihsan/cases/${id}/contribute`, 'POST', b);
export const requestHelp = (b: { category: Category; amount: string; text: string; consent: boolean; forPersonId?: string }) => call<{ id: string; state: string; consent: string }>('ihsan/requests', 'POST', b);
export const myRequests = () => call<MyRequest[]>('ihsan/requests/mine');
export const withdrawRequest = (id: string) => call<{ state: string }>(`ihsan/requests/${id}`, 'DELETE');
export const referrals = () => call<{ id: string; category: Category; text: string; amount: number | null }[]>('ihsan/referrals');
export const answerReferral = (id: string, answer: 'yes' | 'no') => call<{ state: string }>(`ihsan/referrals/${id}`, 'POST', { answer });
export const helperThread = (id: string) => call<{ mine: boolean; body: string; at: string }[]>(`ihsan/cases/${id}/messages`);
export const helperSend = (id: string, body: string) => call<{ ok: true }>(`ihsan/cases/${id}/messages`, 'POST', { body });
export const ownerThreads = (id: string) => call<{ id: string; label: string; messages: { mine: boolean; body: string; at: string }[] }[]>(`ihsan/cases/${id}/threads`);
export const ownerReply = (threadId: string, body: string) => call<{ ok: true }>(`ihsan/threads/${threadId}/reply`, 'POST', { body });
// treasurer
export interface TRequest { id: string; category: Category; state: string; createdAt: string; requester: string; subject: string; referral: boolean; text: string | null; amount: number | null; caseId: string | null; caseTarget: number | null }
export interface TContribution { id: string; case: string; purpose: string; amount: number; reference: string; code: string; state: string; donor: string | null; createdAt: string }
export const tRequests = () => call<TRequest[]>('fund/requests');
export const tSetState = (id: string, state: string) => call<{ state: string }>(`fund/requests/${id}/state`, 'POST', { state });
/** The case's target is the amount the requester asked for; a different target needs a reason (owner, 2026-11-24). */
export const tOpenCase = (id: string, publicTitle: string, change?: { target: string; reason: string }) => call<{ id: string }>(`fund/requests/${id}/case`, 'POST', { publicTitle, ...(change ?? {}) });
export const tContributions = () => call<TContribution[]>('fund/contributions');
export const tMatch = (id: string, state: 'matched' | 'rejected') => call<{ state: string }>(`fund/contributions/${id}`, 'POST', { state });
export const tLedger = () => call<Record<'sadaqa' | 'zakat', { in: number; out: number; balance: number }>>('fund/ledger');
export const tDisburse = (caseId: string, amount: string, purpose: 'sadaqa' | 'zakat', note: string) => call<{ id: string }>(`fund/cases/${caseId}/disburse`, 'POST', { amount, purpose, note });

export const CATEGORY_LABEL: Record<Category, string> = { debt: 'ديون وضائقة', bills: 'فواتير', orphan: 'كفالة يتيم', services: 'خدمات', empowerment: 'تمكين' };
export const STATE_LABEL: Record<string, string> = { received: 'وصل', reviewing: 'قيد المراجعة', approved: 'اعتُمد', helped: 'تمت المساعدة', closed: 'أُغلق', withdrawn: 'سُحب', declined: 'لم يُعتمد' };
export const VIS_LABEL: Record<Visibility, string> = { public: 'يظهر اسمي', beneficiary_only: 'للمستفيد فقط', treasurer_only: 'لأمين الصندوق فقط', hidden: 'لا يظهر لأحد، ولا لأمين الصندوق' };
export function ihsanErrorText(code: string): string {
  switch (code) {
    case 'amount_invalid': return 'اكتب مبلغًا صحيحًا.';
    case 'target_reason_required': return 'اكتب سبب تغيير المبلغ عمّا طلبه صاحب الحاجة.';
    case 'title_invalid': return 'اكتب عنوانًا للحالة (٣ أحرف على الأقل).';
    case 'request_not_approved': return 'اعتمد الطلب أو ابدأ مراجعته أولًا.';
    case 'reference_invalid': return 'اكتب رقم مرجع التحويل كما في إيصال البنك.';
    case 'no_zakat_account': return 'ليس للصندوق حساب زكاة مستقل، فالزكاة لا تُقبل فيه.';
    case 'text_invalid': return 'اشرح الحاجة في سطر على الأقل (١٠ أحرف).';
    case 'consent_required': return 'لا بد من الموافقة على اطّلاع أمين الصندوق.';
    case 'category_invalid': return 'اختر نوع الحاجة.';
    case 'no_contact_details': return 'لا تكتب أرقامًا أو روابط أو بريدًا؛ الرسائل تُنقل دون أسماء ولا أرقام.';
    case 'insufficient_balance': return 'الرصيد في هذا الحساب لا يكفي.';
    case 'cannot_withdraw': return 'لا يمكن سحب الطلب الآن.';
    case 'offline': return 'تعذّر الاتصال.';
    default: return 'حدث خطأ. أعد المحاولة.';
  }
}
let enabledCache: Promise<boolean> | null = null;
/** Whether the member's family has an enabled fund (the bottom nav shows «الإحسان» only then). */
export const ihsanEnabled = () => (enabledCache ??= getIhsan().then(h => !!h?.fund, () => false));
