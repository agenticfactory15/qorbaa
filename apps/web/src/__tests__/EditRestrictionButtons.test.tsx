import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { TreeScreen } from '../tree/TreeScreen';
import { EditRestrictions } from '../moderation/EditRestrictions';
import { FamilyChangesSection } from '../tree/FamilyChanges';
import { FamilyHub } from '../tree/FamilyHub';

// Ticket #147 (synthetic names): the server decides what a person card offers (`edit`: full | own | none, and `canImport`);
// the screen only hides what is not offered, with no message and no explanation.
const reply = (body: unknown, status = 200) => Promise.resolve(new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } }));
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });
const node = (id: string, name: string) => ({ id, name, gender: 'm', alive: true, registered: false, saved: false, title: null });
const focus = (id: string, edit: string | undefined, canImport?: boolean) => ({
  me: 'me1', ...(canImport === undefined ? {} : { canImport }),
  person: { ...node(id, id === 'me1' ? 'فهد' : 'ماجد'), registered: id === 'me1', saved: id === 'me1', family: 'الاصطناعي', nasab: [], path: [], counts: { sons: 0, daughters: 0, descendants: 0 }, mother: null, spouses: [], ...(edit ? { edit } : {}) },
  grandfather: null, fatherId: null, fatherGeneration: [], siblings: [], children: [],
});
function show(id: string, edit: string | undefined, canImport?: boolean) {
  vi.stubGlobal('fetch', vi.fn((url: string) => String(url).includes('/tree/focus/') ? reply(focus(id, edit, canImport)) : reply([])));
  Object.defineProperty(window, 'innerWidth', { value: 500, configurable: true }); // the one-person view
  render(<TreeScreen start={id} />);
}
const has = (name: string) => !!screen.queryByRole('button', { name });

describe('ticket #147: buttons follow the server\'s edit level, silently', () => {
  it('full: add, edit and the correction tools are offered', async () => {
    show('p2', 'full');
    await screen.findByRole('button', { name: 'أضف قريبًا' });
    fireEvent.click(screen.getByRole('button', { name: /⋯ المزيد/ }));
    expect(has('عدّل البيانات')).toBe(true);
    expect(has('احذفه من الشجرة')).toBe(true);
    expect(has('هذا الشخص مكرر')).toBe(true);
  });
  it('none: nothing to add, edit, remove or merge, and no explanation', async () => {
    show('p2', 'none');
    await screen.findByRole('heading', { name: /ماجد/ });
    expect(has('أضف قريبًا')).toBe(false);
    fireEvent.click(screen.getByRole('button', { name: /⋯ المزيد/ }));
    for (const n of ['عدّل البيانات', 'احذفه من الشجرة', 'هذا الشخص مكرر']) expect(has(n)).toBe(false);
    expect(document.body.textContent).not.toMatch(/قيّد|تقييد|غير مسموح/);
  });
  it('own: his own facts only, no adding a relative', async () => {
    show('me1', 'own');
    await screen.findByRole('button', { name: 'عدّل بياناتك' });
    expect(has('أضف قريبًا')).toBe(false);
  });
  it('the import entry is hidden when the server says so (D-298: in «عائلتي», the tree has no «⋯» any more)', async () => {
    show('p2', 'full', false);
    await screen.findByRole('button', { name: 'أضف قريبًا' });
    expect(screen.queryByRole('button', { name: 'المزيد من أدوات الشجرة' })).toBeNull();
    vi.stubGlobal('fetch', vi.fn(() => reply({})));
    render(<FamilyHub person={{ id: 'p2', family: 'الاصطناعي', familyId: null }} canImport={false} canSettings={false} onShare={() => undefined} />);
    expect(screen.queryByRole('link', { name: /استيراد ملف شجرة/ })).toBeNull();
    expect(screen.getByRole('link', { name: /اطبع الشجرة/ })).toBeTruthy();
  });
});

describe('ticket #147: moderator section and the objection form', () => {
  it('lists active restrictions with «رفع القيد», and imposes one with a level and a reason', async () => {
    const calls: [string, RequestInit | undefined][] = [];
    vi.stubGlobal('fetch', vi.fn((url: string, init?: RequestInit) => {
      calls.push([String(url), init]);
      if (String(url).endsWith('/moderation/restrictions') && init?.method === 'POST') return reply({ id: 'r2' });
      if (String(url).endsWith('/moderation/restrictions')) return reply({ restrictions: [{ id: 'r1', familyId: 'f', level: 'self', reason: 'سبب', at: '2026-01-01T00:00:00Z', person: { personId: 'p9', name: 'سالم' } }] });
      if (String(url).includes('/lift')) return reply({ ok: true });
      if (String(url).includes('/tree/search')) return reply([{ id: 'p5', name: 'ماجد', registered: true, nasab: 'ماجد بن فهد', family: 'الاصطناعي' }]);
      return reply({});
    }));
    render(<EditRestrictions prefill={{ personId: 'p5', name: 'ماجد' }} />);
    expect(await screen.findByText('بياناته فقط', { selector: 'span' })).toBeTruthy();
    fireEvent.click(screen.getByLabelText('أسرته المباشرة فقط'));
    fireEvent.change(screen.getByLabelText(/السبب/), { target: { value: 'تعديلات مسيئة' } });
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'قيّد' })); });
    const post = calls.find(c => c[1]?.method === 'POST')!;
    expect(JSON.parse(String(post[1]!.body))).toEqual({ accountPersonId: 'p5', level: 'family', reason: 'تعديلات مسيئة' });
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'رفع القيد' })); });
    expect(calls.some(c => c[0].endsWith('/moderation/restrictions/r1/lift'))).toBe(true);
  });
  it('«اعتراض على التعديل»: two choices and a reason, sent as a report on the change', async () => {
    const calls: [string, RequestInit | undefined][] = [];
    const item = { id: 'c1', kind: 'person.facts', label: 'تعديل بيانات شخص', at: '2026-01-01T00:00:00Z', state: 'applied', person: null, actor: null, kinship: null, details: { diff: [], reason: null, revertedAt: null } };
    vi.stubGlobal('fetch', vi.fn((url: string, init?: RequestInit) => { calls.push([String(url), init]); return String(url).includes('/changes/family') ? reply({ familyId: 'f', items: [item], next: null }) : reply({ ok: true }); }));
    render(<FamilyChangesSection familyId="f" />);
    fireEvent.click(await screen.findByRole('button', { name: 'اعتراض على التعديل' }));
    fireEvent.click(screen.getByLabelText('إساءة متعمدة'));
    expect(screen.getByLabelText('المعلومة غير صحيحة')).toBeTruthy();
    fireEvent.change(screen.getByLabelText('اكتب السبب باختصار'), { target: { value: 'تعمّد الخطأ' } });
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'أرسل' })); });
    const post = calls.find(c => c[1]?.method === 'POST')!;
    expect(post[0]).toBe('/api/reports');
    expect(JSON.parse(String(post[1]!.body))).toEqual({ objectType: 'change', objectId: 'c1', reason: 'تعمّد الخطأ', kind: 'abuse' });
  });
});
