import { useEffect, useState } from 'react';
import { inviteReturnPath } from '../auth/api';
import { getInvite } from '../invite/api';
import { joinStatus, linkInfo } from '../join/api';
import { MScreen, MTitle } from './parts';

// #265 P1, prototype `general`: «أنت في قُربى العام». A relative who left the family app's path (mandatory notifications
// refused, pending, non-lineage, suspended app) lands here on the general site; the invite travels in `returnTo` (R6) and
// stays usable. Identity and membership checks are the same here: «أكمل التعرف…» reopens the same invite on this site.
export function GeneralScreen({ search = '' }: { search?: string }) {
  const path = inviteReturnPath(new URLSearchParams(search).get('returnTo'));
  const [ctx, setCtx] = useState<string | null | undefined>(path ? undefined : null);
  const [verified, setVerified] = useState<boolean | null>(null);
  useEffect(() => {
    joinStatus().then(s => setVerified(s.state === 'verified'), () => setVerified(false));
    if (!path) return;
    const fam = /^\/f\/(.+)$/.exec(path)?.[1];
    const per = /^\/i\/(.+)$/.exec(path)?.[1];
    if (fam) linkInfo(`family:${fam}`).then(i => setCtx(i.family ? `دعوة إلى عائلة ${i.family}` : 'دعوتك'), () => setCtx('دعوتك'));
    else if (per) getInvite(per).then(v => setCtx(v.familyName ? `دعوة شخصية إلى عائلة ${v.familyName}` : 'دعوتك الشخصية'), () => setCtx('دعوتك'));
  }, [path]);
  if (ctx === undefined || verified === null) return <MScreen><p className="hint" role="status">لحظة…</p></MScreen>;
  const finish = !verified && path;
  return (
    <MScreen center={false}>
      {ctx && <p className="m-chip">محفوظ: {ctx}</p>}
      <MTitle>أنت في قُربى العام</MTitle>
      <p className="lead">قُربى العام فيه شجرة عائلتك وأقاربك وخدماتها كلها. نبقي دعوتك محفوظة، فلا تحتاج أن تطلبها من جديد.</p>
      <div className="m-actions">
        {finish && <a className="btn primary" href={path}>أكمل التعرف على مكانك في الشجرة</a>}
        <a className={finish ? 'btn quiet' : 'btn primary'} href="/tree">تصفح أقاربك</a>
      </div>
      {!verified && <p className="hint">التحقق من هويتك ومن انتمائك لا يتغير بالانتقال إلى قُربى العام.</p>}
      <div className="card flow m-offer"><b>ما الذي يمكنك فعله؟</b>
        <ul className="m-list"><li>تعود إلى تطبيق العائلة متى شئت بفتح الدعوة نفسها.</li><li>إن لم تكن من نسب هذه العائلة: ابدأ شجرة عائلتك أو تطبيقها.</li></ul>
        <div className="m-row">
          <a className="btn quiet small" href={verified ? "/join?ownFamily=1&intent=tree" : "/join?intent=tree"}>ابدأ شجرة عائلتك</a>
          <a className="btn quiet small" href={verified ? "/join?ownFamily=1&intent=app" : "/join?intent=app"}>أنشئ تطبيق عائلتكم</a>
        </div>
      </div>
    </MScreen>
  );
}
