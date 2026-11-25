import React from 'react';
import { C } from '../theme';

// The official «دوائر القُربى» mark (design-system/logos/qurba-mark*.svg), drawn from its own
// geometry so each arc can be drawn on and the centre dot can grow. At draw=[1,1,1], dot=1,
// spread=1, spin=0 it is identical to the logo file.
const ARCS = [
  { r: 42, dash: 214, rot: -62 },
  { r: 30, dash: 150, rot: -22 },
  { r: 18, dash: 88, rot: 18 },
];

export interface MarkProps {
  size: number; // px for the 100-unit viewBox
  x: number; // centre in px
  y: number;
  draw?: [number, number, number]; // outer, middle, inner, 0..1
  dot?: number; // 0..1 scale of the centre dot
  spread?: number; // radius multiplier (orbits opening up)
  spin?: number; // extra rotation in degrees
  opacity?: number;
  dark?: boolean;
  stroke?: number; // stroke width in viewBox units
  arcOpacity?: number;
}

export const Mark: React.FC<MarkProps> = ({
  size, x, y, draw = [1, 1, 1], dot = 1, spread = 1, spin = 0, opacity = 1, dark = true, stroke = 8, arcOpacity = 1,
}) => {
  const colors = dark ? [C.goldDark, C.primaryDark, C.paper] : [C.gold, C.kin, C.primary];
  const dotColor = dark ? C.paper : C.primary;
  const view = 100 * Math.max(1, spread * 1.05);
  const px = (size * view) / 100;
  return (
    <svg
      width={px}
      height={px}
      viewBox={`${50 - view / 2} ${50 - view / 2} ${view} ${view}`}
      style={{ position: 'absolute', left: x - px / 2, top: y - px / 2, opacity, overflow: 'visible' }}
    >
      {ARCS.map((a, i) => {
        const r = a.r * spread;
        const circ = 2 * Math.PI * r;
        const len = (a.dash / (2 * Math.PI * a.r)) * circ * Math.max(0, Math.min(1, draw[i]!));
        return (
          <circle
            key={i}
            cx={50}
            cy={50}
            r={r}
            fill="none"
            stroke={colors[i]}
            strokeWidth={stroke}
            strokeLinecap="round"
            strokeDasharray={`${len} ${circ}`}
            transform={`rotate(${a.rot + spin * (i % 2 === 0 ? 1 : -1)} 50 50)`}
            opacity={len > 0.01 ? arcOpacity : 0}
          />
        );
      })}
      <circle cx={50} cy={50} r={7.5 * dot} fill={dotColor} />
    </svg>
  );
};
