import { useEffect, useState } from 'react';
import { toArabicDigits } from '@qurba/calendar';
import { getFeed } from '../feed/api';
import { getElders } from '../pages/api';
import { getPersonProfile, tap } from '../privacy/api';
import { Icon } from '../frame/Icon';
import { InviteButton } from '../tree/TreeActions';

// «صِل رحمك» (D-124): five relatives a day. First those in the family's news of the last two weeks (ill, recovered, a
// birth, a marriage…), then the closest (parents, grandparents, brothers and sisters, uncles and aunts) and the elders,
// in turn: a different five each day. Call and WhatsApp appear only when he shares his number with me. Nothing is
// tracked: Qurba never records that a call happened (D-118).

interface Pick { personId: string; label: string; why: string; news?: boolean; gender?: 'm' | 'f'; joined?: boolean }
const NEWS: Record<string, string> = { illness: 'مريض، اسأل عنه', recovery: 'شُفي، هنّئه بالسلامة', birth: 'رُزق بمولود', marriage: 'تزوّج، هنّئه', graduation: 'تخرّج، هنّئه', job: 'وظيفة جديدة، هنّئه' };
const GROUP: Record<string, string> = { parents: 'من والديك', grandparents: 'من أجدادك', siblings: 'من إخوتك', uncles: 'من أعمامك وأخوالك' };
const day = () => Math.floor(Date.now() / 86400_000);

export function SilaFive({ onIds }: { onIds?: (ids: string[]) => void }) {
  const [list, setList] = useState<Pick[] | null>(null);
  useEffect(() => {
    const since = Date.now() - 14 * 86400_000;
    Promise.all([
      getFeed('news').catch(() => []),
      fetch('/api/relatives/close', { credentials: 'same-origin' }).then(r => (r.ok ? r.json() : []), () => []),
      getElders(70).catch(() => []),
    ]).then(([news0, close, elders0]) => {
      const news = Array.isArray(news0) ? news0 : [], elders = Array.isArray(elders0) ? elders0 : [];
      const seen = new Set<string>(); const first: Pick[] = []; const rest: Pick[] = [];
      for (const p of news) if (p.subtype && NEWS[p.subtype] && Date.parse(p.createdAt) >= since) {
        const w = p.about ?? p.author; if (w.title === 'أنت' || seen.has(w.personId)) continue; seen.add(w.personId);
        first.push({ personId: w.personId, label: `${w.title ? `${w.title} ` : ''}${w.name}`, why: NEWS[p.subtype]!, news: true });
      }
      for (const c of Array.isArray(close) ? close as { personId: string; name: string; title: string | null; group: string; joined?: boolean; gender?: 'm' | 'f' }[] : []) {
        if (seen.has(c.personId)) continue; seen.add(c.personId); rest.push({ personId: c.personId, label: `${c.title ? `${c.title} ` : ''}${c.name}`, why: GROUP[c.group] ?? '', joined: c.joined, gender: c.gender });
      }
      for (const e of elders) { if (seen.has(e.personId)) continue; seen.add(e.personId); rest.push({ personId: e.personId, label: `${e.title ? `${e.title} ` : ''}${e.name}`, why: `من كبار العائلة · ${toArabicDigits(e.age)} سنة`, gender: e.gender }); }
      const start = rest.length ? day() % rest.length : 0;
      const turn = [...rest.slice(start), ...rest.slice(0, start)];
      const five = [...first, ...turn].slice(0, Math.max(5, first.length));
      setList(five); onIds?.(five.map(x => `${day()}:${x.personId}`));
    });
  }, []);
  if (!list) return <p className="muted" role="status">لحظة…</p>;
  if (!list.length) return <div className="card"><p className="hint">أضف والديك وإخوتك وأعمامك في الشجرة ليظهروا هنا.</p><a className="btn quiet small" href="/tree">الشجرة</a></div>;
  return (
    <>
      <p className="hint">خمسة من أقاربك كل يوم، ومن في أخبار العائلة أولًا. لا نرصد اتصالك.</p>
      <ul className="needs">{list.map(p => <SilaRow key={p.personId} p={p} />)}</ul>
      <a className="link-btn" href="/sila">كل أقاربك المقرّبين وكبار العائلة</a>
    </>
  );
}

function SilaRow({ p }: { p: Pick }) {
  const [phone, setPhone] = useState<string | null>(null);
  useEffect(() => { getPersonProfile(p.personId).then(x => setPhone(x.phone), () => setPhone(null)); }, [p.personId]);
  const name = p.label.split(' ').at(-1) ?? p.label;
  const female = p.gender === 'f';
  return (
    <li className={`sila-row${p.news ? ' news' : ''}`}>
      <span className="avatar" aria-hidden="true">{name[0]}</span>
      <a className="t" href={`/tree/${p.personId}`}><b>{p.label}</b><small>{p.why}</small></a>
      {phone ? <>
        <a className="icon-btn round" href={`tel:${phone}`} aria-label={`اتصل بـ${p.label}`} onClick={() => tap('call')}><Icon name="phone" size={18} /></a>
        <a className="icon-btn round" href={`https://wa.me/${phone.replace(/^\+/, '')}`} target="_blank" rel="noopener" aria-label={`واتساب ${p.label}`} onClick={() => tap('whatsapp')}><Icon name="whatsapp" size={18} /></a>
      </> : <>
        {/* D-295 item 22 (CX-17): a relative not yet in Qurba is invited from here, in his or her own gender. */}
        {p.joined === false && <InviteButton personId={p.personId} label={female ? 'ادعُها' : 'ادعُه'} />}
        <a className="btn quiet small" href={`/tree/${p.personId}`}>{female ? 'صفحتها' : 'صفحته'}</a>
      </>}
    </li>
  );
}
