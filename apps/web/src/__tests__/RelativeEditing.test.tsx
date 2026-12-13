// Lead, owner report 2026-12-13: the children question reads «أبناء فهد منها» (was «أيٌّ من أبناء فهد أمهم هي؟»).
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AddRelativeSheet, FactsSheet, RemoveSheet } from '../tree/TreeActions';

// Owner, 2026-11-24 (synthetic names only):
// 1. «عند اضافة زوجة لابد يسألني من هي امه من ابنائي… واذا اضفت أم يسألني عن الاب واذا اب يسألني عن الام».
// 2. «اجعل المشرف على العائلة يحذف بدون موافقات او تأكيد».
// 3. «راجع وطور صفحة تعديل البيانات فقد اصبحت صعبة الاستخدام».
const reply = (body: unknown, status = 200) => Promise.resolve(new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } }));
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });
type Call = [string, RequestInit | undefined];
const body = (c: Call) => JSON.parse(String(c[1]?.body));
const choices = (over: object) => ({ father: null, mother: null, motherlessChildren: [], otherWivesOfFather: [], hidden: 0, ...over });
const kids = [{ personId: 'k1', name: 'علي', gender: 'm' }, { personId: 'k2', name: 'عمر', gender: 'm' }];
function stub(options: object, added: object = { personId: 'new', name: 'هند', alive: true }) {
  const fetch = vi.fn((url: string, init?: RequestInit) => {
    if (url.endsWith('/add-options')) return reply(choices(options));
    if (url.endsWith('/child-options')) return reply([]);
    if (init?.method === 'PUT') return reply({ ok: true });
    if (url.endsWith('/relatives')) return reply(added);
    return reply({});
  });
  vi.stubGlobal('fetch', fetch);
  return fetch;
}
// WP2 (C2): what the sheet sends goes to the preview first (the save repeats the same body after confirm; AddRelativeReview R2).
const posts = (fetch: ReturnType<typeof stub>) => (fetch.mock.calls as Call[]).filter(c => c[0].endsWith('/relatives/preview'));

describe('item 1: adding a spouse or a parent asks about the other parent', () => {
  it('a wife: lists his children with none ticked, and sends only the ones ticked', async () => {
    const fetch = stub({ motherlessChildren: kids, childrenWithOtherParent: 1 });
    render(<AddRelativeSheet node={{ id: 'f1', name: 'فهد', gender: 'm' }} initial="wife" onClose={() => {}} onAdded={() => {}} />);
    const group = await screen.findByRole('group', { name: 'أبناء فهد منها' });
    for (const box of within(group).getAllByRole('checkbox')) expect((box as HTMLInputElement).checked).toBe(false);
    expect(screen.getByText('الأبناء الذين سُجّلت أمهاتهم لا يظهرون هنا.')).toBeTruthy();
    fireEvent.click(within(group).getByLabelText('علي'));
    fireEvent.change(screen.getByLabelText('الاسم الأول'), { target: { value: 'هند' } });
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'أضف' })); });
    expect(body(posts(fetch)[0]!).options.children).toEqual(['k1']);
  });

  it('a wife with nothing ticked takes no child (none assumed)', async () => {
    const fetch = stub({ motherlessChildren: kids });
    render(<AddRelativeSheet node={{ id: 'f1', name: 'فهد', gender: 'm' }} initial="wife" onClose={() => {}} onAdded={() => {}} />);
    await screen.findByRole('group', { name: 'أبناء فهد منها' });
    fireEvent.change(screen.getByLabelText('الاسم الأول'), { target: { value: 'منى' } });
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'أضف' })); });
    expect(body(posts(fetch)[0]!).options).not.toHaveProperty('children');
  });

  it('a husband: asks which of her children he is the father of', async () => {
    const fetch = stub({ fatherlessChildren: [{ personId: 'b1', name: 'بدر', gender: 'm' }, { personId: 'd1', name: 'دانة', gender: 'f' }] }, { personId: 'h', name: 'سالم', alive: true });
    render(<AddRelativeSheet node={{ id: 'n1', name: 'نورة', gender: 'f' }} initial="husband" onClose={() => {}} onAdded={() => {}} />);
    const group = await screen.findByRole('group', { name: 'أبناء نورة منه' });
    fireEvent.click(within(group).getByLabelText('دانة'));
    fireEvent.change(screen.getByLabelText('الاسم الأول'), { target: { value: 'سالم' } });
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'أضف' })); });
    expect(body(posts(fetch)[0]!)).toMatchObject({ relation: 'husband', options: { children: ['d1'] } });
  });

  it('a mother: offers the father\'s wives first; choosing one records her without adding anyone', async () => {
    const fetch = stub({ father: { personId: 'f1', name: 'عبدالله' }, otherWivesOfFather: [{ personId: 'w1', name: 'هيا' }] });
    const added = vi.fn();
    render(<AddRelativeSheet node={{ id: 's1', name: 'سعد', gender: 'm', hasFather: true }} initial="mother" onClose={() => {}} onAdded={added} />);
    const group = await screen.findByRole('group', { name: 'هل أمه إحدى زوجات أبيه المسجّلات؟' });
    expect(within(group).getAllByRole('radio').every(r => !(r as HTMLInputElement).checked)).toBe(true);
    fireEvent.change(screen.getByLabelText('الاسم الأول'), { target: { value: 'هيا' } });
    expect((screen.getByRole('button', { name: 'أجب عن السؤال أعلاه أولًا' }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(within(group).getByLabelText('نعم، هيا'));
    expect(screen.queryByLabelText('الاسم الأول')).toBeNull();
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'سجّل هيا أمًّا لـسعد' })); });
    const put = (fetch.mock.calls as Call[]).find(c => c[1]?.method === 'PUT')!;
    expect([put[0], body(put)]).toEqual(['/api/persons/s1/mother', { personId: 'w1' }]);
    expect(posts(fetch)).toHaveLength(0);
    expect(added).toHaveBeenCalledOnce();
  });

  it('a mother who is another woman: asks whether she is the father\'s wife and sends the answer', async () => {
    const fetch = stub({ father: { personId: 'f1', name: 'عبدالله' }, otherWivesOfFather: [{ personId: 'w1', name: 'هيا' }] }, { personId: 'm', name: 'سارة', alive: true });
    render(<AddRelativeSheet node={{ id: 's1', name: 'سعد', gender: 'm', hasFather: true }} initial="mother" onClose={() => {}} onAdded={() => {}} />);
    fireEvent.click(within(await screen.findByRole('group', { name: 'هل أمه إحدى زوجات أبيه المسجّلات؟' })).getByLabelText('لا، امرأة أخرى'));
    const pair = screen.getByRole('group', { name: 'هل هي زوجة أبيه عبدالله؟' });
    fireEvent.change(screen.getByLabelText('الاسم الأول'), { target: { value: 'سارة' } });
    expect((screen.getByRole('button', { name: 'أجب عن السؤال أعلاه أولًا' }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(within(pair).getByLabelText('لا، أو لا أعرف'));
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'أضف' })); });
    expect(body(posts(fetch)[0]!).options.spouseOfParent).toBe(false);
  });

  it('a father: asks whether he is the mother\'s husband', async () => {
    const fetch = stub({ mother: { personId: 'm1', name: 'نورة' } }, { personId: 'f', name: 'سالم', alive: true });
    render(<AddRelativeSheet node={{ id: 'b1', name: 'بدر', gender: 'm', hasMother: true }} initial="father" onClose={() => {}} onAdded={() => {}} />);
    const pair = await screen.findByRole('group', { name: 'هل هو زوج أمه نورة؟' });
    fireEvent.click(within(pair).getByLabelText('نعم، زوجها'));
    fireEvent.change(screen.getByLabelText('الاسم الأول'), { target: { value: 'سالم' } });
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'أضف' })); });
    expect(body(posts(fetch)[0]!).options.spouseOfParent).toBe(true);
  });

  it('a child added where the tree did not pass the spouses (the profile) still asks «من أمه؟»', async () => {
    const fetch = stub({ spouses: [{ personId: 'w1', name: 'ريم' }] }, { personId: 'c', name: 'سعود', alive: true });
    render(<AddRelativeSheet node={{ id: 'f1', name: 'فهد', gender: 'm' }} initial="son" onClose={() => {}} onAdded={() => {}} />);
    const group = await screen.findByRole('group', { name: 'من أمه؟' });
    expect((within(group).getByLabelText('ريم') as HTMLInputElement).checked).toBe(false);
    fireEvent.click(within(group).getByLabelText('ريم'));
    fireEvent.change(screen.getByLabelText('الاسم الأول'), { target: { value: 'سعود' } });
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'أضف' })); });
    expect(body(posts(fetch)[0]!).otherParent).toBe('w1');
  });
});

describe('item 2: the family moderator removes at once', () => {
  it('says the removal is immediate for the moderator and reports it applied', async () => {
    const fetch = vi.fn((url: string) => url.endsWith('/removal') ? reply({ mode: 'moderator', blocked: null }) : reply({ state: 'applied', moderator: true }));
    vi.stubGlobal('fetch', fetch);
    const done = vi.fn();
    render(<RemoveSheet node={{ id: 'p1', name: 'سعد', kids: 0 }} onClose={() => {}} onDone={done} />);
    expect(await screen.findByText(/بصفتك مشرف العائلة، دون انتظار تأكيد/)).toBeTruthy();
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'احذف سعد' })); });
    expect((fetch.mock.calls as unknown as Call[]).find(c => c[0].endsWith('/remove'))![0]).toBe('/api/persons/p1/remove');
    expect(done).toHaveBeenCalledWith('applied');
  });

  it('others are told it waits for confirmations', async () => {
    vi.stubGlobal('fetch', vi.fn((url: string) => url.endsWith('/removal') ? reply({ mode: 'confirm', blocked: null }) : reply({ state: 'pending' })));
    render(<RemoveSheet node={{ id: 'p1', name: 'سعد', kids: 0 }} onClose={() => {}} onDone={() => {}} />);
    expect(await screen.findByText(/وإلا يُحذف بعد تأكيد قريبين منه/)).toBeTruthy();
  });
});

describe('item 3: «عدّل البيانات» is easy on a phone', () => {
  const facts = { life: 'alive', birth: { calendar: 'hijri_umq', year: 1400 }, death: null, can: 'all',
    names: { given: 'سعد', family: 'المثال', kunya: null, nickname: null }, city: null, citySelection: null };
  function stubFacts(put: () => Promise<Response> = () => reply(facts)) {
    const fetch = vi.fn((_url: string, init?: RequestInit) => init?.method === 'PUT' ? put() : reply(facts));
    vi.stubGlobal('fetch', fetch);
    return fetch;
  }
  const puts = (fetch: ReturnType<typeof stubFacts>) => (fetch.mock.calls as Call[]).filter(c => c[1]?.method === 'PUT');

  it('shows clear sections and a save button that waits for a change, always in view', async () => {
    stubFacts();
    render(<FactsSheet node={{ id: 'p1', name: 'سعد', gender: 'm' }} onClose={() => {}} onSaved={() => {}} />);
    expect(await screen.findByRole('heading', { name: 'الاسم' })).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'الحالة والتواريخ' })).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'مكان السكن' })).toBeTruthy();
    const save = screen.getByRole('button', { name: 'لا تغييرات للحفظ' }) as HTMLButtonElement;
    expect(save.disabled).toBe(true);
    expect(save.closest('.sheet-actions')).toBeTruthy(); // the footer outside the scrolling area
    expect((screen.getByLabelText(/سنة الميلاد/) as HTMLInputElement).value).toBe('1400');
    expect(screen.queryByLabelText(/سنة الوفاة/)).toBeNull();
    fireEvent.click(screen.getByLabelText('متوفى، رحمه الله'));
    expect(screen.getByLabelText(/سنة الوفاة/)).toBeTruthy();
    expect((screen.getByRole('button', { name: 'احفظ' }) as HTMLButtonElement).disabled).toBe(false);
  });

  it('shows a missing name and a wrong year under their fields, sending nothing', async () => {
    const fetch = stubFacts();
    render(<FactsSheet node={{ id: 'p1', name: 'سعد', gender: 'm' }} onClose={() => {}} onSaved={() => {}} />);
    fireEvent.change(await screen.findByLabelText('الاسم الأول'), { target: { value: ' ' } });
    fireEvent.change(screen.getByLabelText(/سنة الميلاد/), { target: { value: '14x' } });
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'احفظ' })); });
    expect(screen.getByText('اكتب الاسم الأول.')).toBeTruthy();
    expect(screen.getByLabelText('الاسم الأول').getAttribute('aria-invalid')).toBe('true');
    expect(screen.getByText('اكتب سنة الميلاد بالأرقام فقط.')).toBeTruthy();
    expect(puts(fetch)).toHaveLength(0);
  });

  it('puts a server error under the field it concerns', async () => {
    stubFacts(() => reply({ error: 'death_before_birth' }, 400));
    render(<FactsSheet node={{ id: 'p1', name: 'سعد', gender: 'm' }} onClose={() => {}} onSaved={() => {}} />);
    fireEvent.click(await screen.findByLabelText('متوفى، رحمه الله'));
    fireEvent.change(screen.getByLabelText(/سنة الوفاة/), { target: { value: '١٣٩٠' } });
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'احفظ' })); });
    const death = screen.getByLabelText(/سنة الوفاة/);
    expect(death.getAttribute('aria-invalid')).toBe('true');
    expect(document.getElementById(death.getAttribute('aria-describedby')!)!.textContent).toBe('سنة الوفاة قبل سنة الميلاد. راجع السنتين.');
  });

  it('saves every edited part in one request', async () => {
    const fetch = stubFacts();
    const saved = vi.fn();
    render(<FactsSheet node={{ id: 'p1', name: 'سعد', gender: 'm' }} onClose={() => {}} onSaved={saved} />);
    fireEvent.change(await screen.findByLabelText('الاسم الأول'), { target: { value: 'سعود' } });
    fireEvent.click(screen.getByText('اللقب والكنية'));
    fireEvent.change(screen.getByLabelText('الكنية (مثل أبو محمد)'), { target: { value: 'أبو علي' } });
    fireEvent.click(screen.getByLabelText('ميلادي', { selector: 'input[name="birth-cal"]' }));
    fireEvent.change(screen.getByLabelText(/سنة الميلاد/), { target: { value: '1980' } });
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'احفظ' })); });
    const [url, init] = puts(fetch)[0]!;
    expect(url).toBe('/api/persons/p1/facts');
    expect(JSON.parse(String(init?.body))).toEqual({ life: 'alive', birth: { calendar: 'greg', year: 1980 }, death: null,
      names: { given: 'سعود', family: 'المثال', kunya: 'أبو علي', nickname: '' } });
    expect(saved).toHaveBeenCalledOnce();
    expect(await screen.findByText('حُفظت بيانات سعد. شكرًا لك.')).toBeTruthy();
  });
});
