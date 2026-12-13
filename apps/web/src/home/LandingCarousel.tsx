// WP8 (D-267 F6, approved prototype U01): the public page's six value cards in a carousel. Swipe, arrows and dots;
// auto-advance pauses after any interaction and never runs under reduced motion; no controls inside the cards.
// Example data is illustrative and labelled so (D-033). Only features that work today are described (D-027).
import { useEffect, useRef, useState, type PointerEvent } from 'react';

const Example = () => <small className="lp-ex">أمثلة توضيحية</small>;

const Net = () => (
  <div className="lp-net" aria-hidden="true">
    <svg className="lp-tree" viewBox="0 0 60 60" width="54" height="54"><g fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round"><path d="M30 56V30M30 30L16 18M30 30L44 18M30 40L20 34M30 40L40 34" /></g><circle cx="16" cy="16" r="5" fill="currentColor" /><circle cx="44" cy="16" r="5" fill="currentColor" /><circle cx="30" cy="10" r="5" fill="currentColor" /></svg>
    <span className="lp-arrow">←</span>
    <div className="lp-ring">
      <b className="lp-me">أنت</b>
      {[['أبوك', 'f'], ['عمك', 'f'], ['ابن عمك', 'f'], ['أمك', 'm'], ['خالك', 'm'], ['خالتك', 'm'], ['أصهارك', 'i'], ['زوجتك', 'i']].map(([n, k], i) => (
        <span key={n} className={`lp-kin k-${k}`} style={{ ['--a' as string]: `${i * 45}deg` }}>{n}</span>))}
    </div>
  </div>
);

// Owner report 2026-12-13: every slide the same size; the kinship example is a short path, not the full card.
const PATH = [['أنت', ''], ['أبوك ناصر', 'k-f'], ['جدك سليمان', 'k-f'], ['عمك خالد', 'k-f'], ['ابن عمك سعد', 'k-f']] as const;
const Kinship = () => (
  <div className="lp-kinship">
    <div className="lp-sides" aria-hidden="true"><span className="k-f">من جهة أبيك</span><span className="k-m">من جهة أمك</span><span className="k-i">أصهارك</span></div>
    <ol className="lp-path" aria-label="مثال: صلتك بابن عمك">{PATH.map(([n, k]) => <li key={n} className={k}>{n}</li>)}</ol>
    <p className="lp-meet">الجد المشترك: سليمان</p>
    <Example />
  </div>
);
const NEWS = [
  ['🤲', 'قريب لك يحتاج مساعدة', 'يبقى الاسم مستورًا، والدعم عبر صندوق العائلة'],
  ['🏆', 'ابن عمك سعد تصدّر لعبة الذاكرة', 'ويتحداك أن تتجاوز نتيجته'],
  ['🌿', 'رُزق خالك إبراهيم بمولود', 'شارك أقاربك التهنئة'],
];

const Games = () => (
  <div className="lp-games">
    <ol className="lp-champs">
      <li><span aria-hidden="true">🥇</span><b>بطل الأسبوع</b><span>ابن عمك سعد · ٩٨٠ نقطة</span></li>
      <li><span aria-hidden="true">🏆</span><b>العائلة البطلة</b><span>عائلة الوادي · تتصدر تحدي الشهر</span></li>
    </ol>
    <Example />
  </div>
);

const CARDS = [
  { t: 'شجرة عائلتك... وعالم أقاربك', d: 'شبكة عائلية أنت مركزها، وحولك أقاربك من جهة أبيك وأمك وأصهارك.', art: <Net /> },
  { t: 'اعرف صلتك بكل قريب', d: 'من جهة أبيك أو أمك أو أصهارك: تعرض قُربى الطريق بينكما حتى الجد المشترك.', art: <Kinship /> },
  { t: 'لست مجرد اسم في شجرة', d: 'لكل فرد حسابه الخاص، يتابع أخبار أقاربه ومناسباتهم ويشارك فيها.', art: (
    <div className="lp-news">
      <ul className="lp-feed" aria-label="أمثلة من أخبار العائلة">
        {NEWS.map(([i, t, d]) => <li key={t}><span aria-hidden="true">{i}</span><b>{t}</b><small>{d}</small></li>)}
      </ul>
      <Example />
    </div>) },
  { t: 'ألعاب وتحديات تجمع العائلة', d: 'العب مع أقاربك، وتنافس على لقب بطل العائلة، ونافس العائلات الأخرى.', art: <Games /> },
  { t: 'مجتمع عائلي ينبض بالحياة', d: 'كل ما يجمعك بأقاربك من أنساب وأخبار ولقاءات، في مكان واحد.', art: (
    <ul className="lp-svc" aria-label="خدمات قُربى">{[['🌳', 'الأنساب'], ['📰', 'الأخبار'], ['💬', 'التواصل'], ['🤲', 'الإحسان'], ['🗓️', 'اللقاءات'], ['🏆', 'التحديات']].map(([i, n]) => <li key={n}><span aria-hidden="true">{i}</span>{n}</li>)}</ul>) },
  { t: 'تواصل بخصوصية واطمئنان', d: 'خصوصيتك بيدك: تختار من يرى رقمك وبياناتك من أقاربك.', art: (
    <div className="lp-priv" aria-hidden="true">
      <div><span>من يرى رقم جوالك؟</span><b>أقاربي المقربون</b></div>
      <div><span>صور النساء وبياناتهن</span><b>المحارم ونساء العائلة</b></div>
      <div><span>تاريخ ميلادك</span><b>أنا فقط</b></div>
    </div>) },
];

const reducedMotion = () => typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

export function LandingCarousel() {
  const [i, setI] = useState(0);
  const [paused, setPaused] = useState(false);
  const x0 = useRef<number | null>(null);
  const [reduced, setReduced] = useState(reducedMotion);
  const dots = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return;
    const m = window.matchMedia('(prefers-reduced-motion: reduce)');
    const on = () => setReduced(m.matches);
    m.addEventListener?.('change', on);
    return () => m.removeEventListener?.('change', on);
  }, []);
  useEffect(() => {
    if (paused || reduced) return;
    const t = setInterval(() => setI(v => (v + 1) % CARDS.length), 6000);
    return () => clearInterval(t);
  }, [paused, reduced]);
  const to = (n: number) => { setPaused(true); setI((n + CARDS.length) % CARDS.length); };
  const down = (e: PointerEvent) => { x0.current = e.clientX; };
  const up = (e: PointerEvent) => { if (x0.current == null) return; const dx = e.clientX - x0.current; x0.current = null; if (Math.abs(dx) > 40) to(i + (dx > 0 ? 1 : -1)); };
  return (
    <section className="lp-car" aria-roledescription="عرض متتابع" aria-label="ما تقدمه قُربى"
      onFocus={() => setPaused(true)} onMouseEnter={() => setPaused(true)}
      onKeyDown={e => {
        const n = e.key === 'ArrowLeft' ? i + 1 : e.key === 'ArrowRight' ? i - 1 : null;
        if (n == null) return;
        to(n);
        if ((e.target as HTMLElement).getAttribute('role') === 'tab') dots.current?.querySelectorAll<HTMLButtonElement>('[role=tab]')[(n + CARDS.length) % CARDS.length]?.focus();
      }}>
      <div className="lp-track" onPointerDown={e => { setPaused(true); down(e); }} onPointerUp={up}>
        {CARDS.map((c, n) => (
          <article key={c.t} className="lp-card" aria-roledescription="بطاقة" aria-label={`${n + 1} من ${CARDS.length}`} aria-hidden={n !== i}>
            <h2>{c.t}</h2><p>{c.d}</p><div className="lp-art">{c.art}</div>
          </article>))}
      </div>
      <div className="lp-ctrl">
        <button type="button" aria-label="البطاقة السابقة" onClick={() => to(i - 1)}>→</button>
        <div className="lp-dots" role="tablist" aria-label="البطاقات" ref={dots}>
          {CARDS.map((c, n) => <button key={c.t} type="button" role="tab" aria-selected={n === i} tabIndex={n === i ? 0 : -1} aria-label={c.t} onClick={() => to(n)} />)}
        </div>
        <button type="button" aria-label="البطاقة التالية" onClick={() => to(i + 1)}>←</button>
      </div>
    </section>
  );
}
