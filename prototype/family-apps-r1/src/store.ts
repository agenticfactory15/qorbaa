// The prototype's whole state: which journey, which simulated device and conditions, the family app's configuration,
// and where the user is. In memory only (a reload starts over); the panel can reset any journey.
import { useSyncExternalStore } from 'react';

export type Device = 'android' | 'iphone' | 'iphone_old' | 'desktop';
export type Journey = 'A' | 'B' | 'C' | 'D' | 'F';
export type Entitlement = 'trial' | 'active' | 'grace' | 'expired' | 'suspended';
export type Eligibility = 'eligible' | 'secondary' | 'unverified' | 'multi';
export const OPTIONAL_MODULES = [
  { key: 'feed', label: 'أخبار العائلة', href: '/feed' },
  { key: 'gatherings', label: 'اللقاءات والمناسبات', href: '/gatherings' },
  { key: 'games', label: 'الألعاب', href: '/games' },
  { key: 'ihsan', label: 'الإحسان والصندوق', href: '/ihsan' },
  { key: 'history', label: 'تاريخ العائلة والكتيّب', href: '/history' },
  { key: 'stats', label: 'الإحصاءات', href: '/stats' },
] as const;
export const CORE_MODULES = ['الشجرة والأنساب', 'الدعوات', 'الملف الشخصي والحساب', 'التنبيهات والرسائل', 'الخصوصية والحوكمة'];

export interface AppConfig {
  name: string; short: string; slug: string;
  primary: string; secondary: string; symbol: number; logo: string | null;
  welcome: string; invite: string; notifName: string; cover: number;
  brand: 'co' | 'white'; policy: 'mandatory' | 'optional'; hidden: string[];
}
export interface Version { v: number; at: string; by: string; note: string; config: AppConfig }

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
  welcome: `أهلًا بك في عائلة ${family}… هنا يجتمع أهلك وأقاربك`,
  invite: `حمّل تطبيق عائلة ${family} وكن على تواصل دائم مع أهلك وأقاربك`,
  notifName: `عائلة ${family}`, cover: 0, brand: 'co', policy: 'mandatory', hidden: [],
});

export interface State {
  journey: Journey | null;
  device: Device;
  entry: 'whatsapp' | 'browser';
  inviteKind: 'personal' | 'family';
  inviteState: 'open' | 'expired' | 'used';
  permissionAnswer: 'ask' | 'deny';
  providerFail: boolean;
  lostContext: boolean;
  eligibility: Eligibility;
  offline: boolean;
  entitlement: Entitlement;
  published: boolean;
  live: AppConfig;           // the published configuration
  draft: AppConfig;          // what the wizard / console edits
  versions: Version[];
  // where the device is
  screen: string;            // a prototype screen id, or 'real' for a real app route
  path: string;              // the real app route when screen === 'real'
  host: 'qorbaa' | 'family'; // which origin the device shows
  chrome: 'browser' | 'wa' | 'standalone' | 'none'; // what surrounds the page: a browser tab, WhatsApp's browser, the installed app, or the OS
  sheet: null | 'android-install' | 'ios-share' | 'permission' | 'settings-help'; // an OS layer over the page (simulated)
  installed: boolean;        // the family app is on the home screen
  push: 'none' | 'local' | 'bound' | 'denied' | 'exception' | 'revoked';
  signedIn: boolean;
  member: 'founder' | 'new' | 'existing' | 'admin';
  banner: { title: string; body: string } | null;
  previewing: boolean;       // the admin tries the draft in the real screens before publishing
  announcements: { at: string; text: string }[];
  log: string[];             // what the prototype simulated, shown in the panel
}

const fresh = (): State => ({
  journey: null, device: 'android', entry: 'whatsapp', inviteKind: 'family', inviteState: 'open', permissionAnswer: 'ask',
  providerFail: false, lostContext: false, eligibility: 'eligible', offline: false, entitlement: 'trial', published: false,
  live: defaultConfig(), draft: defaultConfig(), versions: [],
  screen: 'launcher', path: '/', host: 'qorbaa', chrome: 'browser', sheet: null, installed: false, push: 'none', signedIn: false, member: 'founder',
  banner: null, previewing: false, announcements: [], log: [],
});

let state = fresh();
const subs = new Set<() => void>();
export const get = () => state;
/** The configuration the device shows: the draft while previewing, else the published one. */
export const shown = (s: State) => (s.previewing ? s.draft : s.live);
export function set(p: Partial<State> | ((s: State) => Partial<State>)) {
  state = { ...state, ...(typeof p === 'function' ? p(state) : p) };
  subs.forEach(f => f());
}
export const note = (line: string) => set(s => ({ log: [line, ...s.log].slice(0, 30) }));
export const useStore = () => useSyncExternalStore(cb => { subs.add(cb); return () => subs.delete(cb); }, get);
/** Go to a prototype screen, or to a real app route («real:/tree»). */
export function go(to: string) {
  if (to.startsWith('real:')) set({ screen: 'real', path: to.slice(5) });
  else set({ screen: to });
  document.querySelector('.dev-scroll')?.scrollTo({ top: 0 });
}
/** Start a journey from its beginning, keeping the device conditions chosen in the panel. */
export function start(j: Journey) {
  const keep = { device: state.device, entry: state.entry, inviteKind: state.inviteKind, inviteState: state.inviteState, permissionAnswer: state.permissionAnswer,
    providerFail: state.providerFail, lostContext: state.lostContext, eligibility: state.eligibility, offline: state.offline, entitlement: state.entitlement };
  const published = j === 'C' || j === 'D' || j === 'F';
  const cfg = { ...defaultConfig(), policy: state.live.policy };
  state = { ...fresh(), ...keep, journey: j, published, live: cfg, draft: cfg,
    versions: published ? [{ v: 1, at: '٢ جمادى الآخرة ١٤٤٨', by: 'عبدالرحمن', note: 'النشر الأول', config: cfg }] : [],
    member: j === 'A' ? 'founder' : j === 'B' || j === 'F' ? 'admin' : j === 'C' ? 'new' : 'existing',
    signedIn: j === 'B' || j === 'D' || j === 'F', host: j === 'F' ? 'family' : 'qorbaa', chrome: j === 'F' ? 'standalone' : j === 'C' || j === 'D' ? 'none' : 'browser', installed: j === 'F', push: j === 'F' ? 'bound' : 'none' };
  subs.forEach(f => f());
  go(j === 'A' ? 'offer' : j === 'B' ? 'real:/family-settings?family=fam' : j === 'C' ? 'whatsapp' : j === 'D' ? 'whatsapp' : 'console');
}
export const reset = () => { state = fresh(); subs.forEach(f => f()); };
