import React from 'react';
import { interpolate, useCurrentFrame, useVideoConfig } from 'remotion';
import { CUES } from '../timeline';
import { C, F } from '../theme';

// Burned-in Arabic captions, the same cues as the .srt. Cues whose words are already the
// headline on screen are skipped through `hide`.
export const Captions: React.FC<{ hide?: (t: number) => boolean; y?: number }> = ({ hide, y = 1640 }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const t = frame / fps;
  if (hide?.(t)) return null;
  const cue = CUES.find(c => t >= c.from - 0.05 && t < c.to + 0.25);
  if (!cue) return null;
  const a = interpolate(t, [cue.from - 0.05, cue.from + 0.15, cue.to + 0.1, cue.to + 0.25], [0, 1, 1, 0], {
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
  });
  return (
    <div
      dir="rtl"
      style={{
        position: 'absolute',
        left: 70,
        right: 70,
        top: y,
        transform: `translateY(-50%) translateY(${(1 - a) * 12}px)`,
        opacity: a,
        textAlign: 'center',
        fontFamily: F.sans,
        fontWeight: 600,
        fontSize: 50,
        lineHeight: 1.45,
        color: C.inkDark,
        textShadow: '0 2px 18px rgba(0,0,0,0.65)',
      }}
    >
      <span style={{ background: 'rgba(13,20,18,0.55)', padding: '6px 22px', borderRadius: 18, boxDecorationBreak: 'clone', WebkitBoxDecorationBreak: 'clone' }}>
        {cue.text}
      </span>
    </div>
  );
};
