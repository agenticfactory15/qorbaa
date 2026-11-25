import { formatHijriArabic } from '@qurba/calendar';
import { LogoMark } from './Logo';
import { PeopleCount } from './frame/PeopleCount';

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

      {/* Owner's note 28 and #68-37 (2026-11-17): what Qurba does today, short; two ways in, and the invitation as a note. */}
      <section className="pitch flow" aria-labelledby="pitch-h">
        <h2 id="pitch-h" className="pitch-title">عائلتك كلها في مكان واحد</h2>
        <ul className="feature-grid">
          <li><b>شجرة النسب</b><span>من جهة أبيك وأمك، يؤكدها أقاربك، وتطبعها رسمة.</span></li>
          <li><b>أخبار العائلة</b><span>مولود وزواج ومرض، وذكرى من رحلوا وتاريخ العائلة.</span></li>
          <li><b>الإحسان</b><span>فواتير وحاجات أقاربك، وصندوق العائلة بأمين تختارونه.</span></li>
          <li><b>لقاءات العائلة</b><span>فكرة واستفتاء، ثم موعد يجمع الأحفاد.</span></li>
          <li><b>ألعاب وتحديات</b><span>تحدَّ جدك أو ابن عمك، وتنافس الأسر.</span></li>
          <li><b>خصوصيتك بيدك</b><span>أنت تختار من يرى رقمك ومدينتك وصورتك.</span></li>
        </ul>
      </section>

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
