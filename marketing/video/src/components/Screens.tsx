import React from 'react';
import { Easing, Img, interpolate, staticFile, useCurrentFrame, useVideoConfig } from 'remotion';
import { C, F } from '../theme';
import { mix, p } from '../lib';

// Real app screens (public/screens, captured by capture/shoot.mjs) shown one after another inside
// the phone, with short cross-fades, optional slow scrolling of a long capture, and highlights.
export interface Shot {
  src: string;
  at: number; // seconds
  scroll?: { from: number; to: number; start: number; end: number }; // fraction of the extra height
  aspect?: number; // image height / width (default: the phone screen's)
}
export interface Mark { at: number; until: number; x: number; y: number; w: number; h: number; color?: string }

export const Screens: React.FC<{ shots: Shot[]; marks?: Mark[]; screenAspect: number }> = ({ shots, marks = [], screenAspect }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const t = frame / fps;
  return (
    <>
      {shots.map((s, i) => {
        const next = shots[i + 1];
        const a = (i === 0 ? 1 : p(t, s.at, s.at + 0.35)) * (next ? 1 - p(t, next.at, next.at + 0.35) : 1);
        if (a <= 0) return null;
        const aspect = s.aspect ?? screenAspect;
        const extra = Math.max(0, aspect / screenAspect - 1); // in screen heights
        const k = s.scroll ? p(t, s.scroll.start, s.scroll.end, Easing.inOut(Easing.quad)) : 0;
        const off = s.scroll ? mix(s.scroll.from, s.scroll.to, k) * extra : 0;
        return (
          <Img
            key={s.src + i}
            src={staticFile(s.src)}
            style={{ position: 'absolute', left: 0, top: `${-off * 100}%`, width: '100%', height: 'auto', opacity: a }}
          />
        );
      })}
      {marks.map((m, i) => {
        const a = p(t, m.at, m.at + 0.4) * (1 - p(t, m.until, m.until + 0.3));
        if (a <= 0) return null;
        const color = m.color ?? C.gold;
        return (
          <div
            key={i}
            style={{
              position: 'absolute', left: `${m.x * 100}%`, top: `${m.y * 100}%`, width: `${m.w * 100}%`, height: `${m.h * 100}%`,
              borderRadius: 24, border: `6px solid ${color}`, opacity: a,
              boxShadow: `0 0 0 ${mix(26, 8, a)}px ${color}2A, 0 0 36px ${color}88`,
              transform: `scale(${mix(1.12, 1, a)})`,
            }}
          />
        );
      })}
    </>
  );
};

// A film label outside the phone (never pretending to be part of the app).
export const Chip: React.FC<{ at: number; until: number; y: number; children: React.ReactNode; tone?: 'gold' | 'green' | 'plain'; size?: number }> = ({ at, until, y, children, tone = 'gold', size = 46 }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const t = frame / fps;
  const a = interpolate(t, [at, at + 0.35, until, until + 0.3], [0, 1, 1, 0], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' });
  if (a <= 0) return null;
  const bg = tone === 'gold' ? C.goldDark : tone === 'green' ? C.primaryDark : C.surfaceDark;
  const fg = tone === 'plain' ? C.inkDark : C.night;
  return (
    <div dir="rtl" style={{ position: 'absolute', left: 40, right: 40, top: y, textAlign: 'center', opacity: a, transform: `translateY(${(1 - a) * -16}px) scale(${mix(0.94, 1, a)})` }}>
      <span style={{ display: 'inline-block', fontFamily: F.sans, fontWeight: 700, fontSize: size, lineHeight: 1.35, color: fg, background: bg, padding: '12px 34px', borderRadius: 60, boxShadow: '0 12px 40px rgba(0,0,0,0.45)' }}>
        {children}
      </span>
    </div>
  );
};
