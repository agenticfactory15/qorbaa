import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Root } from '../Root';
import { AddRelativeSheet } from '../tree/TreeActions';

// D-293 (owner, 2026-12-13): «الربط بين عائلتين يستوجب قبول من الجهتين». The other side sees the request on
// «تأكيدات بانتظارك» and accepts or declines; the asker sees his requests and where each stands. Synthetic data only.
const reply = (body: unknown, status = 200) => Promise.resolve(new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } }));
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

const request = (over: object = {}) => ({
  id: 'r1', author: 'فهد بن عبدالله من عائلة الاصطناعي', family: 'المثال', relation: 'زوجته', typed: 'لانا بنت زيد بن حمد المثال',
  gender: 'f', self: false, matched: true, candidate: { id: 'lana', label: 'لانا بنت زيد' }, at: '2026-12-13T10:00:00Z', ...over,
});

function mount(list: unknown[], answer: (body: unknown) => unknown = () => ({ state: 'linked' })) {
  const fetch = vi.fn((url: string, init?: RequestInit) => {
    if (url.endsWith('/api/persons/link-requests/to-verify')) return reply(list);
    if (url.includes('/api/persons/link-requests/') && url.endsWith('/answer')) return reply(answer(JSON.parse(String(init?.body))));
    if (url.includes('/api/join/claims')) return reply([]);
    return reply([]);
  });
  vi.stubGlobal('fetch', fetch);
  render(<Root path="/confirmations" search="" />);
  return fetch;
}

describe('link requests between two families (D-293)', () => {
  it('her mahram reads who asks, the name typed and the matching record, and accepts', async () => {
    const fetch = mount([request()]);
    const card = (await screen.findByText(/يقول إن/)).closest('article')!;
    expect(card.textContent).toContain('فهد بن عبدالله من عائلة الاصطناعي');
    expect(card.textContent).toContain('لانا بنت زيد بن حمد المثال');
    expect(card.textContent).toContain('زوجته');
    expect(within(card).getByRole('link', { name: 'لانا بنت زيد' }).getAttribute('href')).toBe('/tree/lana');
    await act(async () => { fireEvent.click(within(card).getByRole('button', { name: 'نعم، هي. أقبل الربط' })); });
    expect(await screen.findByText('تم الربط. شكرًا لك.')).toBeTruthy();
    const call = fetch.mock.calls.find(([u]) => String(u).endsWith('/r1/answer'))!;
    expect(call[1]).toMatchObject({ method: 'POST', body: JSON.stringify({ answer: 'yes' }) });
  });

  it('a moderator who may not see her is told a record matched, without her name; he may decline', async () => {
    const fetch = mount([request({ candidate: null })], () => ({ state: 'declined' }));
    const card = (await screen.findByText(/وُجد في شجرتكم سجل مطابق/)).closest('article')!;
    expect(within(card).queryByRole('link')).toBeNull();
    await act(async () => { fireEvent.click(within(card).getByRole('button', { name: 'لا أوافق' })); });
    expect(await screen.findByText('لن يُربط. شكرًا لك.')).toBeTruthy();
    expect(JSON.parse(String(fetch.mock.calls.find(([u]) => String(u).endsWith('/r1/answer'))![1]!.body))).toEqual({ answer: 'no' });
  });

  it('without a match only «ليست عندنا» is offered; the registered person is addressed herself', async () => {
    mount([request({ id: 'r2', matched: false, candidate: null }), request({ id: 'r3', self: true, relation: 'زوجته' })]);
    const none = (await screen.findByText(/لم نجد في شجرتكم سجلًا بهذه الأسماء/)).closest('article')!;
    expect(within(none).queryByRole('button', { name: /أقبل الربط/ })).toBeNull();
    expect(within(none).getByRole('button', { name: 'ليست عندنا' })).toBeTruthy();
    const self = screen.getByText(/يقول إنك زوجته/).closest('article')!;
    expect(within(self).getByRole('button', { name: 'نعم، أقبل الربط' })).toBeTruthy();
  });
});

// The asker's side in the add sheet: the preview says a request goes, and the result says it went (no record named).
describe('adding a wife from another family sends a link request (D-293)', () => {
  it('reviews «يُرسل طلب ربط» then shows «أُرسل طلب الربط» with her family', async () => {
    const node = { id: 'k', name: 'فهد', gender: 'm' as const, hasFather: true, hasMother: true, spouses: [] };
    const addOptions = { father: { id: 'f1', name: 'عبدالله' }, mother: null, motherlessChildren: [], otherWivesOfFather: [], hidden: 0,
      allowedRelations: ['son', 'daughter', 'wife', 'brother', 'sister'], existingByCategory: {} };
    const fetch = vi.fn((url: string) => {
      if (url === '/api/persons/k/add-options') return reply(addOptions);
      if (url === '/api/persons/k/relative-families') return reply([{ id: 'g1', name: 'المثال', tribe: null, about: null, home: false }]);
      if (url === '/api/persons/k/relatives/preview') return reply({ outcome: 'will_request_link', relationText: 'زوجة فهد', needsApproval: false, fingerprint: 'fp', effect: { creates: true, linksExisting: false, otherFamily: true } });
      if (url === '/api/persons/k/relatives') return reply({ personId: 'local', name: 'لانا', alive: true, matched: false, limited: false, linkRequest: true, hiddenFromYou: false });
      return reply({});
    });
    vi.stubGlobal('fetch', fetch);
    render(<AddRelativeSheet node={node} onClose={() => {}} onAdded={() => {}} />);
    fireEvent.click(await screen.findByLabelText('زوجة'));
    fireEvent.change(screen.getByLabelText('الاسم الأول'), { target: { value: 'لانا' } });
    fireEvent.change(screen.getByLabelText('اسم العائلة'), { target: { value: 'المثال' } });
    fireEvent.click(screen.getByLabelText('غير محدد'));
    const submit = () => document.querySelector('form button[type="submit"]') as HTMLButtonElement;
    await act(async () => { fireEvent.click(submit()); });
    // The family list may need a choice before the preview; choose it when offered, then submit again.
    const pick = screen.queryByRole('button', { name: /المثال/ }) ?? screen.queryByLabelText(/المثال/);
    if (pick) { await act(async () => { fireEvent.click(pick); }); if (!screen.queryByText(/يُرسل طلب ربط/)) await act(async () => { fireEvent.click(submit()); }); }
    expect(await screen.findByText(/يُضاف لانا في شجرتك، ويُرسل طلب ربط إلى عائلة المثال/)).toBeTruthy();
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'أضف وأرسل طلب الربط' })); });
    expect(await screen.findByRole('heading', { name: 'أُرسل طلب الربط' })).toBeTruthy();
    expect(screen.getByRole('status').textContent).toMatch(/أُضيف لانا إلى شجرتك، وأُرسل طلب الربط إلى عائلة المثال/);
  });
});

// Owner report 2026-12-14 (general): staying on the same page to ask more says why, by the button, and highlights the question.
describe('the add sheet explains when it asks to choose a family', () => {
  it('shows «وجدنا عائلة بهذا الاسم…» by the button and highlights «أي عائلة تقصد؟»', async () => {
    const node = { id: 'k', name: 'فهد', gender: 'm' as const, hasFather: true, hasMother: true, spouses: [] };
    const addOptions = { father: { id: 'f1', name: 'عبدالله' }, mother: null, motherlessChildren: [], otherWivesOfFather: [], hidden: 0,
      allowedRelations: ['son', 'daughter', 'wife', 'brother', 'sister'], existingByCategory: {} };
    vi.stubGlobal('fetch', vi.fn((url: string) => {
      if (url === '/api/persons/k/add-options') return reply(addOptions);
      if (url.startsWith('/api/persons/k/relative-families')) return reply([{ id: 'g1', name: 'المثال', tribe: null, about: null, home: false }]);
      return reply({});
    }));
    render(<AddRelativeSheet node={node} onClose={() => {}} onAdded={() => {}} />);
    fireEvent.click(await screen.findByLabelText('زوجة'));
    fireEvent.change(screen.getByLabelText('الاسم الأول'), { target: { value: 'لانا' } });
    fireEvent.change(screen.getByLabelText('اسم العائلة'), { target: { value: 'المثال' } });
    fireEvent.click(screen.getByLabelText('غير محدد'));
    await act(async () => { fireEvent.click(document.querySelector('form button[type="submit"]') as HTMLButtonElement); });
    expect((await screen.findByRole('status')).textContent).toMatch(/وجدنا عائلة بهذا الاسم في قُربى. اختر عائلته/);
    const choice = screen.getByRole('group', { name: 'أي عائلة تقصد؟' });
    expect(choice.className).toContain('attention');
    fireEvent.click(screen.getByLabelText('المثال'));
    expect(screen.queryByText(/وجدنا عائلة بهذا الاسم/)).toBeNull();
    expect(choice.className).not.toContain('attention');
  });
});
