import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Root } from '../Root';

// P5 acceptance tests (D-273), written first from the prototype founder.tsx (Family, Results, Existing, Method) and the production
// JoinFlow. Prototype keys: family, results, existing, method. Synthetic data only (D-057). Server mocked with the real shapes:
// GET join/families?name=…&suggestTribe=1 → [{ name?, tribe, trees, suggested? }], GET /api/imports → [{ id, state, fileName, individuals }].
// Existing tests keep their wording (Join.test.tsx pins «في قُربى أكثر من عائلة باسم …», «ما اسم عائلتك؟», the links of the adding step):
// everything below is ADDED to those screens, nothing replaces them.
const reply = (body: unknown, status = 200) => Promise.resolve(new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } }));
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

const FAMILIES = [{ name: 'الوادي', tribe: 'عنزة', trees: 1 }, { name: 'آل وادي', tribe: null, trees: 1 }];
const base = (url: string) => url.endsWith('join/status') ? reply({ state: 'none' }) : url.includes('join/tribes') ? reply([]) : url.endsWith('auth/methods') ? reply({ google: false, password: true, mail: false }) : null;
const search = async (name: string) => {
  fireEvent.change(screen.getByLabelText(/^اسم العائلة/), { target: { value: name } });
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'التالي' })); });
};
const before = (a: Node, b: Node) => !!(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING);

describe('results (prototype «results»): exact and possible matches, edit the search, retry', () => {
  it('splits the families into «مطابقة لبحثك» (same name) and «قد تكون عائلتك» (similar name), each under its heading', async () => {
    vi.stubGlobal('fetch', vi.fn((url: string) => base(url) ?? (url.includes('join/families') ? reply(FAMILIES) : reply({}, 404))));
    render(<Root path="/join" search="" />);
    await search('الوادي');
    const exactH = await screen.findByRole('heading', { name: 'مطابقة لبحثك' });
    const possibleH = screen.getByRole('heading', { name: 'قد تكون عائلتك' });
    const exact = screen.getByRole('button', { name: /^عائلة الوادي/ });
    const possible = screen.getByRole('button', { name: /^عائلة آل وادي/ });
    expect(before(exactH, exact) && before(exact, possibleH) && before(possibleH, possible)).toBe(true);
  });

  it('with only similar names there is no «مطابقة لبحثك» heading', async () => {
    vi.stubGlobal('fetch', vi.fn((url: string) => base(url) ?? (url.includes('join/families') ? reply([FAMILIES[1]]) : reply({}, 404))));
    render(<Root path="/join" search="" />);
    await search('الوادي');
    expect(await screen.findByRole('heading', { name: 'قد تكون عائلتك' })).toBeTruthy();
    expect(screen.queryByRole('heading', { name: 'مطابقة لبحثك' })).toBeNull();
  });

  it('«عدّل البحث» returns to the family field with what was typed kept', async () => {
    vi.stubGlobal('fetch', vi.fn((url: string) => base(url) ?? (url.includes('join/families') ? reply(FAMILIES) : reply({}, 404))));
    render(<Root path="/join" search="" />);
    await search('الوادي');
    fireEvent.click(await screen.findByRole('button', { name: 'عدّل البحث' }));
    expect((screen.getByLabelText(/^اسم العائلة/) as HTMLInputElement).value).toBe('الوادي');
  });

  it('nothing found names the family searched, and offers «عدّل البحث»', async () => {
    vi.stubGlobal('fetch', vi.fn((url: string) => base(url) ?? (url.includes('join/families') ? reply([]) : reply({}, 404))));
    render(<Root path="/join" search="" />);
    await search('الوادي');
    expect(await screen.findByRole('heading', { name: 'لم نجد عائلة الوادي في قُربى' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'عدّل البحث' })).toBeTruthy();
  });

  it('a failed search says «تعذّر البحث الآن», keeps what was typed, and «أعد المحاولة» asks the server again', async () => {
    let calls = 0;
    const fetch = vi.fn((url: string) => base(url) ?? (url.includes('join/families') ? (++calls === 1 ? reply({ error: 'server_error' }, 500) : reply(FAMILIES)) : reply({}, 404)));
    vi.stubGlobal('fetch', fetch);
    render(<Root path="/join" search="" />);
    await search('الوادي');
    expect(await screen.findByRole('heading', { name: 'تعذّر البحث الآن' })).toBeTruthy();
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'أعد المحاولة' })); });
    expect(await screen.findByRole('heading', { name: 'مطابقة لبحثك' })).toBeTruthy();
    expect(fetch.mock.calls.filter(c => String(c[0]).includes('join/families'))).toHaveLength(2);
  });
});

/** The founding path of Join.test.tsx up to «أضف أفراد العائلة» (no family found → a new one). */
async function openAdding() {
  await search('الوادي');
  fireEvent.click(await screen.findByRole('button', { name: 'إنشاء عائلة جديدة' }));
  fireEvent.click(screen.getByLabelText('ليست لها قبيلة'));
  fireEvent.click(screen.getByRole('button', { name: 'التالي' }));
  fireEvent.change(screen.getByLabelText(/^اسمك الأول/), { target: { value: 'زيد' } });
  fireEvent.change(screen.getByLabelText(/^اسم أبيك/), { target: { value: 'عمرو' } });
  fireEvent.click(screen.getByRole('button', { name: 'تابع إنشاء العائلة' }));
  fireEvent.click(await screen.findByLabelText('ذكر'));
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'ابدأ شجرتي' })); });
  fireEvent.click(await screen.findByRole('button', { name: 'أضف أفراد العائلة' }));
}
const draft = { id: '33333333-3333-3333-3333-333333333333', state: 'preview', fileName: 'family.xlsx', individuals: 40 };
const stubFounder = (imports: unknown[]) => vi.stubGlobal('fetch', vi.fn((url: string) => base(url) ?? (url.includes('join/families') ? reply([]) : url.endsWith('join/start') ? reply({ ok: true }) : url.endsWith('/api/imports') ? reply(imports) : reply({}, 404))));

describe('method (prototype «method»): bring the family tree in', () => {
  it('the adding step is titled «انقل شجرة عائلتك إلى قُربى» and offers Excel, GEDCOM, a photo of the tree, and starting by yourself', async () => {
    stubFounder([]);
    render(<Root path="/join" search="" />);
    await openAdding();
    expect(screen.getByRole('heading', { name: 'انقل شجرة عائلتك إلى قُربى' })).toBeTruthy();
    expect(screen.getByRole('link', { name: /ملف Excel/ }).getAttribute('href')).toBe('/import');
    expect(screen.getByRole('link', { name: /ملف GEDCOM/ }).getAttribute('href')).toBe('/import');
    expect(screen.getByRole('link', { name: /صورة لشجرة العائلة/ }).getAttribute('href')).toBe('/help/tree-photo');
    expect(screen.getByRole('link', { name: /ابدأ بنفسك/ }).getAttribute('href')).toBe('/tree');
    expect(screen.queryByText('لديك مسودة استيراد محفوظة')).toBeNull();
  });

  it('a saved (open) import draft is offered as «لديك مسودة استيراد محفوظة» and opens it; committed or expired imports are not', async () => {
    stubFounder([{ id: 'old', state: 'committed', fileName: 'old.ged', individuals: 9 }, { id: 'gone', state: 'expired', fileName: 'x.ged', individuals: 3 }, draft]);
    render(<Root path="/join" search="" />);
    await openAdding();
    const link = await screen.findByRole('link', { name: 'لديك مسودة استيراد محفوظة' });
    expect(link.getAttribute('href')).toBe('/import/33333333-3333-3333-3333-333333333333');
  });

  it('no draft is offered when the draft list cannot be read (the choices still work)', async () => {
    vi.stubGlobal('fetch', vi.fn((url: string) => base(url) ?? (url.includes('join/families') ? reply([]) : url.endsWith('join/start') ? reply({ ok: true }) : url.endsWith('/api/imports') ? reply({ error: 'x' }, 500) : reply({}, 404))));
    render(<Root path="/join" search="" />);
    await openAdding();
    expect(await screen.findByRole('heading', { name: 'انقل شجرة عائلتك إلى قُربى' })).toBeTruthy();
    expect(screen.getByRole('link', { name: /ملف Excel/ })).toBeTruthy();
    expect(screen.queryByText('لديك مسودة استيراد محفوظة')).toBeNull();
  });
});

describe('existing family (prototype «existing»): a verified member sees their place', () => {
  it('after the family-link check passes, «اعرض مكانك في الشجرة» opens the tree', async () => {
    const TOKEN = 'b'.repeat(43);
    vi.stubGlobal('fetch', vi.fn((url: string, init?: RequestInit) => {
      if (url.includes('join/link/')) return reply({ family: 'الاصطناعي', count: 7 });
      if (url.endsWith('join/match')) return reply({ match: 'one' });
      const q = { state: 'question', token: TOKEN, question: 1, total: 1, prompt: 'ما الاسم الأول لوالدتك؟' };
      if (url.endsWith('join/claim')) return reply({ ...q, attempt: 0 });
      if (url.endsWith('join/answer')) return reply(JSON.parse(String(init?.body)).answer === 'هدى' ? { state: 'verified' } : { ...q, attempt: 1 });
      if (url.endsWith('auth/methods')) return reply({ google: false, password: true, mail: false });
      return reply({}, 404);
    }));
    render(<Root path={`/join/${TOKEN}`} search="" />);
    await screen.findByRole('heading', { name: 'شجرة آل الاصطناعي' });
    fireEvent.change(screen.getByLabelText(/^اسمك الأول/), { target: { value: 'سلمان' } });
    fireEvent.change(screen.getByLabelText(/^اسم أبيك/), { target: { value: 'خالد' } });
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'ابحث عن مكاني' })); });
    await act(async () => { fireEvent.click(await screen.findByRole('button', { name: 'اطلب التحقق' })); });
    fireEvent.change(await screen.findByLabelText('ما الاسم الأول لوالدتك؟'), { target: { value: 'هدى' } });
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'تحقّق' })); });
    const tree = await screen.findByRole('link', { name: 'اعرض مكانك في الشجرة' });
    expect(tree.getAttribute('href')).toBe('/tree');
    expect(within(tree.closest('section')!).getByRole('heading', { name: 'تم التحقق' })).toBeTruthy();
  });
});
