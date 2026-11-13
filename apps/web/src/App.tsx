import { formatHijriArabic } from '@qurba/calendar';
import { LogoMark } from './Logo';

// Foundation build: only the welcome screen exists. No controls are shown until their flows work (D-027).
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

      <section className="card scripture" aria-label="آية وحديث">
        <p className="verse">﴿وَاتَّقُوا اللَّهَ الَّذِي تَسَاءَلُونَ بِهِ وَالْأَرْحَامَ ۚ إِنَّ اللَّهَ كَانَ عَلَيْكُمْ رَقِيبًا﴾</p>
        <p className="ref">سورة النساء: ١</p>
        <hr />
        <p className="hadith">«مَنْ سَرَّهُ أَنْ يُبْسَطَ لَهُ فِي رِزْقِهِ، أَوْ يُنْسَأَ لَهُ فِي أَثَرِهِ، فَلْيَصِلْ رَحِمَهُ»</p>
        <p className="ref">متفق عليه</p>
      </section>

      <p className="promise">سأكون لك <b>خير معين</b> في صلة رحمك: أذكّرك بأقاربك في وقتهم، وأجمع لك أخبارهم في مكان واحد.</p>

      <p className="note" role="status">هذه النسخة التأسيسية من قُربى. يبدأ انضمامك برابط دعوة خاص من أحد أقاربك.</p>
      <a className="btn quiet" href="/sign-in">لديك دخول؟ ادخل</a>
      <a className="btn quiet" href="/join">ليس لديك رابط؟ ابحث عن مكانك في عائلتك</a>
      <p className="date">{today}</p>
    </main>
  );
}
