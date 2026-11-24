import { toArabicDigits } from '@qurba/calendar';
import type { FocusView, MeetingStep } from './api';

// «صلة القرابة» (owner's note 2026-11-24, was «الطريق إليه»): the compact box on the person card (D-170) opens the
// detailed page; the detailed page puts the two blood lines side by side under the ancestor they share, generation by
// generation, and says the relation in words. Names come from the server already masked (D-154).

type Person = FocusView['person'];
const num = (n: number) => toArabicDigits(n);

const ancestorOrdinals = {
  m: ['الرابع', 'الخامس', 'السادس', 'السابع', 'الثامن', 'التاسع', 'العاشر'],
  f: ['الرابعة', 'الخامسة', 'السادسة', 'السابعة', 'الثامنة', 'التاسعة', 'العاشرة'],
};

/** «جيل واحد»، «جيلان»، «٣ أجيال»، «١٢ جيلًا». */
export function generations(n: number): string {
  if (n === 1) return 'جيل واحد';
  if (n === 2) return 'جيلان';
  return n <= 10 ? `${num(n)} أجيال` : `${num(n)} جيلًا`;
}

/** The one line on the card. A distant relative is placed by the ancestor you share (D-170); the name is plain text. */
export function compactKinship(p: Person): string {
  const a = p.commonAncestor;
  if (!a) return p.title ?? 'قريب في شجرتك';
  const ordinal = ancestorOrdinals[a.gender][a.generations - 4];
  const noun = a.gender === 'm' ? 'جدّك' : 'جدّتك';
  return `تلتقيان عند ${noun} ${ordinal ?? (a.gender === 'm' ? 'المشترك' : 'المشتركة')}${a.person ? `، ${a.person.name}` : ''}${ordinal ? '' : `، على بُعد ${num(a.generations)} جيلًا منك`}.`;
}

/** Owner's note 2026-11-24: the whole box opens «صلة القرابة»; nothing inside it is a separate link. */
export function KinshipBox({ person, onOpen }: { person: Person; onOpen: () => void }) {
  const text = compactKinship(person);
  if (!person.path.length) return <p className="kinship">{text}</p>;
  return (
    <button type="button" className="kinship kin-box" aria-haspopup="dialog" onClick={onOpen}>
      <span className="kin-box-text">{text}</span>
      <span className="kin-box-more">صلة القرابة <span aria-hidden="true">←</span></span>
    </button>
  );
}

function sentence(p: Person): string {
  const m = p.meeting!;
  const him = m.ancestor.gender === 'f' ? 'ها' : 'ه';
  if (m.up === 0) return `${p.name} من ذريتك، ${p.gender === 'f' ? 'تأتي' : 'يأتي'} بعدك بـ${generations(m.down)}.`;
  if (m.down === 0) return `${p.name} من أصولك، فوقك بـ${generations(m.up)}.`;
  const ancestor = m.ancestor.title ? `${m.ancestor.name}، ${m.ancestor.title}` : m.ancestor.name;
  return `تلتقيان عند ${ancestor}. بينك وبين${him} ${generations(m.up)}، وبين ${p.name} وبين${him} ${generations(m.down)}.`;
}

function Rung({ step, kind }: { step: MeetingStep | undefined; kind?: 'me' | 'them' }) {
  if (!step) return <li className="kin-rung empty" aria-hidden="true" />;
  return (
    <li className={`kin-rung${kind ? ` ${kind}` : ''}`}>
      <b>{step.name}</b>
      {step.title && step.title !== step.name && <small>{step.title}</small>}
    </li>
  );
}

/** The detailed page, opened from the card's box or from «المزيد». */
export function KinshipDetail({ person: p }: { person: Person }) {
  const m = p.meeting;
  const title = p.title ?? 'قريب في شجرتك';
  return (
    <div className="kin-detail flow">
      <section className="kin-hero" aria-label="الصلة باختصار">
        <p className="kin-hero-name">{p.name}</p>
        <p className="kin-hero-title">{title}</p>
        {m && <p className="kin-hero-say">{sentence(p)}</p>}
      </section>

      {m ? (
        <section className="kin-tree" aria-label="خطّا النسب حتى الجد المشترك">
          <div className="kin-top">
            <span className="kin-top-lbl">{m.up === 0 || m.down === 0 ? 'أعلى الخط' : 'يلتقي الخطان عند'}</span>
            <b>{m.ancestor.name}</b>
            {m.ancestor.title && m.ancestor.title !== m.ancestor.name && <small>{m.ancestor.title}</small>}
          </div>
          <div className={`kin-lines${m.up === 0 || m.down === 0 ? ' single' : ''}`}>
            {m.up > 0 && (
              <div className="kin-line">
                <p className="kin-line-h" id="kin-mine">خطّك <small>({generations(m.up)})</small></p>
                <ol aria-labelledby="kin-mine">
                  {m.mine.map(s => <Rung key={s.id} step={s} />)}
                  <Rung step={{ id: 'me', name: 'أنت', gender: 'm', title: null }} kind="me" />
                  {m.down > m.up && Array.from({ length: m.down - m.up }, (_, i) => <Rung key={`gap-${i}`} step={undefined} />)}
                </ol>
              </div>
            )}
            {m.down > 0 && (
              <div className="kin-line">
                <p className="kin-line-h" id="kin-theirs">خطّ {p.name} <small>({generations(m.down)})</small></p>
                <ol aria-labelledby="kin-theirs">
                  {m.theirs.map((s, i) => <Rung key={s.id} step={s} kind={i === m.theirs.length - 1 ? 'them' : undefined} />)}
                  {m.up > m.down && Array.from({ length: m.up - m.down }, (_, i) => <Rung key={`gap-${i}`} step={undefined} />)}
                </ol>
              </div>
            )}
          </div>
        </section>
      ) : (
        <section aria-labelledby="kin-steps-h">
          <p className="gen-lbl" id="kin-steps-h">خطوة بخطوة</p>
          <ol className="kin-steps">
            <li><b>أنت</b></li>
            {p.path.map(s => <li key={s.id}><b>{s.name}</b><small>{s.title}</small></li>)}
          </ol>
        </section>
      )}
      <p className="hint">من روابط مؤكَّدة في الشجرة، بالدم أولًا ثم بالزواج. الألقاب كلها منسوبة إليك.</p>
    </div>
  );
}
