import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Root } from '../Root';
import { friendInvite } from '../join/InviteFriend';

// #34: «ادعُ صديقًا من هذه العائلة» inside each family box of a tribe. The member picks the friend; nothing goes to the server.
const reply = (body: unknown) => Promise.resolve(new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } }));
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });
const F = '22222222-2222-2222-2222-222222222222';
const fakhdh = {
  id: F, name: 'فخذ الثاني', kind: 'fakhdh', tribe: 'قبيلة المثال', qurba: null, parents: [], facts: [], disputed: [], pending: [], linkable: [],
  children: [
    { id: 'c1', name: 'آل الاصطناعي', kind: 'family', inQurba: true, groupId: 'g1', otherParents: 0, sources: 1 },
    { id: 'c2', name: 'آل البعيد', kind: 'family', inQurba: false, groupId: null, otherParents: 0, sources: 1 },
    { id: 'c3', name: 'فرع ثالث', kind: 'branch', inQurba: false, groupId: null, otherParents: 0, sources: 1 },
  ],
};

describe('invite a friend from a family (#34)', () => {
  it('the message names this family, makes no claim about his lineage, and links the welcome page with family and tribe', () => {
    const { text, link } = friendInvite('آل البعيد', 'قبيلة المثال', 'https://qorbaa.com');
    expect(link).toBe(`https://qorbaa.com/join?family=${encodeURIComponent('البعيد')}&tribe=${encodeURIComponent('قبيلة المثال')}`);
    expect(text).toContain('لأنك من آل البعيد، أحببت أن أدعوك إلى قُربى للتعرف على أقاربك وصلة رحمك');
    expect(text).not.toMatch(/موثق|مؤكد|أقاربك في قُربى/);
  });

  it('each family box holds its own button, inside the box; no page-level notice; WhatsApp opens for that family, nothing is sent from the server', async () => {
    const fetch = vi.fn(() => reply(fakhdh));
    vi.stubGlobal('fetch', fetch);
    const open = vi.spyOn(window, 'open').mockReturnValue(null);
    render(<Root path={`/lineage/${F}`} search="" />);
    await screen.findByRole('heading', { name: 'فخذ الثاني' });
    const boxes = document.querySelectorAll('.lbox');
    expect(within(boxes[0] as HTMLElement).getByRole('button', { name: 'ادعُ صديقًا من هذه العائلة' })).toBeTruthy();
    expect(within(boxes[1] as HTMLElement).getByRole('button', { name: 'ادعُ صديقًا من هذه العائلة' })).toBeTruthy();
    expect(within(boxes[2] as HTMLElement).queryByRole('button')).toBeNull(); // a branch, not a family
    expect(screen.getAllByRole('button', { name: 'ادعُ صديقًا من هذه العائلة' })).toHaveLength(2); // only inside the boxes
    expect(within(boxes[1] as HTMLElement).getByRole('link', { name: /آل البعيد/ }).getAttribute('href')).toBe('/lineage/c2'); // the box still opens
    const calls = fetch.mock.calls.length;
    fireEvent.click(within(boxes[1] as HTMLElement).getByRole('button'));
    await vi.waitFor(() => expect(open).toHaveBeenCalled());
    const url = decodeURIComponent(decodeURIComponent(String(open.mock.calls[0]![0])));
    expect(url).toMatch(/^https:\/\/wa\.me\/\?text=/); // no number: he chooses the friend
    expect(url).toContain('لأنك من آل البعيد');
    expect(url).toContain('/join?family=البعيد&tribe=قبيلة المثال');
    expect(fetch.mock.calls.length).toBe(calls);
  });

  it('uses the phone’s share sheet when there is one', async () => {
    vi.stubGlobal('fetch', vi.fn(() => reply(fakhdh)));
    const share = vi.fn(() => Promise.resolve());
    Object.defineProperty(navigator, 'share', { value: share, configurable: true });
    const open = vi.spyOn(window, 'open').mockReturnValue(null);
    render(<Root path={`/lineage/${F}`} search="" />);
    await screen.findByRole('heading', { name: 'فخذ الثاني' });
    fireEvent.click(screen.getAllByRole('button', { name: 'ادعُ صديقًا من هذه العائلة' })[0]!);
    await vi.waitFor(() => expect(share).toHaveBeenCalled());
    expect((share.mock.calls[0] as unknown as [{ text: string }])[0].text).toContain('لأنك من آل الاصطناعي');
    expect(open).not.toHaveBeenCalled();
    delete (navigator as { share?: unknown }).share;
  });

  it('the tribe page in Qurba shows its families as boxes, each with the button', async () => {
    const tribe = { id: 't', kind: 'tribe', name: 'قبيلة المثال', generations: 0, founder: null, stats: { total: 0, alive: 0, deceased: 0, men: 0, women: 0, registered: 0, cities: [] }, about: null, parent: null, subgroups: [{ id: 'g1', kind: 'family', name: 'الاصطناعي' }] };
    vi.stubGlobal('fetch', vi.fn(() => reply(tribe)));
    const open = vi.spyOn(window, 'open').mockReturnValue(null);
    render(<Root path="/family/33333333-3333-3333-3333-333333333333" search="" />);
    const btn = await screen.findByRole('button', { name: 'ادعُ صديقًا من هذه العائلة' });
    expect(btn.closest('.lbox')).toBeTruthy();
    fireEvent.click(btn);
    await vi.waitFor(() => expect(open).toHaveBeenCalled());
    expect(decodeURIComponent(decodeURIComponent(String(open.mock.calls[0]![0])))).toContain('/join?family=الاصطناعي&tribe=قبيلة المثال');
  });

  it('the welcome page opened from the link has the family and tribe filled in, and still asks for his name', async () => {
    vi.stubGlobal('fetch', vi.fn(() => reply({ state: 'none' })));
    render(<Root path="/join" search={`?family=${encodeURIComponent('البعيد')}&tribe=${encodeURIComponent('قبيلة المثال')}`} />);
    expect((await screen.findByRole('textbox', { name: 'العائلة' }) as HTMLInputElement).value).toBe('البعيد');
    expect([...document.querySelectorAll('input')].some(x => x.value === 'قبيلة المثال')).toBe(true);
  });
});

describe('joining as a daughter of someone in the tree (owner’s report)', () => {
  it('when only her father matches, it asks «هل أنت من أبنائه؟» and sends her as his daughter', async () => {
    const fetch = vi.fn((url: string) => String(url).includes('join/match') ? reply({ match: 'parent' }) : String(url).includes('claim-child') ? reply({ state: 'open', name: 'ريم بنت فهد بن عبدالله', yes: 0, required: 2, asked: true, canRetry: false, hasPerson: false }) : String(url).includes('join/status') ? reply({ state: 'none' }) : reply([]));
    vi.stubGlobal('fetch', fetch);
    render(<Root path="/join" search={`?family=${encodeURIComponent('الاصطناعي')}&tribe=${encodeURIComponent('بني المثال')}`} />);
    fireEvent.click(await screen.findByRole('button', { name: 'التالي' }));
    for (const [label, v] of [['الاسم الأول', 'ريم'], ['اسم الأب', 'فهد'], ['اسم الجد', 'عبدالله']] as const) fireEvent.change(screen.getByRole('textbox', { name: label }), { target: { value: v } });
    fireEvent.submit(document.querySelector('form')!);
    expect(await screen.findByRole('heading', { name: 'وجدنا أباك في الشجرة' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'نعم، أنا ابنته' }));
    await vi.waitFor(() => expect(fetch.mock.calls.some(c => String(c[0]).includes('claim-child'))).toBe(true));
    const sent = JSON.parse(String(((fetch.mock.calls.find(c => String(c[0]).includes('claim-child')) as unknown[])[1] as RequestInit).body));
    expect(sent).toMatchObject({ family: 'الاصطناعي', tribe: 'بني المثال', gender: 'f', name: { given: 'ريم', father: 'فهد', grandfather: 'عبدالله' } });
  });
});
