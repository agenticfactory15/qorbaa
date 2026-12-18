import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Root } from '../Root';
import { FamilyMaintenance } from '../moderation/FamilyMaintenance';
import { ReportButton } from '../moderation/Moderation';

// Reports, moderator queue, feedback and data requests, admin step-up (FR-025, FR-095, FR-096, FR-075, FR-090).
const reply = (body: unknown, status = 200) => Promise.resolve(new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } }));
const family = { id: 'family', name: 'الاصطناعية', parentId: 'tribe', tribe: 'قبيلة تجريبية', members: 12, moderator: null };
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe('moderation screens', () => {
  it('report needs a reason and says where it goes', async () => {
    const fetch = vi.fn(() => reply({ ok: true }));
    vi.stubGlobal('fetch', fetch);
    render(<ReportButton type="post" id="p1" />);
    fireEvent.click(screen.getByRole('button', { name: 'إبلاغ' }));
    expect(screen.getByRole('button', { name: 'اكتب السبب أولًا' }).hasAttribute('disabled')).toBe(true);
    fireEvent.change(screen.getByLabelText('سبب الإبلاغ'), { target: { value: 'فيه طعن' } });
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'أبلغ' })); });
    expect(JSON.parse(String((fetch.mock.calls[0] as unknown[])[1] && ((fetch.mock.calls[0] as unknown[])[1] as RequestInit).body))).toEqual({ objectType: 'post', objectId: 'p1', reason: 'فيه طعن' });
    expect(screen.getByRole('status').textContent).toBe('وصل بلاغك إلى مشرف العائلة. شكرًا لك.');
  });

  it('the moderator queue explains the limits of the role', async () => {
    vi.stubGlobal('fetch', vi.fn(() => reply({ reports: [{ id: 'r', objectType: 'post', objectId: 'p', reason: 'طعن', state: 'open', excerpt: 'نص', objectState: 'published', createdAt: '' }], objections: [] })));
    render(<Root path="/moderation" search="" />);
    expect(await screen.findByText(/لا توافق مسبقًا على المنشورات ولا على تعديلات الشجرة/)).toBeTruthy();
    expect(screen.getByRole('button', { name: 'أخفِ' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'أحِل إلى مشرف المنصة' })).toBeTruthy();
  });

  it('«طلب يتعلق ببياناتي» opens the data-rights request', async () => {
    vi.stubGlobal('fetch', vi.fn(() => reply([])));
    render(<Root path="/feedback" search="?kind=data_request" />);
    expect((screen.getByLabelText('طلب يتعلق ببياناتي') as HTMLInputElement).checked).toBe(true);
    expect(screen.getByText(/نسخة من بياناتك أو تصحيحها أو حذفها/)).toBeTruthy();
  });

  it('the admin console asks for the password first', async () => {
    vi.stubGlobal('fetch', vi.fn(() => reply({ error: 'step_up_required' }, 403)));
    render(<Root path="/admin" search="" />);
    expect(await screen.findByText('أكّد كلمة مرورك للمتابعة.')).toBeTruthy();
    expect(screen.getByLabelText('كلمة المرور')).toBeTruthy();
  });
  it('saves a family biography revision and keeps account reset distinct from deleting a tree record', async () => {
    const request = vi.fn((url: string, init?: RequestInit) => {
      if (url.endsWith('/about')) {
        return reply(init?.method === 'PUT' ? { body: 'نبذة تجريبية', revisionId: 'r1' } : { body: '', revisionId: null });
      }
      if (url.includes('/people?q=')) return reply([
        { id: 'p1', name: 'نورة', father: 'عبدالله', gender: 'f', accountId: 'account-old' },
      ]);
      if (url.endsWith('/people/p1') && init?.method === 'GET') {
        return reply({ life: 'alive', birth: null, death: null, can: 'all', names: { given: 'نورة' } });
      }
      return reply({ state: 'account_reset' });
    });
    vi.stubGlobal('fetch', request);
    render(<FamilyMaintenance family={family} onChange={vi.fn()} />);
    fireEvent.click(screen.getByRole('button', { name: 'عدّل نبذة العائلة' }));
    fireEvent.change(await screen.findByLabelText('نبذة العائلة'), { target: { value: 'نبذة تجريبية' } });
    fireEvent.change(screen.getByLabelText('سبب التعديل'), { target: { value: 'إضافة النبذة' } });
    fireEvent.click(screen.getByRole('button', { name: 'احفظ النبذة' }));
    expect(await screen.findByText('حُفظت نبذة العائلة.')).toBeTruthy();
    const bio = request.mock.calls.find(([, init]) => init?.method === 'PUT');
    expect(JSON.parse(String(bio?.[1]?.body))).toEqual({ body: 'نبذة تجريبية', revisionId: null, reason: 'إضافة النبذة' });
    const search = screen.getByText('ابحث عن فرد في العائلة', { selector: 'summary' });
    expect(search.closest('details')?.open).toBe(false);
    fireEvent.click(search);
    expect(search.closest('details')?.open).toBe(true);
    fireEvent.change(screen.getByLabelText('اسم الشخص أو اسمه واسم أبيه'), { target: { value: 'نورة' } });
    fireEvent.click(screen.getByRole('button', { name: 'ابحث في العائلة' }));
    fireEvent.click(await screen.findByRole('button', { name: 'عدّل البيانات' }));
    expect((await screen.findByRole('textbox', { name: 'الاسم الأول' }) as HTMLInputElement).value).toBe('نورة');
    fireEvent.click(screen.getByRole('button', { name: 'إغلاق' }));
    fireEvent.click(screen.getByRole('button', { name: 'ألغِ حساب قُربى' }));
    const confirm = screen.getByRole('button', { name: 'أكّد إلغاء الحساب' }) as HTMLButtonElement;
    expect(confirm.disabled).toBe(true);
    expect(request.mock.calls.some(([, init]) => init?.method === 'POST')).toBe(false);
    fireEvent.change(screen.getByLabelText('السبب'), { target: { value: 'إعادة تسجيل تجريبية' } });
    fireEvent.click(confirm);
    expect(await screen.findByText(/أُلغي الحساب وبقي الشخص في الشجرة/)).toBeTruthy();
    expect(screen.getByText('نورة عبدالله', { exact: false })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'احذف من الشجرة' })).toBeTruthy();
    const reset = request.mock.calls.find(([, init]) => init?.method === 'POST');
    expect(JSON.parse(String(reset?.[1]?.body))).toEqual({
      action: 'reset_account', reason: 'إعادة تسجيل تجريبية', accountId: 'account-old',
    });
  });

  it('marks a person attached to the family who belongs to no family with «بلا عائلة»', async () => {
    vi.stubGlobal('fetch', vi.fn((url: string) => {
      if (url.endsWith('/about')) return reply({ body: '', revisionId: null });
      if (url.includes('/people?q=')) return reply([
        { id: 'p1', name: 'نورة', father: 'عبدالله', gender: 'f', accountId: null },
        { id: 'p2', name: 'ريم', father: 'مازن', gender: 'f', accountId: null, outside: true },
      ]);
      return reply({ state: 'account_reset' });
    }));
    render(<FamilyMaintenance family={family} onChange={vi.fn()} />);
    fireEvent.click(screen.getByText('ابحث عن فرد في العائلة', { selector: 'summary' }));
    fireEvent.change(screen.getByLabelText('اسم الشخص أو اسمه واسم أبيه'), { target: { value: 'ري' } });
    fireEvent.click(screen.getByRole('button', { name: 'ابحث في العائلة' }));
    expect(await screen.findByText('بلا عائلة')).toBeTruthy();
    expect(screen.getAllByText('بلا عائلة')).toHaveLength(1);
    expect(screen.getByText('ريم مازن', { exact: false }).closest('p')?.textContent).toContain('بلا عائلة');
    expect(screen.getByText('نورة عبدالله', { exact: false }).closest('p')?.textContent).not.toContain('بلا عائلة');
    expect(screen.getAllByRole('button', { name: 'احذف من الشجرة' })).toHaveLength(2);
  });

  it('edits the same family and explicitly confirms removing a populated family', async () => {
    const fetch = vi.fn((_url: string, _init?: RequestInit) => reply({ ok: true, removedPeople: 12 }));
    const onChange = vi.fn();
    vi.stubGlobal('fetch', fetch);
    render(<FamilyMaintenance family={family} onChange={onChange} />);
    fireEvent.click(screen.getByRole('button', { name: 'عدّل الاسم أو القبيلة' }));
    fireEvent.change(screen.getByLabelText('اسم العائلة'), { target: { value: 'تجربة جديدة' } });
    fireEvent.click(screen.getByLabelText('تغيير القبيلة'));
    fireEvent.change(screen.getByLabelText('اسم القبيلة'), { target: { value: 'قبيلة أخرى' } });
    fireEvent.change(screen.getByLabelText('السبب'), { target: { value: 'تصحيح الاسم والقبيلة' } });
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'احفظ بيانات العائلة' })); });
    expect(fetch.mock.calls[0]?.[0]).toBe('/api/admin/families/family');
    expect(JSON.parse(String(fetch.mock.calls[0]?.[1]?.body))).toMatchObject({ name: 'تجربة جديدة', tribe: 'قبيلة أخرى', expectedName: family.name, expectedParentId: family.parentId });
    fireEvent.click(screen.getByRole('button', { name: 'احذف العائلة' }));
    const confirm = screen.getByRole('button', { name: 'أكّد حذف العائلة' });
    fireEvent.change(screen.getByLabelText('السبب'), { target: { value: 'بيانات استيراد تجريبية' } });
    expect(confirm.hasAttribute('disabled')).toBe(true);
    fireEvent.change(screen.getByLabelText(/لتأكيد الحذف/), { target: { value: family.name } });
    await act(async () => { fireEvent.click(confirm); });
    expect(fetch.mock.calls[1]?.[0]).toBe('/api/admin/families/family/delete');
    expect(JSON.parse(String(fetch.mock.calls[1]?.[1]?.body))).toMatchObject({ confirmName: family.name });
    expect(onChange).toHaveBeenCalledTimes(2);
  });

});
