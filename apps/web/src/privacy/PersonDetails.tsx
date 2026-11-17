import { useEffect, useState } from 'react';
import { toArabicDigits } from '@qurba/calendar';
import { block, getPersonProfile, tap, unblock, type PersonProfile } from './api';
import { ReportButton } from '../moderation/Moderation';

// Personal fields of a relative, exactly as the server's policy allows (NFR-020): city, birth year, «اتصل» and «واتساب»
// when his phone is shared with this viewer (MVP v3 §4). Nothing claims that a call happened (D-081).
// «حظر» lives under «⋯» with a confirmation step and its consequences spelled out (UX-SPEC §9, FR-076).

export function PersonDetails({ personId, mine }: { personId: string; mine: boolean }) {
  const [p, setP] = useState<PersonProfile | null>(null);
  const [confirm, setConfirm] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  useEffect(() => { setP(null); setConfirm(false); setMsg(null); getPersonProfile(personId).then(setP, () => setP(null)); }, [personId]);
  if (!p || mine) return null;
  const digits = p.phone?.replace(/^\+/, '');
  return (
    <div className="details">
      {(p.city || p.birth) && (
        <p className="full">{[p.city && `يسكن ${p.city}`, p.birth && `مولود ${toArabicDigits(p.birth.year)}${p.birth.calendar === 'greg' ? 'م' : 'هـ'}`].filter(Boolean).join(' · ')}</p>
      )}
      {(p.phone || (p.registered && !p.blockedByMe)) && (
        <div className="actions">
          {p.phone && <a className="btn primary small" href={`tel:${p.phone}`} onClick={() => tap('call')}>اتصل</a>}
          {p.phone && <a className="btn quiet small" href={`https://wa.me/${digits}`} target="_blank" rel="noopener" onClick={() => tap('whatsapp')}>واتساب</a>}
          {/* D-118 §6: a gathering aimed at the grandfather you share; only members who joined can be asked. */}
          {p.registered && !p.blockedByMe && <a className="btn quiet small" href={`/gatherings/new?with=${personId}`}>ادعُه إلى لقاء</a>}
        </div>
      )}
      {p.canBlock && (
        <details className="more-inline">
          <summary>⋯ خيارات أخرى</summary>
          {p.registered && (
            // D-092: someone else opened his invitation and kept the account. The super admin reviews it.
            <ReportButton type="account" id={personId} label="هذا الحساب ليس له" doneText="وصل بلاغك إلى إدارة قُربى، وستراجعه. شكرًا لك." />
          )}
          {p.blockedByMe ? (
            <button type="button" className="btn quiet small" onClick={() => unblock(personId).then(() => { setP({ ...p, blockedByMe: false }); setMsg('أُلغي الحظر.'); })}>إلغاء الحظر</button>
          ) : confirm ? (
            <div className="flow">
              <p className="hint">لن يُبلَّغ، ولن يرى ملفك أو أخبارك، وتبقى صلة النسب في الشجرة كما هي.</p>
              <button type="button" className="btn quiet small danger" onClick={() => block(personId).then(() => { setP({ ...p, blockedByMe: true }); setConfirm(false); setMsg('تم الحظر.'); })}>نعم، احظر {p.name}</button>
              <button type="button" className="btn quiet small" onClick={() => setConfirm(false)}>تراجع</button>
            </div>
          ) : (
            <button type="button" className="btn quiet small" onClick={() => setConfirm(true)}>حظر</button>
          )}
        </details>
      )}
      {msg && <p className="note" role="status">{msg}</p>}
    </div>
  );
}
