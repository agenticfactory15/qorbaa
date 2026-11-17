import { useEffect, useRef, useState } from 'react';
import { Icon } from '../frame/Icon';
import { useInFrame } from '../frame/AppFrame';
import { toArabicDigits } from '@qurba/calendar';
import { LogoMark } from '../Logo';
import { ApiError } from '../auth/api';
import { getFocus, searchTree, type FocusView, type SearchHit, type TreeNode } from './api';
import { AddRelativeSheet, DuplicateSheet, FactsSheet, InviteButton, InviteSheet, MotherSheet } from './TreeActions';
import { shareFamily } from '../join/api';
import type { PreparedInvite } from './api';
import { PersonDetails } from '../privacy/PersonDetails';
import { Avatar } from '../photo/Photo';
import { BranchView, type DrawnSpot } from './BranchView';

// Tree focus view for phones (FR-012, D-068), from the owner-approved trial (spikes/tree-render/focus): one person at a
// time, read top to bottom like a nasab. No pan, no zoom: vertical scroll and tap. Bottom bar: رجوع · أنا · ابحث.
// «النساء» shows or hides women for this viewer only, and hidden people are still counted.

const num = (n: number) => toArabicDigits(n);
const WOMEN_KEY = 'qurba-women';
const readWomen = () => { try { return localStorage.getItem(WOMEN_KEY) !== '0'; } catch { return true; } };

function state(p: TreeNode): [string, string] {
  if (p.alive === false) return ['dd', p.gender === 'f' ? 'متوفاة، رحمها الله' : 'متوفى، رحمه الله'];
  if (p.registered) return ['rg', p.gender === 'f' ? 'مسجّلة في قُربى' : 'مسجّل في قُربى'];
  return ['ng', p.gender === 'f' ? 'لم تنضم بعد' : 'لم ينضم بعد'];
}
const countWords = (n: number, [one, two, many]: [string, string, string]) => (n === 1 ? one : n === 2 ? two : `${num(n)} ${many}`);

function Strip({ people, current, currentLabel, onGo, showWomen, line }: { people: TreeNode[]; current: string; currentLabel: string; onGo: (id: string) => void; showWomen: boolean; line?: Set<string> }) {
  const shown = people.filter(p => showWomen || p.gender === 'm' || p.id === current);
  const hidden = people.length - shown.length;
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => { ref.current?.querySelector('[aria-current]')?.scrollIntoView?.({ inline: 'center', block: 'nearest' }); }, [current]);
  return (
    <>
      <div className="strip" ref={ref}>
        {shown.map(p => (
          <button key={p.id} type="button" className={[line?.has(p.id) ? 'line' : '', `st-${state(p)[0]}`].filter(Boolean).join(' ')} aria-current={p.id === current ? 'true' : undefined} onClick={() => onGo(p.id)}>
            <span>{p.name}</span><small>{p.id === current ? currentLabel : p.title ?? ' '}</small>
          </button>
        ))}
      </div>
      {hidden > 0 && <p className="hidden-n">و{countWords(hidden, ['امرأة مخفية', 'امرأتان مخفيتان', 'نساء مخفيات'])}</p>}
    </>
  );
}

export function TreeScreen({ start = 'me' }: { start?: string }) {
  const framed = useInFrame();
  const [view, setView] = useState<FocusView | null>(null);
  const [error, setError] = useState<'out' | 'offline' | 'not_found' | null>(null);
  const [back, setBack] = useState<string[]>([]);
  const [showWomen, setShowWomen] = useState(readWomen);
  const [searching, setSearching] = useState(false);
  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState(false);
  const [pick, setPick] = useState<null | 'mother' | 'dup'>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [menu, setMenu] = useState(false);
  const [mode, setMode] = useState<'focus' | 'drawn' | 'list'>(() => (typeof window !== 'undefined' && window.innerWidth >= 900 ? 'drawn' : 'focus'));
  const [share, setShare] = useState<PreparedInvite | null>(null);
  const [spot, setSpot] = useState<DrawnSpot | null>(null);
  const top = useRef<HTMLHeadingElement>(null);

  async function load(id: string) {
    try {
      setView(await getFocus(id)); setError(null);
      // Owner's note 27: open from the top (family, tribe and nasab visible); focusing the name must not scroll past them.
      top.current?.focus({ preventScroll: true }); try { window.scrollTo({ top: 0 }); } catch { /* not in every environment */ }
    }
    catch (e) { setError(e instanceof ApiError ? (e.status === 401 ? 'out' : e.status === 404 ? 'not_found' : 'offline') : 'offline'); }
  }
  useEffect(() => { void load(start); }, [start]);

  const go = (id: string) => { if (view && id !== view.person.id) { setBack(b => [...b, view.person.id]); void load(id); } };
  const goBack = () => { const prev = back.at(-1); if (prev) { setBack(b => b.slice(0, -1)); void load(prev); } };
  const toggleWomen = (v: boolean) => { setShowWomen(v); try { localStorage.setItem(WOMEN_KEY, v ? '1' : '0'); } catch { /* private mode */ } };

  if (error === 'out') return <main className="screen"><h1 className="title">لست داخلًا</h1><a className="btn primary" href="/sign-in">الدخول</a></main>;
  if (error === 'offline') return <main className="screen"><h1 className="title">تعذّر الاتصال</h1><p className="lead">تحقق من اتصالك بالإنترنت ثم أعد المحاولة.</p><button type="button" className="btn primary" onClick={() => void load(view?.person.id ?? start)}>أعد المحاولة</button></main>;

  const p = view?.person;
  const mine = view && p && p.id === view.me;
  const his = mine ? 'ك' : p?.gender === 'f' ? 'ها' : 'ه';
  const fatherWord = mine ? 'أبوك' : p?.gender === 'f' ? 'أبوها' : 'أبوه';
  const myLine = new Set<string>(view && mine ? p!.nasab.map(n => n.id) : []);
  const shownKids = view ? view.children.filter(k => showWomen || k.gender === 'm') : [];
  const hiddenKids = view ? view.children.length - shownKids.length : 0;
  const [st, stLabel] = p ? state(p) : ['', ''];
  const tabs = (
    <div className="tabs" role="tablist" aria-label="طريقة العرض">
      {([['focus', 'شخص واحد'], ['drawn', 'الشجرة'], ['list', 'القائمة']] as const).map(([k, l]) =>
        <button key={k} type="button" role="tab" aria-selected={mode === k} onClick={() => setMode(k)}>{l}</button>)}
    </div>
  );

  return (
    <div className="tree">
      <nav className="appbar" aria-label="أدوات الشجرة">
        {/* #68-34: inside the app the view tabs share the tree's own bar, so one bar less sits above the relatives. */}
        {framed ? (view ? tabs : <span className="sr">الشجرة</span>) : <a className="brand brand-sm" href="/account" aria-label="قُربى: حسابي"><LogoMark size={32} /><span className="wordmark-sm">قُربى</span></a>}
        <div className="appbar-end">
          <button type="button" className="icon-btn more-btn" aria-label="المزيد من أدوات الشجرة" aria-haspopup="dialog" onClick={() => setMenu(true)}>⋯</button>
        </div>
      </nav>
      <main className="tree-wrap" aria-busy={!view}>
        {error === 'not_found' && <p className="alert" role="alert">لم نجد هذا الشخص بين أقاربك.</p>}
        {!view && !error && <p className="muted" role="status">لحظة…</p>}
        {view && !framed && tabs}
        {/* Owner's report: alone in a small tree he started: offer to find his father in the family's tree. */}
        {view?.person.alone && view.person.id === view.me && view.person.family && (
          <div className="card flow">
            <p className="lead">بدأت شجرتك وحدك. إن كان أبوك مسجّلًا في شجرة عائلة {view.person.family} في قُربى فانضم إليها، ويؤكد أبوك أو أقاربه مكانك.</p>
            <a className="btn primary" href={`/join?family=${encodeURIComponent(view.person.family)}${view.person.tribe ? `&tribe=${encodeURIComponent(view.person.tribe.name)}` : ''}`}>ابحث عن أبي في شجرة العائلة</a>
          </div>
        )}
        {view && <div className="st-row"><p className="st-key" aria-hidden="true"><span><i className="rg" />مسجّل</span><span><i className="ng" />لم ينضم بعد</span><span><i className="dd" />متوفى</span></p><label className="switch" title="للعرض عندك فقط، ولا يغيّر من يرى من"><input type="checkbox" role="switch" aria-describedby="women-note" checked={showWomen} onChange={e => toggleWomen(e.target.checked)} /> إظهار النساء</label><span id="women-note" className="sr">للعرض عندك فقط: لا يغيّر من يرى من؛ الخصوصية يحددها كل شخص.</span></div>}
        {view && p && mode !== 'focus' && <h1 className="sr">شجرة العائلة: فرع {p.name}</h1>}
        {view && p && mode !== 'focus' && <BranchView focusId={p.id} mode={mode} showWomen={showWomen} restore={spot} onPick={(id, at) => { setSpot(at); setMode('focus'); go(id); }} />}
        {/* #68-9: a person opened from the drawing keeps the way back to it, at the same place and zoom. */}
        {view && p && mode === 'focus' && spot && <button type="button" className="btn quiet small back-drawn" onClick={async () => { const s2 = spot; if (s2.focus !== p.id) { setBack(x => [...x, p.id]); await load(s2.focus); } setMode(s2.mode); }}>→ عُد إلى {spot.mode === 'list' ? 'القائمة' : 'الرسم'} حيث كنت</button>}
        {view && p && mode === 'focus' && (
          <>
            <nav className="nasab" aria-label="النسب">
              {p.family && (
                <span className="lbl group-links">
                  {/* Owner's notes 7 and 28: the family and the tribe look like links you can open. */}
                  {p.familyId ? <a className="grp-chip" href={`/family/${p.familyId}`}>عائلة {p.family} <span aria-hidden="true">←</span></a> : <b>عائلة {p.family}</b>}
                  {p.tribe && <a className="grp-chip" href={`/family/${p.tribe.id}`}>قبيلة {p.tribe.name} <span aria-hidden="true">←</span></a>}
                </span>
              )}
              <p>
                {p.nasab.map((n, i) => (
                  <span key={n.id}>
                    {i > 0 && <span className="bin"> {p.nasab[i - 1]!.gender === 'f' ? 'بنت' : 'بن'} </span>}
                    <button type="button" aria-current={i === 0 ? 'true' : undefined} onClick={() => go(n.id)}>{n.name}</button>
                    {n.id === view.me && <span className="you">أنت</span>}
                  </span>
                ))}
              </p>
              {p.nasab.length > 1 && <p className="nasab-tip">اضغط اسم أي جد لترى أبناءه وبقية فرعه.</p>}
            </nav>

            {view.grandfather && (
              <>
                <button type="button" className="up" onClick={() => go(view.grandfather!.id)}>
                  <span className="arrow" aria-hidden="true">↑</span>
                  <span>{view.grandfather.name}<small>{mine ? view.grandfather.title : `جد${his}${view.grandfather.title ? `، ${view.grandfather.title}` : ''}`}</small></span>
                </button>
                <div className="stem" aria-hidden="true" />
              </>
            )}

            {view.fatherId && (
              <>
                <section>
                  <p className="gen-lbl">{view.fatherGeneration.length > 1 ? `${fatherWord} وأعمام${his} وعمات${his}` : fatherWord}</p>
                  <Strip people={view.fatherGeneration} current={view.fatherId} currentLabel={fatherWord} onGo={go} showWomen={showWomen} line={myLine} />
                </section>
                <div className="stem" aria-hidden="true" />
              </>
            )}

            <article className={`focus st-${st}`}>
              <span className={`rel${mine ? ' me' : p.title ? '' : ' far'}`}>{p.title ?? 'قريب في شجرتك'}</span>
              <div className="focus-head">
                {p.registered && <Avatar personId={p.id} name={p.name} />}
                <h1 ref={top} tabIndex={-1}>{p.name}</h1>
              </div>
              <p className="full">{p.nasab.slice(0, 4).map((n, i) => (i ? `${p.nasab[i - 1]!.gender === 'f' ? 'بنت' : 'بن'} ` : '') + n.name).join(' ')}{p.family ? ` · عائلة ${p.family}` : ''}</p>
              <span className="state"><i className={`mk ${st}`} aria-hidden="true" />{stLabel}</span>
              {p.registered && !mine && <PersonDetails personId={p.id} mine={false} />}
              <div className="stats">
                {p.counts.sons + p.counts.daughters > 0 ? (
                  <>
                    <span>{num(p.counts.sons)} {p.counts.sons === 1 ? 'ابن' : 'أبناء'}</span>
                    <span>{num(p.counts.daughters)} {p.counts.daughters === 1 ? 'بنت' : 'بنات'}</span>
                    {p.gender === 'm' && <span>{num(p.counts.descendants)} من الذرية</span>}
                  </>
                ) : <span>لا أبناء مسجّلين</span>}
              </div>
              {(p.mother || p.spouses.length > 0) && (
                <div className="links">
                  {p.mother && (
                    <button type="button" onClick={() => go(p.mother!.id)}>
                      <span className="k">أم{his}</span>
                      <span className="v">{p.mother.name}<small>{[p.mother.title, p.mother.family && `عائلة ${p.mother.family}`].filter(Boolean).join(' · ')}</small></span>
                      <span className="go" aria-hidden="true">←</span>
                    </button>
                  )}
                  {p.spouses.map(s => (
                    <button key={s.id} type="button" onClick={() => go(s.id)}>
                      <span className="k">{p.gender === 'm' ? `زوجت${his}` : 'زوجها'}</span>
                      <span className="v">{s.name}<small>{[s.title, s.family && `عائلة ${s.family}`].filter(Boolean).join(' · ')}</small></span>
                      <span className="go" aria-hidden="true">←</span>
                    </button>
                  ))}
                </div>
              )}
              <div className="actions">
                {p.alive === false && <a className="btn quiet small" href={`/wafa/${p.id}`}>صفحة {p.gender === 'f' ? 'وفائها' : 'وفائه'}</a>}
                {!mine && <a className="btn quiet small" href={`/notes/${p.id}`}>ملاحظاتي</a>}
                <a className="btn quiet small" href={`/card/${p.id}`}>بطاقة النسب</a>
                {/* D-092: someone who joined but never saved his sign-in can be invited again */}
                {!mine && (!p.registered || !p.saved) && p.alive !== false && <InviteButton key={p.id} personId={p.id} label={p.gender === 'f' ? 'ادعُها' : 'ادعُه'} />}
                <button type="button" className="btn quiet small" onClick={() => setAdding(true)}>أضف قريبًا</button>
                {!mine && <button type="button" className="btn quiet small" onClick={() => setEditing(true)}>عدّل البيانات</button>}
                {/* Owner's report: his mother among his father's wives; a person added twice by mistake. */}
                {!p.mother && view.fatherId && <button type="button" className="btn quiet small" onClick={() => setPick('mother')}>{mine ? 'أمي' : `أم ${p.name}`} من زوجات {mine ? 'أبي' : 'أبيه'}</button>}
                {!mine && !p.registered && <button type="button" className="btn quiet small" onClick={() => setPick('dup')}>هذا الشخص مكرر</button>}
                {notice && <p className="note" role="status">{notice}</p>}
              </div>
              {!mine && p.path.length > 0 && (
                <p className="path">
                  الطريق {p.gender === 'f' ? 'إليها' : 'إليه'}: أنت
                  {(p.path.length > 7 ? [...p.path.slice(0, 3), null, ...p.path.slice(-2)] : p.path).map((s, i) =>
                    s ? <span key={s.id}> ← {s.title} <b>{s.name}</b></span> : <span key={`gap${i}`}> ← …</span>)}
                </p>
              )}
            </article>

            {view.siblings.length > 1 && (
              <section>
                <p className="gen-lbl">إخوت{his} وأخوات{his}</p>
                <Strip people={view.siblings} current={p.id} currentLabel="هنا الآن" onGo={go} showWomen={showWomen} />
              </section>
            )}

            <section>
              <p className="gen-lbl">أبناؤ{his} وبنات{his}{view.children.length ? ` (${num(view.children.length)})` : ''}</p>
              {shownKids.length > 0 ? (
                <ul className="kids">
                  {shownKids.map(k => (
                    <li key={k.id}>
                      <button type="button" className={`st-${state(k)[0]}`} onClick={() => go(k.id)}>
                        <i className={`mk ${state(k)[0]}`} aria-hidden="true" />
                        <span className="nm">{k.name}<small>{[k.title, k.motherName && `أمه ${k.motherName}`, k.kids ? `${num(k.kids)} من الأبناء والبنات` : ''].filter(Boolean).join(' · ')}</small></span>
                        <span className="go" aria-hidden="true">←</span>
                      </button>
                    </li>
                  ))}
                </ul>
              ) : view.children.length === 0 ? <p className="empty">{p.gender === 'f' ? 'لم يُضَف لها أبناء بعد.' : 'لم يُضَف له أبناء بعد.'}</p> : null}
              {hiddenKids > 0 && <p className="hidden-n">و{countWords(hiddenKids, ['بنت مخفية', 'بنتان مخفيتان', 'بنات مخفيات'])}</p>}
            </section>
          </>
        )}
      </main>
      <nav className="dock" aria-label="التنقل في الشجرة">
        <div>
          <button type="button" onClick={goBack} disabled={!back.length}>رجوع</button>
          <button type="button" className="main" onClick={() => view && go(view.me)} disabled={!view || mine === true}>أنا</button>
          <button type="button" onClick={() => setSearching(true)} disabled={!view}>ابحث</button>
        </div>
      </nav>
      {share && <InviteSheet invite={share} onClose={() => setShare(null)} />}
      {menu && (
        // Owner's review: the old drop-down was cut off at the screen's edge; tree tools now open as a full sheet.
        <div className="sheet" role="dialog" aria-modal="true" aria-label="أدوات الشجرة" onKeyDown={e => e.key === 'Escape' && setMenu(false)}>
          <div className="sheet-head"><h2 className="subtitle sheet-title">أدوات الشجرة</h2><button type="button" className="icon-btn sheet-close" aria-label="إغلاق" onClick={() => setMenu(false)}><Icon name="close" /></button></div>
          <div className="res flow">
            <ul className="menu-list">
              <li><a href="/invite">ادعُ أقاربك</a></li>
              <li><button type="button" onClick={() => { setMenu(false); shareFamily().then(x => setShare({ personId: '', name: x.family ? `آل ${x.family}` : 'العائلة', link: x.link, text: x.text }), () => undefined); }}>شارك شجرة العائلة</button></li>
              <li><a href={`/tree/print?root=${p?.id ?? 'me'}`}>اطبع الشجرة أو احفظها PDF</a></li>
              <li><a href="/relatives/city">أقاربي في مدينة</a></li>
              <li><a href="/family">صفحة العائلة</a></li>
              <li><a href="/tribes">القبائل</a></li>
              <li><a href="/elders">كبار العائلة</a></li>
              <li><a href="/confirmations">تأكيدات بانتظارك</a></li>
              <li><a href="/import">استيراد ملف شجرة (GEDCOM)</a></li>
            </ul>
          </div>
        </div>
      )}
      {pick === 'mother' && p && <MotherSheet node={{ id: p.id, name: p.name }} onClose={() => setPick(null)} onSaved={() => void load(p.id)} />}
      {pick === 'dup' && p && <DuplicateSheet node={{ id: p.id, name: p.name }} onClose={() => setPick(null)} onDone={st => { setPick(null); setNotice(st === 'applied' ? 'دُمج المكرر في الشخص الحقيقي.' : 'أُرسل للتأكيد. يُدمج بعد تأكيد صاحب الشأن أو قريبين منه.'); void load(view?.me ?? p.id); }} />}
      {editing && p && <FactsSheet node={{ id: p.id, name: p.name, gender: p.gender }} onClose={() => setEditing(false)} onSaved={() => void load(p.id)} />}
      {adding && p && <AddRelativeSheet node={{ id: p.id, name: p.name, gender: p.gender, hasFather: !!view?.fatherId, hasMother: !!p.mother, spouses: p.spouses.map(x => ({ id: x.id, name: x.name })) }} onClose={() => setAdding(false)} onAdded={() => void load(p.id)} />}
      {searching && <SearchSheet showWomen={showWomen} onClose={() => setSearching(false)} onPick={id => { setSearching(false); go(id); }} />}
    </div>
  );
}

function SearchSheet({ onClose, onPick, showWomen }: { onClose: () => void; onPick: (id: string) => void; showWomen: boolean }) {
  const [q, setQ] = useState('');
  const [hits, setHits] = useState<SearchHit[] | null>(null);
  const [failed, setFailed] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => { input.current?.focus(); }, []);
  useEffect(() => {
    if (!q.trim()) { setHits(null); return; }
    let live = true;
    const t = setTimeout(() => { searchTree(q).then(h => { if (live) { setHits(h); setFailed(false); } }, () => live && setFailed(true)); }, 200);
    return () => { live = false; clearTimeout(t); };
  }, [q]);
  const shown = hits?.filter(h => showWomen || h.gender === 'm') ?? [];
  return (
    <div className="sheet" role="dialog" aria-modal="true" aria-label="البحث عن قريب" onKeyDown={e => e.key === 'Escape' && onClose()}>
      <div className="sheet-head">
        <label htmlFor="tree-q" className="sr">اسم القريب</label>
        <input ref={input} id="tree-q" type="search" value={q} onChange={e => setQ(e.target.value)} placeholder="اكتب اسمًا، مثل: فهد أو فهد بن سعد" autoComplete="off" />
        <button type="button" className="icon-btn sheet-close" aria-label="إغلاق" onClick={onClose}><Icon name="close" /></button>
      </div>
      <div className="res" aria-live="polite">
        {failed && <p className="alert" role="alert">تعذّر البحث. تحقق من اتصالك.</p>}
        {!q.trim() && <p className="hint">ابحث باسم القريب. لأن الأسماء تتكرر، يظهر مع كل نتيجة نسبه وعائلته وصلته بك.</p>}
        {hits && shown.length === 0 && <p className="hint">لا يوجد اسم مطابق. جرّب كتابته بطريقة أخرى.</p>}
        {shown.length > 0 && (
          <>
            <p className="hint">{num(shown.length)} نتيجة، الأقرب إليك أولًا</p>
            <ul className="kids">
              {shown.map(h => (
                <li key={h.id}>
                  <button type="button" onClick={() => onPick(h.id)}>
                    <i className={`mk ${state(h)[0]}`} aria-hidden="true" />
                    <span className="nm">{h.nasab}<small>{[h.title, h.family && `عائلة ${h.family}`].filter(Boolean).join(' · ')}</small></span>
                    <span className="go" aria-hidden="true">←</span>
                  </button>
                </li>
              ))}
            </ul>
            {hits!.length >= 60 && <p className="hint">تظهر أقرب ٦٠ نتيجة. اكتب الاسم مع اسم الأب، مثل «فهد بن سعد».</p>}
          </>
        )}
      </div>
    </div>
  );
}
