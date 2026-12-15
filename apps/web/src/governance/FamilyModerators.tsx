// «مشرفو العائلة» (D-295 (5), D-299): a family may have up to five moderators. Members see who they are; a moderator adds
// a verified member of the family, removes a co-moderator or steps down, never leaving the family without one. The server
// checks everything again; this section shows its answers.
import { useEffect, useState } from 'react';
import { toArabicDigits as AR } from '@qurba/calendar';
import { ApiError } from '../auth/api';
import { PickRelative } from '../ihsan/Fund';
import { count, type Noun } from '../ui/count';
import type { SearchHit } from '../tree/api';
import { addModerator, familyModerators, moderatorsErrorText, removeModerator, stepDown, type FamilyModerator, type FamilyModerators as Data } from './api';

const codeOf = (e: unknown) => (e instanceof ApiError ? e.code : 'unknown');
/** «مشرفان», «٣ مشرفين» (D-295 (9): counted nouns go through ui/count.ts). */
const MODERATOR: Noun = { single: 'مشرف واحد', one: 'مشرف', two: 'مشرفان', few: 'مشرفين', many: 'مشرفًا' };

/** `onChange`: the page reloads what depends on being a moderator (stepping down ends the right to edit the settings). */
export function FamilyModeratorsSection({ family, onChange }: { family: string; onChange?: () => void }) {
  const [d, setD] = useState<Data | null>(null);
  const [failed, setFailed] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [confirm, setConfirm] = useState<FamilyModerator | null>(null);
  const [busy, setBusy] = useState(false);
  const load = () => familyModerators(family).then(x => { if (Array.isArray(x?.moderators)) setD(x); else setFailed(true); }, () => setFailed(true));
  useEffect(() => { void load(); }, [family]);
  if (failed) return null;
  if (!d) return <section className="card flow" id="moderators"><p className="hint" aria-busy="true">لحظة…</p></section>;
  const run = async (p: Promise<unknown>, ok: string) => {
    setBusy(true); setError(null); setMsg(null);
    try { await p; setMsg(ok); setConfirm(null); await load(); onChange?.(); }
    catch (e) { setError(moderatorsErrorText(codeOf(e))); }
    finally { setBusy(false); }
  };
  const full = d.moderators.length >= d.max;
  const alone = d.moderators.length <= 1;
  return (
    <section className="card flow" id="moderators" aria-labelledby="moderators-h">
      <h2 id="moderators-h" className="subtitle">مشرفو العائلة</h2>
      <p className="hint">{d.moderators.length > 1 ? `للعائلة ${count(d.moderators.length, MODERATOR)} من ${AR(d.max)} على الأكثر. ` : `للعائلة مشرف واحد، ويمكن أن يكونوا حتى ${AR(d.max)}. `}
        أي مشرف منهم يعتمد الطلبات وينظر في البلاغات، وأول قرار هو المعتمد.</p>
      <ul className="flow">{d.moderators.map(m => (
        <li key={m.personId ?? m.since} className="chips-row">
          <span>{m.name}{m.me && <small className="hint"> (أنت)</small>}</span>
          {d.canManage && m.personId && !alone && (m.me
            ? <button type="button" className="btn quiet small" disabled={busy} onClick={() => { setConfirm(m); setError(null); }}>تنحَّ عن الإشراف</button>
            : <button type="button" className="btn quiet small danger" disabled={busy} onClick={() => { setConfirm(m); setError(null); }}>أزل من المشرفين</button>)}
        </li>
      ))}</ul>
      {d.canManage && alone && <p className="hint">أنت المشرف الوحيد. لتتنحى أضف مشرفًا آخر أولًا.</p>}
      {confirm && (
        <div className="flow">
          <p className="note">{confirm.me ? 'تتنحى عن الإشراف على العائلة. يبقى حسابك وكل ما أضفته، ويُبلَّغ بقية المشرفين.' : `ينتهي إشراف ${confirm.name}، ويُبلَّغ هو وبقية المشرفين. يبقى حسابه وكل ما أضافه.`}</p>
          <div className="chips-row">
            <button type="button" className="btn quiet danger" disabled={busy}
              onClick={() => void run(confirm.me ? stepDown(family) : removeModerator(family, confirm.personId!), confirm.me ? 'تنحيت عن الإشراف.' : 'أُزيل من المشرفين.')}>
              {confirm.me ? 'أكّد التنحي' : 'أكّد الإزالة'}</button>
            <button type="button" className="btn quiet" disabled={busy} onClick={() => setConfirm(null)}>تراجع</button>
          </div>
        </div>
      )}
      {d.canManage && (full
        ? <p className="hint">بلغت العائلة الحد الأعلى للمشرفين.</p>
        : <PickRelative label="أضف مشرفًا: ابحث عن قريب مسجّل من العائلة" action="أضفه مشرفًا"
            onPick={(h: SearchHit) => run(addModerator(family, h.id), `أُضيف ${h.name} إلى مشرفي العائلة، ووصله إشعار بذلك.`)} />)}
      {error && <p className="alert" role="alert">{error}</p>}
      {msg && <p className="note" role="status">{msg}</p>}
    </section>
  );
}
