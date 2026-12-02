import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { TreePhotoPage } from '../help/TreePhoto';

// #154 §3 «لدي صورة للشجرة», synthetic data (D-057).
const reply = (body: unknown, status = 200) => Promise.resolve(new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } }));
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe('«لدي صورة للشجرة»', () => {
  it('sends the image with the note, and lists the request with its state and the team\'s answer', async () => {
    const list = [{ id: 'h1', note: 'شجرة جدي', state: 'done', answer: 'أُدخلت.', createdAt: '2026-12-01T10:00:00Z', image: false }];
    const f = vi.fn((u: string, _i?: RequestInit) => reply(String(u).includes('?note=') ? { id: 'h2', state: 'open' } : list));
    vi.stubGlobal('fetch', f);
    render(<TreePhotoPage />);
    expect(await screen.findByText('رد الفريق: أُدخلت.')).toBeTruthy();
    const send = screen.getByRole('button', { name: 'أرسل الصورة' }) as HTMLButtonElement;
    expect(send.disabled).toBe(true);
    const file = new File([new Uint8Array([0x89, 0x50, 0x4e, 0x47])], 'tree.png', { type: 'image/png' });
    fireEvent.change(screen.getByLabelText('الصورة'), { target: { files: [file] } });
    fireEvent.change(screen.getByLabelText(/ملاحظة/), { target: { value: 'من جهة الأب' } });
    fireEvent.click(send);
    expect(await screen.findByText(/أُرسلت الصورة إلى فريق قُربى/)).toBeTruthy();
    const post = f.mock.calls.find(c => c[1]?.method === 'POST')!;
    expect(String(post[0])).toBe(`/api/help/tree-photo?note=${encodeURIComponent('من جهة الأب')}`);
    await waitFor(() => expect(f.mock.calls.filter(c => !c[1]?.method).length).toBeGreaterThan(1));
  });
});
