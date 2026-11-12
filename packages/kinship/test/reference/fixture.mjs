// Copied from spikes/kinship/reference (Spike A, accepted by D-083). Packages never import spikes (AGENTS.md §5).
// A small invented family that exercises every rule in DATA-MODEL §3 and the approved mahram table (D-060).
// Names are invented. Edge kinds: P parent→child, M milk mother→nursed child, S spouses (ended = divorced or widowed).
export const persons = {
  1: ['إبراهيم', 'm'], 2: ['محمد', 'm'], 3: ['نورة', 'f'], 4: ['عبدالعزيز', 'm'], 5: ['سليمان', 'm'], 6: ['هيا', 'f'],
  7: ['عبدالله', 'm'], 8: ['منيرة', 'f'], 9: ['خالد', 'm'], 10: ['جواهر', 'f'], 11: ['لطيفة', 'f'], 12: ['حمد', 'm'],
  13: ['فهد', 'm'], 14: ['موضي', 'f'], 15: ['منصور', 'm'], 16: ['ريم', 'f'], 17: ['ماجد', 'm'], 18: ['يوسف', 'm'],
  19: ['عثمان', 'm'], 20: ['أحمد', 'm'], 21: ['سارة', 'f'], 22: ['سعد', 'm'], 23: ['تركي', 'm'], 24: ['العنود', 'f'],
  25: ['مازن', 'm'], 26: ['فيصل', 'm'], 27: ['صالح', 'm'], 28: ['دانة', 'f'], 29: ['هند', 'f'], 30: ['بدر', 'm'],
  31: ['مها', 'f'], 32: ['ناصر', 'm'], 33: ['زياد', 'm'], 34: ['عمر', 'm'], 35: ['رائد', 'm'], 36: ['أمل', 'f'],
  37: ['محمد بن تركي', 'm'], 38: ['نورة بنت تركي', 'f'], 39: ['يزيد', 'm'], 40: ['عبدالرحمن', 'm'], 41: ['حصة', 'f'],
  42: ['مشعل', 'm'], 43: ['بندر', 'm'], 44: ['شيخة', 'f'], 45: ['عادل', 'm'], 46: ['سلطان', 'm'], 47: ['وليد', 'm'], 48: ['خالد بن أحمد', 'm'],
};

const P = (from, to, status = 'confirmed') => ({ kind: 'P', from, to, status });
const M = (mother, child, status = 'confirmed') => ({ kind: 'M', from: mother, to: child, status });
const S = (a, b, ended = false) => ({ kind: 'S', from: a, to: b, status: 'confirmed', ended });

export const edges = [
  P(1, 2), P(1, 4),                                   // إبراهيم: محمد and عبدالعزيز
  S(2, 3), P(2, 7), P(3, 7), P(2, 9), P(3, 9), P(2, 11), P(3, 11),
  S(5, 6), P(5, 8), P(6, 8), P(5, 13), P(6, 13), P(5, 14), P(6, 14),
  S(7, 8), P(7, 20), P(8, 20), P(7, 21), P(8, 21), P(7, 22), P(8, 22),
  S(7, 16), P(7, 17), P(16, 17),                      // the father's second wife and her son ماجد
  S(18, 8, true), P(18, 19), P(8, 19),                // the mother's former husband يوسف and their son عثمان
  S(9, 10), P(9, 23), P(10, 23), P(9, 24), P(10, 24), P(9, 25), P(10, 25),
  P(9, 46, 'disputed'), P(10, 46, 'disputed'),         // سلطان: disputed lineage
  S(11, 12), P(11, 26), P(12, 26),
  P(13, 27),
  S(14, 15), P(14, 28), P(15, 28),
  M(14, 20, 'unconfirmed'),                           // أحمد nursed by his aunt موضي: not confirmed
  S(20, 29), P(30, 29), P(31, 29), S(30, 31), P(30, 32), P(31, 32), P(20, 48), P(29, 48),
  S(23, 21), P(23, 37), P(21, 37), P(23, 38), P(21, 38), S(39, 38),
  S(33, 21, true), P(34, 33), S(33, 36), P(33, 35), P(36, 35), // سارة's former husband زياد, his father and his son by another wife
  P(22, 40), P(22, 47, 'unconfirmed'),                // سعد's sons: عبدالرحمن (confirmed), وليد (unconfirmed)
  S(42, 41), P(42, 43), P(41, 43), M(41, 21),          // سارة's milk mother حصة (confirmed), her husband مشعل, their son بندر
  M(44, 21, 'unconfirmed'), P(44, 45),                // a second milk mother شيخة, not confirmed, and her son عادل
];
