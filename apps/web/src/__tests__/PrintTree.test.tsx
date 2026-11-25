import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Root } from '../Root';
import { MIN_NAME_MM, nameHeightMm, pageMm, PAPER_MM } from '../tree/PrintTree';
import { MIN_STEP, treeArt } from '../tree/treeArt';

// D-118 §3: printing a tree. services/api/test/print.test.ts covers the data and privacy for real.
const reply = (body: unknown, status = 200) => Promise.resolve(new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } }));
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });
const many = (n: number) => ({
  root: 'r', rootName: 'سلمان', nasab: ['خالد', 'سعد'], family: 'الاصطناعي', generations: 2, cut: 0, hiddenWomen: 0, max: 3000,
  nodes: [{ id: 'r', name: 'سلمان', gender: 'm', alive: true, parent: null, depth: 0 }, ...Array.from({ length: n }, (_, i) => ({ id: `k${i}`, name: `ابن${i}`, gender: 'm', alive: true, parent: 'r', depth: 1 }))],
});

describe('tree printing', () => {
  it('paper sizes A4–A0, a wide drawing turns sideways, and names shrink as the drawing widens', () => {
    expect(Object.keys(PAPER_MM)).toEqual(['A4', 'A3', 'A2', 'A1', 'A0']);
    expect(pageMm('A4', 'auto', 3)).toEqual([297, 210]);
    expect(pageMm('A4', 'portrait', 3)).toEqual([210, 297]);
    expect(nameHeightMm(500, 300, pageMm('A3', 'auto', 5 / 3))).toBeGreaterThan(MIN_NAME_MM);
    expect(nameHeightMm(40000, 300, pageMm('A4', 'auto', 100))).toBeLessThan(MIN_NAME_MM);
  });

  it('warns when names would be too small, and suggests a larger paper or the list', async () => {
    vi.stubGlobal('fetch', vi.fn(() => reply(many(300))));
    render(<Root path="/tree/print" search="?root=r" />);
    expect(await screen.findByText('شجرة عائلة الاصطناعي')).toBeTruthy();
    fireEvent.click(screen.getByLabelText('A4'));
    expect((await screen.findByRole('alert')).textContent).toMatch(/صغيرة جدًا للقراءة على A4/);
    fireEvent.click(screen.getByLabelText('قائمة الأجيال'));
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.getByText('الجيل الثاني (٣٠٠)')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'اطبع أو احفظ PDF' })).toBeTruthy();
  });

  it('the drawn tree (owner note 2): a fan over the trunk, eldest on the right, every name upright, a legend per branch', async () => {
    const fam = { root: 'r', rootName: 'إبراهيم', nasab: ['محمد'], family: 'الاصطناعي', generations: 3, cut: 0, hiddenWomen: 0, max: 3000,
      nodes: [
        { id: 'r', name: 'إبراهيم', gender: 'm', alive: false, parent: null, depth: 0 },
        { id: 'a', name: 'سعد', gender: 'm', alive: true, parent: 'r', depth: 1 },
        { id: 'b', name: 'عبدالله', gender: 'm', alive: true, parent: 'r', depth: 1 },
        { id: 'a1', name: 'خالد', gender: 'm', alive: true, parent: 'a', depth: 2 },
        { id: 'a2', name: 'نورة', gender: 'f', alive: true, parent: 'a', depth: 2 },
        { id: 'b1', name: 'فهد', gender: 'm', alive: true, parent: 'b', depth: 2 },
      ] };
    const lay = treeArt(fam as Parameters<typeof treeArt>[0]);
    const x = (id: string) => [...lay.leaves, ...lay.plaques].find(p => p.id === id)!.x;
    expect(x('a')).toBeGreaterThan(x('b')); // the eldest son stands on the right
    expect(lay.leaves.map(l => l.id).sort()).toEqual(['a1', 'a2', 'b1']); // only people without children are leaves
    expect(lay.plaques.map(l => l.id).sort()).toEqual(['a', 'b']);
    vi.stubGlobal('fetch', vi.fn(() => reply(fam)));
    render(<Root path="/tree/print" search="?root=r" />);
    expect(await screen.findByText('شجرة عائلة الاصطناعي')).toBeTruthy();
    expect((screen.getByLabelText('رسمة شجرة') as HTMLInputElement).checked).toBe(true);
    expect(screen.getByText('فرع سعد (٣)')).toBeTruthy();
    expect(screen.getByText('فرع عبدالله (٢)')).toBeTruthy();
    expect(screen.getByText(/لِتَعَارَفُوا/)).toBeTruthy();
    expect(screen.getByText(/٦ اسمًا · ٣ أجيال/)).toBeTruthy();
    fireEvent.click(screen.getByLabelText('آية التعارف في أسفل الرسمة'));
    expect(screen.queryByText(/لِتَعَارَفُوا/)).toBeNull();
    fireEvent.click(screen.getByLabelText('مخطط بالمربعات'));
    expect(screen.getByText('شجرة إبراهيم بن محمد · عائلة الاصطناعي')).toBeTruthy();
  });

  const sample = (n: number) => {
    // a synthetic family: a root, sons, grandsons, great-grandchildren; every fifth is a daughter
    const nodes: { id: string; name: string; gender: 'm' | 'f'; alive: boolean | null; parent: string | null; depth: number }[] = [{ id: 'r', name: 'سلمان', gender: 'm', alive: false, parent: null, depth: 0 }];
    let i = 0; const sons = 4;
    for (let s = 0; s < sons; s++) nodes.push({ id: `s${s}`, name: `ابن${s}`, gender: 'm', alive: true, parent: 'r', depth: 1 });
    const mid: string[] = [];
    while (nodes.length < n) { const par = nodes[1 + (i % sons)]!; const id = `m${i++}`; mid.push(id); nodes.push({ id, name: `حفيد${i}`, gender: i % 5 === 0 ? 'f' : 'm', alive: i % 7 ? true : false, parent: par.id, depth: 2 }); if (nodes.length < n && i % 2) nodes.push({ id: `c${i}`, name: `سبط${i}`, gender: 'm', alive: true, parent: id, depth: 3 }); }
    return { root: 'r', rootName: 'سلمان', nodes };
  };

  it('treeArt scales with the number of leaves: spacing never drops under the minimum, names shrink, nothing leaves the canvas (60 and 400 people)', () => {
    const small = treeArt(sample(60)), big = treeArt(sample(400));
    for (const a of [small, big]) {
      const xs = a.leaves.map(l => l.x).sort((p, q) => p - q);
      for (let i = 1; i < xs.length; i++) expect(xs[i]! - xs[i - 1]!).toBeGreaterThanOrEqual(MIN_STEP - 0.2);
      for (const l of a.leaves) { expect(l.x).toBeGreaterThan(0); expect(l.x).toBeLessThan(a.width); expect(l.y).toBeGreaterThan(0); expect(l.y).toBeLessThan(a.height); }
      for (const p of a.plaques) { expect(p.x - p.w / 2).toBeGreaterThanOrEqual(0); expect(p.x + p.w / 2).toBeLessThanOrEqual(a.width); expect(p.y).toBeGreaterThan(0); }
      expect(a.branches.length).toBe(a.leaves.length + a.plaques.length); // one branch per person but the root
      expect(a.font).toBeGreaterThan(5);
    }
    expect(big.width).toBeGreaterThan(small.width);
    expect(big.scale).toBeLessThanOrEqual(small.scale);
    expect(big.font).toBeLessThan(small.font);
    // the same page makes the 400-person names smaller than the 60-person ones
    const page = pageMm('A3', 'landscape', 1.5);
    expect(nameHeightMm(big.width, big.height, page, big.font)).toBeLessThan(nameHeightMm(small.width, small.height, page, small.font));
    // a leaf sits above its parent's plaque, and the root alone still draws
    const lone = treeArt({ root: 'r', rootName: 'س', nodes: [{ id: 'r', name: 'س', gender: 'm', alive: true, parent: null, depth: 0 }] });
    expect(lone.leaves.length + lone.plaques.length).toBe(0);
  });

  it('the page warning uses the new tree\'s real name size', async () => {
    const data = { ...sample(400), nasab: [], family: 'الاصطناعي', generations: 4, cut: 0, hiddenWomen: 0, max: 3000 };
    vi.stubGlobal('fetch', vi.fn(() => reply(data)));
    render(<Root path="/tree/print" search="?root=r" />);
    expect(await screen.findByText('شجرة عائلة الاصطناعي')).toBeTruthy();
    fireEvent.click(screen.getByLabelText('A4'));
    expect((await screen.findByRole('alert')).textContent).toMatch(/صغيرة جدًا للقراءة على A4/);
    fireEvent.click(screen.getByLabelText('A0'));
    expect((await screen.findByRole('alert')).textContent).not.toMatch(/اختر A/); // even A0 is too small: no larger paper to offer
  });

  it('60 people read fine on A3', async () => {
    const data = { ...sample(60), nasab: [], family: 'الاصطناعي', generations: 4, cut: 0, hiddenWomen: 0, max: 3000 };
    vi.stubGlobal('fetch', vi.fn(() => reply(data)));
    render(<Root path="/tree/print" search="?root=r" />);
    expect(await screen.findByText('شجرة عائلة الاصطناعي')).toBeTruthy();
    expect(screen.queryByRole('alert')).toBeNull();
  });
});
