// Client for the profile endpoints (services/api/src/profile, FR-007).
import { ApiError } from '../auth/api';
import { GOV_PENDING_EVENT, type AddPreview, type GovPending } from '../tree/api';

export type Audience = 'verified' | 'close' | 'mahrams_women' | 'self';
export interface Kin { given: string; alive: boolean | null; confirmed: boolean }
export interface CitySelection { id: number; country: string; name: string; region: string | null }
export interface Profile {
  gender: 'm' | 'f';
  givenName: string;
  ancestorNames?: string[];
  nickname?: string | null;
  kunya?: string | null;
  birth: { calendar: 'hijri_umq' | 'greg'; year: number } | null;
  city: string | null;
  citySelection?: CitySelection | null;
  phone: string | null;
  audiences: { phone: Audience; city: Audience };
  audienceOptions: Audience[];
  mother: Kin | null;
  spouses: Kin[];
  milkMothers: Kin[];
  maternalUncles: Kin[];
  personId?: string;
  completion: Completion;
}
export interface NameParts { given: string; father?: string; grandfather?: string; family?: string }

async function call<T>(path: string, method = 'GET', body?: unknown): Promise<T> {
  let r: Response;
  try {
    r = await fetch(`/api/profile${path}`, { method, credentials: 'same-origin', headers: { 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
  } catch { throw new ApiError(0, 'offline'); }
  const json = (await r.json().catch(() => null)) as { error?: string; pending?: GovPending } | null;
  if (!r.ok) throw new ApiError(r.status, json?.error ?? `http_${r.status}`);
  if (json?.pending && typeof json.pending.id === 'string') {
    if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent(GOV_PENDING_EVENT, { detail: json.pending }));
    throw new ApiError(202, 'gov_pending', json.pending as unknown as Record<string, unknown>);
  }
  return json as T;
}

/** D-119 / D-273(6) «اكتمال ملفك وعائلتك». */
export type ItemState = 'done' | 'partial' | 'missing' | 'none' | 'unknown';
export interface CompletionItem { key: string; group: 'self' | 'family'; state: ItemState; weight?: number; count?: number; declarable: boolean; closed?: boolean }
export interface Completion {
  percent: number; allDone?: boolean; done: string[]; missing: string[]; relatives: { joined: number; total: number };
  items?: CompletionItem[]; next?: string | null; self?: { done: number; total: number }; family?: { done: number; total: number }; invites?: { joined: number; total: number };
}
export interface ReminderEntry { key: string; kind: 'general' | 'completion'; title: string; detail?: string; href?: string }
export interface RemindersView { active: ReminderEntry[]; closed: ReminderEntry[]; hasActive: boolean }

export const declare = (category: string, state: 'none' | 'unknown' | 'complete' | null) => call<Profile>('/declarations', 'PUT', { category, state });
export async function getReminders(): Promise<RemindersView> {
  let r: Response;
  try { r = await fetch('/api/reminders', { credentials: 'same-origin' }); }
  catch { throw new ApiError(0, 'offline'); }
  const json = (await r.json().catch(() => null)) as RemindersView | { error?: string } | null;
  if (!r.ok) throw new ApiError(r.status, (json as { error?: string } | null)?.error ?? `http_${r.status}`);
  return json as RemindersView;
}
export async function setReminderState(key: string, state: 'closed' | 'open'): Promise<RemindersView> {
  let r: Response;
  try {
    r = await fetch(`/api/reminders/${encodeURIComponent(key)}`, {
      method: 'PUT', credentials: 'same-origin', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ state }),
    });
  } catch { throw new ApiError(0, 'offline'); }
  const json = (await r.json().catch(() => null)) as RemindersView | { error?: string } | null;
  if (!r.ok) throw new ApiError(r.status, (json as { error?: string } | null)?.error ?? `http_${r.status}`);
  return json as RemindersView;
}
export const getProfile = () => call<Profile>('');
export const setNameDetails = (nickname: string, kunya: string) => call<Profile>('/name-details', 'PUT', { nickname, kunya });
export const setBirth = (calendar: 'hijri_umq' | 'greg', year: number) => call<Profile>('/birth', 'PUT', { calendar, year });
async function locationChoices<T>(path: string): Promise<T[]> {
  const choices = await call<T[]>(path);
  if (!Array.isArray(choices)) throw new ApiError(0, 'locations_unavailable');
  return choices;
}
export const getCountries = () => locationChoices<{ code: string; name: string }>('/locations/countries');
export const getCities = (country: string, q: string) => locationChoices<CitySelection>(`/locations/cities?${new URLSearchParams({ country, q })}`);
export const setCity = (cityId: number, audience?: Audience) => call<Profile>('/city', 'PUT', { cityId, audience });
export const setPhone = (phone: string, audience?: Audience) => call<Profile>('/phone', 'PUT', { phone, audience });
export const previewKin = (kind: 'mother' | 'spouse' | 'milk_mother' | 'maternal_uncle', name: NameParts, alive: boolean | null) =>
  call<AddPreview>('/kin/preview', 'POST', { kind, name, alive });
export const addKin = (kind: 'mother' | 'spouse' | 'milk_mother' | 'maternal_uncle', name: NameParts, alive: boolean | null, confirm = true, fingerprint = '') =>
  call<Profile>('/kin', 'POST', { kind, name, alive, confirm, fingerprint });

export const AUDIENCE_LABEL: Record<Audience, string> = {
  verified: 'كل أقاربي الموثَّقين',
  close: 'أقاربي المقرّبون',
  mahrams_women: 'المحارم والنساء فقط',
  self: 'أنا فقط',
};

export function profileErrorText(code: string): string {
  switch (code) {
    case 'year_invalid': return 'اكتب سنة صحيحة.';
    case 'phone_invalid': return 'اكتب رقم جوال صحيحًا، مثل ٠٥٥١٢٣٤٥٦٧ أو رقمًا دوليًا يبدأ بـ +.';
    case 'city_invalid': return 'اختر مدينة من القائمة.';
    case 'name_invalid': return 'اكتب الاسم بالحروف فقط.';
    case 'mother_exists': return 'والدتك مضافة من قبل.';
    case 'no_relatives_recorded': return 'أضف قريبًا واحدًا على الأقل في هذه الفئة قبل تأكيد اكتمالها.';
    case 'grandfather_name_missing': return 'اكتب اسم والد أمك أولًا.';
    case 'pending_scope': return 'حتى يتأكد انتسابك تضيف زوجتك أو زوجك وأبناءك فقط.';
    case 'offline': return 'تعذّر الاتصال. تحقق من اتصالك بالإنترنت ثم أعد المحاولة.';
    case 'gov_pending': return 'أُرسل التعديل للمراجعة حسب إعدادات العائلة، ولن يظهر قبل اعتماده. تابعه في «طلباتي».';
    case 'stale_preview': return 'تغيّرت البيانات منذ المراجعة. راجع الإضافة من جديد.';
    case 'confirm_required':
    case 'fingerprint_required': return 'أكّد المراجعة قبل الحفظ.';
    case 'signed_out': return 'انتهى دخولك. ادخل من جديد.';
    default: return 'حدث خطأ. أعد المحاولة.';
  }
}
