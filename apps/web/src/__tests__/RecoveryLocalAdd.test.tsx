// Lead, owner ruling 2026-12-13: the life status «لا أعرف» reads «غير محدد»; and «(إن كنت تعرفها)» is gone from the family label.
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AddRelativeSheet } from '../tree/TreeActions';

// Recovery #260 REC-15, owner decision 2026-12-12 («نعم، أتحها»): after the server refuses to link a relative to another family's tree
// (relative_match_missing, same answer for absent or protected), the sheet offers to add her locally WITHOUT the family name, says a duplicate
// may result, and the request it sends carries no family name and no familyId. Written before the implementation; the refusal stays
// non-revealing (RecoveryExternalMatch.test.tsx).
const reply = (body: unknown, status = 200) => Promise.resolve(new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } }));
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

type Body = { name: { family?: string }; options: { familyId?: string; match?: string } };
function setup() {
  const node = { id: 'k', name: 'خالد', gender: 'm' as const, hasFather: true, hasMother: true, spouses: [] };
  const addOptions = { father: { id: 'f1', name: 'سعد' }, mother: { id: 'm1', name: 'هيا' }, motherlessChildren: [], otherWivesOfFather: [], hidden: 0,
    allowedRelations: ['son', 'daughter', 'wife', 'brother', 'sister'], existingByCategory: {} };
  const bodies: Body[] = [];
  const fetch = vi.fn((url: string, init?: RequestInit) => {
    if (url === '/api/persons/k/add-options') return reply(addOptions);
    if (url === '/api/persons/k/relative-families') return reply([]);
    if (url === '/api/persons/k/relatives/preview') {
      const body = JSON.parse(String(init?.body)) as Body;
      bodies.push(body);
      return body.name.family || body.options.familyId
        ? reply({ error: 'relative_match_missing' }, 409)
        : reply({ outcome: 'create', fingerprint: 'fp', effects: [] });
    }
    return reply({});
  });
  vi.stubGlobal('fetch', fetch);
  render(<AddRelativeSheet node={node} onClose={() => {}} onAdded={() => {}} />);
  return bodies;
}
const type = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });

async function refuse() {
  const bodies = setup();
  fireEvent.click(await screen.findByLabelText('زوجة'));
  type('الاسم الأول', 'سلمى');
  type('اسم العائلة', 'المثال');
  fireEvent.click(screen.getByLabelText('غير محدد'));
  await act(async () => { fireEvent.click(document.querySelector('form button[type="submit"]') as HTMLButtonElement); });
  await screen.findByRole('alert');
  return bodies;
}

describe('recovery #260 REC-15: local add without the family name', () => {
  it('offers a local add after the refusal and warns a duplicate may result', async () => {
    await refuse();
    expect(screen.getByRole('button', { name: /دون اسم العائلة/ })).toBeTruthy();
    expect(document.body.textContent).toMatch(/مكرر|نسخة ثانية|نسختان/);
  });

  it('the local add sends no family name and no familyId, and reaches the review step', async () => {
    const bodies = await refuse();
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: /دون اسم العائلة/ })); });
    const last = bodies[bodies.length - 1]!;
    expect(bodies.length).toBe(2);
    expect(last.name.family).toBeUndefined();
    expect(last.options.familyId).toBeUndefined();
    expect(last.options.match).toBe('new');
    expect(screen.queryByRole('button', { name: /دون اسم العائلة/ })).toBeNull();
  });

  it('is not offered when no family name was typed', async () => {
    setup();
    fireEvent.click(await screen.findByLabelText('زوجة'));
    type('الاسم الأول', 'سلمى');
    fireEvent.click(screen.getByLabelText('غير محدد'));
    await act(async () => { fireEvent.click(document.querySelector('form button[type="submit"]') as HTMLButtonElement); });
    expect(screen.queryByRole('button', { name: /دون اسم العائلة/ })).toBeNull();
  });
});
