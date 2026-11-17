import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Root } from '../Root';
import { PersonDetails } from '../privacy/PersonDetails';

// «خصوصيتي» (UX-SPEC §9) and a relative's personal details with block (FR-076, D-059, D-060, D-081).
const reply = (body: unknown, status = 200) => Promise.resolve(new Response(status === 204 ? null : JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } }));
const view = (over = {}) => ({ audiences: { profile: 'verified', media: 'verified', messaging: 'verified', phone: 'verified', city: 'verified' }, options: ['verified', 'close', 'self'], reach: { verified: 234, close: 12, mahrams_women: 3, self: 0 }, blocked: [], ...over });
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe('«خصوصيتي»', () => {
  it('a man sees three options per setting with live counts and the lineage note', async () => {
    vi.stubGlobal('fetch', vi.fn().mockReturnValueOnce(reply(view())));
    render(<Root path="/privacy" search="" />);
    expect(await screen.findByText('اسمك وموضعك في شجرة النسب يظهران لأقاربك الموثقين دائمًا، فالشجرة لا تنقطع.')).toBeTruthy();
    expect(screen.queryByText(/المحارم والنساء فقط/)).toBeNull();
    expect(screen.getAllByText(/يراه الآن ٢٣٤ قريبًا/)).toHaveLength(4);
    // #68-29: messaging is worded as what it does; #68-17: each line shows its current choice
    expect(screen.getByText(/يستطيع مراسلتك الآن ٢٣٤ قريبًا/)).toBeTruthy();
    expect(screen.getByText('لا أحد')).toBeTruthy();
    expect(screen.getAllByText('جميع أقاربي الموثَّقين', { selector: 'b' })).toHaveLength(5);
  });

  it('a woman is offered «المحارم والنساء فقط»; changing a setting saves it', async () => {
    const fetch = vi.fn().mockReturnValueOnce(reply(view({ options: ['verified', 'close', 'mahrams_women', 'self'] })))
      .mockReturnValueOnce(reply(view({ options: ['verified', 'close', 'mahrams_women', 'self'], audiences: { profile: 'verified', media: 'verified', messaging: 'verified', phone: 'mahrams_women', city: 'verified' } })));
    vi.stubGlobal('fetch', fetch);
    render(<Root path="/privacy" search="" />);
    const phone = await screen.findByRole('group', { name: 'من يرى رقم جوالي؟' });
    await act(async () => { fireEvent.click(phone.querySelectorAll('input')[2]!); });
    expect(JSON.parse(fetch.mock.calls[1]![1].body)).toEqual({ field: 'phone', audience: 'mahrams_women' });
    expect((await screen.findByRole('status')).textContent).toBe('حُفظ: المحارم والنساء فقط.');
    expect(phone.closest('details')!.querySelector('.priv-now b')!.textContent).toBe('المحارم والنساء فقط');
  });
});

describe('a relative’s details', () => {
  it('shows call and WhatsApp only when his phone is shared; taps are counted in aggregate', async () => {
    const fetch = vi.fn().mockReturnValueOnce(reply({ personId: 'n', name: 'نورة', registered: true, birth: null, city: 'الرياض', phone: '+966551234567', canBlock: true, blockedByMe: false }))
      .mockReturnValueOnce(reply(null, 204));
    vi.stubGlobal('fetch', fetch);
    render(<PersonDetails personId="n" mine={false} />);
    const call = await screen.findByRole('link', { name: 'اتصل' });
    expect(call.getAttribute('href')).toBe('tel:+966551234567');
    expect(screen.getByRole('link', { name: 'واتساب' }).getAttribute('href')).toBe('https://wa.me/966551234567');
    expect(screen.getByText('يسكن الرياض')).toBeTruthy();
    fireEvent.click(call);
    expect(JSON.parse(fetch.mock.calls[1]![1].body)).toEqual({ kind: 'call' });
  });

  it('no phone shared: no call button; block needs a confirmation that explains it', async () => {
    const fetch = vi.fn().mockReturnValueOnce(reply({ personId: 'n', name: 'نورة', registered: true, birth: null, city: null, phone: null, canBlock: true, blockedByMe: false }))
      .mockReturnValueOnce(reply({ blocked: true }));
    vi.stubGlobal('fetch', fetch);
    render(<PersonDetails personId="n" mine={false} />);
    fireEvent.click(await screen.findByRole('button', { name: 'حظر' }));
    expect(screen.queryByRole('link', { name: 'اتصل' })).toBeNull();
    expect(screen.getByText('لن يُبلَّغ، ولن يرى ملفك أو أخبارك، وتبقى صلة النسب في الشجرة كما هي.')).toBeTruthy();
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'نعم، احظر نورة' })); });
    expect(await screen.findByRole('button', { name: 'إلغاء الحظر' })).toBeTruthy();
  });
});

describe('#68-11: a failed save says so beside the setting', () => {
  it('keeps the old choice and says it failed', async () => {
    const fetch = vi.fn().mockReturnValueOnce(reply(view())).mockReturnValueOnce(reply({ error: 'x' }, 500));
    vi.stubGlobal('fetch', fetch);
    render(<Root path="/privacy" search="" />);
    const city = await screen.findByRole('group', { name: 'من يرى مدينتي؟' });
    await act(async () => { fireEvent.click(city.querySelectorAll('input')[1]!); });
    expect((await screen.findByRole('alert')).textContent).toMatch(/تعذّر الحفظ، وبقي اختيارك السابق/);
    expect((city.querySelectorAll('input')[0] as HTMLInputElement).checked).toBe(true);
  });
});
