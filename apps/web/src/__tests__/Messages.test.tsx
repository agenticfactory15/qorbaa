import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Root } from '../Root';
import { ComposeSheet } from '../messages/Messages';

// Owner, 2026-11-24: messages between relatives come back, in one page with the notifications («التنبيهات» ·
// «الرسائل»). A relative may write without his name; with his name it is a separate conversation.
const reply = (body: unknown, status = 200) => Promise.resolve(new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } }));
const at = new Date(Date.now() - 5 * 60_000).toISOString();
afterEach(() => { cleanup(); vi.unstubAllGlobals(); history.replaceState(null, '', '/'); });

const row = (o: Record<string, unknown>) => ({ context: 'kin', contextId: null, title: 'رسالة خاصة', personId: null, withNamed: true, meNamed: true, unread: false, last: { body: 'السلام عليكم', mine: false, at }, ...o });

describe('the inbox: two tabs', () => {
  it('«التنبيهات» and «الرسائل» with their own counts; the messages tab lists relatives, a hidden sender without a name or link', async () => {
    vi.stubGlobal('fetch', vi.fn((url: string) => {
      if (url.endsWith('/api/inbox')) return reply({ items: [{ id: 'i1', kind: 'comment', text: 'علّق أحد أقاربك على خبرك.', href: '/post/1', createdAt: at, read: false }], unread: 1 });
      if (url.endsWith('/api/inbox/read')) return reply({ ok: true });
      if (url.endsWith('/api/threads/unread')) return reply({ unread: 2 });
      if (url.endsWith('/api/threads')) return reply([
        row({ id: 't1', with: 'قريب لم يذكر اسمه', withNamed: false, unread: true }),
        row({ id: 't2', with: 'ابن عمك فهد', personId: 'p-fahd', unread: true }),
        row({ id: 't3', context: 'need', contextId: 'n1', title: 'قرض حسن', with: 'صاحب الحاجة', meNamed: false, last: null }),
      ]);
      return reply({});
    }));
    render(<Root path="/inbox" search="" />);
    const tabs = await screen.findByRole('tablist', { name: 'التنبيهات والرسائل' });
    expect([...tabs.querySelectorAll('[role="tab"] > span:first-child')].map(x => x.textContent)).toEqual(['التنبيهات', 'الرسائل']);
    expect(await screen.findByText('علّق أحد أقاربك على خبرك.')).toBeTruthy();
    expect(await screen.findByRole('tab', { name: 'الرسائل، ٢ جديد' })).toBeTruthy();
    fireEvent.click(screen.getByRole('tab', { name: 'الرسائل، ٢ جديد' }));
    expect(location.hash).toBe('#messages');
    const kin = await screen.findByRole('region', { name: 'أقاربك' });
    expect([...kin.querySelectorAll('b')].map(b => b.textContent)).toEqual(['قريب لم يذكر اسمه', 'ابن عمك فهد']);
    expect(screen.getByRole('region', { name: 'طلبات الإحسان' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'رسالة جديدة' })).toBeTruthy();
  });

  it('/messages opens the inbox on its «الرسائل» tab', async () => {
    vi.stubGlobal('fetch', vi.fn((url: string) => url.endsWith('/api/threads') ? reply([]) : url.endsWith('/api/threads/unread') ? reply({ unread: 0 }) : reply({ items: [], unread: 0 })));
    render(<Root path="/messages" search="" />);
    expect((await screen.findByRole('tab', { name: 'الرسائل' })).getAttribute('aria-selected')).toBe('true');
    expect(await screen.findByText('لا رسائل بعد.')).toBeTruthy();
  });
});

describe('a new message', () => {
  const setup = () => {
    const calls: { url: string; body: unknown }[] = [];
    vi.stubGlobal('fetch', vi.fn((url: string, init?: RequestInit) => {
      calls.push({ url, body: init?.body ? JSON.parse(String(init.body)) : undefined });
      if (url.includes('/api/threads/recipients')) return reply([{ personId: 'p-salman', name: 'ابن ابن عمك سلمان' }]);
      if (url.endsWith('/api/threads')) return reply({ id: 't9' });
      if (url.endsWith('/api/threads/t9/messages')) return reply({ id: 'm1' });
      return reply({});
    }));
    const assign = vi.fn();
    vi.stubGlobal('location', { ...location, assign });
    render(<ComposeSheet onClose={() => undefined} />);
    return { calls, assign };
  };

  it('without my name: says it stays a separate conversation, and opens it as unnamed', async () => {
    const { calls, assign } = setup();
    fireEvent.change(screen.getByLabelText('إلى من؟'), { target: { value: 'سلمان' } });
    fireEvent.click(await screen.findByRole('button', { name: 'ابن ابن عمك سلمان' }));
    const send = screen.getByRole('button', { name: 'اختر كيف يراك' });
    expect(send.getAttribute('aria-disabled')).toBe('true');
    fireEvent.click(screen.getByRole('radio', { name: 'دون اسمي' }));
    expect(screen.getByText(/لا تُربط بأي محادثة باسمك/)).toBeTruthy();
    fireEvent.change(screen.getByLabelText('رسالتك'), { target: { value: 'السلام عليكم' } });
    fireEvent.click(screen.getByRole('button', { name: 'أرسل' }));
    await waitFor(() => expect(assign).toHaveBeenCalledWith('/messages/t9'));
    expect(calls.find(c => c.url.endsWith('/api/threads'))!.body).toEqual({ context: 'kin', personId: 'p-salman', named: false });
    expect(calls.find(c => c.url.endsWith('/messages'))!.body).toEqual({ body: 'السلام عليكم' });
  });

  it('with my name: opens the named conversation', async () => {
    const { calls, assign } = setup();
    fireEvent.change(screen.getByLabelText('إلى من؟'), { target: { value: 'سلمان' } });
    fireEvent.click(await screen.findByRole('button', { name: 'ابن ابن عمك سلمان' }));
    fireEvent.click(screen.getByRole('radio', { name: 'باسمي' }));
    expect(screen.getByText(/سيعرف أنك أنت/)).toBeTruthy();
    fireEvent.change(screen.getByLabelText('رسالتك'), { target: { value: 'كيف حالك؟' } });
    fireEvent.click(screen.getByRole('button', { name: 'أرسل' }));
    await waitFor(() => expect(assign).toHaveBeenCalledWith('/messages/t9'));
    expect(calls.find(c => c.url.endsWith('/api/threads'))!.body).toEqual({ context: 'kin', personId: 'p-salman', named: true });
  });
});

describe('a conversation from a relative who hid his name', () => {
  it('no name, no link, no «reveal»; report and block are offered, the block after a confirmation', async () => {
    const posts: string[] = [];
    vi.stubGlobal('fetch', vi.fn((url: string, init?: RequestInit) => {
      if (init?.method === 'POST') posts.push(url);
      if (url.endsWith('/api/threads/00000000-0000-4000-8000-000000000001')) return reply({ id: '00000000-0000-4000-8000-000000000001', context: 'kin', contextId: null, title: 'رسالة خاصة', with: 'قريب لم يذكر اسمه', withNamed: false, personId: null, meNamed: true, messages: [{ id: 'm1', mine: false, body: 'مرحبًا', at }] });
      return reply({ blocked: true });
    }));
    const assign = vi.fn();
    vi.stubGlobal('location', { ...location, assign });
    render(<Root path="/messages/00000000-0000-4000-8000-000000000001" search="" />);
    const h = await screen.findByRole('heading', { name: 'قريب لم يذكر اسمه' });
    expect(h.querySelector('a')).toBeNull();
    expect(screen.getByText(/لم يذكر اسمه، ولا تكشفه قُربى/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'أظهر اسمي له' })).toBeNull();
    expect(screen.getByRole('button', { name: 'إبلاغ' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'حظر هذه المحادثة' }));
    expect(screen.getByText(/ويبقى اسمه مخفيًا/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'نعم، احظر' }));
    await waitFor(() => expect(assign).toHaveBeenCalledWith('/inbox#messages'));
    expect(posts).toEqual(['/api/threads/00000000-0000-4000-8000-000000000001/block']);
  });
});
