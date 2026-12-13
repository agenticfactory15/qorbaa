import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AddRelativeSheet } from '../tree/TreeActions';

// ASSUME: Recovery #260 acceptance tests, written by an independent author BEFORE implementation (D-273); the implementer must not edit them.
// Requirements: F3-06 / REC-10 (life status has «لا أعرف», never assumed alive), F3-07 / REC-02 / REC-14 (an explicit parent choice for
// siblings: «من أبي وأمي» / «من أبي فقط» / «من أمي فقط»; the request carries options.shareFather + options.siblingMother), F3-09 (children:
// the other parent is chosen from the recorded spouses or «لا أعرف», never assumed), REC-02 batch (children or siblings only; per-row relation,
// parent and life, all explicit), REC-03 (choosing «أقصد عائلة أخرى» must not dead-end the submit button).
// API / UI shape assumed:
//  - the sheet is <AddRelativeSheet node={{id,name,gender,hasFather,hasMother,spouses}} /> and talks to /api/persons/:id/{add-options,relatives/preview,relatives,relatives/batch,relative-families}
//  - the three life choices are radios labelled «على قيد الحياة», «متوفى، رحمه الله», «لا أعرف» inside a fieldset whose legend is «الحالة»; alive = true | false | null
//  - sibling parent choice: three radios whose labels match SIB; none is checked initially; the submit button stays disabled until one is chosen
//  - mapping: both -> {shareFather:true, siblingMother:'same'}; father only -> {shareFather:true, siblingMother:'unknown'}; mother only -> {shareFather:false, siblingMother:'same'}
//  - batch rows are elements with data-testid="batch-row" (one per row); each has a relation <select> labelled «الصلة» that starts EMPTY (value ''),
//    a name input labelled «الاسم الأول», a «الحالة» fieldset (life), and exactly one other fieldset: the parent choice. The batch toggle button is
//    «إضافة عدة أقارب دفعة واحدة», add-row «أضف صفًا», preview «معاينة الدفعة», confirm «أكّد الدفعة» (current labels).
//  - batch children parent choice: one radio per recorded spouse (label contains the spouse's name) plus «لا أعرف»; the row then carries otherParent:<spouse id> (omitted for «لا أعرف»)
//  - batch sibling parent choice: the same three SIB radios; the row then carries options.shareFather / options.siblingMother as above
const SIB = { both: /من أبي وأمي|من أبيه وأمه|من أبيهما وأمهما/, father: /من أبي فقط|من أبيه فقط/, mother: /من أمي فقط|من أمه فقط/ };
const reply = (body: unknown, status = 200) => Promise.resolve(new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } }));
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

type Call = [string, RequestInit | undefined];
const callsTo = (fetch: ReturnType<typeof vi.fn>, path: string) => (fetch.mock.calls as unknown as Call[]).filter(([u]) => u === path);
const bodyOf = (c: Call) => JSON.parse(String(c[1]!.body));
const create = { outcome: 'will_create', relationText: 'قريب خالد', needsApproval: false, fingerprint: 'fp1' };

function setup(opts: { node?: Record<string, unknown>; addOptions?: Record<string, unknown>; families?: unknown[]; batchRows?: number } = {}) {
  const node = { id: 'k', name: 'خالد', gender: 'm' as const, hasFather: true, hasMother: true, ...(opts.node ?? {}) } as { id: string; name: string; gender: 'm' | 'f'; hasFather?: boolean; hasMother?: boolean; spouses?: { id: string; name: string }[] };
  const addOptions = { father: { id: 'f1', name: 'سعد' }, mother: { id: 'm1', name: 'هيا' }, motherlessChildren: [], otherWivesOfFather: [], hidden: 0,
    allowedRelations: ['son', 'daughter', 'wife', 'brother', 'sister', 'mother', 'father', 'milk_mother'], existingByCategory: {}, ...(opts.addOptions ?? {}) };
  const fetch = vi.fn((url: string) => {
    if (url === `/api/persons/k/add-options`) return reply(addOptions);
    if (url === `/api/persons/k/relatives/preview`) return reply(create);
    if (url === `/api/persons/k/relatives`) return reply({ personId: 'p9', name: 'مازن', alive: null });
    if (url === `/api/persons/k/relative-families`) return reply(opts.families ?? []);
    if (url === `/api/persons/k/relatives/batch`) return reply({ rows: Array.from({ length: opts.batchRows ?? 1 }, (_, i) => ({ ...create, fingerprint: `bfp${i}`, status: 'saved', personId: `p${i}` })) });
    return reply({});
  });
  vi.stubGlobal('fetch', fetch);
  render(<AddRelativeSheet node={node} onClose={() => {}} onAdded={() => {}} />);
  return { fetch };
}
const submitButton = () => document.querySelector('form button[type="submit"]') as HTMLButtonElement;
const life = (label: string) => fireEvent.click(within(screen.getByText('الحالة').closest('fieldset')!).getByLabelText(label));
const type = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });

describe('recovery #260: add one relative', () => {
// Lead, owner ruling 2026-12-13: the life status «لا أعرف» reads «غير محدد»; the same three values are checked.
// Lead, owner ruling 2026-12-13: «(إن كنت تعرفها)» is gone from the family label.
  it('F3-06/REC-10: life status offers three choices including «غير محدد»', async () => {
    setup();
    fireEvent.click(await screen.findByLabelText('ابن'));
    const group = screen.getByText('الحالة').closest('fieldset')!;
    expect(within(group).getAllByRole('radio')).toHaveLength(3);
    for (const l of ['على قيد الحياة', 'متوفى، رحمه الله', 'غير محدد']) expect(within(group).getByLabelText(l)).toBeTruthy();
  });

  it('F3-06/REC-10: nothing is assumed alive: with no life choice the preview is blocked or does not say alive:true', async () => {
    const { fetch } = setup();
    fireEvent.click(await screen.findByLabelText('ابن'));
    type('الاسم الأول', 'مازن');
    const group = screen.getByText('الحالة').closest('fieldset')!;
    expect((within(group).getByLabelText('على قيد الحياة') as HTMLInputElement).checked).toBe(false);
    if (!submitButton().disabled) await act(async () => { fireEvent.click(submitButton()); });
    for (const c of callsTo(fetch, '/api/persons/k/relatives/preview')) expect(bodyOf(c).alive).not.toBe(true);
  });

  it('F3-06: the three choices are sent as true / false / null', async () => {
    const sent: unknown[] = [];
    for (const [label, expected] of [['على قيد الحياة', true], ['متوفى، رحمه الله', false], ['غير محدد', null]] as const) {
      const { fetch } = setup();
      fireEvent.click(await screen.findByLabelText('ابن'));
      type('الاسم الأول', 'مازن');
      life(label);
      await act(async () => { fireEvent.click(submitButton()); });
      const calls = callsTo(fetch, '/api/persons/k/relatives/preview');
      expect(calls, label).toHaveLength(1);
      sent.push(bodyOf(calls[0]!).alive);
      expect(bodyOf(calls[0]!).alive, label).toBe(expected);
      cleanup();
    }
    expect(sent).toEqual([true, false, null]);
  });

  it('F3-07/REC-14: a brother cannot be reviewed before the parent choice is made (three explicit choices, none preselected)', async () => {
    const { fetch } = setup();
    fireEvent.click(await screen.findByLabelText('أخ'));
    type('الاسم الأول', 'ماجد');
    life('غير محدد'); // so that only the parent choice is missing
    for (const re of Object.values(SIB)) {
      const radio = screen.getByLabelText(re) as HTMLInputElement;
      expect(radio.checked).toBe(false);
    }
    expect(submitButton().disabled).toBe(true);
    expect(callsTo(fetch, '/api/persons/k/relatives/preview')).toHaveLength(0);
  });

  it.each([
    ['both', { shareFather: true, siblingMother: 'same' }],
    ['father', { shareFather: true, siblingMother: 'unknown' }],
    ['mother', { shareFather: false, siblingMother: 'same' }],
  ] as const)('F3-07/REC-14: sibling choice «%s» sends explicit shareFather + siblingMother in the preview and the save', async (key, expected) => {
    const { fetch } = setup();
    fireEvent.click(await screen.findByLabelText('أخ'));
    type('الاسم الأول', 'ماجد');
    life('غير محدد');
    fireEvent.click(screen.getByLabelText(SIB[key]));
    expect(submitButton().disabled).toBe(false);
    await act(async () => { fireEvent.click(submitButton()); });
    expect(callsTo(fetch, '/api/persons/k/relatives/preview')).toHaveLength(1);
    expect(bodyOf(callsTo(fetch, '/api/persons/k/relatives/preview')[0]!).options).toMatchObject(expected);
    await act(async () => { fireEvent.click(await screen.findByRole('button', { name: 'أكّد الإضافة' })); });
    expect(bodyOf(callsTo(fetch, '/api/persons/k/relatives')[0]!)).toMatchObject({ confirm: true, fingerprint: 'fp1', options: expected });
  });

  it('REC-03: choosing «أقصد عائلة أخرى» for a wife does not leave the submit button disabled; the user reaches the review', async () => {
    const { fetch } = setup({ families: [{ id: 'fam1', name: 'عائلة المثال', tribe: null, about: null, home: false }] });
    fireEvent.click(await screen.findByLabelText('زوجة'));
    type('الاسم الأول', 'سلمى');
    type('اسم العائلة', 'المثال');
    life('غير محدد');
    await act(async () => { fireEvent.click(submitButton()); });
    fireEvent.click(await screen.findByLabelText('أقصد عائلة أخرى'));
    expect(submitButton().disabled).toBe(false);
    await act(async () => { fireEvent.click(submitButton()); });
    expect(await screen.findByText('راجع الصلة قبل الحفظ')).toBeTruthy();
    const sent = bodyOf(callsTo(fetch, '/api/persons/k/relatives/preview')[0]!);
    expect(sent.options.familyId).toBeUndefined();
  });
});

const rows = () => screen.getAllByTestId('batch-row');
const fieldsets = (row: HTMLElement) => Array.from(row.querySelectorAll('fieldset'));
const lifeSet = (row: HTMLElement) => fieldsets(row).find(f => f.querySelector('legend')?.textContent?.includes('الحالة'))!;
const parentSet = (row: HTMLElement) => fieldsets(row).find(f => !f.querySelector('legend')?.textContent?.includes('الحالة'))!;
const relationSelect = (row: HTMLElement) => within(row).getByLabelText('الصلة') as HTMLSelectElement;
const previewBtn = () => screen.getByRole('button', { name: 'معاينة الدفعة' }) as HTMLButtonElement;

describe('recovery #260: batch add (children or siblings only, explicit per row)', () => {
  const spouses = [{ id: 'w1', name: 'نورة' }, { id: 'w2', name: 'سلمى' }];

  it('REC-02: the relation choices are children and siblings only, and a new row starts with nothing chosen', async () => {
    setup({ node: { spouses } });
    fireEvent.click(await screen.findByRole('button', { name: 'إضافة عدة أقارب دفعة واحدة' }));
    const sel = relationSelect(rows()[0]!);
    expect(sel.value).toBe('');
    const values = Array.from(sel.options).map(o => o.value).filter(Boolean).sort();
    expect(values).toEqual(['brother', 'daughter', 'sister', 'son']);
  });

  it('REC-02/F3-06: the preview stays disabled until relation, parent and life are each chosen in the row', async () => {
    const { fetch } = setup({ node: { spouses } });
    fireEvent.click(await screen.findByRole('button', { name: 'إضافة عدة أقارب دفعة واحدة' }));
    const row = rows()[0]!;
    fireEvent.change(within(row).getByLabelText('الاسم الأول'), { target: { value: 'مازن' } });
    expect(previewBtn().disabled).toBe(true);
    fireEvent.change(relationSelect(row), { target: { value: 'son' } });
    expect(previewBtn().disabled).toBe(true);
    fireEvent.click(within(parentSet(row)).getByLabelText(/نورة/));
    expect(previewBtn().disabled).toBe(true); // life still missing
    fireEvent.click(within(lifeSet(row)).getByLabelText('غير محدد'));
    expect(previewBtn().disabled).toBe(false);
    expect(callsTo(fetch, '/api/persons/k/relatives/batch')).toHaveLength(0);
  });

  it('F3-09: a child row offers only the recorded spouses and «لا أعرف» as the other parent', async () => {
    setup({ node: { spouses } });
    fireEvent.click(await screen.findByRole('button', { name: 'إضافة عدة أقارب دفعة واحدة' }));
    const row = rows()[0]!;
    fireEvent.change(relationSelect(row), { target: { value: 'daughter' } });
    const labels = within(parentSet(row)).getAllByRole('radio').map(r => (r as HTMLInputElement).closest('label')!.textContent!);
    expect(labels).toHaveLength(3);
    expect(labels.some(l => l.includes('نورة'))).toBe(true);
    expect(labels.some(l => l.includes('سلمى'))).toBe(true);
    expect(labels.some(l => l.includes('لا أعرف'))).toBe(true);
  });

  it('REC-02/REC-10: the batch request rows carry explicit relation, name, alive (true/false/null), otherParent and sibling parent choice', async () => {
    const { fetch } = setup({ node: { spouses }, batchRows: 3 });
    fireEvent.click(await screen.findByRole('button', { name: 'إضافة عدة أقارب دفعة واحدة' }));
    const fill = (row: HTMLElement, relation: string, name: string, parent: RegExp, life: string) => {
      fireEvent.change(within(row).getByLabelText('الاسم الأول'), { target: { value: name } });
      fireEvent.change(relationSelect(row), { target: { value: relation } });
      fireEvent.click(within(parentSet(row)).getByLabelText(parent));
      fireEvent.click(within(lifeSet(row)).getByLabelText(life));
    };
    fill(rows()[0]!, 'son', 'مازن', /نورة/, 'على قيد الحياة');
    fireEvent.click(screen.getByRole('button', { name: 'أضف صفًا' }));
    fill(rows()[1]!, 'daughter', 'لمى', /لا أعرف/, 'غير محدد');
    fireEvent.click(screen.getByRole('button', { name: 'أضف صفًا' }));
    fill(rows()[2]!, 'sister', 'هند', SIB.father, 'متوفى، رحمه الله');
    await act(async () => { fireEvent.click(previewBtn()); });
    const sent = bodyOf(callsTo(fetch, '/api/persons/k/relatives/batch')[0]!).rows as Record<string, any>[];
    expect(sent).toHaveLength(3);
    expect(sent[0]).toMatchObject({ relation: 'son', name: { given: 'مازن' }, alive: true, otherParent: 'w1' });
    expect(sent[1]).toMatchObject({ relation: 'daughter', name: { given: 'لمى' }, alive: null });
    expect(sent[1]!.otherParent).toBeUndefined();
    expect(sent[2]).toMatchObject({ relation: 'sister', name: { given: 'هند' }, alive: false, options: { shareFather: true, siblingMother: 'unknown' } });
    // The confirm resends the same explicit choices plus each row's fingerprint.
    await act(async () => { fireEvent.click(await screen.findByRole('button', { name: 'أكّد الدفعة' })); });
    const confirmed = bodyOf(callsTo(fetch, '/api/persons/k/relatives/batch')[1]!);
    expect(confirmed.confirm).toBe(true);
    expect(confirmed.rows[0]).toMatchObject({ otherParent: 'w1', alive: true, fingerprint: 'bfp0' });
    expect(confirmed.rows[2]).toMatchObject({ alive: false, options: { shareFather: true, siblingMother: 'unknown' }, fingerprint: 'bfp2' });
  });
});
