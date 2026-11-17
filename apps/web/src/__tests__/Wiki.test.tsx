import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { CitedText, diffWords, Narrations, RefsList, WikiHistory } from '../pages/Wiki';

// D-118 §4. services/api/test/wiki.test.ts covers the server for real.
const reply = (body: unknown, status = 200) => Promise.resolve(new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } }));
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });
const refs = [{ title: 'كتاب مثالي', author: 'مؤلف', page: '٤٥', url: null }];

describe('family page as a wiki', () => {
  it('a citation links to its numbered reference; an unknown number stays text; narrations are side by side, unresolved', () => {
    render(<><CitedText body="نزلوا الأحساء [١] ثم نجد [٣]." refs={refs} /><RefsList refs={refs} /><Narrations list={[{ text: 'رواية أولى', refs: [1] }, { text: 'رواية ثانية', refs: [] }]} refs={refs} /></>);
    expect(screen.getByRole('link', { name: 'المرجع ١: كتاب مثالي' }).getAttribute('href')).toBe('#ref-1');
    expect(screen.getByText(/ثم نجد \[٣\]/)).toBeTruthy();
    expect(document.getElementById('ref-1')!.textContent).toBe('مؤلف، كتاب مثالي، ص ٤٥');
    expect(screen.getByText(/قُربى لا يرجّح بينها/)).toBeTruthy();
    expect(screen.getByText('رواية ثانية')).toBeTruthy();
  });

  it('word differences', () => {
    expect(diffWords('نزلوا الأحساء قديمًا', 'نزلوا نجد قديمًا').filter(d => d.t !== 'same').map(d => [d.t, d.s.trim()])).toEqual([['del', 'الأحساء'], ['add', 'نجد']]);
  });

  it('history: author, reason, the differences, and bringing back an older version with a reason', async () => {
    const fetch = vi.fn((url: string, init?: RequestInit) => url.endsWith('/history') ? reply([
      { id: 'r2', at: '2026-11-16T10:00:00Z', reason: 'تعديل', source: null, length: 9, reverts: null, author: 'نورة', current: true },
      { id: 'r1', at: '2026-11-15T10:00:00Z', reason: 'البداية', source: 'كتاب', length: 12, reverts: null, author: 'فهد', current: false },
    ]) : url.endsWith('/revisions/r1') ? reply({ id: 'r1', body: 'النص الأول', refs: [], narrations: [], previous: null })
      : init?.method === 'POST' ? reply({ id: 'g', about: { body: 'النص الأول', revisions: 3 } }) : reply({}));
    vi.stubGlobal('fetch', fetch);
    const changed = vi.fn();
    render(<WikiHistory page={{ id: 'g', about: { body: 'x', revisions: 2, updatedAt: '', author: null } } as never} onChanged={changed} />);
    const sum = screen.getByText('سجل التعديلات (٢)');
    fireEvent.click(sum); (sum.parentElement as HTMLDetailsElement).open = true; fireEvent(sum.parentElement!, new Event('toggle'));
    expect(await screen.findByText(/السبب: البداية · المصدر: كتاب/)).toBeTruthy();
    fireEvent.click(screen.getAllByRole('button', { name: 'الفروق' })[1]!);
    fireEvent.change(await screen.findByLabelText('سبب الاسترجاع'), { target: { value: 'إعادة الموثق' } });
    fireEvent.click(screen.getByRole('button', { name: 'استرجع هذه النسخة' }));
    await vi.waitFor(() => expect(changed).toHaveBeenCalled());
    const post = fetch.mock.calls.find(c => (c[1] as RequestInit | undefined)?.method === 'POST')!;
    expect(JSON.parse(String((post[1] as RequestInit).body))).toEqual({ revisionId: 'r1', reason: 'إعادة الموثق' });
  });
});
