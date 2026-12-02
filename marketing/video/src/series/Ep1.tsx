import React from 'react';
import { AbsoluteFill, Audio, Easing, Img, interpolate, Sequence, staticFile, useCurrentFrame, useVideoConfig } from 'remotion';
import { Mark } from '../components/Mark';
import { Phone, SCREEN } from '../components/Phone';
import { Chip, Screens, type Mark as Ring, type Shot } from '../components/Screens';
import { ar, mix, p, popIn, polar } from '../lib';
import { C, F, H, W } from '../theme';
import { EP1_CUES, EP1_SFX, EP1_VOICE } from './ep1';

// Episode 1 of «تعرّف على قربى» (storyboard: marketing/series/STORYBOARD.md). Real screens of the app, captured by
// capture/series1.mjs with the invented family «آل الوادي» (D-057). Absolute film time t in seconds throughout.
const S = (name: string) => `series/ep1/${name}.png`;
const ASPECT = SCREEN.h / SCREEN.w;
const useT = () => { const f = useCurrentFrame(); const { fps } = useVideoConfig(); return f / fps; };
const vis = (t: number, a: number, b: number, fade = 0.4) => p(t, a, a + fade) * (1 - p(t, b - fade, b));

/** The step badge at the top: a big numeral and its words. */
const Step: React.FC<{ n: number; text: string; at: number; until: number }> = ({ n, text, at, until }) => {
  const t = useT();
  const a = vis(t, at, until, 0.35);
  if (a <= 0) return null;
  const s = popIn(t, at, 0.5);
  return (
    <div dir="rtl" style={{ position: 'absolute', top: 18, left: 0, right: 0, display: 'flex', justifyContent: 'center', alignItems: 'center', gap: 22, opacity: a }}>
      <div style={{ width: 96, height: 96, borderRadius: 48, background: C.goldDark, color: C.night, fontFamily: F.display, fontSize: 64, display: 'flex', alignItems: 'center', justifyContent: 'center', transform: `scale(${s})` }}>{ar(n)}</div>
      <div style={{ fontFamily: F.sans, fontWeight: 700, fontSize: 52, color: C.inkDark }}>{text}</div>
    </div>
  );
};

/** The phone, moved and scaled around its centre. */
const PhoneAt: React.FC<{ at: number; until: number; shots: Shot[]; rings?: Ring[]; scale?: (t: number) => number; dx?: (t: number) => number }> = ({ at, until, shots, rings, scale, dx }) => {
  const t = useT();
  const a = vis(t, at, until, 0.45);
  if (a <= 0) return null;
  const k = scale ? scale(t) : 1;
  return (
    <div style={{ position: 'absolute', inset: 0, transform: `translateX(${dx ? dx(t) : 0}px) translateY(${(1 - a) * 60}px) scale(${k})`, transformOrigin: '540px 840px' }}>
      <Phone opacity={a}><Screens shots={shots} marks={rings} screenAspect={ASPECT} /></Phone>
    </div>
  );
};

const Intro: React.FC = () => {
  const t = useT();
  if (t > 5.4) return null;
  const out = 1 - p(t, 4.6, 5.3);
  const d = [p(t, 0.1, 1.1), p(t, 0.3, 1.3), p(t, 0.5, 1.5)] as [number, number, number];
  return (
    <AbsoluteFill style={{ opacity: out }}>
      <Mark size={300} x={540} y={640} draw={d} dot={p(t, 1.2, 1.6)} />
      <div style={{ position: 'absolute', top: 860, left: 0, right: 0, textAlign: 'center', fontFamily: F.display, fontSize: 300, color: C.goldDark, transform: `scale(${popIn(t, 1.5, 0.6)})` }}>{ar(3)}</div>
      <div dir="rtl" style={{ position: 'absolute', top: 1230, left: 60, right: 60, textAlign: 'center', fontFamily: F.sans, fontWeight: 700, fontSize: 72, color: C.inkDark, opacity: p(t, 2.0, 2.6) }}>مجتمع عائلتك في ثلاث خطوات</div>
    </AbsoluteFill>
  );
};

/** «ملف GEDCOM أو Excel»: a file card flies in and opens into the branches of a tree. */
const FileToTree: React.FC<{ at: number; until: number }> = ({ at, until }) => {
  const t = useT();
  const a = vis(t, at, until, 0.3);
  if (a <= 0) return null;
  const fly = p(t, at, at + 0.8, Easing.out(Easing.cubic));
  const grow = p(t, at + 0.7, at + 1.8);
  const nodes: { x: number; y: number; g: number }[] = [];
  const gens = [1, 2, 4, 7];
  gens.forEach((n, g) => { for (let i = 0; i < n; i++) nodes.push({ x: 540 + (i - (n - 1) / 2) * (760 / Math.max(n, 2)), y: 560 + g * 230, g }); });
  return (
    <AbsoluteFill style={{ opacity: a }}>
      <div style={{ position: 'absolute', left: mix(780, 420, fly), top: mix(1400, 300, fly), width: 240, height: 300, borderRadius: 24, background: C.surface, boxShadow: '0 30px 80px rgba(0,0,0,0.5)', transform: `scale(${mix(1, 0.4, grow)}) rotate(${mix(-8, 0, fly)}deg)`, opacity: 1 - p(t, at + 1.2, at + 1.6), display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 10, fontFamily: F.sans }}>
        <div style={{ fontSize: 46, fontWeight: 700, color: C.primary }}>.ged</div><div style={{ fontSize: 38, color: C.muted }}>.xlsx</div>
      </div>
      <svg width={W} height={H} style={{ position: 'absolute', inset: 0 }}>
        {nodes.map((n, i) => {
          const parent = nodes.find(m => m.g === n.g - 1 && Math.abs(m.x - n.x) === Math.min(...nodes.filter(z => z.g === n.g - 1).map(z => Math.abs(z.x - n.x))));
          const k = p(t, at + 0.8 + n.g * 0.25, at + 1.2 + n.g * 0.25);
          return (
            <g key={i} opacity={k}>
              {parent && <line x1={parent.x} y1={parent.y} x2={mix(parent.x, n.x, k)} y2={mix(parent.y, n.y, k)} stroke={C.kinDark} strokeWidth={6} />}
              <circle cx={n.x} cy={n.y} r={26 * k} fill={n.g === 0 ? C.goldDark : C.primaryDark} />
            </g>
          );
        })}
      </svg>
      <div dir="rtl" style={{ position: 'absolute', top: 1500, left: 0, right: 0, textAlign: 'center', fontFamily: F.sans, fontWeight: 700, fontSize: 54, color: C.inkDark, opacity: p(t, at + 1.4, at + 1.9) }}>من ملف… إلى شجرة في قُربى</div>
    </AbsoluteFill>
  );
};

/** One family link reaching many phones, each lighting a place in the family. */
const Fanout: React.FC<{ at: number; until: number }> = ({ at, until }) => {
  const t = useT();
  const a = vis(t, at, until, 0.35);
  if (a <= 0) return null;
  const n = 12;
  return (
    <AbsoluteFill style={{ opacity: a }}>
      <svg width={W} height={H} style={{ position: 'absolute', inset: 0 }}>
        {Array.from({ length: n }, (_, i) => {
          const q = polar(540, 820, 420, -90 + (360 / n) * i);
          const k = p(t, at + 0.3 + i * 0.12, at + 0.8 + i * 0.12);
          return (
            <g key={i}>
              <line x1={540} y1={820} x2={mix(540, q.x, k)} y2={mix(820, q.y, k)} stroke={C.goldDark} strokeWidth={4} strokeDasharray="10 12" opacity={0.8} />
              <rect x={q.x - 34} y={q.y - 56} width={68} height={112} rx={14} fill={k > 0.95 ? C.primaryDark : C.surfaceDark} stroke={C.lineDark} strokeWidth={3} opacity={k} />
              <circle cx={q.x} cy={q.y} r={14 * k} fill={C.goldDark} />
            </g>
          );
        })}
      </svg>
      <div style={{ position: 'absolute', left: 540 - 130, top: 820 - 130, width: 260, height: 260, borderRadius: 130, background: C.goldDark, display: 'flex', alignItems: 'center', justifyContent: 'center', transform: `scale(${popIn(t, at, 0.5)})` }}>
        <span dir="ltr" style={{ fontFamily: F.sans, fontWeight: 700, fontSize: 40, color: C.night }}>/f/alwadi</span>
      </div>
      <div dir="rtl" style={{ position: 'absolute', top: 1380, left: 0, right: 0, textAlign: 'center', fontFamily: F.sans, fontWeight: 700, fontSize: 56, color: C.inkDark, opacity: p(t, at + 0.8, at + 1.3) }}>رابط واحد للعائلة كلها</div>
    </AbsoluteFill>
  );
};

/** «أكبر من شجرة»: real screens around the family page. */
const Bigger: React.FC<{ at: number; until: number }> = ({ at, until }) => {
  const t = useT();
  const a = vis(t, at, until, 0.4);
  if (a <= 0) return null;
  const cards: { src: string; label: string; x: number; y: number; r: number; d: number }[] = [
    { src: 'screens/tree.png', label: 'الشجرة', x: 40, y: 230, r: -6, d: 0.6 },
    { src: 'screens/kinship.png', label: 'صلة القرابة', x: 760, y: 260, r: 6, d: 1.6 },
    { src: 'screens/feed.png', label: 'أخبار الأقارب', x: 30, y: 1000, r: 5, d: 2.8 },
    { src: 'screens/printNow.png', label: 'شجرة مطبوعة', x: 770, y: 1030, r: -5, d: 4.0 },
  ];
  return (
    <AbsoluteFill style={{ opacity: a }}>
      {cards.map(c => {
        const k = popIn(t, at + c.d, 0.6);
        return (
          <div key={c.src} style={{ position: 'absolute', left: c.x, top: c.y, width: 280, transform: `rotate(${c.r}deg) scale(${k})`, opacity: Math.min(1, k) }}>
            <Img src={staticFile(c.src)} style={{ width: 280, height: 470, objectFit: 'cover', objectPosition: 'top', borderRadius: 28, boxShadow: '0 24px 60px rgba(0,0,0,0.55)', border: `4px solid ${C.lineDark}` }} />
            <div dir="rtl" style={{ marginTop: 12, textAlign: 'center', fontFamily: F.sans, fontWeight: 700, fontSize: 38, color: C.goldDark }}>{c.label}</div>
          </div>
        );
      })}
    </AbsoluteFill>
  );
};

/** Many hands adding to the tree: contributions fly in from the edges to the family's tree. */
const Together: React.FC<{ at: number; until: number }> = ({ at, until }) => {
  const t = useT();
  const a = vis(t, at, until, 0.4);
  if (a <= 0) return null;
  const items = ['مولود جديد', 'تصحيح سنة', 'ذكرى عن الجد', 'سيرة', 'فرع جديد', 'صورة'];
  return (
    <AbsoluteFill style={{ opacity: a }}>
      <Mark size={380} x={540} y={820} spread={mix(0.9, 1.15, p(t, at, at + 4))} spin={(t - at) * 6} />
      {items.map((s, i) => {
        const ang = -90 + i * 60;
        const from = polar(540, 820, 900, ang), to = polar(540, 820, 360, ang);
        const k = p(t, at + 0.4 + i * 0.55, at + 1.2 + i * 0.55, Easing.out(Easing.cubic));
        return (
          <div key={s} dir="rtl" style={{ position: 'absolute', left: mix(from.x, to.x, k) - 150, top: mix(from.y, to.y, k) - 40, width: 300, textAlign: 'center', opacity: k }}>
            <span style={{ fontFamily: F.sans, fontWeight: 700, fontSize: 38, color: C.night, background: i % 2 ? C.primaryDark : C.goldDark, padding: '10px 26px', borderRadius: 40 }}>+ {s}</span>
          </div>
        );
      })}
      <div dir="rtl" style={{ position: 'absolute', top: 1360, left: 0, right: 0, textAlign: 'center', fontFamily: F.display, fontSize: 84, color: C.inkDark, opacity: p(t, at + 3.5, at + 4.2) }}>ابنوها معًا</div>
    </AbsoluteFill>
  );
};

const Finale: React.FC<{ at: number }> = ({ at }) => {
  const t = useT();
  const a = p(t, at, at + 0.6);
  if (a <= 0) return null;
  const d = [p(t, at, at + 1), p(t, at + 0.2, at + 1.2), p(t, at + 0.4, at + 1.4)] as [number, number, number];
  return (
    <AbsoluteFill style={{ opacity: a }}>
      <Mark size={420} x={540} y={760} draw={d} dot={p(t, at + 1.1, at + 1.5)} />
      <div dir="rtl" style={{ position: 'absolute', top: 1060, left: 0, right: 0, textAlign: 'center', fontFamily: F.display, fontSize: 120, color: C.inkDark, opacity: p(t, at + 1.3, at + 2) }}>قُربى</div>
      <div dir="rtl" style={{ position: 'absolute', top: 1230, left: 0, right: 0, textAlign: 'center', fontFamily: F.sans, fontWeight: 700, fontSize: 64, color: C.goldDark, opacity: p(t, at + 3.2, at + 3.9) }}>قُربى تقرّبنا</div>
    </AbsoluteFill>
  );
};

const Captions: React.FC = () => {
  const t = useT();
  const cue = EP1_CUES.find(c => t >= c.from - 0.05 && t < c.to + 0.2);
  if (!cue) return null;
  const a = interpolate(t, [cue.from - 0.05, cue.from + 0.12, cue.to + 0.05, cue.to + 0.2], [0, 1, 1, 0], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' });
  return (
    <div dir="rtl" style={{ position: 'absolute', left: 60, right: 60, top: 1720, transform: 'translateY(-50%)', opacity: a, textAlign: 'center', fontFamily: F.sans, fontWeight: 600, fontSize: 46, lineHeight: 1.45, color: C.inkDark }}>
      <span style={{ background: 'rgba(13,20,18,0.72)', padding: '6px 22px', borderRadius: 18, boxDecorationBreak: 'clone', WebkitBoxDecorationBreak: 'clone' }}>{cue.text}</span>
    </div>
  );
};

// Highlight rings on the screens (fractions of the screen), timed to the voice.
const opt = (at: number, y: number, h = 0.085): Ring => ({ at, until: at + 1.0, x: 0.02, y, w: 0.96, h });

export const Episode1: React.FC = () => {
  const { fps } = useVideoConfig();
  return (
    <AbsoluteFill style={{ background: C.night }}>
      <Intro />
      {/* ١ عرّف عائلتك */}
      <Step n={1} text="عرّف عائلتك" at={5.0} until={12.0} />
      <PhoneAt at={5.0} until={12.0} shots={[{ src: S('joinFamily'), at: 5.0 }, { src: S('joinTribe'), at: 8.4 }]} rings={[{ at: 9.2, until: 11.4, x: 0.03, y: 0.56, w: 0.94, h: 0.075 }]} />
      {/* ٢ أضف شجرتك */}
      <Step n={2} text="أضف شجرتك" at={12.0} until={28.2} />
      <PhoneAt at={12.0} until={20.9} shots={[{ src: S('founderStart'), at: 12.0 }, { src: S('founderSource'), at: 14.6 }]}
        rings={[opt(15.6, 0.365), opt(16.6, 0.468), opt(17.6, 0.562), opt(18.6, 0.662), { at: 12.4, until: 14.2, x: 0.03, y: 0.37, w: 0.94, h: 0.075 }]} />
      <FileToTree at={20.6} until={22.8} />
      <PhoneAt at={22.6} until={28.2} shots={[{ src: S('treePhoto'), at: 22.4 }]} rings={[{ at: 23.6, until: 26.8, x: 0.05, y: 0.27, w: 0.9, h: 0.075 }]} />
      {/* ٣ ادعُ عائلتك */}
      <Step n={3} text="ادعُ عائلتك" at={28.4} until={38.2} />
      <PhoneAt at={28.4} until={33.4} shots={[{ src: S('importDone'), at: 28.4 }]} rings={[{ at: 29.6, until: 33.0, x: 0.03, y: 0.69, w: 0.94, h: 0.055 }]} />
      <Fanout at={33.0} until={38.2} />
      {/* أكبر من شجرة */}
      <Chip at={38.6} until={49.2} y={40}>أكبر من شجرة</Chip>
      <PhoneAt at={38.6} until={49.4} shots={[{ src: S('familyPage'), at: 38.6 }]} scale={() => 0.62} />
      <Bigger at={38.8} until={49.4} />
      {/* ابنوها معًا */}
      <Together at={49.6} until={55.6} />
      <PhoneAt at={55.4} until={59.4} shots={[{ src: S('changes'), at: 55.4 }]} />
      {/* الحوكمة */}
      <Chip at={59.4} until={65.2} y={40} tone="green">مرنة · متوازنة · محافظة</Chip>
      <PhoneAt at={59.4} until={78.4} shots={[{ src: S('settings'), at: 59.4 }, { src: S('approvals'), at: 65.4 }, { src: S('changes'), at: 69.2 }]}
        rings={[opt(60.6, 0.23, 0.1), opt(61.8, 0.35, 0.11), opt(63.0, 0.48, 0.1), { at: 66.0, until: 68.8, x: 0.5, y: 0.31, w: 0.46, h: 0.06 }, { at: 69.8, until: 71.8, x: 0.15, y: 0.285, w: 0.7, h: 0.045 }]}
        scale={t => mix(1, 0.86, p(t, 72.3, 73.3))} />
      <Chip at={65.6} until={69.0} y={40}>يوافق الأقارب أو المشرف</Chip>
      <Chip at={69.2} until={72.2} y={40}>سجل التعديلات والاعتراض</Chip>
      <Chip at={72.4} until={78.2} y={40} tone="green">تمكين للجميع · حماية للمحتوى</Chip>
      {/* الختام */}
      <PhoneAt at={78.6} until={82.8} shots={[{ src: S('ready'), at: 78.6 }]} />
      <Finale at={82.6} />
      <Captions />
      {EP1_VOICE.map(v => <Sequence key={v.id} from={Math.round(v.at * fps)} name={`voice ${v.id}`}><Audio src={staticFile(`series/voice/${v.id}.mp3`)} /></Sequence>)}
      {EP1_SFX.map((s, i) => <Sequence key={i} from={Math.round(s.at * fps)}><Audio src={staticFile(s.file)} volume={s.volume} /></Sequence>)}
    </AbsoluteFill>
  );
};
