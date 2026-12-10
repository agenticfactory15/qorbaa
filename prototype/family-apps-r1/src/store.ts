// The prototype's whole state: the scenario conditions chosen in the lab panel, the family app's configuration, the
// person's progress (intent, tree, account, install, notifications, relatives, completion) and where the device is.
// Kept in this browser (localStorage) so closing or reloading resumes the journey (owner's item 13); «ابدأ من جديد» clears it.
import { useSyncExternalStore } from 'react';

export type Device = 'android' | 'iphone' | 'iphone_old' | 'desktop';
export type Journey = 'P' | 'A' | 'B' | 'C' | 'D' | 'F' | 'G' | 'H' | 'I' | 'J';
export type Entitlement = 'trial' | 'active' | 'grace' | 'expired' | 'suspended';
/** What verification finds (#234 A/R): lineage member, matching lineage awaiting confirmation, verified non-lineage, no match, several eligible apps. */
export type Eligibility = 'eligible' | 'pending' | 'nonlineage' | 'unmatched' | 'multi';
export type Level = 1 | 0.5 | 0 | 'na';
export const OPTIONAL_MODULES = [
  { key: 'feed', label: 'أخبار العائلة', href: '/feed' },
  { key: 'gatherings', label: 'اللقاءات والمناسبات', href: '/gatherings' },
  { key: 'games', label: 'الألعاب والتحديات', href: '/games' },
  { key: 'ihsan', label: 'الإحسان والصندوق', href: '/ihsan' },
  { key: 'history', label: 'تاريخ العائلة والكتيّب', href: '/history' },
  { key: 'stats', label: 'الإحصاءات', href: '/stats' },
] as const;
export const CORE_MODULES = ['الشجرة والأنساب', 'الدعوات', 'الملف الشخصي والحساب', 'التنبيهات والرسائل', 'الخصوصية والحوكمة'];

/** Owner's decision 6: thirteen equal items. */
export const CATS: [string, string][] = [
  ['birth', 'تاريخ الميلاد'], ['city', 'المدينة'], ['phone', 'رقم الجوال'], ['father', 'الأب'], ['mother', 'الأم'],
  ['brothers', 'الإخوة'], ['sisters', 'الأخوات'], ['spouse', 'الزوج أو الزوجة'], ['children', 'الأبناء والبنات'],
  ['uncles', 'الأعمام'], ['aunts', 'العمات'], ['mUncles', 'الأخوال'], ['mAunts', 'الخالات'],
];
export const RELS = ['أب', 'أم', 'أخ', 'أخت', 'ابن', 'بنت', 'زوج', 'زوجة', 'أم من الرضاع'] as const;
export type Rel = (typeof RELS)[number];

export interface AppConfig {
  name: string; short: string; slug: string;
  primary: string; secondary: string; symbol: number; logo: string | null;
  welcome: string; invite: string; notifName: string; cover: number;
  brand: 'co' | 'white'; policy: 'mandatory' | 'optional'; hidden: string[];
}
export interface Version { v: number; at: string; by: string; note: string; config: AppConfig }
export interface Added { name: string; rel: Rel; result: 'saved' | 'linked' | 'pending' | 'deferred' | 'existing' | 'rejected'; alive: boolean }

export const PALETTES = [
  { name: 'أخضر قُربى', primary: '#1C5953', secondary: '#C49A4A' },
  { name: 'نيلي', primary: '#25406B', secondary: '#C9A227' },
  { name: 'عنّابي', primary: '#7A2E3A', secondary: '#C49A4A' },
  { name: 'بني', primary: '#6B4423', secondary: '#2E7D73' },
  { name: 'رمادي فحمي', primary: '#2F3A3D', secondary: '#B8862B' },
];
export const defaultConfig = (family = 'الوادي'): AppConfig => ({
  name: `تطبيق عائلة ${family}`, short: family, slug: 'alwadi',
  primary: PALETTES[0]!.primary, secondary: PALETTES[0]!.secondary, symbol: 0, logo: null,
  welcome: `حيّاك الله في عائلة ${family}`,
  invite: 'مجتمع عائلتنا في جوالاتنا — انضم إلى مجتمع عائلتنا',
  notifName: `عائلة ${family}`, cover: 0, brand: 'co', policy: 'mandatory', hidden: [],
});
const startLevels = (): Record<string, Level> => ({ birth: 1, city: 1, phone: 0, father: 1, mother: 0, brothers: 0.5, sisters: 0, spouse: 1, children: 0.5, uncles: 1, aunts: 0, mUncles: 0, mAunts: 0 });

export interface State {
  journey: Journey | null;
  // lab conditions (the panel; not the product)
  device: Device;
  entry: 'whatsapp' | 'browser';
  inviteKind: 'family' | 'personal';
  inviteState: 'open' | 'expired' | 'used';
  community: 'established' | 'large' | 'new';
  searchResult: 'one' | 'multi' | 'none' | 'error';
  existingRole: 'moderator' | 'member';
  similarNames: boolean;
  providerFail: boolean;
  lostContext: boolean;
  eligibility: Eligibility;
  offline: boolean;
  entitlement: Entitlement;
  installState: 'none' | 'installed' | 'unknown';
  publishResult: 'ok' | 'pending' | 'error';
  relMatch: 'new' | 'found' | 'ambiguous' | 'duplicate' | 'noFamily' | 'noRecord';
  relGov: 'saved' | 'pending' | 'rejected';
  encoding: 'ok' | 'bad';
  // the person's progress
  intent: 'app' | 'tree' | 'join';
  family: string;
  method: '' | 'ged' | 'excel' | 'photo' | 'manual';
  account: boolean;
  treeReady: boolean;
  draftSaved: boolean;
  published: boolean;
  live: AppConfig;
  draft: AppConfig;
  versions: Version[];
  installed: boolean;
  push: 'none' | 'local' | 'bound' | 'denied' | 'exception' | 'revoked';
  signedIn: boolean;
  verified: boolean;
  levels: Record<string, Level>;
  closed: string[];
  added: Added[];
  suggestionsOff: string[];
  announcements: { at: string; text: string }[];
  imported: { total: number; added: number; linked: number; deferred: number; skipped: number; manual?: boolean } | null;
  photoPending: boolean;
  about: boolean;
  joined: number;
  shared: string[];
  dismissed: string[];
  life: Record<string, string>;
  // where the device is
  screen: string;
  path: string;
  history: string[];
  host: 'qorbaa' | 'family';
  chrome: 'browser' | 'wa' | 'standalone' | 'none';
  sheet: null | 'android-install' | 'ios-share' | 'permission' | 'settings-help';
  banner: { title: string; body: string } | null;
  previewing: boolean;
  member: 'founder' | 'new' | 'existing' | 'admin';
  log: string[];
}

const fresh = (): State => ({
  journey: 'P', device: 'android', entry: 'whatsapp', inviteKind: 'family', inviteState: 'open', community: 'established',
  searchResult: 'none', existingRole: 'moderator', similarNames: false, providerFail: false, lostContext: false, eligibility: 'eligible',
  offline: false, entitlement: 'trial', installState: 'none', publishResult: 'ok', relMatch: 'new', relGov: 'saved', encoding: 'ok',
  intent: 'app', family: 'الوادي', method: '', account: false, treeReady: false, draftSaved: false, published: false,
  live: defaultConfig(), draft: defaultConfig(), versions: [], installed: false, push: 'none', signedIn: false, verified: false,
  levels: startLevels(), closed: [], added: [], suggestionsOff: [], announcements: [], imported: null, photoPending: false, about: false, joined: 0, shared: [], dismissed: [], life: {},
  screen: 'public', path: '/', history: [], host: 'qorbaa', chrome: 'browser', sheet: null, banner: null, previewing: false, member: 'founder', log: [],
});

const KEY = 'qurba.proto.r1';
const load = (): State => { try { const x = JSON.parse(localStorage.getItem(KEY) ?? 'null'); if (x && x.v === 2) return { ...fresh(), ...x.s, sheet: null, banner: null }; } catch { /* storage blocked */ } return fresh(); };
let state = load();
const subs = new Set<() => void>();
const save = () => { try { localStorage.setItem(KEY, JSON.stringify({ v: 2, s: state })); } catch { /* storage blocked: this visit only */ } };
const emit = () => { save(); subs.forEach(f => f()); };
export const get = () => state;
/** The configuration the device shows: the draft while previewing, else the published one. */
export const shown = (s: State) => (s.previewing ? s.draft : s.live);
export function set(p: Partial<State> | ((s: State) => Partial<State>)) { state = { ...state, ...(typeof p === 'function' ? p(state) : p) }; emit(); }
export const note = (line: string) => set(s => ({ log: [line, ...s.log].slice(0, 40) }));
export const useStore = () => useSyncExternalStore(cb => { subs.add(cb); return () => subs.delete(cb); }, get);
/** Go to a prototype screen, or to a real app route («real:/tree»). Keeps a history for «رجوع». */
export function go(to: string) {
  const here = state.screen === 'real' ? 'real:' + state.path : state.screen;
  const history = [...state.history, here].slice(-40);
  if (to.startsWith('real:')) set({ screen: 'real', path: to.slice(5), history });
  else set({ screen: to, history });
  document.querySelector('.dev-scroll')?.scrollTo({ top: 0 });
}
export function back() {
  const h = [...state.history]; const to = h.pop() ?? 'public';
  if (to.startsWith('real:')) set({ screen: 'real', path: to.slice(5), history: h }); else set({ screen: to, history: h });
}

/** Percentage over the active applicable items (owner's decision 6), or null when no reminder remains (all complete, closed or not applicable). */
export function completion(s: State) {
  const act = CATS.filter(([k]) => s.levels[k] !== 'na' && !s.closed.includes(k));
  if (!act.some(([k]) => s.levels[k] !== 1)) return null; // no reminder left: a positive message, not a percentage
  return Math.round((100 * act.reduce((a, [k]) => a + (s.levels[k] as number), 0)) / act.length);
}

/** Start a journey from its beginning, keeping the lab conditions chosen in the panel. */
export function start(j: Journey) {
  const keep: Partial<State> = {};
  for (const k of ['device', 'entry', 'inviteKind', 'inviteState', 'community', 'searchResult', 'existingRole', 'similarNames', 'providerFail', 'lostContext',
    'eligibility', 'offline', 'entitlement', 'installState', 'publishResult', 'relMatch', 'relGov', 'encoding'] as const) (keep as Record<string, unknown>)[k] = state[k];
  const published = ['C', 'D', 'F', 'G', 'I', 'J'].includes(j);
  const cfg = { ...defaultConfig(), policy: state.live.policy };
  const member = j === 'P' || j === 'A' || j === 'H' ? 'founder' : j === 'C' ? 'new' : j === 'D' || j === 'G' || j === 'I' ? 'existing' : 'admin';
  const inApp = j === 'F' || j === 'G' || j === 'I' || j === 'J';
  state = { ...fresh(), ...keep, journey: j, published, live: cfg, draft: cfg, member,
    versions: published ? [{ v: 1, at: '٢ جمادى الآخرة ١٤٤٨', by: 'عبدالرحمن', note: 'النشر الأول', config: cfg }] : [],
    signedIn: j === 'B' || inApp || j === 'D', account: j === 'B' || inApp || j === 'D', treeReady: j !== 'P' && j !== 'A' && j !== 'H',
    verified: inApp || j === 'B', host: inApp ? 'family' : 'qorbaa', chrome: inApp ? 'standalone' : j === 'C' || j === 'D' ? 'none' : 'browser',
    installed: inApp, push: inApp ? 'bound' : 'none', intent: j === 'H' ? 'tree' : 'app' };
  emit();
  const first: Record<Journey, string> = { P: 'public', A: 'public', B: 'real:/family-settings?family=fam', C: 'whatsapp', D: 'whatsapp', F: 'console', G: 'relatives', H: 'method', I: 'completion', J: 'setup' };
  go(first[j]); set({ history: [] });
}
export const reset = () => { state = fresh(); emit(); };
