import { getConsents, getFeed } from '../feed/api';
import { getPending } from '../imports/api';
import { pendingClaims } from '../join/api';
import { getSummary } from '../games/api';
import { GAMES } from '../games/engines';
import { toArabicDigits } from '@qurba/calendar';
import { pushState } from '../notifications/push';

// «يحتاجك» (D-124, D-125): what waits for this member's answer, most pressing first, each with one action. Gathered
// from the screens that already own each thing; nothing new is stored. A source that fails is left out, not guessed.

export type NeedKind = 'need' | 'confirm' | 'visit' | 'game' | 'meet';
export interface Need { id: string; k: NeedKind; kind: string; text: string; sub?: string; at?: string; act: string; href: string }

const AR = (n: number) => toArabicDigits(n);
const call = <T,>(path: string): Promise<T> => fetch(`/api/${path}`, { credentials: 'same-origin' }).then(r => { if (!r.ok) throw new Error(String(r.status)); return r.json() as Promise<T>; });
const safe = <T,>(p: Promise<T>, empty: T) => p.catch(() => empty);

interface Direct { id: string; requester: string; title: string | null; biller: string; amount: number; state: string; mine: boolean; helping: boolean; createdAt: string; household?: number | null; orphans?: number | null; remaining?: number; payments?: { id: string; declared: number; answer: string; declaredAt: string }[] }
interface Gathering { id: string; title: string; kindName: string; state: string; createdAt: string; answered: boolean; mine: boolean; organizer: { name: string; title: string | null } }

export async function loadNeeds(): Promise<Need[]> {
  const [claims, pending, consents, direct, games, gatherings, news] = await Promise.all([
    safe(pendingClaims(), []), safe(getPending(), []), safe(getConsents(), []), safe(call<Direct[]>('ihsan/direct'), []),
    safe(getSummary().then(s => s.challenges), []), safe(call<Gathering[]>('gatherings'), []), safe(getFeed('news'), []),
  ]);
  const arr = <T,>(x: T[]): T[] => (Array.isArray(x) ? x : []);
  const out: Need[] = [];
  // D-092: until a sign-in is saved, losing the phone loses the account; first in the list.
  const me = await safe(call<{ password?: unknown; google?: unknown } | null>('me'), null);
  if (me && !me.password && !me.google) out.push({ id: 'save-sign-in', k: 'confirm', kind: 'حسابك', text: 'احفظ دخولك ببريدك أو حساب Google', sub: 'حتى لا يدخل غيرك باسمك، وتعود إليه من أي جهاز', act: 'احفظه', href: '/account' });
  // D-131: notifications on this device, right after the sign-in; it stays here until they are on.
  const ps = await safe(pushState(), 'server_off' as const);
  if (ps === 'off' || ps === 'denied' || ps === 'ios_install' || ps === 'in_app') out.push({ id: 'push', k: 'confirm', kind: 'التنبيهات', text: 'فعّل التنبيهات لتعرف أخبار عائلتك أول بأول', sub: ps === 'ios_install' ? 'على الآيفون: أضف قُربى إلى الشاشة الرئيسية أولًا' : ps === 'denied' ? 'منعتها من قبل؛ نريك كيف تسمح بها' : 'تنبيه بلا أسماء ولا تفاصيل، ولا أكثر من واحد كل عشر دقائق', act: 'فعّلها', href: '/notifications' });
  // Help: a payment declared for my own request waits for my answer; then relatives' open needs.
  for (const d of arr(direct)) {
    if (d.mine) for (const p of d.payments ?? []) if (p.answer === 'pending') out.push({ id: `pay:${p.id}`, k: 'need', kind: 'إحسان', text: `أُعلن سداد ${AR(p.declared)} ر.س من «${d.title || d.biller}». هل وصل؟`, at: p.declaredAt, act: 'أجب', href: '/ihsan#need' });
    if (!d.mine && !d.helping && d.state === 'open') {
      const fam = d.household ? `أسرة من ${AR(d.household)}${d.orphans ? (d.orphans === 2 ? ' فيها يتيمان' : d.orphans === 1 ? ' فيها يتيم' : ` فيها ${AR(d.orphans)} أيتام`) : ''}` : '';
      out.push({ id: `help:${d.id}`, k: 'need', kind: 'حاجة', text: `${d.title || `فاتورة ${d.biller}`} · بقي ${AR(d.remaining ?? d.amount)} ر.س`, sub: [d.requester, fam].filter(Boolean).join(' · '), at: d.createdAt, act: 'ساعد', href: `/ihsan#help` });
    }
  }
  for (const c of arr(claims)) out.push({ id: `claim:${c.id}`, k: 'confirm', kind: 'تأكيد نسب', text: `هل تعرف ${c.nasab}؟`, sub: 'تأكيدك يدخله مكانه في الشجرة', at: c.askedAt, act: 'أجب', href: '/confirmations' });
  for (const p of arr(pending)) if (!p.mine) out.push({ id: `change:${p.id}`, k: 'confirm', kind: 'تأكيد', text: p.detail || `تعديل على ${p.targetName}`, sub: p.author ? `من ${p.author}` : undefined, at: p.createdAt, act: 'أجب', href: '/confirmations' });
  for (const p of arr(consents)) out.push({ id: `consent:${p.id}`, k: 'confirm', kind: 'موافقة', text: `خبر عنك من ${p.author.name} ينتظر موافقتك`, at: p.createdAt, act: 'راجعه', href: '/consents' });
  const since = Date.now() - 14 * 86400_000;
  for (const p of arr(news)) if (p.subtype === 'illness' && Date.parse(p.createdAt) >= since) {
    const who = p.about ?? p.author;
    out.push({ id: `visit:${p.id}`, k: 'visit', kind: 'صِل', text: `${who.title && who.title !== 'أنت' ? `${who.title} ` : ''}${who.name} مريض`, sub: 'اسأل عنه وادعُ له', at: p.createdAt, act: 'اسأل عنه', href: `/tree/${who.personId}` });
  }
  for (const c of arr(games)) if (c.state === 'waiting_me') out.push({ id: `game:${c.id}`, k: 'game', kind: 'تحدٍّ', text: `${c.other.title ? `${c.other.title} ` : ''}${c.other.name} تحدّاك في «${GAMES[c.game].name}»`, sub: `نتيجته ${AR(c.theirScore ?? 0)}`, at: c.createdAt, act: 'العب', href: `/games/challenge/${c.id}` });
  for (const g of arr(gatherings)) if (!g.mine && !g.answered && g.state === 'idea') out.push({ id: `meet:${g.id}`, k: 'meet', kind: 'لقاء', text: `${g.title}: ما رأيك؟`, sub: `يقترحه ${g.organizer.title ? `${g.organizer.title} ` : ''}${g.organizer.name}`, at: g.createdAt, act: 'رأيك', href: `/gatherings/${g.id}` });
  return out;
}
