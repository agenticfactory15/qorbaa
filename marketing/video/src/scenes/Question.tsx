import React from 'react';
import { AbsoluteFill, Easing, interpolate, useCurrentFrame, useVideoConfig } from 'remotion';
import { Mark } from '../components/Mark';
import { C, F } from '../theme';
import { mix, p, popIn, rnd } from '../lib';

// Scene 1 (0 – 10.9 s): «تتوقّع... ممكن الدم يصير موية؟» → silence and a heartbeat →
// «أكيد لا!» → scattered circles gather, connect, and become the قُربى mark →
// «الدم يجمعنا... وهنا قُربى تقرّبنا».
export const LOGO = { x: 540, y: 800, size: 470 };
const N = 30;

interface Dot { x0: number; y0: number; r: number; color: string; tx: number; ty: number; ring: number; a0: number }

export const DOTS: Dot[] = Array.from({ length: N }, (_, i) => {
  const ring = i % 3; // 0 outer (gold), 1 middle (kin), 2 inner (primary)
  const arc = [
    { r: 42, rot: -62, span: 214 / (2 * Math.PI * 42) },
    { r: 30, rot: -22, span: 150 / (2 * Math.PI * 30) },
    { r: 18, rot: 18, span: 88 / (2 * Math.PI * 18) },
  ][ring]!;
  const k = Math.floor(i / 3) / Math.ceil(N / 3 - 1);
  const deg = arc.rot + 360 * arc.span * (0.04 + 0.92 * k);
  const unit = LOGO.size / 100;
  const rad = (deg * Math.PI) / 180;
  // Keep the scattered positions out of the headline band in the middle of the frame.
  let y0 = rnd(`y${i}`, 120, 1800);
  if (y0 > 560 && y0 < 1060) y0 = y0 < 810 ? y0 - 460 : y0 + 460;
  return {
    x0: rnd(`x${i}`, 60, 1020),
    y0,
    r: rnd(`r${i}`, 9, 22),
    color: [C.goldDark, C.kinDark, C.primaryDark][ring]!,
    tx: LOGO.x + arc.r * unit * Math.cos(rad),
    ty: LOGO.y + arc.r * unit * Math.sin(rad),
    ring,
    a0: rnd(`a${i}`, 0.35, 0.85),
  };
});

const WaveFilter: React.FC<{ t: number }> = ({ t }) => (
  <svg width={0} height={0} style={{ position: 'absolute' }}>
    <filter id="water">
      <feTurbulence type="fractalNoise" baseFrequency={`0.012 ${0.05 + 0.01 * Math.sin(t * 3)}`} numOctaves={2} seed={Math.floor(t * 12) % 50} />
      <feDisplacementMap in="SourceGraphic" scale={interpolate(t, [2.6, 3.4, 4.6, 5.2], [0, 16, 16, 0], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' })} />
    </filter>
  </svg>
);

export const Question: React.FC = () => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const t = frame / fps;

  // Dots: drift, a little drifting apart on «موية», a heartbeat pulse, then gather.
  const apart = p(t, 2.5, 4.4) * (1 - p(t, 5.1, 5.4));
  const beat = interpolate(t, [4.45, 4.55, 4.75, 4.85, 5.1], [0, 1, 0.2, 0.7, 0], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' });
  const gather = p(t, 5.15, 7.4, Easing.inOut(Easing.cubic));
  const intoMark = p(t, 8.0, 8.9);
  const linkIn = p(t, 6.6, 7.9);

  const pos = DOTS.map((d, i) => {
    const drift = 1 - gather;
    const dx = Math.sin(t * 0.7 + i) * 14 * drift + (d.x0 - 540) * 0.1 * apart;
    const dy = Math.cos(t * 0.6 + i * 1.7) * 14 * drift + (d.y0 - 960) * 0.1 * apart;
    const g = p(t, 5.15 + (i % 7) * 0.08, 7.2 + (i % 5) * 0.08);
    return { x: mix(d.x0 + dx, d.tx, g), y: mix(d.y0 + dy, d.ty, g) };
  });

  const qOut = p(t, 5.15, 5.5);
  const q1 = p(t, 0.8, 1.3) * (1 - qOut);
  const q2 = p(t, 2.45, 2.85) * (1 - qOut);
  const no = popIn(t, 5.2, 0.5);
  const noOut = p(t, 7.5, 8.1);
  const l1 = p(t, 6.62, 7.0);
  const l2 = p(t, 8.02, 8.45);
  const sceneOut = p(t, 10.4, 10.9);

  return (
    <AbsoluteFill style={{ background: `radial-gradient(ellipse at 50% 42%, ${C.paperDark} 0%, ${C.night} 70%)` }}>
      <WaveFilter t={t} />
      {/* kinship threads while the dots gather */}
      <svg width={1080} height={1920} style={{ position: 'absolute', opacity: linkIn * (1 - intoMark) * 0.55 }}>
        {pos.map((a, i) => {
          const b = pos[(i + 3) % N]!;
          const c = pos[(i + 1) % N]!;
          return (
            <g key={i}>
              <line x1={a.x} y1={a.y} x2={b.x} y2={b.y} stroke={C.primaryDark} strokeWidth={2} />
              {i % 3 === 0 && <line x1={a.x} y1={a.y} x2={c.x} y2={c.y} stroke={C.goldDark} strokeWidth={1.5} />}
            </g>
          );
        })}
      </svg>
      {DOTS.map((d, i) => {
        const s = 1 + beat * 0.35 - intoMark * 0.9;
        const o = (mix(d.a0, 1, gather) - apart * 0.25) * (1 - intoMark);
        return (
          <div
            key={i}
            style={{
              position: 'absolute',
              left: pos[i]!.x - d.r * s,
              top: pos[i]!.y - d.r * s,
              width: 2 * d.r * s,
              height: 2 * d.r * s,
              borderRadius: '50%',
              background: d.color,
              opacity: Math.max(0, o) * (1 - sceneOut),
              boxShadow: `0 0 ${18 + beat * 30}px ${d.color}55`,
            }}
          />
        );
      })}

      {/* the mark forms where the dots met */}
      <Mark
        size={LOGO.size}
        x={LOGO.x}
        y={LOGO.y}
        draw={[p(t, 8.05, 8.9), p(t, 8.15, 9.0), p(t, 8.25, 9.1)]}
        dot={popIn(t, 8.6, 0.5)}
        spin={(1 - p(t, 8.05, 9.4, Easing.out(Easing.cubic))) * 40}
        opacity={1 - sceneOut}
      />

      {/* question */}
      <div dir="rtl" style={{ position: 'absolute', top: 560, width: '100%', textAlign: 'center', fontFamily: F.sans }}>
        <div style={{ opacity: q1, filter: `blur(${(1 - q1) * 8}px)`, fontSize: 66, color: C.mutedDark, fontWeight: 600, transform: `translateY(${-qOut * 40}px)` }}>
          تتوقّع...
        </div>
        <div style={{ opacity: q2, filter: `blur(${(1 - q2) * 10}px)`, marginTop: 40, fontSize: 112, lineHeight: 1.35, color: C.inkDark, fontWeight: 700, transform: `translateY(${(1 - q2) * 20 - qOut * 60}px)` }}>
          ممكن <span style={{ color: C.goldDark }}>الدم</span>
          <br />
          يصير <span style={{ display: 'inline-block', filter: 'url(#water)', color: C.primaryDark }}>موية؟</span>
        </div>
      </div>

      {/* answer */}
      <div
        dir="rtl"
        style={{
          position: 'absolute', top: LOGO.y - 95, width: '100%', textAlign: 'center',
          fontFamily: F.display, fontWeight: 700, fontSize: 150, color: C.goldDark,
          opacity: Math.min(1, no) * (1 - noOut), transform: `scale(${no * (1 - noOut * 0.3)})`,
          textShadow: `0 0 40px ${C.night}`,
        }}
      >
        أكيد لا!
      </div>

      <div dir="rtl" style={{ position: 'absolute', top: 1170, width: '100%', textAlign: 'center', fontFamily: F.sans, fontWeight: 700, color: C.inkDark, opacity: 1 - sceneOut }}>
        <div style={{ fontSize: 78, opacity: l1, transform: `translateY(${(1 - l1) * 24}px)` }}>الدم يجمعنا...</div>
        <div style={{ fontSize: 78, marginTop: 18, opacity: l2, transform: `translateY(${(1 - l2) * 24}px)` }}>
          وهنا <span style={{ fontFamily: F.display, color: C.goldDark, fontSize: 96 }}>قُربى</span> تقرّبنا
        </div>
      </div>
    </AbsoluteFill>
  );
};
