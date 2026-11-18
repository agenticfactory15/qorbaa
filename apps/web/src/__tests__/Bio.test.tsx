import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { BioCard } from '../pages/Bio';

// #84: a summary and two links first, the rest behind «المزيد»; the editor folded; links open outside safely.
const reply = (body: unknown, status = 200) => Promise.resolve(new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } }));
const long = 'نشأ في القرية وعمل في الزراعة ثم التجارة. '.repeat(20);
const refs = [1, 2, 3].map(i => ({ title: `رابط ${i}`, author: null, page: null, url: `https://example.test/${i}`, kind: i === 1 ? 'photo' : 'document', note: i === 1 ? 'من ألبوم العائلة' : undefined }));
beforeAll(() => { (globalThis as { __kinFetch?: boolean }).__kinFetch = true; });
afterAll(() => { delete (globalThis as { __kinFetch?: boolean }).__kinFetch; });
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe('#84 biography', () => {
  it('summary first; «المزيد» shows the whole text and every link; links open outside without the opener', async () => {
    vi.stubGlobal('fetch', vi.fn(() => reply({ can: true, own: false, bio: { body: long, refs, author: 'فهد', updatedAt: '2026-11-18T10:00:00Z', revisions: 2 } })));
    render(<BioCard personId="p1" name="عبدالله" his="ه" />);
    expect(await screen.findByRole('heading', { name: 'سيرته' })).toBeTruthy();
    expect(screen.getAllByRole('link')).toHaveLength(2);
    const a = screen.getAllByRole('link')[0]!;
    expect(a.getAttribute('rel')).toContain('noopener'); expect(a.getAttribute('target')).toBe('_blank');
    expect(screen.getByText('صورة')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /المزيد \(٣ روابط\)/ }));
    expect(screen.getAllByRole('link')).toHaveLength(3);
    expect(screen.queryByRole('textbox')).toBeNull(); // the editor stays folded
  });

  it('the editor asks a relative for a reason; a missing reason is said near the field', async () => {
    const f = vi.fn((_u: string, init?: RequestInit) => init?.method === 'PUT' ? reply({ error: 'reason_required' }, 400) : reply({ can: true, own: false, bio: null }));
    vi.stubGlobal('fetch', f);
    render(<BioCard personId="p1" name="عبدالله" his="ه" />);
    fireEvent.click(await screen.findByRole('button', { name: 'اكتب سيرته' }));
    expect(screen.getByLabelText('سبب التعديل')).toBeTruthy();
    fireEvent.change(screen.getByLabelText('السيرة'), { target: { value: 'نص' } });
    fireEvent.change(screen.getByLabelText('سبب التعديل'), { target: { value: 'س' } });
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'احفظ' })); });
    expect((await screen.findByRole('alert')).textContent).toMatch(/سبب التعديل/);
  });
});
