// Lead, owner ruling 2026-12-13: the life status «لا أعرف» reads «غير محدد»; and «(إن كنت تعرفها)» is gone from the family label.
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AddRelativeSheet } from '../tree/TreeActions';

// ASSUME: Recovery #260 acceptance tests (REC-15), written by an independent author BEFORE implementation (D-273); the implementer must not edit them.
// Requirement: when the add-relative preview (or add) answers 409 {error:'relative_match_missing'} for a wife with a typed family name, the user sees a
// message that (i) does not reveal whether the person exists or is protected, (ii) names an actionable next step (more ancestor names, or «أقصد عائلة أخرى»),
// and (iii) leaves the sheet usable (fields editable, the submit button not stuck disabled, a retry sends a second request).
// Shape assumed as in RecoveryAddRelative.test.tsx: <AddRelativeSheet node=... />, wife radio «زوجة», fields «الاسم الأول» and «اسم العائلة (إن كنت تعرفها)»,
// life radio «لا أعرف», the message rendered in role="alert" (or any visible text node).
// AMBIGUOUS (not asserted): exact wording; whether the message is an alert or a note. The test scans all visible text of the sheet for the forbidden claims.
const reply = (body: unknown, status = 200) => Promise.resolve(new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } }));
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

function setup() {
  const node = { id: 'k', name: 'خالد', gender: 'm' as const, hasFather: true, hasMother: true, spouses: [] };
  const addOptions = { father: { id: 'f1', name: 'سعد' }, mother: { id: 'm1', name: 'هيا' }, motherlessChildren: [], otherWivesOfFather: [], hidden: 0,
    allowedRelations: ['son', 'daughter', 'wife', 'brother', 'sister'], existingByCategory: {} };
  const fetch = vi.fn((url: string) => {
    if (url === '/api/persons/k/add-options') return reply(addOptions);
    if (url === '/api/persons/k/relatives/preview' || url === '/api/persons/k/relatives') return reply({ error: 'relative_match_missing' }, 409);
    if (url === '/api/persons/k/relative-families') return reply([]);
    return reply({});
  });
  vi.stubGlobal('fetch', fetch);
  render(<AddRelativeSheet node={node} onClose={() => {}} onAdded={() => {}} />);
  return fetch;
}
const submit = () => document.querySelector('form button[type="submit"]') as HTMLButtonElement;
const type = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
const requests = (f: ReturnType<typeof vi.fn>) => (f.mock.calls as [string][]).filter(([u]) => u === '/api/persons/k/relatives/preview' || u === '/api/persons/k/relatives');

async function trigger() {
  const fetch = setup();
  fireEvent.click(await screen.findByLabelText('زوجة'));
  type('الاسم الأول', 'سلمى');
  type('اسم العائلة', 'المثال');
  fireEvent.click(screen.getByLabelText('غير محدد'));
  await act(async () => { fireEvent.click(submit()); });
  return fetch;
}
const sheetText = () => document.body.textContent ?? '';

describe('recovery #260 REC-15: external match missing', () => {
  it('shows a message after a 409 relative_match_missing', async () => {
    await trigger();
    expect(await screen.findByRole('alert')).toBeTruthy();
  });

  it('(i) the message does not reveal that the person exists or is protected', async () => {
    await trigger();
    await screen.findByRole('alert');
    const t = sheetText();
    expect(t).not.toMatch(/محمي|محميّ|حماية|خصوصية الشخص|موجود(ة)? (لكن|ولكن)|مسجّل(ة)? (لكن|ولكن)|يوجد (شخص|سجل)|هذا الشخص موجود|لا يمكن الكشف|لا نستطيع الكشف/);
    expect(t).not.toMatch(/relative_match_missing/);
  });

  it('(ii) names an actionable next step: more ancestor names, or «أقصد عائلة أخرى»', async () => {
    await trigger();
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toMatch(/أضف|أسماء أبعد|اسم جده|أسماء الأجداد|أقصد عائلة أخرى|أسماء أكثر|مزيد من الأسماء/);
  });

  it('(iii) the sheet stays usable: fields are editable, submit is enabled, and a retry sends a second request', async () => {
    const fetch = await trigger();
    await screen.findByRole('alert');
    const name = screen.getByLabelText('الاسم الأول') as HTMLInputElement;
    const family = screen.getByLabelText('اسم العائلة') as HTMLInputElement;
    expect(name.disabled).toBe(false);
    expect(family.disabled).toBe(false);
    expect(name.value).toBe('سلمى');
    type('اسم العائلة', 'المثال الكبرى');
    expect(submit().disabled).toBe(false);
    await act(async () => { fireEvent.click(submit()); });
    expect(requests(fetch).length).toBeGreaterThanOrEqual(2);
  });
});
