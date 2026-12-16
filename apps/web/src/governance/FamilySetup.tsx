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
import { getDraft } from '../family-apps/api';
import { publishReadyApp, wizardHref } from '../family-apps/founding';
import { getSettings, MODE_TEXT, type Settings } from './api';

interface State { saved: boolean; family: FamilyPage; invite: FamilyInviteSettings | null; settings: Settings | null; appOff: boolean; appPublished: boolean }

export function FamilySetupPage() {
  const [s, setS] = useState<State | null>(null);
  const [failed, setFailed] = useState(false);
  const [inviting, setInviting] = useState(false);
  const [publishing, setPublishing] = useState(false);
  const [publishFailed, setPublishFailed] = useState(false);
  useEffect(() => {
    void (async () => {
      const [me, focus] = await Promise.all([getMe().catch(() => null), getFocus('me')]);
      const id = focus.person.familyId;
      if (!id) { setFailed(true); return; }
      const [family, invite, settings] = await Promise.all([getFamily(id), familyInvite().catch(() => null), getSettings(id).catch(() => null)]);
      // Owner report 2026-12-13: creating the family app goes straight to its wizard; relatives are invited by the app itself
      // (D-292), so no family-link step is shown on the way.
      if (new URLSearchParams(location.search).get('intent') === 'app' && settings?.canEdit) {
        location.replace(`/family-app/wizard?groupId=${encodeURIComponent(id)}`);
        return;
      }
      // The app's state; apps switched off for this deployment hide the section.
      const app = settings?.canEdit ? await getDraft(id).then(d => d, (e: unknown) => ((e as { code?: unknown } | null)?.code === 'feature_disabled' ? 'off' as const : null)) : null;
      setS({ saved: !!(me?.password || me?.google), family, invite, settings, appOff: app === 'off', appPublished: app !== 'off' && app?.status === 'published' });
    })().catch(() => setFailed(true));
  }, []);
  if (failed) return <section className="card flow"><h1 className="title">تجهيز العائلة</h1><p className="alert" role="alert">تعذّر التحميل. أعد المحاولة بعد قليل.</p></section>;
  if (!s) return <section className="card flow"><p className="hint" aria-busy="true">لحظة…</p></section>;
  const people = s.family.stats.total;
  const items: { key: string; done: boolean; title: string; text: string; action?: JSX.Element; optional?: boolean }[] = [
    { key: 'signin', done: s.saved, title: 'احفظ طريقة دخولك', text: s.saved ? 'دخولك محفوظ بالبريد أو Google.' : 'ليبقى حساب المشرف لك وحدك، وتدخل من أي جهاز.',
      action: s.saved ? undefined : <a className="btn primary small" href="/account">احفظ دخولك</a> },
    { key: 'people', done: people > 2, title: 'أضف أفراد العائلة', text: `عدد أفراد الشجرة الآن: ${AR(people)}.`,
      action: people > 2 ? undefined : <span className="row-actions"><a className="btn quiet small" href="/import">استورد ملفًا</a><a className="btn quiet small" href="/tree">أضف يدويًا</a></span> },
    { key: 'invite', done: !!s.invite?.invite, title: 'رابط دعوة العائلة', text: s.invite?.invite ? 'جاهز. شاركه ليجد كل قريب مكانه في الشجرة.' : 'رابط واحد يجد به كل قريب مكانه في الشجرة.',
      action: <button type="button" className="btn quiet small" onClick={() => setInviting(v => !v)}>{s.invite?.invite ? 'شارك الدعوة' : 'أنشئ رابط دعوة العائلة'}</button> },
    { key: 'about', done: !!s.family.about?.body, title: 'التعريف بالعائلة', optional: true, text: s.family.about?.body ? 'مكتوب، ويظهر لأفراد العائلة.' : 'نبذة عن أصل العائلة ومنازلها، يقرؤها أقاربك أول ما يدخلون.',
      action: <a className="btn quiet small" href={`/family/${s.family.id}`}>{s.family.about?.body ? 'عرض التعريف بالعائلة' : 'اكتب التعريف بالعائلة'}</a> },
    ...(s.settings?.canEdit ? [{ key: 'rules', done: s.settings.version > 0, title: 'تنظيم حوكمة العائلة', optional: true,
      text: s.settings.version > 0 ? `النمط: ${s.settings.mode === 'custom' ? 'مخصص' : MODE_TEXT[s.settings.mode].title}.` : 'تعمل الآن بالنمط «مرنة». غيّره متى شئت، أو اتركه.',
      action: <a className="btn quiet small" href={`/family-settings?family=${s.family.id}`}>افتح الإعدادات</a> }] : []),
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
              {/* #260 REC-06 (prototype «setup»): one list; the optional steps say so, and each step is a heading. */}
              <h2 className="setup-title">{i.title}{i.optional ? <small className="hint"> (اختياري)</small> : null}<span className="sr">{i.done ? ' (منجز)' : ' (لم يُنجز)'}</span></h2>
              <small className="hint">{i.text}</small>
              {i.action}
              {i.key === 'invite' && inviting && <FamilyInviteOption autoOpen />}
            </div>
          </li>
        ))}</ul>
      </div>
      <div className="flow">
        {s.settings?.canEdit && !s.appOff && (
          // #260 REC-08 (UX30, F5-06): the moderator can create the family's own app from here, besides Qurba's general app.
          <section className="card flow" aria-labelledby="setup-app-h">
            <h2 id="setup-app-h" className="subtitle">تطبيق العائلة المستقل <small className="hint">(اختياري)</small></h2>
            {s.appPublished ? <>
              <p className="hint">تطبيق عائلتكم منشور. عدّل هويته أو ادعُ أفراد العائلة من لوحته.</p>
              <a className="btn quiet small" href={wizardHref(s.family.id)}>تعديل هوية التطبيق</a>
            </> : <>
              <p className="hint">تطبيق باسم عائلتكم وأيقونتها على جوالاتهم. جاهز بإعدادات مناسبة، تعتمده كما هو أو تخصصه، ثم تدعو عائلتك برابط واحد.</p>
              {/* Owner's study (D-295 (1)): the same one-tap publication as after founding, then «خصّصه أولًا». */}
              <button type="button" className="btn primary small" disabled={publishing} onClick={() => {
                setPublishing(true); setPublishFailed(false);
                publishReadyApp(s.family.id).then(href => location.assign(href), () => { setPublishing(false); setPublishFailed(true); });
              }}>{publishing ? 'لحظة…' : 'انشر تطبيق عائلتكم بالإعدادات الجاهزة'}</button>
              {publishFailed && <p className="alert" role="alert">تعذّر النشر الآن، ولم يُنشر شيء. افتح «خصّصه أولًا» لتراجع الإعدادات ثم تنشر.</p>}
              <a className="btn quiet small" href={wizardHref(s.family.id)}>خصّصه أولًا</a>
            </>}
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
