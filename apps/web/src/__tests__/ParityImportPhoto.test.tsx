import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { TreePhotoPage } from '../help/TreePhoto';

// P5 acceptance tests (D-273): prototype founder.tsx Photo and PhotoPending (migration 059_tree_photo_help; UI help/TreePhoto.tsx).
// Real shapes: GET /api/help/tree-photo → Req[], POST /api/help/tree-photo?note= (octet-stream) → { id, state }. TreePhoto.test.tsx keeps its
// pins (the text «أُرسلت الصورة إلى فريق قُربى», the field «الصورة», the button «أرسل الصورة», the request list): this adds the prototype's screens.
const reply = (body: unknown, status = 200) => Promise.resolve(new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } }));
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });
const stub = () => vi.stubGlobal('fetch', vi.fn((u: string, i?: RequestInit) => reply(i?.method === 'POST' ? { id: 'h2', state: 'open' } : [])));
const send = async () => {
  render(<TreePhotoPage />);
  fireEvent.change(await screen.findByLabelText('الصورة'), { target: { files: [new File([new Uint8Array([0x89, 0x50])], 'tree.png', { type: 'image/png' })] } });
  fireEvent.click(screen.getByRole('button', { name: 'أرسل الصورة' }));
};

describe('photo of the family tree (prototype «photo», «photo-pending»)', () => {
  it('is titled «صورة لشجرة العائلة» and says a team reviews it and the member approves the result before anything is added', async () => {
    stub();
    render(<TreePhotoPage />);
    expect(await screen.findByRole('heading', { level: 1, name: 'صورة لشجرة العائلة' })).toBeTruthy();
    expect(screen.getByText(/تعتمد النتيجة قبل إضافتها/)).toBeTruthy();
  });

  it('after sending: «استلمنا صورة الشجرة», nobody added yet, «ابدأ بنفسك في الأثناء» to the tree and «أكمل لاحقًا» out', async () => {
    stub();
    await send();
    expect(await screen.findByRole('heading', { name: 'استلمنا صورة الشجرة' })).toBeTruthy();
    expect(screen.getByText(/لم يُضف أحد إلى الشجرة بعد/)).toBeTruthy();
    expect(screen.getByRole('link', { name: 'ابدأ بنفسك في الأثناء' }).getAttribute('href')).toBe('/tree');
    expect(screen.getByRole('link', { name: 'أكمل لاحقًا' }).getAttribute('href')).toBe('/');
  });

  it('before sending, the «received» screen is not shown', async () => {
    stub();
    render(<TreePhotoPage />);
    await screen.findByRole('heading', { level: 1, name: 'صورة لشجرة العائلة' });
    expect(screen.queryByRole('heading', { name: 'استلمنا صورة الشجرة' })).toBeNull();
    expect(screen.queryByRole('link', { name: 'ابدأ بنفسك في الأثناء' })).toBeNull();
  });
});
