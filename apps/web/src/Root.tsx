import { App } from './App';
import { Account, ResetPassword, SignIn, VerifyEmail } from './auth/AuthScreens';
import { InviteFlow } from './invite/InviteFlow';
import { ProfileCompletion } from './profile/ProfileCompletion';
import { TreeScreen } from './tree/TreeScreen';
import { Confirmations, ImportScreen } from './imports/ImportScreen';
import { BulkInvite } from './tree/BulkInvite';
import { PrivacyScreen } from './privacy/PrivacyScreen';
import { JoinFlow } from './join/JoinFlow';
import { Consents, Home, Inbox, PostPage, Publish } from './feed/Feed';
import { CardPage, EldersPage, FamilyPageView, NotesPage, WafaPage } from './pages/Pages';
import { CasePage, FundConsole, IhsanHomePage, ReferralsPage, RequestPage } from './ihsan/Ihsan';
import { AdminConsole, FeedbackPage, ModerationPage } from './moderation/Moderation';
import { NotificationsPage } from './notifications/Notifications';

/**
 * Routes: /i/<token> personal invitation (UX-SPEC §8.1); /sign-in, /account, /reset/<token>, /verify-email/<token>
 * (sign-in after verification, D-084, D-088); everything else is the welcome screen.
 */
export function Root({ path = window.location.pathname, search = window.location.search }: { path?: string; search?: string }) {
  const token = (prefix: string) => new RegExp(`^/${prefix}/([A-Za-z0-9_-]+)/?$`).exec(path)?.[1];
  const invite = token('i');
  if (invite) return <InviteFlow token={invite} />;
  const jt = token('join');
  if (jt) return <JoinFlow token={jt} />;
  if (/^\/join\/?$/.test(path)) return <JoinFlow />;
  const reset = token('reset');
  if (reset) return <ResetPassword token={reset} />;
  const verify = token('verify-email');
  if (verify) return <VerifyEmail token={verify} />;
  if (/^\/sign-in\/?$/.test(path)) return <SignIn search={search} />;
  if (/^\/account\/?$/.test(path)) return <Account search={search} />;
  if (/^\/profile\/complete\/?$/.test(path)) return <ProfileCompletion />;
  if (/^\/tree\/?$/.test(path)) return <TreeScreen />;
  if (/^\/import\/?$/.test(path)) return <ImportScreen />;
  const imp = /^\/import\/([0-9a-f-]{36})\/?$/.exec(path)?.[1];
  if (imp) return <ImportScreen id={imp} />;
  if (/^\/confirmations\/?$/.test(path)) return <Confirmations />;
  if (/^\/invite\/?$/.test(path)) return <BulkInvite />;
  if (/^\/privacy\/?$/.test(path)) return <PrivacyScreen />;
  const post = /^\/post\/([0-9a-f-]{36})\/?$/.exec(path)?.[1];
  if (post) return <PostPage id={post} />;
  if (/^\/publish\/?$/.test(path)) return <Publish />;
  const idOf = (prefix: string) => new RegExp(`^/${prefix}/([0-9a-f-]{36})/?$`).exec(path)?.[1];
  const notes = idOf('notes'); if (notes) return <NotesPage id={notes} />;
  const wafa = idOf('wafa'); if (wafa) return <WafaPage id={wafa} />;
  const card = idOf('card'); if (card) return <CardPage id={card} />;
  const fam = idOf('family'); if (fam) return <FamilyPageView id={fam} />;
  if (/^\/family\/?$/.test(path)) return <FamilyPageView />;
  if (/^\/elders\/?$/.test(path)) return <EldersPage />;
  const ihCase = /^\/ihsan\/case\/([0-9a-f-]{36})\/?$/.exec(path)?.[1];
  if (ihCase) return <CasePage id={ihCase} />;
  if (/^\/ihsan\/request\/?$/.test(path)) return <RequestPage />;
  if (/^\/ihsan\/referrals\/?$/.test(path)) return <ReferralsPage />;
  if (/^\/ihsan\/?$/.test(path)) return <IhsanHomePage />;
  if (/^\/fund\/?$/.test(path)) return <FundConsole />;
  if (/^\/moderation\/?$/.test(path)) return <ModerationPage />;
  if (/^\/feedback\/?$/.test(path)) return <FeedbackPage search={search} />;
  if (/^\/admin\/?$/.test(path)) return <AdminConsole />;
  if (/^\/notifications\/?$/.test(path)) return <NotificationsPage />;
  if (/^\/consents\/?$/.test(path)) return <Consents />;
  if (/^\/inbox\/?$/.test(path)) return <Inbox />;
  if (/^\/(feed)?\/?$/.test(path)) return <Home />;
  return <App />;
}
