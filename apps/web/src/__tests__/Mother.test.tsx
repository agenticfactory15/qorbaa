import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AddRelativeSheet, DuplicateSheet, MotherSheet } from '../tree/TreeActions';

// Owner's report: his mother among his father's wives, a duplicate merged, her husband's children offered first.
const reply = (body: unknown, status = 200) => Promise.resolve(new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } }));
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });
const body = (c: unknown[]) => JSON.parse(String((c[1] as RequestInit).body));

describe('mother and duplicates (owner’s report)', () => {
  it('«أمه من زوجات أبيه»: lists the wives and records the one chosen', async () => {
    const fetch = vi.fn((url: string, init?: RequestInit) => init?.method === 'PUT' ? reply({ ok: true }) : reply([{ personId: 'w1', name: 'منيرة' }, { personId: 'w2', name: 'هيا' }]));
    vi.stubGlobal('fetch', fetch);
    const saved = vi.fn();
    render(<MotherSheet node={{ id: 'p1', name: 'بدر' }} onClose={() => undefined} onSaved={saved} />);
    expect(await screen.findByText('أيّ زوجات أبيه هي أمه؟')).toBeTruthy();
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'منيرة' })); });
    const put = fetch.mock.calls.find(c => (c[1] as RequestInit)?.method === 'PUT')! as unknown[];
    expect(String(put[0])).toBe('/api/persons/p1/mother');
    expect(body(put)).toEqual({ personId: 'w1' });
    expect(saved).toHaveBeenCalled();
  });

  it('adding «a son» to a wife first offers her husband’s sons who have no mother recorded', async () => {
    const fetch = vi.fn((url: string, init?: RequestInit) => String(url).includes('child-options') ? reply([{ personId: 'b1', name: 'بدر', gender: 'm' }, { personId: 'r1', name: 'ريم', gender: 'f' }]) : init?.method === 'PUT' ? reply({ ok: true }) : reply({}));
    vi.stubGlobal('fetch', fetch);
    render(<AddRelativeSheet node={{ id: 'w1', name: 'منيرة', gender: 'f' }} onClose={() => undefined} onAdded={() => undefined} />);
    fireEvent.click(await screen.findByRole('radio', { name: 'ابن' }));
    expect(await screen.findByText(/هل هو من أبناء زوجها المسجّلين في الشجرة؟/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'نعم، هي ريم' })).toBeNull(); // daughters only under «ابنة»
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'نعم، هو بدر' })); });
    const put = fetch.mock.calls.find(c => (c[1] as RequestInit)?.method === 'PUT')! as unknown[];
    expect([String(put[0]), body(put)]).toEqual(['/api/persons/b1/mother', { personId: 'w1' }]);
    expect(screen.getByText('سُجّلت منيرة أمًّا لـبدر.')).toBeTruthy();
  });

  it('«هذا الشخص مكرر»: choosing the real person sends the merge', async () => {
    const fetch = vi.fn((url: string) => String(url).includes('/same-as') ? reply({ state: 'applied' }) : reply([{ id: 'me', name: 'بدر', nasab: 'بدر بن علي', title: 'أنت', gender: 'm', alive: true, registered: true, saved: true, family: null, degree: 0 }]));
    vi.stubGlobal('fetch', fetch);
    const done = vi.fn();
    render(<DuplicateSheet node={{ id: 'dup', name: 'بدر' }} onClose={() => undefined} onDone={done} />);
    const hit = await screen.findByText('بدر بن علي', {}, { timeout: 2000 });
    await act(async () => { fireEvent.click(hit.closest('button')!); });
    const post = fetch.mock.calls.find(c => String(c[0]).includes('/same-as'))! as unknown[];
    expect([String(post[0]), body(post)]).toEqual(['/api/persons/dup/same-as', { personId: 'me' }]);
    expect(done).toHaveBeenCalledWith('applied');
  });
});
