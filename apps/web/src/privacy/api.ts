// Client for privacy (services/api/src/policy): «خصوصيتي», a relative's personal fields, silent block, aggregate taps.
import { ApiError } from '../auth/api';

export type Audience = 'verified' | 'close' | 'mahrams_women' | 'self';
export type SettingField = 'profile' | 'media' | 'messaging' | 'phone' | 'city';
export interface PrivacyView { audiences: Record<SettingField, Audience>; options: Audience[]; reach: Record<Audience, number>; blocked: { personId: string; name: string }[]; presence?: Audience | null; inherited?: Record<SettingField | 'presence', boolean>; kunya?: { value: string | null; public: boolean } | null }
export interface PersonProfile { personId: string; name: string; registered: boolean; birth: { calendar: string; year: number } | null; city: string | null; phone: string | null; canBlock: boolean; blockedByMe: boolean }

async function call<T>(path: string, init: RequestInit = {}): Promise<T> {
  let r: Response;
  try { r = await fetch(`/api/${path}`, { credentials: 'same-origin', headers: { 'content-type': 'application/json' }, ...init }); } catch { throw new ApiError(0, 'offline'); }
  if (r.status === 204) return undefined as T;
  const json = (await r.json().catch(() => null)) as { error?: string } | null;
  if (!r.ok) throw new ApiError(r.status, json?.error ?? `http_${r.status}`);
  return json as T;
}
export const getPrivacy = () => call<PrivacyView>('privacy');
export const setPresence = (audience: Audience | null) => call<PrivacyView>('privacy/presence', { method: 'PUT', body: JSON.stringify({ audience }) });
/** D-147: her kunya shown in the tree to those who do not see her name. */
export const setPrivacy = (field: SettingField, audience: Audience | null) => call<PrivacyView>('privacy', { method: 'PUT', body: JSON.stringify({ field, audience }) });
export const getPersonProfile = (id: string) => call<PersonProfile>(`persons/${id}/profile`);
export const block = (personId: string) => call<{ blocked: boolean }>('blocks', { method: 'POST', body: JSON.stringify({ personId }) });
export const unblock = (personId: string) => call<{ blocked: boolean }>(`blocks/${personId}`, { method: 'DELETE' });
export const tap = (kind: 'call' | 'whatsapp') => { void call<void>('metrics/tap', { method: 'POST', body: JSON.stringify({ kind }) }).catch(() => undefined); };

export const AUDIENCE_LABEL: Record<Audience, string> = { verified: 'جميع أقاربي الموثَّقين', close: 'أقاربي المقرّبون', mahrams_women: 'المحارم والنساء فقط', self: 'أنا فقط' };
export const FIELD_LABEL: Record<SettingField, string> = { profile: 'من يرى ملفي الشخصي؟', media: 'من يرى صوري وأخباري؟', messaging: 'من يراسلني؟', phone: 'رقم جوالي', city: 'مدينتي' };

export const PRIVACY_QUESTION: Record<SettingField, string> = {
  profile: 'من يرى ملفي الشخصي؟', media: 'من يرى صوري وأخباري؟', messaging: 'من يستطيع مراسلتي؟',
  phone: 'من يرى رقم جوالي؟', city: 'من يرى مدينتي؟',
};
