import { formatHijriArabic } from '@qurba/calendar';
import { LogoMark } from './Logo';
import { PeopleCount } from './frame/PeopleCount';
import { LandingCarousel } from './home/LandingCarousel';

// The home-screen illustration (prototype Phone): ordinary apps around the family's own app, drawn from the tokens.
const PHONE = [['☏', 'الهاتف'], ['✆', 'واتساب'], ['▦', 'التقويم'], ['✉', 'البريد'], ['◉', 'الكاميرا'], ['', 'عائلتكم'], ['☁', 'الطقس'], ['⚙', 'الإعدادات']];

// The public welcome screen. Only working features are described (D-027).
export function App() {
  const today = formatHijriArabic(new Date());
  return (
    <main className="screen welcome">
      <header className="lp-head">
        <LogoMark size={40} title="قُربى" />
        <div className="lp-brand">
          <h1 className="wordmark-sm">قُربى</h1>
          <p className="tagline">صِل رحمك يصلك ربك</p>
        </div>
        <a className="btn quiet small" href="/sign-in">تسجيل الدخول</a>
      </header>
      <PeopleCount />
      {/* Owner's study, item 7: one start button in the first screen on a phone, leading to founding (the app intent). */}
      <a className="btn gold" href="/join?intent=app">ابدأ الآن: أنشئ تطبيق عائلتكم</a>

      {/* WP8 (D-267 F6): the six approved value cards replace the static list; the same features, shown, not listed. */}
      <LandingCarousel />

      {/* #260 REC-01 (prototype #236 U01/U02, DELIVERY §1.2): the initiator section, then the three entries, each keeping its
          own intent through /join. The phone is an illustration (D-033), drawn from the design tokens. */}
      <section className="lp-init flow" aria-labelledby="init-h">
        <h2 id="init-h">كن صاحب المبادرة في عائلتك</h2>
        <p className="lead">أنشئ تطبيق عائلتكم الخاص بنفسك، دون مبرمجين.</p>
        <figure className="lp-phonefig">
          <div className="lp-phone" role="img" aria-label="أيقونة تطبيق عائلة على الشاشة الرئيسية لجوال (مثال توضيحي)">
            {PHONE.map(([g, n]) => n === 'عائلتكم'
              ? <span key={n} className="lp-app lp-fam"><span className="lp-ico">ع</span><small>{n}</small></span>
              : <span key={n} className="lp-app"><span className="lp-ico" aria-hidden="true">{g}</span><small>{n}</small></span>)}
          </div>
          <figcaption><span className="lp-pin" aria-hidden="true">↑</span> أيقونة تطبيق عائلتكم باسمها على جوالاتكم</figcaption>
        </figure>
        <p className="lp-sub">تطبيق خاص بعائلتكم: شجرتها ومجتمعها وخدماتها، باسمها وهويتها.</p>
        <div className="lp-reassure" role="note" aria-label="أيًّا كان وضع شجرتكم">
          <p className="lp-r-h">أيًّا كان وضع شجرة عائلتكم، يمكنكم البدء:</p>
          <p><span aria-hidden="true">✓</span> إن كانت لديكم شجرة جاهزة، تُستورد دون إعادة إدخال الأسماء.</p>
          <p><span aria-hidden="true">✓</span> إن كانت لديكم صورة للشجرة، نساعدكم في تحويلها إلى شجرة رقمية.</p>
          <p><span aria-hidden="true">✓</span> إن لم تكن لديكم شجرة، تبدؤون بأنفسكم وتكملونها مع أقاربكم.</p>
        </div>
        <div className="lp-steps-box">
          <h3 className="lp-steps-h">ثلاث خطوات سهلة لإنشاء تطبيق عائلتكم</h3>
          <ol className="lp-steps">
            <li><b>جهّز شجرة العائلة</b><small>استورد أو ابدأ</small></li>
            <li><b>خصص تطبيق العائلة</b><small>الاسم والألوان والشعار</small></li>
            <li><b>ادعُ أفراد العائلة</b><small>رابط واحد عبر واتساب</small></li>
          </ol>
        </div>
        <a className="btn gold" href="/join?intent=app">أنشئ تطبيق عائلتكم الآن</a>
      </section>

      <section className="ways flow" aria-label="ابدأ">
        <a className="btn primary" href="/join?intent=tree">استورد أو أنشئ شجرة عائلتك</a>
        <a className="btn quiet" href="/join?intent=join">ابحث عن عائلتك وانضم إليها</a>
        <p className="hint center">وصلتك دعوة من قريب؟ افتح رابطها مباشرة، فتصل إلى مكانك في الشجرة.</p>
      </section>

      <section className="lp-scripture" aria-label="من الكتاب والسنة">
        <blockquote className="card"><p className="verse">﴿وَاتَّقُوا اللَّهَ الَّذِي تَسَاءَلُونَ بِهِ وَالْأَرْحَامَ ۚ إِنَّ اللَّهَ كَانَ عَلَيْكُمْ رَقِيبًا﴾</p><cite className="ref">سورة النساء: ١</cite></blockquote>
        <blockquote className="card"><p className="hadith">«مَنْ سَرَّهُ أَنْ يُبْسَطَ لَهُ فِي رِزْقِهِ، أَوْ يُنْسَأَ لَهُ فِي أَثَرِهِ، فَلْيَصِلْ رَحِمَهُ»</p><cite className="ref">متفق عليه</cite></blockquote>
      </section>

      <p className="date">{today}</p>
    </main>
  );
}
