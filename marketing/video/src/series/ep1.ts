// Episode 1 «أنشئ مجتمع عائلتك في ثلاث خطوات»: every timing comes from here (seconds). The voice clips are the Mansour
// takes in public/series/voice (L = the owner's lines, R = generated); `at` is where each starts in the film.
export interface Line { id: string; at: number; dur: number; text: string }

export const EP1_VOICE: Line[] = [
  { id: 'L01', at: 0.6, dur: 3.63, text: 'مجتمع عائلتك في قُربى… بثلاث خطوات.' },
  { id: 'R01', at: 5.0, dur: 5.12, text: 'أولًا… عرّف عائلتك باسمها، والقبيلة التي تنتمي إليها.' },
  { id: 'L02', at: 12.0, dur: 8.83, text: 'ثانيًا… أضف شجرتك: من ملف GEDCOM، الصيغة العالمية للأنساب، أو من Excel، أو يدويًا.' },
  { id: 'L03', at: 21.4, dur: 5.72, text: 'وإن كانت شجرتك صورة… أرسلها لنا من داخل قُربى، ونساعدك في إدخالها.' },
  { id: 'R02', at: 28.5, dur: 7.6, text: 'ثالثًا… شارك رابط دعوة العائلة. رابط واحد… يجد به كل قريب مكانه في الشجرة.' },
  { id: 'L04', at: 38.5, dur: 9.95, text: 'وقُربى أكبر من شجرة… يجمع أقاربك من كل الجهات، ويحفظ سيرهم ومآثرهم، وذكريات من رحلوا.' },
  { id: 'R03', at: 50.0, dur: 8.24, text: 'وهذا الإرث لا يبنيه شخص واحد. يشارك فيه أفراد العائلة… فتصبح الشجرة شجرتهم جميعًا.' },
  { id: 'R04', at: 59.5, dur: 5.52, text: 'ولأن لكل عائلة طبيعتها… تختار مستوى الحوكمة الذي يناسبها.' },
  { id: 'L05', at: 65.4, dur: 6.53, text: 'ومع سجل التعديلات تتابع وتراجع، وتقيّد من يسيء… دون أن تعطّل الآخرين.' },
  { id: 'R05', at: 72.3, dur: 5.68, text: 'تمكين للجميع، وحماية للمحتوى… ولا تحمل المسؤولية وحدك.' },
  { id: 'L06', at: 79.0, dur: 7.08, text: 'مجتمع تبنيه العائلة… وينمو بمشاركتها. قُربى… تقرّبنا.' },
];
export const EP1_END = 89;

/** Captions: each line split at its pauses, each part timed by its share of the letters. */
export interface Cue { from: number; to: number; text: string }
export function cuesOf(lines: Line[]): Cue[] {
  const out: Cue[] = [];
  for (const l of lines) {
    const parts = l.text.split(/(?<=[…:.!؟])\s+/).map(s => s.trim()).filter(Boolean);
    const total = parts.reduce((n, s) => n + s.length, 0);
    let t = l.at;
    for (const s of parts) { const d = (s.length / total) * l.dur; out.push({ from: t, to: t + d, text: s }); t += d; }
  }
  return out;
}
export const EP1_CUES = cuesOf(EP1_VOICE);

export const EP1_SFX: { at: number; file: string; volume: number }[] = [
  { at: 0.3, file: 'sfx/pop.wav', volume: 0.35 }, { at: 5.0, file: 'sfx/whoosh.wav', volume: 0.25 }, { at: 12.0, file: 'sfx/whoosh.wav', volume: 0.25 },
  { at: 16.4, file: 'sfx/pop.wav', volume: 0.25 }, { at: 17.5, file: 'sfx/pop.wav', volume: 0.25 }, { at: 18.6, file: 'sfx/pop.wav', volume: 0.25 }, { at: 19.7, file: 'sfx/pop.wav', volume: 0.25 },
  { at: 28.5, file: 'sfx/success.wav', volume: 0.3 }, { at: 33.0, file: 'sfx/notify.wav', volume: 0.25 }, { at: 38.4, file: 'sfx/whoosh.wav', volume: 0.25 },
  { at: 50.0, file: 'sfx/whoosh.wav', volume: 0.2 }, { at: 59.4, file: 'sfx/whoosh.wav', volume: 0.25 }, { at: 61.2, file: 'sfx/pop.wav', volume: 0.25 },
  { at: 78.6, file: 'sfx/success.wav', volume: 0.3 },
];
