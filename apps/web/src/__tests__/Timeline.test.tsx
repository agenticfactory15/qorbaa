import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Root } from '../Root';

// #32: sharing in the timeline with the author's consent. services/api/test/timeline.test.ts covers the server for real.
const reply = (body: unknown, status = 200) => Promise.resolve(new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } }));
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });
const P = '11111111-1111-1111-1111-111111111111';
const wafa = (memories: unknown[] = []) => ({ personId: P, name: 'إبراهيم', nasab: 'إبراهيم', title: 'جدك', gender: 'm', birth: null, death: null, memories });
const body = (c: unknown[]) => JSON.parse(String((c[1] as RequestInit).body));

describe('timeline sharing (#32)', () => {
  it('saving a memory asks the author; «حفظ في الصفحة الأصلية فقط» is the default and sends no share', async () => {
    const fetch = vi.fn((url: string) => String(url).endsWith('/memories') ? reply({ id: 'm1', shared: false }) : reply(wafa()));
    vi.stubGlobal('fetch', fetch);
    render(<Root path={`/wafa/${P}`} search="" />);
    expect(((await screen.findByRole('radio', { name: 'حفظ في الصفحة الأصلية فقط' })) as HTMLInputElement).checked).toBe(true);
    expect(screen.queryByRole('combobox', { name: 'من يراه في خط الزمن؟' })).toBeNull();
    fireEvent.change(screen.getByRole('textbox', { name: 'اذكر من محاسنه' }), { target: { value: 'كان كريمًا' } });
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'أضف' })); });
    expect(body(fetch.mock.calls.find(c => String(c[0]).endsWith('/memories'))! as unknown[])).toEqual({ body: 'كان كريمًا' });
    expect(await screen.findByText('حُفظت في الصفحة.')).toBeTruthy();
  });

  it('«حفظ ونشر في خط الزمن» shows the audience before saving and sends it', async () => {
    const fetch = vi.fn((url: string) => String(url).endsWith('/memories') ? reply({ id: 'm1', shared: true }) : reply(wafa()));
    vi.stubGlobal('fetch', fetch);
    render(<Root path={`/wafa/${P}`} search="" />);
    fireEvent.click(await screen.findByRole('radio', { name: 'حفظ ونشر في خط الزمن' }));
    fireEvent.change(screen.getByRole('combobox', { name: 'من يراه في خط الزمن؟' }), { target: { value: 'close' } });
    expect(screen.getByText(/إن كان يحق لهم رؤية الصفحة الأصلية أيضًا/)).toBeTruthy();
    fireEvent.change(screen.getByRole('textbox', { name: 'اذكر من محاسنه' }), { target: { value: 'كان يصل رحمه' } });
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'أضف' })); });
    expect(body(fetch.mock.calls.find(c => String(c[0]).endsWith('/memories'))! as unknown[])).toEqual({ body: 'كان يصل رحمه', share: 'close' });
  });

  it('the author sees that his memory is shared, and can withdraw it', async () => {
    const fetch = vi.fn((url: string, init?: RequestInit) => init?.method === 'DELETE' ? reply({ withdrawn: true }) : reply(wafa([{ id: 'm1', body: 'ذكرى', state: 'published', author: 'فهد', authorTitle: 'أنت', mine: true, createdAt: '2026-11-14T00:00:00Z', share: { id: 's1', audience: 'verified' } }])));
    vi.stubGlobal('fetch', fetch);
    render(<Root path={`/wafa/${P}`} search="" />);
    expect(await screen.findByText(/منشورة في خط الزمن لـأقاربي الموثّقون/)).toBeTruthy();
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'اسحبها من خط الزمن' })); });
    expect(fetch.mock.calls.some(c => String(c[0]).endsWith('/timeline/shares/s1') && (c[1] as RequestInit)?.method === 'DELETE')).toBe(true);
  });

  it('the timeline shows a shared card with its source link, merged with posts by date', async () => {
    const card = { id: 's1', sourceKind: 'memory', href: `/wafa/${P}`, title: 'ذكرى عن إبراهيم، رحمه الله', body: 'كان يصل رحمه', author: { name: 'فهد', title: 'ابن عمك' }, audience: 'verified', createdAt: '2026-11-14T10:00:00Z', mine: false };
    vi.stubGlobal('fetch', vi.fn((url: string) => String(url).includes('/timeline/shares') ? reply([card]) : String(url).includes('/api/feed') ? reply([]) : reply({ items: [], unread: 0 })));
    render(<Root path="/" search="" />);
    expect(await screen.findByText('ذكرى عن إبراهيم، رحمه الله')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'افتح الصفحة' }).getAttribute('href')).toBe(`/wafa/${P}`);
    expect(screen.queryByText(/لا أخبار هنا بعد/)).toBeNull();
  });
});

describe('timeline card reactions (owner\'s note 16)', () => {
  it('likes and comments on a memory card, and says so when it fails', async () => {
    const { ShareCardView } = await import('../timeline/Share');
    const { render: r, screen: sc, fireEvent: fe, waitFor: wf, cleanup: cl } = await import('@testing-library/react');
    let fail = false;
    const fetch = vi.fn((url: string, init?: RequestInit) => {
      if (url.endsWith('/like')) return fail ? Promise.resolve(new Response('{}', { status: 500 })) : Promise.resolve(new Response(JSON.stringify({ on: true }), { status: 200 }));
      if (url.endsWith('/comments') && init?.method === 'POST') return Promise.resolve(new Response(JSON.stringify([{ id: 'c1', body: 'رحمه الله', createdAt: '', mine: true, author: { name: 'سلمان', title: 'أنت' } }]), { status: 200 }));
      return Promise.resolve(new Response('[]', { status: 200 }));
    });
    vi.stubGlobal('fetch', fetch);
    r(<ShareCardView s={{ id: 's1', sourceKind: 'memory', href: '/wafa/x', title: 'ذكرى عن إبراهيم', body: 'كان يجمعنا', author: { name: 'فهد', title: 'ابن عمك' }, audience: 'verified', createdAt: '', mine: false, likes: 2, liked: false, comments: 0 }} />);
    fe.click(sc.getByRole('button', { name: 'أعجبني · ٢' }));
    expect(await sc.findByRole('button', { name: 'أعجبك · ٣' })).toBeTruthy();
    fe.click(sc.getByRole('button', { name: 'تعليق' }));
    fe.change(await sc.findByLabelText('تعليقك'), { target: { value: 'رحمه الله' } });
    fe.click(sc.getByRole('button', { name: 'أرسل' }));
    expect(await sc.findByText(/رحمه الله/)).toBeTruthy();
    fail = true;
    fe.click(sc.getByRole('button', { name: 'أعجبك · ٣' }));
    await wf(() => expect(sc.getByRole('alert').textContent).toBe('تعذّر الحفظ. حاول مجددًا.'));
    cl();
  });
});
