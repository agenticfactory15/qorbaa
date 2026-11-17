import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Root } from '../Root';

// #30, D-118 §2: proposing a gathering with a poll and a target, answering it (counts, never names), and the organiser's steps.
const reply = (body: unknown, status = 200) => Promise.resolve(new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } }));
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });
const G = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', GF = 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb';
const base = {
  id: G, kindName: 'رياضة', title: 'مباراة الأقارب', idea: null, state: 'idea', mine: false, hideOrganizer: true, organizer: { name: 'أحد أقاربك', title: null },
  target: { ancestor: 'إبراهيم', city: null, gender: 'm', minors: false, invited: 3 }, when: null, cancelReason: null, attended: null,
  questions: [{ id: 'q1', text: 'هل ترغب في المشاركة؟', multi: false, options: ['نعم', 'لا'], counts: [1, 0], mine: null }, { id: 'q2', text: 'أي الأيام تناسبك؟', multi: true, options: ['الخميس', 'الجمعة'], counts: [1, 1], mine: null }],
  responses: 1, help: 0, helpers: [], coming: { yes: 0, maybe: 0, no: 0 }, me: null, share: null,
};

describe('gatherings', () => {
  it('new: the grandfather you share is preselected, the reach is shown, women-only is not offered to a man, and the poll is sent', async () => {
    const fetch = vi.fn((url: string, init?: RequestInit) => {
      const body = init?.body ? JSON.parse(String(init.body)) : null;
      if (url.endsWith('/api/gatherings/options')) return reply({ grandfathers: [{ id: GF, name: 'سعد', level: 1 }, { id: 'cccccccc-cccc-cccc-cccc-cccccccccccc', name: 'إبراهيم', level: 2 }], cities: ['الرياض'], reach: body?.target?.ancestorId === GF ? 2 : 5, myGender: 'm' });
      if (url.includes('/api/gatherings/common/')) return reply({ ancestorId: GF, name: 'سعد' });
      if (url.endsWith('/api/gatherings') && init?.method === 'POST') return reply({ id: G, reached: 2 });
      return reply({ error: 'x' }, 404);
    });
    vi.stubGlobal('fetch', fetch);
    const assign = vi.fn(); vi.stubGlobal('location', { ...window.location, assign });
    render(<Root path="/gatherings/new" search="?with=dddddddd-dddd-dddd-dddd-dddddddddddd" />);
    await screen.findByRole('heading', { name: 'اقترح لقاءً' });
    expect(await screen.findByText('يصل إلى قريبان من أقاربك المنضمين.')).toBeTruthy();
    expect((screen.getByRole('combobox', { name: 'أحفاد الجد' }) as HTMLSelectElement).value).toBe(GF);
    expect(screen.queryByRole('radio', { name: 'النساء' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /أرسل الفكرة/ }));
    expect((await screen.findByRole('alert')).textContent).toBe('اكتب عنوانًا للقاء (٣ أحرف على الأقل).'); // #68-13
    expect(document.activeElement).toBe(screen.getByRole('textbox', { name: /^العنوان/ }));
    fireEvent.change(screen.getByRole('textbox', { name: /^العنوان/ }), { target: { value: 'قهوة الخميس' } });
    fireEvent.click(screen.getByRole('checkbox', { name: 'أخفِ اسمي عن المدعوين' }));
    fireEvent.click(screen.getByRole('button', { name: /أرسل الفكرة/ }));
    await waitFor(() => expect(assign).toHaveBeenCalledWith(`/gatherings/${G}`));
    // #68-13: a short title is refused at the field, with the focus there.
    const sent = JSON.parse(String((fetch.mock.calls.find(c => c[0] === '/api/gatherings' && (c[1] as RequestInit).method === 'POST')![1] as RequestInit).body));
    expect(sent).toMatchObject({ title: 'قهوة الخميس', hideOrganizer: true, target: { ancestorId: GF, minors: false, ages: ['youth', 'middle', 'elders'] } });
    expect(sent.questions[0]).toEqual({ text: 'هل ترغب في المشاركة؟', multi: false, options: ['نعم', 'ربما', 'لا'] });
  });

  it('participant: the organiser stays hidden, single and multiple choice answers are sent, and results are counts only', async () => {
    const fetch = vi.fn((url: string, init?: RequestInit) => (init?.method === 'PUT' ? reply({ ...base, responses: 2, me: { help: true, name_to_organizer: false, coming: null } }) : reply(base)));
    vi.stubGlobal('fetch', fetch);
    render(<Root path={`/gatherings/${G}`} search="" />);
    expect(await screen.findByText(/اقترحه أحد أقاربك/)).toBeTruthy();
    expect(screen.getByText(/المدعوون: أحفاد إبراهيم · الرجال/)).toBeTruthy();
    fireEvent.click(screen.getByRole('radio', { name: 'نعم' }));
    fireEvent.click(screen.getByRole('checkbox', { name: 'الخميس' }));
    fireEvent.click(screen.getByRole('checkbox', { name: 'الجمعة' }));
    fireEvent.click(screen.getByRole('checkbox', { name: 'أستطيع المساعدة في التنظيم' }));
    fireEvent.click(screen.getByRole('button', { name: 'أرسل رأيك' }));
    await screen.findByText('أجاب ٢ من ٣ مدعوين.');
    const put = fetch.mock.calls.find(c => (c[1] as RequestInit | undefined)?.method === 'PUT')!;
    expect(JSON.parse(String((put[1] as RequestInit).body))).toEqual({ answers: [{ questionId: 'q1', choices: [0] }, { questionId: 'q2', choices: [0, 1] }], help: true, nameToOrganizer: false });
    expect(screen.getByRole('button', { name: 'انسحب واحذف إجابتي' })).toBeTruthy();
  });

  it('organiser: sets the date and place, sees helpers who chose to show their name, and can cancel with a reason', async () => {
    const mine = { ...base, mine: true, organizer: { name: 'أنت', title: null }, helpers: ['سلمان'], help: 1 };
    const fetch = vi.fn((url: string, init?: RequestInit) => (url.endsWith('/confirm') ? reply({ ...mine, state: 'confirmed', when: { date: '2099-01-02', time: 'بعد العصر', place: 'ملعب الحي', details: null } }) : reply(mine)));
    vi.stubGlobal('fetch', fetch);
    render(<Root path={`/gatherings/${G}`} search="" />);
    expect(await screen.findByText('سلمان')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'حدد الموعد والمكان' }));
    fireEvent.change(screen.getByLabelText('التاريخ'), { target: { value: '2099-01-02' } });
    fireEvent.change(screen.getByRole('textbox', { name: 'المكان' }), { target: { value: 'ملعب الحي' } });
    fireEvent.click(screen.getByRole('button', { name: 'أرسل الموعد' }));
    expect(await screen.findByText('ملعب الحي')).toBeTruthy();
    expect(screen.getByText('موعد مؤكد')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'ألغِ اللقاء' }));
    expect((screen.getByRole('button', { name: 'ألغِ اللقاء' }) as HTMLButtonElement).disabled).toBe(true);
  });
});
