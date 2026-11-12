// Copied from spikes/kinship/reference (Spike A, accepted by D-083). Packages never import spikes (AGENTS.md §5).
// Hand-written expected answers (Spike A1 and A2). Written from the rules, before the engine was run.
// Columns: target, primary title ('-' = not checked, null = no confirmed relation), blood degree (null = none),
//          close (D-047), verified (D-046), and for the woman viewer the mahram result (D-060):
//          'mahram' | 'not_mahram' | 'needs_confirmation' | 'spouse' | 'woman'.
// Rules being tested: confirmed edges only; milk counts for the nursed child only; ended marriages keep permanent
// in-law mahram status but do not connect families for "verified"; in-law closeness uses current marriages.

// Viewer 20: أحمد (man). Mahram does not apply to a man's privacy (D-060).
export const ahmad = [
  [1, 'جد أبيك', 3, true, true], [2, 'جدك لأبيك', 2, true, true], [3, 'جدتك لأبيك', 2, true, true],
  [4, 'عم أبيك', 4, true, true], [5, 'جدك لأمك', 2, true, true], [6, 'جدتك لأمك', 2, true, true],
  [7, 'أبوك', 1, true, true], [8, 'أمك', 1, true, true], [9, 'عمك', 3, true, true],
  [10, 'زوجة عمك', null, false, true], [11, 'عمتك', 3, true, true], [12, 'زوج عمتك', null, false, true],
  [13, 'خالك', 3, true, true], [14, 'خالتك', 3, true, true], [15, 'زوج خالتك', null, false, true],
  [16, 'زوجة أبيك', null, true, true], [17, 'أخوك لأبيك', 2, true, true], [18, 'زوج أمك السابق', null, false, true],
  [19, 'أخوك لأمك', 2, true, true], [21, 'أختك', 2, true, true], [22, 'أخوك', 2, true, true],
  [23, 'ابن عمك', 4, true, true], [24, 'بنت عمك', 4, true, true], [25, 'ابن عمك', 4, true, true],
  [26, 'ابن عمتك', 4, true, true], [27, 'ابن خالك', 4, true, true], [28, 'بنت خالتك', 4, true, true],
  [29, 'زوجتك', null, true, true], [30, 'والد زوجتك', null, true, true], [31, 'والدة زوجتك', null, true, true],
  [32, 'أخو زوجتك', null, false, true], [33, 'زوج أختك السابق', null, false, false], [34, null, null, false, false],
  [35, null, null, false, false], [36, null, null, false, false], [37, 'ابن أختك', 3, true, true],
  [38, 'بنت أختك', 3, true, true], [39, 'زوج بنت أختك', null, false, true], [40, 'ابن أخيك', 3, true, true],
  [41, '-', null, false, true], [42, '-', null, false, true], [43, '-', null, false, true],
  [44, null, null, false, false], [45, null, null, false, false], [46, null, null, false, false],
  [47, null, null, false, false], [48, 'ابنك', 1, true, true],
];

// Viewer 21: سارة (woman).
export const sara = [
  [1, 'جد أبيك', 3, true, true, 'mahram'], [2, 'جدك لأبيك', 2, true, true, 'mahram'], [3, 'جدتك لأبيك', 2, true, true, 'woman'],
  [4, 'عم أبيك', 4, true, true, 'mahram'], [5, 'جدك لأمك', 2, true, true, 'mahram'], [6, 'جدتك لأمك', 2, true, true, 'woman'],
  [7, 'أبوك', 1, true, true, 'mahram'], [8, 'أمك', 1, true, true, 'woman'], [9, 'عمك', 3, true, true, 'mahram'],
  [10, 'والدة زوجك', null, true, true, 'woman'], [11, 'عمتك', 3, true, true, 'woman'], [12, 'زوج عمتك', null, false, true, 'not_mahram'],
  [13, 'خالك', 3, true, true, 'mahram'], [14, 'خالتك', 3, true, true, 'woman'], [15, 'زوج خالتك', null, false, true, 'not_mahram'],
  [16, 'زوجة أبيك', null, true, true, 'woman'], [17, 'أخوك لأبيك', 2, true, true, 'mahram'],
  [18, 'زوج أمك السابق', null, false, true, 'mahram'] /* M4 with a shared child (D-078) */, [19, 'أخوك لأمك', 2, true, true, 'mahram'],
  [20, 'أخوك', 2, true, true, 'mahram'], [22, 'أخوك', 2, true, true, 'mahram'],
  [23, 'زوجك', 4, true, true, 'spouse'], [24, 'بنت عمك', 4, true, true, 'woman'], [25, 'ابن عمك', 4, true, true, 'not_mahram'],
  [26, 'ابن عمتك', 4, true, true, 'not_mahram'], [27, 'ابن خالك', 4, true, true, 'not_mahram'], [28, 'بنت خالتك', 4, true, true, 'woman'],
  [29, 'زوجة أخيك', null, false, true, 'woman'], [30, '-', null, false, true, 'not_mahram'], [31, '-', null, false, true, 'woman'],
  [32, '-', null, false, true, 'not_mahram'], [33, 'زوجك السابق', null, false, false, 'not_mahram'],
  [34, 'والد زوجك السابق', null, false, false, 'mahram'], [35, 'ابن زوجك السابق', null, false, false, 'mahram'],
  [36, '-', null, false, false, 'woman'], [37, 'ابنك', 1, true, true, 'mahram'], [38, 'ابنتك', 1, true, true, 'woman'],
  [39, 'زوج ابنتك', null, true, true, 'mahram'], [40, 'ابن أخيك', 3, true, true, 'mahram'],
  [41, 'أمك من الرضاعة', null, true, true, 'woman'], [42, 'أبوك من الرضاعة', null, true, true, 'mahram'],
  [43, 'أخوك من الرضاعة', null, true, true, 'mahram'], [44, null, null, false, false, 'woman'],
  [45, null, null, false, false, 'needs_confirmation'], [46, null, null, false, false, 'not_mahram'],
  [47, null, null, false, false, 'not_mahram'], [48, 'ابن أخيك', 3, true, true, 'mahram'],
];

// Two people related in more than one way (D-045): every listed title must appear in the engine's relation list.
export const multiple = [
  [20, 23, ['ابن عمك', 'زوج أختك']],
  [21, 23, ['زوجك', 'ابن عمك']],
  [21, 9, ['عمك', 'والد زوجك']],
  [21, 10, ['والدة زوجك', 'زوجة عمك']], // first written as «زوجة عمك» only; the engine showed she is also the mother-in-law
  [23, 21, ['زوجتك', 'بنت عمك']],
];

// Viewer 38: نورة بنت تركي (woman; her parents are تركي and سارة). Tests milk passing to the nursed woman's descendants.
export const noura2 = [
  [1, '-', 4, true, true, 'mahram'], [2, 'جد أبيك', 3, true, true, 'mahram'], [3, 'جدة أبيك', 3, true, true, 'woman'],
  [4, '-', 5, false, true, 'mahram'], [5, 'جد أمك', 3, true, true, 'mahram'], [6, 'جدة أمك', 3, true, true, 'woman'],
  [7, 'جدك لأمك', 2, true, true, 'mahram'], [8, 'جدتك لأمك', 2, true, true, 'woman'], [9, 'جدك لأبيك', 2, true, true, 'mahram'],
  [10, 'جدتك لأبيك', 2, true, true, 'woman'], [11, 'عمة أبيك', 4, true, true, 'woman'], [12, 'زوج عمة أبيك', null, false, true, 'not_mahram'],
  [13, 'خال أمك', 4, true, true, 'mahram'], [14, 'خالة أمك', 4, true, true, 'woman'], [15, 'زوج خالة أمك', null, false, true, 'not_mahram'],
  [16, 'زوجة جدك لأمك', null, false, true, 'woman'], [17, 'خالك', 3, true, true, 'mahram'],
  [18, 'زوج جدتك لأمك السابق', null, false, true, 'mahram'] /* M4 with a shared child (D-078) */, [19, 'خالك', 3, true, true, 'mahram'],
  [20, 'خالك', 3, true, true, 'mahram'], [21, 'أمك', 1, true, true, 'woman'], [22, 'خالك', 3, true, true, 'mahram'],
  [23, 'أبوك', 1, true, true, 'mahram'], [24, 'عمتك', 3, true, true, 'woman'], [25, 'عمك', 3, true, true, 'mahram'],
  [26, '-', 5, false, true, 'not_mahram'], [27, '-', 5, false, true, 'not_mahram'], [28, '-', 5, false, true, 'woman'],
  [29, 'زوجة خالك', null, false, true, 'woman'], [30, null, null, false, true, 'not_mahram'], [31, null, null, false, true, 'woman'],
  [32, null, null, false, true, 'not_mahram'], [33, 'زوج أمك السابق', null, false, false, 'needs_confirmation'],
  [34, null, null, false, false, 'not_mahram'], [35, null, null, false, false, 'not_mahram'], [36, null, null, false, false, 'woman'],
  [37, 'أخوك', 2, true, true, 'mahram'], [39, 'زوجك', null, true, true, 'spouse'], [40, 'ابن خالك', 4, true, true, 'not_mahram'],
  [41, 'جدتك لأمك من الرضاعة', null, true, true, 'woman'], [42, 'جدك لأمك من الرضاعة', null, true, true, 'mahram'],
  [43, 'خالك من الرضاعة', null, true, true, 'mahram'], [44, null, null, false, false, 'woman'],
  [45, null, null, false, false, 'needs_confirmation'], [46, null, null, false, false, 'not_mahram'],
  [47, null, null, false, false, 'not_mahram'], [48, 'ابن خالك', 4, true, true, 'not_mahram'],
];

// Viewer 29: هند (woman, married into the family; her parents بدر and مها, her brother ناصر). Tests the in-law rules M1/M2.
export const hind = [
  [1, '-', null, false, true, 'mahram'], [2, '-', null, false, true, 'mahram'], [3, '-', null, false, true, 'woman'],
  [4, '-', null, false, true, 'not_mahram'], [5, '-', null, false, true, 'mahram'], [6, '-', null, false, true, 'woman'],
  [7, 'والد زوجك', null, true, true, 'mahram'], [8, 'والدة زوجك', null, true, true, 'woman'], [9, 'عم زوجك', null, false, true, 'not_mahram'],
  [10, '-', null, false, true, 'woman'], [11, 'عمة زوجك', null, false, true, 'woman'], [12, '-', null, false, true, 'not_mahram'],
  [13, 'خال زوجك', null, false, true, 'not_mahram'], [14, 'خالة زوجك', null, false, true, 'woman'], [15, '-', null, false, true, 'not_mahram'],
  [16, '-', null, false, true, 'woman'], [17, '-', null, false, true, 'not_mahram'], [18, '-', null, false, true, 'not_mahram'],
  [19, '-', null, false, true, 'not_mahram'], [20, 'زوجك', null, true, true, 'spouse'], [21, 'أخت زوجك', null, false, true, 'woman'],
  [22, 'أخو زوجك', null, false, true, 'not_mahram'], [23, 'ابن عم زوجك', null, false, true, 'not_mahram'],
  [24, 'بنت عم زوجك', null, false, true, 'woman'], [25, 'ابن عم زوجك', null, false, true, 'not_mahram'],
  [26, 'ابن عمة زوجك', null, false, true, 'not_mahram'], [27, 'ابن خال زوجك', null, false, true, 'not_mahram'],
  [28, 'بنت خالة زوجك', null, false, true, 'woman'], [30, 'أبوك', 1, true, true, 'mahram'], [31, 'أمك', 1, true, true, 'woman'],
  [32, 'أخوك', 2, true, true, 'mahram'], [33, null, null, false, false, 'not_mahram'], [34, null, null, false, false, 'not_mahram'],
  [35, null, null, false, false, 'not_mahram'], [36, null, null, false, false, 'woman'], [37, 'ابن أخت زوجك', null, false, true, 'not_mahram'],
  [38, 'بنت أخت زوجك', null, false, true, 'woman'], [39, '-', null, false, true, 'not_mahram'], [40, 'ابن أخي زوجك', null, false, true, 'not_mahram'],
  [41, '-', null, false, true, 'woman'], [42, '-', null, false, true, 'not_mahram'], [43, '-', null, false, true, 'not_mahram'],
  [44, null, null, false, false, 'woman'], [45, null, null, false, false, 'not_mahram'], [46, null, null, false, false, 'not_mahram'],
  [47, null, null, false, false, 'not_mahram'], [48, 'ابنك', 1, true, true, 'mahram'],
];

// Viewer 40: عبدالرحمن بن سعد (man): half-uncles, the grandmother's side, an unconfirmed brother.
export const abdulrahman = [
  [22, 'أبوك', 1, true, true], [7, 'جدك لأبيك', 2, true, true], [8, 'جدتك لأبيك', 2, true, true], [2, 'جد أبيك', 3, true, true],
  [20, 'عمك', 3, true, true], [21, 'عمتك', 3, true, true], [17, 'عمك', 3, true, true], [19, 'عمك', 3, true, true],
  [13, 'خال أبيك', 4, true, true], [48, 'ابن عمك', 4, true, true], [37, 'ابن عمتك', 4, true, true], [38, 'بنت عمتك', 4, true, true],
  [29, 'زوجة عمك', null, false, true], [47, null, null, false, false],
];
