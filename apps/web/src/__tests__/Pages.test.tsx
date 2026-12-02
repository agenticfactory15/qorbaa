import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Root } from '../Root';

// Relationship memory, وفاء, elders, lineage card, family page. The API tests cover permissions for real.
const reply = (body: unknown, status = 200) => Promise.resolve(new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } }));
const ID = '22222222-2222-2222-2222-222222222222';
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe('relatives pages', () => {
  it('notes say what they are for and that nobody else reads them; no «حسّاسة» field (owner’s review)', async () => {
    const fetch = vi.fn((url: string, init?: RequestInit) => init?.method === 'POST' ? reply({ id: 'n' }) : reply([]));
    vi.stubGlobal('fetch', fetch);
    render(<Root path={`/notes/${ID}`} search="" />);
    expect(await screen.findByText('لا يراها أحد غيرك، ولا تُشارك ولا يُبحث فيها، حتى مشرفو قُربى. تُحفظ مشفّرة.')).toBeTruthy();
    expect(screen.getByText(/دفتر صغير يعينك على صلة/)).toBeTruthy();
    expect(screen.queryByLabelText(/حسّاسة/)).toBeNull();
    fireEvent.change(screen.getByLabelText('ملاحظة جديدة'), { target: { value: 'اسأله عن صحته' } });
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'احفظ' })); });
    const post = fetch.mock.calls.find(c => (c[1] as RequestInit | undefined)?.method === 'POST')! as unknown[];
    expect(JSON.parse(String((post[1] as RequestInit).body))).toEqual({ text: 'اسأله عن صحته', sensitive: false });
  });

  it('وفاء: memories with their authors, and an objection needs a reason', async () => {
    vi.stubGlobal('fetch', vi.fn(() => reply({ personId: ID, name: 'سعد', nasab: 'سعد بن إبراهيم', title: 'عمك', gender: 'm', birth: null, death: { calendar: 'hijri_umq', year: 1440 },
      memories: [{ id: 'm1', body: 'كان كريمًا', state: 'published', author: 'فهد', authorTitle: 'أخوك', mine: false, createdAt: '' }] })));
    render(<Root path={`/wafa/${ID}`} search="" />);
    expect(await screen.findByRole('heading', { name: 'سعد، رحمه الله' })).toBeTruthy();
    expect(screen.getByText('توفي ١٤٤٠هـ')).toBeTruthy();
    expect(screen.getByText('فهد · أخوك')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'اعتراض أو تصحيح' }));
    expect(screen.getByRole('button', { name: 'اكتب السبب أولًا' }).hasAttribute('disabled')).toBe(true);
  });

  it('lineage card: share and copy only when every link is confirmed', async () => {
    vi.stubGlobal('fetch', vi.fn(() => reply({ personId: ID, names: ['سلمان', 'خالد'], family: 'الاصطناعي', tribe: null, text: 'سلمان بن خالد آل الاصطناعي', shareable: false, blockedReason: 'في نسب خالد رابط لم يُؤكَّد بعد' })));
    render(<Root path={`/card/${ID}`} search="" />);
    expect(await screen.findByText('آل الاصطناعي')).toBeTruthy();
    expect(screen.getByText('سلمان')).toBeTruthy();
    expect(screen.queryByRole('img', { name: /رمز/ })).toBeNull();
    expect(screen.queryByRole('link', { name: 'شارك عبر واتساب' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'انسخ' })).toBeNull();
    expect(screen.getByRole('alert').textContent).toBe('لا يمكن نسخها أو مشاركتها الآن: في نسب خالد رابط لم يُؤكَّد بعد.');
  });

  it('owner’s note 2026-11-24: the card puts the family and the tribe first; its QR code and share link open the public card', async () => {
    const card = { personId: ID, gender: 'f', names: ['نورة', 'عبدالله', 'إبراهيم'], family: 'الاصطناعي', tribe: 'بني مثال', text: 'نورة بنت عبدالله بن إبراهيم آل الاصطناعي، من بني مثال', shareable: true, blockedReason: null };
    const fetch = vi.fn((url: string, init?: RequestInit) => init?.method === 'POST' ? reply({ token: 'abcdefghijklmnopqrstuv' }) : reply(card));
    vi.stubGlobal('fetch', fetch);
    render(<Root path={`/card/${ID}`} search="" />);
    const share = await screen.findByRole('link', { name: 'شارك عبر واتساب' });
    expect(fetch).toHaveBeenCalledWith(`/api/persons/${ID}/lineage-card/link`, expect.objectContaining({ method: 'POST' }));
    expect(decodeURIComponent(share.getAttribute('href')!)).toContain(`${location.origin}/c/abcdefghijklmnopqrstuv`);
    expect(decodeURIComponent(share.getAttribute('href')!)).not.toContain('/tree/');
    const face = screen.getByRole('article', { name: 'بطاقة نسب نورة' });
    expect(within(face).getByText('آل الاصطناعي').className).toBe('lc-family');
    expect(within(face).getByText('بني مثال', { exact: false }).className).toBe('lc-tribe');
    expect(within(face).getAllByRole('listitem').map(li => li.textContent)).toEqual(['بنت عبدالله', 'بن إبراهيم']);
  });

  it('owner’s note 2026-11-24: /c/<token> shows the card without sign-in and nothing else; a closed card says so', async () => {
    const fetch = vi.fn((url: string) => String(url).endsWith('/public/cards/abcdefghijklmnopqrstuv')
      ? reply({ personId: ID, gender: 'm', names: ['سلمان', 'خالد'], family: 'الاصطناعي', tribe: null, text: 'سلمان بن خالد آل الاصطناعي' })
      : reply({ error: 'not_found' }, 404));
    vi.stubGlobal('fetch', fetch);
    render(<Root path="/c/abcdefghijklmnopqrstuv" search="" />);
    expect(await screen.findByText('آل الاصطناعي')).toBeTruthy();
    expect(screen.getByText('سلمان')).toBeTruthy();
    expect(screen.getByRole('link', { name: /^ما صلة القرابة بيني وبين(ه|ها)؟$/ }).getAttribute('href')).toBe(`/tree/${ID}?kinship=1`); // D-229
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(String(fetch.mock.calls[0]![0])).toBe('/api/public/cards/abcdefghijklmnopqrstuv');
    expect(screen.queryByRole('navigation')).toBeNull(); // no app frame, no sign-in wall
    cleanup();
    render(<Root path="/c/zzzzzzzzzzzzzzzzzzzzzz" search="" />);
    expect(await screen.findByRole('heading', { name: 'البطاقة غير متاحة' })).toBeTruthy();
  });

  it('family page: computed statistics and an edit that needs a reason', async () => {
    vi.stubGlobal('fetch', vi.fn(() => reply({ id: ID, kind: 'family', name: 'الاصطناعي', generations: 4, founder: { personId: 'x', name: 'إبراهيم' },
      stats: { total: 7, alive: 5, deceased: 2, men: 6, women: 1, registered: 2, cities: [] }, about: null, parent: null, subgroups: [] })));
    render(<Root path={`/family/${ID}`} search="" />);
    expect(await screen.findByRole('heading', { name: 'عائلة الاصطناعي' })).toBeTruthy();
    expect(screen.getByText('تُحسب من الشجرة، ولا تُكتب يدويًا.')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'إبراهيم' }).getAttribute('href')).toBe('/tree/x');
    fireEvent.click(screen.getByRole('button', { name: 'اكتب النبذة' }));
    expect(screen.getByRole('button', { name: 'اكتب سبب التعديل أولًا' }).hasAttribute('disabled')).toBe(true);
  });

  it('owner’s review: the tribe is a link from the family page', async () => {
    vi.stubGlobal('fetch', vi.fn(() => reply({ id: ID, kind: 'family', name: 'الاصطناعي', generations: 4, founder: null,
      stats: { total: 7, alive: 5, deceased: 2, men: 6, women: 1, registered: 2, cities: [] }, about: null, parent: { id: 'tribe-1', kind: 'tribe', name: 'المثال' }, subgroups: [] })));
    render(<Root path={`/family/${ID}`} search="" />);
    expect((await screen.findByRole('link', { name: /من قبيلة المثال/ })).getAttribute('href')).toBe('/family/tribe-1');
  });
  it('D-111: tribe page shows reference families and sourced biography beside registered families and member text', async () => {
    vi.stubGlobal('fetch',vi.fn((url:string)=>String(url).includes('/catalog/') ? reply({id:'cat',name:'المثال',kind:'tribe',
      profile:[{body:'نبذة مرجعية اصطناعية.',sources:[{title:'مرجع اصطناعي',author:'مؤلف',volume:'1',page:'3',heading:''}]}],
      families:[{id:'research',name:'آل المرجعي',aliases:[],association:'lineage'}]}) : reply({id:ID,kind:'tribe',name:'المثال',catalogId:'cat',generations:1,founder:null,
      stats:{total:1,alive:1,deceased:0,men:1,women:0,registered:1,cities:[]},about:{body:'كلام الأعضاء محفوظ.'},parent:null,subgroups:[{id:'joined',kind:'family',name:'آل المسجل'}]})));
    render(<Root path={`/family/${ID}`} search="" />);
    expect(await screen.findByText('نبذة مرجعية اصطناعية.')).toBeTruthy();
    expect(screen.getByRole('link',{name:'آل المرجعي'}).getAttribute('href')).toBe('/lineage/research');
    expect(screen.getByText('كلام الأعضاء محفوظ.')).toBeTruthy();
    expect(screen.getByText('العوائل المسجلة في قربى')).toBeTruthy();
    expect(screen.getByText(/مرجع اصطناعي، مؤلف، ج١، ص٣/)).toBeTruthy();
  });

});
