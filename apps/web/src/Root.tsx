import { App } from './App';
import { Account, ResetPassword, SignIn, VerifyEmail } from './auth/AuthScreens';
import { InviteFlow } from './invite/InviteFlow';
import { TreeScreen } from './tree/TreeScreen';
import { ApprovalsPage, FamilySettingsPage, RequestsPage } from './governance/Governance';
import { JoinFlow } from './join/JoinFlow';
import { validFamilySlug } from '@qurba/arabic';
import { Consents, Home, PostPage, Publish } from './feed/Feed';
import { AdminConsole, FeedbackPage, ModerationPage } from './moderation/Moderation';
import { AppFrame, type NavKey } from './frame/AppFrame';
import { useHostBranding } from './family-apps/branding';
import { alreadyWelcomed, MemberJourney } from './member/MemberJourney';
import { GeneralScreen } from './member/General';
import { isStandalone } from './notifications/push';
// Kept in the first bundle: the import screens are opened straight from founding, and their tests read them at once.
import { Confirmations, ImportScreen } from './imports/ImportScreen';
import { DataQuality } from './tree/DataQuality';

import { Suspense } from 'react';
import { lazyRoute } from './frame/lazyRoute';

// D-295 (8), batch 5: pages beyond the first screens are separate chunks (frame/lazyRoute.tsx).
const LineagePage = lazyRoute(() => import('./catalog/CatalogScreens'), 'LineagePage');
const TribesPage = lazyRoute(() => import('./catalog/CatalogScreens'), 'TribesPage');
const ProfileCompletion = lazyRoute(() => import('./profile/ProfileCompletion'), 'ProfileCompletion');
const RelativesPage = lazyRoute(() => import('./tree/RelativesPage'), 'RelativesPage');
const LifeReview = lazyRoute(() => import('./tree/LifeReview'), 'LifeReview');
const FamilyConnections = lazyRoute(() => import('./tree/FamilyConnections'), 'FamilyConnections');
const PrintTreePage = lazyRoute(() => import('./tree/PrintTree'), 'PrintTreePage');
const FamilyChangesPage = lazyRoute(() => import('./tree/FamilyChanges'), 'FamilyChangesPage');
const FamilySetupPage = lazyRoute(() => import('./governance/FamilySetup'), 'FamilySetupPage');
const TreePhotoAdminPage = lazyRoute(() => import('./help/TreePhoto'), 'TreePhotoAdminPage');
const TreePhotoPage = lazyRoute(() => import('./help/TreePhoto'), 'TreePhotoPage');
const BulkInvite = lazyRoute(() => import('./tree/BulkInvite'), 'BulkInvite');
const MyEdits = lazyRoute(() => import('./tree/MyEdits'), 'MyEdits');
const BookletPage = lazyRoute(() => import('./pages/Booklet'), 'BookletPage');
const PrivacyScreen = lazyRoute(() => import('./privacy/PrivacyScreen'), 'PrivacyScreen');
const CardPage = lazyRoute(() => import('./pages/Pages'), 'CardPage');
const EldersPage = lazyRoute(() => import('./pages/Pages'), 'EldersPage');
const FamilyPageView = lazyRoute(() => import('./pages/Pages'), 'FamilyPageView');
const InLawsPage = lazyRoute(() => import('./pages/InLaws'), 'InLawsPage');
const NotesPage = lazyRoute(() => import('./pages/Pages'), 'NotesPage');
const PublicCardPage = lazyRoute(() => import('./pages/Pages'), 'PublicCardPage');
const WafaPage = lazyRoute(() => import('./pages/Pages'), 'WafaPage');
const CasePage = lazyRoute(() => import('./ihsan/Ihsan'), 'CasePage');
const FundConsole = lazyRoute(() => import('./ihsan/Ihsan'), 'FundConsole');
const IhsanHomePage = lazyRoute(() => import('./ihsan/Ihsan'), 'IhsanHomePage');
const ReferralsPage = lazyRoute(() => import('./ihsan/Ihsan'), 'ReferralsPage');
const RequestPage = lazyRoute(() => import('./ihsan/Ihsan'), 'RequestPage');
const FundApprovalsPage = lazyRoute(() => import('./ihsan/FundGovernance'), 'FundApprovalsPage');
const FundSettingsPage = lazyRoute(() => import('./ihsan/FundGovernance'), 'FundSettingsPage');
const AppWizard = lazyRoute(() => import('./family-apps/AppWizard'), 'AppWizard');
const AppConsole = lazyRoute(() => import('./family-apps/AppConsole'), 'AppConsole');
const FoundingStartPage = lazyRoute(() => import('./family-apps/FoundingSteps'), 'FoundingStartPage');
const NotificationsPage = lazyRoute(() => import('./notifications/Notifications'), 'NotificationsPage');
const CityRelatives = lazyRoute(() => import('./pages/CityRelatives'), 'CityRelatives');
const SilaPage = lazyRoute(() => import('./pages/Sila'), 'SilaPage');
const ThreadPage = lazyRoute(() => import('./messages/Messages'), 'ThreadPage');
const InboxPage = lazyRoute(() => import('./messages/Inbox'), 'InboxPage');
const GatheringView = lazyRoute(() => import('./gatherings/Gatherings'), 'GatheringView');
const GatheringsPage = lazyRoute(() => import('./gatherings/Gatherings'), 'GatheringsPage');
const NewGathering = lazyRoute(() => import('./gatherings/Gatherings'), 'NewGathering');
const AbilitiesPage = lazyRoute(() => import('./games/Games'), 'AbilitiesPage');
const ChallengePage = lazyRoute(() => import('./games/Games'), 'ChallengePage');
const ChallengePick = lazyRoute(() => import('./games/Games'), 'ChallengePick');
const ChampionsPage = lazyRoute(() => import('./games/Games'), 'ChampionsPage');
const GameIntro = lazyRoute(() => import('./games/Games'), 'GameIntro');
const GamePlay = lazyRoute(() => import('./games/Games'), 'GamePlay');
const GamesHub = lazyRoute(() => import('./games/Games'), 'GamesHub');
const GamesPrivacy = lazyRoute(() => import('./games/Games'), 'GamesPrivacy');
const GuestPage = lazyRoute(() => import('./games/Games'), 'GuestPage');

/**
 * Routes: /i/<token> personal invitation (UX-SPEC §8.1); /sign-in, /account, /reset/<token>, /verify-email/<token>
 * (sign-in after verification, D-084, D-088); everything else is the welcome screen.
 */
/** A page in the app frame; the bars stay while a page's chunk arrives (a quiet placeholder, not a spinner). */
const frame = (current: NavKey, el: JSX.Element) => <AppFrame current={current}><Suspense fallback={<div className="page-loading" aria-busy="true" />}>{el}</Suspense></AppFrame>;

/** The page for an address. Pages that arrive as their own chunk show the plain page meanwhile (frame pages keep the bars). */
export function Root(props: { path?: string; search?: string } = {}) {
  return <Suspense fallback={null}><Routes {...props} /></Suspense>;
}

function Routes({ path: rawPath = window.location.pathname, search: rawSearch = window.location.search }: { path?: string; search?: string } = {}) {
  const q = rawPath.indexOf('?');
  const path = q >= 0 ? rawPath.slice(0, q) : rawPath;
  const search = rawSearch || (q >= 0 ? rawPath.slice(q) : '');
  const token = (prefix: string) => new RegExp(`^/${prefix}/([A-Za-z0-9_-]+)/?$`).exec(path)?.[1];
  // #265 P1: on a family app's own host, its invite links open the relative's journey (prototype member.tsx); the
  // installed app opened from its icon resumes it until the welcome. The general site keeps InviteFlow and JoinFlow.
  const { app: hostApp } = useHostBranding();
  const familyHost = hostApp?.id ? hostApp : null;
  if (/^\/general\/?$/.test(path)) return <GeneralScreen search={search} />;
  if (familyHost) {
    const personal = token('i');
    if (personal) return <MemberJourney key={path} entry={{ kind: 'personal', token: personal }} />;
    const slug = token('f');
    if (slug && validFamilySlug(slug)) return <MemberJourney key={path} entry={{ kind: 'family', slug }} />;
    if (/^\/?$/.test(path) && isStandalone() && !alreadyWelcomed(familyHost.id!)) {
      return <MemberJourney key="root" entry={{ kind: 'root' }} fallback={frame('home', <Home />)} />;
    }
    // Owner report 2026-12-13: the app's bare address opened in a browser starts the same journey as the family link
    // (install, notifications, verification) until this device was welcomed; a signed-in member settles on his outcome.
    // Owner report 2026-12-17 (D-302): a family that asks for the app and its notifications always shows the install
    // screen in the browser, also to a member welcomed before (removing the app does not clear the browser's memory).
    if (/^\/?$/.test(path) && !isStandalone() && familyHost.inviteSlug && validFamilySlug(familyHost.inviteSlug)
      && (familyHost.mandatoryPush || !alreadyWelcomed(familyHost.id!))) {
      return <MemberJourney key="bare" entry={{ kind: 'family', slug: familyHost.inviteSlug }} fallback={frame('home', <Home />)} />;
    }
  }
  const invite = token('i');
  if (invite) return <InviteFlow token={invite} />;
  const jt = token('join');
  if (jt) return <JoinFlow token={jt} />;
  const familySlug = token('f');
  if (familySlug && validFamilySlug(familySlug)) return <JoinFlow token={`family:${familySlug}`} />;
  if (/^\/join\/?$/.test(path)) { const q = new URLSearchParams(search); const intent = q.get('intent'); return <JoinFlow intent={intent === 'app' || intent === 'tree' || intent === 'join' ? intent : undefined} ownFamily={q.get('ownFamily') === '1'} preset={{ family: q.get('family') ?? undefined, tribe: q.get('tribe') ?? undefined }} />; }
  // /g/<token>: a relative's challenge from WhatsApp, played without an account (D-117).
  const guest = token('g');
  if (guest) return <GuestPage token={guest} />;
  // /c/<token>: the lineage card's QR code, read-only and without sign-in (owner's note 2026-11-24).
  const publicCard = token('c');
  if (publicCard) return <PublicCardPage token={publicCard} />;
  const reset = token('reset');
  if (reset) return <ResetPassword token={reset} />;
  const verify = token('verify-email');
  if (verify) return <VerifyEmail token={verify} />;
  if (/^\/sign-in\/?$/.test(path)) return <SignIn search={search} />;
  if (/^\/account\/?$/.test(path)) return frame('account', <Account search={search} />);
  if (/^\/profile\/complete\/?$/.test(path)) return frame(null, <ProfileCompletion search={search} />);
  if (/^\/relatives\/?$/.test(path)) return frame('tree', <RelativesPage />);
  if (/^\/relatives\/life-review\/?$/.test(path)) return frame('tree', <LifeReview />);
  if (/^\/tree\/?$/.test(path)) return frame('tree', <TreeScreen />);
  if (/^\/tree\/family-connections\/?$/.test(path)) return frame('tree', <FamilyConnections />);
  // D-118 §3: print a tree to PDF.
  // #86: «تعديلاتي», my changes to the tree.
  if (/^\/tree\/edits\/?$/.test(path)) return frame('tree', <MyEdits />);
  // Owner's note of 2026-11-24: «جودة البيانات».
  if (/^\/tree\/quality\/?$/.test(path)) return frame('tree', <DataQuality />);
  if (/^\/tree\/print\/?$/.test(path)) return frame('tree', <PrintTreePage search={search} />);
  if (/^\/tree\/changes\/?$/.test(path)) return frame('tree', <FamilyChangesPage search={search} />);
  // #152: the family's rules, my requests, and what waits for my approval.
  if (/^\/family-settings\/?$/.test(path)) return frame('tree', <FamilySettingsPage search={search} />);
  if (/^\/family-app\/wizard\/?$/.test(path)) return frame('tree', <AppWizard search={search} />);
  if (/^\/family-app\/console\/?$/.test(path)) return frame('tree', <AppConsole search={search} />);
  if (/^\/family-app\/start\/?$/.test(path)) return frame('tree', <FoundingStartPage search={search} />);
  if (/^\/requests\/?$/.test(path)) return frame('tree', <RequestsPage />);
  if (/^\/approvals\/?$/.test(path)) return frame('tree', <ApprovalsPage />);
  if (/^\/family-setup\/?$/.test(path)) return frame('tree', <FamilySetupPage />);
  if (/^\/help\/tree-photo\/?$/.test(path)) return frame('tree', <TreePhotoPage />);
  if (/^\/admin\/tree-photo\/?$/.test(path)) return frame('account', <TreePhotoAdminPage />);
  // /tree/<person>: opens on that person, his card showing «صلة القرابة» (the public lineage card links here).
  const treeAt = /^\/tree\/([0-9a-f-]{36})\/?$/.exec(path)?.[1];
  if (treeAt) return frame('tree', <TreeScreen start={treeAt} fix={new URLSearchParams(search).get('fix') ?? undefined} kinship={new URLSearchParams(search).has('kinship')} />);
  if (/^\/import\/?$/.test(path)) return frame(null, <ImportScreen intent={new URLSearchParams(search).get('intent') === 'app' ? 'app' : undefined} />);
  const imp = /^\/import\/([0-9a-f-]{36})\/?$/.exec(path)?.[1];
  if (imp) return frame(null, <ImportScreen id={imp} intent={new URLSearchParams(search).get('intent') === 'app' ? 'app' : undefined} />);
  if (/^\/confirmations\/?$/.test(path)) return frame(null, <Confirmations />);
  if (/^\/invite\/?$/.test(path)) return frame(null, <BulkInvite />);
  if (/^\/privacy\/?$/.test(path)) return frame(null, <PrivacyScreen />);
  const post = /^\/post\/([0-9a-f-]{36})\/?$/.exec(path)?.[1];
  if (post) return frame(null, <PostPage id={post} />);
  if (/^\/publish\/?$/.test(path)) return frame('publish', <Publish />);
  const idOf = (prefix: string) => new RegExp(`^/${prefix}/([0-9a-f-]{36})/?$`).exec(path)?.[1];
  const notes = idOf('notes'); if (notes) return frame(null, <NotesPage id={notes} />);
  const wafa = idOf('wafa'); if (wafa) return frame(null, <WafaPage id={wafa} />);
  const card = idOf('card'); if (card) return frame(null, <CardPage id={card} />);
  // #87: the family booklet, made in the browser.
  const bk = /^\/family\/([0-9a-f-]{36})\/booklet\/?$/.exec(path)?.[1]; if (bk) return frame(null, <BookletPage id={bk} />);
  // D-298 «أصهار العائلة».
  const inl = /^\/family\/([0-9a-f-]{36})\/in-laws\/?$/.exec(path)?.[1]; if (inl) return frame('tree', <InLawsPage id={inl} />);
  const fam = idOf('family'); if (fam) return frame(null, <FamilyPageView id={fam} />);
  if (/^\/family\/?$/.test(path)) return frame(null, <FamilyPageView />);
  if (/^\/elders\/?$/.test(path)) return frame(null, <EldersPage />);
  if (/^\/tribes\/?$/.test(path)) return frame(null, <TribesPage />);
  const lin = idOf('lineage'); if (lin) return frame(null, <LineagePage id={lin} />);
  const ihCase = /^\/ihsan\/case\/([0-9a-f-]{36})\/?$/.exec(path)?.[1];
  if (ihCase) return frame('ihsan', <CasePage id={ihCase} />);
  if (/^\/ihsan\/request\/?$/.test(path)) return frame('ihsan', <RequestPage />);
  if (/^\/ihsan\/referrals\/?$/.test(path)) return frame('ihsan', <ReferralsPage />);
  if (/^\/ihsan\/?$/.test(path)) return frame('ihsan', <IhsanHomePage />);
  if (/^\/fund\/?$/.test(path)) return frame('ihsan', <FundConsole />);
  // #152 phase 3: approvals (treasurers and reviewers) and the fund's own settings (the family's moderator).
  if (/^\/fund\/approvals\/?$/.test(path)) return frame('ihsan', <FundApprovalsPage />);
  if (/^\/fund\/settings\/?$/.test(path)) return frame('ihsan', <FundSettingsPage />);
  // Qurba Games (D-113 to D-117).
  if (/^\/sila\/?$/.test(path)) return frame(null, <SilaPage />);
  if (/^\/relatives\/city\/?$/.test(path)) return frame(null, <CityRelatives search={search} />);
  // Family gatherings (#30, D-118 §2).
  if (/^\/gatherings\/?$/.test(path)) return frame(null, <GatheringsPage />);
  if (/^\/gatherings\/new\/?$/.test(path)) return frame(null, <NewGathering search={search} />);
  const gat = idOf('gatherings'); if (gat) return frame(null, <GatheringView id={gat} />);
  // D-124 conversations about one subject, and private messages between relatives (owner, 2026-11-24): the list is the
  // inbox's «الرسائل» tab.
  if (/^\/messages\/?$/.test(path)) return frame('inbox', <InboxPage initial="messages" />);
  const thr = idOf('messages'); if (thr) return frame(null, <ThreadPage id={thr} />);
  if (/^\/games\/?$/.test(path)) return frame('games', <GamesHub />);
  if (/^\/games\/abilities\/?$/.test(path)) return frame('games', <AbilitiesPage />);
  if (/^\/games\/champions\/?$/.test(path)) return frame('games', <ChampionsPage />);
  if (/^\/games\/privacy\/?$/.test(path)) return frame('games', <GamesPrivacy />);
  if (/^\/games\/challenge\/?$/.test(path)) return frame('games', <ChallengePick search={search} />);
  const gch = idOf('games/challenge'); if (gch) return frame('games', <ChallengePage id={gch} />);
  const gplay = /^\/games\/([a-z]+)\/play\/?$/.exec(path)?.[1];
  if (gplay) { const q = new URLSearchParams(search); const m = q.get('mode'); return <GamePlay game={gplay} mode={m === 'tutorial' ? 'tutorial' : 'play'} to={q.get('to') ?? undefined} />; }
  const gintro = /^\/games\/([a-z]+)\/?$/.exec(path)?.[1];
  if (gintro) return frame('games', <GameIntro game={gintro} />);
  if (/^\/moderation\/?$/.test(path)) return frame(null, <ModerationPage />);
  if (/^\/feedback\/?$/.test(path)) return frame(null, <FeedbackPage search={search} />);
  if (/^\/admin\/?$/.test(path)) return frame(null, <AdminConsole />);
  if (/^\/notifications\/?$/.test(path)) return frame(null, <NotificationsPage />);
  if (/^\/consents\/?$/.test(path)) return frame(null, <Consents />);
  if (/^\/inbox\/?$/.test(path)) return frame('inbox', <InboxPage />);
  if (/^\/(feed)?\/?$/.test(path)) return frame('home', <Home />);
  return <App />;
}
