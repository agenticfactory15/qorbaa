// Client for the feed, posts and inbox (services/api/src/feed, FR-030–035, FR-097).
import { governed } from '../tree/api';
import { ApiError } from '../auth/api';

export type PostKind = 'text' | 'news' | 'occasion';
export type Subtype = 'graduation' | 'birth' | 'marriage' | 'job' | 'illness' | 'recovery' | 'death' | 'other';
export type Audience = 'verified' | 'close' | 'mahrams_women';
export interface Occurs { calendar: 'hijri_umq' | 'greg'; y: number; m: number | null; d: number | null }
export interface Post {
  id: string; kind: PostKind; subtype: Subtype | null; body: string;
  author: { personId: string; name: string; title: string | null; gender?: 'm' | 'f'; canMessage?: boolean };
  about: { personId: string; name: string; title: string | null } | null;
  occurs: Occurs | null; place: string | null; audience: Audience; state: string; createdAt: string;
  likes: number; liked: boolean; saved: boolean; comments: number; mine: boolean;
}
export interface PostDetail extends Post { commentList: { id: string; author: string; authorTitle: string | null; body: string; mine: boolean; createdAt: string }[] }
export interface InboxEntry { id: string; kind: string; text: string; href: string; createdAt: string; read: boolean; welcome?: { personId: string; name: string; gender: 'm' | 'f' } }

async function call<T>(path: string, method = 'GET', body?: unknown): Promise<T> {
  let r: Response;
  try { r = await fetch(`/api/${path}`, { method, credentials: 'same-origin', headers: { 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) }); } catch { throw new ApiError(0, 'offline'); }
  const json = (await r.json().catch(() => null)) as { error?: string } | null;
  if (!r.ok) throw new ApiError(r.status, json?.error ?? `http_${r.status}`);
  return governed<T>(json);
}
export const getFeed = (tab: string, before?: string, scope = 'all') => call<Post[]>(`feed?tab=${tab}&scope=${scope}${before ? `&before=${encodeURIComponent(before)}` : ''}`);
export const getScopes = () => call<string[]>('feed/scopes');
export const getPost = (id: string) => call<PostDetail>(`posts/${id}`);
export const createPost = (b: { kind: PostKind; body: string; subtype?: Subtype; aboutPersonId?: string; occurs?: Occurs; place?: string; audience: Audience }) => call<Post>('posts', 'POST', b);
export const removePost = (id: string) => call<{ ok: true }>(`posts/${id}`, 'DELETE');
export const setLike = (id: string, on: boolean) => call<{ on: boolean }>(`posts/${id}/like`, on ? 'POST' : 'DELETE');
export const addComment = (id: string, body: string) => call<{ id: string }>(`posts/${id}/comments`, 'POST', { body });
export const getReach = () => call<Record<Audience | 'self', number>>('posts/reach');
export const getConsents = () => call<Post[]>('posts/consents');
export const answerConsent = (id: string, answer: 'yes' | 'no') => call<{ state: string }>(`posts/${id}/consent`, 'POST', { answer });
export const getInbox = () => call<{ items: InboxEntry[]; unread: number }>('inbox');
export const markInboxRead = () => call<{ ok: true }>('inbox/read', 'POST');

export const SUBTYPE_LABEL: Record<Subtype, string> = { graduation: 'تخرّج', birth: 'مولود', marriage: 'زواج', job: 'وظيفة جديدة', illness: 'مرض', recovery: 'شفاء', death: 'وفاة', other: 'خبر' };
const HIJRI = ['محرم', 'صفر', 'ربيع الأول', 'ربيع الآخر', 'جمادى الأولى', 'جمادى الآخرة', 'رجب', 'شعبان', 'رمضان', 'شوال', 'ذو القعدة', 'ذو الحجة'];
const GREG = ['يناير', 'فبراير', 'مارس', 'أبريل', 'مايو', 'يونيو', 'يوليو', 'أغسطس', 'سبتمبر', 'أكتوبر', 'نوفمبر', 'ديسمبر'];
const ar = (n: number) => String(n).replace(/[0-9]/g, d => '٠١٢٣٤٥٦٧٨٩'[Number(d)]!);
export function formatOccurs(o: Occurs): string {
  const months = o.calendar === 'greg' ? GREG : HIJRI;
  return [o.d ? ar(o.d) : null, o.m ? months[o.m - 1] : null, `${ar(o.y)}${o.calendar === 'greg' ? 'م' : 'هـ'}`].filter(Boolean).join(' ');
}
/** The WhatsApp text of a post: exactly what the author sees in the preview (FR-034, FR-097). Nothing beyond the post. */
export function shareText(p: { body: string; occurs: Occurs | null; place: string | null }): string {
  return [p.body, p.occurs ? `الموعد: ${formatOccurs(p.occurs)}` : null, p.place ? `المكان: ${p.place}` : null].filter(Boolean).join('\n');
}
export const QUICK_REPLIES: Partial<Record<Subtype | 'default', string[]>> = {
  default: ['مبارك', 'ألف مبروك', 'الله يتمم عليكم بخير'],
  birth: ['مبارك المولود', 'جعله الله من مواليد السعادة', 'بارك الله لكم في الموهوب'],
  marriage: ['بارك الله لهما وبارك عليهما وجمع بينهما في خير'],
  illness: ['شفاه الله وعافاه', 'طهور إن شاء الله'],
  recovery: ['الحمد لله على السلامة'],
  death: ['أحسن الله عزاءكم وغفر لميتكم', 'إنا لله وإنا إليه راجعون'],
};
export function feedErrorText(code: string): string {
  switch (code) {
    case 'gov_pending': return 'أُرسل للمراجعة حسب إعدادات العائلة، ويُنشر بعد اعتماد المشرف. تابعه في «طلباتي».';
    case 'body_invalid': return 'اكتب نص الخبر (حرفان على الأقل).';
    case 'subtype_invalid': return 'اختر نوع الخبر.';
    case 'about_required': case 'about_invalid': return 'اختر القريب الذي يخصه الخبر.';
    case 'date_invalid': return 'اكتب تاريخًا صحيحًا.';
    case 'place_required': return 'اكتب مكان المناسبة.';
    case 'audience_invalid': return 'اختر من يرى الخبر.';
    case 'no_consenter': return 'لا يوجد من أقاربه المسجّلين من يوافق على نشر الخبر الآن. ادعُهم أولًا.';
    case 'offline': return 'تعذّر الاتصال. تحقق من اتصالك ثم أعد المحاولة.';
    default: return 'حدث خطأ. أعد المحاولة.';
  }
}
