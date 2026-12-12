// #154 §5: «عائلتك جاهزة للبداية», the founder's checklist. Each line reads the real state from the existing services
// (sign-in, family page, family invite, family settings); nothing here is stored separately. The invite is the member's
// own family link (`family/share`); the admin path is for the platform console only.
import { useEffect, useState } from 'react';
import { toArabicDigits as AR } from '@qurba/calendar';
import { getMe } from '../auth/api';
import { getFamily, type FamilyPage } from '../pages/api';
import { familyInvite, type FamilyInviteSettings } from '../join/api';
import { getFocus } from '../tree/api';
import { FamilyInviteOption } from '../tree/FamilyInviteOption';
import { getSettings, MODE_TEXT, type Settings } from './api';

interface State { saved: boolean; family: FamilyPage; invite: FamilyInviteSettings | null; settings: Settings | null }

export function FamilySetupPage() {
  const [s, setS] = useState<State | null>(null);
  const [failed, setFailed] = useState(false);
  const [inviting, setInviting] = useState(false);
  useEffect(() => {
    void (async () => {
      const [me, focus] = await Promise.all([getMe().catch(() => null), getFocus('me')]);
      const id = focus.person.familyId;
      if (!id) { setFailed(true); return; }
      const [family, invite, settings] = await Promise.all([getFamily(id), familyInvite().catch(() => null), getSettings(id).catch(() => null)]);
      setS({ saved: !!(me?.password || me?.google), family, invite, settings });
    })().catch(() => setFailed(true));
  }, []);
  if (failed) return <section className="card flow"><h1 className="title">تجهيز العائلة</h1><p className="alert" role="alert">تعذّر التحميل. أعد المحاولة بعد قليل.</p></section>;
  if (!s) return <section className="card flow"><p className="hint" aria-busy="true">لحظة…</p></section>;
  const people = s.family.stats.total;
  const items: { key: string; done: boolean; title: string; text: string; action?: JSX.Element }[] = [
    { key: 'signin', done: s.saved, title: 'احفظ طريقة دخولك', text: s.saved ? 'دخولك محفوظ بالبريد أو Google.' : 'ليبقى حساب المشرف لك وحدك، وتدخل من أي جهاز.',
      action: s.saved ? undefined : <a className="btn primary small" href="/account">احفظ دخولك</a> },
    { key: 'people', done: people > 2, title: 'أضف أفراد العائلة', text: `عدد أفراد الشجرة الآن: ${AR(people)}.`,
      action: people > 2 ? undefined : <span className="row-actions"><a className="btn quiet small" href="/import">استورد ملفًا</a><a className="btn quiet small" href="/tree">أضف يدويًا</a></span> },
    { key: 'invite', done: !!s.invite?.invite, title: 'رابط دعوة العائلة', text: s.invite?.invite ? 'جاهز. شاركه ليجد كل قريب مكانه في الشجرة.' : 'رابط واحد يجد به كل قريب مكانه في الشجرة.',
      action: <button type="button" className="btn quiet small" onClick={() => setInviting(v => !v)}>{s.invite?.invite ? 'شارك الدعوة' : 'أنشئ رابط دعوة العائلة'}</button> },
    { key: 'about', done: !!s.family.about?.body, title: 'نبذة العائلة', text: s.family.about?.body ? 'مكتوبة، وتظهر في صفحة العائلة.' : 'سطور عن العائلة وأصلها يقرؤها أقاربك أول ما يدخلون.',
      action: s.family.about?.body ? undefined : <a className="btn quiet small" href={`/family/${s.family.id}`}>اكتب النبذة</a> },
    ...(s.settings?.canEdit ? [{ key: 'rules', done: s.settings.version > 0, title: 'إعدادات العائلة',
      text: s.settings.version > 0 ? `النمط: ${s.settings.mode === 'custom' ? 'مخصص' : MODE_TEXT[s.settings.mode].title}.` : 'تعمل الآن بالنمط «مرنة». غيّره متى شئت، أو اتركه.',
      action: <a className="btn quiet small" href={`/family-settings?family=${s.family.id}`}>راجعها</a> }] : []),
  ];
  const done = items.filter(i => i.done).length;
  const ready = items.filter(i => i.key !== 'about' && i.key !== 'rules').every(i => i.done);
  return (
    <section className="flow">
      <div className="card flow">
        <h1 className="title">{ready ? 'عائلتك جاهزة للبداية' : 'تجهيز العائلة'}</h1>
        <p className="hint">أنجزت {AR(done)} من {AR(items.length)}. لا شيء منها إلزامي، ويمكنك العودة إليها من «عائلتي».</p>
        <ul className="setup-list">{items.map(i => (
          <li key={i.key} className={i.done ? 'done' : undefined}>
            <span className="setup-mark" aria-hidden="true">{i.done ? '✓' : ''}</span>
            <div className="flow">
              <b>{i.title}<span className="sr">{i.done ? ' (منجز)' : ' (لم يُنجز)'}</span></b>
              <small className="hint">{i.text}</small>
              {i.action}
              {i.key === 'invite' && inviting && <FamilyInviteOption autoOpen />}
            </div>
          </li>
        ))}</ul>
      </div>
      <div className="flow">
        <section className="card flow" aria-labelledby="setup-about-h">
          <h2 id="setup-about-h" className="subtitle">التعريف بالعائلة</h2>
          <p className="hint">{s.family.about?.body ? 'تم إعداد نبذة التعريف بالعائلة وتظهر لأفرادها.' : 'أضف سطورًا تعرّف بالعائلة وأصلها لتظهر عند دخول أقاربك.'}</p>
          <a className="btn quiet small" href={`/family/${s.family.id}`}>{s.family.about?.body ? 'عرض التعريف بالعائلة' : 'اكتب التعريف بالعائلة'}</a>
        </section>
        {s.settings?.canEdit && (
          // #260 REC-08 (UX30, F5-06): the moderator can create the family's own app from here, besides Qurba's general app.
          <section className="card flow" aria-labelledby="setup-app-h">
            <h2 id="setup-app-h" className="subtitle">تطبيق العائلة المستقل</h2>
            <p className="hint">تطبيق باسم عائلتكم وأيقونتها على جوالاتهم. جاهز بإعدادات مناسبة، تعتمده كما هو أو تخصصه، ثم تدعو عائلتك برابط واحد.</p>
            <a className="btn quiet small" href={`/family-app/wizard?groupId=${encodeURIComponent(s.family.id)}`}>خصص تطبيق العائلة المستقل</a>
          </section>
        )}
        {s.settings?.canEdit && (
          <section className="card flow" aria-labelledby="setup-gov-h">
            <h2 id="setup-gov-h" className="subtitle">تنظيم حوكمة العائلة</h2>
            <p className="hint">{s.settings.version > 0 ? `نمط الحوكمة الحالي: ${s.settings.mode === 'custom' ? 'مخصص' : MODE_TEXT[s.settings.mode].title}.` : 'قواعد الموافقات وتأكيد الانتساب تعمل الآن بالنمط المرن، ويمكنك تعديلها اختياريًا.'}</p>
            <a className="btn quiet small" href={`/family-settings?family=${s.family.id}`}>تنظيم حوكمة العائلة</a>
          </section>
        )}
      </div>
      <div className="row-btns">
        <a className="btn primary" href="/feed">ادخل إلى مجتمع عائلتكم</a>
        <a className="btn quiet" href="/tree">افتح الشجرة</a>
      </div>
    </section>
  );
}
