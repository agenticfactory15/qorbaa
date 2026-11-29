import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { toArabicDigits as AR } from '@qurba/calendar';
import { ApiError } from '../auth/api';
import { createPost } from '../feed/api';
import { LogoMark } from '../Logo';
import {
  congratulate, flushRounds, getAbilities, getChallenge, getChampions, getGuest, getIncomplete, getRelatives, getSummary, guestInvite, guestRound,
  markIncomplete, newClientId, queueRound, saveSettings, sendChallenge, startChallenge, startGuestChallenge, submitRound,
  type Abilities, type Achievement, type AbilityChamp, type AbilityStat, type Branch, type BranchCompare, type Audience, type ChallengeItem, type ChallengeView, type Champ, type Champions, type GuestView, type Relative, type RoundAnswer, type SentChallenge, type Settings, type Summary,
} from './api';
import { ABILITY_NAME, Abort, END, GAMES, GAME_IDS, MODE_NAME, RUN, gameArt, makeApi, setPaused, type Ability, type Ctl, type GameId, type RoundResult } from './engines';
import '../styles/games.css';
import { markSeen, TopTabs, unseen, useHashTab } from '../frame/TopTabs';
import { play, setSound, soundOn, unlockSound } from './sound';
import { askPush } from '../notifications/push';
import { RelativeTime } from '../frame/RelativeTime';
import { WriteTo } from '../messages/WriteTo';

// Qurba Games R1 screens (docs/ux/GAMES-R1.md §4, D-113 to D-117). Navigation is by plain links, like the rest of the app.

const ABILITIES: Ability[] = ['memory', 'attention', 'reasoning'];
const AUD_LABEL: Record<Audience, string> = { verified: 'أقاربي الموثقون', close: 'أقاربي المقرّبون', mahrams_women: 'المحارم والنساء', self: 'أنا فقط' };
const isGame = (g: string | undefined): g is GameId => !!g && (GAME_IDS as string[]).includes(g);
const reducedMotion = () => typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
const wa = (text: string) => `https://wa.me/?text=${encodeURIComponent(text)}`;

function Art({ game }: { game: GameId }) { return <span className="gm-art" dangerouslySetInnerHTML={{ __html: gameArt(game) }} />; }
function AbilityDot({ a }: { a: Ability | 'all' }) { return <span className={`gm-dot ab-${a}`} aria-hidden="true" />; }

/** The three rings of the brand mark, filled by the three abilities (inner memory, middle attention, outer reasoning). */
export function Rings({ abilities, size = 120 }: { abilities: AbilityStat[]; size?: number }) {
  const thick = Math.round(size / 13), c = size / 2, gap = thick + 6;
  const label = ABILITIES.map(a => `${ABILITY_NAME[a]} ${abilities.find(x => x.ability === a)?.index != null ? AR(abilities.find(x => x.ability === a)!.index!) : 'لم تُحسب بعد'}`).join('، ');
  return (
    <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} role="img" aria-label={`قدراتك: ${label}`} className="gm-rings">
      {(['reasoning', 'attention', 'memory'] as Ability[]).map((a, i) => {
        const r = c - thick / 2 - 2 - i * gap, L = 2 * Math.PI * r, v = abilities.find(x => x.ability === a)?.index;
        return <g key={a}><circle className="ring-bg" cx={c} cy={c} r={r} strokeWidth={thick} />{v != null && <circle className={`ring-v ab-${a}`} cx={c} cy={c} r={r} strokeWidth={thick} strokeDasharray={`${(L * v) / 1000} ${L}`} transform={`rotate(-90 ${c} ${c})`} />}</g>;
      })}
      <circle className="ring-dot" cx={c} cy={c} r={thick * 0.55} />
    </svg>
  );
}

function Bars({ values, label }: { values: number[]; label: string }) {
  return <div className="gm-bars" role="img" aria-label={label}>{values.map((v, i) => <i key={i} className={i === values.length - 1 ? 'now' : ''} style={{ height: `${Math.max(6, v / 10)}%` }} />)}</div>;
}

function Offline() {
  const [off, setOff] = useState(typeof navigator !== 'undefined' && navigator.onLine === false);
  useEffect(() => { const on = () => setOff(false), offH = () => setOff(true); addEventListener('online', on); addEventListener('offline', offH); return () => { removeEventListener('online', on); removeEventListener('offline', offH); }; }, []);
  return off ? <p className="gm-banner off" role="status"><b>غير متصل.</b> يمكنك اللعب، وتُحفظ نتيجتك على هذا الجهاز وتُرسل حين يعود الاتصال. التحديات والأبطال تحتاج اتصالًا.</p> : null;
}

// D-121: every person or family named in the games opens: a relative's card in the tree, one's own family page, or
// another family's entry in the references. A name alone does not say who someone is.
const RESPECT: Record<string, string> = { 'أبوك': 'والدك', 'أمك': 'والدتك' };
export const whoLabel = (p: { title: string; name: string }) => (p.title === 'أنت' ? 'أنت' : `${RESPECT[p.title] ?? p.title} ${p.name}`);
export function Who({ p, bold = true }: { p: { personId: string; title: string; name: string }; bold?: boolean }) {
  if (p.title === 'أنت') return bold ? <b>أنت</b> : <>أنت</>;
  const l = <a className="gm-who" href={`/tree/${p.personId}`}>{whoLabel(p)}</a>;
  return bold ? <b>{l}</b> : l;
}

function ChallengeRow({ c }: { c: ChallengeItem }) {
  const g = GAMES[c.game];
  const sub = c.state === 'waiting_me' ? `تحدّاك · نتيجته ${AR(c.theirScore ?? 0)}` : c.state === 'waiting_them' ? `أرسلته · نتيجتك ${AR(c.myScore ?? 0)} · ${c.viaWhatsApp ? 'عبر واتساب' : 'بانتظاره'}` : c.state === 'expired' ? 'انتهت مدته (٧ أيام)' : `أنت ${AR(c.myScore ?? 0)} · ${c.other.name} ${AR(c.theirScore ?? 0)}`;
  return (
    <li><div className="gm-row plain">
      <span className="gm-avatar" aria-hidden="true">{c.other.name.slice(0, 1)}</span>
      <span className="grow"><span><Who p={c.other} /> · {g.name}</span><small>{sub}</small>{c.createdAt && <small><RelativeTime at={c.createdAt} /></small>}</span>
      <a className={`gm-btn small ${c.state === 'waiting_me' ? 'primary' : 'quiet'}`} href={`/games/challenge/${c.id}`}>{c.state === 'waiting_me' ? 'العب' : c.state === 'done' ? 'النتيجة' : c.state === 'expired' ? 'انتهى' : 'بانتظاره'}</a>
    </div></li>
  );
}

// ───────────── Hub ─────────────
const SUMMARY_WAIT_MS = 8000;
const CHAMPIONS_UNAVAILABLE = 'تعذّر عرض ترتيب الأبطال الآن.';

function GamesCatalog() {
  return <div className="gm-games">{GAME_IDS.map(g => (
    <a key={g} className="gm-card game" href={`/games/${g}`}><Art game={g} /><b>{GAMES[g].name}</b></a>
  ))}</div>;
}

export function GamesHub() {
  const [s, setS] = useState<Summary | null>(null);
  const [err, setErr] = useState<'slow' | 'signed_out' | 'offline' | 'error' | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [champ, setChamp] = useState<Champions | null>(null);
  const [champUnavailable, setChampUnavailable] = useState(false);
  const [inc, setInc] = useState<GameId | null>(getIncomplete());
  const [tab, setTab] = useHashTab(['play', 'challenges', 'champions', 'me']);
  useEffect(() => {
    if (tab === 'challenges' && s) markSeen('g-ch', s.challenges.filter(c => c.state === 'waiting_me').map(c => c.id));
    if (tab === 'champions' && champ?.perAbility) markSeen('g-champs', [[champ.month.start, ...champ.perAbility.map(a => { const t = a.month.top; return t && !('hidden' in t) ? t.personId : '-'; })].join(':')]);
  }, [tab, s, champ]);
  useEffect(() => {
    let active = true;
    const timer = setTimeout(() => { if (active) setErr('slow'); }, SUMMARY_WAIT_MS);

    async function load() {
      try {
        const summary = await getSummary();
        if (!active) return;
        setS(summary);
        setErr(null);
      } catch (error) {
        if (active) {
          const status = error instanceof ApiError ? error.status : null;
          setErr(status === 401 ? 'signed_out' : status === 0 ? 'offline' : 'error');
        }
        return;
      } finally {
        clearTimeout(timer);
      }

      setChampUnavailable(false);
      void getChampions().then(
        data => { if (active) setChamp(data); },
        () => { if (active) { setChamp(null); setChampUnavailable(true); } },
      );
      void flushRounds().then(async count => {
        if (!active || !count) return;
        const summary = await getSummary();
        if (active) setS(summary);
      }).catch(() => undefined);
    }

    void load();
    return () => { active = false; clearTimeout(timer); };
  }, [attempt]);
  if (err === 'signed_out') return <main className="gm-page"><h1 className="gm-h1">ألعاب قُربى</h1><p>سجّل دخولك لتلعب مع أقاربك.</p><a className="gm-btn primary" href="/sign-in">تسجيل الدخول</a></main>;
  if (!s) return (
    <main className="gm-page">
      <h1 className="gm-h1">ألعاب قُربى</h1>
      <Offline />
      {err ? (
        <p className="gm-muted" role="alert">{err === 'slow' ? 'تأخر تحميل نتائجك. يمكنك بدء اللعب الآن.' : err === 'offline' ? 'لا يوجد اتصال الآن.' : 'تعذّر التحميل.'}</p>
      ) : <p className="gm-muted" role="status">جارٍ تحميل نتائجك…</p>}
      <GamesCatalog />
      {err && <button type="button" className="gm-btn quiet" onClick={() => { setErr(null); setAttempt(n => n + 1); }}>حاول مجددًا</button>}
    </main>
  );
  const waiting = s.challenges.filter(c => c.state === 'waiting_me');
  const next = s.workout.find(w => !w.done);
  // D-126: «العب · التحديات · الأبطال · قدراتي». A count on «التحديات» (challenges waiting for me) and on «الأبطال»
  // (when this month's champions changed since I last looked).
  const champKey = champ?.perAbility ? [champ.month.start, ...champ.perAbility.map(a => { const t = a.month.top; return t && !('hidden' in t) ? t.personId : '-'; })].join(':') : null;
  return (
    <>
      <TopTabs label="الألعاب" current={tab} onChange={setTab} items={[
        { key: 'play', label: 'العب' },
        { key: 'challenges', label: 'التحديات', count: unseen('g-ch', waiting.map(c => c.id)) },
        { key: 'champions', label: 'الأبطال', count: champKey ? unseen('g-champs', [champKey]) : 0 },
        { key: 'me', label: 'قدراتي' },
      ]} />
      <main className="gm-page" id={`panel-${tab}`}>
        <Offline />
        {tab === 'play' && <>
          {/* Owner (2026-11-17 14:53): the champions are what draw people to play, so a slice of them opens the page. */}
          <ChampStrip champ={champ} unavailable={champUnavailable} onMore={() => setTab('champions')} />
          {/* Owner's note 10: why these games, in one line; the full answer at the end of the page. */}
          <p className="gm-purpose">دقائق تنشّط ذاكرتك وتركيزك، وتقرّبك من أقاربك في منافسة ودّية. <a href="#gm-why">لماذا هذه الألعاب؟</a></p>
          {inc && <section className="gm-card gold" role="status"><h2>لم تكتمل جولتك في «{GAMES[inc].name}»</h2><p className="gm-muted">خرجت قبل النهاية، فلم تُحسب.</p><div className="gm-btns"><a className="gm-btn primary small" href={`/games/${inc}/play?mode=play`} onClick={() => markIncomplete(null)}>العب من جديد</a><button type="button" className="gm-btn quiet small" onClick={() => { markIncomplete(null); setInc(null); }}>تجاهل</button></div></section>}
          {s.firstVisit && <section className="gm-card soft"><span className="gm-eyebrow">أهلًا بك</span><h2>كيف تعمل ألعاب قُربى</h2><ol className="gm-steps"><li>العب وحدك أي لعبة، في أي وقت.</li><li>تُحسب قدراتك (الذاكرة، التركيز، الاستدلال) بعد ثلاث جولات في كل قدرة.</li><li>تحدَّ قريبًا بالجولة نفسها، ويلعبها هو متى شاء.</li></ol>
            {/* #71 E12: the baseline is the first three rounds of the workout, one per ability, said plainly as a first estimate. */}
            <p className="gm-banner">تقديرك الأولي: العب «تمرين اليوم» مرة (ثلاث ألعاب، نحو ٥ دقائق). التقدير الأولي تقريبي، ويصبح أدق كلما لعبت.</p>
            <a className="gm-btn primary" href={`/games/${s.workout[0]?.game ?? 'matrix'}`}>ابدأ التقدير الأولي</a></section>}
      <section className="gm-card">
        <h2>تمرين اليوم</h2>
        <p className="gm-muted">ثلاث ألعاب، نحو ٥ دقائق، واحدة لكل قدرة. متى شئت، بلا عدّاد أيام.{s.weakest ? ` يبدأ بـ«${ABILITY_NAME[s.weakest]}» لأنها أقل قدراتك الآن، وفي كل قدرة اللعبة التي لم تلعبها منذ مدة.` : ''}</p>
        <div className="gm-workout">{s.workout.map(w => <a key={w.game} href={`/games/${w.game}`} className={`gm-w ${w.done ? 'done' : w.game === next?.game ? 'next' : ''}`}><Art game={w.game} /><span>{GAMES[w.game].name}</span><small>{w.done ? 'تمّت' : w.game === next?.game ? 'التالية' : ''}</small></a>)}</div>
        {next ? <a className="gm-btn primary" href={`/games/${next.game}`}>{s.workout.some(w => w.done) ? 'تابع التمرين' : 'ابدأ التمرين'}</a> : <p className="gm-lead">أنهيت تمرين اليوم. أحسنت.</p>}
      </section>
          <h2 className="gm-abhead">كل الألعاب</h2>
      {ABILITIES.map(a => (
        <section key={a} aria-label={ABILITY_NAME[a]}>
          <h2 className="gm-abhead"><AbilityDot a={a} />{ABILITY_NAME[a]}</h2>
          <div className="gm-games">{GAME_IDS.filter(g => GAMES[g].ability === a).map(g => { const st = s.games.find(x => x.game === g); return <a key={g} className="gm-card game" href={`/games/${g}`}><Art game={g} /><b>{GAMES[g].name}</b><small>{st?.best != null ? `أفضل نتيجة: ${AR(st.best)}` : 'لم تلعبها بعد'}</small></a>; })}</div>
        </section>
      ))}
          <Why />
        </>}
        {tab === 'challenges' && <>
          {waiting.length > 0 && <ul className="needs">{waiting.map(c => (
            <li key={c.id} className="need" data-k="game">
              <span className="t">
                <span className="kind">ينتظرك</span>
                <b><Who p={c.other} bold={false} /> تحدّاك في «{GAMES[c.game].name}»</b>
                <small>نتيجته {AR(c.theirScore ?? 0)}</small>
                {c.createdAt && <small><RelativeTime at={c.createdAt} /></small>}
              </span>
              <a className="btn small primary" href={`/games/challenge/${c.id}`}>العب</a>
            </li>
          ))}</ul>}
          <a className="gm-btn primary" href="/games/challenge">تحدَّ قريبًا</a>
          <section className="gm-card">
            <h2>تحدياتك</h2>
            {s.challenges.filter(c => c.state !== 'waiting_me').length ? <ul className="gm-list">{s.challenges.filter(c => c.state !== 'waiting_me').slice(0, 20).map(c => <ChallengeRow key={c.id} c={c} />)}</ul> : <p className="gm-muted">لا تحديات بعد. العب جولة ثم تحدَّ بها جدك أو ابن عمك.</p>}
          </section>
        </>}
        {tab === 'champions' && (champUnavailable
          ? <p className="gm-muted" role="status">{CHAMPIONS_UNAVAILABLE}</p>
          : <ChampionsPanel champ={champ} />)}
        {tab === 'me' && <>
      <section className="gm-card">
        <div className="gm-headrow"><h2>قدراتي</h2><a className="gm-btn quiet small" href="/games/abilities">التفاصيل</a></div>
        <div className="gm-ringsrow"><Rings abilities={s.abilities} size={108} /><div className="gm-legend">{ABILITIES.map(a => { const x = s.abilities.find(y => y.ability === a)!; return <div key={a} className="gm-l"><AbilityDot a={a} />{ABILITY_NAME[a]}<span className="v">{x.index == null ? <small>بعد {AR(x.roundsNeeded)} {x.roundsNeeded === 1 ? 'جولة' : 'جولات'}</small> : AR(x.index)}</span></div>; })}</div></div>
      </section>
          <MasteryCard s={s} />
          <AchievementsCard list={s.achievements ?? []} />
          <p className="gm-banner">يرى نتائجك: <b>{AUD_LABEL[s.settings.resultsAudience]}</b>. <a href="/games/privacy">خصوصية نتائجي</a></p>
        </>}
      </main>
    </>
  );
}

/** #71 D11: the level in each game (after three rounds), with the next level and the index it needs. */
function MasteryCard({ s }: { s: Summary }) {
  return (
    <section className="gm-card" aria-labelledby="ms-h">
      <h2 id="ms-h">مستواك في كل لعبة</h2>
      <ul className="gm-list">{GAME_IDS.map(g => { const m = s.mastery?.[g] ?? null, st = s.games.find(x => x.game === g);
        return <li key={g}><a className="gm-row" href={`/games/${g}`}><Art game={g} /><span className="grow"><b>{GAMES[g].name}</b><small>{m ? (m.next ? `${m.name} · ${m.next.name} من مؤشر ${AR(m.next.at)}` : `${m.name} · أعلى مستوى`) : `يظهر بعد ثلاث جولات (لعبت ${AR(st?.rounds ?? 0)})`}</small></span>{m && <span className="gm-chip">{m.name}</span>}</a></li>; })}</ul>
    </section>
  );
}

/** #71 D11: achievements for what was done, never for days in a row (D-077: no streaks). */
function AchievementsCard({ list }: { list: Achievement[] }) {
  if (!list.length) return null;
  const done = list.filter(a => a.done).length;
  return (
    <section className="gm-card" aria-labelledby="ac-h">
      <h2 id="ac-h">إنجازاتك <small className="gm-muted">{AR(done)} من {AR(list.length)}</small></h2>
      <ul className="gm-ach">{list.map(a => <li key={a.key} className={a.done ? 'done' : ''}><b>{a.done ? '🏅' : '○'} {a.name}</b><small>{a.hint}</small></li>)}</ul>
    </section>
  );
}

// ───────────── Intro ─────────────
export function GameIntro({ game }: { game: string }) {
  const [played, setPlayed] = useState<boolean | null>(null);
  useEffect(() => { getSummary().then(s => setPlayed((s.games.find(g => g.game === game)?.rounds ?? 0) > 0), () => setPlayed(false)); }, [game]);
  if (!isGame(game)) return <main className="gm-page"><p>لعبة غير معروفة.</p><a className="gm-btn quiet" href="/games">الألعاب</a></main>;
  const G = GAMES[game];
  return (
    <main className="gm-page">
      <a className="gm-back" href="/games">الألعاب</a>
      <section className="gm-card center"><Art game={game} /><h1 className="gm-h1">{G.name}</h1><span className="gm-chip"><AbilityDot a={G.ability} />{ABILITY_NAME[G.ability]} · {G.len}</span><p className="gm-lead">{G.goal}</p></section>
      <section className="gm-card"><h2>الجولة</h2><p><b>{MODE_NAME[G.mode]}</b>: {G.rule}</p></section>
      <section className="gm-card"><h2>كيف تلعب</h2><ol className="gm-steps">{G.steps.map(x => <li key={x}>{x}</li>)}</ol><p className="gm-muted">مدة الجولة {G.len}، تبدأ بعد العد التنازلي وتشمل وقت ظهور الأشكال. تنتهي قبلها إن أكملت المحاولات{G.mode === 'survival' ? ' أو نفدت محاولتاك' : ''}. يتوقف الوقت إذا أوقفت اللعبة، والتدريب بلا وقت.</p></section>
      <div className="gm-btns">
        <a className={`gm-btn ${played ? 'quiet' : 'primary'}`} href={`/games/${game}/play?mode=tutorial`}>{played ? 'تدرّب مرة' : 'تدرّب أولًا (لا تُحسب)'}</a>
        <a className={`gm-btn ${played ? 'primary' : 'quiet'}`} href={`/games/${game}/play?mode=play`}>{played ? 'ابدأ' : 'ابدأ دون تدريب'}</a>
      </div>
    </main>
  );
}

// ───────────── Play (all modes) ─────────────
type Mode = 'tutorial' | 'play' | 'challenge' | 'to' | 'guest';
interface PlayProps { game: string; mode: Mode; seed?: number; challengeId?: string; to?: string; guestToken?: string; onDone?: (r: RoundResult) => void; onTutorialEnd?: (again: boolean) => void }

export function GamePlay({ game, mode, seed: seedIn, challengeId, to, guestToken, onDone, onTutorialEnd }: PlayProps) {
  const arena = useRef<HTMLDivElement>(null);
  const ctl = useRef<Ctl>({ paused: false, aborted: false, cleanups: [] });
  const [phase, setPhase] = useState<'count' | 'run' | 'tutorialDone' | 'saving' | 'result' | 'offline'>(mode === 'tutorial' ? 'run' : 'count');
  const [count, setCount] = useState(3);
  const [prog, setProg] = useState({ w: 0, label: '' });
  const [fb, setFb] = useState<{ ok: boolean; text: string } | null>(null);
  const [live, setLive] = useState('');
  const [paused, setPausedState] = useState(false);
  const [confirm, setConfirm] = useState<'restart' | 'quit' | null>(null);
  const [lives, setLives] = useState<{ left: number; total: number } | null>(null);
  const [level, setLevel] = useState<number | null>(null);
  // #80: the round's total time left, beside the progress through its trials.
  const [time, setTime] = useState<{ left: number; total: number } | null>(null);
  const [sound, setSoundState] = useState(soundOn());
  const [startErr, setStartErr] = useState<string | null>(null);
  const [run, setRun] = useState(0); // a restart starts the same game again from its countdown
  // #71 B5: pausing stops the round's clock, the countdown, the stimuli and the answers.
  const pause = (on: boolean) => { setPaused(ctl.current, on); setPausedState(on); if (!on) setConfirm(null); };
  // #71 B6: a challenge is played once; it is registered when it starts, so it cannot be restarted after seeing it.
  const [challengeReady, setChallengeReady] = useState(mode !== 'challenge' && mode !== 'guest');
  useEffect(() => {
    if (challengeReady) return;
    (guestToken ? startGuestChallenge(guestToken) : challengeId ? startChallenge(challengeId) : Promise.resolve({ ok: true })).then(() => setChallengeReady(true),
      e => setStartErr(e instanceof ApiError && e.code === 'challenge_outdated' ? 'لُعب هذا التحدي قبل ضبط أوقات الألعاب، فلا يُقارن بجولة جديدة. أرسل لقريبك تحديًا جديدًا.' : e instanceof ApiError && e.code === 'challenge_started' ? 'بدأت هذا التحدي من قبل ولم تكمله، فلا يُلعب مرة أخرى: التحدي جولة واحدة لكل منكما.' : e instanceof ApiError && e.code === 'challenge_played' ? 'لُعب هذا التحدي من قبل.' : 'تعذّر بدء التحدي. تحقق من الاتصال.'));
  }, []);
  // #71 C7: sound starts after the member's own tap, as browsers require.
  useEffect(() => { const on = () => unlockSound(); addEventListener('pointerdown', on, { once: true }); addEventListener('keydown', on, { once: true }); return () => { removeEventListener('pointerdown', on); removeEventListener('keydown', on); }; }, []);
  // The phone locked, another app opened, the tab hidden: the round pauses itself (fair to both relatives of a challenge).
  useEffect(() => {
    const away = () => { if (document.hidden && (phase === 'run' || phase === 'count') && !ctl.current.paused) pause(true); };
    document.addEventListener('visibilitychange', away); addEventListener('blur', away);
    return () => { document.removeEventListener('visibilitychange', away); removeEventListener('blur', away); };
  }, [phase]);
  const [result, setResult] = useState<{ local: RoundResult; answer: RoundAnswer | null; clientId: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const seed = useMemo(() => seedIn ?? Math.floor(Math.random() * 2 ** 31), [seedIn]);
  const g = isGame(game) ? game : null;

  useEffect(() => {
    if (phase !== 'count' || paused || !challengeReady) return;
    if (count <= 0) { setPhase('run'); return; }
    setLive(AR(count));
    const t = setTimeout(() => setCount(c => (reducedMotion() ? 0 : c - 1)), reducedMotion() ? 900 : 650);
    return () => clearTimeout(t);
  }, [phase, count, paused, challengeReady]);

  useEffect(() => {
    if (phase !== 'run' || !g || !arena.current) return;
    const c = ctl.current; c.aborted = false; c.paused = false; c.cleanups = []; c.pausedAt = undefined; c.pausedTotal = 0;
    const G0 = GAMES[g]; setTime(null);
    arena.current.innerHTML = '';
    const hud = {
      progress: (i: number, n: number) => setProg({ w: (100 * i) / n, label: `${AR(Math.min(i + 1, n))}/${AR(n)}` }),
      timer: (left: number, total: number) => setTime({ left, total }),
      feedback: (ok: boolean, text?: string) => { const t = text ?? (ok ? 'صحيح' : 'ليس هذا'); setFb({ ok, text: t }); setLive(t); play(ok ? 'right' : 'wrong'); setTimeout(() => setFb(null), 700); },
      announce: (t: string) => setLive(t),
      lives: (left: number, total: number) => setLives({ left, total }),
      level: (n: number) => setLevel(n),
      cue: (k: 'tick' | 'level' | 'end') => play(k),
    };
    const api = makeApi(arena.current, hud, c, mode === 'tutorial', seed, reducedMotion(), G0.seconds);
    if (mode === 'tutorial') api.coach('<b>تدريب:</b> جولات قصيرة وسهلة، ولا تُحسب.');
    let alive = true;
    RUN[g](api, c).then(async r => {
      if (!alive) return;
      play('end');
      if (mode === 'tutorial') { setResult({ local: r, answer: null, clientId: '' }); setPhase('tutorialDone'); return; }
      markIncomplete(null);
      if (onDone) { onDone(r); return; }
      const clientId = newClientId();
      setResult({ local: r, answer: null, clientId }); setPhase('saving');
      const body = { game: g, score: r.score, seed, detail: r.detail, clientId, ...(challengeId ? { challengeId } : {}) };
      try { const a = await submitRound(body); setResult({ local: r, answer: a, clientId }); setPhase('result'); }
      catch (e) {
        if (e instanceof ApiError && e.status === 0) { queueRound(body); setPhase('offline'); }
        else { setError(e instanceof ApiError ? e.code : 'error'); setPhase('offline'); }
      }
    }, e => { if (!(e instanceof Abort)) setError('error'); });
    return () => { alive = false; c.aborted = true; c.cleanups.forEach(f => f()); };
  }, [phase === 'run', g, seed, run]);

  if (!g) return <main className="gm-page"><p>لعبة غير معروفة.</p><a className="gm-btn quiet" href="/games">الألعاب</a></main>;
  const G = GAMES[g];
  const restart = () => { ctl.current.aborted = true; ctl.current.cleanups.forEach(f => f()); pause(false); setLives(null); setLevel(null); setProg({ w: 0, label: '' }); setCount(3); setPhase(mode === 'tutorial' ? 'run' : 'count'); setRun(x => x + 1); };
  const quit = () => { ctl.current.aborted = true; ctl.current.cleanups.forEach(f => f()); if (mode !== 'tutorial' && mode !== 'guest') markIncomplete(g); if (guestToken && onTutorialEnd) { onTutorialEnd(false); return; } location.assign(mode === 'guest' && guestToken ? `/g/${guestToken}` : mode === 'tutorial' ? `/games/${g}` : '/games'); };

  if (phase === 'result' && result?.answer) return <Results r={result.answer} local={result.local} to={to} />;
  if (phase === 'offline' && result) return (
    <main className="gm-page"><section className="gm-card center"><span className="gm-big">{AR(result.local.score)}</span><b>نقطة في «{G.name}»</b><p className="gm-muted">{result.local.line}</p></section>
      <p className="gm-banner off" role="status">{error ? (error === 'challenge_played' ? 'لُعب هذا التحدي من قبل.' : error === 'challenge_expired' ? 'انتهت مدة هذا التحدي.' : error === 'app_outdated' ? 'حُدّثت الألعاب. أعد تحميل الصفحة ثم العب من جديد.' : 'تعذّر حفظ النتيجة.') : 'لا يوجد اتصال: حُفظت نتيجتك على هذا الجهاز، وتُرسل حين يعود الاتصال.'}</p>
      <a className="gm-btn soft" href="/games">العودة إلى الألعاب</a></main>
  );
  return (
    <div className="gm-play">
      <div className="gm-hud">
        <button type="button" className="gm-icon" aria-label="إيقاف مؤقت" onClick={() => pause(true)}>⏸</button>
        <div className="t"><b>{G.name}{mode === 'tutorial' ? ' · تدريب' : mode === 'challenge' || mode === 'guest' ? ' · تحدٍّ' : ''}</b><div className={`gm-prog ${time ? 'time' : ''}${time && time.left <= 10 ? ' low' : ''}`} aria-hidden="true"><i style={{ width: `${time ? (100 * time.left) / time.total : prog.w}%` }} /></div></div>
        <span className="gm-count" role="timer" aria-label={time ? `بقي ${AR(Math.ceil(time.left))} ثانية` : undefined}>{time ? `${AR(Math.ceil(time.left))} ث` : prog.label}</span>
        <button type="button" className="gm-icon" aria-pressed={sound} aria-label={sound ? 'الصوت يعمل، اضغط لكتمه' : 'الصوت مكتوم، اضغط لتشغيله'} onClick={() => { setSound(!sound); setSoundState(!sound); if (!sound) unlockSound(); }}>{sound ? '🔊' : '🔇'}</button>
      </div>
      {/* #71 A1: the mode in the bar: lives left, the level reached. */}
      {(lives || level || (time && prog.label)) && <div className="gm-sub" aria-live="off">
        {time && prog.label && <span>{prog.label}</span>}
        {lives && <span className="gm-lives-hud" aria-label={`بقيت ${AR(lives.left)} من ${AR(lives.total)} محاولات`}>{Array.from({ length: lives.total }, (_, i) => <i key={i} className={i < lives.left ? '' : 'lost'} />)}</span>}
        {level && <span>المستوى {AR(level)}</span>}
        <span className="gm-muted">{MODE_NAME[G.mode]}</span>
      </div>}
      <div className="gm-arena">
        {fb && <p className={`gm-fb ${fb.ok ? 'ok' : 'no'}`} aria-hidden="true">{fb.ok ? '✓ ' : '✗ '}{fb.text}</p>}
        <div ref={arena} className="gm-arena-in" />
        {phase === 'count' && !startErr && <div className="gm-overlay"><span className="gm-countdown">{!challengeReady ? '…' : reducedMotion() ? 'استعد' : AR(Math.max(count, 1))}</span></div>}
        {startErr && <div className="gm-overlay"><section className="gm-card center"><p role="alert">{startErr}</p><a className="gm-btn quiet" href="/games#challenges">التحديات</a></section></div>}
        {phase === 'saving' && <div className="gm-overlay"><span className="gm-muted">نحفظ نتيجتك…</span></div>}
        {phase === 'tutorialDone' && <div className="gm-overlay"><section className="gm-card center"><h2>أنهيت التدريب</h2><p className="gm-lead">{result?.local.tutorialNote ?? 'فهمت الفكرة. الجولة الحقيقية أطول وتصعب تدريجيًا.'}</p>{onTutorialEnd ? <><button type="button" className="gm-btn primary" onClick={() => onTutorialEnd(false)}>العب التحدي الآن</button><button type="button" className="gm-btn quiet" onClick={() => onTutorialEnd(true)}>تدرّب مرة أخرى</button></>
          : <><a className="gm-btn primary" href={`/games/${g}/play?mode=play`}>ابدأ الجولة</a><a className="gm-btn quiet" href={`/games/${g}/play?mode=tutorial`}>تدرّب مرة أخرى</a></>}</section></div>}
        {error && phase === 'run' && <p className="gm-banner off" role="alert">حدث خطأ. <a href="/games">العودة</a></p>}
      </div>
      <p className="sr" aria-live="polite">{live}</p>
      {paused && <><div className="gm-scrim" /><div className="gm-sheet" role="dialog" aria-modal="true" aria-labelledby="pauseT">
        <h2 id="pauseT">توقفت اللعبة</h2>
        {/* #71 B4: resume, start again, end without counting, the sound; restarting and ending ask first. */}
        {confirm ? <>
          <p>{confirm === 'restart' ? 'تبدأ الجولة من أولها، ولا تُحسب هذه.' : mode === 'tutorial' ? 'ينتهي التدريب.' : mode === 'challenge' || mode === 'guest' ? 'إن أنهيت الآن فلن يُلعب هذا التحدي مرة أخرى، ولن تُحسب نتيجتك.' : 'إن أنهيت الآن فلن تُحسب هذه الجولة.'}</p>
          <button type="button" className="gm-btn primary" autoFocus onClick={confirm === 'restart' ? restart : quit}>{confirm === 'restart' ? 'نعم، من البداية' : 'نعم، أنهِها'}</button>
          <button type="button" className="gm-btn quiet" onClick={() => setConfirm(null)}>تراجع</button>
        </> : <>
          <p className="gm-muted">{mode === 'tutorial' ? 'هذا تدريب ولا يُحسب.' : 'الوقت متوقف. تكمل من حيث توقفت.'}</p>
          <button type="button" className="gm-btn primary" autoFocus onClick={() => pause(false)}>متابعة</button>
          {mode !== 'challenge' && mode !== 'guest' && <button type="button" className="gm-btn quiet" onClick={() => setConfirm('restart')}>ابدأ من جديد</button>}
          <button type="button" className="gm-btn quiet" onClick={() => setConfirm('quit')}>{mode === 'tutorial' ? 'أنهِ التدريب' : 'أنهِ دون احتساب'}</button>
          <label className="gm-switch"><input type="checkbox" role="switch" checked={sound} onChange={e => { setSound(e.target.checked); setSoundState(e.target.checked); if (e.target.checked) unlockSound(); }} /> المؤثرات الصوتية</label>
        </>}
      </div></>}
    </div>
  );
}

function OptIn({ onDone }: { onDone: () => void }) {
  const set = (v: boolean) => { void saveSettings({ championsOptIn: v }).finally(onDone); };
  return <section className="gm-card soft"><h2>هل يظهر اسمك في «أبطال العائلة»؟</h2><p className="gm-muted">إن وافقت يرى أقاربك الذين تسمح لهم أفضل نتائجك هذا الشهر. يمكنك التغيير من «خصوصية نتائجي».</p><div className="gm-btns"><button type="button" className="gm-btn primary small" onClick={() => set(true)}>نعم، أظهر اسمي</button><button type="button" className="gm-btn quiet small" onClick={() => set(false)}>لا الآن</button></div></section>;
}

/**
 * #71 D9: the round's numbers, each for what it is: accuracy (right ÷ answered), the share of the round's maximum (only
 * where it is fixed), the index 0–1000 (a rank among rounds, never «a percentage of the maximum») and, once the game has
 * a reliable sample, the same rank in words.
 */
export function MeasureCard({ r }: { r: RoundAnswer }) {
  const m = r.measure;
  return (
    <section className="gm-card" aria-labelledby="m-h">
      <h2 id="m-h">أرقام الجولة</h2>
      <dl className="gm-measure">
        {m?.accuracy && <><dt>الدقة</dt><dd>{AR(m.accuracy.correct)} صحيحة من {AR(m.accuracy.total)} <small>({AR(Math.round(100 * m.accuracy.correct / m.accuracy.total))}٪)</small></dd></>}
        {m?.maxShare != null && <><dt>من أعلى نتيجة ممكنة</dt><dd>{AR(m.maxShare)}٪ <small>لهذه اللعبة أعلى نتيجة ثابتة</small></dd></>}
        <dt>المؤشر</dt><dd>{AR(m?.index ?? r.scoreIndex)} من ١٠٠٠ <small>ترتيب جولتك بين جولات هذه اللعبة، وليس نسبة من النقاط</small></dd>
        {m?.percentile != null ? <><dt>بين اللاعبين</dt><dd>أفضل من نحو {AR(m.percentile)}٪ من جولات هذه اللعبة</dd></>
          : <><dt>بين اللاعبين</dt><dd><small>تقدير أولي: يقارَن بجميع اللاعبين حين تكثر جولات هذه اللعبة في قُربى.</small></dd></>}
      </dl>
    </section>
  );
}

/** #71 D10–D11: against my own best, the direction of my last rounds, the level of mastery and what was earned. */
export function ProgressCard({ r }: { r: RoundAnswer }) {
  const prev = r.previousBest ?? null;
  const up = r.mastery && r.masteryBefore && r.mastery.level > r.masteryBefore.level;
  useEffect(() => { if (r.newBest || up || r.newAchievements?.length) play('best'); }, []);
  return (
    <section className="gm-card" aria-labelledby="p-h">
      <h2 id="p-h">تقدّمك في «{GAMES[r.game].name}»</h2>
      {r.firstRound || prev === null ? <p className="gm-muted">هذه أول جولة لك فيها: هي نقطة البداية التي تقارن بها جولاتك القادمة.</p>
        : <p>{r.score > prev ? <>أفضل من رقمك السابق ({AR(prev)}) بـ{AR(r.score - prev)} نقطة.</> : r.score === prev ? <>تعادل أفضل رقم لك ({AR(prev)}).</> : <>أفضل رقم لك {AR(prev)}، والفرق {AR(prev - r.score)} نقطة.</>}</p>}
      {r.trend && <p className="gm-muted">{r.trend === 'up' ? 'جولاتك الثلاث الأخيرة أعلى من الثلاث التي قبلها.' : r.trend === 'down' ? 'جولاتك الثلاث الأخيرة أقل من الثلاث التي قبلها؛ هذا يحدث، والراحة تساعد.' : 'جولاتك الأخيرة متقاربة.'}</p>}
      {r.mastery ? <p>المستوى: <b>{r.mastery.name}</b>{up ? ' 🎉 ارتقيت' : ''}{r.mastery.next ? <small className="gm-muted"> · {r.mastery.next.name} من مؤشر {AR(r.mastery.next.at)} (مؤشر اللعبة الآن {AR(r.gameIndex ?? 0)})</small> : null}</p>
        : <p className="gm-muted">يظهر مستواك في هذه اللعبة بعد ثلاث جولات.</p>}
      <p className="gm-muted">الهدف التالي: {prev !== null && r.score <= prev ? `تجاوز ${AR(prev)}` : `تجاوز ${AR(r.score)}`}{r.mastery?.next ? ` أو بلوغ «${r.mastery.next.name}»` : ''}.</p>
      {(r.newAchievements?.length ?? 0) > 0 && <ul className="gm-ach">{r.newAchievements!.map(a => <li key={a.key}><b>🏅 {a.name}</b><small>{a.hint}</small></li>)}</ul>}
    </section>
  );
}

function ChallengeDelivery({ sent, standalone = false }: { sent: SentChallenge; standalone?: boolean }) {
  const [preview, setPreview] = useState(false);
  const Heading = standalone ? 'h1' : 'h2';
  return (
    <>
      <Heading className={standalone ? 'gm-h1' : undefined}>{sent.joined ? 'أُرسل التحدي في قُربى' : 'أرسل التحدي عبر واتساب'}</Heading>
      {sent.joined ? <>
        <p className="gm-muted">أرسلنا لقريبك إشعارًا بالتحدي. يمكنه فتحه من «التحديات» في الألعاب.</p>
        <a className="gm-btn primary" href="/games#challenges">العودة إلى التحديات</a>
        <button type="button" className="gm-btn quiet" aria-expanded={preview} onClick={() => setPreview(!preview)}>
          {preview ? 'أخفِ رسالة واتساب' : 'مشاركة إضافية عبر واتساب'}
        </button>
      </> : <p className="gm-muted">يلعب جولته دون حساب. يظهر له اسمك الأول ونتيجتك، ثم تُعرض عليه دعوتك الشخصية.</p>}
      {(!sent.joined || preview) && <>
        <p className="gm-wa">{sent.text}</p>
        <a className={`gm-btn ${sent.joined ? 'quiet' : 'primary'}`} href={wa(sent.text)} target="_blank" rel="noopener">أرسل عبر واتساب</a>
      </>}
      {standalone && !sent.joined && <a className="gm-btn soft" href="/games">العودة إلى الألعاب</a>}
    </>
  );
}

export function Results({ r, local, to }: { r: RoundAnswer; local: RoundResult; to?: string }) {
  const G = GAMES[r.game];
  const [ask, setAsk] = useState(r.askOptIn);
  const [share, setShare] = useState(false);
  const [shared, setShared] = useState(false);
  const [sent, setSent] = useState<SentChallenge | null>(null);
  const sending = useRef<{ recipient: string; round: string; request: Promise<SentChallenge> }>();
  const [sendErr, setSendErr] = useState<string | null>(null);
  const [aud, setAud] = useState<'verified' | 'close'>('verified');
  useEffect(() => {
    if (!to) return;
    let active = true;
    // The results screen can mount its effects twice in StrictMode. Reuse the send for this round and recipient.
    if (sending.current?.recipient !== to || sending.current.round !== r.roundId) {
      sending.current = { recipient: to, round: r.roundId, request: sendChallenge(to, r.roundId) };
    }
    void sending.current.request.then(x => {
      if (active) { setSent(x); askPush('نُخبرك حين يلعب قريبك التحدي'); }
    }, e => { if (active) setSendErr(e instanceof ApiError ? e.code : 'error'); });
    return () => { active = false; };
  }, [to, r.roundId]);
  const shareText = `${r.newBest ? 'أفضل نتيجة لي' : 'نتيجتي'} في «${G.name}»: ${AR(r.score)} نقطة. من يتحداني؟`;
  return (
    <main className="gm-page">
      <section className="gm-card center">{r.newBest && <span className="gm-chip new">أفضل نتيجة لك</span>}<span className="gm-big">{AR(r.score)}</span><b>نقطة في «{G.name}»</b><p className="gm-muted">{local.line}</p><EndLine d={local.detail} seconds={G.seconds} /></section>
      {to && <section className="gm-card soft" aria-live="polite">
        {sendErr ? <p role="alert">{sendErr === 'too_many' ? 'وصلت حد التحديات اليوم.' : 'تعذّر إرسال التحدي.'}</p>
          : sent ? <ChallengeDelivery sent={sent} /> : <p className="gm-muted">نرسل التحدي…</p>}
      </section>}
      <MeasureCard r={r} />
      <ProgressCard r={r} />
      {r.history.length > 1 && <section className="gm-card"><h2>جولاتك الأخيرة</h2><Bars values={r.history} label={`مؤشر آخر ${AR(r.history.length)} جولات، آخرها ${AR(r.history.at(-1)!)}`} /><p className="gm-muted">الأخيرة إلى اليسار. مؤشر اللعبة الآن {AR(r.gameIndex ?? 0)} من ١٠٠٠.</p></section>}
      <section className="gm-card"><div className="gm-l"><AbilityDot a={r.ability.ability} /><b>{ABILITY_NAME[r.ability.ability]}</b><span className="v">{r.ability.index == null ? <small>تُحسب بعد {AR(r.ability.roundsNeeded)} {r.ability.roundsNeeded === 1 ? 'جولة' : 'جولات'}</small> : <>{AR(r.ability.index)}{r.ability.before != null && r.ability.index !== r.ability.before && <small> ({r.ability.index > r.ability.before ? '+' : '−'}{AR(Math.abs(r.ability.index - r.ability.before))})</small>}</>}</span></div></section>
      {/* Owner's note 18: always against the best of the family, and the family against the best family. */}
      {/* Owner's note 8 (2026-11-17): about this game (not the ability), and about the «أسر» (not the big family). */}
      {r.compare && !to && <section className="gm-card gold"><span className="gm-eyebrow">«{r.compare.name}» في العائلة هذا الشهر</span>
        <div className="gm-pair"><small className="gm-k">الأعلى</small>{r.compare.best ? <ChampCell c={r.compare.best} kind="top" /> : <small className="gm-muted">أنت أول من يلعبها هذا الشهر</small>}</div>
        <div className="gm-pair"><small className="gm-k">أنت</small><Gap mine={r.compare.mine} best={r.compare.best && !('hidden' in r.compare.best) ? r.compare.best.score ?? null : null} /></div>
        {r.familyBest && <a className="gm-btn primary small" href={`/games/challenge?game=${r.game}&to=${r.familyBest.personId}`}>تحدَّ {whoLabel(r.familyBest)}</a>}
      </section>}
      {r.compare && !to && <BranchCompareCard xs={r.compare.branches} />}
      {ask && <OptIn onDone={() => setAsk(false)} />}
      {!to && <a className="gm-btn primary" href={`/games/challenge?round=${r.roundId}`}>تحدَّ قريبًا بهذه الجولة</a>}
      <div className="gm-btns"><a className="gm-btn quiet" href={`/games/${r.game}/play?mode=play`}>العب مجددًا</a>{!shared && <button type="button" className="gm-btn quiet" onClick={() => setShare(true)}>شارك في الأخبار</button>}</div>
      {!sent?.joined && <a className="gm-btn soft" href="/games">العودة إلى الألعاب</a>}
      {share && <><div className="gm-scrim" onClick={() => setShare(false)} /><div className="gm-sheet" role="dialog" aria-modal="true" aria-labelledby="shT"><h2 id="shT">شارك في أخبار العائلة</h2><p className="gm-card">{shareText}</p><label className="gm-muted" htmlFor="shAud">من يراه؟</label><select id="shAud" className="gm-select" value={aud} onChange={e => setAud(e.target.value as 'verified' | 'close')}><option value="verified">أقاربي الموثقون</option><option value="close">أقاربي المقرّبون</option></select><p className="gm-muted">لا يُنشر شيء تلقائيًا.</p><div className="gm-btns"><button type="button" className="gm-btn primary" onClick={() => { void createPost({ kind: 'text', body: shareText, audience: aud }).then(() => { setShared(true); setShare(false); }, () => setShare(false)); }}>انشر</button><button type="button" className="gm-btn quiet" onClick={() => setShare(false)}>إلغاء</button></div></div></>}
      {shared && <p className="gm-banner" role="status">نُشر في أخبار العائلة.</p>}
    </main>
  );
}

// ───────────── Abilities ─────────────
export function AbilitiesPage() {
  const [d, setD] = useState<Abilities | null>(null);
  useEffect(() => { getAbilities().then(setD, () => undefined); }, []);
  if (!d) return <main className="gm-page" aria-busy="true"><div className="gm-skel" style={{ height: 200 }} /></main>;
  return (
    <main className="gm-page">
      <a className="gm-back" href="/games">الألعاب</a>
      <h1 className="gm-h1">قدراتي</h1>
      <section className="gm-card center"><Rings abilities={d.abilities} size={176} /><p className="gm-muted">الدوائر الثلاث من شعار قُربى: الداخلية للذاكرة، والوسطى للتركيز، والخارجية للاستدلال. كل قدرة من ١٠٠٠، وتُحسب من آخر جولاتك.</p>{d.overall != null ? <p className="gm-lead">الدرجة الكاملة: <b>{AR(d.overall)}</b> <small className="gm-muted">متوسط القدرات الثلاث</small></p> : <p className="gm-muted">{fullNeed(d.fullMissing)}</p>}</section>
      <p className="gm-banner">يرى نتائجك وقدراتك: <b>{AUD_LABEL[d.settings.resultsAudience]}</b>. <a href="/games/privacy">غيّر</a></p>
      {ABILITIES.map(a => {
        const x = d.abilities.find(y => y.ability === a)!, cmp = d.compare?.[a];
        const hist = d.games.filter(g => GAMES[g.game].ability === a).flatMap(g => g.history).slice(-8);
        return (
          <section key={a} className="gm-card">
            <div className="gm-headrow"><h2><AbilityDot a={a} /> {ABILITY_NAME[a]}</h2>{x.index != null && <span className="gm-big sm">{AR(x.index)}</span>}</div>
            {x.index == null ? <p className="gm-banner">لم تُحسب بعد. العب {AR(x.roundsNeeded)} {x.roundsNeeded === 1 ? 'جولة أخرى' : 'جولات أخرى'} في {GAME_IDS.filter(g => GAMES[g].ability === a).map(g => `«${GAMES[g].name}»`).join(' أو ')}.</p> : <Bars values={hist} label={`آخر ${AR(hist.length)} جولات في ${ABILITY_NAME[a]}`} />}
            {cmp != null && d.band && <p className="gm-muted">أفضل من {AR(cmp)}٪ من لاعبي قُربى في فئة «{d.band}».</p>}
            <ul className="gm-list">{d.games.filter(g => GAMES[g.game].ability === a).map(g => <li key={g.game}><a className="gm-row" href={`/games/${g.game}`}><Art game={g.game} /><span className="grow"><b>{GAMES[g.game].name}</b><small>{g.best != null ? `أفضل نتيجة ${AR(g.best)} · ${AR(g.rounds)} جولات` : 'لم تلعبها بعد'}</small></span><span className="gm-link">العب</span></a></li>)}</ul>
          </section>
        );
      })}
      {!d.band && <p className="gm-muted">للمقارنة بفئتك العمرية، أضف سنة ميلادك في ملفك ودعها ظاهرة لأقاربك.</p>}
    </main>
  );
}

// ───────────── Champions (D-126, D-127) ─────────────
type Ranked = NonNullable<NonNullable<Champions['perAbility']>[number]['ranking']>['top'][number];
const SHORT: Record<string, string> = { all: 'الكاملة', memory: 'الذاكرة', attention: 'التركيز', reasoning: 'الاستدلال' };
const initial = (c: AbilityChamp) => (c && !('hidden' in c) ? c.name[0] : '؟');

/** The top of «العب»: this month's champion of each ability, my own place, and my أسرة; «المزيد» opens «الأبطال». */
function ChampStrip({ champ, unavailable, onMore }: { champ: Champions | null; unavailable: boolean; onMore: () => void }) {
  if (unavailable) return (
    <section className="gm-card gold gm-strip">
      <h2>أبطال العائلة هذا الشهر</h2>
      <p className="gm-muted" role="status">{CHAMPIONS_UNAVAILABLE}</p>
    </section>
  );
  const all = champ?.perAbility?.[0];
  const lvl = champ?.branches?.levels?.[0]; const mine = lvl?.list.find(b => b.mine); const scored = lvl?.list.filter(b => b.score !== null) ?? [];
  return (
    <section className="gm-card gold gm-strip" aria-labelledby="strip-h">
      <div className="gm-headrow"><h2 id="strip-h">أبطال العائلة هذا الشهر</h2><button type="button" className="gm-link" onClick={onMore}>المزيد</button></div>
      {champ?.perAbility ? <div className="gm-champrow">{champ.perAbility.map(a => {
        const t = a.month.top;
        return <span key={a.ability} className="ch"><span className="av" aria-hidden="true">{initial(t)}</span><b>{!t ? 'لا أحد' : 'hidden' in t ? '🔒' : t.title === 'أنت' ? 'أنت' : `${t.title} ${t.name}`}</b><small>{SHORT[a.ability]}</small></span>;
      })}</div> : <p className="gm-muted">لا بطل بعد هذا الشهر. قد تكون أنت.</p>}
      <p className="gm-muted">
        {all?.ranking?.mine ? `أنت ${all.ranking.mine === 1 ? 'الأول' : `في المرتبة ${AR(all.ranking.mine)} من ${AR(all.ranking.of)}`} في الدرجة الكاملة.` : all?.eligibility?.needed.length ? champNeed(all.eligibility.needed) : 'العب جولة هذا الشهر لتدخل ترتيبه.'}
        {mine && lvl ? ` ${mine.name} ${mine.score !== null ? `في المرتبة ${AR(scored.indexOf(mine) + 1)} من ${AR(scored.length)} ${lvl.name === 'الأسر' ? 'أسر' : `في ${lvl.name}`}` : 'تدخل الترتيب حين يكون فيها ثلاثة مؤهلون'}.` : ''}
      </p>
    </section>
  );
}

/** #80: how the round ended: answered of the available, the time taken, and why it ended. */
function EndLine({ d, seconds }: { d: RoundResult['detail']; seconds: number }) {
  const end = d.end, of = d.of;
  if (end === undefined) return null;
  const why = end === END.time ? `انتهى الوقت (${AR(seconds)} ثانية)` : end === END.lives ? 'نفدت المحاولتان' : 'أكملت الجولة';
  return <p className="gm-muted">{why}{of ? ` · أجبت ${AR(d.total ?? 0)} من ${AR(of)}` : ''}{d.secs != null ? ` · ${AR(d.secs)} ثانية` : ''}. ما لم تصله لا يُحسب خطأ.</p>;
}

/** #76: what is left before the full score (and the full ranking). */
function fullNeed(missing?: Ability[]): string {
  if (!missing?.length) return 'أكمل تقييم القدرات الثلاث لتدخل الترتيب الكامل.';
  return `أكمل تقييم القدرات الثلاث لتدخل الترتيب الكامل: بقي ${missing.map(a => ABILITY_NAME[a]).join(' و')} (ثلاث جولات في كل قدرة).`;
}

/** Owner's report of 2026-11-24: on the champions page the full score needs one round in each ability (what its boards show). */
function champNeed(missing?: Ability[]): string {
  if (!missing?.length) return 'العب جولة هذا الشهر لتدخل ترتيب الدرجة الكاملة.';
  return `لتظهر درجتك الكاملة العب جولة في ${missing.map(a => ABILITY_NAME[a]).join(' و')}.`;
}

/** Owner's report of 2026-11-24: when no أسرة has a result, say why and invite (the existing challenge and invitation flows). */
function FamiliesEmpty({ mine }: { mine?: Branch }) {
  return (
    <>
      <p className="gm-muted">لا تظهر نتيجة الأسر حتى يلعب ثلاثة من أسرتك على الأقل هذا الشهر، كلٌّ منهم جولة في الذاكرة والتركيز والاستدلال.{mine && mine.players > 0 ? ` أكمل ذلك منها ${AR(Math.min(mine.players, 2))} من ٣.` : ''} ادعُهم.</p>
      <div className="gm-btns"><a className="gm-btn primary" href="/games/challenge">تحدَّ أحدًا من أسرتك</a><a className="gm-btn quiet" href="/invite">ادعُ أقاربك إلى قُربى</a></div>
    </>
  );
}

function Vs({ best, mine, bestLabel, mineLabel }: { best: { name: string; score: number | null; sub?: string }; mine: { name: string; score: number | null; sub?: string }; bestLabel: string; mineLabel: string }) {
  return (
    <div className="gm-vs">
      <div className="side best"><small>{bestLabel}</small><b>{best.name}</b><span className="score">{best.score != null ? AR(best.score) : '—'}</span>{best.sub && <small>{best.sub}</small>}</div>
      <div className="side mine"><small>{mineLabel}</small><b>{mine.name}</b><span className="score">{mine.score != null ? AR(mine.score) : '—'}</span>{mine.sub && <small>{mine.sub}</small>}</div>
    </div>
  );
}
function Ranks({ rows }: { rows: { key: string; name: ReactNode; score: number | null; me?: boolean }[] }) {
  const max = Math.max(1, ...rows.map(r => r.score ?? 0));
  return <ol className="gm-ranks">{rows.map((r, k) => <li key={r.key} className={r.me ? 'me' : undefined}><span>{AR(k + 1)}</span><b>{r.name}</b><span className="bar" aria-hidden="true"><i style={{ width: `${Math.round(100 * (r.score ?? 0) / max)}%` }} /></span><span className="v">{r.score != null ? AR(r.score) : '—'}</span></li>)}</ol>;
}

/** D-127: in «الأبطال», the best beside me for each ability, then the best أسرة beside mine for each level. */
function ChampionsPanel({ champ }: { champ: Champions | null }) {
  const [ab, setAb] = useState(0);
  const [lv, setLv] = useState(0);
  if (!champ) return <div aria-busy="true"><div className="gm-skel" style={{ height: 160 }} /></div>;
  const a = champ.perAbility?.[ab];
  const t = a?.month.top ?? null; const r = a?.ranking;
  const meBest = !!t && !('hidden' in t) && t.title === 'أنت';
  const gameFor = a && a.ability !== 'all' ? GAME_IDS.find(g => GAMES[g].ability === a.ability) : undefined;
  const nameOf = (x: Ranked) => ('hidden' in x ? '🔒 قريب أخفى اسمه' : x.title === 'أنت' ? 'أنت' : <Who p={x} bold={false} />);
  const rows: { key: string; name: ReactNode; score: number | null; me?: boolean }[] = r ? r.top.map((x, k) => ({ key: `${k}`, name: nameOf(x), score: x.value, me: 'me' in x && !!x.me })) : [];
  const rows2: { key: string; name: ReactNode; score: number | null; me?: boolean }[] = rows;
  if (r?.mine && r.mine > r.top.length && a) rows2.push({ key: 'me', name: 'أنت', score: a.me.month, me: true });
  const levels = champ.branches?.levels ?? (champ.branches ? [{ key: 'all', name: 'الأسر', about: '', generation: 2, list: champ.branches.list }] : []);
  const L = levels[Math.min(lv, levels.length - 1)];
  const scored = L?.list.filter(b => b.score !== null) ?? [];
  const best = scored[0]; const mine = L?.list.find(b => b.mine);
  return (
    <>
      <p className="gm-muted">ترتيب هذا الشهر الهجري</p>
      {a && <section className="gm-card">
        <h2>الأفراد</h2>
        <div className="seg" role="group" aria-label="القدرة">{(champ.perAbility ?? []).map((x, k) => <button key={x.ability} type="button" aria-pressed={k === ab} onClick={() => setAb(k)}>{SHORT[x.ability]}</button>)}</div>
        <Vs bestLabel={`بطل ${a.name}`} best={{ name: !t ? 'لا أحد بعد' : 'hidden' in t ? '🔒 مخفي' : t.title === 'أنت' ? 'أنت' : `${t.title} ${t.name}`, score: champValue(t) }}
          mineLabel={meBest ? 'أنت البطل 🎉' : r?.mine ? `أنت · المرتبة ${AR(r.mine)} من ${AR(r.of)}` : 'أنت'} mine={{ name: 'أنت', score: a.me.month, sub: a.me.month == null ? (a.eligibility?.needed.length ? `بقي ${a.eligibility.needed.map(x => ABILITY_NAME[x]).join(' و')}` : 'لم تلعب هذا الشهر') : undefined }} />
        {a.me.month != null && champValue(t) != null && !meBest && <p className="gm-muted">يفصلك عن البطل {AR(champValue(t)! - a.me.month)} نقطة.{gameFor ? ` جولة في «${GAMES[gameFor].name}» تقرّبك.` : ''}</p>}
        {meBest && rows[1] && rows[1].score != null && a.me.month != null && <p className="gm-muted">يليك بفارق {AR(a.me.month - rows[1].score)} نقطة.</p>}
        {rows.length > 0 && <Ranks rows={rows} />}
        <a className="gm-btn primary" href={gameFor ? `/games/${gameFor}` : '#play'}>العب لتتقدّم</a>
        {!champ.optIn && <p className="gm-muted">اسمك لا يظهر لغيرك هنا. <a href="/games/privacy">أظهر اسمي</a></p>}
      </section>}
      {L && <section className="gm-card">
        <h2>الأسر</h2>
        {levels.length > 1 && <div className="seg" role="group" aria-label="مستوى الأسر">{levels.map((x, k) => <button key={x.key} type="button" aria-pressed={k === lv} onClick={() => setLv(k)}>{x.name.replace('الأسر ', '')}</button>)}</div>}
        {best && mine ? <>
          <Vs bestLabel="الأفضل" best={{ name: best.name, score: best.score, sub: `${AR(best.players)} لاعبين` }}
            mineLabel={mine === best ? 'أسرتك هي الأولى 🎉' : mine.score !== null ? `أسرتك · المرتبة ${AR(scored.indexOf(mine) + 1)} من ${AR(scored.length)}` : 'أسرتك'} mine={{ name: mine.name, score: mine.score, sub: mine.score === null ? 'تحتاج ثلاثة مؤهلين' : `${AR(mine.players)} لاعبين` }} />
          {mine !== best && mine.score !== null && best.score !== null && <p className="gm-muted">تفصلكم {AR(best.score - mine.score)} نقطة. كل جولة يلعبها أحد من أسرتك ترفع نتيجتها.</p>}
        </> : !best ? <FamiliesEmpty mine={mine} /> : <p className="gm-muted">{L.about || 'لم تلعب الأسر هذا الشهر بعد.'}</p>}
        {scored.length > 0 && <Ranks rows={scored.map(b => ({ key: b.name + (b.personId ?? ''), name: <BranchLink b={b} />, score: b.score, me: !!b.mine }))} />}
        {best && <a className="gm-btn quiet" href="/games/challenge">ادعُ أحدًا من أسرتك للعب</a>}
      </section>}
      <a className="gm-link" href="/games/champions">عمومًا، ولكل لعبة، والأجيال</a>
    </>
  );
}

// ───────────── Champions ─────────────
function ChampCell({ c, kind }: { c: Champ; kind: 'top' | 'improved' }) {
  const [done, setDone] = useState(false);
  if (!c) return <small className="gm-muted">لا أحد بعد</small>;
  if ('hidden' in c) return <small className="gm-lock">🔒 اختار ألا تظهر نتيجته لك</small>;
  return <span className="gm-champ"><small><Who p={c} /> · {kind === 'top' ? `${AR(c.score ?? 0)} نقطة` : `تحسّن ${AR(c.rise ?? 0)}`}</small>{c.title !== 'أنت' && <button type="button" className={`gm-btn small ${done ? 'soft' : 'quiet'}`} disabled={done} onClick={() => { void congratulate(c.personId).then(() => setDone(true), () => undefined); }}>{done ? 'هنّأته' : 'هنّئه'}</button>}</span>;
}

/** Owner's note 18: me against the best of the family, and my family against the best family. */
function Gap({ mine, best, unit = '' }: { mine: number | null; best: number | null; unit?: string }) {
  if (mine == null) return <small className="gm-muted">لم تلعب في هذه القدرة بعد</small>;
  if (best == null || mine >= best) return <small className="gm-up">أنت الأفضل هنا{unit}</small>;
  return <small>أنت {AR(mine)} · يفصلك عن الأفضل {AR(best - mine)}</small>;
}
function ChampName({ c, field }: { c: AbilityChamp; field: 'value' | 'rise' }) {
  if (!c) return <small className="gm-muted">لا أحد بعد</small>;
  if ('hidden' in c) return <small className="gm-lock">🔒 اختار ألا تظهر نتيجته لك</small>;
  return <small><Who p={c} /> · {field === 'value' ? AR(c.value ?? 0) : `تحسّن ${AR(c.rise ?? 0)}`}</small>;
}
const champValue = (c: AbilityChamp) => (c && !('hidden' in c) ? c.value ?? null : null);

/** Owner's note 5 (D-122): my «أسرة» at the widest level against the best one this month. */
function MyBranchLine({ levels }: { levels?: { name: string; list: Branch[] }[] }) {
  const l = levels?.[0]; const mine = l?.list.find(b => b.mine); const scored = l?.list.filter(b => b.score !== null) ?? [];
  if (!l || !mine) return null;
  const rank = mine.score !== null ? scored.indexOf(mine) + 1 : 0;
  return <small className="gm-muted">{mine.personId ? <a className="gm-who" href={`/tree/${mine.personId}`}>{mine.name}</a> : mine.name} {rank ? `في المرتبة ${AR(rank)} من ${AR(scored.length)} أسر` : 'تدخل الترتيب حين يلعب منها ثلاثة'}</small>;
}
function BranchLink({ b }: { b: { name: string; personId?: string } }) { return b.personId ? <a className="gm-who" href={`/tree/${b.personId}`}>{b.name}</a> : <>{b.name}</>; }
/** Owner's note 8: after a round, my «أسرة» against the best one at each level. */
function BranchCompareCard({ xs }: { xs: BranchCompare[] }) {
  if (!xs.length) return null;
  return (
    <section className="gm-card gold">
      <span className="gm-eyebrow">أسرتك هذا الشهر</span>
      {xs.map(x => (
        <div key={x.level} className="gm-pair col">
          {xs.length > 1 && <small className="gm-k">{x.level}</small>}
          <small>{x.mine ? <><BranchLink b={x.mine} /> {x.mine.score !== null ? AR(x.mine.score) : '(تحتاج ثلاثة لاعبين)'}</> : '—'}{x.best && x.mine && x.best.personId !== x.mine.personId ? <> · الأولى <BranchLink b={x.best} /> {AR(x.best.score ?? 0)}</> : x.best && x.mine ? ' · أسرتك الأولى' : ''}</small>
        </div>
      ))}
      <small className="gm-muted">كل جولة يلعبها أحد من أسرتك ترفع نتيجتها.</small>
    </section>
  );
}
/** Owner's note 10, written for the reader rather than as a claim: why these games. */
function Why() {
  return (
    <details className="gm-card" id="gm-why">
      <summary>لماذا ألعاب في قُربى؟</summary>
      <p className="gm-muted">تحدٍّ قصير يفتح حديثًا مع قريب لم تكلّمه منذ مدة: تتحدى ابن عمك أو جدك بالجولة نفسها، وتهنّئه أو يهنّئك، وتتعرف إلى أقارب من أجيال أخرى في «أبطال العائلة» و«الأسر».</p>
      <p className="gm-muted">والألعاب مختارة على طريقة تطبيقات تدريب الدماغ المعروفة: تمارين للذاكرة والتركيز والاستدلال. تشير دراسات إلى أن إبقاء العقل نشطًا بانتظام من العادات التي تساعد على الحفاظ على الذاكرة مع التقدم في العمر. هي تمرين ممتع، لا علاج ولا تشخيص.</p>
      <p className="gm-muted">بلا عدّاد أيام ولا إلزام: العب متى شئت.</p>
    </details>
  );
}

export function ChampionsPage() {
  const [d, setD] = useState<Champions | null>(null);
  const [err, setErr] = useState(false);
  const [tab, setTab] = useState<'month' | 'overall' | 'branches' | 'bands'>('month');
  const load = () => { setErr(false); setD(null); getChampions().then(setD, () => setErr(true)); };
  useEffect(load, []);
  return (
    <main className="gm-page">
      <a className="gm-back" href="/games">الألعاب</a>
      <h1 className="gm-h1">أبطال العائلة</h1>
      <div className="gm-tabs" role="tablist" aria-label="عرض الأبطال">{([['month', 'هذا الشهر'], ['overall', 'عمومًا'], ['branches', 'الأسر'], ['bands', 'الأجيال']] as const).map(([k, l]) => <button key={k} type="button" role="tab" aria-selected={tab === k} onClick={() => setTab(k)}>{l}</button>)}</div>
      {err && <section className="gm-card center"><h2>تعذّر تحميل الأبطال</h2><p className="gm-muted">نتائجك محفوظة ولم يضع شيء.</p><button type="button" className="gm-btn primary" onClick={load}>حاول مجددًا</button></section>}
      {!d && !err && <div aria-busy="true"><div className="gm-skel" style={{ height: 72 }} /><div className="gm-skel" style={{ height: 72 }} /></div>}
      {d && (tab === 'month' || tab === 'overall') && <>
        <p className="gm-muted">{tab === 'month' ? 'الدرجة الكاملة أولًا (متوسط القدرات الثلاث)، ثم كل قدرة: الأعلى هذا الشهر والأكثر تحسّنًا، بين من اختاروا الظهور. يبدأ الترتيب مع أول يوم من الشهر الهجري بتوقيت الرياض.' : 'الدرجة الكاملة ثم كل قدرة: الأعلى مؤشرًا من كل ما لُعب، بين من اختاروا الظهور.'}</p>
        {(d.perAbility ?? []).map(a => (
          <section key={a.ability} className="gm-card">
            <h2 className="gm-abhead"><AbilityDot a={a.ability} />{a.name}</h2>
            <div className="gm-pair"><small className="gm-k">الأعلى</small><ChampName c={tab === 'month' ? a.month.top : a.overall.top} field="value" /></div>
            {tab === 'month' && <div className="gm-pair"><small className="gm-k">الأكثر تحسّنًا</small><ChampName c={a.month.improved} field="rise" /></div>}
            <div className="gm-pair"><small className="gm-k">أنت</small><Gap mine={tab === 'month' ? a.me.month : a.me.overall} best={champValue(tab === 'month' ? a.month.top : a.overall.top)} /></div>
            {a.ability === 'all' && a.eligibility && (a.eligibility.needed.length ? <p className="gm-muted">{champNeed(a.eligibility.needed)}</p> : <details><summary className="gm-link">من يدخل هذا الترتيب؟</summary><p className="gm-muted">{a.eligibility.note}</p></details>)}
            {a.ability !== 'all' && <a className="gm-link" href={`/games/${GAME_IDS.find(g => GAMES[g].ability === a.ability)}`}>العب في {a.name}</a>}
          </section>
        ))}
        {d.optIn ? null : <section className="gm-card"><p className="gm-muted">اسمك لا يظهر للآخرين هنا.</p><a className="gm-btn quiet small" href="/games/privacy">أظهر اسمي</a></section>}
        {tab === 'month' && <details className="gm-card"><summary>الأبطال لكل لعبة</summary>
          <ul className="gm-list">{d.perGame.map(g => <li key={g.game}><div className="gm-row plain top"><Art game={g.game} /><span className="grow"><b>{g.name}</b><span className="gm-pair"><small className="gm-k">الأعلى</small><ChampCell c={g.top} kind="top" /></span><span className="gm-pair"><small className="gm-k">الأكثر تحسّنًا</small><ChampCell c={g.improved} kind="improved" /></span></span></div></li>)}</ul>
        </details>}
        <p className="gm-muted">لعب من العائلة هذا الشهر {AR(d.family.players)}، {AR(d.family.rounds)} جولة.</p>
      </>}
      {d && tab === 'branches' && (d.branches ? <>
        <p className="gm-muted">الأسرة رجل وذريته عبر أبنائه. نتائج هذا الشهر في عائلة {d.branches.family}.</p>
        {!(d.branches.levels ?? [{ list: d.branches.list }]).some(l => l.list.some(b => b.score != null)) && <section className="gm-card"><FamiliesEmpty mine={(d.branches.levels?.[0]?.list ?? d.branches.list).find(b => b.mine)} /></section>}
        {(d.branches.levels ?? [{ key: 'all', name: 'الأسر', about: '', generation: 2, list: d.branches.list }]).map(l => (
          <section key={l.key} className="gm-card">
            <h2>{l.name}</h2>{l.about && <small className="gm-muted">{l.about}</small>}
            <ul className="gm-list">{l.list.map(b => <li key={b.name + (b.personId ?? '')}><div className={`gm-row plain col${b.mine ? ' gm-mine' : ''}`}><div className="gm-headrow"><b><BranchLink b={b} />{b.mine ? ' (أسرتك)' : ''}</b><small className="gm-muted">المشاركة {AR(Math.min(b.players, 8))} من ٨</small></div>{b.score != null ? <><div className="gm-hbar" role="img" aria-label={`${b.name}: ${AR(b.score)}`}><i style={{ width: `${b.score / 10}%` }} /></div><small>{AR(b.score)} من ١٠٠٠{b.strength != null ? ` · القوة ${AR(b.strength)}` : ''}</small></> : <small className="gm-muted">تدخل الترتيب حين يلعب منها ثلاثة هذا الشهر، كلٌّ منهم في القدرات الثلاث.</small>}</div></li>)}</ul>
            {(() => { const mine = l.list.find(b => b.mine), top = l.list[0]; return mine && top && mine !== top && mine.score != null && top.score != null ? <p className="gm-lead">يفصل أسرتك عن {top.name} {AR(top.score - mine.score)} نقطة.</p> : null; })()}
          </section>
        ))}
        <details className="gm-card"><summary>كيف تُحسب؟</summary><p className="gm-muted">{d.branches.formula}</p></details>
      </> : <p className="gm-muted">لا تظهر الأسر لأن عائلتك غير مسجّلة بعد في قُربى كعائلة.</p>)}
      {d && tab === 'bands' && <>
        <p className="gm-muted">الفئات من سنة الميلاد فقط، حين يظهرها صاحبها لك. يظهر اسم الفئة لا العمر.</p>
        {d.bands.map(b => <section key={b.band} className="gm-card"><div className="gm-headrow"><h2>{b.name}</h2><small className="gm-muted">{AR(b.players)} لاعبين</small></div>{b.players ? <ul className="gm-list">{b.perGame.filter(x => x.top).map(x => <li key={x.game}><div className="gm-row plain"><Art game={x.game} /><span className="grow"><b>{GAMES[x.game].name}</b><small><Who p={x.top!} bold={false} /> · {AR(x.top!.score)}</small></span></div></li>)}</ul> : <p className="gm-muted">لا لاعبين ظاهرين بعد في هذه الفئة.</p>}</section>)}
      </>}
    </main>
  );
}

// ───────────── Challenge a relative ─────────────
export function ChallengePick({ search }: { search: string }) {
  const q = new URLSearchParams(search);
  const round = q.get('round'), presetGame = q.get('game'), presetTo = q.get('to');
  const [term, setTerm] = useState('');
  const query = term.trim();
  const [lookup, setLookup] = useState<{ query: string; relatives: Relative[] | null }>();
  const [retry, setRetry] = useState(0);
  const [to, setTo] = useState<Relative | null>(null);
  const [sent, setSent] = useState<SentChallenge | null>(null);
  const [sending, setSending] = useState(false);
  const [sendErr, setSendErr] = useState<string | null>(null);
  useEffect(() => {
    let active = true;
    const search = () => void getRelatives(query).then(relatives => {
      if (!active) return;
      setLookup({ query, relatives });
      if (presetTo && !query) setTo(relatives.find(x => x.personId === presetTo) ?? null);
    }, () => { if (active) setLookup({ query, relatives: null }); });
    const timer = window.setTimeout(search, query ? 250 : 0);
    return () => { active = false; window.clearTimeout(timer); };
  }, [query, presetTo, retry]);
  useEffect(() => { if (presetTo && presetGame && isGame(presetGame)) location.replace(`/games/${presetGame}/play?mode=play&to=${presetTo}`); }, []);
  const pickRelative = async (r: Relative) => {
    if (!round) { setTo(r); return; }
    if (sending) return;
    setSending(true); setSendErr(null);
    try { setSent(await sendChallenge(r.personId, round)); askPush('نُخبرك حين يلعب قريبك التحدي'); }
    catch (e) { setSendErr(e instanceof ApiError ? e.code : 'error'); }
    finally { setSending(false); }
  };
  if (sent) return <main className="gm-page"><section className="gm-card center"><ChallengeDelivery sent={sent} standalone /></section></main>;
  if (to) return (
    <main className="gm-page">
      <button type="button" className="gm-back" onClick={() => setTo(null)}>رجوع</button>
      <h1 className="gm-h1">تحدَّ <Who p={to} bold={false} /></h1>
      <p className="gm-muted">اختر لعبة والعب جولتك أولًا. {to.joined ? 'بعدها يصله إشعار بالتحدي في قُربى.' : 'بعدها يظهر لك رابط التحدي لمشاركته عبر واتساب.'} يمكنه لعب الجولة نفسها خلال ٧ أيام.</p>
      <div className="gm-games">{GAME_IDS.map(g => <a key={g} className="gm-card game" href={`/games/${g}/play?mode=play&to=${to.personId}`}><Art game={g} /><b>{GAMES[g].name}</b><small>{ABILITY_NAME[GAMES[g].ability]}</small></a>)}</div>
    </main>
  );
  const pending = lookup?.query !== query;
  const rel = (!pending && lookup?.relatives) || [];
  const groups: [string, Relative[]][] = [['من جيل غير جيلك', rel.filter(r => r.joined && r.generation !== 0)], ['من جيلك', rel.filter(r => r.joined && r.generation === 0)], ['لم ينضموا بعد (يصلهم عبر واتساب)', rel.filter(r => !r.joined)]];
  return (
    <main className="gm-page">
      <a className="gm-back" href="/games">الألعاب</a>
      <h1 className="gm-h1">{round ? 'تحدَّ قريبًا بهذه الجولة' : 'تحدَّ قريبًا'}</h1>
      <label className="sr" htmlFor="relSearch">ابحث عن قريب</label>
      <input id="relSearch" className="gm-input" type="search" placeholder="الاسم أو الاسم واسم الأب" value={term} maxLength={80} onChange={e => {
        if (e.target.value.trim() !== query) setLookup(undefined);
        setTerm(e.target.value);
      }} />
      {pending && <p className="gm-muted" role="status">نبحث عن الأقارب…</p>}
      {!pending && lookup?.relatives === null && <>
        <p role="alert">تعذّر البحث عن الأقارب.</p>
        <button type="button" className="gm-btn quiet" onClick={() => { setLookup(undefined); setRetry(n => n + 1); }}>حاول مرة أخرى</button>
      </>}
      {sending && <p className="gm-muted" role="status">نرسل التحدي…</p>}
      {sendErr && <p role="alert">{sendErr === 'too_many' ? 'وصلت حد التحديات اليوم.' : 'تعذّر إرسال التحدي. حاول مرة أخرى.'}</p>}
      {groups.map(([label, xs]) => xs.length > 0 && <section key={label} className="gm-card">
        <span className="gm-eyebrow">{label}</span>
        <ul className="gm-list">{(query ? xs : xs.slice(0, 40)).map(r => (
          <li key={r.personId}>
            <div className="gm-row plain">
              {/* Owner's note 9: the name opens him in the tree. The button selects him. */}
              <span className={`gm-avatar ${r.joined ? '' : 'pending'}`} aria-hidden="true">{r.name.slice(0, 1)}</span>
              <span className="grow"><a className="gm-who" href={`/tree/${r.personId}`}>{whoLabel(r)}</a></span>
              <button type="button" className="gm-btn quiet small" disabled={sending}
                aria-label={round && r.joined ? `أرسل التحدي إلى ${whoLabel(r)}` : `اختر ${whoLabel(r)}`}
                onClick={() => void pickRelative(r)}>{round && r.joined ? 'أرسل التحدي' : 'اختر'}</button>
            </div>
          </li>
        ))}</ul>
      </section>)}
      {!pending && lookup?.relatives?.length === 0 && <p className="gm-muted">لا يوجد قريب بهذا الاسم.</p>}
      <p className="gm-muted">تظهر هنا الأسماء التي تسمح لك الخصوصية برؤيتها فقط.</p>
    </main>
  );
}

export function ChallengePage({ id }: { id: string }) {
  const [c, setC] = useState<ChallengeView | null>(null);
  const [err, setErr] = useState(false);
  const [play, setPlay] = useState(false);
  const [done, setDone] = useState(false);
  useEffect(() => { getChallenge(id).then(setC, () => setErr(true)); }, [id]);
  if (err) return <main className="gm-page"><p role="alert">هذا التحدي غير موجود أو ليس لك.</p><a className="gm-btn quiet" href="/games">الألعاب</a></main>;
  if (!c) return <main className="gm-page" aria-busy="true"><div className="gm-skel" style={{ height: 200 }} /></main>;
  const G = GAMES[c.game];
  if (play) return <GamePlay game={c.game} mode="challenge" seed={c.seed} challengeId={c.id} />;
  if (c.state === 'waiting_me') return (
    <main className="gm-page">
      <a className="gm-back" href="/games">الألعاب</a>
      <section className="gm-card center"><Art game={c.game} /><h1 className="gm-h1"><Who p={c.other} bold={false} /> تحدّاك في «{G.name}»</h1><p className="gm-lead">نتيجته {AR(c.theirScore ?? 0)}. ستلعب الجولة نفسها التي لعبها.</p><p className="gm-muted">{G.goal}</p><button type="button" className="gm-btn primary" onClick={() => setPlay(true)}>العب الآن</button><a className="gm-btn quiet" href={`/games/${c.game}/play?mode=tutorial`}>تدرّب أولًا</a></section>
    </main>
  );
  const mine = c.myScore ?? 0, theirs = c.theirScore ?? 0;
  return (
    <main className="gm-page">
      <a className="gm-back" href="/games">الألعاب</a>
      <h1 className="gm-h1">نتيجة التحدي</h1>
      <section className="gm-card"><p className="gm-eyebrow center">«{G.name}» · الجولة نفسها</p><div className="gm-vs"><div><b>أنت</b><span className="n">{c.myScore == null ? '—' : AR(mine)}</span></div><span className="gm-muted">مقابل</span><div><Who p={c.other} /><span className="n">{c.theirScore == null ? '—' : AR(theirs)}</span></div></div>
        <p className="gm-lead center">{c.state === 'waiting_them' ? `بانتظار ${c.other.name}. يصله إشعار واحد ولا نذكّره.` : c.state === 'expired' ? 'انتهت مدة التحدي (٧ أيام).' : mine === theirs ? 'تعادلتما. جولة أخرى؟' : mine > theirs ? 'تفوّقت في هذه الجولة.' : `تفوّق ${c.other.name} في هذه الجولة.`}</p></section>
      {c.state === 'done' && <section className="gm-card"><h2>ماذا بعد؟</h2><div className="gm-btns">{mine < theirs && <button type="button" className={`gm-btn small ${done ? 'soft' : 'quiet'}`} disabled={done} onClick={() => { void congratulate(c.other.personId).then(() => setDone(true), () => setDone(true)); }}>{done ? 'هنّأته' : 'هنّئه'}</button>}<a className="gm-btn quiet small" href={`/games/challenge?game=${c.game}&to=${c.other.personId}`}>ردّ بتحدٍّ جديد</a>{c.canCall && <a className="gm-btn quiet small" href={`/tree/${c.other.personId}`}>اتصل به</a>}{c.canMessage && <WriteTo personId={c.other.personId} gender={c.otherGender ?? 'm'} className="gm-btn quiet small" />}</div><p className="gm-muted">التحدي فرصة لتكلّمه: هنّئه أو اتصل به.</p></section>}
    </main>
  );
}

// ───────────── Privacy of results ─────────────
export function GamesPrivacy() {
  const [s, setS] = useState<Settings | null>(null);
  const [saved, setSaved] = useState('');
  const [isWoman, setIsWoman] = useState(false);
  useEffect(() => { getSummary().then(x => { setS(x.settings); setIsWoman(x.settings.resultsAudience === 'mahrams_women'); }, () => undefined); }, []);
  if (!s) return <main className="gm-page" aria-busy="true"><div className="gm-skel" style={{ height: 200 }} /></main>;
  const save = (b: Partial<Settings>) => saveSettings(b).then(x => { setS(x); setSaved('حُفظ'); }, () => setSaved('تعذّر الحفظ'));
  const options: Audience[] = isWoman ? ['mahrams_women', 'verified', 'close', 'self'] : ['verified', 'close', 'self'];
  return (
    <main className="gm-page">
      <a className="gm-back" href="/games">الألعاب</a>
      <h1 className="gm-h1">خصوصية نتائجي</h1>
      <fieldset className="gm-card"><legend>من يرى نتائج ألعابي وقدراتي؟</legend>{options.map(k => <label key={k} className="gm-radio"><input type="radio" name="aud" checked={s.resultsAudience === k} onChange={() => void save({ resultsAudience: k })} />{AUD_LABEL[k]}</label>)}<p className="gm-muted">الحظر يُخفي كل شيء في الاتجاهين.</p></fieldset>
      <section className="gm-card"><label className="gm-switch"><input type="checkbox" checked={!!s.championsOptIn} onChange={e => void save({ championsOptIn: e.target.checked })} /><span>أظهر اسمي في «أبطال العائلة»</span></label><label className="gm-switch"><input type="checkbox" checked={s.acceptChallenges} onChange={e => void save({ acceptChallenges: e.target.checked })} /><span>استقبل التحديات من أقاربي</span></label><p className="gm-muted">إشعار واحد لكل تحدٍّ، دون تذكير. تتحكم في تنبيهات الألعاب من «الإشعارات».</p></section>
      <p className="sr" role="status">{saved}</p>
    </main>
  );
}

// ───────────── Guest round from WhatsApp (no account) ─────────────
export function GuestPage({ token }: { token: string }) {
  const [v, setV] = useState<GuestView | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [playing, setPlaying] = useState(false);
  // Owner's note 2: a relative who has not joined may practise first, like everyone else (not counted, not sent).
  const [practice, setPractice] = useState(0);
  const [joining, setJoining] = useState(false);
  useEffect(() => { getGuest(token).then(setV, () => setErr('not_found')); }, [token]);
  const header = <header className="gm-guesthead"><LogoMark size={30} /><span className="gm-wordmark">قُربى</span></header>;
  if (err) return <main className="gm-page">{header}<h1 className="gm-h1">الرابط غير صحيح</h1><p className="gm-muted">تأكد أنك فتحت الرابط كاملًا كما وصلك.</p></main>;
  if (!v) return <main className="gm-page" aria-busy="true">{header}<div className="gm-skel" style={{ height: 200 }} /></main>;
  const G = GAMES[v.game];
  if (practice) return <GamePlay key={practice} game={v.game} mode="tutorial" guestToken={token} onTutorialEnd={again => (again ? setPractice(p => p + 1) : setPractice(0))} />;
  if (playing) return <GamePlay game={v.game} mode="guest" seed={v.seed} guestToken={token} onDone={r => { void guestRound(token, { game: v.game, score: r.score, seed: v.seed, detail: r.detail }).then(x => { setV(x); setPlaying(false); }, e => { setErr(e instanceof ApiError ? e.code : 'error'); setPlaying(false); }); }} />;
  const join = async () => { setJoining(true); try { const r = await guestInvite(token); location.assign(r.link); } catch (e) { setErr(e instanceof ApiError ? e.code : 'error'); setJoining(false); } };
  if (v.guestScore != null) return (
    <main className="gm-page">{header}
      <section className="gm-card"><div className="gm-vs"><div><b>أنت</b><span className="n">{AR(v.guestScore)}</span></div><span className="gm-muted">مقابل</span><div><b>{v.fromTitled ?? v.fromName}</b><span className="n">{AR(v.fromScore)}</span></div></div><p className="gm-lead center">{v.guestScore === v.fromScore ? `تعادلت مع ${v.fromName}.` : v.guestScore > v.fromScore ? `تغلّبت على ${v.fromName}!` : `اقتربت من ${v.fromName}.`}</p></section>
      {/* Owner's note 4: where he stands among everyone, and his family among the families, then why to join. */}
      {v.standing && v.standing.betterThan != null && v.standing.players >= 5 && <section className="gm-card"><span className="gm-eyebrow">ترتيبك في {v.abilityName ?? 'هذه القدرة'}</span><b>نتيجتك أفضل من {AR(v.standing.betterThan)}٪ من لاعبي قُربى في «{G.name}»</b><small className="gm-muted">هذا ترتيب في قوة {v.abilityName}. وفي قُربى ألعاب أخرى للتركيز والاستدلال.</small></section>}
      {v.family && <section className="gm-card gold"><span className="gm-eyebrow">أسرتك</span>{v.family.rank ? <b>{v.family.name} في المرتبة {AR(v.family.rank)} من {AR(v.family.of)} أسر هذا الشهر</b> : <b>{v.family.name} لم تدخل ترتيب الأسر هذا الشهر بعد: يلزم ثلاثة لاعبين منها.</b>}<small className="gm-muted">انضم والعب لترفع ترتيب أسرتك.</small></section>}
      {v.joined ? <p className="gm-banner">انضممت إلى قُربى. افتح التطبيق لترى نتيجتك.</p> : <section className="gm-card soft"><h2>سجّل لتُحفظ نتيجتك</h2><p className="gm-lead">{v.fromTitled ?? v.fromName} يدعوك. إن انضممت تُحفظ هذه النتيجة باسمك، وتنافس أقاربك وعائلتك، وترى شجرة عائلتك وأخبار أقاربك.</p><button type="button" className="gm-btn primary" disabled={joining || v.expired} onClick={() => void join()}>قبول الدعوة والتسجيل</button><p className="gm-muted">ستُسأل عن الاسم الأول لوالدك للتحقق، كما في كل دعوة.</p></section>}
      {!v.joined && <section className="gm-card"><h2>ألعاب أخرى</h2><ul className="gm-list">{GAME_IDS.filter(g => g !== v.game).map(g => <li key={g}><div className="gm-row plain"><Art game={g} /><span className="grow"><b>{GAMES[g].name}</b><small>{ABILITY_NAME[GAMES[g].ability]}</small></span><button type="button" className="gm-btn quiet small" disabled={joining || v.expired} onClick={() => void join()}>سجّل لتلعبها</button></div></li>)}</ul></section>}
    </main>
  );
  return (
    <main className="gm-page">{header}
      <section className="gm-card center"><Art game={v.game} /><h1 className="gm-h1">{v.fromTitled ?? v.fromName} تحدّاك في «{G.name}»</h1><p className="gm-lead">نتيجته {AR(v.fromScore)}. هل تغلبه؟ الجولة نفسها، {G.len}.</p><p className="gm-muted">{G.goal}</p>
        {v.expired ? <p className="gm-banner off">انتهت مدة هذا التحدي (٧ أيام).</p> : <><button type="button" className="gm-btn primary" onClick={() => setPlaying(true)}>العب التحدي</button><button type="button" className="gm-btn quiet" onClick={() => setPractice(1)}>تدرّب أولًا (لا تُحسب)</button></>}</section>
      <section className="gm-card"><h2>كيف تلعب</h2><ol className="gm-steps">{G.steps.map(x => <li key={x}>{x}</li>)}</ol></section>
      <p className="gm-muted">لا نعرض عن {v.fromName} إلا اسمه الأول وصلته بك ونتيجته، ولا نحفظ عنك شيئًا إلا إذا انضممت.</p>
    </main>
  );
}

/** Home-feed card (D-115): a waiting challenge first, otherwise a quiet way in. */
export function GamesHomeCard() {
  const [s, setS] = useState<Summary | null>(null);
  useEffect(() => { if (import.meta.env.MODE === 'test' && !(globalThis as { __gamesCard?: boolean }).__gamesCard) return; getSummary().then(setS, () => undefined); }, []);
  if (!s) return null;
  const w = s.challenges.find(c => c.state === 'waiting_me');
  // D-118: one short line on the home page; the details live in the games.
  if (w) return <div className="gm-homeline"><span className="gm-dot ab-attention" aria-hidden="true" /><span className="grow"><Who p={w.other} bold={false} /> تحدّاك في «{GAMES[w.game].name}»</span><a className="gm-link" href={`/games/challenge/${w.id}`}>العب</a></div>;
  if (s.firstVisit) return <a className="gm-homeline" href="/games"><span className="gm-dot ab-memory" aria-hidden="true" /><span className="grow">جديد: ألعاب قصيرة تتحدى بها أقاربك</span><b>جرّب</b></a>;
  return null;
}
