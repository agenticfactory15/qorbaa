import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BranchView, ORIENT_KEY, readOrient } from '../tree/BranchView';
import { Root } from '../Root';

// Owner's note 2026-11-24: «شجرة العائلة بالرسم نعطي خيارين عرضها افقيا او عموديا». Synthetic family (D-057).
const reply = (body: unknown, status = 200) => Promise.resolve(new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } }));
const n = (id: string, name: string, title: string | null, parent: string | null, depth: number, extra = {}) =>
  ({ id, name, gender: 'm', alive: true, registered: false, saved: false, title, parent, depth, ...extra });
const branch = { focus: 'fahd', me: 'fahd', top: 'ibr', canUp: false, collapsed: { s2: 3 }, nodes: [
  n('ibr', 'إبراهيم', 'جدك', null, 0, { alive: false }), n('abd', 'عبدالله', 'أبوك', 'ibr', 1, { registered: true }), n('saad', 'سعد', 'عمك', 'ibr', 1),
  n('fahd', 'فهد', 'أنت', 'abd', 2, { registered: true }), n('badr', 'بدر', 'أخوك', 'abd', 2), n('s2', 'عبدالرحمن', 'ابن عمك', 'saad', 2),
] };
const me = {
  me: 'fahd',
  person: { ...n('fahd', 'فهد', 'أنت', null, 0), family: 'الاصطناعي', nasab: [], path: [], counts: { sons: 0, daughters: 0, descendants: 0 }, mother: null, spouses: [] },
  grandfather: null, fatherId: 'abd', fatherGeneration: [], siblings: [], children: [],
};
const store = new Map<string, string>();
beforeEach(() => {
  store.clear();
  vi.stubGlobal('localStorage', { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v), removeItem: (k: string) => void store.delete(k), clear: () => store.clear() });
  vi.stubGlobal('fetch', vi.fn((url: string) => reply(String(url).includes('/branch/') ? branch : me)));
  try { sessionStorage.clear(); } catch { /* */ }
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

const svg = () => document.querySelector('svg.tree-art')!;
const pos = (name: RegExp) => { const t = screen.getByRole('button', { name }).getAttribute('transform')!; const [x, y] = t.slice(10, -1).split(' ').map(Number); return { x: x!, y: y! }; };

describe('drawn tree: vertical or horizontal', () => {
  it('starts vertical; «أفقي» lays generations right to left, and the choice is remembered for the next visit', async () => {
    const { unmount } = render(<BranchView focusId="fahd" mode="drawn" onPick={() => {}} />);
    const vBtn = await screen.findByRole('button', { name: /عمودي/ }), hBtn = screen.getByRole('button', { name: /أفقي/ });
    expect(screen.getByRole('group', { name: 'اتجاه الرسم' })).toBeTruthy();
    expect(vBtn.getAttribute('aria-pressed')).toBe('true');
    expect(hBtn.getAttribute('aria-pressed')).toBe('false');
    expect(svg().getAttribute('data-orient')).toBe('v');
    // vertical: the grandfather above his son, the eldest son on the right
    expect(pos(/^إبراهيم/).y).toBeLessThan(pos(/^عبدالله/).y);
    expect(pos(/^عبدالله/).x).toBeGreaterThan(pos(/^سعد/).x);

    fireEvent.click(hBtn);
    expect(hBtn.getAttribute('aria-pressed')).toBe('true');
    expect(svg().getAttribute('data-orient')).toBe('h');
    expect(store.get(ORIENT_KEY)).toBe('h');
    // horizontal: the grandfather to the right of his son, the eldest son on top
    expect(pos(/^إبراهيم/).x).toBeGreaterThan(pos(/^عبدالله/).x);
    expect(pos(/^عبدالله/).y).toBeLessThan(pos(/^سعد/).y);
    // the same people, generation names and fold buttons in both directions
    expect(screen.getAllByRole('button', { name: /^(إبراهيم|عبدالله|سعد|فهد|بدر|عبدالرحمن)[ ،]/ })).toHaveLength(6);
    expect(svg().querySelectorAll('text.gen')).toHaveLength(3);
    expect(svg().textContent).toContain('الجيل الأول');
    expect(screen.getByRole('button', { name: 'اطوِ فرع إبراهيم (٢ أبناء)' })).toBeTruthy();
    expect(svg().textContent).toContain('+٣');
    unmount();

    render(<BranchView focusId="fahd" mode="drawn" onPick={() => {}} />);
    expect((await screen.findByRole('button', { name: /أفقي/ })).getAttribute('aria-pressed')).toBe('true');
    expect(svg().getAttribute('data-orient')).toBe('h');
    fireEvent.click(screen.getByRole('button', { name: /عمودي/ }));
    expect(store.get(ORIENT_KEY)).toBe('v');
    expect(svg().getAttribute('data-orient')).toBe('v');
  });

  it('works without storage (private mode): vertical, and the toggle still switches', async () => {
    vi.stubGlobal('localStorage', { getItem: () => { throw new Error('denied'); }, setItem: () => { throw new Error('denied'); } });
    expect(readOrient()).toBe('v');
    render(<BranchView focusId="fahd" mode="drawn" onPick={() => {}} />);
    fireEvent.click(await screen.findByRole('button', { name: /أفقي/ }));
    expect(svg().getAttribute('data-orient')).toBe('h');
  });

  it('an unknown stored value falls back to vertical', () => {
    store.set(ORIENT_KEY, 'diagonal');
    expect(readOrient()).toBe('v');
  });

  it('lights the line from the top to the person in view, and to whoever is pointed at or reached by keyboard', async () => {
    render(<BranchView focusId="fahd" mode="drawn" onPick={() => {}} />);
    await screen.findByRole('button', { name: /^فهد/ });
    const rings = () => svg().querySelectorAll('.trail-rings rect').length;
    expect(rings()).toBe(3); // إبراهيم → عبدالله → فهد
    expect(svg().querySelectorAll('.trail path')).toHaveLength(2);
    fireEvent.focus(screen.getByRole('button', { name: /^عبدالرحمن/ }));
    expect(rings()).toBe(3); // إبراهيم → سعد → عبدالرحمن
    fireEvent.pointerOver(screen.getByRole('button', { name: /^سعد/ }));
    expect(rings()).toBe(2);
    fireEvent.pointerLeave(svg());
    expect(rings()).toBe(3);
  });

  it('every person is a button with his lineage in its name, opened by Enter as well as a tap; state shows as in the key', async () => {
    const onPick = vi.fn();
    render(<BranchView focusId="fahd" mode="drawn" onPick={onPick} />);
    fireEvent.click(await screen.findByRole('button', { name: /أفقي/ }));
    const badr = screen.getByRole('button', { name: 'بدر بن عبدالله، أخوك' });
    expect(badr.getAttribute('tabindex')).toBe('0');
    fireEvent.keyDown(badr, { key: 'Enter' });
    expect(onPick).toHaveBeenLastCalledWith('badr', expect.objectContaining({ focus: 'fahd', mode: 'drawn' }));
    fireEvent.click(screen.getByRole('button', { name: /^سعد/ }));
    expect(onPick).toHaveBeenLastCalledWith('saad', expect.anything());
    expect(screen.getByRole('button', { name: /^إبراهيم/ }).getAttribute('class')).toContain('dd');
    expect(screen.getByRole('button', { name: /^عبدالله/ }).getAttribute('class')).toContain('rg');
    expect(screen.getByRole('button', { name: /^سعد/ }).getAttribute('class')).toContain('ng');
    expect(screen.getByRole('button', { name: /^فهد/ }).getAttribute('class')).toContain('hl');
    // folding a branch in the horizontal drawing
    fireEvent.click(screen.getByRole('button', { name: 'اطوِ فرع سعد (١ أبناء)' }));
    expect(screen.queryByRole('button', { name: /^عبدالرحمن/ })).toBeNull();
    expect(onPick).toHaveBeenCalledTimes(2);
  });

  it('a long name widens the boxes or shrinks its own text instead of being cut', async () => {
    const long = { ...branch, nodes: [...branch.nodes, n('x', 'عبدالعزيزعبدالمحسن', 'ابن أخيك', 'badr', 3)] };
    vi.stubGlobal('fetch', vi.fn(() => reply(long)));
    render(<BranchView focusId="fahd" mode="drawn" onPick={() => {}} />);
    const card = (await screen.findByRole('button', { name: /^عبدالعزيزعبدالمحسن/ })).querySelector('rect.card')!;
    expect(Number(card.getAttribute('width'))).toBeGreaterThan(112);
    const text = screen.getByRole('button', { name: /^عبدالعزيزعبدالمحسن/ }).querySelector('text.name') as SVGTextElement;
    expect(text.textContent).toBe('عبدالعزيزعبدالمحسن');
  });

  it('the list stays the text alternative, unchanged by the direction', async () => {
    store.set(ORIENT_KEY, 'h');
    render(<BranchView focusId="fahd" mode="list" onPick={() => {}} />);
    expect(await screen.findByRole('heading', { name: 'الجيل الثالث (٣)' })).toBeTruthy();
    expect(screen.queryByRole('group', { name: 'اتجاه الرسم' })).toBeNull();
  });

  it('in the tree screen the drawing opens in the remembered direction', async () => {
    store.set(ORIENT_KEY, 'h');
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1280 });
    await act(async () => { render(<Root path="/tree" search="" />); });
    expect((await screen.findByRole('button', { name: /أفقي/ })).getAttribute('aria-pressed')).toBe('true');
    expect(svg().getAttribute('data-orient')).toBe('h');
  });
});
