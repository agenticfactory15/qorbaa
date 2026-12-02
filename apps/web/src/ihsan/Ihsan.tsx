import { useEffect, useState, type FormEvent } from 'react';
import { AccountChangePanel, DisbursementsPanel } from './FundGovernance';
import { toArabicDigits } from '@qurba/calendar';
import { Shell } from '../auth/AuthScreens';
import { ApiError } from '../auth/api';
import { searchTree, type SearchHit } from '../tree/api';
import {
  answerReferral, CATEGORY_LABEL, contribute, getCase, getIhsan, helperSend, helperThread, ihsanErrorText, myRequests, ownerReply, ownerThreads, referrals,
  requestHelp, STATE_LABEL, tContributions, tDisburse, tLedger, tMatch, tOpenCase, tRequests, tSetState, VIS_LABEL, withdrawRequest,
  type CaseView, type Category, type IhsanHome, type MyRequest, type TContribution, type TRequest, type Visibility,
} from './api';
import { AddTreasurer, DirectHelpSection, FundStatusSection, SummaryCard, TreasurerInvitations, type Summary } from './Fund';
import { useLeaveGuard } from '../frame/useLeaveGuard';
import { markSeen, TopTabs, unseen, useHashTab } from '../frame/TopTabs';
import { closeNeed, createNeed, needs as getNeeds, openThread, threads, type Need, type NeedKind, type ThreadRow } from '../messages/api';
import { MessagesList } from '../messages/Messages';
import { askPush } from '../notifications/push';

// Ihsan (FR-060–064): the needs board of anonymised cases, contributing by external bank transfer to the family fund
// (the app never moves money, D-022), confidential help requests and referrals (D-024), confidential messages (FR-062),
// and the minimal treasurer console (D-073). Shown only when the family's fund is enabled (D-089).

const num = (n: number) => toArabicDigits(n.toLocaleString('en-US'));
const codeOf = (e: unknown) => (e instanceof ApiError ? e.code : 'unknown');
const sar = (n: number) => `${num(n)} ريال`;
/** #31: before the fund is enabled in Qurba: what Ihsan is, naming its treasurer, and direct help without the fund. */
function Unavailable({ onEnabled = () => location.reload() }: { onEnabled?: () => void }) {
  return (
    <Shell>
      <section className="flow">
        <h1 className="title">الإحسان وصندوق العائلة</h1>
        <p className="lead">هنا يتعاون أفراد العائلة في سداد الديون والفواتير ورعاية الأيتام، عبر صندوق العائلة: تُعرض الحاجات دون أسماء، ويحوّل المتبرّع من بنكه مباشرة إلى حساب الصندوق، ولا يمر أي مال عبر قُربى.</p>
        <div id="fund"><FundStatusSection onEnabled={onEnabled} /></div>
        <DirectHelpSection />
      </section>
    </Shell>
  );
}
function Progress({ raised, target }: { raised: number; target: number }) {
  const pct = Math.min(100, Math.round((raised / target) * 100));
  return <><div className="meter" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct} aria-label="ما جُمع"><span style={{ width: `${pct}%` }} /></div><p className="hint">جُمع {sar(raised)} من {sar(target)}</p></>;
}

/**
 * «الإحسان» in three tabs (D-124, D-125): «أساعد» (relatives' bills and needs, the fund's cases, giving to the fund),
 * «أحتاج» (ask for a bill, financial help through the fund, or a general need; then my requests) and «رسائلي». No money
 * ever passes through Qurba (D-022, D-100).
 */
export function IhsanHomePage() {
  const [h, setH] = useState<IhsanHome | null | 'none'>(null);
  const [tab, setTab] = useHashTab(['help', 'need', 'messages']);
  const [direct, setDirect] = useState<{ id: string; mine: boolean; state: string; payments?: { id: string; answer: string }[] }[]>([]);
  const [nds, setNds] = useState<Need[] | null>(null);
  const [thr, setThr] = useState<ThreadRow[]>([]);
  const [asking, setAsking] = useState<'bill' | 'need' | null>(null);
  const [copied, setCopied] = useState<string | null>(null);
  const load = () => {
    getIhsan().then(setH, () => setH('none'));
    fetch('/api/ihsan/direct', { credentials: 'same-origin' }).then(r => (r.ok ? r.json() : []), () => []).then(x => setDirect(Array.isArray(x) ? x : []));
    getNeeds().then(x => setNds(Array.isArray(x) ? x : []), () => setNds([]));
    threads('subjects').then(x => setThr(Array.isArray(x) ? x : []), () => setThr([]));
  };
  useEffect(load, []);
  const fund = h && h !== 'none' ? h : null;
  const helpIds = [...direct.filter(d => !d.mine && d.state === 'open').map(d => d.id), ...(nds ?? []).filter(n => !n.mine && n.state === 'open').map(n => n.id), ...(fund?.cases ?? []).map(c => c.id)];
  const answerIds = direct.filter(d => d.mine).flatMap(d => (d.payments ?? []).filter(p => p.answer === 'pending').map(p => p.id));
  useEffect(() => { if (tab === 'help') markSeen('ih-help', helpIds); if (tab === 'need') markSeen('ih-need', answerIds); }, [tab, direct, nds, h]);
  if (h === null) return <main className="screen flow" aria-busy="true"><p className="muted" role="status">لحظة…</p></main>;
  const othersNeeds = (nds ?? []).filter(n => !n.mine && n.state === 'open');
  const myNeeds = (nds ?? []).filter(n => n.mine);
  return (
    <div className="ihsan">
      <h1 className="sr">الإحسان</h1>
      <TopTabs label="الإحسان" current={tab} onChange={setTab} items={[
        { key: 'help', label: 'أساعد', count: unseen('ih-help', helpIds) },
        { key: 'need', label: 'أحتاج', count: unseen('ih-need', answerIds) },
        { key: 'messages', label: 'رسائلي', count: thr.filter(t => t.unread).length },
      ]} />
      <main className="screen flow" id={`panel-${tab}`}>
        {tab === 'help' && <>
          {fund && <TreasurerInvitations onAccepted={load} />}
          <p className="hint">كل ما تقدّمه يصل مباشرة إلى صاحبه أو إلى حساب صندوق العائلة، ولا يمر أي مال عبر قُربى.</p>
          <DirectHelpSection show="others" />
          {othersNeeds.map(n => <NeedCard key={n.id} n={n} />)}
          {fund && fund.cases.map(c => (
            <a key={c.id} className="case-card" href={`/ihsan/case/${c.id}`}>
              <div className="top"><span className="type-chip cash">مساعدة مالية</span><b>{c.title}</b><span className="money">{num(Math.max(0, c.target - c.raised))} ر.س</span></div>
              <span className="bar-p" aria-hidden="true"><i style={{ width: `${Math.min(100, Math.round((100 * c.raised) / Math.max(1, c.target)))}%` }} /></span>
              <small className="meta">{CATEGORY_LABEL[c.category]} · جُمع {sar(c.raised)} من {sar(c.target)} · عبر صندوق العائلة</small>
            </a>
          ))}
          {fund ? (
            <section className="card flow" id="fund" aria-labelledby="fund-h">
              <div className="top-line"><span className="type-chip fund">الصندوق</span><h2 id="fund-h" className="subtitle small">تبرّع لصندوق العائلة</h2></div>
              <p className="hint">{fund.fund.legalName}</p>
              {fund.fund.accounts.map(a => (
                <div key={a.purpose} className="acct-row">
                  <span><b>{a.purpose === 'zakat' ? 'الزكاة' : 'الصدقات'}</b> · {a.bank}<small dir="ltr">{a.iban}</small></span>
                  <button type="button" className="btn quiet small" onClick={async () => { try { await navigator.clipboard.writeText(a.iban); setCopied('✓ نُسخ الآيبان'); } catch { setCopied('تعذّر النسخ. انسخه يدويًا.'); } }}>انسخ</button>
                </div>
              ))}
              {copied && <p className="note" role="status">{copied}</p>}
              <p className="hint">حوّل من بنكك إلى الحساب مباشرة.{!fund.hasZakat && ' ليس للصندوق حساب زكاة مستقل، فلا تُدفع الزكاة فيه.'}</p>
              {fund.summary ? <SummaryCard s={fund.summary as Summary} isTreasurer={fund.isTreasurer} onChanged={load} /> : null}
            </section>
          ) : <div id="fund"><FundStatusSection onEnabled={load} /></div>}
          {fund?.isTreasurer && <a className="btn quiet" href="/fund">لوحة أمين الصندوق</a>}
          {fund?.isTreasurer && <AddTreasurer />}
        </>}
        {tab === 'need' && <>
          <p className="hint">ما تطلبه يظهر لمن تختار من أقاربك، واسمك لا يظهر إلا إن اخترت ذلك.</p>
          <div className="types">
            <button type="button" aria-pressed={asking === 'bill'} onClick={() => setAsking(asking === 'bill' ? null : 'bill')}><span className="type-chip bill">فاتورة</span><b>سداد فاتورة</b><small>كهرباء، ماء، اتصالات… يسددها قريبك من بنكه برقمها.</small></button>
            {fund ? <a href="/ihsan/request"><span className="type-chip cash">مساعدة مالية</span><b>مساعدة مالية</b><small>إيجار، علاج، دين… عبر صندوق العائلة، سرًّا مع أمينه.</small></a>
              : <span className="off"><span className="type-chip cash">مساعدة مالية</span><b>مساعدة مالية</b><small>تحتاج صندوقًا مفعّلًا للعائلة، لأن المال يمر عبر حسابه فقط.</small></span>}
            <button type="button" aria-pressed={asking === 'need'} onClick={() => setAsking(asking === 'need' ? null : 'need')}><span className="type-chip general">حاجة</span><b>حاجة عامة</b><small>وظيفة، قرض حسن، توصيل… بلا مال في قُربى.</small></button>
          </div>
          {asking === 'bill' && <DirectHelpSection form onDone={() => { setAsking(null); load(); }} />}
          {asking === 'need' && <NeedForm onDone={() => { setAsking(null); load(); }} />}
          <h2 className="subtitle small">طلباتي</h2>
          <DirectHelpSection show="mine" />
          {myNeeds.map(n => <NeedCard key={n.id} n={n} onChanged={load} />)}
          {fund && <a className="link-btn" href="/ihsan/request">طلباتي من صندوق العائلة</a>}
          {fund && <a className="link-btn" href="/ihsan/referrals">إحالات تنتظر موافقتك</a>}
        </>}
        {tab === 'messages' && <MessagesList scope="subjects" />}
      </main>
    </div>
  );
}

/** A general need (D-124): a job, a qard hasan, a lift… The two sides talk inside it; Qurba records no money. */
function NeedCard({ n, onChanged }: { n: Need; onChanged?: () => void }) {
  const [offer, setOffer] = useState(false);
  const [named, setNamed] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  return (
    <article className="case-card">
      <div className="top"><span className="type-chip general">{n.kindName}</span><b>{n.title}</b></div>
      <small className="meta">{n.mine ? `${n.showName ? 'باسمك' : 'دون اسمك'} · ${n.state === 'open' ? (n.offers ? `${num(n.offers)} ${n.offers === 1 ? 'عرض' : 'عروض'} في رسائلي` : 'لم يعرض أحد بعد') : n.state === 'met' ? 'قُضيت' : 'أُغلقت'}` : n.requester}</small>
      {n.note && <p className="note-line">{n.note}</p>}
      {n.kind === 'loan' && <small className="hint">القرض بينكما مباشرة؛ لا تسجّل قُربى مبلغه ولا سداده.</small>}
      {n.mine && n.state === 'open' && <div className="row-btns">
        <button type="button" className="btn quiet small" onClick={() => void closeNeed(n.id, 'met').then(onChanged, () => setErr('تعذّر الحفظ.'))}>قُضيت، الحمد لله</button>
        <button type="button" className="btn quiet small" onClick={() => void closeNeed(n.id, 'closed').then(onChanged, () => setErr('تعذّر الحفظ.'))}>أغلقها</button>
      </div>}
      {!n.mine && (offer ? (
        <div className="flow">
          <label className="choice-item"><input type="checkbox" checked={named} onChange={e => setNamed(e.target.checked)} /><span>أظهر اسمي له</span></label>
          <p className="hint">{named ? 'يعرف أنك أنت.' : 'يراك «فاعل خير من أقاربك»، ويمكنك إظهار اسمك لاحقًا.'}</p>
          <button type="button" className="btn primary small" onClick={() => void openThread('need', n.id, named).then(t => location.assign(`/messages/${t.id}`), () => setErr('تعذّر فتح المحادثة.'))}>ابدأ المحادثة</button>
        </div>
      ) : <button type="button" className="btn primary small" onClick={() => setOffer(true)}>أستطيع المساعدة</button>)}
      {err && <p className="alert" role="alert">{err}</p>}
    </article>
  );
}

const NEED_KINDS: [NeedKind, string, string][] = [['job', 'وظيفة', 'أبحث عن عمل'], ['loan', 'قرض حسن', 'يُرد دون زيادة'], ['transport', 'توصيل', 'مشوار أو موعد'], ['other', 'غير ذلك', 'شفاعة، سكن، مشورة…']];
function NeedForm({ onDone }: { onDone: () => void }) {
  const [kind, setKind] = useState<NeedKind | null>(null);
  const [title, setTitle] = useState(''); const [note, setNote] = useState('');
  const [audience, setAudience] = useState<'close' | 'verified'>('close');
  const [showName, setShowName] = useState(false);
  const [err, setErr] = useState<string | null>(null); const [busy, setBusy] = useState(false);
  useLeaveGuard(title.trim().length > 0 || note.trim().length > 0);
  return (
    <form className="card flow" noValidate onSubmit={async e => {
      e.preventDefault(); if (busy) return;
      if (!kind) { setErr('اختر نوع الحاجة.'); return; }
      if (title.trim().length < 3) { setErr('اكتب الحاجة في سطر قصير.'); return; }
      setBusy(true); setErr(null);
      try { await createNeed({ kind, title: title.trim(), note: note.trim(), audience, showName }); setTitle(''); setNote(''); onDone(); askPush('نُخبرك حين يعرض قريب مساعدته'); }
      catch (x) { setErr(x instanceof ApiError && x.code === 'too_many_open' ? 'لك خمس حاجات مفتوحة. أغلق ما قُضي منها أولًا.' : 'تعذّر الحفظ. أعد المحاولة.'); }
      finally { setBusy(false); }
    }}>
      <fieldset className="choice chips"><legend>نوع الحاجة</legend>
        {NEED_KINDS.map(([k, l, sub]) => <label key={k} className="chip-item" title={sub}><input type="radio" name="nk" checked={kind === k} onChange={() => setKind(k)} /><span>{l}</span></label>)}
      </fieldset>
      <label className="field"><span>الحاجة في سطر</span><input value={title} maxLength={120} onChange={e => setTitle(e.target.value)} placeholder={kind === 'job' ? 'أبحث عن وظيفة محاسب في الرياض' : kind === 'loan' ? 'قرض حسن لإصلاح السيارة' : 'مثل: توصيل والدتي إلى المستشفى'} /></label>
      <label className="field"><span>تفاصيل (اختياري)</span><textarea className="textarea" rows={2} maxLength={500} value={note} onChange={e => setNote(e.target.value)} /></label>
      <label className="field"><span>من يراها؟</span>
        <select className="select" value={audience} onChange={e => setAudience(e.target.value as 'close' | 'verified')}><option value="close">أقاربي المقرّبون</option><option value="verified">أقاربي الموثّقون</option></select>
      </label>
      <label className="choice-item"><input type="checkbox" checked={showName} onChange={e => setShowName(e.target.checked)} /><span>أظهر اسمي لهم</span></label>
      <p className="hint">{showName ? 'يظهر اسمك وصلتك بهم.' : 'لن يظهر اسمك: يرونها من «أحد أقاربك».'} من يعرض المساعدة يراسلك داخلها.{kind === 'loan' ? ' القرض بينكما مباشرة، ولا تسجّل قُربى مبلغه ولا سداده.' : ''}</p>
      {err && <p className="alert" role="alert">{err}</p>}
      <button type="submit" className="btn primary" disabled={busy}>انشر الحاجة</button>
    </form>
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
  const [amount, setAmount] = useState('');
  useLeaveGuard(text.trim().length > 0);
  const [error, setError] = useState<string | null>(null); const [msg, setMsg] = useState<string | null>(null);
  const [mine, setMine] = useState<MyRequest[]>([]);
  const [confirmW, setConfirmW] = useState<string | null>(null);
  const load = () => myRequests().then(setMine, () => setMine([]));
  useEffect(() => { void load(); }, []);
  useEffect(() => { if (!q.trim()) { setHits([]); return; } const t = setTimeout(() => searchTree(q).then(setHits, () => setHits([])), 200); return () => clearTimeout(t); }, [q]);
  const amountOk = Number(amount.replace(/[٠-٩]/g, d => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)))) > 0;
  const ready = !!category && amountOk && text.trim().length >= 10 && consent;
  return (
    <Shell>
      <section className="flow">
        <h1 className="title">طلب مساعدة</h1>
        <p className="lead">طلبك سرّي: لا يطّلع عليه إلا أمين الصندوق، ولا يُنشر شيء منه. تستطيع سحبه متى شئت.</p>
        <form className="flow" noValidate onSubmit={async e => {
          e.preventDefault(); if (!ready) return; setError(null);
          try {
            const r = await requestHelp({ category: category!, amount: amount.trim(), text: text.trim(), consent: true, ...(forWho !== 'me' ? { forPersonId: forWho.id } : {}) });
            setMsg(r.consent === 'pending' ? 'أُرسل. لن يطّلع عليه أمين الصندوق حتى يوافق قريبك.' : 'وصل طلبك إلى أمين الصندوق.'); setText(''); setAmount(''); setCategory(null); setConsent(false); void load(); askPush('نُخبرك حين يتغيّر حال طلبك');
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
          <label className="field"><span>المبلغ المطلوب (ريال)</span><input inputMode="decimal" value={amount} onChange={e => setAmount(e.target.value)} aria-describedby="amount-hint" /></label>
          <p className="hint" id="amount-hint">يراه أمين الصندوق وحده. إن فُتحت حالة على لوحة الحاجات ظهر المبلغ دون أي اسم.</p>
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
            {typeof r.amount === 'number' && <p className="hint">المبلغ المطلوب: {sar(r.amount)}</p>}
            {typeof r.caseTarget === 'number' && r.caseTarget !== r.amount && <p className="note">فُتحت الحالة بمبلغ {sar(r.caseTarget)}{r.targetNote ? `، والسبب: ${r.targetNote}` : ''}</p>}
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
  const [list, setList] = useState<{ id: string; category: Category; text: string; amount: number | null }[] | null>(null);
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
            {r.amount !== null && <p className="hint">المبلغ المطلوب: {sar(r.amount)}</p>}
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

/**
 * Opening the anonymised case for a request. The target is the amount the requester asked for: the treasurer does not
 * guess it (owner, 2026-11-24). He may change it, with a reason the requester sees. Older requests carry no amount.
 */
function OpenCaseForm({ r, onOpen }: { r: TRequest; onOpen: (title: string, change?: { target: string; reason: string }) => unknown }) {
  const [title, setTitle] = useState('');
  const [edit, setEdit] = useState(r.amount === null);
  const [target, setTarget] = useState(''); const [reason, setReason] = useState('');
  return (
    <form className="flow" onSubmit={e => {
      e.preventDefault();
      if (!edit) { onOpen(title); return; }
      onOpen(title, { target, reason: r.amount === null ? '' : reason });
    }}>
      <label className="field"><span>عنوان الحالة (دون أي اسم أو تفصيل يعرّف بصاحبها)</span><input value={title} onChange={e => setTitle(e.target.value)} maxLength={120} /></label>
      {r.amount !== null && !edit && <p className="hint">تُفتح الحالة بالمبلغ الذي طلبه: {sar(r.amount)}. <button type="button" className="link-btn" onClick={() => setEdit(true)}>تعديل المبلغ</button></p>}
      {edit && <>
        <label className="field"><span>{r.amount === null ? 'المبلغ المستهدف (ريال)' : 'المبلغ بعد التعديل (ريال)'}</span><input inputMode="decimal" value={target} onChange={e => setTarget(e.target.value)} /></label>
        {r.amount !== null && <label className="field"><span>سبب التعديل (يراه صاحب الطلب)</span><input value={reason} onChange={e => setReason(e.target.value)} maxLength={300} /></label>}
        {r.amount !== null && <button type="button" className="link-btn muted-link" onClick={() => { setEdit(false); setTarget(''); setReason(''); }}>أبقِ المبلغ الذي طلبه</button>}
      </>}
      <button type="submit" className="btn quiet small">افتح حالة</button>
    </form>
  );
}

/** Minimal treasurer console (FR-064, D-073). Every read is audited on the server. */
export function FundConsole() {
  const [tab, setTab] = useState<'requests' | 'contributions' | 'ledger' | 'spend' | 'accounts'>('requests');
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
          {([['requests', 'الطلبات'], ['contributions', 'التحويلات'], ['ledger', 'الحسابات'], ['spend', 'الصرف'], ['accounts', 'الحساب البنكي']] as const).map(([k, l]) => <button key={k} type="button" role="tab" aria-selected={tab === k} onClick={() => setTab(k)}>{l}</button>)}
        </div>
        {msg && <p className="note" role="status">{msg}</p>}
        {tab === 'requests' && reqs?.map(r => (
          <article key={r.id} className="card flow">
            <p className="post-author">{CATEGORY_LABEL[r.category]} · {STATE_LABEL[r.state] ?? r.state}</p>
            <p className="hint">{r.referral ? `أحاله ${r.requester} عن ${r.subject}` : `من ${r.requester}`}</p>
            {r.text && <p className="post-body">{r.text}</p>}
            {r.amount !== null && <p className="hint">المبلغ الذي طلبه: <b>{sar(r.amount)}</b></p>}
            {r.caseTarget !== null && <p className="note">فُتحت حالة على لوحة الحاجات بمبلغ {sar(r.caseTarget)}.</p>}
            <div className="actions">
              {r.state === 'received' && <button type="button" className="btn quiet small" onClick={() => act(tSetState(r.id, 'reviewing'), 'قيد المراجعة.')}>ابدأ المراجعة</button>}
              {['received', 'reviewing'].includes(r.state) && <button type="button" className="btn quiet small" onClick={() => act(tSetState(r.id, 'approved'), 'اعتُمد.')}>اعتمد</button>}
              {['received', 'reviewing'].includes(r.state) && <button type="button" className="btn quiet small" onClick={() => act(tSetState(r.id, 'declined'), 'لم يُعتمد.')}>لا يُعتمد</button>}
              {r.state === 'approved' && <button type="button" className="btn quiet small" onClick={() => act(tSetState(r.id, 'helped'), 'تمت المساعدة.')}>تمت المساعدة</button>}
              {['helped', 'approved'].includes(r.state) && <button type="button" className="btn quiet small" onClick={() => act(tSetState(r.id, 'closed'), 'أُغلق.')}>أغلق</button>}
            </div>
            {['reviewing', 'approved'].includes(r.state) && r.caseTarget === null && <OpenCaseForm r={r} onOpen={(t, change) => act(tOpenCase(r.id, t, change), 'فُتحت حالة على لوحة الحاجات.')} />}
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
        {tab === 'spend' && <DisbursementsPanel />}
        {tab === 'accounts' && <AccountChangePanel />}
        {tab === 'ledger' && ledger && (
          <>
            {(['sadaqa', 'zakat'] as const).map(p => <div key={p} className="card"><p className="post-author">{p === 'zakat' ? 'الزكاة' : 'الصدقات'}</p><p className="hint">وارد {sar(ledger[p].in)} · منصرف {sar(ledger[p].out)} · الرصيد {sar(ledger[p].balance)}</p></div>)}
            <form className="card flow" onSubmit={e => { e.preventDefault(); const f = e.currentTarget; const c = (f.elements.namedItem('c') as HTMLSelectElement).value; const a = (f.elements.namedItem('a') as HTMLInputElement).value; const p = (f.elements.namedItem('p') as HTMLSelectElement).value as 'sadaqa' | 'zakat'; const n = (f.elements.namedItem('n') as HTMLInputElement).value; void act(tDisburse(c, a, p, n), 'أُرسل طلب الصرف للاعتماد. تابعه في «الصرف».'); }}>
              <p className="subtitle">طلب صرف</p>
              <p className="hint">يعتمده حساب مخوّل آخر، ثم يُسجَّل الصرف بعد التحويل من البنك.</p>
              <label className="field"><span>الحالة</span><select name="c" className="select">{cases.map(c => <option key={c.id} value={c.id}>{c.title}</option>)}</select></label>
              <label className="field"><span>من حساب</span><select name="p" className="select"><option value="sadaqa">الصدقات</option><option value="zakat">الزكاة</option></select></label>
              <label className="field"><span>المبلغ (ريال)</span><input name="a" inputMode="decimal" /></label>
              <label className="field"><span>ملاحظة الاعتماد</span><input name="n" /></label>
              <button type="submit" className="btn quiet small" disabled={!cases.length}>{cases.length ? 'اطلب الصرف' : 'لا حالات بعد'}</button>
            </form>
          </>
        )}
      </section>
    </Shell>
  );
}
