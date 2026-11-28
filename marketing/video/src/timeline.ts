// Every timing in the film comes from here. Voice clips are the ElevenLabs takes in public/voice;
// `at` is the clip's start in seconds; cue offsets are measured on the recording (silence detection).
export interface Cue { from: number; to: number; text: string }
export interface Clip { id: string; file: string; at: number; dur: number; cues: Cue[] }

const clip = (id: string, at: number, dur: number, cues: Array<[number, number, string]>): Clip => ({
  id,
  file: `voice/${id}.mp3`,
  at,
  dur,
  cues: cues.map(([a, b, text]) => ({ from: at + a, to: at + b, text })),
});

export const VOICE: Clip[] = [
  clip('v01', 0.8, 3.47, [
    [0.0, 1.0, 'تتوقّع...'],
    [1.67, 3.3, 'ممكن الدم يصير موية؟'],
  ]),
  clip('v02', 5.2, 5.07, [
    [0.0, 1.2, 'أكيد لا!'],
    [1.36, 2.6, 'الدم يجمعنا...'],
    [2.89, 5.07, 'وهنا قُربى تقرّبنا.'],
  ]),
  clip('v03', 10.9, 5.49, [
    [0.0, 2.46, 'هذي مو مجرد شجرة نحصي أوراقها...'],
    [2.81, 5.3, 'هذي أرحام، أنت مركزها!'],
  ]),
  clip('v04', 16.5, 5.64, [
    [0.0, 3.4, 'أعمامك، أخوالك، أجدادك، أصهارك...'],
    [3.6, 5.64, 'وأقاربك من كل الجهات.'],
  ]),
  clip('v05', 22.5, 4.2, [
    [0.0, 2.45, 'جمعناهم لك في تطبيق واحد...'],
    [2.82, 4.2, 'وأنت في قلبه.'],
  ]),
  // 3 · أرحامك هم شبكتك
  clip('v06', 27.3, 3.79, [
    [0.0, 1.5, 'كل قريب عنده أخباره...'],
    [1.88, 3.79, 'وأنت عندك أخبارك.'],
  ]),
  clip('v07', 31.4, 6.03, [
    [0.0, 3.58, 'وفي قُربى، ما تحتاج تبني شبكتك الاجتماعية من الصفر...'],
    [4.05, 6.03, 'أرحامك هم شبكتك!'],
  ]),
  clip('v08', 37.8, 4.21, [[0.0, 4.21, 'ولا عاد تضيع أخبارهم وأفراحهم وتهانيهم بين القروبات.']]),
  clip('v09', 42.3, 3.87, [
    [0.0, 3.87, 'قُربى يجمعها لك ويرتّبها في مكان واحد.'],
  ]),
  // 4 · قريب بعيد
  clip('v10', 46.4, 5.33, [
    [0.0, 1.49, 'وتكتشف واحد في الشجرة،'],
    [1.86, 5.33, 'يقول لك قُربى: هذا ابن عمك من جدك السادس!'],
  ]),
  clip('v11', 52.0, 2.69, [[0.0, 2.69, 'طيب... وشلون تتعرّف عليه؟']]),
  // 5 · الألعاب
  clip('v12', 55.0, 8.36, [
    [0.0, 0.85, 'بسيطة!'],
    [1.04, 3.0, 'حتى الألعاب اخترناها بعناية...'],
    [3.41, 5.72, 'تمرّن عقلك، وتنافس أقاربك،'],
    [6.03, 6.9, 'فردًا لفرد،'],
    [7.05, 8.36, 'وأسرة لأسرة.'],
  ]),
  clip('v13', 63.8, 3.71, [
    [0.0, 3.71, 'والمتعة تفتح بينكم باب المعرفة والصلة!'],
  ]),
  // 6 · اللقاء
  clip('v14', 67.8, 6.27, [
    [0.0, 1.49, 'ودّك تشوفهم على الواقع؟'],
    [1.82, 3.48, 'بادر بلقاء يجمعكم...'],
    [3.86, 6.27, 'وقُربى يسهّل عليكم التنظيم.'],
  ]),
  // 7 · الإحسان
  clip('v15', 74.8, 5.25, [
    [0.0, 2.37, 'والصلة مو بس معرفة ولقاءات...'],
    [2.89, 5.25, 'يمكن قريب لك يحتاج وقفتك.'],
  ]),
  clip('v16', 80.4, 7.47, [
    [0.0, 1.85, 'وما يحتاج يشيلها شخص لحاله.'],
    [2.24, 4.22, 'كل واحد يساهم باللي يقدر عليه...'],
    [4.62, 7.47, 'وتتكاتف العائلة حتى تقضي حاجته.'],
  ]),
  clip('v17', 88.2, 4.91, [
    [0.0, 2.06, 'أو تساهم في سداد فاتورته...'],
    [2.48, 4.91, 'بخصوصية تحفظ كرامته.'],
  ]),
  // 8 · الختام
  clip('v18', 93.6, 3.87, [
    [0.0, 0.73, 'اعرفهم...'],
    [1.34, 1.98, 'قرّبهم...'],
    [2.54, 3.87, 'كن عونًا لهم.'],
  ]),
  clip('v19', 97.9, 5.15, [
    [0.0, 0.86, 'قُربى...'],
    [1.07, 5.15, 'عونك على صلة رحمك، ابتغاء رضا ربك.'],
  ]),
  clip('v20', 103.6, 2.77, [
    [0.0, 0.85, 'انضم اليوم...'],
    [1.32, 2.77, 'وادعُ أقاربك.'],
  ]),
];

export const CUES: Cue[] = VOICE.flatMap(c => c.cues);

// Sound effects (seconds). No music anywhere in the film.
export const SFX: Array<{ file: string; at: number; volume: number }> = [
  { file: 'sfx/heartbeat.wav', at: 4.45, volume: 0.55 },
  { file: 'sfx/whoosh.wav', at: 5.0, volume: 0.6 },
  { file: 'sfx/pop.wav', at: 6.9, volume: 0.25 },
  { file: 'sfx/pop.wav', at: 7.25, volume: 0.2 },
  { file: 'sfx/pop.wav', at: 8.3, volume: 0.3 },
  { file: 'sfx/whoosh.wav', at: 13.6, volume: 0.4 },
  { file: 'sfx/pop.wav', at: 14.98, volume: 0.35 },
  { file: 'sfx/pop.wav', at: 16.55, volume: 0.22 },
  { file: 'sfx/pop.wav', at: 17.45, volume: 0.22 },
  { file: 'sfx/pop.wav', at: 18.32, volume: 0.22 },
  { file: 'sfx/pop.wav', at: 19.22, volume: 0.22 },
  { file: 'sfx/whoosh.wav', at: 22.3, volume: 0.45 },
  // 3 · group chats: a few scattered notifications, then everything settles in one place
  { file: 'sfx/notify.wav', at: 27.6, volume: 0.35 },
  { file: 'sfx/notify.wav', at: 29.4, volume: 0.28 },
  { file: 'sfx/pop.wav', at: 33.0, volume: 0.2 },
  { file: 'sfx/pop.wav', at: 35.45, volume: 0.3 },
  { file: 'sfx/notify.wav', at: 38.1, volume: 0.3 },
  { file: 'sfx/notify.wav', at: 39.2, volume: 0.25 },
  { file: 'sfx/notify.wav', at: 40.6, volume: 0.22 },
  { file: 'sfx/whoosh.wav', at: 42.0, volume: 0.5 },
  // 4 · the distant cousin
  { file: 'sfx/pop.wav', at: 49.3, volume: 0.35 },
  // 5 · games
  { file: 'sfx/pop.wav', at: 55.0, volume: 0.3 },
  { file: 'sfx/success.wav', at: 58.7, volume: 0.32 },
  { file: 'sfx/pop.wav', at: 59.65, volume: 0.22 },
  { file: 'sfx/pop.wav', at: 62.05, volume: 0.25 },
  { file: 'sfx/whoosh.wav', at: 67.4, volume: 0.4 },
  // 6 · gathering
  { file: 'sfx/pop.wav', at: 71.7, volume: 0.25 },
  // 7 · ihsan (quieter)
  { file: 'sfx/whoosh.wav', at: 74.5, volume: 0.25 },
  { file: 'sfx/pop.wav', at: 82.6, volume: 0.18 },
  { file: 'sfx/pop.wav', at: 83.6, volume: 0.18 },
  { file: 'sfx/pop.wav', at: 84.6, volume: 0.18 },
  { file: 'sfx/pop.wav', at: 85.6, volume: 0.22 },
  { file: 'sfx/heartbeat.wav', at: 86.3, volume: 0.3 },
  // 8 · finale: the circles meet again
  { file: 'sfx/whoosh.wav', at: 93.3, volume: 0.45 },
  { file: 'sfx/pop.wav', at: 93.6, volume: 0.25 },
  { file: 'sfx/pop.wav', at: 94.95, volume: 0.25 },
  { file: 'sfx/pop.wav', at: 96.15, volume: 0.3 },
  { file: 'sfx/whoosh.wav', at: 97.6, volume: 0.4 },
];

export const PREVIEW_END = 28.0;
export const FILM_END = 108.0;
