// #71 C7: short, quiet sound effects for the games, made in the browser (no files): right, wrong, a tick in the last
// five seconds, a level reached, a personal best, the end of a round. No music. Off when the member turns it off (kept on
// this device); the audio only starts after his own tap, as browsers require.

export type Cue = 'right' | 'wrong' | 'tick' | 'level' | 'best' | 'end';
const KEY = 'qurba.games.sound';

export function soundOn(): boolean {
  try { return localStorage.getItem(KEY) !== 'off'; } catch { return true; }
}
export function setSound(on: boolean) {
  try { localStorage.setItem(KEY, on ? 'on' : 'off'); } catch { /* private mode: this session only */ }
  memo = on;
}
let memo: boolean | null = null;
let ctx: AudioContext | null = null;

/** Called from a tap (the start button): creates or resumes the audio, as browsers allow only after a gesture. */
export function unlockSound() {
  if (!(memo ?? soundOn())) return;
  try {
    const AC = (globalThis as { AudioContext?: typeof AudioContext; webkitAudioContext?: typeof AudioContext }).AudioContext ?? (globalThis as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AC) return;
    ctx ??= new AC();
    void ctx.resume?.();
  } catch { ctx = null; }
}

const NOTES: Record<Cue, [number, number, number][]> = {
  // [frequency Hz, start s, length s]: soft sine tones, at most a third of a second.
  right: [[660, 0, 0.09], [880, 0.08, 0.12]],
  wrong: [[220, 0, 0.16]],
  tick: [[1000, 0, 0.04]],
  level: [[523, 0, 0.08], [659, 0.08, 0.08], [784, 0.16, 0.14]],
  best: [[523, 0, 0.1], [659, 0.1, 0.1], [784, 0.2, 0.1], [1047, 0.3, 0.2]],
  end: [[784, 0, 0.12], [523, 0.12, 0.2]],
};

export function play(cue: Cue) {
  if (!(memo ?? soundOn()) || !ctx) return;
  try {
    const t0 = ctx.currentTime;
    for (const [f, at, len] of NOTES[cue]) {
      const o = ctx.createOscillator(), g = ctx.createGain();
      o.type = 'sine'; o.frequency.value = f;
      g.gain.setValueAtTime(0.0001, t0 + at);
      g.gain.exponentialRampToValueAtTime(cue === 'tick' ? 0.05 : 0.12, t0 + at + 0.01);
      g.gain.exponentialRampToValueAtTime(0.0001, t0 + at + len);
      o.connect(g).connect(ctx.destination);
      o.start(t0 + at); o.stop(t0 + at + len + 0.02);
    }
  } catch { /* sound is never needed to play */ }
}
