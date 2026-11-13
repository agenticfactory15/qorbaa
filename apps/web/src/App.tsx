import { formatHijriArabic } from '@qurba/calendar';
import { LogoMark } from './Logo';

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

      {/* Owner's review: clearer and more inviting; only what Qurba does today (no promise of reminders, D-076). */}
      <section className="pitch flow" aria-labelledby="pitch-h">
        <h2 id="pitch-h" className="pitch-title">عائلتك كلها في مكان واحد</h2>
        <ul className="pitch-list">
          <li><b>شجرة نسبك من جهة أبيك وأمك</b><span>اعرف أين تلتقي بكل قريب، وشارك بطاقة نسبك برمز يمسحه أقاربك.</span></li>
          <li><b>أخبار العائلة أولًا بأول</b><span>مولود، زواج، تخرّج، ومناسبات العائلة بمواعيدها، تصلك ويصل تهنئتك.</span></li>
          <li><b>خصوصيتك بيدك</b><span>أنت من يختار من يرى رقمك ومدينتك وصورتك، ومن لم ينضم لا يرى شيئًا.</span></li>
          <li><b>صلة تدوم</b><span>ادعُ أقاربك برسالة واتساب باسمه وقرابته، وابقَ قريبًا من كبار العائلة.</span></li>
        </ul>
      </section>

      <a className="btn primary" href="/join">ابحث عن مكانك في عائلتك</a>
      <a className="btn quiet" href="/sign-in">لديك دخول؟ ادخل</a>
      <p className="hint center">وصلك رابط دعوة خاص من أحد أقاربك؟ افتحه، فهو أسرع طريق إلى مكانك.</p>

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
