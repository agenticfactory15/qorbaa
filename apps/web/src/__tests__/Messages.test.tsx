import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Root } from '../Root';

// D-124: general needs and conversations about one subject. services/api/test/messages.test.ts covers the rules.
const reply = (body: unknown, status = 200) => Promise.resolve(new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } }));
afterEach(() => { cleanup(); vi.unstubAllGlobals(); history.replaceState(null, '', '/'); });
const need = { id: 'n1', kind: 'loan', kindName: 'قرض حسن', title: 'قرض حسن لإصلاح السيارة', note: null, state: 'open', audience: 'close', showName: false, mine: false, requester: 'أحد أقاربك المقرّبين', createdAt: '' };

describe('Ihsan tabs and messages (D-124)', () => {
  it('«أساعد» lists a relative’s need; «أستطيع المساعدة» opens a conversation, without the name unless chosen', async () => {
    const fetch = vi.fn((url: string, init?: RequestInit) => url.endsWith('/api/needs') ? reply([need]) : url.endsWith('/api/threads') && init?.method === 'POST' ? reply({ id: 't1' })
      : url.endsWith('/api/threads') ? reply([]) : url.includes('fund-status') ? reply({ family: 'الاصطناعي', state: 'not_activated', isTreasurer: false, needed: 3, nominations: [], invitations: [] }) : url.endsWith('/api/ihsan') ? reply({ error: 'not_available' }, 404) : reply([]));
    vi.stubGlobal('fetch', fetch);
    const assign = vi.fn(); vi.stubGlobal('location', { ...location, assign, pathname: '/ihsan', search: '', hash: '' });
    render(<Root path="/ihsan" search="" />);
    expect(await screen.findByText('قرض حسن لإصلاح السيارة')).toBeTruthy();
    expect(screen.getByText(/لا تسجّل قُربى مبلغه ولا سداده/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'أستطيع المساعدة' }));
    expect(screen.getByText(/يراك «فاعل خير من أقاربك»/)).toBeTruthy();
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'ابدأ المحادثة' })); });
    expect(JSON.parse(fetch.mock.calls.find(c => String(c[0]).endsWith('/api/threads') && c[1]?.method === 'POST')![1]!.body as string)).toEqual({ context: 'need', id: 'n1', named: false });
    expect(assign).toHaveBeenCalledWith('/messages/t1');
  });

  it('«أحتاج»: a general need is posted with its kind, audience and name choice', async () => {
    const fetch = vi.fn((url: string, init?: RequestInit) => url.endsWith('/api/needs') && init?.method === 'POST' ? reply({ id: 'n9' }) : url.endsWith('/api/ihsan') ? reply({ error: 'not_available' }, 404) : url.includes('fund-status') ? reply({ family: 'x', state: 'not_activated', isTreasurer: false, needed: 3, nominations: [], invitations: [] }) : reply([]));
    vi.stubGlobal('fetch', fetch);
    render(<Root path="/ihsan" search="" />);
    await new Promise(r => setTimeout(r, 30));
    await act(async () => { fireEvent.click(await screen.findByRole('tab', { name: /أحتاج/ })); });
    expect(screen.getByText(/تحتاج صندوقًا مفعّلًا للعائلة/)).toBeTruthy(); // financial help only with a fund (D-100)
    fireEvent.click(screen.getByRole('button', { name: /حاجة عامة/ }));
    fireEvent.click(screen.getByLabelText('وظيفة'));
    fireEvent.change(screen.getByLabelText('الحاجة في سطر'), { target: { value: 'أبحث عن وظيفة محاسب' } });
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'انشر الحاجة' })); });
    expect(JSON.parse(fetch.mock.calls.find(c => String(c[0]).endsWith('/api/needs') && c[1]?.method === 'POST')![1]!.body as string)).toEqual({ kind: 'job', title: 'أبحث عن وظيفة محاسب', note: '', audience: 'close', showName: false });
  });

  it('a conversation: the other side as he chose to appear, sending, and showing my name', async () => {
    let named = false;
    const fetch = vi.fn((url: string, init?: RequestInit) => url.endsWith('/reveal') ? (named = true, reply({ named: true })) : url.endsWith('/messages') ? reply({ id: 'm2' })
      : reply({ id: 't1', context: 'need', contextId: 'n1', title: 'قرض حسن لإصلاح السيارة', with: 'صاحب الحاجة', meNamed: named, messages: [{ id: 'm1', mine: true, body: 'أستطيع إقراضك', at: new Date().toISOString() }] }));
    vi.stubGlobal('fetch', fetch);
    render(<Root path="/messages/11111111-1111-1111-1111-111111111111" search="" />);
    expect(await screen.findByRole('heading', { name: 'صاحب الحاجة' })).toBeTruthy();
    expect(screen.getByText(/تظهر له دون اسمك/)).toBeTruthy();
    fireEvent.change(screen.getByLabelText('رسالتك'), { target: { value: 'متى يناسبك؟' } });
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'أرسل' })); });
    expect(JSON.parse(fetch.mock.calls.find(c => String(c[0]).endsWith('/messages'))![1]!.body as string)).toEqual({ body: 'متى يناسبك؟' });
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'أظهر اسمي له' })); });
    expect(await screen.findByText('يعرف أنك أنت.')).toBeTruthy();
  });
});
