import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Root } from '../Root';
import { RecentJoins } from '../join/RecentJoins';

// D-296 (D-295 item 28): two questions for a public claim; the moderators' «ليس هو». Synthetic names only (D-057).
const reply = (body: unknown, status = 200) => Promise.resolve(new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } }));
const TOKEN = 'd'.repeat(43);
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe('D-296: public join', () => {
  it('a right answer says one more question remains; the second right answer verifies', async () => {
    const q = { state: 'question', token: TOKEN, total: 2, prompt: 'ما الاسم الأول لوالدتك؟' };
    const fetch = vi.fn((url: string, init?: RequestInit) => {
      if (url.includes('join/link/')) return reply({ family: 'الاصطناعي', count: 7 });
      if (url.endsWith('join/match')) return reply({ match: 'one' });
      if (url.endsWith('join/claim')) return reply({ ...q, attempt: 0, question: 1, passed: 0 });
      if (url.endsWith('join/answer')) {
        const a = JSON.parse(String(init?.body)).answer;
        return reply(a === 'هدى' ? { ...q, prompt: 'ما الاسم الأول لأحد إخوتك؟', attempt: 2, question: 2, passed: 1 } : { state: 'verified' });
      }
      if (url.endsWith('auth/methods')) return reply({ google: false, password: true, mail: false });
      return reply({}, 404);
    });
    vi.stubGlobal('fetch', fetch);
    render(<Root path={`/join/${TOKEN}`} search="" />);
    fireEvent.change(await screen.findByLabelText(/^اسمك الأول/), { target: { value: 'سلمان' } });
    fireEvent.change(screen.getByLabelText(/^اسم أبيك/), { target: { value: 'خالد' } });
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'ابحث عن مكاني' })); });
    await act(async () => { fireEvent.click(await screen.findByRole('button', { name: 'اطلب التحقق' })); });
    fireEvent.change(await screen.findByLabelText('ما الاسم الأول لوالدتك؟'), { target: { value: 'هدى' } });
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'تحقّق' })); });
    expect(await screen.findByText('إجابة صحيحة. بقي سؤال آخر عن قريب آخر.')).toBeTruthy();
    expect(screen.queryByText(/لم يتطابق الاسم/)).toBeNull();
    expect(screen.getByLabelText('ما الاسم الأول لأحد إخوتك؟')).toBeTruthy();
  });

  it('the moderator sees the public joins and «ليس هو» asks to confirm before it detaches', async () => {
    const fetch = vi.fn((url: string, _init?: RequestInit) => {
      if (url.endsWith('/api/claims/joined')) return reply([{ id: 'c1', nasab: 'سلمان بن خالد بن سعد', targetId: 'p1', family: 'الاصطناعي', joinedAt: '2026-12-16T08:00:00Z' }]);
      if (url.endsWith('/api/claims/c1/not-him')) return reply({ state: 'detached' });
      return reply({}, 404);
    });
    vi.stubGlobal('fetch', fetch);
    render(<RecentJoins />);
    const item = (await screen.findByText('سلمان بن خالد بن سعد')).closest('li')!;
    await act(async () => { fireEvent.click(within(item).getByRole('button', { name: 'ليس هو' })); });
    expect(fetch.mock.calls.some(c => String(c[0]).includes('not-him'))).toBe(false);
    await act(async () => { fireEvent.click(within(item).getByRole('button', { name: 'نعم، ليس هو' })); });
    const call = fetch.mock.calls.find(c => String(c[0]).includes('not-him'))!;
    expect((call[1] as RequestInit).method).toBe('POST');
    expect(await screen.findByText(/أُلغي الانضمام/)).toBeTruthy();
    expect(screen.queryByText('سلمان بن خالد بن سعد')).toBeNull();
  });

  it('a member who is not a moderator sees nothing', async () => {
    vi.stubGlobal('fetch', vi.fn(() => reply({ error: 'not_moderator' }, 403)));
    const { container } = render(<RecentJoins />);
    await act(async () => {});
    expect(container.textContent).toBe('');
  });
});
