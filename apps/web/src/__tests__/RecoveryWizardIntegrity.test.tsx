// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AppWizard } from '../family-apps/AppWizard';

// ASSUME: Recovery #260 acceptance tests (REC-17), written by an independent author BEFORE implementation (D-273); the implementer must not edit them.
// Requirement: the publish flow must never lie. A failed draft load is not an empty draft (alert + retry, nothing publishable); an ambiguous
// publish failure (network error / 504) is resolved by re-reading the server draft: new publishedRevisionId + published + no unpublished draft = success,
// otherwise an error and NO success text; a PUT that failed before any save confirmation must not claim «لم يتغير شيء»; one confirm = one POST; 409 subdomain_taken
// shows the address-taken message and no success.
// API / UI shape assumed (from the current component): <AppWizard groupId=... />; GET /api/family-apps/:gid/draft (and groups/:gid for the family name, answered 404 here),
// PUT same path, POST /api/family-apps/:gid/publish. Buttons: «انشر التعديلات» (existing app) opens a dialog, confirm button «تأكيد النشر».
// Success text «نُشر التطبيق وحُفظت نسخته بنجاح.»; retry button «إعادة المحاولة»; address-taken text «هذا العنوان محجوز لعائلة أخرى…».
// AMBIGUOUS (not asserted): the exact wording of the new ambiguous-failure error, and what the UI shows for a load failure besides role=alert.
const GID = '11111111-1111-4111-8111-111111111111';
const OK = 'نُشر التطبيق وحُفظت نسخته بنجاح.';
const NOCHANGE = /لم يتغير شيء/;
const json = (body: unknown, status = 200) => Promise.resolve(new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } }));
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

const draft = (o: Record<string, unknown> = {}) => ({
  id: '22222222-2222-4222-8222-222222222222', kinGroupId: GID, subdomainLabel: 'alqahtani', addressLocked: true, status: 'published', coBranded: true, mandatoryPush: true,
  branding: { name: 'تطبيق آل قحطان', shortName: 'آل قحطان', description: 'مجتمع آل قحطان الخاص على قُربى', themeColor: '#1C5953', backgroundColor: '#FAF7F0', theme: 0, logoMode: 'name' },
  hiddenModules: [], entitlementState: 'trial', publishedRevisionId: 'rev-old', hasUnpublishedDraft: true, ...o,
});
type Handler = (method: string, url: string) => Promise<Response> | undefined;
function mount(handler: Handler) {
  const fetch = vi.fn((url: string, init?: RequestInit) => {
    const method = (init?.method ?? 'GET').toUpperCase();
    return handler(method, url) ?? (url === `/api/groups/${GID}` ? json({ error: 'not_found' }, 404) : json({}));
  });
  vi.stubGlobal('fetch', fetch);
  render(<AppWizard groupId={GID} />);
  return fetch;
}
const posts = (f: ReturnType<typeof vi.fn>) => (f.mock.calls as [string, RequestInit?][]).filter(([u, i]) => u.endsWith('/publish') && i?.method === 'POST');
const draftUrl = `/api/family-apps/${GID}/draft`;
const publishBtn = () => screen.findByRole('button', { name: 'انشر التعديلات' });
async function publishFlow() {
  fireEvent.click(await publishBtn());
  await act(async () => { fireEvent.click(await screen.findByRole('button', { name: 'تأكيد النشر' })); });
}
const settle = () => act(async () => { await new Promise(r => setTimeout(r, 50)); });

describe('recovery #260 REC-17: wizard integrity', () => {
  it('(a) a draft load failure shows an alert and a retry, nothing publishable; retry recovers', async () => {
    let fail = true;
    mount((m, u) => (u === draftUrl && m === 'GET' ? (fail ? json({ error: 'boom' }, 500) : json(draft())) : undefined));
    expect(await screen.findByRole('alert')).toBeTruthy();
    const retry = screen.getByRole('button', { name: 'إعادة المحاولة' });
    expect(screen.queryByRole('button', { name: /انشر/ })).toBeNull();
    fail = false;
    fireEvent.click(retry);
    expect(await screen.findByRole('button', { name: 'انشر التعديلات' })).toBeTruthy();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('(b) publish POST lost (network error) but the server applied it: the re-read shows a NEW revision -> success, no false failure', async () => {
    let applied = false;
    mount((m, u) => {
      if (u === draftUrl && m === 'GET') return json(applied ? draft({ publishedRevisionId: 'rev-new', hasUnpublishedDraft: false }) : draft());
      if (u === draftUrl && m === 'PUT') return json(draft());
      if (u.endsWith('/publish')) { applied = true; return Promise.reject(new TypeError('Failed to fetch')); }
    });
    await publishFlow();
    expect(await screen.findByText(OK)).toBeTruthy();
    await settle();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('(b2) same with a 504 gateway timeout', async () => {
    let applied = false;
    mount((m, u) => {
      if (u === draftUrl && m === 'GET') return json(applied ? draft({ publishedRevisionId: 'rev-new', hasUnpublishedDraft: false }) : draft());
      if (u === draftUrl && m === 'PUT') return json(draft());
      if (u.endsWith('/publish')) { applied = true; return json({ error: 'gateway_timeout' }, 504); }
    });
    await publishFlow();
    expect(await screen.findByText(OK)).toBeTruthy();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('(c) publish POST failed and the re-read still shows the OLD revision: an error, never a success text', async () => {
    mount((m, u) => {
      if (u === draftUrl && m === 'GET') return json(draft());
      if (u === draftUrl && m === 'PUT') return json(draft());
      if (u.endsWith('/publish')) return Promise.reject(new TypeError('Failed to fetch'));
    });
    await publishFlow();
    expect(await screen.findByRole('alert')).toBeTruthy();
    expect(screen.queryByText(OK)).toBeNull();
  });

  it('(c2) a re-read with a new revision but a still-unpublished draft is not success', async () => {
    let applied = false;
    mount((m, u) => {
      if (u === draftUrl && m === 'GET') return json(applied ? draft({ publishedRevisionId: 'rev-new', hasUnpublishedDraft: true }) : draft());
      if (u === draftUrl && m === 'PUT') return json(draft());
      if (u.endsWith('/publish')) { applied = true; return json({ error: 'gateway_timeout' }, 504); }
    });
    await publishFlow();
    expect(await screen.findByRole('alert')).toBeTruthy();
    expect(screen.queryByText(OK)).toBeNull();
  });

  it('(d) a network failure on the PUT must not claim «لم يتغير شيء» (the client cannot know), nor success', async () => {
    mount((m, u) => {
      if (u === draftUrl && m === 'GET') return json(draft());
      if (u === draftUrl && m === 'PUT') return Promise.reject(new TypeError('Failed to fetch'));
    });
    await publishFlow();
    expect(await screen.findByRole('alert')).toBeTruthy();
    expect(screen.queryByText(NOCHANGE)).toBeNull();
    expect(screen.queryByText(OK)).toBeNull();
  });

  it('(e) the confirm button cannot fire two publishes (double click -> one POST)', async () => {
    let release: (r: Response) => void = () => {};
    const f = mount((m, u) => {
      if (u === draftUrl && m === 'GET') return json(draft());
      if (u === draftUrl && m === 'PUT') return json(draft());
      if (u.endsWith('/publish')) return new Promise<Response>(r => { release = r; });
    });
    fireEvent.click(await publishBtn());
    const confirm = await screen.findByRole('button', { name: 'تأكيد النشر' });
    await act(async () => { fireEvent.click(confirm); fireEvent.click(confirm); });
    await settle();
    expect(posts(f)).toHaveLength(1);
    await act(async () => { release(new Response(JSON.stringify({ appId: 'a', version: 2, revisionId: 'rev-new' }), { status: 200, headers: { 'content-type': 'application/json' } })); });
    await settle();
    expect(posts(f)).toHaveLength(1);
  });

  it('(f) 409 subdomain_taken shows the address-taken message and no success', async () => {
    mount((m, u) => {
      if (u === draftUrl && m === 'GET') return json(draft({ addressLocked: false, status: 'draft', publishedRevisionId: null }));
      if (u === draftUrl && m === 'PUT') return json({ error: 'subdomain_taken' }, 409);
      if (u.endsWith('/publish')) return json({ error: 'subdomain_taken' }, 409);
    });
    fireEvent.click(await screen.findByRole('button', { name: 'انشر التطبيق' }));
    await act(async () => { fireEvent.click(await screen.findByRole('button', { name: 'تأكيد النشر' })); });
    expect(await screen.findByText(/هذا العنوان محجوز لعائلة أخرى/)).toBeTruthy();
    expect(screen.queryByText(OK)).toBeNull();
  });
});
