import { useEffect, useState, type FormEvent } from 'react';
import { toArabicDigits } from '@qurba/calendar';
import { familyKey, normalizeName } from '@qurba/arabic';
import { Shell } from '../auth/AuthScreens';
import { FamilyMaintenance } from './FamilyMaintenance';
import { EditRestrictions } from './EditRestrictions';
import { FamilyPrivacyEditor } from './FamilyPrivacy';
import { FoundingImport } from './FoundingImport';
import { PushHealth } from './PushHealth';
import { FamilyInviteOption } from '../tree/FamilyInviteOption';
import { ApiError } from '../auth/api';
import {
  aAct, aAnswer, aApproveDisclosure, aAudit, aClaims, aCreateFund, aDecideClaim, aDisclose, adminErrorText, aEnableFund, aBackups, aFamilies, aFeedback, aFunds, aPush, aReports,
  aSuspend, aSuspendFund, modAct, modMemory, modQueue, myFeedback, report, sendFeedback, stepUp, type AdminFamily, type ObjectType, type ReportRow,
  type ModView,
} from './api';

// Reports (FR-025), the family moderator (FR-095, D-085), feedback and data requests (FR-096, FR-075), and the platform
// admin console (FR-090). Server-side roles decide everything; these screens only show what the server allows.

const codeOf = (e: unknown) => (e instanceof ApiError ? e.code : 'unknown');
const TYPE_LABEL: Record<ObjectType, string> = { post: 'خبر', comment: 'تعليق', memory: 'ذكرى', about: 'نبذة العائلة', account: 'حساب ليس لصاحبه', message: 'رسالة خاصة', change: 'اعتراض على تعديل' };

/** «إبلاغ» under any post, comment, memory or family text. */
export function ReportButton({ type, id, label = 'إبلاغ', doneText = 'وصل بلاغك إلى مشرف العائلة. شكرًا لك.' }: { type: ObjectType; id: string; label?: string; doneText?: string }) {
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState('');
  const [done, setDone] = useState<string | null>(null);
  if (done) return <p className="hint" role="status">{done}</p>;
  if (!open) return <button type="button" className="link-btn muted-link" onClick={() => setOpen(true)}>{label}</button>;
  return (
    <form className="flow" onSubmit={async (e: FormEvent) => { e.preventDefault(); try { await report(type, id, reason.trim()); setDone(doneText); } catch { setDone('تعذّر الإبلاغ. اكتب السبب.'); } }} noValidate>
      <label className="field"><span>سبب الإبلاغ</span><input value={reason} onChange={e => setReason(e.target.value)} maxLength={500} /></label>
      <div className="actions">
        <button type="submit" className="btn quiet small" disabled={reason.trim().length < 3}>{reason.trim().length < 3 ? 'اكتب السبب أولًا' : 'أبلغ'}</button>
        <button type="button" className="btn quiet small" onClick={() => setOpen(false)}>تراجع</button>
      </div>
    </form>
  );
}

export function ModerationPage() {
  const [q, setQ] = useState<Awaited<ReturnType<typeof modQueue>> | null | 'x'>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [restrictFor, setRestrictFor] = useState<{ personId: string; name: string } | null>(null);
  // #88: the numbers first; each opens its own list (open reports and objections are the default view).
  const [view, setView] = useState<ModView>('open');
  const load = (v: ModView = view) => modQueue(v).then(setQ, () => setQ('x'));
  useEffect(() => { void load(view); }, [view]);
  if (q === 'x') return <Shell><section className="flow"><h1 className="title">الإشراف</h1><p className="lead">هذه الصفحة لمشرف محتوى العائلة.</p></section></Shell>;
  // D-299: another moderator may have decided first; the list is then refreshed so it shows the report as handled.
  const act = (p: Promise<unknown>, ok: string) => p.then(() => { setMsg(ok); void load(); }, e => { setMsg(adminErrorText(codeOf(e))); if (codeOf(e) === 'already_handled') void load(); });
  return (
    <Shell busy={!q}>
      <section className="flow">
        <h1 className="title">الإشراف على المحتوى</h1>
        <p className="hint">تخفي ما فيه طعن أو تفاخر أو إساءة. لا توافق مسبقًا على المنشورات ولا على تعديلات الشجرة. الإخفاء يمكن التراجع عنه، وكل إجراء يُسجَّل.</p>
        {q?.counts && <div className="mod-counts" role="tablist" aria-label="مهام الإشراف">
          {([['open', 'بلاغات مفتوحة', q.counts.open], ['objections', 'اعتراضات الذكريات', q.counts.objections], ['handled', 'عولجت (٩٠ يومًا)', q.counts.handled], ['escalated', 'أُحيلت للمنصة', q.counts.escalated]] as const).map(([k, l, n]) => {
            const target: ModView = k === 'objections' ? 'open' : k;
            return <button key={k} type="button" role="tab" aria-selected={view === target && (k !== 'objections' || view === 'open')} className={`mod-count${view === target ? ' on' : ''}`} onClick={() => { setMsg(null); setView(target); if (k === 'objections') setTimeout(() => document.getElementById('objections')?.scrollIntoView({ behavior: 'smooth' }), 50); }}><b>{toArabicDigits(n)}</b><small>{l}</small></button>;
          })}
        </div>}
        {msg && <p className="note" role="status">{msg}</p>}
        {q && view === 'open' && q.reports.length === 0 && q.objections.length === 0 && <p className="lead">لا شيء ينتظر نظرك.</p>}
        {q && view !== 'open' && q.reports.length === 0 && <p className="hint">لا شيء هنا.</p>}
        {q?.reports.map((r: ReportRow) => (
          <article key={r.id} className="card flow">
            <p className="post-author">{TYPE_LABEL[r.objectType]}{view !== 'open' ? ` · ${r.state === 'hidden' ? 'أُخفي' : r.state === 'dismissed' ? 'لا مخالفة' : 'عند مشرف المنصة'}` : ''}</p>
            <p className="post-body">«{r.excerpt}»</p>
            <p className="hint">سبب البلاغ: {r.reason}</p>
            {r.objectType === 'message' && <p className="hint">اسم المرسل يظهر لك وحدك ليُنظر في البلاغ، ويُسجَّل اطلاعك عليه. لا تُخبر به أحدًا.</p>}
            {r.objectType === 'change' && <p className="hint">{r.reportKind === 'abuse' ? 'إساءة متعمدة' : 'المعلومة غير صحيحة'}{r.change?.actor ? ` · بواسطة ${r.change.actor.name}` : ''}</p>}
            {r.objectType === 'change' && r.change && r.change.details.diff.length > 0 && <dl className="readout">{r.change.details.diff.map(d => <div key={d.field}><dt>{d.field}</dt><dd>{d.before} ← {d.after}</dd></div>)}</dl>}
            {view === 'open' && r.objectType === 'change' && <div className="actions">
              {r.reportKind === 'abuse' && r.change?.actor?.personId && <button type="button" className="btn quiet small" onClick={() => { setRestrictFor({ personId: r.change!.actor!.personId!, name: r.change!.actor!.name }); document.getElementById('edit-restrictions')?.scrollIntoView?.(); }}>قيّد تعديله</button>}
              {r.reportKind !== 'abuse' && r.change?.person?.personId && <a className="btn quiet small" href={`/tree/${r.change.person.personId}`}>افتح بطاقته للتصحيح</a>}
              <button type="button" className="btn quiet small" onClick={() => act(modAct(r.id, 'dismiss'), 'أُغلق البلاغ.')}>لا مخالفة</button>
            </div>}
            {view === 'open' && r.objectType !== 'change' && <div className="actions">
              <button type="button" className="btn quiet small danger" onClick={() => act(modAct(r.id, 'hide'), 'أُخفي.')}>أخفِ</button>
              <button type="button" className="btn quiet small" onClick={() => act(modAct(r.id, 'dismiss'), 'أُبقي كما هو.')}>لا مخالفة</button>
              <button type="button" className="btn quiet small" onClick={() => act(modAct(r.id, 'escalate'), 'أُحيل إلى مشرف المنصة.')}>أحِل إلى مشرف المنصة</button>
            </div>}
          </article>
        ))}
        {q && view === 'open' && q.objections.length > 0 && <h2 id="objections" className="subtitle">اعتراضات الذكريات</h2>}
        {q?.objections.map(o => (
          <article key={o.id} className="card flow">
            <p className="post-author">ذكرى معترض عليها</p>
            <p className="post-body">«{o.excerpt}»</p>
            <p className="hint">الاعتراض: {o.reasons.join('؛ ')}</p>
            <div className="actions">
              <button type="button" className="btn quiet small" onClick={() => act(modMemory(o.id, 'restore'), 'أُعيد نشرها.')}>أعِد نشرها</button>
              <button type="button" className="btn quiet small danger" onClick={() => act(modMemory(o.id, 'hide'), 'أُخفيت.')}>أخفِها</button>
            </div>
          </article>
        ))}
        {q && view === 'open' && <EditRestrictions prefill={restrictFor} />}
      </section>
    </Shell>
  );
}

export function FeedbackPage({ search = '' }: { search?: string }) {
  const query = new URLSearchParams(search);
  const importing = query.get('subject') === 'family_import';
  const initial = query.get('kind') === 'data_request' ? 'data_request' : 'problem';
  const [kind, setKind] = useState<'problem' | 'idea' | 'data_request'>(initial);
  const [text, setText] = useState('');
  const [msg, setMsg] = useState<string | null>(null);
  const [mine, setMine] = useState<Awaited<ReturnType<typeof myFeedback>>>([]);
  const load = () => myFeedback().then(setMine, () => undefined);
  useEffect(() => { void load(); }, []);
  return (
    <Shell>
      <section className="flow">
        <h1 className="title">{importing ? 'مساعدة في استيراد العائلة' : 'ملاحظة أو طلب'}</h1>
        {/* Owner's review: say where it goes and what to expect. */}
        <p className="lead">تصل رسالتك إلى فريق قُربى مباشرة، لا إلى أحد من عائلتك. نقرؤها كلها، ونرد عليك هنا وفي تنبيهاتك.</p>
        <p className="hint">للمشكلات في أخبار العائلة أو صفحاتها (كلام مسيء مثلًا) استخدم «إبلاغ» تحت الخبر نفسه، فيصل إلى مشرف عائلتك ويُعالَج أسرع.</p>
        <form className="flow" onSubmit={async e => { e.preventDefault(); try { await sendFeedback(kind, importing ? `مساعدة في استيراد العائلة\n${text.trim()}` : text.trim()); setText(''); setMsg('وصلت. سيصلك الرد في الإشعارات.'); void load(); } catch { setMsg('اكتب خمسة أحرف على الأقل.'); } }} noValidate>
          <fieldset className="choice chips"><legend>النوع</legend>
            {([['problem', 'مشكلة'], ['idea', 'اقتراح'], ['data_request', 'طلب يتعلق ببياناتي']] as const).map(([k, l]) => <label key={k} className="chip-item"><input type="radio" name="k" checked={kind === k} onChange={() => setKind(k)} /><span>{l}</span></label>)}
          </fieldset>
          {kind === 'data_request' && <p className="hint">لطلب نسخة من بياناتك أو تصحيحها أو حذفها أو سحب موافقتك. يُرد عليك في المدة النظامية.</p>}
          <label className="field"><span>اكتب</span><textarea className="textarea" rows={4} value={text} onChange={e => setText(e.target.value)} maxLength={3000} /></label>
          <p className="hint">لا نرفق بيانات أحد غيرك تلقائيًا.</p>
          {msg && <p className="note" role="status">{msg}</p>}
          <button type="submit" className="btn primary" disabled={text.trim().length < 5}>{text.trim().length < 5 ? 'اكتب أولًا' : 'أرسل'}</button>
        </form>
        {mine.map(f => <article key={f.id} className="card flow"><p className="post-body">{f.text}</p>{f.answer ? <p className="note">الرد: {f.answer}</p> : <p className="hint">بانتظار الرد</p>}</article>)}
      </section>
    </Shell>
  );
}

/** FR-090: the platform admin console. Step-up with the password; every action is audited on the server. */
export function AdminConsole() {
  const [ready, setReady] = useState(false);
  const [pw, setPw] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [tab, setTab] = useState<'reports' | 'families' | 'claims' | 'feedback' | 'funds' | 'push' | 'backups' | 'audit'>('reports');
  const [data, setData] = useState<unknown>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [familySearch, setFamilySearch] = useState('');
  const loaders = { reports: aReports, families: aFamilies, claims: aClaims, feedback: aFeedback, funds: aFunds, push: aPush, backups: aBackups, audit: aAudit };
  const load = () => loaders[tab]().then(d => { setData(d); setReady(true); }, e => { setReady(false); setError(adminErrorText(codeOf(e))); });
  useEffect(() => { void load(); }, [tab]);
  const act = (p: Promise<unknown>, ok: string) => p.then(() => { setMsg(ok); void load(); }, e => setMsg(adminErrorText(codeOf(e))));
  if (!ready) {
    return (
      <Shell>
        <form className="flow" onSubmit={async e => { e.preventDefault(); setError(null); try { await stepUp(pw); setPw(''); void load(); } catch (err) { setError(adminErrorText(codeOf(err))); } }} noValidate>
          <h1 className="title">لوحة مشرف المنصة</h1>
          <p className="lead">أكّد كلمة مرورك للدخول. تبقى اللوحة مفتوحة ربع ساعة.</p>
          <label className="field"><span>كلمة المرور</span><input type="password" autoComplete="current-password" value={pw} onChange={e => setPw(e.target.value)} dir="ltr" /></label>
          {error && <p className="alert" role="alert">{error}</p>}
          <button type="submit" className="btn primary" disabled={!pw}>{pw ? 'تأكيد' : 'اكتب كلمة المرور أولًا'}</button>
        </form>
      </Shell>
    );
  }
  type Any = Record<string, string | number | null>;
  const rows = (data as Any[]) ?? [];
  const query = familyKey(familySearch);
  const families = tab === 'families' && Array.isArray(data) ? (data as AdminFamily[]).filter(f => typeof f.name === 'string' &&
    (!query || familyKey(f.name).includes(query) || normalizeName(f.tribe ?? '').includes(normalizeName(familySearch.trim())))) : [];
  return (
    <Shell>
      <section className="flow">
        <h1 className="title">لوحة مشرف المنصة</h1>
        <div className="tabs" role="tablist" aria-label="أقسام اللوحة">
          {([['reports', 'البلاغات'], ['families', 'العائلات'], ['claims', 'طلبات التحقق'], ['feedback', 'الملاحظات والطلبات'], ['funds', 'الصناديق'], ['push', 'التنبيهات'], ['backups', 'النسخ الاحتياطية'], ['audit', 'السجل']] as const).map(([k, l]) =>
            <button key={k} type="button" role="tab" aria-selected={tab === k} onClick={() => { setMsg(null); setTab(k); }}>{l}</button>)}
        </div>
        <a className="btn quiet small" href="/admin/tree-photo">صور الأشجار المرسلة</a>
        {msg && <p className="note" role="status">{msg}</p>}
        {tab === 'push' && !!data && !Array.isArray(data) && (() => { const p = data as { members: number; withPush: number; installed: number; sent7: number; noDevice7: number }; const pc = (n: number) => (p.members ? `${toArabicDigits(Math.round((100 * n) / p.members))}٪` : '—'); return (
          <section className="card flow" aria-label="التنبيهات">
            <p><b>{toArabicDigits(p.withPush)}</b> من {toArabicDigits(p.members)} عضوًا فعّلوا التنبيهات على جهاز واحد على الأقل ({pc(p.withPush)}).</p>
            <p className="hint">منهم {toArabicDigits(p.installed)} أضافوا قُربى إلى الشاشة الرئيسية ({pc(p.installed)}).</p>
            <p className="hint">في آخر سبعة أيام: أُرسل {toArabicDigits(p.sent7)} تنبيهًا، وفات {toArabicDigits(p.noDevice7)} إشعارًا أصحابها لأن التنبيهات غير مفعّلة على أجهزتهم.</p>
            <PushHealth />
          </section>); })()}
        {tab === 'backups' && !!data && !Array.isArray(data) && (() => {
          const b = data as Awaited<ReturnType<typeof aBackups>>;
          const when = (iso: string | null) => (iso ? new Date(iso).toLocaleString('ar-SA-u-nu-arab', { dateStyle: 'medium', timeStyle: 'short' }) : 'لم يُسجَّل');
          const STATE = { ok: 'سليم', late: 'متأخر', failing: 'فشل آخر مرة', never: 'لم يُسجَّل أي نتيجة' } as const;
          const row = (label: string, x: typeof b.backup, extra: string) => <li key={label} className={`bk-state ${x.state}`}><b>{label}: {STATE[x.state]}</b><small>آخر نجاح: {when(x.lastOk)}{x.lastFail ? ` · آخر فشل: ${when(x.lastFail)}` : ''}{extra}</small></li>;
          return <section className="card flow" aria-label="النسخ الاحتياطية">
            {b.warning && <p className="alert" role="alert">تنبيه: نسخة أو اختبار استعادة ناقص أو متأخر أو فاشل.</p>}
            <ul className="edits">
              {row('النسخة اليومية', b.backup, b.backup.bytes ? ` · ${toArabicDigits(Math.round(b.backup.bytes / 1048576))} م.ب، ${toArabicDigits(b.backup.tables ?? 0)} جدولًا` : '')}
              {row('النسخة في موقع ثانٍ', b.offsite, '')}
              {row('اختبار الاستعادة الشهري', b.restore_test, '')}
            </ul>
            <p className="hint">تسجّلها مهام الخادم نفسها بعد كل تشغيل؛ لا يظهر هنا إلا ما سُجّل فعلًا. الاستعادة على الإنتاج ليست من هنا: يقوم بها المالك وفق إجراءات التشغيل.</p>
          </section>;
        })()}
        {tab !== 'push' && tab !== 'backups' && rows.length === 0 && tab !== 'funds' && <p className="hint">لا شيء هنا.</p>}
        {tab === 'reports' && rows.map(r => (
          <article key={r.id} className="card flow">
            <p className="post-body">«{r.excerpt}»</p><p className="hint">{r.reason} · {r.state === 'hidden' ? 'مُخفى' : r.state === 'escalated' ? 'أحاله المشرف' : 'لا مشرف للعائلة'}</p>
            <div className="actions">
              {r.objectType === 'account' ? (r.state !== 'hidden' && <>
                <button type="button" className="btn quiet small danger" onClick={() => act(aAct(String(r.id), 'detach'), 'فُكّ الحساب عن الاسم، ويمكن دعوة صاحبه الحقيقي.')}>فكّ الحساب عن الاسم</button>
                <button type="button" className="btn quiet small" onClick={() => act(aAct(String(r.id), 'dismiss'), 'أُغلق.')}>الحساب لصاحبه</button>
              </>) : <>
              {r.state !== 'hidden' && r.objectType !== 'change' && <button type="button" className="btn quiet small danger" onClick={() => act(aAct(String(r.id), 'hide'), 'أُخفي.')}>أخفِ</button>}
              {r.state === 'hidden' && <button type="button" className="btn quiet small" onClick={() => act(aAct(String(r.id), 'restore'), 'أُعيد.')}>تراجع عن الإخفاء</button>}
              {r.state !== 'hidden' && <button type="button" className="btn quiet small" onClick={() => act(aAct(String(r.id), 'dismiss'), 'أُغلق.')}>لا مخالفة</button>}
              </>}
            </div>
          </article>
        ))}
        {tab === 'families' && <FoundingImport onImported={() => void load()} />}
        {tab === 'families' && (
          <label className="field"><span>ابحث باسم العائلة أو القبيلة</span><input type="search" value={familySearch} onChange={e => setFamilySearch(e.target.value)} /></label>
        )}
        {tab === 'families' && query && families.length === 0 && <p className="hint">لا توجد عائلة تطابق البحث.</p>}
        {families.map(f => (
          <article key={f.id} className="card flow">
            <p className="post-author">عائلة {f.name}</p>
            <p className="hint">{toArabicDigits(f.members)} اسمًا · {f.moderators && f.moderators.length > 1 ? 'المشرفون' : 'المشرف'} {f.moderators?.length ? f.moderators.map(m => m.fullName || m.name).join('، ') : f.moderator ?? 'لا أحد'}{f.tribe && <> · القبيلة {f.tribe}</>}</p>
            <FamilyPrivacyEditor groupId={f.id} />
            <FamilyInviteOption groupId={f.id} />
            <FamilyMaintenance family={f} onChange={message => { setMsg(message); void load(); }} />
          </article>
        ))}
        {tab === 'families' && (
          <form className="card flow" onSubmit={e => { e.preventDefault(); const f = e.currentTarget; const p = (f.elements.namedItem('sp') as HTMLInputElement).value.trim(); const r = (f.elements.namedItem('sr') as HTMLInputElement).value; const s = (f.elements.namedItem('ss') as HTMLSelectElement).value === 'yes'; void act(aSuspend(p, s, r), s ? 'أُوقف الحساب.' : 'أُعيد الحساب.'); }}>
            <p className="subtitle">إيقاف حساب أو إعادته</p>
            <label className="field"><span>معرّف الشخص</span><input name="sp" dir="ltr" /></label>
            <label className="field"><span>السبب</span><input name="sr" /></label>
            <label className="field"><span>الإجراء</span><select name="ss" className="select"><option value="yes">إيقاف</option><option value="no">إعادة</option></select></label>
            <button type="submit" className="btn quiet small">نفّذ</button>
          </form>
        )}
        {tab === 'claims' && rows.map(c => (
          <article key={c.id} className="card flow">
            <p className="post-author">{c.claimed}</p><p className="hint">المكان في الشجرة: {c.target} · {c.reason === 'not_him' ? 'قال قريب: ليس هو' : 'للمكان حساب من قبل'}</p>
            <div className="actions">
              <button type="button" className="btn quiet small" onClick={() => act(aDecideClaim(String(c.id), 'verify'), 'تم التحقق.')}>هو صاحب المكان</button>
              <button type="button" className="btn quiet small danger" onClick={() => act(aDecideClaim(String(c.id), 'reject'), 'رُفض.')}>ارفض</button>
            </div>
          </article>
        ))}
        {tab === 'feedback' && rows.map(f => (
          <article key={f.id} className="card flow">
            <p className="hint">{f.kind === 'data_request' ? 'طلب يتعلق بالبيانات' : f.kind === 'idea' ? 'اقتراح' : 'مشكلة'} · {f.from}</p>
            <p className="post-body">{f.text}</p>
            {f.answer ? <p className="note">الرد: {f.answer}</p> : (
              <form className="comment-form" onSubmit={e => { e.preventDefault(); const v = (e.currentTarget.elements.namedItem('a') as HTMLInputElement).value; void act(aAnswer(String(f.id), v), 'أُرسل الرد.'); }}>
                <label className="sr" htmlFor={`a-${f.id}`}>الرد</label><input id={`a-${f.id}`} name="a" placeholder="الرد" /><button type="submit" className="btn quiet small">ردّ</button>
              </form>
            )}
          </article>
        ))}
        {tab === 'funds' && (
          <>
            {rows.map(f => (
              <article key={f.id} className="card flow">
                <p className="post-author">{f.legalName}</p><p className="hint">عائلة {f.family} · {f.status === 'enabled' ? 'مفعّل' : f.status === 'suspended' ? 'موقوف' : 'مسودة'}</p>
                {f.status !== 'enabled' ? (
                  <button type="button" className="btn quiet small" onClick={() => act(aEnableFund(String(f.id)), 'فُعّل الصندوق.')}>فعّل</button>
                ) : <button type="button" className="btn quiet small danger" onClick={() => act(aSuspendFund(String(f.id)), 'أُوقف الصندوق.')}>أوقف الصندوق</button>}
              </article>
            ))}
            <form className="card flow" onSubmit={e => {
              e.preventDefault(); const g = (n: string) => (e.currentTarget.elements.namedItem(n) as HTMLInputElement).value.trim();
              const accounts = [{ purpose: 'sadaqa', bank: g('bank'), iban: g('iban') }, ...(g('ziban') ? [{ purpose: 'zakat', bank: g('bank'), iban: g('ziban') }] : [])];
              void act(aCreateFund({ groupId: g('group'), legalName: g('name'), treasurerPersonId: g('tr'), accounts }), 'أُنشئ الصندوق مسودة. راجع بياناته ثم فعّله.');
            }}>
              <p className="subtitle">صندوق جديد</p>
              <label className="field"><span>معرّف العائلة</span><input name="group" dir="ltr" /></label>
              <label className="field"><span>الاسم النظامي للصندوق</span><input name="name" maxLength={120} placeholder="أدخل الاسم النظامي الفعلي للصندوق" /></label>
              <label className="field"><span>البنك</span><input name="bank" /></label>
              <label className="field"><span>آيبان الصدقات</span><input name="iban" dir="ltr" /></label>
              <label className="field"><span>آيبان الزكاة (حساب مستقل، اختياري)</span><input name="ziban" dir="ltr" /></label>
              <label className="field"><span>معرّف أمين الصندوق</span><input name="tr" dir="ltr" /></label>
              <button type="submit" className="btn primary">أنشئ</button>
            </form>
            <form className="card flow" onSubmit={async e => {
              e.preventDefault(); const f = e.currentTarget; const g = (n: string) => (f.elements.namedItem(n) as HTMLInputElement).value.trim();
              try { if (g('did')) { const r = await aApproveDisclosure(g('did')); setMsg(`المتبرع: ${r.donor ?? 'غير معروف'}`); } else { const r = await aDisclose(g('code'), g('why')); setMsg(`سُجّل الطلب ${r.id}. يفتحه مشرف ثانٍ.`); } } catch (err) { setMsg(adminErrorText(codeOf(err))); }
            }}>
              <p className="subtitle">كشف متبرع مخفي بطلب نظامي</p>
              <p className="hint">يطلبه مشرف بسبب مكتوب، ويفتحه مشرف ثانٍ. كل خطوة تُسجَّل.</p>
              <label className="field"><span>رمز التحويل</span><input name="code" dir="ltr" /></label>
              <label className="field"><span>السبب النظامي</span><input name="why" /></label>
              <label className="field"><span>أو معرّف طلب قائم لفتحه</span><input name="did" dir="ltr" /></label>
              <button type="submit" className="btn quiet small">نفّذ</button>
            </form>
          </>
        )}
        {tab === 'audit' && <ul className="kids">{rows.map(a => <li key={a.id}><span className="inbox-item"><span className="nm">{a.action}<small>{[a.by, a.object, new Date(String(a.at)).toLocaleString('ar-SA')].filter(Boolean).join(' · ')}</small></span></span></li>)}</ul>}
      </section>
    </Shell>
  );
}
