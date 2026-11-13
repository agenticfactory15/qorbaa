import { useEffect, useState, type FormEvent } from 'react';
import { toArabicDigits } from '@qurba/calendar';
import { Shell } from '../auth/AuthScreens';
import { ApiError } from '../auth/api';
import { searchTree, type SearchHit } from '../tree/api';
import {
  answerReferral, CATEGORY_LABEL, contribute, getCase, getIhsan, helperSend, helperThread, ihsanErrorText, myRequests, ownerReply, ownerThreads, referrals,
  requestHelp, STATE_LABEL, tContributions, tDisburse, tLedger, tMatch, tOpenCase, tRequests, tSetState, VIS_LABEL, withdrawRequest,
  type CaseView, type Category, type IhsanHome, type MyRequest, type TContribution, type TRequest, type Visibility,
} from './api';

// Ihsan (FR-060–064): the needs board of anonymised cases, contributing by external bank transfer to the licensed family fund
// (the app never moves money, D-022), confidential help requests and referrals (D-024), confidential messages (FR-062),
// and the minimal treasurer console (D-073). Shown only when the family's fund is enabled (D-089).

const num = (n: number) => toArabicDigits(n.toLocaleString('en-US'));
const codeOf = (e: unknown) => (e instanceof ApiError ? e.code : 'unknown');
const sar = (n: number) => `${num(n)} ريال`;
/** Owner's review: say what Ihsan is and how a family's fund is enabled, instead of a dead end. */
function Unavailable() {
  const [admin, setAdmin] = useState(false);
  useEffect(() => { fetch('/api/me/roles', { credentials: 'same-origin' }).then(r => (r.ok ? r.json() : null)).then(r => setAdmin(!!r?.superAdmin), () => undefined); }, []);
  return (
    <Shell>
      <section className="flow">
        <h1 className="title">الإحسان وصندوق العائلة</h1>
        <p className="lead">هنا يتعاون أفراد العائلة في سداد الديون والفواتير ورعاية الأيتام، عبر صندوق العائلة المرخّص: تُعرض الحاجات دون أسماء، ويحوّل المتبرّع من بنكه مباشرة إلى حساب الصندوق، ولا يمر أي مال عبر قُربى.</p>
        <div className="card flow">
          <p className="subtitle">صندوق عائلتك لم يُفعَّل بعد</p>
          <p className="hint">يفعّله مشرف قُربى بعد تزويده باسم الصندوق، ورقم ترخيصه من المركز الوطني لتنمية القطاع غير الربحي، وحساباته البنكية (وحساب الزكاة إن وُجد).</p>
          {admin
            ? <a className="btn primary" href="/admin">لوحة المشرف: أضف الصندوق وفعّله</a>
            : <a className="btn quiet" href="/feedback">لعائلتك صندوق مرخّص؟ أرسل بياناته</a>}
        </div>
      </section>
    </Shell>
  );
}
function Progress({ raised, target }: { raised: number; target: number }) {
  const pct = Math.min(100, Math.round((raised / target) * 100));
  return <><div className="meter" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct} aria-label="ما جُمع"><span style={{ width: `${pct}%` }} /></div><p className="hint">جُمع {sar(raised)} من {sar(target)}</p></>;
}

export function IhsanHomePage() {
  const [h, setH] = useState<IhsanHome | null | 'x'>(null);
  const [copied, setCopied] = useState<string | null>(null);
  useEffect(() => { getIhsan().then(setH, () => setH('x')); }, []);
  if (h === 'x') return <Unavailable />;
  if (!h) return <Shell busy><p className="muted" role="status">لحظة…</p></Shell>;
  return (
    <Shell>
      <section className="flow">
        <h1 className="title">الإحسان</h1>
        <div className="card flow">
          <p className="subtitle">{h.fund.legalName}</p>
          <p className="hint">ترخيص المركز الوطني لتنمية القطاع غير الربحي: <bdi dir="ltr">{h.fund.licenceNo}</bdi></p>
          {h.fund.accounts.map(a => (
            <div key={a.purpose} className="invite-row">
              <span className="nm">{a.purpose === 'zakat' ? 'حساب الزكاة' : 'حساب الصدقات'} · {a.bank}<small dir="ltr">{a.iban}</small></span>
              <button type="button" className="btn quiet small" onClick={async () => { try { await navigator.clipboard.writeText(a.iban); setCopied('✓ نُسخ الآيبان'); } catch { setCopied('تعذّر النسخ.'); } }}>انسخ</button>
            </div>
          ))}
          {copied && <p className="note" role="status">{copied}</p>}
          <p className="hint">لا يمر أي مال عبر قُربى: تحوّل من بنكك إلى حساب الصندوق مباشرة.{!h.hasZakat && ' ليس للصندوق حساب زكاة مستقل، فلا تُدفع الزكاة فيه.'}</p>
        </div>
        <h2 className="subtitle">حاجات العائلة</h2>
        {h.cases.length === 0 && <p className="hint">لا حالات مفتوحة الآن.</p>}
        {h.cases.map(c => (
          <a key={c.id} className="card flow case-link" href={`/ihsan/case/${c.id}`}>
            <span className="kind-chip">{CATEGORY_LABEL[c.category]}</span>
            <span className="post-author">{c.title}</span>
            <Progress raised={c.raised} target={c.target} />
          </a>
        ))}
        <a className="btn primary" href="/ihsan/request">اطلب مساعدة أو أحِل قريبًا</a>
        {h.isTreasurer && <a className="btn quiet" href="/fund">لوحة أمين الصندوق</a>}
      </section>
    </Shell>
  );
}

export function CasePage({ id }: { id: string }) {
  const [c, setC] = useState<CaseView | null | 'x'>(null);
  const [home, setHome] = useState<IhsanHome | null>(null);
  const [amount, setAmount] = useState(''); const [ref, setRef] = useState('');
  const [purpose, setPurpose] = useState<'sadaqa' | 'zakat'>('sadaqa');
  const [vis, setVis] = useState<Visibility | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [msgs, setMsgs] = useState<{ mine: boolean; body: string }[]>([]);
  const [threads, setThreads] = useState<{ id: string; label: string; messages: { mine: boolean; body: string }[] }[]>([]);
  const [text, setText] = useState('');
  const load = () => getCase(id).then(v => { setC(v); if (v.owner) void ownerThreads(id).then(setThreads); else void helperThread(id).then(setMsgs); }, () => setC('x'));
  useEffect(() => { void load(); getIhsan().then(setHome, () => undefined); }, [id]);
  if (c === 'x') return <Unavailable />;
  if (!c) return <Shell busy><p className="muted" role="status">لحظة…</p></Shell>;
  const ready = !!amount.trim() && ref.trim().length >= 3 && !!vis;
  return (
    <Shell>
      <section className="flow">
        <span className="kind-chip">{CATEGORY_LABEL[c.category]}</span>
        <h1 className="title">{c.title}</h1>
        <Progress raised={c.raised} target={c.target} />
        {c.donors.length > 0 && <p className="hint">ممن أظهر اسمه: {c.donors.join('، ')}</p>}
        {c.mine.map(m => <p key={m.code} className="note">تحويلك {sar(m.amount)} · الرمز {m.code} · {m.state === 'matched' ? 'طابقه أمين الصندوق' : m.state === 'rejected' ? 'لم يُطابَق' : 'بانتظار المطابقة'}</p>)}
        {!c.owner && c.state === 'open' && (done ? <p className="note" role="status">{done}</p> : (
          <form className="card flow" noValidate onSubmit={async (e: FormEvent) => {
            e.preventDefault(); if (!ready) return; setError(null);
            try { const r = await contribute(id, { amount, transferReference: ref, purpose, visibility: vis! }); setDone(`سُجّل تحويلك. رمزه ${r.code}، وسيطابقه أمين الصندوق مع كشف البنك.`); void load(); } catch (err) { setError(ihsanErrorText(codeOf(err))); }
          }}>
            <p className="subtitle">ساهمت بتحويل بنكي؟ سجّله هنا</p>
            <p className="hint">حوّل أولًا من بنكك إلى حساب الصندوق، ثم اكتب المبلغ ورقم مرجع التحويل.</p>
            {home?.hasZakat && (
              <fieldset className="choice chips"><legend>نوع المال</legend>
                <label className="chip-item"><input type="radio" name="pp" checked={purpose === 'sadaqa'} onChange={() => setPurpose('sadaqa')} /><span>صدقة</span></label>
                <label className="chip-item"><input type="radio" name="pp" checked={purpose === 'zakat'} onChange={() => setPurpose('zakat')} /><span>زكاة</span></label>
              </fieldset>
            )}
            <label className="field"><span>المبلغ (ريال)</span><input inputMode="decimal" value={amount} onChange={e => setAmount(e.target.value)} /></label>
            <label className="field"><span>رقم مرجع التحويل</span><input dir="ltr" value={ref} onChange={e => setRef(e.target.value)} /></label>
            <fieldset className="choice"><legend>من يرى اسمك؟</legend>
              {(Object.keys(VIS_LABEL) as Visibility[]).map(v => <label key={v} className="choice-item"><input type="radio" name="vis" checked={vis === v} onChange={() => setVis(v)} /><span>{VIS_LABEL[v]}</span></label>)}
            </fieldset>
            {vis === 'hidden' && <p className="hint">لن يرى أمين الصندوق إلا رمزًا مجهولًا يطابق به التحويل.</p>}
            <p className="note">التحويل البنكي نفسه يُظهر اسم المرسل في كشف بنك الصندوق، ولا تستطيع قُربى إخفاءه.</p>
            {error && <p className="alert" role="alert">{error}</p>}
            <button type="submit" className="btn primary" disabled={!ready}>{ready ? 'سجّل التحويل' : 'أكمل البيانات أولًا'}</button>
          </form>
        ))}
        <h2 className="subtitle">رسائل سرّية</h2>
        <p className="hint">تُنقل دون أسماء ولا أرقام. يطّلع عليها أمين الصندوق للسلامة فقط.</p>
        {!c.owner && msgs.map((m, i) => <p key={i} className={m.mine ? 'note' : 'card'}>{m.body}</p>)}
        {c.owner && threads.map(t => (
          <div key={t.id} className="card flow">
            <p className="subtitle">{t.label}</p>
            {t.messages.map((m, i) => <p key={i} className={m.mine ? 'note' : 'hint'}>{m.body}</p>)}
            <form className="comment-form" onSubmit={async e => { e.preventDefault(); const f = e.currentTarget.elements.namedItem('r') as HTMLInputElement; if (!f.value.trim()) return; try { await ownerReply(t.id, f.value.trim()); f.value = ''; void load(); } catch (err) { setError(ihsanErrorText(codeOf(err))); } }}>
              <label className="sr" htmlFor={`r-${t.id}`}>ردّك</label><input id={`r-${t.id}`} name="r" placeholder="ردّك" maxLength={1000} />
              <button type="submit" className="btn primary small">أرسل</button>
            </form>
          </div>
        ))}
        {!c.owner && (
          <form className="comment-form" onSubmit={async e => { e.preventDefault(); if (!text.trim()) return; setError(null); try { await helperSend(id, text.trim()); setText(''); void load(); } catch (err) { setError(ihsanErrorText(codeOf(err))); } }}>
            <label className="sr" htmlFor="hm">رسالتك</label><input id="hm" value={text} onChange={e => setText(e.target.value)} placeholder="رسالة لصاحب الحالة" maxLength={1000} />
            <button type="submit" className="btn primary small" disabled={!text.trim()}>{text.trim() ? 'أرسل' : 'اكتب أولًا'}</button>
          </form>
        )}
        {error && <p className="alert" role="alert">{error}</p>}
        <a className="btn quiet" href="/ihsan">الإحسان</a>
      </section>
    </Shell>
  );
}

export function RequestPage() {
  const [forWho, setForWho] = useState<'me' | SearchHit>('me');
  const [q, setQ] = useState(''); const [hits, setHits] = useState<SearchHit[]>([]);
  const [category, setCategory] = useState<Category | null>(null);
  const [text, setText] = useState(''); const [consent, setConsent] = useState(false);
  const [error, setError] = useState<string | null>(null); const [msg, setMsg] = useState<string | null>(null);
  const [mine, setMine] = useState<MyRequest[]>([]);
  const [confirmW, setConfirmW] = useState<string | null>(null);
  const load = () => myRequests().then(setMine, () => setMine([]));
  useEffect(() => { void load(); }, []);
  useEffect(() => { if (!q.trim()) { setHits([]); return; } const t = setTimeout(() => searchTree(q).then(setHits, () => setHits([])), 200); return () => clearTimeout(t); }, [q]);
  const ready = !!category && text.trim().length >= 10 && consent;
  return (
    <Shell>
      <section className="flow">
        <h1 className="title">طلب مساعدة</h1>
        <p className="lead">طلبك سرّي: لا يطّلع عليه إلا أمين الصندوق، ولا يُنشر شيء منه. تستطيع سحبه متى شئت.</p>
        <form className="flow" noValidate onSubmit={async e => {
          e.preventDefault(); if (!ready) return; setError(null);
          try {
            const r = await requestHelp({ category: category!, text: text.trim(), consent: true, ...(forWho !== 'me' ? { forPersonId: forWho.id } : {}) });
            setMsg(r.consent === 'pending' ? 'أُرسل. لن يطّلع عليه أمين الصندوق حتى يوافق قريبك.' : 'وصل طلبك إلى أمين الصندوق.'); setText(''); setCategory(null); setConsent(false); void load();
          } catch (err) { setError(ihsanErrorText(codeOf(err))); }
        }}>
          <fieldset className="choice"><legend>لمن؟</legend>
            <label className="choice-item"><input type="radio" name="w" checked={forWho === 'me'} onChange={() => setForWho('me')} /><span>لي أنا</span></label>
            {forWho !== 'me' && <label className="choice-item"><input type="radio" name="w" checked readOnly /><span>{forWho.nasab} · {forWho.title}</span></label>}
          </fieldset>
          <label className="field"><span>أو أحِل قريبًا محتاجًا</span><input value={q} onChange={e => setQ(e.target.value)} /></label>
          {hits.length > 0 && <ul className="kids">{hits.slice(0, 6).map(h => <li key={h.id}><button type="button" onClick={() => { setForWho(h); setQ(''); }}><span className="nm">{h.nasab}<small>{h.title}</small></span></button></li>)}</ul>}
          {forWho !== 'me' && <p className="note">إن كان {forWho.name} مسجّلًا فلن يُقرأ الطلب حتى يوافق هو، ولن يعرف من أحاله.</p>}
          <fieldset className="choice chips"><legend>نوع الحاجة</legend>
            {(Object.keys(CATEGORY_LABEL) as Category[]).map(k => <label key={k} className="chip-item"><input type="radio" name="cat" checked={category === k} onChange={() => setCategory(k)} /><span>{CATEGORY_LABEL[k]}</span></label>)}
          </fieldset>
          <label className="field"><span>اشرح الحاجة</span><textarea className="textarea" rows={4} value={text} onChange={e => setText(e.target.value)} maxLength={3000} /></label>
          <label className="choice-item"><input type="checkbox" checked={consent} onChange={e => setConsent(e.target.checked)} /><span>أوافق على أن يطّلع أمين الصندوق على هذا الطلب</span></label>
          {error && <p className="alert" role="alert">{error}</p>}
          {msg && <p className="note" role="status">{msg}</p>}
          <button type="submit" className="btn primary" disabled={!ready}>{ready ? 'أرسل الطلب' : 'أكمل الطلب أولًا'}</button>
        </form>
        {mine.length > 0 && <h2 className="subtitle">طلباتي</h2>}
        {mine.map(r => (
          <article key={r.id} className="card flow">
            <p className="post-author">{CATEGORY_LABEL[r.category]} · {STATE_LABEL[r.state] ?? r.state}</p>
            <ol className="timeline">{r.timeline.map((t, i) => <li key={i}>{STATE_LABEL[t.state] ?? t.state} · {new Date(t.at).toLocaleDateString('ar-SA-u-ca-islamic-umalqura')}</li>)}</ol>
            {r.consent === 'pending' && <p className="hint">بانتظار موافقة قريبك.</p>}
            {['received', 'reviewing'].includes(r.state) && (confirmW === r.id ? (
              <div className="actions"><button type="button" className="btn quiet small danger" onClick={() => withdrawRequest(r.id).then(() => { setConfirmW(null); void load(); }, () => undefined)}>نعم، اسحب الطلب واحذف تفاصيله</button><button type="button" className="btn quiet small" onClick={() => setConfirmW(null)}>تراجع</button></div>
            ) : <button type="button" className="link-btn muted-link" onClick={() => setConfirmW(r.id)}>سحب الطلب</button>)}
          </article>
        ))}
      </section>
    </Shell>
  );
}

export function ReferralsPage() {
  const [list, setList] = useState<{ id: string; category: Category; text: string }[] | null>(null);
  const [done, setDone] = useState<Record<string, string>>({});
  useEffect(() => { referrals().then(setList, () => setList([])); }, []);
  return (
    <Shell>
      <section className="flow">
        <h1 className="title">إحالة إلى صندوق العائلة</h1>
        {list?.length === 0 && <p className="lead">لا شيء ينتظر موافقتك.</p>}
        {list?.map(r => (
          <article key={r.id} className="card flow">
            <p className="lead">أحالك أحد أقاربك بطلب مساعدة في «{CATEGORY_LABEL[r.category]}»:</p>
            <p className="post-body">{r.text}</p>
            {done[r.id] ? <p className="note" role="status">{done[r.id]}</p> : <>
              <button type="button" className="btn primary" onClick={() => answerReferral(r.id, 'yes').then(() => setDone(d => ({ ...d, [r.id]: 'وصل الطلب إلى أمين الصندوق.' })), () => undefined)}>أوافق على أن يطّلع عليه أمين الصندوق</button>
              <button type="button" className="btn quiet" onClick={() => answerReferral(r.id, 'no').then(() => setDone(d => ({ ...d, [r.id]: 'حُذف الطلب وتفاصيله.' })), () => undefined)}>لا أوافق، احذفه</button>
            </>}
          </article>
        ))}
      </section>
    </Shell>
  );
}

/** Minimal treasurer console (FR-064, D-073). Every read is audited on the server. */
export function FundConsole() {
  const [tab, setTab] = useState<'requests' | 'contributions' | 'ledger'>('requests');
  const [reqs, setReqs] = useState<TRequest[] | null | 'x'>(null);
  const [contribs, setContribs] = useState<TContribution[]>([]);
  const [ledger, setLedger] = useState<Record<'sadaqa' | 'zakat', { in: number; out: number; balance: number }> | null>(null);
  const [cases, setCases] = useState<{ id: string; title: string }[]>([]);
  const [msg, setMsg] = useState<string | null>(null);
  const load = () => { tRequests().then(setReqs, () => setReqs('x')); tContributions().then(setContribs, () => undefined); tLedger().then(setLedger, () => undefined); getIhsan().then(h => setCases(h.cases), () => undefined); };
  useEffect(load, []);
  if (reqs === 'x') return <Shell><section className="flow"><h1 className="title">لوحة أمين الصندوق</h1><p className="lead">هذه اللوحة لأمين الصندوق فقط.</p></section></Shell>;
  const act = (p: Promise<unknown>, ok: string) => p.then(() => { setMsg(ok); load(); }, e => setMsg(ihsanErrorText(codeOf(e))));
  return (
    <Shell busy={!reqs}>
      <section className="flow">
        <h1 className="title">لوحة أمين الصندوق</h1>
        <p className="hint">كل اطّلاع على الطلبات يُسجَّل.</p>
        <div className="tabs" role="tablist" aria-label="أقسام اللوحة">
          {([['requests', 'الطلبات'], ['contributions', 'التحويلات'], ['ledger', 'الحسابات']] as const).map(([k, l]) => <button key={k} type="button" role="tab" aria-selected={tab === k} onClick={() => setTab(k)}>{l}</button>)}
        </div>
        {msg && <p className="note" role="status">{msg}</p>}
        {tab === 'requests' && reqs?.map(r => (
          <article key={r.id} className="card flow">
            <p className="post-author">{CATEGORY_LABEL[r.category]} · {STATE_LABEL[r.state] ?? r.state}</p>
            <p className="hint">{r.referral ? `أحاله ${r.requester} عن ${r.subject}` : `من ${r.requester}`}</p>
            {r.text && <p className="post-body">{r.text}</p>}
            <div className="actions">
              {r.state === 'received' && <button type="button" className="btn quiet small" onClick={() => act(tSetState(r.id, 'reviewing'), 'قيد المراجعة.')}>ابدأ المراجعة</button>}
              {['received', 'reviewing'].includes(r.state) && <button type="button" className="btn quiet small" onClick={() => act(tSetState(r.id, 'approved'), 'اعتُمد.')}>اعتمد</button>}
              {['received', 'reviewing'].includes(r.state) && <button type="button" className="btn quiet small" onClick={() => act(tSetState(r.id, 'declined'), 'لم يُعتمد.')}>لا يُعتمد</button>}
              {r.state === 'approved' && <button type="button" className="btn quiet small" onClick={() => act(tSetState(r.id, 'helped'), 'تمت المساعدة.')}>تمت المساعدة</button>}
              {['helped', 'approved'].includes(r.state) && <button type="button" className="btn quiet small" onClick={() => act(tSetState(r.id, 'closed'), 'أُغلق.')}>أغلق</button>}
            </div>
            {['reviewing', 'approved'].includes(r.state) && (
              <form className="flow" onSubmit={e => { e.preventDefault(); const f = e.currentTarget; const t = (f.elements.namedItem('t') as HTMLInputElement).value; const g = (f.elements.namedItem('g') as HTMLInputElement).value; void act(tOpenCase(r.id, t, g), 'فُتحت حالة على لوحة الحاجات.'); }}>
                <label className="field"><span>عنوان الحالة (دون أي اسم أو تفصيل يعرّف بصاحبها)</span><input name="t" /></label>
                <label className="field"><span>المبلغ المستهدف (ريال)</span><input name="g" inputMode="decimal" /></label>
                <button type="submit" className="btn quiet small">افتح حالة</button>
              </form>
            )}
          </article>
        ))}
        {tab === 'contributions' && contribs.map(k => (
          <article key={k.id} className="card flow">
            <p className="post-author">{sar(k.amount)} · {k.purpose === 'zakat' ? 'زكاة' : 'صدقة'} · {k.case}</p>
            <p className="hint" dir="auto">المرجع {k.reference} · الرمز {k.code} · {k.donor ?? 'مجهول'}</p>
            {k.state === 'declared' ? <div className="actions">
              <button type="button" className="btn quiet small" onClick={() => act(tMatch(k.id, 'matched'), 'طوبق مع كشف البنك.')}>طابق</button>
              <button type="button" className="btn quiet small" onClick={() => act(tMatch(k.id, 'rejected'), 'رُفض.')}>لا يوجد في الكشف</button>
            </div> : <p className="hint">{k.state === 'matched' ? 'مطابَق' : 'مرفوض'}</p>}
          </article>
        ))}
        {tab === 'ledger' && ledger && (
          <>
            {(['sadaqa', 'zakat'] as const).map(p => <div key={p} className="card"><p className="post-author">{p === 'zakat' ? 'الزكاة' : 'الصدقات'}</p><p className="hint">وارد {sar(ledger[p].in)} · منصرف {sar(ledger[p].out)} · الرصيد {sar(ledger[p].balance)}</p></div>)}
            <form className="card flow" onSubmit={e => { e.preventDefault(); const f = e.currentTarget; const c = (f.elements.namedItem('c') as HTMLSelectElement).value; const a = (f.elements.namedItem('a') as HTMLInputElement).value; const p = (f.elements.namedItem('p') as HTMLSelectElement).value as 'sadaqa' | 'zakat'; const n = (f.elements.namedItem('n') as HTMLInputElement).value; void act(tDisburse(c, a, p, n), 'سُجّل الصرف.'); }}>
              <p className="subtitle">تسجيل صرف</p>
              <label className="field"><span>الحالة</span><select name="c" className="select">{cases.map(c => <option key={c.id} value={c.id}>{c.title}</option>)}</select></label>
              <label className="field"><span>من حساب</span><select name="p" className="select"><option value="sadaqa">الصدقات</option><option value="zakat">الزكاة</option></select></label>
              <label className="field"><span>المبلغ (ريال)</span><input name="a" inputMode="decimal" /></label>
              <label className="field"><span>ملاحظة الاعتماد</span><input name="n" /></label>
              <button type="submit" className="btn quiet small" disabled={!cases.length}>{cases.length ? 'سجّل' : 'لا حالات بعد'}</button>
            </form>
          </>
        )}
      </section>
    </Shell>
  );
}
