import React from 'react';
import { AbsoluteFill, Easing, Img, interpolate, staticFile, useCurrentFrame, useVideoConfig } from 'remotion';
import { Mark } from '../components/Mark';
import { Phone, SCREEN } from '../components/Phone';
import { C, F } from '../theme';
import { ar, mix, p, polar, popIn, rnd } from '../lib';

// Scene 2 (10.9 – 28 s): «هذي مو مجرد شجرة نحصي أوراقها... هذي أرحام، أنت مركزها!»
// A counted tree turns into the rings of the قُربى mark with «أنت» at the centre; uncles,
// maternal uncles, grandparents, in-laws and relatives from every side take their places;
// then the whole circle settles into the real tree screen of the app.
const O = { x: 540, y: 860 };
const RINGS = [198, 330, 462]; // the mark's r=18/30/42 at 11 px per unit

interface Seg { x1: number; y1: number; x2: number; y2: number; d: number }
const SEGS: Seg[] = [];
const TIPS: Array<{ x: number; y: number }> = [];
(function grow(x: number, y: number, len: number, deg: number, d: number) {
  const e = polar(x, y, len, deg);
  SEGS.push({ x1: x, y1: y, x2: e.x, y2: e.y, d });
  if (d === 5) {
    TIPS.push(e);
    return;
  }
  const bend = 24 + d * 3;
  grow(e.x, e.y, len * 0.74, deg - bend + rnd(`b${x}${d}`, -6, 6), d + 1);
  grow(e.x, e.y, len * 0.74, deg + bend + rnd(`c${y}${d}`, -6, 6), d + 1);
})(540, 1500, 250, -90, 0);

const LEAVES = TIPS.map((tip, i) => {
  const ring = i % 3;
  const deg = (i * 360) / TIPS.length + rnd(`l${i}`, -5, 5) + ring * 7;
  const to = polar(O.x, O.y, RINGS[2 - ring]!, deg);
  return { ...tip, to, deg, ring, color: [C.goldDark, C.kinDark, C.primaryDark][ring]! };
});

interface Group { label: string; at: number; ring: number; deg: number; color: string; n: number }
export const GROUPS: Group[] = [
  { label: 'أعمامك', at: 16.5, ring: 1, deg: -28, color: C.primaryDark, n: 3 },
  { label: 'أخوالك', at: 17.41, ring: 1, deg: -152, color: C.kinDark, n: 3 },
  { label: 'أجدادك', at: 18.28, ring: 0, deg: -90, color: C.goldDark, n: 2 },
  { label: 'أصهارك', at: 19.19, ring: 2, deg: 36, color: C.goldDark, n: 2 },
  { label: 'أقاربك', at: 20.1, ring: 2, deg: 144, color: C.primaryDark, n: 3 },
];

// The viewer's own card on screens/tree.png, as fractions of the screen (measured on the capture).
export const ME_IN_SCREEN = { x: 0.5, y: 0.535, w: 0.92, h: 0.25 };

export const Center: React.FC<{ screen?: string; me?: typeof ME_IN_SCREEN }> = ({ screen = 'screens/tree.png', me = ME_IN_SCREEN }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const t = frame / fps;

  const enter = p(t, 10.5, 11.1);
  const treeGrow = (d: number) => p(t, 10.75 + d * 0.2, 11.15 + d * 0.2);
  const leafIn = p(t, 12.1, 12.6);
  const count = Math.round(interpolate(t, [12.1, 13.4], [0, TIPS.length], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' }));
  const treeOut = p(t, 13.6, 14.2);
  const orbits = p(t, 13.9, 14.9);
  const meIn = popIn(t, 14.72, 0.55);
  const all = p(t, 20.1, 21.0);
  const spin = Math.max(0, t - 13.9) * 1.6;

  // Settling into the phone.
  const toPhone = p(t, 22.35, 23.3, Easing.inOut(Easing.cubic));
  const sc = mix(1, (SCREEN.w / 1080) * 0.92, toPhone);
  const cx = mix(O.x, SCREEN.x + SCREEN.w / 2, toPhone);
  const cy = mix(O.y, SCREEN.y + SCREEN.h * ME_IN_SCREEN.y, toPhone);
  const shotIn = p(t, 22.9, 23.5);
  const orbitOpacity = 1 - p(t, 23.0, 23.5);
  const hi = p(t, 25.25, 25.7);

  const pulse = 1 + 0.06 * Math.sin(Math.max(0, t - 15.3) * 3.2) * p(t, 15.3, 15.9);

  return (
    <AbsoluteFill style={{ opacity: enter, background: `radial-gradient(ellipse at 50% 45%, ${C.paperDark} 0%, ${C.night} 72%)` }}>
      <Phone opacity={toPhone}>
        <Img src={staticFile(screen)} style={{ width: '100%', height: '100%', objectFit: 'cover', opacity: shotIn }} />
        {/* «وأنت في قلبه»: a ring around the viewer's own card */}
        <div
          style={{
            position: 'absolute',
            left: `${(me.x - me.w / 2) * 100}%`,
            top: `${(me.y - me.h / 2) * 100}%`,
            width: `${me.w * 100}%`,
            height: `${me.h * 100}%`,
            borderRadius: 26,
            border: `6px solid ${C.gold}`,
            boxShadow: `0 0 0 ${10 + 14 * (1 - hi)}px ${C.gold}33, 0 0 40px ${C.gold}88`,
            opacity: hi,
            transform: `scale(${mix(1.25, 1, hi)})`,
          }}
        />
      </Phone>

      <div style={{ position: 'absolute', inset: 0, opacity: orbitOpacity }}>
        <div style={{ position: 'absolute', left: 0, top: 0, width: 1080, height: 1920, transformOrigin: `${O.x}px ${O.y}px`, transform: `translate(${cx - O.x}px, ${cy - O.y}px) scale(${sc})` }}>
          {/* the counted tree */}
          <svg width={1080} height={1920} style={{ position: 'absolute', opacity: 1 - treeOut }}>
            {SEGS.map((s, i) => {
              const g = treeGrow(s.d);
              return (
                <line key={i} x1={s.x1} y1={s.y1} x2={mix(s.x1, s.x2, g)} y2={mix(s.y1, s.y2, g)}
                  stroke={C.primaryDark} strokeOpacity={0.8} strokeWidth={Math.max(3, 16 - s.d * 2.6)} strokeLinecap="round" />
              );
            })}
          </svg>
          <div dir="rtl" style={{ position: 'absolute', top: 230, width: '100%', textAlign: 'center', fontFamily: F.sans, fontSize: 44, fontWeight: 600, color: C.mutedDark, opacity: leafIn * (1 - treeOut) }}>
            {ar(count)} ورقة... {ar(count)} اسمًا
          </div>

          {/* the rings of the mark become orbits */}
          <Mark size={1100} x={O.x} y={O.y} stroke={0.55} draw={[orbits, orbits, orbits]} dot={0} spin={spin} arcOpacity={0.45} />

          {/* threads from the centre */}
          <svg width={1080} height={1920} style={{ position: 'absolute' }}>
            {LEAVES.map((l, i) => {
              const k = all * p(t, 20.1 + (i % 8) * 0.06, 20.6 + (i % 8) * 0.06);
              const end = polar(O.x, O.y, RINGS[2 - l.ring]!, l.deg + spin * 0.3);
              return <line key={i} x1={O.x} y1={O.y} x2={mix(O.x, end.x, k)} y2={mix(O.y, end.y, k)} stroke={l.color} strokeOpacity={0.28} strokeWidth={2} />;
            })}
            {GROUPS.map((g, gi) =>
              Array.from({ length: g.n }, (_, j) => {
                const k = p(t, g.at, g.at + 0.45);
                const e = polar(O.x, O.y, RINGS[g.ring]!, g.deg + (j - (g.n - 1) / 2) * (g.ring === 0 ? 18 : 11) + spin * 0.3);
                return <line key={`${gi}-${j}`} x1={O.x} y1={O.y} x2={mix(O.x, e.x, k)} y2={mix(O.y, e.y, k)} stroke={g.color} strokeOpacity={0.6} strokeWidth={3} />;
              }),
            )}
          </svg>

          {/* leaves: on the tree, then flying to the rings */}
          {LEAVES.map((l, i) => {
            const end = polar(O.x, O.y, RINGS[2 - l.ring]!, l.deg + spin * 0.3);
            const f = p(t, 13.6 + (i % 6) * 0.05, 14.7 + (i % 6) * 0.05, Easing.inOut(Easing.cubic));
            const x = mix(l.x, end.x, f);
            const y = mix(l.y, end.y, f);
            const r = mix(13, 11, f) * (1 + all * 0.25);
            return (
              <div key={i} style={{ position: 'absolute', left: x - r, top: y - r, width: 2 * r, height: 2 * r, borderRadius: '50%', background: l.color, opacity: leafIn * mix(0.9, 0.55 + all * 0.45, f) }} />
            );
          })}

          {/* named groups */}
          {GROUPS.map((g, gi) => {
            const s = popIn(t, g.at, 0.5);
                        const lab = polar(O.x, O.y, RINGS[g.ring]! + (g.ring === 0 ? 78 : 92), g.deg + spin * 0.3);
            return (
              <React.Fragment key={gi}>
                {Array.from({ length: g.n }, (_, j) => {
                  const e = polar(O.x, O.y, RINGS[g.ring]!, g.deg + (j - (g.n - 1) / 2) * (g.ring === 0 ? 18 : 11) + spin * 0.3);
                  const r = 30 * s;
                  return (
                    <div key={j} style={{ position: 'absolute', left: e.x - r, top: e.y - r, width: 2 * r, height: 2 * r, borderRadius: '50%', background: g.color, border: `5px solid ${C.night}`, boxShadow: `0 0 26px ${g.color}66` }} />
                  );
                })}
                <div
                  dir="rtl"
                  style={{
                    position: 'absolute', left: lab.x - 150, top: lab.y - 36, width: 300, textAlign: 'center',
                    opacity: Math.min(1, s), transform: `scale(${s})`,
                  }}
                >
                  <span style={{ fontFamily: F.sans, fontWeight: 700, fontSize: 46, color: C.inkDark, background: `${C.surfaceDark}EE`, border: `2px solid ${g.color}88`, borderRadius: 40, padding: '6px 26px' }}>
                    {g.label}
                  </span>
                </div>
                              </React.Fragment>
            );
          })}

          {/* «أنت» */}
          <div
            style={{
              position: 'absolute', left: O.x - 92, top: O.y - 92, width: 184, height: 184, borderRadius: '50%',
              background: C.paper, display: 'flex', alignItems: 'center', justifyContent: 'center',
              transform: `scale(${meIn * pulse})`, opacity: Math.min(1, meIn),
              boxShadow: `0 0 0 14px ${C.primaryDark}55, 0 0 0 30px ${C.primaryDark}22, 0 0 80px ${C.primaryDark}88`,
            }}
          >
            <span style={{ fontFamily: F.display, fontWeight: 700, fontSize: 64, color: C.primary }}>أنت</span>
          </div>
        </div>
      </div>
    </AbsoluteFill>
  );
};
