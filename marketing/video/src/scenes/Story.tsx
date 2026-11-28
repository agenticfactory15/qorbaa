import React from 'react';
import { AbsoluteFill, Easing, interpolate, useCurrentFrame, useVideoConfig } from 'remotion';
import { Phone, SCREEN } from '../components/Phone';
import { Chip, Screens, Shot } from '../components/Screens';
import { C, F } from '../theme';
import { ar, mix, money, p, polar, popIn, rnd } from '../lib';

// Scenes 3–7 (27 – 93.6 s): one journey with the same invented family.
// 3 news scattered in group chats → one feed; 4 a distant cousin found in the tree;
// 5 games with him (brain workout, one-to-one, branch against branch); 6 a gathering;
// 7 the family carrying a relative's need together, then a bill, with his privacy kept.
const ASPECT = SCREEN.h / SCREEN.w;
const PHONE_SCALE = 0.88;

const SHOTS: Shot[] = [
  { src: 'screens/tree.png', at: 0 },
  { src: 'screens/feed.png', at: 42.35 },
  { src: 'screens/feed2.png', at: 44.6 },
  { src: 'screens/cousin.png', at: 46.3 },
  { src: 'screens/kinship.png', at: 49.35 },
  { src: 'screens/games.png', at: 55.1 },
  { src: 'screens/play.png', at: 58.3 },
  { src: 'screens/champions.png', at: 59.6 },
  { src: 'screens/teams.png', at: 62.0 },
  { src: 'screens/challenge.png', at: 63.8 },
  { src: 'screens/gathering.png', at: 69.4 },
  { src: 'screens/gatheringOk.png', at: 71.6 },
  { src: 'screens/ihsan.png', at: 75.0 },
  { src: 'screens/case0.png', at: 80.4 },
  { src: 'screens/case1.png', at: 82.6 },
  { src: 'screens/case2.png', at: 83.6 },
  { src: 'screens/case3.png', at: 84.6 },
  { src: 'screens/case4.png', at: 85.6 },
  { src: 'screens/bill.png', at: 88.2 },
];

const MARKS = [
  { at: 49.9, until: 53.0, x: 0.2, y: 0.33, w: 0.6, h: 0.135 }, // «يلتقي الخطان عند مبارك، جدك السادس»
  { at: 52.3, until: 54.9, x: 0.03, y: 0.905, w: 0.46, h: 0.085, color: C.primary }, // ماجد at the end of his line
  { at: 59.9, until: 61.85, x: 0.03, y: 0.185, w: 0.94, h: 0.545, color: C.primary }, // «الأفراد» on فردًا لفرد
  { at: 62.25, until: 63.6, x: 0.03, y: 0.37, w: 0.94, h: 0.45, color: C.primary }, // «الأسر» on أسرة لأسرة
  { at: 64.3, until: 67.3, x: 0.03, y: 0.58, w: 0.94, h: 0.2 }, // «ماذا بعد؟ اتصل به»
  { at: 71.9, until: 74.2, x: 0.03, y: 0.42, w: 0.94, h: 0.085 }, // date and place
  { at: 80.7, until: 87.6, x: 0.03, y: 0.075, w: 0.94, h: 0.17 }, // the case and its bar
  { at: 89.0, until: 93.0, x: 0.03, y: 0.315, w: 0.94, h: 0.21 }, // the bill
];

// ---- 3 · group chats (generic, not any real messenger)
interface Msg { at: number; who: string; text: string; side: 0 | 1; color: string }
const GROUPS = [
  { name: 'قروب العائلة الكبير', members: 214, x: 160, y: 300, rot: -4 },
  { name: 'عيال العم', members: 38, x: 300, y: 690, rot: 3 },
  { name: 'الأخوال والخالات', members: 52, x: 130, y: 1060, rot: -2 },
];
const MSGS: Msg[][] = [
  [
    { at: 27.7, who: 'خالد', text: 'تخرّج عبدالعزيز من الطب الحمد لله 🎓', side: 0, color: C.goldDark },
    { at: 28.6, who: 'تركي', text: 'ألف مبروك!', side: 1, color: C.primaryDark },
    { at: 38.0, who: 'سارة', text: 'مين اللي تخرّج؟ 🙈', side: 0, color: C.kinDark },
    { at: 39.0, who: 'أبو ناصر', text: '📷 صورة', side: 1, color: C.goldDark },
    { at: 40.2, who: 'حمد', text: 'وش صار على موعد الزواج؟', side: 0, color: C.primaryDark },
  ],
  [
    { at: 29.3, who: 'ماجد', text: 'باشرت عملي الجديد 🤲', side: 0, color: C.kinDark },
    { at: 38.5, who: 'فهد', text: 'مبروك يا بطل', side: 1, color: C.goldDark },
    { at: 39.6, who: 'عمر', text: 'تم حذف هذه الرسالة', side: 0, color: C.mutedDark },
    { at: 40.8, who: 'ناصر', text: 'أحد عنده رقم أبو سعد؟', side: 1, color: C.primaryDark },
  ],
  [
    { at: 30.1, who: 'فهد', text: 'زواج سعد ١٤ رجب، حياكم 🤍', side: 0, color: C.goldDark },
    { at: 38.8, who: 'نورة', text: 'متى بالضبط؟', side: 1, color: C.kinDark },
    { at: 40.0, who: 'ريم', text: 'رزق تركي ببنت ما شاء الله', side: 0, color: C.primaryDark },
    { at: 41.2, who: 'لولوة', text: 'ما وصلني الخبر!', side: 1, color: C.goldDark },
  ],
];

const ChatCard: React.FC<{ g: (typeof GROUPS)[number]; msgs: Msg[]; t: number; i: number }> = ({ g, msgs, t, i }) => {
  const enter = popIn(t, 27.3 + i * 0.35, 0.5);
  const away = p(t, 31.2, 31.8) * (1 - p(t, 37.5, 38.0)); // step aside for «أرحامك هم شبكتك»
  const suck = p(t, 41.9, 42.6, Easing.in(Easing.cubic));
  const shake = t > 38 && t < 41.9 ? Math.sin(t * 9 + i) * 3 : 0;
  const visible = msgs.filter(m => t >= m.at).slice(-3);
  const unread = Math.floor(interpolate(t, [27.3, 42], [12 + i * 30, 180 + i * 97], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' }));
  const tx = mix(g.x, 540 - 380, suck) + shake;
  const ty = mix(g.y, 820, suck);
  return (
    <div
      dir="rtl"
      style={{
        position: 'absolute', left: tx, top: ty, width: 760, borderRadius: 40, background: C.surfaceDark,
        border: `2px solid ${C.lineDark}`, boxShadow: '0 30px 80px rgba(0,0,0,0.5)', overflow: 'hidden',
        transform: `rotate(${g.rot * (1 - suck)}deg) scale(${Math.min(1, enter) * mix(1, 0.15, suck) * mix(1, 0.86, away)})`,
        opacity: Math.min(1, enter) * (1 - suck * 0.9) * mix(1, 0.18, away), fontFamily: F.sans,
      }}
    >
      <div style={{ display: 'flex', alignItems: 'center', gap: 20, padding: '22px 28px', borderBottom: `2px solid ${C.lineDark}` }}>
        <div style={{ width: 64, height: 64, borderRadius: '50%', background: C.lineDark, display: 'flex', alignItems: 'center', justifyContent: 'center', color: C.mutedDark, fontSize: 34 }}>👥</div>
        <div style={{ flex: 1 }}>
          <div style={{ color: C.inkDark, fontSize: 38, fontWeight: 700 }}>{g.name}</div>
          <div style={{ color: C.mutedDark, fontSize: 28 }}>{ar(g.members)} عضوًا</div>
        </div>
        <div style={{ background: C.goldDark, color: C.night, fontWeight: 700, fontSize: 30, borderRadius: 30, padding: '4px 18px' }}>{ar(unread)}</div>
      </div>
      <div style={{ padding: '18px 26px 24px', minHeight: 210, display: 'flex', flexDirection: 'column', gap: 12 }}>
        {visible.map(m => {
          const a = popIn(t, m.at, 0.35);
          return (
            <div key={m.at} style={{ alignSelf: m.side ? 'flex-end' : 'flex-start', maxWidth: '82%', background: m.side ? '#22332F' : C.night, borderRadius: 26, padding: '10px 22px', transform: `scale(${a})`, opacity: Math.min(1, a) }}>
              <div style={{ color: m.color, fontSize: 26, fontWeight: 700 }}>{m.who}</div>
              <div style={{ color: m.text.startsWith('تم حذف') ? C.mutedDark : C.inkDark, fontSize: 34, fontStyle: m.text.startsWith('تم حذف') ? 'italic' : 'normal' }}>{m.text}</div>
            </div>
          );
        })}
      </div>
    </div>
  );
};

// ---- «أرحامك هم شبكتك»: a network that is already there
const NET = Array.from({ length: 26 }, (_, i) => {
  const ring = i < 8 ? 210 : i < 17 ? 350 : 470;
  const deg = (i * 137.5) % 360;
  const pt = polar(540, 860, ring + rnd(`n${i}`, -30, 30), deg);
  return { ...pt, letter: 'خعتحمسنفرلهجبأ'[i % 14]!, color: [C.goldDark, C.kinDark, C.primaryDark][i % 3]! };
});

const Network: React.FC<{ t: number }> = ({ t }) => {
  const on = p(t, 31.5, 32.0) * (1 - p(t, 37.4, 37.9));
  if (on <= 0) return null;
  const zero = p(t, 31.6, 32.0) * (1 - p(t, 34.6, 35.0));
  const strike = p(t, 34.0, 34.5);
  const bloom = (i: number) => popIn(t, 35.35 + i * 0.035, 0.4);
  return (
    <AbsoluteFill style={{ opacity: on }}>
      <svg width={1080} height={1920} style={{ position: 'absolute' }}>
        {NET.map((n, i) => {
          const k = p(t, 35.35 + i * 0.035, 35.75 + i * 0.035);
          const m = NET[(i + 5) % NET.length]!;
          return (
            <g key={i} opacity={0.5}>
              <line x1={540} y1={860} x2={mix(540, n.x, k)} y2={mix(860, n.y, k)} stroke={n.color} strokeWidth={2.5} />
              {i % 2 === 0 && <line x1={n.x} y1={n.y} x2={mix(n.x, m.x, k)} y2={mix(n.y, m.y, k)} stroke={C.lineDark} strokeWidth={2} />}
            </g>
          );
        })}
      </svg>
      {NET.map((n, i) => {
        const s = bloom(i);
        return (
          <div key={i} style={{ position: 'absolute', left: n.x - 40, top: n.y - 40, width: 80, height: 80, borderRadius: '50%', background: n.color, transform: `scale(${s})`, opacity: Math.min(1, s), display: 'flex', alignItems: 'center', justifyContent: 'center', fontFamily: F.sans, fontWeight: 700, fontSize: 38, color: C.night }}>
            {n.letter}
          </div>
        );
      })}
      <div style={{ position: 'absolute', left: 540 - 90, top: 860 - 90, width: 180, height: 180, borderRadius: '50%', background: C.paper, display: 'flex', alignItems: 'center', justifyContent: 'center', boxShadow: `0 0 0 14px ${C.primaryDark}44, 0 0 70px ${C.primaryDark}88`, transform: `scale(${popIn(t, 31.6, 0.5)})` }}>
        <span style={{ fontFamily: F.display, fontWeight: 700, fontSize: 60, color: C.primary }}>أنت</span>
      </div>
      {/* starting from zero? no */}
      <div dir="rtl" style={{ position: 'absolute', top: 1090, width: '100%', textAlign: 'center', opacity: zero, fontFamily: F.sans }}>
        <span style={{ position: 'relative', display: 'inline-block', fontSize: 50, fontWeight: 700, color: C.mutedDark, background: C.surfaceDark, borderRadius: 40, padding: '8px 34px' }}>
          شبكة جديدة · {ar(0)} متابع
          <span style={{ position: 'absolute', left: 20, right: 20, top: '52%', height: 6, background: C.goldDark, transformOrigin: 'right', transform: `scaleX(${strike})`, borderRadius: 4 }} />
        </span>
      </div>
      <div dir="rtl" style={{ position: 'absolute', top: 1380, width: '100%', textAlign: 'center', fontFamily: F.sans, fontWeight: 700, fontSize: 92, color: C.inkDark, opacity: p(t, 35.4, 35.8), transform: `translateY(${(1 - p(t, 35.4, 35.8)) * 20}px)` }}>
        أرحامك هم <span style={{ color: C.goldDark }}>شبكتك</span>
      </div>
    </AbsoluteFill>
  );
};

// ---- 7 · contributions flowing in (amounts are invented)
const GIFTS = [
  { at: 82.45, amount: 1200, from: -1 },
  { at: 83.45, amount: 1500, from: 1 },
  { at: 84.45, amount: 1400, from: -1 },
  { at: 85.45, amount: 900, from: 1 },
];

const Gift: React.FC<{ t: number; g: (typeof GIFTS)[number] }> = ({ t, g }) => {
  const k = p(t, g.at - 0.5, g.at, Easing.out(Easing.cubic));
  const gone = p(t, g.at + 0.1, g.at + 0.45);
  if (k <= 0 || gone >= 1) return null;
  const x = mix(g.from < 0 ? -640 : 1080, 540 - 320, k);
  return (
    <div dir="rtl" style={{ position: 'absolute', left: x, top: 330, width: 640, whiteSpace: 'nowrap', textAlign: 'center', opacity: 1 - gone, transform: `scale(${mix(1, 0.6, gone)})` }}>
      <span style={{ display: 'inline-block', fontFamily: F.sans, fontWeight: 700, fontSize: 44, color: C.night, background: C.goldDark, borderRadius: 50, padding: '10px 30px', boxShadow: '0 14px 40px rgba(0,0,0,0.45)' }}>
        قريب ساهم بـ {money(g.amount)} ر.س
      </span>
    </div>
  );
};

export const Story: React.FC = () => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const t = frame / fps;

  // The phone: leaves for the chats, comes back holding the feed, stays for the journey.
  const out = p(t, 27.0, 27.5, Easing.in(Easing.cubic)) * (1 - p(t, 42.1, 42.8, Easing.out(Easing.cubic)));
  const scale = mix(1, PHONE_SCALE, p(t, 27.0, 27.5)) * mix(1, 0.2, out);
  const phoneOpacity = 1 - out;
  const warm = p(t, 74.4, 75.6); // Ihsan: a calmer, warmer light

  return (
    <AbsoluteFill style={{ background: `radial-gradient(ellipse at 50% 42%, ${C.paperDark} 0%, ${C.night} 72%)` }}>
      <AbsoluteFill style={{ opacity: warm, background: `radial-gradient(ellipse at 50% 38%, #2A2416 0%, ${C.night} 75%)` }} />
      {GROUPS.map((g, i) => (t > 27 && t < 42.8 ? <ChatCard key={i} g={g} msgs={MSGS[i]!} t={t} i={i} /> : null))}
      <Network t={t} />

      <Phone opacity={phoneOpacity} scale={scale}>
        <Screens shots={SHOTS} marks={MARKS} screenAspect={ASPECT} />
      </Phone>

      {/* film labels: what the narrator points at, outside the app */}
      <Chip at={42.5} until={46.0} y={86} tone="green">كل أخبار أقاربك في مكان واحد</Chip>
      <Chip at={49.68} until={54.8} y={86}>ابن عمك من جدك السادس</Chip>
      <Chip at={56.1} until={58.2} y={86} tone="plain">ألعاب منتقاة بعناية</Chip>
      <Chip at={58.35} until={59.5} y={86} tone="green">تمرين للعقل</Chip>
      <Chip at={59.65} until={61.9} y={86}>تنافس فردي: فرد لفرد</Chip>
      <Chip at={62.05} until={63.7} y={86} tone="green">تنافس الأسر: أسرة لأسرة</Chip>
      <Chip at={64.2} until={67.4} y={86}>بعد اللعب... «اتصل به»</Chip>
      <Chip at={67.8} until={69.3} y={86} tone="plain">ودّك تشوفهم على الواقع؟</Chip>
      <Chip at={69.6} until={71.5} y={86} tone="green">بادر بلقاء واستطلع الأيام</Chip>
      <Chip at={71.7} until={74.3} y={86}>الموعد والمكان والحضور</Chip>
      <Chip at={77.7} until={80.2} y={86} tone="plain">الحاجة تُعرض دون اسم صاحبها</Chip>
      <Chip at={86.0} until={88.0} y={86}>✓ اكتملت المساهمات</Chip>
      <Chip at={90.7} until={93.2} y={86} tone="green">«قريب لك»... دون اسم، حفظًا لكرامته</Chip>
      {GIFTS.map(g => <Gift key={g.at} t={t} g={g} />)}
    </AbsoluteFill>
  );
};
