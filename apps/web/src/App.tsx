import { formatHijriArabic } from '@qurba/calendar';
import { LogoMark } from './Logo';
import { PeopleCount } from './frame/PeopleCount';
import { LandingCarousel } from './home/LandingCarousel';

// The public welcome screen. Only working features are described (D-027).
export function App() {
  const today = formatHijriArabic(new Date());
  return (
    <main className="screen welcome">
      <header className="brand">
        <LogoMark size={64} title="قُربى" />
        <div>
          <h1 className="wordmark">قُربى</h1>
          <p className="tagline">صِل رحمك يصلك ربك</p>
        </div>
      </header>
      <PeopleCount />

      {/* WP8 (D-267 F6): the six approved value cards replace the static list; the same features, shown, not listed. */}
      <LandingCarousel />

      {/* Approved UX (U01): whatever state the family's tree is in, they can start. Statements, not controls. */}
      <div className="lp-reassure" role="note" aria-label="أيًّا كان وضع شجرتكم">
        <p className="lp-r-h">أيًّا كان وضع شجرة عائلتكم، يمكنكم البدء:</p>
        <p><span aria-hidden="true">✓</span> إن كانت لديكم شجرة جاهزة، تُستورد دون إعادة إدخال الأسماء.</p>
        <p><span aria-hidden="true">✓</span> إن كانت لديكم صورة للشجرة، نساعدكم في تحويلها إلى شجرة رقمية.</p>
        <p><span aria-hidden="true">✓</span> إن لم تكن لديكم شجرة، تبدؤون بأنفسكم وتكملونها مع أقاربكم.</p>
      </div>

      <div className="ways flow">
        <a className="btn primary" href="/join">حساب جديد</a>
        <p className="hint center">أنشئ شجرة عائلتك، أو انضم إلى عائلتك إن كانت في قُربى.</p>
        <a className="btn quiet" href="/sign-in">تسجيل الدخول</a>
        <p className="hint center">لمن لديه حساب في قُربى.</p>
      </div>
      <p className="note invite-note">وصلتك دعوة من أحد أقاربك؟ افتح رابطها بدلًا من التسجيل هنا: يسجّلك بسهولة ويربطك بمكانك الصحيح في شجرة عائلتك.</p>

      <section className="card scripture" aria-label="آية وحديث">
        <p className="verse">﴿وَاتَّقُوا اللَّهَ الَّذِي تَسَاءَلُونَ بِهِ وَالْأَرْحَامَ ۚ إِنَّ اللَّهَ كَانَ عَلَيْكُمْ رَقِيبًا﴾</p>
        <p className="ref">سورة النساء: ١</p>
        <hr />
        <p className="hadith">«مَنْ سَرَّهُ أَنْ يُبْسَطَ لَهُ فِي رِزْقِهِ، أَوْ يُنْسَأَ لَهُ فِي أَثَرِهِ، فَلْيَصِلْ رَحِمَهُ»</p>
        <p className="ref">متفق عليه</p>
      </section>

      <p className="date">{today}</p>
    </main>
  );
}
