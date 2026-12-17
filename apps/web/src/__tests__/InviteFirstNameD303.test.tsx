// @vitest-environment jsdom
import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Root } from '../Root';
import { moreThanFirstName } from '../invite/firstName';
import { PERSONAL_PATH, PERSONAL_TOKEN, QUESTION, boot, heading, tap, tearDown, toChallenge } from './parityMemberHarness';

vi.setConfig({ testTimeout: 40000 });

// D-303 (owner, 2026-12-17): the personal invitation's check is labelled «الاسم الأول»; an answer of more than one word
// is confirmed before it is sent (no try is spent on it); ten tries instead of three (server, invites.test.ts).
const TOKEN = 'a'.repeat(43);
const view = (over = {}) => ({ kind: 'personal', state: 'open', inviteeName: 'فهد', inviterName: 'خالد', givenName: 'فهد', familyName: 'الاصطناعي', attemptsLeft: 10, checkWith: 'father', ...over });
const reply = (body: unknown) => Promise.resolve(new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } }));
const CONFIRM = 'كتبت أكثر من كلمة. المطلوب الاسم الأول فقط، دون اسم الأب أو العائلة.';

afterEach(() => { vi.unstubAllGlobals(); tearDown(); });

describe('moreThanFirstName', () => {
  it('a compound «عبد …» counts as one name, as the server match does; two names do not', () => {
    expect(moreThanFirstName('عبدالله')).toBe(false);
    expect(moreThanFirstName(' عبد الله ')).toBe(false);
    expect(moreThanFirstName('عبد  الرحمن')).toBe(false);
    expect(moreThanFirstName('محمد ')).toBe(false);
    expect(moreThanFirstName('محمد علي')).toBe(true);
    expect(moreThanFirstName('سعد بن محمد')).toBe(true);
  });
});

describe('qorbaa.com personal invitation (InviteFlow)', () => {
  const open = () => {
    const fetch = vi.fn((url: string, _init?: RequestInit) => {
      const u = String(url);
      if (u.endsWith('/api/public/stats')) return reply({});
      if (u.endsWith('/verify')) return reply({ ...view({ attemptsLeft: 9 }), verified: false });
      return reply(view());
    });
    vi.stubGlobal('fetch', fetch);
    render(<Root path={`/i/${TOKEN}`} />);
    return fetch;
  };
  const verifies = (fetch: ReturnType<typeof open>) => fetch.mock.calls.filter(([u]) => String(u).endsWith('/verify')).map(([, i]) => JSON.parse(String(i?.body)).fatherName);

  it('labels the field «الاسم الأول» and asks before sending more than one word', async () => {
    const fetch = open();
    const input = await screen.findByLabelText('الاسم الأول لـوالدك للتحقق');
    fireEvent.change(input, { target: { value: 'سعد بن محمد' } });
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'تحقّق' })); });
    expect(screen.getByRole('alert').textContent).toBe(CONFIRM);
    expect(verifies(fetch)).toEqual([]); // nothing sent, no try spent
    // «أعدّل الاسم» takes him back to the field
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'أعدّل الاسم' })); });
    expect(screen.queryByText(CONFIRM)).toBeNull();
    expect(document.activeElement).toBe(input);
    // editing the answer clears the question; confirming sends what he typed
    fireEvent.change(input, { target: { value: 'محمد علي' } });
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'تحقّق' })); });
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'نعم، هذا هو الاسم الأول' })); });
    expect(verifies(fetch)).toEqual(['محمد علي']);
    expect((await screen.findByRole('alert')).textContent).toContain('بقيت 9 محاولات');
  });

  it('a compound first name such as «عبد الله» is sent at once', async () => {
    const fetch = open();
    fireEvent.change(await screen.findByLabelText('الاسم الأول لـوالدك للتحقق'), { target: { value: 'عبد الله' } });
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'تحقّق' })); });
    expect(verifies(fetch)).toEqual(['عبد الله']);
    expect(screen.queryByText(CONFIRM)).toBeNull();
  });

  it('the locked page no longer speaks of three tries', async () => {
    vi.stubGlobal('fetch', vi.fn((url: string) => String(url).endsWith('/api/public/stats') ? reply({}) : reply(view({ state: 'locked', attemptsLeft: 0 }))));
    render(<Root path={`/i/${TOKEN}`} />);
    expect(await screen.findByText(/انتهت محاولات التحقق/)).toBeTruthy();
    expect(screen.queryByText(/الثلاث/)).toBeNull();
  });
});

describe('family app personal invitation (MemberJourney)', () => {
  it('same label and the same question before more than one word is sent', async () => {
    const w = boot({ installed: true, pushDone: true });
    w.on(`GET /api/invites/${PERSONAL_TOKEN}`, () => view({ inviteeName: 'فيصل', checkWith: 'grandfather' }));
    w.on(`POST /api/invites/${PERSONAL_TOKEN}/verify`, () => ({ ...view({ checkWith: 'grandfather', attemptsLeft: 9 }), verified: false }));
    w.render(PERSONAL_PATH);
    await heading('أهلًا فيصل');
    const input = screen.getByLabelText('الاسم الأول لـجدك لأبيك للتحقق');
    fireEvent.change(input, { target: { value: 'سالم بن فهد' } });
    await tap('تأكيد');
    expect(screen.getByText(CONFIRM)).toBeTruthy();
    expect(w.find('POST', `/api/invites/${PERSONAL_TOKEN}/verify`)).toEqual([]);
    await tap('نعم، هذا هو الاسم الأول');
    expect(w.find('POST', `/api/invites/${PERSONAL_TOKEN}/verify`)[0]!.body).toMatchObject({ fatherName: 'سالم بن فهد' });
    expect((await screen.findByRole('alert')).textContent).toContain('بقيت ٩ محاولات');
  });
});

describe('public family link questions (owner, 2026-12-17: the same in the family link)', () => {
  it('qorbaa.com: more than one word is confirmed before the answer is sent', async () => {
    const LINK = 'd'.repeat(43);
    const q = { state: 'question', token: LINK, total: 2, attempt: 0, question: 1, passed: 0, prompt: 'ما الاسم الأول لوالدتك؟' };
    const fetch = vi.fn((url: string, _init?: RequestInit) => {
      if (url.includes('join/link/')) return reply({ family: 'الاصطناعي', count: 7 });
      if (url.endsWith('join/match')) return reply({ match: 'one' });
      if (url.endsWith('join/claim')) return reply(q);
      if (url.endsWith('join/answer')) return reply({ state: 'verified' });
      if (url.endsWith('auth/methods')) return reply({ google: false, password: true, mail: false });
      return reply({});
    });
    vi.stubGlobal('fetch', fetch);
    render(<Root path={`/join/${LINK}`} search="" />);
    fireEvent.change(await screen.findByLabelText(/^اسمك الأول/), { target: { value: 'سلمان' } });
    fireEvent.change(screen.getByLabelText(/^اسم أبيك/), { target: { value: 'خالد' } });
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'ابحث عن مكاني' })); });
    await act(async () => { fireEvent.click(await screen.findByRole('button', { name: 'اطلب التحقق' })); });
    const input = await screen.findByLabelText('ما الاسم الأول لوالدتك؟');
    fireEvent.change(input, { target: { value: 'هدى بنت سعد' } });
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'تحقّق' })); });
    expect(screen.getByText(CONFIRM)).toBeTruthy();
    const answers = () => fetch.mock.calls.filter(([u]) => String(u).endsWith('join/answer')).map(([, i]) => JSON.parse(String(i?.body)).answer);
    expect(answers()).toEqual([]);
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'أعدّل الاسم' })); });
    expect(screen.queryByText(CONFIRM)).toBeNull();
    fireEvent.change(input, { target: { value: 'هدى' } });
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'تحقّق' })); });
    expect(answers()).toEqual(['هدى']);
  });

  it('family app: the same question before more than one word is sent', async () => {
    const w = await toChallenge();
    fireEvent.change(await screen.findByLabelText(QUESTION), { target: { value: 'منيرة بنت علي' } });
    await tap('تأكيد');
    expect(screen.getByText(CONFIRM)).toBeTruthy();
    expect(w.find('POST', '/api/join/answer')).toEqual([]);
    await tap('نعم، هذا هو الاسم الأول');
    expect(w.find('POST', '/api/join/answer')[0]!.body).toMatchObject({ answer: 'منيرة بنت علي' });
  });
});
