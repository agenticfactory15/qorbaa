import { useEffect, useRef, useState } from 'react';
import { Icon } from '../frame/Icon';
import { RelativeTime } from '../frame/RelativeTime';
import { PersonalDetailsSheet } from '../profile/PersonalDetails';
import { useInFrame } from '../frame/AppFrame';
import { toArabicDigits } from '@qurba/calendar';
import { LogoMark } from '../Logo';
import { ApiError } from '../auth/api';
import { getFocus, getLinkedFocus, getKin, searchTree, type FocusView, type KinOf, type SearchHit, type TreeNode } from './api';
import { AddRelativeSheet, DuplicateSheet, RemoveSheet, FactsSheet, InviteButton, MotherSheet } from './TreeActions';
import { FamilyInviteSheet } from './FamilyInviteOption';
import { PersonDetails } from '../privacy/PersonDetails';
import { WriteTo } from '../messages/WriteTo';
import { Avatar } from '../photo/Photo';
import { BranchView, type DrawnSpot } from './BranchView';
import { markSeen, TopTabs, unseen, useHashTab } from '../frame/TopTabs';
import { useBarHeight } from '../frame/useBarHeight';
import { getFamily, type FamilyPage } from '../pages/api';
import { BioCard, getBio, type Bio } from '../pages/Bio';
import { toArabicDigits as AR } from '@qurba/calendar';
import { KinshipBox, KinshipDetail } from './KinshipView';
import { count, NOUNS } from '../ui/count';

// Tree focus view for phones (FR-012, D-068), from the owner-approved trial (spikes/tree-render/focus): one person at a
// time, read top to bottom like a nasab. No pan, no zoom: vertical scroll and tap. Bottom bar: رجوع · أنا · ابحث.

const num = (n: number) => toArabicDigits(n);

function state(p: TreeNode): [string, string] {
  if (p.alive === false) return ['dd', p.gender === 'f' ? 'متوفاة، رحمها الله' : 'متوفى، رحمه الله'];
  if (p.registered) return ['rg', p.gender === 'f' ? 'مسجّلة في قُربى' : 'مسجّل في قُربى'];
  return ['ng', p.gender === 'f' ? 'لم تنضم بعد' : 'لم ينضم بعد'];
}
const relativeLabel = (title: string | null | undefined, suffix: string) => title?.replace(/ك(?=\s|[،.()]|$)/g, suffix);

// Owner's note 2026-11-24: in the one-person view every relation title is the viewer's («عمك»، «ابن عمك»), whoever is in focus.
function Strip({ people, current, currentLabel, onGo, line }: {
  people: TreeNode[]; current?: string; currentLabel?: string; onGo: (id: string, restricted?: true) => void; line?: Set<string>;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => { ref.current?.querySelector('[aria-current]')?.scrollIntoView?.({ inline: 'center', block: 'nearest' }); }, [current]);
  return (
    <div className="strip" ref={ref}>
      {people.map(p => (
        <button key={p.id} type="button" className={[line?.has(p.id) ? 'line' : '', p.restricted ? '' : `st-${state(p)[0]}`].filter(Boolean).join(' ')} aria-current={p.id === current ? 'true' : undefined} onClick={() => onGo(p.id, p.restricted)}>
          <span>{p.name}</span><small>{p.id === current ? currentLabel : p.title ?? ' '}</small>
        </button>
      ))}
    </div>
  );
}

export function TreeScreen({ start = 'me', fix, kinship = false }: { start?: string; fix?: string; kinship?: boolean }) {
  const framed = useInFrame();
  const [view, setView] = useState<FocusView | null>(null);
  const [error, setError] = useState<'out' | 'offline' | 'not_found' | null>(null);
  const [back, setBack] = useState<{ id: string; restricted?: true }[]>([]);
  const [searching, setSearching] = useState(false);
  const [adding, setAdding] = useState(false);
  const [addInitial, setAddInitial] = useState<'father' | null>(null);
  // «جودة البيانات» opens a person with the editor that fixes the problem (?fix=facts|father|dup), once.
  const fixed = useRef(false);
  const [editing, setEditing] = useState(false);
  const [pick, setPick] = useState<null | 'mother' | 'dup' | 'remove'>(null);
  const [notice, setNotice] = useState<string | { text: string; showFamilyConnections: boolean } | null>(null);
  const [menu, setMenu] = useState(false);
  // D-151 (owner, 2026-11-18): the card keeps only what is used most; the rest is in the person's «المزيد».
  const [personMenu, setPersonMenu] = useState(false);
  const [sheet, setSheet] = useState<null | 'bio' | 'bio-edit' | 'kin' | 'path'>(null);
  // Owner, 2026-12-02: from a scanned lineage card, «ما صلة القرابة بيني وبينه؟» opens on the kinship path at once.
  const kinAsked = useRef(kinship);
  useEffect(() => {
    const at = view?.person;
    if (kinAsked.current && view && at && at.id !== view.me && at.id === start) { kinAsked.current = false; setSheet('path'); }
  }, [view, start]);
  const [bio, setBio] = useState<Bio | null>(null);
  const [mode, setMode] = useState<'focus' | 'drawn' | 'list'>(() => (typeof window !== 'undefined' && window.innerWidth >= 900 ? 'drawn' : 'focus'));
  const [share, setShare] = useState(false);
  const [spot, setSpot] = useState<DrawnSpot | null>(null);
  // #83: «ذريته كشجرة»: the drawing starts at this person (no fathers above), until the view is changed.
  const [descOf, setDescOf] = useState<string | null>(null);
  const dockRef = useRef<HTMLElement>(null);
  useBarHeight(dockRef, '--dock-h');
  // D-126: «الشجرة · الجدد · عائلتي».
  const [ttab, setTtab] = useHashTab(['tree', 'new', 'family']);
  const [recent, setRecent] = useState<Recent[] | null>(null);
  const pidNow = view?.restricted || view?.person.veiled ? undefined : view?.person.id;
  useEffect(() => {
    setBio(null);
    if (!pidNow || (import.meta.env.MODE === 'test' && !(globalThis as { __kinFetch?: boolean }).__kinFetch)) return;
    getBio(pidNow).then(setBio, () => setBio(null));
  }, [pidNow]);
  // Page tests mock their requests in order; like the frame, this extra request stays quiet there unless asked for.
  useEffect(() => { if (import.meta.env.MODE === 'test' && !(globalThis as { __frameFetch?: boolean }).__frameFetch) { setRecent([]); return; } fetch('/api/tree/recent', { credentials: 'same-origin' }).then(r => (r.ok ? r.json() : []), () => []).then(x => setRecent(Array.isArray(x) ? x : [])); }, []);
  useEffect(() => { if (ttab === 'new' && recent) markSeen('tree-new', recent.map(r => r.id)); }, [ttab, recent]);
  const top = useRef<HTMLHeadingElement>(null);

  async function load(id: string, restricted?: true) {
    try {
      setView(await (restricted ? getLinkedFocus(id) : getFocus(id))); setError(null);
      // Owner's note 27: open from the top (family, tribe and nasab visible); focusing the name must not scroll past them.
      top.current?.focus({ preventScroll: true }); try { window.scrollTo({ top: 0 }); } catch { /* not in every environment */ }
    }
    catch (e) { setError(e instanceof ApiError ? (e.status === 401 ? 'out' : e.status === 404 ? 'not_found' : 'offline') : 'offline'); }
  }
  useEffect(() => { void load(start); }, [start]);
  useEffect(() => {
    if (!fix || fixed.current || !view || view.restricted || view.person.id !== start || view.person.veiled) return;
    fixed.current = true;
    if (fix === 'facts') setEditing(true);
    else if (fix === 'father') { setAddInitial('father'); setAdding(true); }
    else if (fix === 'dup' && !view.person.registered && view.person.id !== view.me) setPick('dup');
  }, [fix, view, start]);

  const go = (id: string, restricted?: true) => {
    if (!view || id === view.person.id) return;
    setBack(b => [...b, { id: view.person.id, restricted: view.restricted }]);
    if (restricted) setMode('focus');
    void load(id, restricted);
  };
  const goBack = () => {
    const prev = back.at(-1);
    if (prev) { setBack(b => b.slice(0, -1)); void load(prev.id, prev.restricted); }
  };

  if (error === 'out') return <main className="screen"><h1 className="title">لست داخلًا</h1><a className="btn primary" href="/sign-in">الدخول</a></main>;
  if (error === 'offline') return <main className="screen"><h1 className="title">تعذّر الاتصال</h1><p className="lead">تحقق من اتصالك بالإنترنت ثم أعد المحاولة.</p><button type="button" className="btn primary" onClick={() => void load(view?.person.id ?? start, view?.restricted)}>أعد المحاولة</button></main>;

  const p = view?.person;
  const mine = view && p && p.id === view.me;
  const his = mine ? 'ك' : p?.gender === 'f' ? 'ها' : 'ه';
  const fatherWord = mine ? 'أبوك' : p?.gender === 'f' ? 'أبوها' : 'أبوه';
  const myLine = new Set<string>(view && mine ? p!.nasab.map(n => n.id) : []);
  const [st, stLabel] = p ? state(p) : ['', ''];
  const tabs = (
    // D-126: one person, the drawing and the list are three ways to see the same tree: a small switch, not tabs.
    <div className="seg" role="group" aria-label="طريقة العرض">
      {([['focus', 'شخص واحد'], ['drawn', 'رسم'], ['list', 'قائمة']] as const).map(([k, l]) =>
        <button key={k} type="button" aria-pressed={mode === k} onClick={() => { setDescOf(null); setMode(k); }}>{l}</button>)}
    </div>
  );

  const tops = framed && view ? <TopTabs label="الشجرة" current={ttab} onChange={setTtab} items={[
    { key: 'tree', label: 'الشجرة' }, { key: 'new', label: 'الجدد', count: recent ? unseen('tree-new', recent.map(r => r.id)) : 0 }, { key: 'family', label: 'عائلتي' },
  ]} /> : null;
  if (tops && ttab !== 'tree') return (
    <div className="tree">
      {tops}
      <main className="tree-wrap" id={`panel-${ttab}`}>
        {ttab === 'new' ? <RecentPanel list={recent} /> : <FamilyPanel person={view!.person} canImport={view!.canImport !== false} canSettings={view!.canEditFamilySettings === true} onShare={() => setShare(true)} />}
      </main>
      {share && <FamilyInviteSheet onClose={() => setShare(false)} />}
    </div>
  );

  // Ticket #147: the server decides what this card offers (never a message or an explanation): 'full', 'own' (own facts only) or 'none'.
  const canAdd = (p?.edit ?? 'full') === 'full';
  const canFacts = (p?.edit ?? 'full') !== 'none';
  const editAddRelative = canAdd ? () => { setEditing(false); setAdding(true); } : undefined;
  const localFatherId = view?.fatherGeneration.find(node => node.id === view.fatherId && !node.restricted)?.id;
  const canChooseMother = canAdd && !p?.mother && !!localFatherId;
  const editChooseMother = canChooseMother ? () => { setEditing(false); setPick('mother'); } : undefined;

  return (
    <div className="tree">
      {tops}
      <nav className="appbar" aria-label="أدوات الشجرة">
        {/* #68-34: inside the app the view tabs share the tree's own bar, so one bar less sits above the relatives. */}
        {framed ? (view && !view.restricted ? tabs : <span className="sr">الشجرة</span>) : <a className="brand brand-sm" href="/account" aria-label="قُربى: حسابي"><LogoMark size={32} /><span className="wordmark-sm">قُربى</span></a>}
        <div className="appbar-end">
          {!view?.restricted && <button type="button" className="icon-btn more-btn" aria-label="المزيد من أدوات الشجرة" aria-haspopup="dialog" onClick={() => setMenu(true)}>⋯</button>}
        </div>
      </nav>
      <main className="tree-wrap" aria-busy={!view} {...(tops ? { id: 'panel-tree', role: 'tabpanel', 'aria-labelledby': 'tab-tree' } : {})}>
        {error === 'not_found' && <p className="alert" role="alert">لم نجد هذا الشخص بين أقاربك.</p>}
        {!view && !error && <p className="muted" role="status">لحظة…</p>}
        {view && !view.restricted && !framed && tabs}
        {/* Owner's report: alone in a small tree he started: offer to find his father in the family's tree. */}
        {/* Owner's study, item 5: never to the family's founder (its moderator): he started this tree on purpose. */}
        {view?.person.alone && view.person.id === view.me && view.person.family && !view.canEditFamilySettings && (
          <div className="card flow">
            <p className="lead">بدأت شجرتك وحدك. إن كان أبوك مسجّلًا في شجرة عائلة {view.person.family} في قُربى فانضم إليها، ويؤكد أبوك أو أقاربه مكانك.</p>
            <a className="btn primary" href={`/join?family=${encodeURIComponent(view.person.family)}${view.person.tribe ? `&tribe=${encodeURIComponent(view.person.tribe.name)}` : ''}`}>ابحث عن أبي في شجرة العائلة</a>
          </div>
        )}
        {view && !view.restricted && <div className="st-row"><p className="st-key" aria-hidden="true"><span><i className="rg" />مسجّل</span><span><i className="ng" />لم ينضم بعد</span><span><i className="dd" />متوفى</span></p></div>}
        {view && !view.restricted && p && mode !== 'focus' && <h1 className="sr">شجرة العائلة: فرع {p.name}</h1>}
        {view && !view.restricted && p && mode !== 'focus' && descOf === p.id && <p className="note desc-note">ذرية {p.name}. <button type="button" className="btn quiet small" onClick={() => setDescOf(null)}>أظهر أجداده أيضًا</button></p>}
        {view && !view.restricted && p && mode !== 'focus' && <BranchView focusId={p.id} mode={mode} restore={spot} descendantsOnly={descOf === p.id} onPick={(id, at) => { setSpot(at); setDescOf(null); setMode('focus'); go(id); }} />}
        {/* #68-9: a person opened from the drawing keeps the way back to it, at the same place and zoom. */}
        {view && !view.restricted && p && mode === 'focus' && spot && <button type="button" className="btn quiet small back-drawn" onClick={async () => { const s2 = spot; if (s2.focus !== p.id) { setBack(x => [...x, { id: p.id }]); await load(s2.focus); } setMode(s2.mode); }}>→ عُد إلى {spot.mode === 'list' ? 'القائمة' : 'الرسم'} حيث كنت</button>}
        {view && p && mode === 'focus' && (
          <>
            {!view.restricted && <nav className="nasab" aria-label="النسب">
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
                    <button type="button" aria-current={i === 0 ? 'true' : undefined} onClick={() => go(n.id, n.restricted)}>{n.name}</button>
                    {n.id === view.me && <span className="you">أنت</span>}
                  </span>
                ))}
              </p>
              {p.nasab.length > 1 && <p className="nasab-tip">اضغط اسم أي جد لترى أبناءه وبقية فرعه.</p>}
            </nav>}

            {view.grandfather && (
              <>
                <button type="button" className="up" onClick={() => go(view.grandfather!.id, view.grandfather!.restricted)}>
                  <span className="arrow" aria-hidden="true">↑</span>
                  <span>{view.grandfather.name}<small>{mine ? view.grandfather.title ?? 'جدك' : `جد${his}${view.grandfather.title ? `، ${view.grandfather.title}` : ''}`}</small></span>
                </button>
                <div className="stem" aria-hidden="true" />
              </>
            )}

            {view.fatherGeneration.length > 0 && (
              <>
                <section>
                  <p className="gen-lbl">{view.fatherId && view.fatherGeneration.length === 1 ? fatherWord : `${view.fatherId ? `${fatherWord} و` : ''}أعمام${his} وعمات${his}`}</p>
                  <Strip people={view.fatherGeneration} current={view.fatherId ?? undefined} currentLabel={fatherWord} onGo={go} line={myLine} />
                </section>
                <div className="stem" aria-hidden="true" />
              </>
            )}

            {/* Owner's note 2026-11-24: maternal uncles and aunts are not under the paternal ones here; they stay in «أقاربه». */}
            <article className={view.restricted ? 'focus' : `focus st-${st}`}>
              {mine && <span className="rel me">أنت</span>}
              <div className="focus-head">
                {!view.restricted && p.registered && !p.linked && <Avatar personId={p.id} name={p.name} />}
                <h1 ref={top} tabIndex={-1}>{p.name}</h1>
              </div>
              {!view.restricted && <>
                <p className="full">{p.nasab.slice(0, 4).map((n, i) => (i ? `${p.nasab[i - 1]!.gender === 'f' ? 'بنت' : 'بن'} ` : '') + n.name).join(' ')}{p.family ? ` · عائلة ${p.family}` : ''}</p>
                <span className="state"><i className={`mk ${st}`} aria-hidden="true" />{stLabel}</span>
                {p.registered && !mine && !p.veiled && <PersonDetails personId={p.id} mine={false} />}
                {/* One card per person: her data is gathered here; this only opens her family's own tree. */}
                {p.linked && !p.veiled && <button type="button" className="linkish" onClick={() => go(p.linked!, true)}>{p.gender === 'f' ? 'شجرة عائلتها' : 'شجرة عائلته'}</button>}
                <div className="stats">
                  {p.counts.sons + p.counts.daughters > 0 ? (
                    <>
                      <span>{num(p.counts.sons)} {p.counts.sons === 1 ? 'ابن' : 'أبناء'}</span>
                      <span>{num(p.counts.daughters)} {p.counts.daughters === 1 ? 'بنت' : 'بنات'}</span>
                      {p.gender === 'm' && <span>{num(p.counts.descendants)} من الذرية</span>}
                    </>
                  ) : <span>لا أبناء مسجّلين</span>}
                  {!p.veiled && bio?.bio?.body && <button type="button" className="linkish" onClick={() => setSheet('bio')}>{`سيرت${his}`}</button>}
                </div>
              </>}
              {view.restricted && <>
                <p className="kinship">{p.title}</p>
                <span className="state"><i className={`mk ${st}`} aria-hidden="true" />{stLabel}</span>
                {p.veiled && <p className="hint">يظهر الاسم حسب إعداد الخصوصية.</p>}
              </>}
              {(p.mother || p.milkMothers?.length || p.spouses.length > 0) ? (
                <div className="links">
                  {p.mother && (
                    <button type="button" onClick={() => go(p.mother!.id, p.mother!.restricted)}>
                      <span className="k">{`أم${his}`}</span>
                      <span className="v">{p.mother.name}{(p.mother.family || (!mine && p.mother.title)) && <small>{[!mine && p.mother.title, p.mother.family && `عائلة ${p.mother.family}`].filter(Boolean).join(' · ')}</small>}</span>
                      <span className="go" aria-hidden="true">←</span>
                    </button>
                  )}
                  {p.milkMothers?.map(m => (
                    <button key={m.id} type="button" onClick={() => go(m.id, m.restricted)}>
                      <span className="k">{`أم${his} من الرضاع`}</span>
                      <span className="v">{m.name}</span>
                      <span className="go" aria-hidden="true">←</span>
                    </button>
                  ))}
                  {p.spouses.map(s => (
                    <button key={s.id} type="button" onClick={() => go(s.id, s.restricted)}>
                      <span className="k">{p.gender === 'm' ? `زوجت${his}` : `زوج${his}`}</span>
                      <span className="v">{s.name}{(s.family || (!mine && s.title)) && <small>{[!mine && s.title, s.family && `عائلة ${s.family}`].filter(Boolean).join(' · ')}</small>}</span>
                      <span className="go" aria-hidden="true">←</span>
                    </button>
                  ))}
                </div>
              ) : null}
              {view.restricted && <button type="button" className="linkish" onClick={() => setSheet('kin')}>{`أقارب${his}`}</button>}
              {!view.restricted && <>
                {!mine && <KinshipBox person={p} onOpen={() => setSheet('path')} />}
                {p.veiled ? <div className="flow">
                  <p className="hint">يظهر الاسم حسب إعداد الخصوصية.</p>
                </div> : <div className="actions card-actions">
                  {canAdd && <button type="button" className="btn primary small" onClick={() => setAdding(true)}>أضف قريبًا</button>}
                  {mine && canFacts && <button type="button" className="btn quiet small" onClick={() => setEditing(true)}>عدّل بياناتك</button>}
                  {/* D-092: someone who joined but never saved his sign-in can be invited again */}
                  {!mine && !p.veiled && p.canMessage && <WriteTo personId={p.id} gender={p.gender} />}
                  {!mine && !p.linked && (!p.registered || !p.saved) && p.alive !== false && <InviteButton key={p.id} personId={p.id} label={p.gender === 'f' ? 'ادعُها' : 'ادعُه'} />}
                  <button type="button" className="btn quiet small" aria-haspopup="dialog" onClick={() => setPersonMenu(true)}>⋯ المزيد</button>
                  {notice && <p className="note" role="status">{typeof notice === 'string' ? notice : <>
                    {notice.text}{notice.showFamilyConnections && <> <a href="/tree/family-connections">أقاربي عبر العائلات</a></>}
                </>}</p>}
              </div>}
              </>}
            </article>


            {view.siblings.length > 1 && (
              <section>
                <p className="gen-lbl">{`إخوت${his} وأخوات${his}`}</p>
                <Strip people={view.siblings} current={p.id} currentLabel="هنا الآن" onGo={go} />
              </section>
            )}

            {(!view.restricted || view.children.length > 0) && <section>
              <p className="gen-lbl">{`أبناؤ${his} وبنات${his}${view.children.length ? ` (${num(view.children.length)})` : ''}`}</p>
              {view.children.length > 0 ? (
                <ul className="kids">
                  {view.children.map(k => (
                    <li key={k.id}>
                      <button type="button" className={k.restricted ? undefined : `st-${state(k)[0]}`} onClick={() => go(k.id, k.restricted)}>
                        {!k.restricted && <i className={`mk ${state(k)[0]}`} aria-hidden="true" />}
                        <span className="nm">{k.name}<small>{[k.title, k.motherName && `${k.gender === 'f' ? 'أمها' : 'أمه'} ${k.motherName}`, k.kids ? `${num(k.kids)} من الأبناء والبنات` : ''].filter(Boolean).join(' · ')}</small></span>
                        <span className="go" aria-hidden="true">←</span>
                      </button>
                    </li>
                  ))}
                </ul>
              ) : <p className="empty">{p.gender === 'f' ? 'لم يُضَف لها أبناء بعد.' : 'لم يُضَف له أبناء بعد.'}</p>}
            </section>}
          </>
        )}
      </main>
      <nav className="dock" aria-label="التنقل في الشجرة" ref={dockRef}>
        <div>
          <button type="button" onClick={goBack} disabled={!back.length}>رجوع</button>
          <button type="button" className="main" onClick={() => view && go(view.me)} disabled={!view || mine === true}>أنا</button>
          <button type="button" onClick={() => setSearching(true)} disabled={!view}>ابحث</button>
        </div>
      </nav>
      {share && <FamilyInviteSheet onClose={() => setShare(false)} />}
      {menu && (
        // Owner's review: the old drop-down was cut off at the screen's edge; tree tools now open as a full sheet.
        <div className="sheet" role="dialog" aria-modal="true" aria-label="أدوات الشجرة" onKeyDown={e => e.key === 'Escape' && setMenu(false)}>
          <div className="sheet-head"><h2 className="subtitle sheet-title">أدوات الشجرة</h2><button type="button" className="icon-btn sheet-close" aria-label="إغلاق" onClick={() => setMenu(false)}><Icon name="close" /></button></div>
          <div className="res flow">
            <ul className="menu-list">
              <li><a href="/invite">ادعُ أقاربك</a></li>
              <li><button type="button" onClick={() => { setMenu(false); setShare(true); }}>شارك شجرة العائلة</button></li>
              <li><a href={`/tree/print?root=${p?.id ?? 'me'}`}>اطبع الشجرة أو احفظها PDF</a></li>
              <li><a href="/relatives/city">أقاربي في مدينة</a></li>
              <li><a href="/family">صفحة العائلة</a></li>
              <li><a href="/tribes">القبائل</a></li>
              <li><a href="/elders">كبار العائلة</a></li>
              <li><a href="/confirmations">تأكيدات بانتظارك</a></li>
              <li><a href="/tree/edits">تعديلاتي</a></li>
              {view?.canImport !== false && <li><a href="/import">استيراد ملف شجرة (GEDCOM)</a></li>}
              <li><a href="/tree/quality">جودة البيانات</a></li>
              {/* Owner's note of 2026-11-24: only what he may see; women hidden from him are «كريمة» (D-154). */}
              <li><a href="/api/tree/export.xlsx" download>صدّر الشجرة ملف Excel</a></li>
              <li><a href="/api/tree/export.ged" download>صدّر الشجرة ملف GEDCOM</a></li>
            </ul>
          </div>
        </div>
      )}
      {personMenu && p && !p.veiled && (
        <div className="sheet" role="dialog" aria-modal="true" aria-label={`المزيد عن ${p.name}`} onKeyDown={e => e.key === 'Escape' && setPersonMenu(false)}>
          <div className="sheet-head"><h2 className="subtitle sheet-title">{p.name}</h2><button type="button" className="icon-btn sheet-close" aria-label="إغلاق" onClick={() => setPersonMenu(false)}><Icon name="close" /></button></div>
          <div className="res flow">
            <p className="menu-h">{mine ? 'عنك' : p.gender === 'f' ? 'عنها' : 'عنه'}</p>
            <ul className="menu-list">
              {(bio?.bio?.body || bio?.can) && <li><button type="button" onClick={() => { setPersonMenu(false); setSheet(bio?.bio?.body ? 'bio' : 'bio-edit'); }}>{bio?.bio?.body ? (bio.can ? `سيرت${his}: اقرأها أو عدّلها` : `سيرت${his}`) : mine ? 'اكتب سيرتك' : `اكتب سيرت${his}`}</button></li>}
              <li><button type="button" onClick={() => { setPersonMenu(false); setSheet('kin'); }}>{`أقارب${his}`}</button></li>
              {!mine && p.path.length > 0 && <li><button type="button" onClick={() => { setPersonMenu(false); setSheet('path'); }}>صلة القرابة</button></li>}
              {p.gender === 'm' && p.counts.descendants > 0 && <li><button type="button" onClick={() => { setPersonMenu(false); setSpot(null); setDescOf(p.id); setMode('drawn'); }}>{`ذريت${his} كشجرة`}</button></li>}
              {!mine && canFacts && <li><button type="button" onClick={() => { setPersonMenu(false); setEditing(true); }}>عدّل البيانات</button></li>}
              {p.alive === false && <li><a href={`/wafa/${p.id}`}>صفحة {p.gender === 'f' ? 'وفائها' : 'وفائه'}</a></li>}
              <li><a href={`/card/${p.id}`}>بطاقة النسب</a></li>
              {!mine && <li><a href={`/notes/${p.id}`}>ملاحظاتي</a></li>}
            </ul>
            {(canChooseMother || (canAdd && !mine && !p.registered)) && <>
              <p className="menu-h">تصحيح الشجرة</p>
              <ul className="menu-list">
                {/* Owner's report: his mother among his father's wives; a person added twice by mistake. */}
                {canChooseMother && <li><button type="button" onClick={() => { setPersonMenu(false); setPick('mother'); }}>{mine ? 'أمي' : `أم ${p.name}`} من زوجات {mine ? 'أبي' : 'أبيه'}</button></li>}
                {canAdd && !mine && !p.registered && <li><button type="button" onClick={() => { setPersonMenu(false); setPick('dup'); }}>هذا الشخص مكرر</button></li>}
                {/* Owner, 2026-11-17: an unregistered person may be removed (not one with children recorded). */}
                {canAdd && !mine && !p.registered && <li><button type="button" onClick={() => { setPersonMenu(false); setPick('remove'); }}>احذفه من الشجرة</button></li>}
              </ul>
            </>}
          </div>
        </div>
      )}
      {(sheet === 'bio' || sheet === 'bio-edit') && p && !p.veiled && (
        <div className="sheet" role="dialog" aria-modal="true" aria-label={`سيرة ${p.name}`} onKeyDown={e => e.key === 'Escape' && setSheet(null)}>
          <div className="sheet-head"><h2 className="subtitle sheet-title">سيرة {p.name}</h2><button type="button" className="icon-btn sheet-close" aria-label="إغلاق" onClick={() => setSheet(null)}><Icon name="close" /></button></div>
          <div className="res flow"><BioCard personId={p.id} name={p.name} his={his} full startEdit={sheet === 'bio-edit'} onChanged={setBio} /></div>
        </div>
      )}
      {sheet === 'kin' && p && (
        <div className="sheet" role="dialog" aria-modal="true" aria-label={`أقارب ${p.name}`} onKeyDown={e => e.key === 'Escape' && setSheet(null)}>
          <div className="sheet-head"><h2 className="subtitle sheet-title">أقارب {p.name}</h2><button type="button" className="icon-btn sheet-close" aria-label="إغلاق" onClick={() => setSheet(null)}><Icon name="close" /></button></div>
          <div className="res flow"><KinSection personId={p.id} his={his} onGo={(id, restricted) => { setSheet(null); go(id, restricted); }} /></div>
        </div>
      )}
      {sheet === 'path' && p && (
        <div className="sheet" role="dialog" aria-modal="true" aria-label="صلة القرابة" onKeyDown={e => e.key === 'Escape' && setSheet(null)}>
          <div className="sheet-head"><h2 className="subtitle sheet-title">صلة القرابة</h2><button type="button" className="icon-btn sheet-close" aria-label="إغلاق" onClick={() => setSheet(null)}><Icon name="close" /></button></div>
          <div className="res"><KinshipDetail person={p} /></div>
        </div>
      )}
      {pick === 'mother' && p && <MotherSheet node={{ id: p.id, name: p.name }} onClose={() => setPick(null)} onSaved={() => void load(p.id)} />}
      {pick === 'remove' && p && <RemoveSheet node={{ id: p.id, name: p.name, kids: view?.children.length ?? 0 }} onClose={() => setPick(null)} onDone={st => { setPick(null); setNotice(st === 'applied' ? `حُذف ${p.name} من الشجرة.` : 'أُرسل للتأكيد: يُحذف بعد تأكيد قريبين منه.'); void load(st === 'applied' ? (localFatherId ?? view?.me ?? p.id) : p.id); }} />}
      {pick === 'dup' && p && <DuplicateSheet node={{ id: p.id, name: p.name }} onClose={() => setPick(null)} onDone={st => { setPick(null); setNotice(st === 'applied' ? 'دُمج المكرر في الشخص الحقيقي.' : 'أُرسل للتأكيد. يُدمج بعد تأكيد صاحب الشأن أو قريبين منه.'); void load(view?.me ?? p.id); }} />}
      {editing && p && (mine ? <PersonalDetailsSheet onClose={() => setEditing(false)} onSaved={() => void load(p.id)}
        onAddRelative={editAddRelative} onChooseMother={editChooseMother} /> : <FactsSheet node={{ id: p.id, name: p.name, gender: p.gender }} onClose={() => setEditing(false)} onSaved={() => void load(p.id)}
        onAddRelative={editAddRelative} onChooseMother={editChooseMother}
        onLinked={canAdd ? matched => { setEditing(false); setNotice({
          text: matched ? 'طُوبق سجل القريب في شجرة عائلته. اعرض الأقارب المقرّبين من' : 'حُفظ ارتباط القريب بالعائلة. يمكنك مطابقة سجله لعرض الأقارب المقرّبين.',
          showFamilyConnections: matched,
        }); void load(p.id); } : undefined} />)}
      {adding && p && <AddRelativeSheet node={{ id: p.id, name: p.name, gender: p.gender, hasFather: !!localFatherId, hasMother: !!p.mother && !p.mother.restricted, spouses: p.spouses.filter(x => !x.restricted).map(x => ({ id: x.id, name: x.name })) }} onClose={() => { setAdding(false); setAddInitial(null); }} onAdded={() => void load(p.id)} initial={addInitial} />}
      {searching && <SearchSheet onClose={() => setSearching(false)} onPick={id => { setSearching(false); go(id); }} />}
    </div>
  );
}

function SearchSheet({ onClose, onPick }: { onClose: () => void; onPick: (id: string) => void }) {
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
  const shown = hits ?? [];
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
            <p className="hint">{count(shown.length, NOUNS.result)}، الأقرب إليك أولًا</p>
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

interface Recent { id: string; name: string; gender: 'm' | 'f'; title: string | null; nasab: string; joined: boolean; at: string }

/** D-126 «الجدد»: who joined Qurba or was added to the tree in the last two weeks, with a welcome through WhatsApp. */
function RecentPanel({ list }: { list: Recent[] | null }) {
  if (!list) return <p className="muted" role="status">لحظة…</p>;
  return (
    <>
      <p className="hint">من انضم إلى قُربى أو أُضيف إلى الشجرة في آخر أسبوعين، بحسب ما يحق لك رؤيته.</p>
      {list.length === 0 ? <div className="card"><p className="hint">لا جديد في الأسبوعين الأخيرين. ادعُ من لم ينضم من أقاربك.</p><a className="btn quiet small" href="/invite">ادعُ أقاربك</a></div> : (
        <ul className="needs">{list.map(r => (
          <li key={r.id} className="sila-row">
            <span className="avatar" aria-hidden="true">{r.name[0]}</span>
            <a className="t" href={`/tree/${r.id}`}><b>{r.nasab}</b><small>{r.title ? `${r.title} · ` : ''}{r.joined ? 'انضم' : r.gender === 'f' ? 'أُضيفت' : 'أُضيف'} <RelativeTime at={r.at} /></small></a>
            <a className="btn quiet small" href={`/tree/${r.id}`}>{r.joined ? 'رحّب به' : 'صفحته'}</a>
          </li>
        ))}</ul>
      )}
    </>
  );
}

/** D-126 «عائلتي»: the family at a glance and everything about the family as a whole, gathered from the «⋯» menu. */
function FamilyPanel({ person, canImport, canSettings, onShare }: { canImport: boolean; canSettings: boolean; person: { id: string; family: string | null; familyId?: string | null; tribe?: { id: string; name: string } | null }; onShare: () => void }) {
  const [f, setF] = useState<FamilyPage | null>(null);
  useEffect(() => { if (person.familyId) getFamily(person.familyId).then(setF, () => setF(null)); }, [person.familyId]);
  const links: [string, string, string][] = [
    ...(person.familyId ? [[`/family/${person.familyId}`, 'صفحة العائلة', 'تاريخها ونبذتها وإحصاؤها'] as [string, string, string], [`/tree/changes?family=${person.familyId}`, 'التعديلات', 'ما تغيّر في شجرة العائلة ومن غيّره'] as [string, string, string]] : []),
    // Owner report 2026-12-13: only who can change the family settings sees them (links nobody else can act on are hidden).
    ...(person.familyId && canSettings ? [[`/family-settings?family=${person.familyId}`, 'إعدادات العائلة', 'كيف تُعتمد التعديلات في الشجرة'] as [string, string, string]] : []),
    ...(canImport && person.familyId ? [['/family-setup', 'تجهيز العائلة', 'ما بقي ليبدأ أقاربك'] as [string, string, string]] : []),
    ['/requests', 'طلباتي', 'تعديلاتك التي تنتظر الموافقة'],
    ['/approvals', 'الموافقات', 'تعديلات تنتظر موافقتك'],
    ['/elders', 'كبار العائلة', 'من تجاوز السبعين'],
    ['/relatives/city', 'أقاربي في مدينة', 'من يسكن مدينتك أو مدينة تزورها'],
    [`/tree/print?root=${person.id}`, 'اطبع الشجرة', 'رسمة أو قائمة، من A4 إلى A0'],
    ['/invite', 'ادعُ أقاربك', 'الأقرب إليك أولًا'],
    ['/tree/family-connections', 'أقاربي عبر العائلات', 'المقرّبون الذين تربطك بهم صلة'],
    ...(!person.familyId ? [['/join?ownFamily=1', 'ابحث عن عائلتك أو ابدأ شجرتها', 'تابع من حسابك الحالي'] as [string, string, string]] : []),
    ...(person.tribe ? [[`/family/${person.tribe.id}`, `قبيلة ${person.tribe.name}`, 'عوائلها في قُربى'] as [string, string, string]] : [['/tribes', 'القبائل', 'روايات الأنساب بمصادرها'] as [string, string, string]]),
    ...(canImport ? [['/import', 'استيراد ملف شجرة', 'GEDCOM'] as [string, string, string]] : []),
  ];
  return (
    <>
      <section className="card flow">
        <p className="lead"><b>{person.family ? `عائلة ${person.family}` : 'عائلتك'}</b>{person.tribe ? ` · قبيلة ${person.tribe.name}` : ''}</p>
        {f && <dl className="readout"><dt>في الشجرة</dt><dd>{AR(f.stats.total)} اسمًا في {AR(f.generations)} أجيال</dd><dt>انضم منهم</dt><dd>{AR(f.stats.registered)}</dd>{f.founder && <><dt>المؤسس</dt><dd>{f.founder.name}</dd></>}</dl>}
        <button type="button" className="btn primary small" onClick={onShare}>شارك شجرة العائلة</button>
      </section>
      <ul className="needs">{links.map(([href, t, sub]) => (
        <li key={href} className="need plain"><a className="t" href={href}><b>{t}</b><small>{sub}</small></a><span aria-hidden="true">←</span></li>
      ))}</ul>
    </>
  );
}

/**
 * #83 «أقاربه»: on a phone the counts come first (one line); each group opens to its names, which open the person.
 * The server supplies the name or «كريمة» according to the person’s privacy setting.
 */
export function KinSection({ personId, his, onGo, canInvite = false, collapsed = false }: { personId: string; his: string; onGo: (id: string, restricted?: true) => void; canInvite?: boolean; collapsed?: boolean }) {
  const [k, setK] = useState<KinOf | null>(null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let current = true;
    setK(null);
    setFailed(false);
    getKin(personId).then(result => { if (current) setK(result); }, () => { if (current) setFailed(true); });
    return () => { current = false; };
  }, [personId, attempt]);
  if (failed) return <><p className="hint" role="alert">تعذّر عرض الأقارب.</p><button type="button" className="btn quiet" onClick={() => setAttempt(n => n + 1)}>أعد المحاولة</button></>;
  if (!k) return <p className="hint" aria-busy="true">لحظة…</p>;
  const groups: [string, ...Array<keyof KinOf>][] = [
    ['الوالدان', 'parents'], ['الأزواج', 'spouses'],
    ['الأبناء والبنات', 'sons', 'daughters'],
    [`إخوت${his} وأخوات${his}`, 'brothers', 'sisters'], ['الأجداد والجدات', 'grandparents'],
    [`أعمام${his} وعمات${his}`, 'paternalUncles', 'paternalAunts'],
    [`أخوال${his} وخالات${his}`, 'maternalUncles', 'maternalAunts'],
    ['الأحفاد', 'grandchildren'], ['أبناء وبنات الإخوة والأخوات', 'niecesNephews'],
    ['أبناء وبنات الأعمام والعمات والأخوال والخالات', 'cousins'],
    ['الأصهار', 'inLaws'], ['القرابة من الرضاع', 'milkRelatives'],
  ];
  const shown = groups.flatMap(([label, ...keys]) => {
    const lists = keys.flatMap(key => k[key] ?? []);
    const list = [...new Map(lists.flatMap(group => group.list).map(node => [node.id, node])).values()];
    const hidden = lists.reduce((sum, group) => sum + group.hidden, 0);
    return list.length + hidden > 0 ? [{ label, list, hidden }] : [];
  });
  if (!shown.length) return <p className="hint">لا يوجد أقارب لعرضهم.</p>;
  return (
    <section className="kin" aria-labelledby={`kin-${personId}`}>
      <p className="gen-lbl" id={`kin-${personId}`}>{`أقارب${his}`}</p>
      <p className="kin-sum">{shown.map(({ label, list, hidden }) => `${label} ${toArabicDigits(list.length + hidden)}`).join(' · ')}</p>
      {shown.map(({ label, list, hidden }) => {
        return (
          <details key={label} className="kin-g" open={canInvite && !collapsed}>
            <summary>{label} <small>({toArabicDigits(list.length + hidden)})</small></summary>
            {list.length > 0 && <ul className="kids">{list.map(x => (
              <li key={x.id}><button type="button" onClick={() => onGo(x.id, x.restricted)}>
                {!x.restricted && <i className={`mk ${x.alive === false ? 'dd' : x.registered ? 'rg' : 'ng'}`} aria-hidden="true" />}
                <span className="nm">{x.name}<small>{[relativeLabel(x.title, his), x.half && (x.gender === 'm' ? `أخ ${x.half}` : `أخت ${x.half}`),
                  // #260 REC-12 (UX34, F5-03): on «أقاربي» each living relative says whether he joined.
                  canInvite && !x.restricted && !x.veiled && x.alive !== false && (x.registered ? (x.gender === 'f' ? 'انضمت' : 'انضم') : 'لم ينضم بعد')].filter(Boolean).join(' · ')}</small></span>
                <span className="go" aria-hidden="true">←</span>
              </button>
              {canInvite && !x.restricted && !x.veiled && !x.linked && !x.registered && x.alive !== false && <InviteButton personId={x.id} label={x.gender === 'f' ? 'ادعُها' : 'ادعُه'} />}</li>
            ))}</ul>}
            {hidden > 0 && <p className="hidden-n">و{toArabicDigits(hidden)} مخفيات</p>}
          </details>
        );
      })}
    </section>
  );
}

