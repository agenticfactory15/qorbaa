import { Easing, interpolate, random } from 'remotion';

// 0..1 progress of time t between a and b, eased.
export const p = (t: number, a: number, b: number, ease: (x: number) => number = Easing.inOut(Easing.cubic)) =>
  interpolate(t, [a, b], [0, 1], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp', easing: ease });

export const mix = (a: number, b: number, k: number) => a + (b - a) * k;

export const rnd = (seed: string, min = 0, max = 1) => min + random(seed) * (max - min);

// Soft "pop" overshoot for things that appear.
export const popIn = (t: number, at: number, dur = 0.45) =>
  interpolate(t, [at, at + dur * 0.6, at + dur], [0, 1.12, 1], {
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
    easing: Easing.out(Easing.quad),
  });

export const polar = (cx: number, cy: number, r: number, deg: number) => {
  const a = (deg * Math.PI) / 180;
  return { x: cx + r * Math.cos(a), y: cy + r * Math.sin(a) };
};

// Western digits to Arabic-Indic, as the app shows numbers in Arabic text.
export const ar = (n: number | string) => String(n).replace(/[0-9]/g, d => '٠١٢٣٤٥٦٧٨٩'[Number(d)]!);

// 5000 → ٥٬٠٠٠ (Arabic-Indic digits, Arabic thousands separator), as the app writes amounts.
export const money = (n: number) => ar(String(n).replace(/\B(?=(\d{3})+(?!\d))/g, '٬'));
