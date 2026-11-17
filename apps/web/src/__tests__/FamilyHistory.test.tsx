import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { dateText, FamilyHistory } from '../pages/FamilyHistory';

// D-118 §5. services/api/test/family-history.test.ts covers the server for real.
const reply = (body: unknown, status = 200) => Promise.resolve(new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } }));
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe('family history', () => {
  it('dates read in Arabic, exact or approximate, هـ or م', () => {
    expect(dateText({ calendar: 'hijri_umq', year: 1200, month: 3, day: null, approx: false })).toBe('ربيع الأول ١٢٠٠ هـ');
    expect(dateText({ calendar: 'greg', year: 1950, month: null, day: null, approx: true })).toBe('نحو ١٩٥٠ م');
  });

  it('lists events with their sources and adds one, sharing only when chosen', async () => {
    const fetch = vi.fn((url: string, init?: RequestInit) => init?.method === 'POST' ? reply({ id: 'e2' }) : reply([
      { id: 'e1', title: 'نزول الأحساء', body: null, date: { calendar: 'hijri_umq', year: 1200, month: null, day: null, approx: true }, source: 'كتاب مثالي', url: null, person: null, author: 'فهد', mine: true, share: null },
    ]));
    vi.stubGlobal('fetch', fetch);
    render(<FamilyHistory groupId="g" />);
    expect(await screen.findByText('نزول الأحساء')).toBeTruthy();
    expect(screen.getByText('نحو ١٢٠٠ هـ')).toBeTruthy();
    expect(screen.getByText(/المصدر: كتاب مثالي · كتبه فهد/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'أضف حدثًا من تاريخ العائلة' }));
    fireEvent.change(screen.getByLabelText('الحدث'), { target: { value: 'بناء المسجد' } });
    fireEvent.change(screen.getByLabelText('السنة'), { target: { value: '١٤٠٠' } });
    fireEvent.change(screen.getByLabelText('المصدر'), { target: { value: 'لوحة التأسيس' } });
    fireEvent.click(screen.getByRole('button', { name: 'أضف الحدث' }));
    await vi.waitFor(() => expect(fetch.mock.calls.some(c => (c[1] as RequestInit | undefined)?.method === 'POST')).toBe(true));
    const post = fetch.mock.calls.find(c => (c[1] as RequestInit | undefined)?.method === 'POST')!;
    expect(JSON.parse(String((post[1] as RequestInit).body))).toMatchObject({ title: 'بناء المسجد', calendar: 'hijri_umq', year: 1400, source: 'لوحة التأسيس' });
    expect(JSON.parse(String((post[1] as RequestInit).body)).share).toBeUndefined(); // #32: not shared unless chosen
  });
});
