import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Root } from '../Root';

// Public journey (UX-SPEC §8.2, FR-006, FR-008) and relatives' answers.
const reply = (body: unknown, status = 200) => Promise.resolve(new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } }));
const TOKEN = 'b'.repeat(43);
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe('public journey', () => {
  it('family link → name in separate fields → found → claim → «أكّد ٠ من ٢» and sign-in', async () => {
    const fetch = vi.fn((url: string, init?: RequestInit) => {
      if (url.includes('join/link/')) return reply({ family: 'الاصطناعي', count: 7 });
      if (url.endsWith('join/match')) return reply({ match: 'one' });
      if (url.endsWith('join/claim')) return reply({ state: 'open', name: 'سلمان بن خالد بن سعد', yes: 0, required: 2, asked: true, canRetry: false, hasPerson: false });
      if (url.endsWith('auth/methods')) return reply({ google: false, password: true, mail: false });
      return reply({}, 404);
    });
    vi.stubGlobal('fetch', fetch);
    render(<Root path={`/join/${TOKEN}`} search="" />);
    expect(await screen.findByRole('heading', { name: 'شجرة آل الاصطناعي' })).toBeTruthy();
    expect(screen.getByText('فيها ٧ اسمًا. اكتب اسمك لنبحث عن مكانك.')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'اكتب اسمك واسم أبيك أولًا' })).toBeTruthy();
    fireEvent.change(screen.getByLabelText('الاسم الأول'), { target: { value: 'سلمان' } });
    fireEvent.change(screen.getByLabelText('اسم الأب'), { target: { value: 'خالد' } });
    fireEvent.change(screen.getByLabelText('اسم الجد'), { target: { value: 'سعد' } });
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'ابحث عن مكاني' })); });
    const m = fetch.mock.calls.find(c => String(c[0]).endsWith('join/match'))! as unknown[];
    expect(JSON.parse(String((m[1] as RequestInit).body))).toEqual({ token: TOKEN, name: { given: 'سلمان', father: 'خالد', grandfather: 'سعد', family: 'الاصطناعي' } });
    expect(await screen.findByRole('heading', { name: 'وجدنا مكانًا محتملًا لك' })).toBeTruthy();
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'اطلب التحقق' })); });
    expect(await screen.findByRole('heading', { name: 'بانتظار تأكيد أقاربك' })).toBeTruthy();
    expect(screen.getByText('أكّد ٠ من ٢')).toBeTruthy();
    expect(await screen.findByRole('heading', { name: 'احفظ دخولك' })).toBeTruthy();
  });

  it('D-094: several people share the names → it asks for the 4th name, then the 5th, and sends them in order', async () => {
    const answers = [{ match: 'many', ask: 4 }, { match: 'many', ask: 5 }, { match: 'one' }];
    const fetch = vi.fn((url: string) => {
      if (url.includes('join/link/')) return reply({ family: 'التجربة', count: 30 });
      if (url.endsWith('join/match')) return reply(answers.shift());
      return reply({}, 404);
    });
    vi.stubGlobal('fetch', fetch);
    render(<Root path={`/join/${TOKEN}`} search="" />);
    await screen.findByRole('heading', { name: 'شجرة آل التجربة' });
    fireEvent.change(screen.getByLabelText('الاسم الأول'), { target: { value: 'بدر' } });
    fireEvent.change(screen.getByLabelText('اسم الأب'), { target: { value: 'محمد' } });
    fireEvent.change(screen.getByLabelText('اسم الجد'), { target: { value: 'عبدالله' } });
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'ابحث عن مكاني' })); });
    expect(screen.getByRole('status').textContent).toBe('يوجد في العائلة أكثر من شخص بهذه الأسماء. اكتب اسمك الرابع (والد جدك) ليتضح مكانك.');
    fireEvent.change(screen.getByLabelText('الاسم الرابع (والد جدك)'), { target: { value: 'سعد' } });
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'ابحث عن مكاني' })); });
    fireEvent.change(screen.getByLabelText('الاسم الخامس (جد جدك)'), { target: { value: 'خالد' } });
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'ابحث عن مكاني' })); });
    const sent = fetch.mock.calls.filter(c => String(c[0]).endsWith('join/match')).map(c => JSON.parse(String(((c as unknown[])[1] as RequestInit).body)).name.ancestors);
    expect(sent).toEqual([undefined, ['سعد'], ['سعد', 'خالد']]);
    expect(await screen.findByRole('heading', { name: 'وجدنا مكانًا محتملًا لك' })).toBeTruthy();
    expect(screen.getByText('بدر بن محمد بن عبدالله بن سعد بن خالد')).toBeTruthy();
  });

  it('no place found: he starts his own tree after choosing male or female', async () => {
    const fetch = vi.fn((url: string) => url.endsWith('join/status') ? reply({ state: 'none' }) : url.endsWith('join/match') ? reply({ match: 'none' }) : url.endsWith('join/start') ? reply({ ok: true }) : reply({ google: false, password: true, mail: false }));
    vi.stubGlobal('fetch', fetch);
    render(<Root path="/join" search="" />);
    fireEvent.change(screen.getByLabelText('العائلة'), { target: { value: 'التجربة' } });
    // D-102: the tribe is part of the family; the button explains itself until it is given.
    expect(screen.getByRole('button', { name: 'اكتب القبيلة أولًا' })).toBeTruthy();
    fireEvent.change(screen.getByLabelText('القبيلة'), { target: { value: 'بني خالد' } });
    fireEvent.click(screen.getByRole('button', { name: 'التالي' }));
    fireEvent.change(screen.getByLabelText('الاسم الأول'), { target: { value: 'زيد' } });
    fireEvent.change(screen.getByLabelText('اسم الأب'), { target: { value: 'عمرو' } });
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'ابحث عن مكاني' })); });
    expect(await screen.findByRole('heading', { name: 'ابدأ شجرتك الآن' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'اختر أولًا' })).toBeTruthy();
    fireEvent.click(screen.getByLabelText('ذكر'));
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'ابدأ شجرتي' })); });
    expect(await screen.findByRole('heading', { name: 'بدأت شجرتك' })).toBeTruthy();
    const m = fetch.mock.calls.find(c => String(c[0]).endsWith('join/match'))! as unknown[];
    expect(JSON.parse(String((m[1] as RequestInit).body)).tribe).toBe('بني خالد');
    const st = fetch.mock.calls.find(c => String(c[0]).endsWith('join/start'))! as unknown[];
    expect(JSON.parse(String((st[1] as RequestInit).body)).tribe).toBe('بني خالد');
  });
});

describe('relatives answer «هل تعرف فلانًا؟»', () => {
  it('shows only what he typed and records the answer', async () => {
    const fetch = vi.fn((url: string) => url.endsWith('changes/pending') ? reply([]) : url.endsWith('claims/pending') ? reply([{ id: 'k1', nasab: 'سلمان بن خالد بن سعد', father: 'خالد', given: 'سلمان' }]) : reply({ state: 'open' }));
    vi.stubGlobal('fetch', fetch);
    render(<Root path="/confirmations" search="" />);
    expect((await screen.findByText(/هل تعرف/)).textContent).toBe('هل تعرف سلمان بن خالد بن سعد؟ يقول إنه ابن خالد.');
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'نعم، أعرفه' })); });
    expect((await screen.findByRole('status')).textContent).toBe('سُجّل جوابك. شكرًا لك.');
  });
});
