import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import QRCode from 'qrcode';
import { toArabicDigits } from '@qurba/calendar';
import { ApiError } from '../auth/api';
import { searchTree, type SearchHit } from './api';
import { layout } from './layout';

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
const BRANCH = ['br-a', 'br-b', 'br-c'];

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
export function nameHeightMm(drawW: number, drawH: number, page: [number, number]): number {
  const w = page[0] - 2 * MARGIN, h = page[1] - 2 * MARGIN - HEADER;
  const scale = Math.min(w / drawW, h / drawH); // mm per drawing unit
  return 14 * scale * 0.75; // a 14-unit font's letters are about three quarters of its size
}

export function PrintTreePage({ search }: { search: string }) {
  const q = new URLSearchParams(search);
  const [root, setRoot] = useState(q.get('root') ?? 'me');
  const [gens, setGens] = useState(Number(q.get('gens')) || 6);
  const [women, setWomen] = useState(() => { try { return localStorage.getItem('qurba-women') !== '0'; } catch { return true; } });
  const [format, setFormat] = useState<'tree' | 'list'>('tree');
  const [paper, setPaper] = useState<Paper>('A3');
  const [orient, setOrient] = useState<'auto' | 'portrait' | 'landscape'>('auto');
  const [qr, setQr] = useState(false);
  const [qrSvg, setQrSvg] = useState('');
  const [d, setD] = useState<PrintData | null | 'x'>(null);
  const [picking, setPicking] = useState(false);
  useEffect(() => { setD(null); getPrint(root, gens, women).then(setD, () => setD('x')); }, [root, gens, women]);
  useEffect(() => {
    if (!qr || !d || d === 'x') { setQrSvg(''); return; }
    // A link to this person in the tree: it opens only after signing in, for the relatives the rules allow.
    QRCode.toString(`${location.origin}/tree/${d.root}`, { type: 'svg', margin: 0, errorCorrectionLevel: 'M' }).then(setQrSvg, () => setQrSvg(''));
  }, [qr, d]);
  const lay = useMemo(() => (d && d !== 'x' ? layout(d.nodes, true, PRINT_NODE) : null), [d]);
  // The preview is the real page (in mm), scaled down to the screen.
  const box = useRef<HTMLDivElement>(null);
  const [fit, setFit] = useState(0.3);
  const br = useMemo(() => (d && d !== 'x' ? branches(d) : new Map<string, string>()), [d]);
  if (d === 'x') return <main className="feed-wrap"><h1 className="title">طباعة الشجرة</h1><p className="alert" role="alert">تعذّر تحميل الشجرة. تأكد أن هذا الشخص من أقاربك.</p><a className="btn quiet" href="/tree">الشجرة</a></main>;
  const drawW = lay ? Math.max(lay.width, PRINT_NODE.w) : 1, drawH = lay ? lay.height + 8 : 1;
  const page = pageMm(paper, orient, format === 'tree' ? drawW / drawH : 0.7);
  const nameMm = format === 'tree' ? nameHeightMm(drawW, drawH, page) : 3.2;
  const tooSmall = format === 'tree' && nameMm < MIN_NAME_MM;
  const bigger = (Object.keys(PAPER_MM) as Paper[]).find(p => nameHeightMm(drawW, drawH, pageMm(p, orient, drawW / drawH)) >= MIN_NAME_MM);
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
          <label className="chip-item"><input type="radio" name="fmt" checked={format === 'tree'} onChange={() => setFormat('tree')} /><span>شجرة رسومية</span></label>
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
            <header className="ps-head">
              <b>شجرة {d.rootName}{d.nasab.length ? ` بن ${d.nasab.join(' بن ')}` : ''}{d.family ? ` · عائلة ${d.family}` : ''}</b>
              {qrSvg && <span className="ps-qr" dangerouslySetInnerHTML={{ __html: qrSvg }} />}
            </header>
            {format === 'tree' && lay ? (
              <svg className="ps-tree" viewBox={`0 0 ${drawW} ${drawH}`} preserveAspectRatio="xMidYMin meet" role="img" aria-label={`شجرة ${d.rootName}: ${AR(d.nodes.length)} اسمًا`}>
                <g className="ps-edges">{lay.edges.map(([p, c]) => { const a = lay.pos.get(p)!, z = lay.pos.get(c)!, my = (a.y + PRINT_NODE.h / 2 + z.y - PRINT_NODE.h / 2) / 2; return <path key={`${p}-${c}`} className={br.get(c)} d={`M${a.x} ${a.y + PRINT_NODE.h / 2}V${my}H${z.x}V${z.y - PRINT_NODE.h / 2}`} />; })}</g>
                {d.nodes.map(n => { const p = lay.pos.get(n.id)!; return (
                  <g key={n.id} transform={`translate(${p.x - PRINT_NODE.w / 2} ${p.y - PRINT_NODE.h / 2})`} className={`ps-node ${br.get(n.id)}${n.alive === false ? ' dd' : ''}`}>
                    <rect width={PRINT_NODE.w} height={PRINT_NODE.h} rx={6} />
                    <text transform={`translate(${PRINT_NODE.w / 2 + 5} ${PRINT_NODE.h / 2}) rotate(-90)`}>{n.name}</text>
                  </g>); })}
              </svg>
            ) : <ListByGeneration d={d} />}
            <footer className="ps-foot">من قُربى · {today} · تُظهر ما يحق لمُعدّها رؤيته فقط، بلا أرقام ولا مدن.</footer>
          </div>
        </div>
      )}
      <a className="btn quiet no-print" href={`/tree/${d ? d.root : ''}`}>رجوع إلى الشجرة</a>
    </main>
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
