import { useEffect, useState } from 'react';
import { toArabicDigits } from '@qurba/calendar';
import { getFeed, SUBTYPE_LABEL, type Post } from '../feed/api';
import { getElders } from './api';

// «صِل قريبًا» (owner's note 12, 2026-11-17): who to reach today. First relatives in the family's recent news (ill,
// recovered, a birth, a marriage, a graduation, a new job), then the nearest relatives (parents, grandparents, brothers
// and sisters, uncles and aunts), then the elders of the family. Each opens his card, where «اتصل» and «واتساب» appear
// when he shares his number. Nothing is tracked (D-118).

interface Close { personId: string; name: string; title: string | null; group: 'parents' | 'grandparents' | 'siblings' | 'uncles'; joined: boolean }
const GROUP: Record<Close['group'], string> = { parents: 'والداك', grandparents: 'أجدادك', siblings: 'إخوتك وأخواتك', uncles: 'أعمامك وعماتك وأخوالك وخالاتك' };
const NEWS = new Set(['illness', 'recovery', 'birth', 'marriage', 'graduation', 'job']);
const WHAT: Record<string, string> = { illness: 'اسأل عنه وادعُ له', recovery: 'هنّئه بالسلامة', birth: 'هنّئه بالمولود', marriage: 'هنّئه بالزواج', graduation: 'هنّئه بالتخرج', job: 'هنّئه بالوظيفة' };

export function SilaPage() {
  const [news, setNews] = useState<Post[] | null>(null);
  const [close, setClose] = useState<Close[] | null>(null);
  const [elders, setElders] = useState<{ personId: string; name: string; title: string | null; age: number }[] | null>(null);
  useEffect(() => {
    const since = Date.now() - 14 * 86400_000;
    getFeed('news').then(ps => setNews(ps.filter(p => p.subtype && NEWS.has(p.subtype) && Date.parse(p.createdAt) >= since)), () => setNews([]));
    fetch('/api/relatives/close', { credentials: 'same-origin' }).then(r => (r.ok ? r.json() : []), () => []).then(x => setClose(Array.isArray(x) ? x : []));
    getElders(70).then(setElders, () => setElders([]));
  }, []);
  const groups = (Object.keys(GROUP) as Close['group'][]).map(g => [g, (close ?? []).filter(c => c.group === g)] as const).filter(([, xs]) => xs.length);
  return (
    <main className="screen flow">
      <h1 className="title">صِل قريبًا</h1>
      <p className="hint">اضغط اسمه لتفتح بطاقته: فيها الاتصال وواتساب إن شارك رقمه معك.</p>
      <section className="flow" aria-labelledby="sila-news">
        <h2 id="sila-news" className="subtitle">في أخبار العائلة</h2>
        {news === null ? <p className="hint" aria-busy="true">لحظة…</p> : news.length === 0 ? <p className="hint">لا أخبار مرض أو مناسبات في الأسبوعين الأخيرين.</p> : (
          <ul className="sila-list">{news.map(p => {
            const who = p.about ?? p.author;
            return <li key={p.id} className="card sila-item">
              <span className="kind-chip">{SUBTYPE_LABEL[p.subtype!]}</span>
              <a href={`/tree/${who.personId}`}><b>{who.title && who.title !== 'أنت' ? `${who.title} ` : ''}{who.name}</b></a>
              <small className="hint">{WHAT[p.subtype!]}</small>
              <a className="link-btn" href={`/post/${p.id}`}>الخبر</a>
            </li>;
          })}</ul>
        )}
      </section>
      <section className="flow" aria-labelledby="sila-close">
        <h2 id="sila-close" className="subtitle">الأقربون</h2>
        {close === null ? <p className="hint" aria-busy="true">لحظة…</p> : groups.length === 0 ? <p className="hint">أضف والديك وإخوتك في الشجرة ليظهروا هنا.</p> : groups.map(([g, xs]) => (
          <div key={g} className="flow">
            <h3 className="gen-lbl">{GROUP[g]}</h3>
            <ul className="chips-row wrap">{xs.map(c => <li key={c.personId}><a className="person-chip" href={`/tree/${c.personId}`}>{c.title ? `${c.title} ` : ''}{c.name}</a></li>)}</ul>
          </div>
        ))}
      </section>
      <section className="flow" aria-labelledby="sila-elders">
        <h2 id="sila-elders" className="subtitle">كبار العائلة</h2>
        {elders === null ? <p className="hint" aria-busy="true">لحظة…</p> : elders.length === 0 ? <p className="hint">لا يظهر لك من كبار العائلة من أظهر سنة ميلاده.</p> : (
          <ul className="chips-row wrap">{elders.slice(0, 20).map(e => <li key={e.personId}><a className="person-chip" href={`/tree/${e.personId}`}>{e.title ? `${e.title} ` : ''}{e.name} <small>{toArabicDigits(e.age)}</small></a></li>)}</ul>
        )}
      </section>
    </main>
  );
}
