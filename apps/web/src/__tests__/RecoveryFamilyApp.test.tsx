// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../App';
import { AppWizard } from '../family-apps/AppWizard';

// ASSUME: Recovery #260 acceptance tests, written by an independent author BEFORE implementation (D-273); the implementer must not edit them.
// Requirements: REC-04 (first-time wizard prefilled from the authorized target family's real name, never the generic «العائلة»; a saved draft is never
// overwritten; metadata of an unauthorized family is never used), REC-09 / F2-01 (a non-publishing «معاينة التطبيق» action beside «نشر التطبيق»),
// REC-17 (a failed draft load blocks publishing and offers a retry), REC-01 / UX01-02 / prototype DELIVERY §1.2, §3 (public landing: golden family-app CTA,
// «ثلاث خطوات» section, the three entries, six cards kept). NOTE: Landing.test.tsx W8-08 asserts the opposite (no family-app copy, only /join and
// /sign-in links); per REC-01 that assertion contradicts the approved prototype and must be amended by its owner, not by the implementer of this file.
// API / UI shape assumed:
//  - the family's real name comes from the existing authorized endpoints GET /api/groups/:id (and, equivalently, /api/governance/families/:id) as {name}; the
//    test serves the same name from both, and a different family first in GET /api/groups/mine so that «first membership» would be wrong
//  - the publish button is «انشر التطبيق» (first publish); the preview action's accessible name matches /معاينة (التطبيق|تطبيق عائلتكم)/ and is a button or link
//    in the same container as the publish button; clicking it never sends a publish request nor a draft PUT
//  - on a failed load the wizard shows a retry control named /إعادة المحاولة|أعد المحاولة|حاول مجددًا/ and does not offer an enabled publish button
//  - landing: the golden CTA is a link «أنشئ تطبيق عائلتكم الآن» (class contains «gold») whose path is /join (intent carried in the query/hash), the other two entries
//    «استورد أو أنشئ شجرة عائلتك» and «ابحث عن عائلتك وانضم إليها» are links on /join with different intents, «تسجيل الدخول» stays a link to /sign-in
const GROUP = '11111111-1111-4111-8111-111111111111';
const OTHER = '33333333-3333-4333-8333-333333333333';
const REAL = 'آل قحطان';
const reply = (body: unknown, status = 200) => Promise.resolve(new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } }));

interface Opts { draft?: unknown; draftFails?: number; groupStatus?: number }
function mockApi(o: Opts = {}) {
  const calls: { method: string; url: string; body?: any }[] = [];
  let failures = o.draftFails ?? 0;
  const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const method = (init?.method ?? 'GET').toUpperCase();
    calls.push({ method, url, body: init?.body ? JSON.parse(String(init.body)) : undefined });
    if (url.endsWith(`/api/family-apps/${GROUP}/draft`) && method === 'GET') {
      if (failures > 0) { failures -= 1; return reply({ error: 'server_error' }, 500); }
      return reply(o.draft === undefined ? null : o.draft);
    }
    if (url.endsWith(`/api/family-apps/${GROUP}/draft`) && method === 'PUT') return reply({ ...(o.draft as object ?? {}), id: 'a1' });
    if (url.endsWith(`/api/family-apps/${GROUP}/publish`)) return reply({ appId: 'a1', version: 1, revisionId: 'r1' });
    if (url.endsWith(`/api/groups/${GROUP}`)) return o.groupStatus && o.groupStatus !== 200 ? reply({ error: 'forbidden' }, o.groupStatus) : reply({ id: GROUP, kind: 'family', name: REAL });
    if (url.endsWith(`/api/governance/families/${GROUP}`)) return o.groupStatus && o.groupStatus !== 200 ? reply({ error: 'forbidden' }, o.groupStatus) : reply({ family: GROUP, name: REAL, rules: {}, templates: {} });
    if (url.endsWith('/api/groups/mine')) return reply([{ id: OTHER, kind: 'family', name: 'آل سعد' }, { id: GROUP, kind: 'family', name: REAL }]);
    return reply({ error: 'not_found' }, 404);
  });
  vi.stubGlobal('fetch', fetchMock);
  return { calls };
}
const savedDraft = {
  id: 'a1', kinGroupId: GROUP, subdomainLabel: 'saved', addressLocked: false, status: 'draft', coBranded: true, mandatoryPush: true,
  branding: { name: 'اسم محفوظ', shortName: 'محفوظ', description: 'وصف', themeColor: '#1C5953', backgroundColor: '#FAF7F0', theme: 0, logoMode: 'name' },
  hiddenModules: [], entitlementState: 'trial', publishedRevisionId: null, hasUnpublishedDraft: false,
};
const nameInput = () => screen.getByLabelText('اسم التطبيق') as HTMLInputElement;
const shortInput = () => screen.getByLabelText('الاسم المختصر (تحت الأيقونة)') as HTMLInputElement;
const PREVIEW = /معاينة (التطبيق|تطبيق عائلتكم)/;
const RETRY = /إعادة المحاولة|أعد المحاولة|حاول مجددًا/;

beforeEach(() => { Object.defineProperty(window, 'matchMedia', { configurable: true, writable: true, value: (q: string) => ({ matches: q.includes('reduced'), media: q, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {}, dispatchEvent: () => false, onchange: null }) }); });
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe('recovery #260: family-app wizard', () => {
  it('REC-04: with no saved draft the name and short name come from the target family, not the generic «العائلة» and not another family', async () => {
    mockApi();
    render(<AppWizard groupId={GROUP} />);
    await screen.findByRole('heading', { name: /تطبيق عائلتكم أصبح جاهزًا للمعاينة/ });
    await waitFor(() => expect(shortInput().value).toContain(REAL));
    expect(nameInput().value).toContain(REAL);
    expect(shortInput().value).not.toBe('العائلة');
    expect(document.body.textContent).not.toContain('آل سعد');
  });

  it('REC-04/REC-16: the unedited default is what gets published: the saved draft carries the real family name', async () => {
    const { calls } = mockApi();
    render(<AppWizard groupId={GROUP} />);
    await screen.findByRole('heading', { name: /تطبيق عائلتكم أصبح جاهزًا للمعاينة/ });
    await waitFor(() => expect(shortInput().value).toContain(REAL));
    // The address is a suggestion only if the page can offer a valid one; make it explicit so the publish is not blocked by it.
    const slug = screen.getByDisplayValue(/^[a-z][a-z0-9-]{2,}$/) as HTMLInputElement;
    expect(slug.value.length).toBeGreaterThanOrEqual(3);
    fireEvent.click(screen.getByRole('button', { name: 'انشر التطبيق' }));
    fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: /تأكيد/ }));
    await waitFor(() => expect(calls.some(c => c.method === 'PUT')).toBe(true));
    const put = calls.find(c => c.method === 'PUT')!;
    expect(put.body.branding.name).toContain(REAL);
    expect(put.body.branding.shortName).toContain(REAL);
  });

  it('REC-04: a saved draft is never overwritten by the family-name default', async () => {
    mockApi({ draft: savedDraft });
    render(<AppWizard groupId={GROUP} />);
    await screen.findByRole('heading', { name: /تطبيق عائلتكم أصبح جاهزًا للمعاينة|تعديل هوية التطبيق/ });
    expect(nameInput().value).toBe('اسم محفوظ');
    expect(shortInput().value).toBe('محفوظ');
  });

  it('REC-04: when the family metadata is denied (403) the first membership’s name is not used instead', async () => {
    mockApi({ groupStatus: 403 });
    render(<AppWizard groupId={GROUP} />);
    await screen.findByRole('heading', { name: /تطبيق عائلتكم أصبح جاهزًا للمعاينة/ });
    expect(document.body.textContent).not.toContain('آل سعد');
    expect(shortInput().value).not.toContain('آل سعد');
  });

  it('REC-09/F2-01: «معاينة التطبيق» sits beside the publish button and previews without publishing or saving', async () => {
    const { calls } = mockApi({ draft: savedDraft });
    render(<AppWizard groupId={GROUP} />);
    const publish = await screen.findByRole('button', { name: 'انشر التطبيق' });
    const preview = screen.queryByRole('button', { name: PREVIEW }) ?? screen.getByRole('link', { name: PREVIEW });
    expect(preview.parentElement).toBe(publish.parentElement);
    fireEvent.click(preview);
    await new Promise(r => setTimeout(r, 30));
    expect(calls.some(c => c.method === 'POST' && c.url.includes('/publish'))).toBe(false);
    expect(calls.some(c => c.method === 'PUT')).toBe(false);
  });

  it('REC-17: when the draft cannot be loaded, publishing is impossible and a retry is offered', async () => {
    const { calls } = mockApi({ draftFails: 1, draft: savedDraft });
    render(<AppWizard groupId={GROUP} />);
    expect(await screen.findByRole('button', { name: RETRY })).toBeTruthy();
    const publish = screen.queryByRole('button', { name: /انشر التطبيق|انشر التعديلات/ }) as HTMLButtonElement | null;
    expect(publish === null || publish.disabled).toBe(true);
    expect(calls.some(c => c.url.includes('/publish'))).toBe(false);
  });

  it('REC-17: retrying after a failed load fetches the draft again and then shows the saved values with publishing available', async () => {
    const { calls } = mockApi({ draftFails: 1, draft: savedDraft });
    render(<AppWizard groupId={GROUP} />);
    fireEvent.click(await screen.findByRole('button', { name: RETRY }));
    await waitFor(() => expect(nameInput().value).toBe('اسم محفوظ'));
    expect(calls.filter(c => c.method === 'GET' && c.url.endsWith('/draft'))).toHaveLength(2);
    expect((screen.getByRole('button', { name: 'انشر التطبيق' }) as HTMLButtonElement).disabled).toBe(false);
  });
});

describe('recovery #260: public landing offers the family-app entry (REC-01)', () => {
  beforeEach(() => { vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, status: 200, json: async () => ({ people: 1500 }), text: async () => '{"people":1500}' }))); });
  const path = (a: HTMLElement) => new URL(a.getAttribute('href')!, 'http://x').pathname;

  it('REC-01/UX01: a golden «أنشئ تطبيق عائلتكم الآن» link leads into the /join flow', () => {
    render(<App />);
    const cta = screen.getByRole('link', { name: 'أنشئ تطبيق عائلتكم الآن' });
    expect(cta.className).toMatch(/gold/);
    expect(path(cta)).toBe('/join');
  });

  it('REC-01/UX01: the «كن صاحب المبادرة في عائلتك» section has the «ثلاث خطوات» list with its three steps', () => {
    render(<App />);
    expect(screen.getByRole('heading', { name: 'كن صاحب المبادرة في عائلتك' })).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'ثلاث خطوات سهلة لإنشاء تطبيق عائلتكم' })).toBeTruthy();
    const steps = Array.from(screen.getByRole('heading', { name: 'ثلاث خطوات سهلة لإنشاء تطبيق عائلتكم' }).parentElement!.querySelectorAll('ol > li')).map(li => li.textContent ?? '');
    expect(steps).toHaveLength(3);
    expect(steps[0]).toContain('جهّز شجرة العائلة');
    expect(steps[1]).toContain('خصص تطبيق العائلة');
    expect(steps[2]).toContain('ادعُ أفراد العائلة');
  });

  it('REC-01/UX02: three distinct entries (app, tree, join) plus sign-in; each keeps its own intent in the link', () => {
    render(<App />);
    const entries = ['أنشئ تطبيق عائلتكم الآن', 'استورد أو أنشئ شجرة عائلتك', 'ابحث عن عائلتك وانضم إليها'].map(n => screen.getByRole('link', { name: n }));
    for (const e of entries) expect(path(e)).toBe('/join');
    expect(new Set(entries.map(e => e.getAttribute('href'))).size).toBe(3);
    expect(path(screen.getByRole('link', { name: 'تسجيل الدخول' }))).toBe('/sign-in');
  });

  it('REC-01: the six cards, scripture, reassurance and the invitation note stay', () => {
    render(<App />);
    const region = screen.getByRole('region', { name: 'ما تقدمه قُربى' });
    expect(region.querySelectorAll('article')).toHaveLength(6);
    for (const a of region.querySelectorAll('article')) expect(a.querySelectorAll('button, a, [role="button"], [role="link"]')).toHaveLength(0);
    expect(screen.getAllByText('سورة النساء: ١').length).toBeGreaterThan(0);
    expect(screen.getAllByText(/تُستورد دون إعادة إدخال الأسماء/).length).toBeGreaterThan(0);
    expect(screen.getAllByText(/وصلتك دعوة/).length).toBeGreaterThan(0);
  });
});
