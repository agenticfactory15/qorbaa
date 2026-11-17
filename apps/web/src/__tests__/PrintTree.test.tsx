import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Root } from '../Root';
import { MIN_NAME_MM, nameHeightMm, pageMm, PAPER_MM } from '../tree/PrintTree';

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
    expect(await screen.findByText('شجرة سلمان بن خالد بن سعد · عائلة الاصطناعي')).toBeTruthy();
    fireEvent.click(screen.getByLabelText('A4'));
    expect((await screen.findByRole('alert')).textContent).toMatch(/صغيرة جدًا للقراءة على A4/);
    fireEvent.click(screen.getByLabelText('قائمة الأجيال'));
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.getByText('الجيل الثاني (٣٠٠)')).toBeTruthy();
    expect(screen.getByText(/لا تظهر النساء اللواتي لسن من محارمك/)).toBeTruthy();
    expect(screen.getByRole('button', { name: 'اطبع أو احفظ PDF' })).toBeTruthy();
  });
});
