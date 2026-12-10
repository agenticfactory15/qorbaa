// U01: Qorbaa's public page, the prototype's default start. Four value cards in a carousel (swipe, arrows, dots; it
// pauses after any interaction and does not move under reduced motion; no buttons inside the cards), then the
// initiator section and the two fixed entries. The verse, hadith and tagline are App.tsx's, unchanged.
import { useEffect, useRef, useState, type PointerEvent } from 'react';
import { AppIcon, QurbaMark } from './ui';
import { defaultConfig, go, note, set, useStore } from './store';

/** Start a founder intent from the public page (U02): app, tree or join; each keeps its own path. */
export function beginIntent(intent: 'app' | 'tree' | 'join') {
  set({ intent, journey: intent === 'app' ? 'A' : intent === 'tree' ? 'H' : 'P' });
  note(intent === 'app' ? 'اختار الزائر: أنشئ تطبيق عائلتكم' : intent === 'tree' ? 'اختار الزائر: استورد أو أنشئ شجرة عائلتك' : 'اختار الزائر: ابحث عن عائلتك وانضم إليها');
  go('family');
}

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

const CARDS = [
  { t: 'شجرة عائلتك... وعالم أقاربك', d: 'شبكة اجتماعية عائلية، أنت مركزها وأقاربك من حولك. أقاربك من جهة أبيك وأمك وأصهارك.', art: <Net /> },
  { t: 'لست مجرد اسم في شجرة', d: 'لكل فرد حسابه الخاص، يشارك أخباره ويتواصل مع أقاربه ويصل رحمه.', art: (
    <div className="lp-feed" aria-hidden="true">
      <div><b>سعد بن ناصر</b><span>رُزقت بمولود، أسميته عبدالله 🌿</span><small>٢٤ تهنئة</small></div>
      <div><b>خالك إبراهيم</b><span>ساهم في صندوق العائلة لدعم طلاب العلم</span><small>جزاه الله خيرًا</small></div>
    </div>) },
  { t: 'مجتمع عائلي ينبض بالحياة', d: 'كل ما يجمعك بأقاربك، في مكان واحد.', art: (
    <ul className="lp-svc" aria-label="خدمات قُربى">{[['🌳', 'الأنساب'], ['📰', 'الأخبار'], ['💬', 'التواصل'], ['🤲', 'الإحسان'], ['🗓️', 'اللقاءات'], ['🏆', 'التحديات']].map(([i, n]) => <li key={n}><span aria-hidden="true">{i}</span>{n}</li>)}</ul>) },
  { t: 'تواصل بخصوصية واطمئنان', d: 'خصوصيتك بيدك.', art: (
    <div className="lp-priv" aria-hidden="true">
      <div><span>من يرى رقم جوالك؟</span><b>أقاربي المقربون</b></div>
      <div><span>صور النساء وبياناتهن</span><b>المحارم ونساء العائلة</b></div>
      <div><span>تاريخ ميلادك</span><b>أنا فقط</b></div>
    </div>) },
];

function Carousel() {
  const [i, setI] = useState(0);
  const [paused, setPaused] = useState(false);
  const x0 = useRef<number | null>(null);
  const reduced = typeof matchMedia !== 'undefined' && matchMedia('(prefers-reduced-motion: reduce)').matches;
  useEffect(() => { if (paused || reduced) return; const t = setInterval(() => setI(v => (v + 1) % CARDS.length), 6000); return () => clearInterval(t); }, [paused, reduced]);
  const to = (n: number) => { setPaused(true); setI((n + CARDS.length) % CARDS.length); };
  const down = (e: PointerEvent) => { x0.current = e.clientX; };
  const up = (e: PointerEvent) => { if (x0.current == null) return; const dx = e.clientX - x0.current; x0.current = null; if (Math.abs(dx) > 40) to(i + (dx > 0 ? 1 : -1)); };
  return (
    <section className="lp-car" aria-roledescription="عرض متتابع" aria-label="ما تقدمه قُربى"
      onKeyDown={e => { if (e.key === 'ArrowLeft') to(i + 1); if (e.key === 'ArrowRight') to(i - 1); }}>
      <div className="lp-track" onPointerDown={down} onPointerUp={up} style={{ transform: `translateX(${i * 100}%)` }}>
        {CARDS.map((c, n) => (
          <article key={c.t} className="lp-card" aria-roledescription="بطاقة" aria-label={`${n + 1} من ${CARDS.length}`} aria-hidden={n !== i}>
            <h2>{c.t}</h2><p>{c.d}</p>{c.art}
          </article>))}
      </div>
      <div className="lp-ctrl">
        <button type="button" aria-label="البطاقة السابقة" onClick={() => to(i - 1)}>→</button>
        <div className="lp-dots" role="tablist" aria-label="البطاقات">{CARDS.map((c, n) => <button key={c.t} type="button" role="tab" aria-selected={n === i} aria-label={c.t} onClick={() => to(n)} />)}</div>
        <button type="button" aria-label="البطاقة التالية" onClick={() => to(i + 1)}>←</button>
      </div>
    </section>
  );
}

function Phone() {
  const c = defaultConfig();
  const plain = (bg: string, t: string) => <span className="hs-plain" style={{ background: bg }}>{t}</span>;
  return (
    <div className="lp-phone" aria-label="تطبيق عائلة الوادي على الشاشة الرئيسية لجوال (مثال)" role="img">
      <div className="pv-grid">
        <span className="pv-app">{plain('#34C759', '☏')}<small>الهاتف</small></span>
        <span className="pv-app">{plain('#25D366', '✆')}<small>واتساب</small></span>
        <span className="pv-app">{plain('#5856D6', '▦')}<small>التقويم</small></span>
        <span className="pv-app">{plain('#FF9500', '✉')}<small>البريد</small></span>
        <span className="pv-app">{plain('#555', '◉')}<small>الكاميرا</small></span>
        <span className="pv-app lp-fam"><AppIcon c={c} size={44} /><small>{c.short}</small></span>
        <span className="pv-app">{plain('#0A84FF', '☁')}<small>الطقس</small></span>
        <span className="pv-app">{plain('#8E8E93', '⚙')}<small>الإعدادات</small></span>
      </div>
    </div>
  );
}

export function Public() {
  const s = useStore();
  return (
    <div className="lp">
      <header className="lp-head"><QurbaMark /><p className="lp-tag">صِل رحمك يصلك ربك</p>
        <button type="button" className="btn quiet small" onClick={() => go('signin')}>تسجيل الدخول</button></header>
      <Carousel />
      <section className="lp-init" aria-labelledby="init-h">
        <h2 id="init-h">كن صاحب المبادرة في عائلتك</h2>
        <p className="lead">أنشئ تطبيق عائلتكم الخاص بنفسك، دون مبرمجين.</p>
        <Phone />
        <p className="lp-sub">شجرة العائلة ومجتمعها وخدماتها، بهويتها الخاصة.</p>
        <ul className="lp-reassure">
          <li><b>لديك شجرة عائلة جاهزة؟</b> استوردها دون إعادة إدخال الأسماء.</li>
          <li><b>لديك صورة لشجرة العائلة؟</b> نساعدك في تحويلها إلى شجرة رقمية.</li>
          <li><b>ليس لديكم شجرة عائلة؟</b> ابدأ بنفسك وأكملها مع أقاربك.</li>
        </ul>
        <ol className="lp-steps"><li>جهّز شجرة العائلة</li><li>خصص تطبيق العائلة</li><li>ادعُ أفراد العائلة</li></ol>
        <button type="button" className="btn gold" onClick={() => beginIntent('app')}>أنشئ تطبيق عائلتكم الآن</button>
      </section>
      <section className="lp-entries" aria-label="ابدأ">
        <button type="button" className="btn primary" onClick={() => beginIntent('tree')}>استورد أو أنشئ شجرة عائلتك</button>
        <button type="button" className="btn quiet" onClick={() => beginIntent('join')}>ابحث عن عائلتك وانضم إليها</button>
        <p className="hint">وصلتك دعوة من قريب؟ افتح رابطها مباشرة، فتصل إلى مكانك في الشجرة.</p>
        {s.signedIn && <button type="button" className="btn quiet small" onClick={() => go('real:/tree')}>متابعة إلى حسابك</button>}
      </section>
      <section className="lp-scripture" aria-label="من الكتاب والسنة">
        <blockquote><p>﴿وَاتَّقُوا اللَّهَ الَّذِي تَسَاءَلُونَ بِهِ وَالْأَرْحَامَ ۚ إِنَّ اللَّهَ كَانَ عَلَيْكُمْ رَقِيبًا﴾</p><cite>سورة النساء: ١</cite></blockquote>
        <blockquote><p>«مَنْ سَرَّهُ أَنْ يُبْسَطَ لَهُ فِي رِزْقِهِ، أَوْ يُنْسَأَ لَهُ فِي أَثَرِهِ، فَلْيَصِلْ رَحِمَهُ»</p><cite>متفق عليه</cite></blockquote>
      </section>
    </div>
  );
}

/** Sign in from the public page: the intent, if any, is kept and resumed (U02 «preserve the intent»). */
export function SignIn() {
  const s = useStore();
  const done = (how: string) => {
    set({ signedIn: true, account: true }); note(`دخل بحسابه (${how}) — محاكاة`);
    go(s.history.includes('family') || s.history.includes('method') ? 'method' : 'real:/tree');
  };
  return (
    <section className="r1 flow m-center">
      <QurbaMark />
      <h1 className="title">تسجيل الدخول</h1>
      <button type="button" className="btn primary" onClick={() => done('Google')}>المتابعة باستخدام Google</button>
      <button type="button" className="btn quiet" onClick={() => done('البريد')}>البريد الإلكتروني</button>
      <p className="hint">ما بدأته يبقى كما هو بعد الدخول.</p>
      <button type="button" className="btn quiet small" onClick={() => go('public')}>رجوع</button>
    </section>
  );
}
