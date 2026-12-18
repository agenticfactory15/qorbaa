import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Root } from '../Root';
import { FactsSheet } from '../tree/TreeActions';

// Owner reports 2026-12-17 (synthetic names, D-057): «عند تعديل بيانات لا يتم تحديث الشجرة حتى أسوي تحديث» and «فكيتها من
// العائلة الحالية وأضفت لها عائلة غير موجودة، وعندما عدت لشجرة الشخص الواحد لم يتم تحديثها».
const reply = (body: unknown, status = 200) => Promise.resolve(new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } }));
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe('changing a family from the person editor', () => {
  const facts = (left: boolean, family: string) => ({
    life: 'alive', birth: null, death: null, names: { given: 'هند', family, kunya: null, nickname: null }, city: null, citySelection: null, can: 'all',
    familyLeave: left ? null : 'الاصطناعي', familyConnection: left ? { node: 'w', family, ancestors: [], linkedFamily: null } : null,
  });

  it('the tree is read again as soon as she leaves the family, and a family not in Qorbaa yet is kept as her family name', async () => {
    let left = false;
    let saved: Record<string, unknown> | null = null;
    const fetch = vi.fn((url: string, init?: RequestInit) => {
      if (url.endsWith('/leave-family')) { left = true; return reply({ id: 'c1', family: 'الاصطناعي' }); }
      if (url.endsWith('/relative-families')) return reply([]);
      if (url.endsWith('/facts') && init?.method === 'PUT') { saved = JSON.parse(String(init.body)); return reply(facts(true, 'الجديدة')); }
      if (url.endsWith('/facts')) return reply(facts(left, 'الآخر'));
      return reply({});
    });
    vi.stubGlobal('fetch', fetch);
    const onChanged = vi.fn();
    const onSaved = vi.fn();
    render(<FactsSheet node={{ id: 'w', name: 'هند', gender: 'f' }} onClose={() => undefined} onSaved={onSaved} onChanged={onChanged} onLinked={() => undefined} />);
    fireEvent.click(await screen.findByRole('button', { name: 'ليست من هذه العائلة؟ غيّر العائلة' }));
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'نعم، ليست من عائلة الاصطناعي' })); });
    expect(onChanged).toHaveBeenCalledTimes(1);

    const search = await screen.findByRole('button', { name: 'ابحث عن عائلته' });
    fireEvent.change(screen.getByRole('textbox', { name: 'اسم عائلته' }), { target: { value: 'الجديدة' } });
    await act(async () => { fireEvent.click(search); });
    expect(screen.getByText(/لم نجد هذه العائلة في قُربى بعد/)).toBeTruthy();
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'احفظ «الجديدة» اسمًا للعائلة' })); });
    await waitFor(() => expect(onSaved).toHaveBeenCalled());
    expect((saved as { names?: { family?: string } } | null)?.names?.family).toBe('الجديدة');
  });
});

describe('the tree when the member comes back to the app', () => {
  const id = '11111111-2222-3333-4444-555555555555';
  const n = (pid: string, name: string) => ({ id: pid, name, gender: 'm', alive: true, registered: false, title: 'أخوك' });
  const focus = (name: string) => ({
    me: 'fahd',
    person: { ...n(id, name), family: 'الاصطناعي', nasab: [n(id, name)], path: [], counts: { sons: 0, daughters: 0, descendants: 0 }, mother: null, spouses: [], milkMothers: [] },
    grandfather: null, fatherId: null, fatherGeneration: [], siblings: [], children: [],
  });

  it('reads the person again, so an edit made elsewhere shows without refreshing the page', async () => {
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: 390 });
    let name = 'فهد';
    const fetch = vi.fn((url: string) => (url.includes('/api/tree/focus/') ? reply(focus(name)) : reply({})));
    vi.stubGlobal('fetch', fetch);
    render(<Root path={`/tree/${id}`} search="" />);
    expect(await screen.findByRole('heading', { name: 'فهد' })).toBeTruthy();
    const reads = () => fetch.mock.calls.filter(c => String(c[0]).includes('/api/tree/focus/')).length;
    const before = reads();
    name = 'فهد الجديد';
    await act(async () => { document.dispatchEvent(new Event('visibilitychange')); });
    await waitFor(() => expect(reads()).toBe(before + 1));
    expect(await screen.findByRole('heading', { name: 'فهد الجديد' })).toBeTruthy();
  });

  it('shows only the newest answer when two reads cross', async () => {
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: 390 });
    const answers: ((v: Response) => void)[] = [];
    let first = true;
    const fetch = vi.fn((url: string) => {
      if (!url.includes('/api/tree/focus/')) return reply({});
      if (first) { first = false; return reply(focus('فهد')); }
      return new Promise<Response>(resolve => { answers.push(resolve); });
    });
    vi.stubGlobal('fetch', fetch);
    render(<Root path={`/tree/${id}`} search="" />);
    expect(await screen.findByRole('heading', { name: 'فهد' })).toBeTruthy();
    await act(async () => { document.dispatchEvent(new Event('visibilitychange')); });
    await act(async () => { document.dispatchEvent(new Event('visibilitychange')); });
    await waitFor(() => expect(answers).toHaveLength(2));
    const body = (x: string) => new Response(JSON.stringify(focus(x)), { status: 200, headers: { 'content-type': 'application/json' } });
    await act(async () => { answers[1]!(body('الأحدث')); });
    expect(await screen.findByRole('heading', { name: 'الأحدث' })).toBeTruthy();
    await act(async () => { answers[0]!(body('الأقدم')); });
    expect(screen.queryByRole('heading', { name: 'الأقدم' })).toBeNull();
    expect(screen.getByRole('heading', { name: 'الأحدث' })).toBeTruthy();
  });
});
