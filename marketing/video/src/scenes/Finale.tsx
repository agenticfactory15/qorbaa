import React from 'react';
import { AbsoluteFill, Easing, Img, staticFile, useCurrentFrame, useVideoConfig } from 'remotion';
import { Mark } from '../components/Mark';
import { C, F } from '../theme';
import { mix, p, popIn } from '../lib';
import { DOTS, LOGO } from './Question';

// Scene 8 (93.2 – 108 s): the circles from the opening come back and meet in the mark;
// «اعرفهم. قرّبهم. كن عونًا لهم.» → the logo → «عونك على صلة رحمك، ابتغاء رضا ربك» → invitation.
export const Finale: React.FC = () => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const t = frame / fps;
  const enter = p(t, 93.2, 93.7);
  const gather = p(t, 93.4, 97.4, Easing.inOut(Easing.cubic));
  const intoMark = p(t, 97.6, 98.5);
  const words = [
    { at: 93.6, text: 'اعرفهم.' },
    { at: 94.95, text: 'قرّبهم.' },
    { at: 96.15, text: 'كن عونًا لهم.' },
  ];
  const wordsOut = p(t, 97.5, 97.9);
  const markY = mix(LOGO.y, 700, p(t, 98.6, 99.4));
  const word = p(t, 98.3, 98.9);
  const tag = p(t, 99.0, 99.6);
  const cta = popIn(t, 103.6, 0.5);
  const url = p(t, 104.9, 105.4);
  return (
    <AbsoluteFill style={{ opacity: enter, background: `radial-gradient(ellipse at 50% 40%, ${C.paperDark} 0%, ${C.night} 70%)` }}>
      {DOTS.map((d, i) => {
        const g = p(t, 93.4 + (i % 6) * 0.1, 96.8 + (i % 4) * 0.12, Easing.inOut(Easing.cubic));
        const x = mix(d.x0, d.tx, g) + Math.sin(t + i) * 10 * (1 - gather);
        const y = mix(d.y0, d.ty, g) + Math.cos(t * 0.8 + i) * 10 * (1 - gather);
        const r = d.r * (1 - intoMark * 0.9);
        return <div key={i} style={{ position: 'absolute', left: x - r, top: y - r, width: 2 * r, height: 2 * r, borderRadius: '50%', background: d.color, opacity: (0.5 + 0.5 * gather) * (1 - intoMark) }} />;
      })}

      <div dir="rtl" style={{ position: 'absolute', top: 1180, width: '100%', textAlign: 'center', fontFamily: F.sans, fontWeight: 700, color: C.inkDark, opacity: 1 - wordsOut }}>
        {words.map((w, i) => {
          const a = p(t, w.at, w.at + 0.35);
          return (
            <div key={i} style={{ fontSize: i === 2 ? 96 : 84, lineHeight: 1.4, opacity: a, color: i === 2 ? C.goldDark : C.inkDark, transform: `translateY(${(1 - a) * 22}px)` }}>
              {w.text}
            </div>
          );
        })}
      </div>

      <Mark size={LOGO.size * mix(1, 0.78, p(t, 98.6, 99.4))} x={LOGO.x} y={markY} draw={[p(t, 97.6, 98.4), p(t, 97.7, 98.5), p(t, 97.8, 98.6)]} dot={popIn(t, 98.2, 0.45)} spin={(1 - p(t, 97.6, 99, Easing.out(Easing.cubic))) * 50} />

      <div dir="rtl" style={{ position: 'absolute', top: 960, width: '100%', textAlign: 'center' }}>
        <div style={{ fontFamily: F.display, fontWeight: 700, fontSize: 170, color: C.inkDark, opacity: word, transform: `translateY(${(1 - word) * 20}px)`, lineHeight: 1.1 }}>قُربى</div>
        <div style={{ fontFamily: F.sans, fontWeight: 600, fontSize: 52, color: C.goldDark, marginTop: 28, opacity: tag, lineHeight: 1.5 }}>
          عونك على صلة رحمك،
          <br />
          ابتغاء رضا ربك
        </div>
      </div>

      <div dir="rtl" style={{ position: 'absolute', top: 1450, width: '100%', textAlign: 'center' }}>
        <span style={{ display: 'inline-block', fontFamily: F.sans, fontWeight: 700, fontSize: 54, color: C.night, background: C.primaryDark, borderRadius: 70, padding: '20px 56px', transform: `scale(${cta})`, opacity: Math.min(1, cta), boxShadow: `0 16px 50px ${C.primaryDark}55` }}>
          انضم اليوم وادعُ أقاربك
        </span>
        <div style={{ fontFamily: F.sans, fontWeight: 700, fontSize: 58, color: C.inkDark, marginTop: 40, opacity: url, letterSpacing: 1 }} dir="ltr">qorbaa.com</div>
      </div>
    </AbsoluteFill>
  );
};
