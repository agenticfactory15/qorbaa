import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import QRCode from 'qrcode';
import { toArabicDigits } from '@qurba/calendar';
import { ApiError } from '../auth/api';
import { searchTree, type SearchHit } from './api';
import { layout } from './layout';
import { ART, artLabel, artLayout, artPath } from './artLayout';

// D-118 §3: print a tree to PDF. A root and his descendants, as a drawn tree or a list by generation, on A4–A0, with a
// preview and a warning when the names would be too small to read. Saving as PDF uses the browser's print dialog (the
// same on phones and computers). The server sends names only, after the privacy rules (D-101); nothing is hidden by CSS.

interface PNode { id: string; name: string; gender: 'm' | 'f'; alive: boolean | null; parent: string | null; depth: number }
export interface PrintData { root: string; rootName: string; nasab: string[]; family: string | null; generations: number; cut: number; hiddenWomen: number; max: number; nodes: PNode[] }
export type Paper = 'A4' | 'A3' | 'A2' | 'A1' | 'A0';
export const PAPER_MM: Record<Paper, [number, number]> = { A4: [210, 297], A3: [297, 420], A2: [420, 594], A1: [594, 841], A0: [841, 1189] };
const MARGIN = 12; // mm on every side
const HEADER = 22; // mm for the title and the footer together
/** Printed boxes are narrow and the names run vertically, as on family-tree posters: a wide family fits the page. */
export const PRINT_NODE = { w: 26, h: 104, hgap: 6, vgap: 34 };
const MM = 96 / 25.4; // CSS pixels per millimetre
/** Below this height (mm) a printed name is hard to read: about 6 points. */
export const MIN_NAME_MM = 2.1;
const AR = (n: number) => toArabicDigits(n);
const GEN = ['الأول', 'الثاني', 'الثالث', 'الرابع', 'الخامس', 'السادس', 'السابع', 'الثامن', 'التاسع', 'العاشر'];
const BRANCH = ['br-a', 'br-b', 'br-c', 'br-d', 'br-e'];

async function getPrint(id: string, gens: number, women: boolean): Promise<PrintData> {
  const r = await fetch(`/api/tree/print/${encodeURIComponent(id)}?gens=${gens}&women=${women}`, { credentials: 'same-origin' }).catch(() => null);
  if (!r?.ok) throw new ApiError(r?.status ?? 0, 'failed');
  return (await r.json()) as PrintData;
}

/** Page size in mm for the paper and orientation; «auto» turns a wide drawing sideways. */
export function pageMm(paper: Paper, orient: 'auto' | 'portrait' | 'landscape', aspect: number): [number, number] {
  const [a, b] = PAPER_MM[paper];
  const land = orient === 'landscape' || (orient === 'auto' && aspect > 1);
  return land ? [b, a] : [a, b];
}

/** How tall a printed name is (mm) when the drawing is fitted into the page. */
export function nameHeightMm(drawW: number, drawH: number, page: [number, number], font = 14, reserve = 0): number {
  const w = page[0] - 2 * MARGIN, h = page[1] - 2 * MARGIN - HEADER - reserve;
  const scale = Math.min(w / drawW, h / drawH); // mm per drawing unit
  return font * scale * 0.75; // a font's letters are about three quarters of its size
}

export function PrintTreePage({ search }: { search: string }) {
  const q = new URLSearchParams(search);
  const [root, setRoot] = useState(q.get('root') ?? 'me');
  const [gens, setGens] = useState(Number(q.get('gens')) || 6);
  const [women, setWomen] = useState(() => { try { return localStorage.getItem('qurba-women') !== '0'; } catch { return true; } });
  const [format, setFormat] = useState<Format>('art');
  const [paper, setPaper] = useState<Paper>('A3');
  const [orient, setOrient] = useState<'auto' | 'portrait' | 'landscape'>('auto');
  const [qr, setQr] = useState(false);
  const [qrSvg, setQrSvg] = useState('');
  const [verse, setVerse] = useState(true);
  const [d, setD] = useState<PrintData | null | 'x'>(null);
  const [picking, setPicking] = useState(false);
  useEffect(() => { setD(null); getPrint(root, gens, women).then(setD, () => setD('x')); }, [root, gens, women]);
  useEffect(() => {
    if (!qr || !d || d === 'x') { setQrSvg(''); return; }
    // A link to this person in the tree: it opens only after signing in, for the relatives the rules allow.
    QRCode.toString(`${location.origin}/tree/${d.root}`, { type: 'svg', margin: 0, errorCorrectionLevel: 'M' }).then(setQrSvg, () => setQrSvg(''));
  }, [qr, d]);
  const lay = useMemo(() => (d && d !== 'x' ? layout(d.nodes, true, PRINT_NODE) : null), [d]);
  const art = useMemo(() => (d && d !== 'x' ? artLayout(d.nodes) : null), [d]);
  // The preview is the real page (in mm), scaled down to the screen.
  const box = useRef<HTMLDivElement>(null);
  const [fit, setFit] = useState(0.3);
  const br = useMemo(() => (d && d !== 'x' ? branches(d) : new Map<string, string>()), [d]);
  if (d === 'x') return <main className="feed-wrap"><h1 className="title">طباعة الشجرة</h1><p className="alert" role="alert">تعذّر تحميل الشجرة. تأكد أن هذا الشخص من أقاربك.</p><a className="btn quiet" href="/tree">الشجرة</a></main>;
  const isArt = format === 'art';
  const drawW = isArt ? (art?.width ?? 1) : lay ? Math.max(lay.width, PRINT_NODE.w) : 1;
  const drawH = isArt ? (art?.height ?? 1) : lay ? lay.height + 8 : 1;
  const font = isArt ? ART.font : 14, reserve = isArt ? ART_BAND : 0;
  const page = pageMm(paper, orient, format === 'list' ? 0.7 : drawW / drawH);
  const nameMm = format === 'list' ? 3.2 : nameHeightMm(drawW, drawH, page, font, reserve);
  const tooSmall = format !== 'list' && nameMm < MIN_NAME_MM;
  const bigger = (Object.keys(PAPER_MM) as Paper[]).find(p => nameHeightMm(drawW, drawH, pageMm(p, orient, drawW / drawH), font, reserve) >= MIN_NAME_MM);
  useLayoutEffect(() => {
    const el = box.current; if (!el) return;
    const on = () => setFit(el.clientWidth / (page[0] * MM));
    on(); const ro = typeof ResizeObserver === 'function' ? new ResizeObserver(on) : null; ro?.observe(el); return () => ro?.disconnect();
  }, [page[0], d]);
  const today = new Date().toLocaleDateString('ar-SA-u-ca-islamic-umalqura', { year: 'numeric', month: 'long', day: 'numeric' });
  return (
    <main className="feed-wrap print-page">
      <style>{`@page { size: ${page[0]}mm ${page[1]}mm; margin: ${MARGIN}mm; }`}</style>
      <h1 className="title no-print">طباعة الشجرة</h1>
      <section className="card flow no-print" aria-label="خيارات الطباعة">
        {d && <p className="lead">شجرة <b>{d.rootName}</b>{d.nasab.length ? ` بن ${d.nasab.slice(0, 2).join(' بن ')}` : ''} وذريته</p>}
        {picking ? <RootPick onPick={id => { setRoot(id); setPicking(false); }} onCancel={() => setPicking(false)} /> : <button type="button" className="btn quiet small" onClick={() => setPicking(true)}>اختر شخصًا آخر جذرًا للشجرة</button>}
        <fieldset className="choice chips"><legend>الشكل</legend>
          <label className="chip-item"><input type="radio" name="fmt" checked={format === 'art'} onChange={() => setFormat('art')} /><span>رسمة شجرة</span></label>
          <label className="chip-item"><input type="radio" name="fmt" checked={format === 'tree'} onChange={() => setFormat('tree')} /><span>مخطط بالمربعات</span></label>
          <label className="chip-item"><input type="radio" name="fmt" checked={format === 'list'} onChange={() => setFormat('list')} /><span>قائمة الأجيال</span></label>
        </fieldset>
        <fieldset className="choice chips"><legend>مقاس الورق</legend>
          {(Object.keys(PAPER_MM) as Paper[]).map(p => <label key={p} className="chip-item"><input type="radio" name="paper" checked={paper === p} onChange={() => setPaper(p)} /><span dir="ltr">{p}</span></label>)}
        </fieldset>
        <fieldset className="choice chips"><legend>الاتجاه</legend>
          {([['auto', 'تلقائي'], ['portrait', 'طولي'], ['landscape', 'عرضي']] as const).map(([k, l]) => <label key={k} className="chip-item"><input type="radio" name="orient" checked={orient === k} onChange={() => setOrient(k)} /><span>{l}</span></label>)}
        </fieldset>
        <label className="field"><span>عدد الأجيال</span>
          <select className="select" value={gens} onChange={e => setGens(Number(e.target.value))}>{Array.from({ length: 15 }, (_, i) => i + 1).map(n => <option key={n} value={n}>{AR(n)}</option>)}</select>
        </label>
        <label className="choice-item"><input type="checkbox" checked={women} onChange={e => setWomen(e.target.checked)} /><span>أظهر البنات</span></label>
        <label className="choice-item"><input type="checkbox" checked={qr} onChange={e => setQr(e.target.checked)} /><span>رمز QR يفتح هذا الشخص في قُربى (بعد الدخول)</span></label>
        {isArt && <label className="choice-item"><input type="checkbox" checked={verse} onChange={e => setVerse(e.target.checked)} /><span>آية التعارف في أسفل الرسمة</span></label>}
        {d && <p className="hint">{AR(d.nodes.length)} اسمًا في {AR(d.generations)} {d.generations === 1 ? 'جيل' : 'أجيال'}.{d.cut ? ` بعض الفروع أعمق من ${AR(gens)} أجيال أو تجاوزت ${AR(d.max)} اسم، فلم تُطبع.` : ''}{d.hiddenWomen ? ' لا تظهر النساء اللواتي لسن من محارمك.' : ''}</p>}
        {tooSmall && <p className="alert" role="alert">الأسماء ستكون صغيرة جدًا للقراءة على {paper} (نحو {AR(Math.round(nameMm * 10) / 10)} مم). {bigger ? `اختر ${bigger} أو أكبر، ` : ''}أو قلّل الأجيال، أو اطبع «قائمة الأجيال».</p>}
        <p className="hint">تُطبع الأسماء فقط، بحسب ما يحق لك رؤيته؛ لا أرقام ولا مدن ولا صور.</p>
        <button type="button" className="btn primary" disabled={!d} onClick={() => window.print()}>اطبع أو احفظ PDF</button>
        <p className="hint">في نافذة الطباعة اختر «حفظ بتنسيق PDF». على الجوال: مشاركة ← طباعة ← حفظ.</p>
      </section>
      <h2 className="subtitle no-print">معاينة</h2>
      {!d && <p className="muted" role="status">لحظة…</p>}
      {d && (
        <div className="print-preview" ref={box} style={{ height: page[1] * MM * fit }}>
          <div className={`print-sheet fmt-${format}`} aria-label="الصفحة المطبوعة" style={{ width: `${page[0]}mm`, height: `${page[1]}mm`, transform: `scale(${fit})`, ['--pw' as string]: `${page[0]}mm` }}>
            {!isArt && <header className="ps-head">
              <b>شجرة {d.rootName}{d.nasab.length ? ` بن ${d.nasab.join(' بن ')}` : ''}{d.family ? ` · عائلة ${d.family}` : ''}</b>
              {qrSvg && <span className="ps-qr" dangerouslySetInnerHTML={{ __html: qrSvg }} />}
            </header>}
            {isArt && art ? <ArtSheet d={d} art={art} br={br} qrSvg={qrSvg} verse={verse} today={today} /> : format === 'tree' && lay ? (
              <svg className="ps-tree" viewBox={`0 0 ${drawW} ${drawH}`} preserveAspectRatio="xMidYMin meet" role="img" aria-label={`شجرة ${d.rootName}: ${AR(d.nodes.length)} اسمًا`}>
                <g className="ps-edges">{lay.edges.map(([p, c]) => { const a = lay.pos.get(p)!, z = lay.pos.get(c)!, my = (a.y + PRINT_NODE.h / 2 + z.y - PRINT_NODE.h / 2) / 2; return <path key={`${p}-${c}`} className={br.get(c)} d={`M${a.x} ${a.y + PRINT_NODE.h / 2}V${my}H${z.x}V${z.y - PRINT_NODE.h / 2}`} />; })}</g>
                {d.nodes.map(n => { const p = lay.pos.get(n.id)!; return (
                  <g key={n.id} transform={`translate(${p.x - PRINT_NODE.w / 2} ${p.y - PRINT_NODE.h / 2})`} className={`ps-node ${br.get(n.id)}${n.alive === false ? ' dd' : ''}`}>
                    <rect width={PRINT_NODE.w} height={PRINT_NODE.h} rx={6} />
                    <text transform={`translate(${PRINT_NODE.w / 2 + 5} ${PRINT_NODE.h / 2}) rotate(-90)`}>{n.name}</text>
                  </g>); })}
              </svg>
            ) : <ListByGeneration d={d} />}
            {!isArt && <footer className="ps-foot">من قُربى · {today} · تُظهر ما يحق لمُعدّها رؤيته فقط، بلا أرقام ولا مدن.</footer>}
          </div>
        </div>
      )}
      <a className="btn quiet no-print" href={`/tree/${d ? d.root : ''}`}>رجوع إلى الشجرة</a>
    </main>
  );
}

type Format = 'art' | 'tree' | 'list';
/** Millimetres kept under the drawing for the legend, the verse and the QR code. */
const ART_BAND = 34;

/** Owner's note 2: the family as a drawn tree, a trunk carrying the root and a crown of names, with a legend of
 *  the root's sons and how many each one's line holds, the verse of acquaintance, the date and the total. */
function ArtSheet({ d, art, br, qrSvg, verse, today }: { d: PrintData; art: ReturnType<typeof artLayout>; br: Map<string, string>; qrSvg: string; verse: boolean; today: string }) {
  const { pos, edges, cx, cy, trunk, ring, width, height } = art;
  const sons = d.nodes.filter(n => n.parent === d.root);
  const under = new Map<string, number>();
  for (let i = d.nodes.length - 1; i >= 0; i--) { const n = d.nodes[i]!; under.set(n.id, (under.get(n.id) ?? 0) + 1); if (n.parent) under.set(n.parent, (under.get(n.parent) ?? 0) + (under.get(n.id) ?? 0)); }
  const deepest = Math.max(1, ...d.nodes.map(n => n.depth));
  const w = (depth: number) => Math.max(1.4, 16 * (1 - depth / (deepest + 1)) ** 1.6);
  const title = d.family ? `شجرة عائلة ${d.family}` : `شجرة ${d.rootName}`;
  const trunkLabel = `${d.rootName}${d.nasab.length ? ` بن ${d.nasab[0]}` : ''}`;
  const tw = 40, bottom = cy + trunk;
  return (
    <>
      <header className="ps-art-head">
        <h2>{title}</h2>
        <p>ذرية {d.rootName}{d.nasab.length ? ` بن ${d.nasab.join(' بن ')}` : ''}</p>
      </header>
      <svg className="ps-tree ps-art" viewBox={`0 0 ${width} ${height}`} preserveAspectRatio="xMidYMax meet" role="img" aria-label={`${title}: ${AR(d.nodes.length)} اسمًا`}>
        <path className="ps-ground" d={`M${cx - 260} ${bottom + 6}Q${cx} ${bottom - 10} ${cx + 260} ${bottom + 6}`} />
        <g className="ps-roots">{[-1, 1].flatMap(s => [0.6, 1].map(k => <path key={`${s}${k}`} d={`M${cx + s * 8} ${bottom - 6}Q${cx + s * 40 * k} ${bottom + 2} ${cx + s * 90 * k} ${bottom + 18 * k}`} />))}</g>
        <path className="ps-trunk" d={`M${cx - tw} ${bottom}C${cx - tw * 0.55} ${bottom - trunk * 0.5} ${cx - 10} ${cy + 20} ${cx - 6} ${cy}L${cx + 6} ${cy}C${cx + 10} ${cy + 20} ${cx + tw * 0.55} ${bottom - trunk * 0.5} ${cx + tw} ${bottom}Z`} />
        <text className="ps-trunk-name" transform={`translate(${cx + 5} ${cy + trunk * 0.55}) rotate(-90)`}>{trunkLabel}</text>
        <g className="ps-branches">{edges.map(([p, c]) => { const a = pos.get(p)!, z = pos.get(c)!; return <path key={`${p}-${c}`} className={br.get(c)} strokeWidth={w(z.r / ring)} d={artPath(a, z, ring)} />; })}</g>
        {d.nodes.map(n => {
          if (n.id === d.root) return null;
          const p = pos.get(n.id)!; const cls = `ps-leaf ${br.get(n.id)}${n.alive === false ? ' dd' : ''}`;
          if (p.leaf) { const l = artLabel(p.a); return (
            <g key={n.id} className={cls} transform={`translate(${p.x} ${p.y}) rotate(${l.rotate})`}>
              <ellipse rx={7} ry={3.6} cx={l.flip ? -2 : 2} />
              <text x={l.flip ? -10 : 10} y={4.5} textAnchor={l.flip ? 'end' : 'start'}>{n.name}</text>
            </g>); }
          // A name inside the crown runs along its own branch, towards the trunk, so neighbours never share a line.
          const l = artLabel(p.a);
          return (
            <g key={n.id} className={`${cls} inner`} transform={`translate(${p.x} ${p.y}) rotate(${l.rotate})`}>
              <circle r={5} />
              <text x={l.flip ? 9 : -9} y={4.5} textAnchor={l.flip ? 'start' : 'end'}>{n.name}</text>
            </g>);
        })}
      </svg>
      <footer className="ps-art-foot">
        <ul className="ps-legend" aria-label="الفروع">
          {sons.map(s => <li key={s.id} className={br.get(s.id)}><i />فرع {s.name} ({AR(under.get(s.id) ?? 1)})</li>)}
        </ul>
        {verse && <figure className="ps-verse"><blockquote>﴿يَا أَيُّهَا النَّاسُ إِنَّا خَلَقْنَاكُم مِّن ذَكَرٍ وَأُنثَىٰ وَجَعَلْنَاكُمْ شُعُوبًا وَقَبَائِلَ لِتَعَارَفُوا﴾</blockquote><figcaption>الحجرات: ١٣</figcaption></figure>}
        <div className="ps-meta">
          {qrSvg && <span className="ps-qr" dangerouslySetInnerHTML={{ __html: qrSvg }} />}
          <b>{AR(d.nodes.length)} اسمًا · {AR(d.generations)} {d.generations === 1 ? 'جيل' : 'أجيال'}</b>
          <span>{today}</span>
          <span>من قُربى · بحسب ما يحق لمُعدّها رؤيته</span>
        </div>
      </footer>
    </>
  );
}

/** Colours the sons of the root's line apart (old app: «ألوان للفروع»): each son of the root and his descendants. */
export function branches(d: PrintData): Map<string, string> {
  const sons = d.nodes.filter(x => x.parent === d.root).map(x => x.id);
  const out = new Map<string, string>([[d.root, 'br-root']]);
  sons.forEach((s, i) => out.set(s, BRANCH[i % BRANCH.length]!));
  for (const n of d.nodes) if (!out.has(n.id)) out.set(n.id, (n.parent && out.get(n.parent)) || 'br-root'); // nodes come parents first
  return out;
}

function ListByGeneration({ d }: { d: PrintData }) {
  const by = new Map(d.nodes.map(n => [n.id, n]));
  const gens = new Map<number, PNode[]>();
  for (const n of d.nodes) { const a = gens.get(n.depth); if (a) a.push(n); else gens.set(n.depth, [n]); }
  return (
    <div className="ps-list">
      {[...gens.entries()].map(([g, list]) => (
        <section key={g}>
          <h3>الجيل {GEN[g] ?? AR(g + 1)} ({AR(list.length)})</h3>
          <ol>{list.map(n => { const f = n.parent ? by.get(n.parent) : null; return <li key={n.id} className={n.alive === false ? 'dd' : undefined}>{n.name}{f ? ` ${n.gender === 'f' ? 'بنت' : 'بن'} ${f.name}` : ''}</li>; })}</ol>
        </section>
      ))}
    </div>
  );
}

function RootPick({ onPick, onCancel }: { onPick: (id: string) => void; onCancel: () => void }) {
  const [q, setQ] = useState('');
  const [hits, setHits] = useState<SearchHit[]>([]);
  useEffect(() => { if (!q.trim()) { setHits([]); return; } const t = setTimeout(() => { searchTree(q).then(h => setHits(h.filter(x => x.gender === 'm')), () => setHits([])); }, 200); return () => clearTimeout(t); }, [q]);
  return (
    <div className="flow">
      <label className="field"><span>من الجذر؟</span><input type="search" value={q} onChange={e => setQ(e.target.value)} placeholder="اسم جد أو قريب" autoFocus /></label>
      <ul className="kids">{hits.slice(0, 8).map(h => <li key={h.id}><button type="button" onClick={() => onPick(h.id)}><span className="nm">{h.nasab}<small>{h.title}</small></span></button></li>)}</ul>
      <button type="button" className="btn quiet small" onClick={onCancel}>تراجع</button>
    </div>
  );
}
