// The invented family used in every scene (D-057: no real people). Names are common given names
// with an invented family name; the same cousin appears in the tree, the games and the gathering.
export const FAMILY = 'آل الوادي';
const n = (id, name, gender, title, extra = {}) => ({ id, name, gender, alive: true, registered: true, saved: true, title, ...extra });

export const P = {
  me: n('me', 'فيصل', 'm', 'أنت'),
  father: n('abdulrahman', 'عبدالرحمن', 'm', 'أبوك'),
  grandfather: n('sulaiman', 'سليمان', 'm', 'جدك لأبيك', { alive: false }),
  uncle1: n('khalid', 'خالد', 'm', 'عمك'),
  uncle2: n('ibrahim', 'إبراهيم', 'm', 'عمك'),
  aunt: n('lulwa', 'لولوة', 'f', 'عمتك'),
  mother: n('noura', 'نورة', 'f', 'أمك'),
  brother: n('turki', 'تركي', 'm', 'أخوك'),
  sister: n('hessa', 'حصة', 'f', 'أختك'),
  son: n('sulaiman2', 'سليمان', 'm', 'ابنك'),
  daughter: n('jawaher', 'جواهر', 'f', 'ابنتك'),
  wife: n('reem', 'ريم', 'f', 'زوجتك'),
  cousin6: n('majid', 'ماجد', 'm', 'ابن عمك من جدك السادس'),
};

export const focusMe = {
  me: 'me',
  person: {
    ...P.me,
    family: FAMILY,
    familyId: null,
    tribe: null,
    nasab: [P.me, P.father, P.grandfather, n('hamad', 'حمد', 'm', 'جدك الثاني', { alive: false }), n('rashid', 'راشد', 'm', 'جدك الثالث', { alive: false })],
    path: [],
    counts: { sons: 1, daughters: 1, descendants: 2 },
    mother: { ...P.mother, family: 'آل الصافي' },
    spouses: [{ ...P.wife, family: 'آل الهدى' }],
  },
  grandfather: P.grandfather,
  fatherId: 'abdulrahman',
  fatherGeneration: [P.uncle1, P.father, P.uncle2, P.aunt],
  siblings: [P.brother, P.me, P.sister],
  children: [{ ...P.son, motherName: 'ريم', kids: 0 }, { ...P.daughter, motherName: 'ريم', kids: 0 }],
};

// ---- IDs used in routes that require a UUID
export const ID = {
  majid: '0a7e5c10-0000-4000-8000-000000000006',
  gathering: '0a7e5c10-0000-4000-8000-0000000000a1',
  challenge: '0a7e5c10-0000-4000-8000-0000000000c1',
  fundCase: '0a7e5c10-0000-4000-8000-0000000000f1',
};

const ago = h => new Date(Date.now() - h * 3600_000).toISOString();
const post = (id, kind, subtype, body, author, about, extra = {}) => ({
  id, kind, subtype, body, author, about, occurs: null, place: null, audience: 'verified', state: 'published',
  createdAt: ago(2), likes: 0, liked: false, saved: false, comments: 0, mine: false, ...extra,
});
const who = (personId, name, title) => ({ personId, name, title });

// News of relatives from different families and branches.
export const FEED = [
  post('p1', 'news', 'graduation', 'الحمد لله، تخرّج ابني عبدالعزيز من كلية الطب. دعواتكم له بالتوفيق 🎓',
    who('khalid', 'خالد', 'عمك'), who('aziz', 'عبدالعزيز', 'ابن عمك'), { likes: 34, comments: 21, createdAt: ago(1) }),
  post('p2', 'occasion', 'marriage', 'يسعدنا دعوتكم لحضور حفل زواج ابننا سعد، حضوركم يسعدنا.',
    who('fahd', 'فهد', 'خالك'), who('saad', 'سعد', 'ابن خالك'),
    { occurs: { calendar: 'hijri_umq', y: 1448, m: 7, d: 14 }, place: 'الرياض · قاعة الياسمين', likes: 52, comments: 38, createdAt: ago(5) }),
  post('p3', 'news', 'birth', 'رزقنا الله بمولودة أسميناها لولوة، جعلها الله قرة عين لوالديها 🤍',
    who('turki', 'تركي', 'أخوك'), null, { likes: 61, comments: 44, liked: true, createdAt: ago(9) }),
  post('p4', 'news', 'job', 'بفضل الله باشرت اليوم عملي الجديد في مستشفى الملك فهد بالدمام.',
    who('majid', 'ماجد', 'ابن عمك من جدك السادس'), null, { likes: 18, comments: 9, createdAt: ago(20) }),
];

// The distant cousin met through the tree: same 6th grandfather (invented line).
const step = (id, name, title) => ({ id, name, gender: 'm', title });
export const focusMajid = {
  me: 'me',
  person: {
    ...P.cousin6, id: ID.majid, title: 'من ذرية أجدادك قبل ٦ أجيال',
    family: FAMILY, familyId: null, tribe: null,
    nasab: [n(ID.majid, 'ماجد', 'm', null), n('nasser', 'ناصر', 'm', null), n('saleh', 'صالح', 'm', null, { alive: false }), n('ali', 'علي', 'm', null, { alive: false })],
    commonAncestor: { gender: 'm', generations: 6, person: { id: 'mubarak', name: 'مبارك' } },
    path: [{ id: 'abdulrahman', name: 'عبدالرحمن', title: 'أبوك' }, { id: 'mubarak', name: 'مبارك', title: 'جدك السادس' }, { id: ID.majid, name: 'ماجد', title: 'ابن عمك من جدك السادس' }],
    meeting: {
      up: 6, down: 6,
      ancestor: step('mubarak', 'مبارك', 'جدك السادس'),
      mine: [step('abdulrahman', 'عبدالرحمن', 'أبوك'), step('sulaiman', 'سليمان', 'جدك'), step('hamad', 'حمد', 'جدك الثاني'), step('rashid', 'راشد', 'جدك الثالث'), step('mohammed', 'محمد', 'جدك الرابع'), step('abdullah', 'عبدالله', 'جدك الخامس')],
      theirs: [step('omar', 'عمر', null), step('ali', 'علي', null), step('saleh', 'صالح', null), step('ahmad', 'أحمد', null), step('nasser', 'ناصر', null), step(ID.majid, 'ماجد', null)],
    },
    counts: { sons: 2, daughters: 1, descendants: 3 },
    mother: null, spouses: [],
  },
  grandfather: null, fatherId: 'nasser',
  fatherGeneration: [n('nasser', 'ناصر', 'm', null)],
  siblings: [n(ID.majid, 'ماجد', 'm', null)],
  children: [],
};

// Games
const GAMES = ['matrix', 'seq', 'eagle', 'color', 'pattern', 'rotate'];
const majidP = { personId: ID.majid, name: 'ماجد', title: 'ابن عمك' };
export const GAMES_SUMMARY = {
  games: GAMES.map((g, i) => ({ game: g, rounds: 6 - (i % 3), index: 640 + i * 23, best: 2100 + i * 140, history: [1800, 1900, 2050, 2100] })),
  abilities: [{ ability: 'memory', index: 702, rounds: 11, roundsNeeded: 0 }, { ability: 'attention', index: 668, rounds: 9, roundsNeeded: 0 }, { ability: 'reasoning', index: 731, rounds: 8, roundsNeeded: 0 }],
  overall: 712, firstVisit: false,
  workout: [{ game: 'matrix', done: true }, { game: 'eagle', done: true }, { game: 'pattern', done: false }],
  challenges: [
    { id: ID.challenge, game: 'matrix', dir: 'out', other: majidP, myScore: 2480, theirScore: 2210, state: 'done', viaWhatsApp: false, createdAt: ago(3) },
    { id: 'c2', game: 'color', dir: 'in', other: { personId: 'turki', name: 'تركي', title: 'أخوك' }, myScore: null, theirScore: 1900, state: 'waiting_me', viaWhatsApp: false, createdAt: ago(1) },
  ],
  settings: { resultsAudience: 'verified', championsOptIn: true, acceptChallenges: true },
  mastery: {}, achievements: [], weakest: 'attention',
};
const pa = (ability, name, top, mine, ranking) => ({ ability, name, month: { top, improved: null }, overall: { top }, me: { month: mine, overall: mine }, ranking });
export const CHAMPIONS = {
  month: { start: 'جمادى الأولى', end: '' }, optIn: true, family: { rounds: 412, players: 57 },
  perGame: GAMES.map(g => ({ game: g, name: g, top: null, improved: null })),
  perAbility: [
    pa('all', 'الدرجة الكاملة', { ...majidP, value: 812 }, 712, { of: 57, mine: 3, top: [{ ...majidP, value: 812 }, { personId: 'hessa', name: 'حصة', title: 'أختك', value: 790 }, { personId: 'me', name: 'فيصل', title: 'أنت', value: 712, me: true }] }),
    pa('memory', 'الذاكرة', { ...majidP, value: 860 }, 702, { of: 49, mine: 4, top: [] }),
    pa('attention', 'التركيز', { personId: 'hessa', name: 'حصة', title: 'أختك', value: 801 }, 668, { of: 44, mine: 7, top: [] }),
    pa('reasoning', 'الاستدلال', { personId: 'me', name: 'فيصل', title: 'أنت', value: 731 }, 731, { of: 41, mine: 1, top: [] }),
  ],
  branches: { family: FAMILY, formula: '', list: [], levels: [{ key: 'g2', name: 'الأسر الكبرى', about: 'أسر أبناء الجد مبارك', generation: 2, list: [
    { personId: 'b1', name: 'أسرة عبدالله', mine: true, players: 21, joined: 26, score: 74 },
    { personId: 'b2', name: 'أسرة عمر', players: 18, joined: 24, score: 71 },
    { personId: 'b3', name: 'أسرة سعد', players: 11, joined: 19, score: 63 },
  ] }] },
  bands: [],
};
export const CHALLENGE = { id: ID.challenge, game: 'matrix', dir: 'out', other: majidP, myScore: 2480, theirScore: 2210, state: 'done', viaWhatsApp: false, createdAt: ago(3), seed: 7, canCall: true };

// Gathering: «طلعة كورة لأقارب الرياض»
export const GATHERING = {
  id: ID.gathering, kindName: 'رياضة', title: 'طلعة كورة لأقارب الرياض', idea: 'مباراة ودية بعد العصر ثم عشاء خفيف، نتعرف فيها على بعض.',
  state: 'idea', mine: true, hideOrganizer: false, organizer: { name: 'فيصل', title: 'أنت' },
  target: { ancestor: 'مبارك', city: 'الرياض', gender: 'm', minors: false, invited: 46 },
  when: null, cancelReason: null, attended: null,
  questions: [
    { id: 'q1', text: 'هل ترغب في المشاركة؟', multi: false, options: ['نعم', 'ربما', 'لا'], counts: [27, 8, 3], mine: [0] },
    { id: 'q2', text: 'أي الأيام تناسبك؟', multi: true, options: ['الخميس', 'الجمعة', 'السبت'], counts: [19, 24, 7], mine: [1] },
  ],
  responses: 38, help: 6, helpers: ['ماجد', 'تركي', 'خالد'], coming: { yes: 0, maybe: 0, no: 0 },
  me: { help: false, name_to_organizer: true, coming: null }, share: null,
};
export const GATHERING_CONFIRMED = {
  ...GATHERING, state: 'confirmed', when: { date: '2026-12-04', time: 'بعد العصر', place: 'ملعب حي النرجس', details: null },
  coming: { yes: 31, maybe: 6, no: 2 }, me: { help: false, name_to_organizer: true, coming: 'yes' },
};

// Ihsan: a family case, invented amounts.
export const IHSAN_HOME = (raised) => ({
  fund: { legalName: 'صندوق أسرة آل الوادي', accounts: [{ purpose: 'sadaqa', bank: 'البنك', iban: 'SA00 0000 0000 0000 0000 0001' }] },
  cases: [{ id: ID.fundCase, title: 'سداد إيجار متأخر لأسرة من العائلة', category: 'debt', target: 5000, raised, state: 'open' }],
  isTreasurer: false, hasZakat: false,
});
export const CASE = (raised, donors = []) => ({ id: ID.fundCase, title: 'سداد إيجار متأخر لأسرة من العائلة', category: 'debt', target: 5000, raised, state: 'open', donors, mine: [], owner: false });
export const BILL = (state, received) => [{
  id: 'bill1', requester: 'قريب لك', title: 'فاتورة كهرباء', biller: 'شركة الكهرباء', amount: 860, state,
  stateText: state === 'confirmed' ? 'أكّد صاحبها أنها سُددت' : 'بانتظار من يسددها', reference: null, mine: false, helping: state !== 'open',
  showName: false, note: null, household: 5, orphans: null, received, remaining: 860 - received,
  payments: received ? [{ id: 'pay1', declared: received, answer: 'received', received, mine: true }] : [],
}];

// A synthetic family for the print mockup: 4 generations under one root.
export function printTree() {
  const names = ['محمد', 'عبدالله', 'سعد', 'خالد', 'فهد', 'سليمان', 'إبراهيم', 'ناصر', 'عبدالعزيز', 'تركي', 'سلطان', 'فيصل', 'ماجد', 'عمر', 'علي', 'حمد', 'راشد', 'بندر', 'نايف', 'مشعل', 'يوسف', 'صالح', 'أحمد', 'عبدالرحمن'];
  const women = ['نورة', 'سارة', 'لولوة', 'حصة', 'منيرة', 'الجوهرة', 'هيا', 'ريم'];
  const nodes = [{ id: 'r', name: 'مبارك', gender: 'm', alive: false, parent: null, depth: 0 }];
  let k = 0;
  const kids = [4, 3, 2];
  (function add(parent, depth) {
    if (depth > 3) return;
    const n = depth === 1 ? 4 : 2 + ((k * 7) % 3);
    for (let i = 0; i < n; i++) {
      const f = (k % 5) === 4;
      const id = `n${k}`;
      nodes.push({ id, name: f ? women[k % women.length] : names[k % names.length], gender: f ? 'f' : 'm', alive: depth > 1, parent, depth });
      k++;
      if (!f) add(id, depth + 1);
    }
  })('r', 1);
  return { root: 'r', rootName: 'مبارك', nasab: ['صالح', 'عثمان'], family: 'آل الوادي', generations: 4, cut: 0, hiddenWomen: 0, max: 600, nodes };
}
