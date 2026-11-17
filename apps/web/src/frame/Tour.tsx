import { useEffect, useLayoutEffect, useState } from 'react';
import { toArabicDigits } from '@qurba/calendar';

// Owner's notes 5 and 12 (2026-11-16): on the first visit to the home page, a short tour lights each part of the app in
// turn and says what it holds. He can skip it, and ask not to see it again; «جولة تعريفية» in «حسابي» replays it.
// Remembered on this device only (a convenience, not data).

export interface TourStep { target: string; title: string; text: string }
export const TOUR_STEPS: TourStep[] = [
  { target: '.bottom-nav a[href="/"]', title: 'الرئيسية', text: 'نشاط عائلتك: الأخبار والمناسبات والذكريات، ومن يراها تحدده أنت.' },
  { target: '.bottom-nav a[href="/tree"]', title: 'الشجرة', text: 'شجرة عائلتك. اضغط أي اسم لتنتقل إليه، وأضف من تراه ناقصًا، وادعُ من لم ينضم.' },
  { target: '.bottom-nav .publish', title: 'بادر', text: 'انشر خبرًا، أو اكتب ذكرى، أو ادعُ قريبًا، أو اطلب مساعدة.' },
  { target: '.bottom-nav a[href="/games"]', title: 'الألعاب', text: 'ألعاب قصيرة للذاكرة والتركيز والاستدلال، تتحدى بها أقاربك.' },
  { target: '.bottom-nav a[href="/ihsan"]', title: 'الإحسان', text: 'تعاون العائلة في سداد الفواتير والحاجات، دون أن يمر مال عبر قُربى.' },
  { target: '.app-top .ring-link', title: 'اكتمال ملفك وعائلتك', text: 'نسبة خاصة بك تدلّك على الخطوة الناقصة التالية.' },
  { target: '.app-top a[href="/inbox"]', title: 'الإشعارات', text: 'ما يخصك: دعوة قُبلت، تعليق، تأكيد ينتظرك.' },
  { target: '.app-top a[href="/account"]', title: 'حسابي', text: 'دخولك وصورتك وخصوصيتك وعائلتك والتأكيدات.' },
];
const KEY = 'qurba.tour';
export const tourState = (): 'done' | 'never' | 'later' | null => {
  try { const v = localStorage.getItem(KEY); if (v === 'done' || v === 'never') return v; return sessionStorage.getItem(KEY) ? 'later' : null; } catch { return 'done'; }
};
// Finished or «لا تعرضها مرة أخرى»: kept. Skipped: not again in this visit, offered again next time.
const remember = (v: 'done' | 'never' | 'later') => { try { if (v === 'later') sessionStorage.setItem(KEY, '1'); else localStorage.setItem(KEY, v); } catch { /* private mode */ } };
/** «جولة تعريفية» from the account page. */
export const replayTour = () => { try { localStorage.removeItem(KEY); } catch { /* ignore */ } location.assign('/?tour=1'); };

export function Tour({ steps = TOUR_STEPS, onEnd }: { steps?: TourStep[]; onEnd: () => void }) {
  const live = steps.filter(s => typeof document !== 'undefined' && document.querySelector(s.target));
  const [i, setI] = useState(0);
  const [never, setNever] = useState(false);
  const [box, setBox] = useState<DOMRect | null>(null);
  const step = live[i];
  useLayoutEffect(() => {
    if (!step) return;
    const el = document.querySelector(step.target) as HTMLElement | null;
    el?.scrollIntoView?.({ block: 'nearest' });
    setBox(el ? el.getBoundingClientRect() : null);
  }, [i, step]);
  useEffect(() => {
    const on = () => { const el = step && document.querySelector(step.target); if (el) setBox(el.getBoundingClientRect()); };
    addEventListener('resize', on); return () => removeEventListener('resize', on);
  }, [step]);
  if (!step) return null;
  const end = (finished = false) => { remember(never ? 'never' : finished ? 'done' : 'later'); onEnd(); };
  const below = !box || box.top < innerHeight / 2;
  const pad = 6;
  return (
    <div className="tour" role="dialog" aria-modal="true" aria-labelledby="tour-h" onKeyDown={e => e.key === 'Escape' && end()}>
      {box && <div className="tour-spot" style={{ top: box.top - pad, left: box.left - pad, width: box.width + pad * 2, height: box.height + pad * 2 }} aria-hidden="true" />}
      <div className={`tour-card ${below ? 'below' : 'above'}`} style={box ? (below ? { top: Math.min(box.bottom + 14, innerHeight - 230) } : { bottom: innerHeight - box.top + 14 }) : { top: 80 }}>
        <p className="hint">{toArabicDigits(i + 1)} من {toArabicDigits(live.length)}</p>
        <h2 id="tour-h" className="subtitle">{step.title}</h2>
        <p>{step.text}</p>
        <label className="choice-item small"><input type="checkbox" checked={never} onChange={e => setNever(e.target.checked)} /><span>لا تعرض هذه الجولة مرة أخرى</span></label>
        <div className="row-btns">
          {i < live.length - 1 ? <button type="button" className="btn primary small" autoFocus onClick={() => setI(i + 1)}>التالي</button> : <button type="button" className="btn primary small" autoFocus onClick={() => end(true)}>انتهيت</button>}
          {i > 0 && <button type="button" className="btn quiet small" onClick={() => setI(i - 1)}>السابق</button>}
          <button type="button" className="btn quiet small" onClick={() => end()}>تخطَّ</button>
        </div>
      </div>
    </div>
  );
}
