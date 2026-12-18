import { useEffect, useState } from 'react';
import { toArabicDigits } from '@qurba/calendar';
import { ChooseSignIn } from '../auth/AuthScreens';
import { getMe, googleText } from '../auth/api';
import { track } from '../frame/analytics';
import { getFocus } from '../tree/api';
import { getDraft } from './api';
import { clearAppPending, markAppPending, publishReadyApp, wizardHref } from './founding';

// D-308 (owner's report 2026-12-18): creating the family app is one path of three steps (save the sign-in, publish, invite).
// Each step happens in place; a step never sends the founder somewhere that does not lead back. The same steps are shown
// right after the family is created (JoinFlow) and on /family-app/start, the fixed page a founder can come back to.

const STEPS = ['احفظ دخولك', 'انشر التطبيق', 'ادعُ أفراد العائلة'] as const;

export function AppStepsList({ at }: { at: 1 | 2 | 3 }) {
  const label = `تطبيق عائلتكم: الخطوة ${toArabicDigits(at)} من ${toArabicDigits(STEPS.length)}، ${STEPS[at - 1]}`;
  return (
    <ol className="join-steps app-steps" aria-label={label}>
      {STEPS.map((l, i) => <li key={l} aria-current={i + 1 === at ? 'step' : undefined} className={i + 1 < at ? 'done' : ''}>{l}</li>)}
    </ol>
  );
}

/**
 * The sign-in step (when the account has none) and the publish step. The publish button is the primary action only once
 * the sign-in is saved, so the screen has one primary action at a time; publishing stays possible before (D-295 (1): not
 * forced). `ready` is awaited before publishing (the founder's kept draft may still be on its way).
 */
export function AppSteps({ groupId, saved, onSaved, onLater, ready }: {
  groupId: string;
  saved: boolean;
  onSaved: () => void;
  onLater?: () => void;
  ready?: Promise<void>;
}) {
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const [justSaved, setJustSaved] = useState(false);
  useEffect(() => { markAppPending(groupId); }, [groupId]);
  useEffect(() => { track('founding_step', { step: saved ? 'publish' : 'sign_in' }); }, [saved]);
  const publish = () => {
    if (busy) return;
    setBusy(true);
    setFailed(false);
    void (async () => { await ready; return publishReadyApp(groupId); })()
      .then(href => location.assign(href), () => { setFailed(true); setBusy(false); });
  };
  return (
    <>
      <AppStepsList at={saved ? 2 : 1} />
      {!saved && (
        <div className="card flow">
          <ChooseSignIn returnTo="/family-app/start" onSaved={() => { track('founding_step', { step: 'sign_in_saved' }); setJustSaved(true); onSaved(); }} />
        </div>
      )}
      {saved && justSaved && <p className="note" role="status">حُفظت طريقة دخولك. تستطيع الآن دخول قُربى من أي جهاز.</p>}
      <div className="flow" role="group" aria-label="تطبيق عائلتكم">
        <p className="lead">{saved ? 'الخطوة التالية: ' : 'ثم '}تطبيق باسم عائلتكم وأيقونتها على جوالاتهم، جاهز بإعدادات مناسبة. تعدّله متى شئت.</p>
        <button type="button" className={saved ? 'btn primary' : 'btn quiet'} disabled={busy} onClick={publish}>
          {busy ? 'لحظة…' : 'انشر تطبيق عائلتكم بالإعدادات الجاهزة'}
        </button>
        {failed && <p className="alert" role="alert">تعذّر النشر الآن، ولم يُنشر شيء. افتح «خصّصه أولًا» لتراجع الإعدادات ثم تنشر.</p>}
        <a className="btn quiet" href={wizardHref(groupId)}>خصّصه أولًا</a>
        {onLater && <button type="button" className="link-btn" onClick={() => { track('founding_step', { step: 'later' }); onLater(); }}>لاحقًا</button>}
        <p className="hint">تدعو عائلتك برابط واحد، ويجد كل قريب مكانه في الشجرة.</p>
      </div>
    </>
  );
}

type StartState =
  | { kind: 'loading' }
  | { kind: 'failed' }
  | { kind: 'none' }
  | { kind: 'published'; groupId: string }
  | { kind: 'steps'; groupId: string; saved: boolean };

/** /family-app/start: where the founder comes back to, from the reminder, from Google, or from any detour. */
export function FoundingStartPage({ search = typeof location !== 'undefined' ? location.search : '' }: { search?: string } = {}) {
  const [s, setS] = useState<StartState>({ kind: 'loading' });
  const [attempt, setAttempt] = useState(0);
  const g = googleText(new URLSearchParams(search).get('google') ?? '');
  useEffect(() => {
    let live = true;
    setS({ kind: 'loading' });
    void (async () => {
      const [me, focus] = await Promise.all([getMe().catch(() => null), getFocus('me')]);
      const groupId = focus.person.familyId;
      if (!groupId || !focus.canEditFamilySettings) return { kind: 'none' } as const;
      const draft = await getDraft(groupId);
      if (draft?.status === 'published') return { kind: 'published', groupId } as const;
      if (draft?.status === 'suspended' || draft?.status === 'retired') return { kind: 'none' } as const;
      return { kind: 'steps', groupId, saved: !!(me?.password || me?.google) } as const;
    })().then(next => {
      if (!live) return;
      if (next.kind === 'steps') markAppPending(next.groupId); else clearAppPending();
      setS(next);
    }, () => { if (live) setS({ kind: 'failed' }); });
    return () => { live = false; };
  }, [attempt]);

  return (
    <section className="card flow" aria-labelledby="fa-start-h">
      <h1 className="title" id="fa-start-h">تطبيق عائلتكم</h1>
      {g && <p className={g.ok ? 'note' : 'alert'} role={g.ok ? 'status' : 'alert'}>{g.text}</p>}
      {s.kind === 'loading' && <p className="hint" aria-busy="true">لحظة…</p>}
      {s.kind === 'failed' && <>
        <p className="alert" role="alert">تعذّر التحميل. أعد المحاولة بعد قليل.</p>
        <button type="button" className="btn primary" onClick={() => setAttempt(n => n + 1)}>إعادة المحاولة</button>
      </>}
      {s.kind === 'none' && <>
        <p className="lead">إنشاء تطبيق العائلة لمشرف العائلة. ابدأ شجرة عائلتك لتصبح مشرفها، أو اطلب من مشرف عائلتك إضافتك مشرفًا.</p>
        <a className="btn primary" href="/join?intent=app">ابدأ شجرة عائلتك</a>
      </>}
      {s.kind === 'published' && <>
        <AppStepsList at={3} />
        <p className="lead">نُشر تطبيق عائلتكم. بقي أن تدعو أفراد العائلة إليه.</p>
        <a className="btn primary" href={wizardHref(s.groupId, true)}>ادعُ أفراد العائلة</a>
      </>}
      {s.kind === 'steps' && <AppSteps groupId={s.groupId} saved={s.saved} onSaved={() => setS({ ...s, saved: true })} />}
      {s.kind !== 'loading' && s.kind !== 'failed' && (
        <nav className="row-actions" aria-label="خيارات أخرى">
          <a className="link-btn" href="/tree">افتح الشجرة</a>
          <a className="link-btn" href="/family-setup">أكمل تجهيز العائلة</a>
          <a className="link-btn" href="/feed">اكتفِ بقُربى العام الآن</a>
        </nav>
      )}
    </section>
  );
}
