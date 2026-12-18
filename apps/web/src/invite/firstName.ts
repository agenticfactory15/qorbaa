import { normalizeName } from '@qurba/arabic';

/**
 * D-303 (owner, 2026-12-17): every name check (personal invitation and the public family link's questions) asks for
 * a relative's first name only. A typed answer
 * with more than one word (a compound such as «عبد الله» counts as one, as the server's match does) is confirmed with
 * him before it is sent, so a full name does not spend one of his tries.
 */
export const moreThanFirstName = (typed: string) => normalizeName(typed).includes(' ');

export const FIRST_NAME_ONLY = 'كتبت أكثر من كلمة. المطلوب الاسم الأول فقط، دون اسم الأب أو العائلة.';
export const KEEP_TYPED = 'نعم، هذا هو الاسم الأول';
export const EDIT_TYPED = 'أعدّل الاسم';

/** The field's label: «الاسم الأول» first (owner). It still reads «… والدك للتحقق» for the deployment browser check. */
export const firstNameLabel = (whose: string) => `الاسم الأول لـ${whose} للتحقق`;
