import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Root } from '../Root';
import { MIN_NAME_MM, nameHeightMm, pageMm, PAPER_MM } from '../tree/PrintTree';
import { artLabel, artLayout } from '../tree/artLayout';

// D-118 §3: printing a tree. services/api/test/print.test.ts covers the data and privacy for real.
const reply = (body: unknown, status = 200) => Promise.resolve(new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } }));
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });
const many = (n: number) => ({
  root: 'r', rootName: 'سلمان', nasab: ['خالد', 'سعد'], family: 'الاصطناعي', generations: 2, cut: 0, hiddenWomen: 1, max: 3000,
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
    expect(screen.getByText(/لا تظهر النساء اللواتي لسن من محارمك/)).toBeTruthy();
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
    const lay = artLayout(fam.nodes);
    const x = (id: string) => lay.pos.get(id)!.x;
    expect(x('a')).toBeGreaterThan(x('b')); // the eldest son stands on the right
    expect(lay.pos.get('a1')!.leaf && !lay.pos.get('a')!.leaf).toBe(true);
    for (const p of lay.pos.values()) expect(p.y).toBeLessThanOrEqual(lay.cy + 0.01); // the crown grows upwards
    expect(artLabel(Math.PI * 0.9).flip).toBe(true); // a name on the left is turned so it never reads upside down
    expect(artLabel(Math.PI * 0.1).flip).toBe(false);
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
});
