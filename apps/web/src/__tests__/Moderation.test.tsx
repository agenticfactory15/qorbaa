import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Root } from '../Root';
import { ReportButton } from '../moderation/Moderation';

// Reports, moderator queue, feedback and data requests, admin step-up (FR-025, FR-095, FR-096, FR-075, FR-090).
const reply = (body: unknown, status = 200) => Promise.resolve(new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } }));
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe('moderation screens', () => {
  it('report needs a reason and says where it goes', async () => {
    const fetch = vi.fn(() => reply({ ok: true }));
    vi.stubGlobal('fetch', fetch);
    render(<ReportButton type="post" id="p1" />);
    fireEvent.click(screen.getByRole('button', { name: 'إبلاغ' }));
    expect(screen.getByRole('button', { name: 'اكتب السبب أولًا' }).hasAttribute('disabled')).toBe(true);
    fireEvent.change(screen.getByLabelText('سبب الإبلاغ'), { target: { value: 'فيه طعن' } });
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'أبلغ' })); });
    expect(JSON.parse(String((fetch.mock.calls[0] as unknown[])[1] && ((fetch.mock.calls[0] as unknown[])[1] as RequestInit).body))).toEqual({ objectType: 'post', objectId: 'p1', reason: 'فيه طعن' });
    expect(screen.getByRole('status').textContent).toBe('وصل بلاغك إلى مشرف العائلة. شكرًا لك.');
  });

  it('the moderator queue explains the limits of the role', async () => {
    vi.stubGlobal('fetch', vi.fn(() => reply({ reports: [{ id: 'r', objectType: 'post', objectId: 'p', reason: 'طعن', state: 'open', excerpt: 'نص', objectState: 'published', createdAt: '' }], objections: [] })));
    render(<Root path="/moderation" search="" />);
    expect(await screen.findByText(/لا توافق مسبقًا على المنشورات ولا على تعديلات الشجرة/)).toBeTruthy();
    expect(screen.getByRole('button', { name: 'أخفِ' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'أحِل إلى مشرف المنصة' })).toBeTruthy();
  });

  it('«طلب يتعلق ببياناتي» opens the data-rights request', async () => {
    vi.stubGlobal('fetch', vi.fn(() => reply([])));
    render(<Root path="/feedback" search="?kind=data_request" />);
    expect((screen.getByLabelText('طلب يتعلق ببياناتي') as HTMLInputElement).checked).toBe(true);
    expect(screen.getByText(/نسخة من بياناتك أو تصحيحها أو حذفها/)).toBeTruthy();
  });

  it('the admin console asks for the password first', async () => {
    vi.stubGlobal('fetch', vi.fn(() => reply({ error: 'step_up_required' }, 403)));
    render(<Root path="/admin" search="" />);
    expect(await screen.findByText('أكّد كلمة مرورك للمتابعة.')).toBeTruthy();
    expect(screen.getByLabelText('كلمة المرور')).toBeTruthy();
  });
});
