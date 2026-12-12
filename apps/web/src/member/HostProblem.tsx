import type { CachedHostIdentity } from '../family-apps/branding';
import { Brand, MScreen, MTitle } from './parts';

// #265 P1, prototype `suspended` and `offline`: what the family app's own address says when it cannot open.
// R1: GET /api/family-apps/by-host answers the same 404 {error:'app_unavailable', generalOrigin} for an unknown and a
// suspended app, so the family is named from the identity this device last saw on this host (cachedHostIdentity).

const asApp = (id: CachedHostIdentity | null) => (id ? { branding: { name: id.name, shortName: id.shortName } } : null);

export function SuspendedScreen({ identity, generalOrigin }: { identity: CachedHostIdentity; generalOrigin: string | null }) {
  const short = identity.shortName ?? identity.name;
  return (
    <MScreen>
      {short && <Brand app={asApp(identity)} />}
      <MTitle>{short ? `تطبيق ${short} متوقف حاليًا` : 'تطبيق العائلة متوقف حاليًا'}</MTitle>
      <p className="lead">بيانات العائلة محفوظة كلها، وتستطيع الوصول إليها في قُربى العام بحسب صلاحياتك. لا تصل إشعارات التطبيق أثناء التوقف.</p>
      {generalOrigin && <div className="m-actions"><a className="btn primary" href={generalOrigin}>تابع عبر قربى العام</a></div>}
    </MScreen>
  );
}

export function OfflineScreen({ identity, onRetry }: { identity: CachedHostIdentity | null; onRetry: () => void }) {
  return (
    <MScreen>
      {identity?.shortName && <Brand app={asApp(identity)} />}
      <MTitle>أنت دون اتصال</MTitle>
      <p className="lead">تظهر أخبار العائلة وبياناتها حين يعود الاتصال، وتكمل من حيث توقفت. لا نحفظ بيانات العائلة الخاصة على الجهاز.</p>
      <div className="m-actions"><button type="button" className="btn primary" onClick={onRetry}>أعد المحاولة</button></div>
    </MScreen>
  );
}
