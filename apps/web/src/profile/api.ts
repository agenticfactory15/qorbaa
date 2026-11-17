// Client for the profile endpoints (services/api/src/profile, FR-007).
import { ApiError } from '../auth/api';

export type Audience = 'verified' | 'close' | 'mahrams_women' | 'self';
export interface Kin { given: string; alive: boolean | null; confirmed: boolean }
export interface Profile {
  gender: 'm' | 'f';
  givenName: string;
  birth: { calendar: 'hijri_umq' | 'greg'; year: number } | null;
  city: string | null;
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
  const json = (await r.json().catch(() => null)) as { error?: string } | null;
  if (!r.ok) throw new ApiError(r.status, json?.error ?? `http_${r.status}`);
  return json as T;
}

/** D-119 «اكتمال ملفك وعائلتك». */
export type ItemState = 'done' | 'missing' | 'none' | 'unknown';
export interface CompletionItem { key: string; group: 'self' | 'family'; state: ItemState; count?: number; declarable: boolean }
export interface Completion {
  percent: number; done: string[]; missing: string[]; relatives: { joined: number; total: number };
  items?: CompletionItem[]; next?: string | null; self?: { done: number; total: number }; family?: { done: number; total: number }; invites?: { joined: number; total: number };
}
export const declare = (category: string, state: 'none' | 'unknown' | null) => call<Profile>('/declarations', 'PUT', { category, state });
export const getProfile = () => call<Profile>('');
export const setBirth = (calendar: 'hijri_umq' | 'greg', year: number) => call<Profile>('/birth', 'PUT', { calendar, year });
export const setCity = (city: string, audience: Audience) => call<Profile>('/city', 'PUT', { city, audience });
export const setPhone = (phone: string, audience: Audience) => call<Profile>('/phone', 'PUT', { phone, audience });
export const addKin = (kind: 'mother' | 'spouse' | 'milk_mother' | 'maternal_uncle', name: NameParts, alive: boolean | null) =>
  call<Profile>('/kin', 'POST', { kind, name, alive });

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
    case 'city_invalid': return 'اكتب اسم المدينة.';
    case 'name_invalid': return 'اكتب الاسم بالحروف فقط.';
    case 'mother_exists': return 'والدتك مضافة من قبل.';
    case 'grandfather_name_missing': return 'اكتب اسم والد أمك أولًا.';
    case 'offline': return 'تعذّر الاتصال. تحقق من اتصالك بالإنترنت ثم أعد المحاولة.';
    case 'signed_out': return 'انتهى دخولك. ادخل من جديد.';
    default: return 'حدث خطأ. أعد المحاولة.';
  }
}
