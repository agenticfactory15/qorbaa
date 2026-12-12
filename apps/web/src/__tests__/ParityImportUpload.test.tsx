import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Root } from '../Root';

// P5 acceptance tests (D-273): prototype founder.tsx Upload (stage 1: upload and check) and Anchor (stage 2).
// Server mocked with the real shapes (services/api/src/imports): GET /api/imports, POST /api/imports?name= → Preview,
// POST /api/imports/:id/encoding {ok}, GET /api/imports/:id/people?q=. Existing tests keep: heading «ما في الملف» after upload
// (ImportScreen.test), the radios of the anchor on /import/:id (opened directly, not from an upload), the button «استورد».
// The staging below applies to a file just uploaded in this screen.
const reply = (body: unknown, status = 200) => Promise.resolve(new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } }));
const counts = { individuals: 7, families: 2, men: 3, women: 3, unknownSex: 1, alive: 7, deceased: 0, parentLinks: 6, maternalLinks: 2, spouseLinks: 1, generations: 3 };
const ID = '11111111-1111-1111-1111-111111111111';
const preview = (over = {}) => ({
  id: ID, state: 'preview', fileName: 'family.xlsx', version: '5.5.1', encoding: 'utf-8', needsConfirmation: false, encodingConfirmed: false, sample: [],
  counts, notImported: {}, issues: [], blocking: false, inFileDuplicates: [], candidates: [], people: [], anchorXref: null, anchorPersonId: null, result: null,
  draftExpiresAt: '2026-12-26T10:00:00Z', ...over,
});
const filePeople = [{ xref: '@I1@', nasab: 'فهد بن عبدالله بن سعد الاصطناعي', sex: 'm', birthYear: 1990, deceased: false, sameName: 0, line: [], mother: null }];
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });
const stub = (p: unknown) => {
  const f = vi.fn((url: string, _i?: RequestInit) => url.includes('/api/tree/focus/me') ? reply({ me: 'fahd' }) : url.includes('/people?q=') ? reply(filePeople)
    : url === '/api/imports' ? reply([]) : url.includes('/plan') ? reply({ matched: 0, newPeople: [], unconnected: [], skipped: [], ask: [], earlierPending: false, planHash: 'h' }) : reply(p));
  vi.stubGlobal('fetch', f); return f;
};
const upload = async (name = 'family.xlsx') => {
  const input = document.querySelector('input[type=file]') as HTMLInputElement;
  await act(async () => { fireEvent.change(input, { target: { files: [new File(['x'], name)] } }); });
};

describe('stage 1: upload and check (prototype «upload»)', () => {
  it('names the stage and shows «نزّل قالب Excel» in the open, not folded away', () => {
    stub(preview());
    render(<Root path="/import" search="" />);
    expect(screen.getByText('المرحلة ١ من ٣ · ارفع الملف وافحصه')).toBeTruthy();
    const template = screen.getByRole('link', { name: 'نزّل قالب Excel' });
    expect(template.getAttribute('href')).toBe('/api/imports/template.xlsx');
    expect(template.closest('details')).toBeNull();
  });

  it('a readable file shows «الملف سليم» with its counts and «التالي: أين أنت في الشجرة؟»; the anchor waits for that step', async () => {
    stub(preview());
    render(<Root path="/import" search="" />);
    await upload();
    expect(await screen.findByRole('heading', { name: 'ما في الملف' })).toBeTruthy();
    const ok = screen.getByText('الملف سليم');
    expect(ok.closest('div,section,article')!.textContent).toMatch(/٧ أشخاص|٧ شخصًا/);
    expect(ok.closest('div,section,article')!.textContent).toMatch(/٣ أجيال/);
    expect(screen.queryByRole('heading', { name: 'أين أنت في شجرة العائلة؟' })).toBeNull();
    expect(screen.queryByRole('radio', { name: /فهد بن عبدالله/ })).toBeNull();
    expect(screen.queryByRole('button', { name: 'استورد' })).toBeNull();
  });

  it('a file with a blocking problem is not «سليم» and has no way forward', async () => {
    stub(preview({ blocking: true, issues: [{ code: 'x', text: 'لا أب لأحد في الملف' }] }));
    render(<Root path="/import" search="" />);
    await upload();
    expect(await screen.findByText(/لا أب لأحد في الملف/)).toBeTruthy();
    expect(screen.queryByText('الملف سليم')).toBeNull();
    expect(screen.queryByRole('button', { name: 'التالي: أين أنت في الشجرة؟' })).toBeNull();
    expect(screen.getByText('المرحلة ١ من ٣ · ارفع الملف وافحصه')).toBeTruthy(); // still stage 1
  });

  it('names that need confirming end with «نعم، الأسماء صحيحة الآن», which confirms the encoding on the server', async () => {
    const f = stub(preview({ needsConfirmation: true, sample: ['سليمان بن ناصر', 'خالد بن سليمان'] }));
    render(<Root path="/import" search="" />);
    await upload();
    expect(await screen.findByText('سليمان بن ناصر')).toBeTruthy();
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'نعم، الأسماء صحيحة الآن' })); });
    const call = f.mock.calls.find(c => String(c[0]).endsWith(`/api/imports/${ID}/encoding`))!;
    expect(JSON.parse(String(call[1]!.body))).toEqual({ ok: true });
  });
});

describe('stage 2: where are you in the family tree (prototype «anchor»)', () => {
  const next = async () => { await upload(); await act(async () => { fireEvent.click(await screen.findByRole('button', { name: 'التالي: أين أنت في الشجرة؟' })); }); };

  it('asks «أين أنت في شجرة العائلة؟» (stage 2 of 3) and searches the file by name', async () => {
    stub(preview());
    render(<Root path="/import" search="" />);
    await next();
    expect(screen.getByText(/^المرحلة ٢ من ٣ · مكانك في الشجرة/)).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'أين أنت في شجرة العائلة؟' })).toBeTruthy();
    expect(screen.getByLabelText('ابحث عن اسمك في الملف')).toBeTruthy();
    fireEvent.change(screen.getByLabelText('اسمك'), { target: { value: 'فهد' } });
    fireEvent.change(screen.getByLabelText('اسم أبيك'), { target: { value: 'عبدالله' } });
    fireEvent.change(screen.getByLabelText('اسم جدك'), { target: { value: 'سعد' } });
    expect(await screen.findByRole('radio', { name: /^فهد بن عبدالله بن سعد الاصطناعي/ })).toBeTruthy();
  });

  it('«لست في الملف، لكن قريبي فيه» opens the search for a relative already in the tree (his place becomes the anchor)', async () => {
    stub(preview());
    render(<Root path="/import" search="" />);
    await next();
    expect(screen.queryByLabelText(/ابحث عن قريب في الشجرة/)).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'لست في الملف، لكن قريبي فيه' }));
    expect(screen.getByLabelText(/ابحث عن قريب في الشجرة/)).toBeTruthy();
    expect(screen.getByText(/قريبًا موثّقًا/)).toBeTruthy();
  });
});
