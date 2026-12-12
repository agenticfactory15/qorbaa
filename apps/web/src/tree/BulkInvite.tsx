import { useEffect, useState } from 'react';
import { toArabicDigits } from '@qurba/calendar';
import { Shell } from '../auth/AuthScreens';
import { ApiError } from '../auth/api';
import { getInvitable, prepareInvites, relativesErrorText, waLink, type Invitable, type PreparedInvite } from './api';
import { askPush } from '../notifications/push';
import { FamilyInviteOption } from './FamilyInviteOption';

// Bulk invitations (FR-094): choose up to 20 unjoined relatives, then send each personal message through WhatsApp one by
// one. The app never sends messages itself. Closest relatives first; no counts or rankings of people (D-026).

const MAX = 20;

export function BulkInvite() {
  const [list, setList] = useState<Invitable[] | null>(null);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [prepared, setPrepared] = useState<PreparedInvite[] | null>(null);
  const [sent, setSent] = useState<Set<string>>(new Set());
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => { getInvitable().then(setList, e => setError(e instanceof ApiError && e.status === 401 ? 'out' : relativesErrorText('offline'))); }, []);
  const toggle = (id: string) => setPicked(s => { const n = new Set(s); if (n.has(id)) n.delete(id); else if (n.size < MAX) n.add(id); return n; });

  if (error === 'out') return <Shell><section className="flow"><h1 className="title">لست داخلًا</h1><a className="btn primary" href="/sign-in">الدخول</a></section></Shell>;
  if (prepared) {
    return (
      <Shell>
        <section className="flow">
          <h1 className="title">أرسل الدعوات</h1>
          <p className="lead">لكل قريب رسالة باسمه ورابطه الخاص. اضغط «أرسل» لكلٍّ منهم، وسيفتح واتساب.</p>
          <ul className="kids">
            {prepared.map(p => (
              <li key={p.personId} className="invite-row">
                <span className="nm">{p.name}<small>{sent.has(p.personId) ? 'فُتحت المشاركة' : 'لم تُفتح المشاركة بعد'}</small></span>
                <a className="btn quiet small" href={waLink(p.text)} target="_blank" rel="noopener" onClick={() => { setSent(s => new Set(s).add(p.personId)); askPush('نُخبرك حين ينضم من دعوتهم'); }}>أرسل إلى {p.name}</a>
              </li>
            ))}
          </ul>
          <p className="hint">«فُتحت المشاركة» لا تعني أن الدعوة أُرسلت؛ يتغير وضعه حين ينضم.</p>
          <a className="btn quiet" href="/tree">الشجرة</a>
          <FamilyInviteOption />
        </section>
      </Shell>
    );
  }
  return (
    <Shell busy={!list}>
      <section className="flow">
        <h1 className="title">ادعُ أقاربك</h1>
        <p className="lead">أقاربك الذين لم ينضموا بعد، الأقرب أولًا. اختر حتى {toArabicDigits(MAX)} قريبًا.</p>
        <p className="hint">لكل قريب دعوته الخاصة تحدد مكانه في الشجرة. أنت من يرسلها من جوالك.</p>
        {error && <p className="alert" role="alert">{error}</p>}
        {list && list.length === 0 && <p className="note">كل أقاربك الأحياء في الشجرة انضموا. أضف من تراه مفقودًا من الشجرة.</p>}
        {list && list.length > 0 && (
          <fieldset className="choice">
            <legend className="sr">الأقارب</legend>
            {list.map(x => (
              <label key={x.personId} className="choice-item">
                <input type="checkbox" checked={picked.has(x.personId)} disabled={!picked.has(x.personId) && picked.size >= MAX} onChange={() => toggle(x.personId)} />
                <span>{x.name}{x.father ? ` بن ${x.father}` : ''}<span className="hint">{x.title ? ` · ${x.title}` : ''}{x.invitedBefore ? ' · دعوته من قبل' : ''}</span></span>
              </label>
            ))}
          </fieldset>
        )}
        {list && list.length > 0 && (
          <button type="button" className="btn primary" disabled={busy || picked.size === 0} onClick={async () => {
            setBusy(true); setError(null);
            try { setPrepared(await prepareInvites([...picked])); } catch (e) { setError(relativesErrorText(e instanceof ApiError ? e.code : 'unknown')); } finally { setBusy(false); }
          }}>{busy ? 'لحظة…' : picked.size ? `جهّز ${toArabicDigits(picked.size)} ${picked.size === 1 ? 'رسالة' : 'رسائل'}` : 'اختر أقاربك أولًا'}</button>
        )}
        {list && <FamilyInviteOption />}
      </section>
    </Shell>
  );
}
