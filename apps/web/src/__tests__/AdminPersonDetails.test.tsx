import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { FamilyMaintenance } from '../moderation/FamilyMaintenance';
import type { AdminFamily, AdminFamilyApp } from '../moderation/api';

// D-307: the platform admin's families page shows four-part names that open a person's details, and the family app.
const reply = (body: unknown, status = 200) => Promise.resolve(new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } }));
const base: AdminFamily = { id: 'family', name: 'الاصطناعي', parentId: null, tribe: null, members: 12, moderator: 'فهد',
  moderators: [{ personId: 'fahd', name: 'فهد', fullName: 'فهد عبدالله إبراهيم الاصطناعي' }] };
const details = (over: Record<string, unknown> = {}) => ({
  id: 'salman', fullName: 'سلمان خالد سعد الاصطناعي', lineage: ['سلمان', 'خالد', 'سعد', 'إبراهيم'], familyName: 'الاصطناعي',
  gender: 'm', life: 'alive', birth: { calendar: 'greg', year: 1990 }, death: null, kunya: null, nickname: null, city: 'الرياض',
  phone: '+12025550123', account: { id: 'acc-salman', status: 'active', since: '2026-01-05T10:00:00.000Z' }, moderator: false, platformAdmin: false,
  ...over,
});
const body = (init?: RequestInit) => JSON.parse(String(init?.body));
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe('D-307 admin families page', () => {
  it('a search result shows the four-part name; tapping it opens the details and suspends the account only with a reason', async () => {
    let suspended = false;
    const fetch = vi.fn((url: string, init?: RequestInit) => {
      if (url.includes('/people?q=')) return reply([{ id: 'salman', name: 'سلمان', father: 'خالد', gender: 'm', accountId: 'acc-salman', fullName: 'سلمان خالد سعد الاصطناعي' }]);
      if (url.endsWith('/people/salman/details')) return reply(details(suspended ? { account: { id: 'acc-salman', status: 'suspended', since: '2026-01-05T10:00:00.000Z' } } : {}));
      if (url === '/api/admin/suspend') { suspended = body(init).suspend; return reply({ status: suspended ? 'suspended' : 'active' }); }
      return reply({});
    });
    vi.stubGlobal('fetch', fetch);
    const onChange = vi.fn();
    render(<FamilyMaintenance family={base} onChange={onChange} />);
    fireEvent.click(screen.getByText('ابحث عن فرد في العائلة', { selector: 'summary' }));
    fireEvent.change(screen.getByLabelText('اسم الشخص أو اسمه واسم أبيه'), { target: { value: 'سلمان' } });
    fireEvent.click(screen.getByRole('button', { name: 'ابحث في العائلة' }));
    fireEvent.click(await screen.findByRole('button', { name: 'تفاصيل سلمان خالد سعد الاصطناعي' }));
    const panel = await screen.findByRole('region', { name: 'تفاصيل الشخص' });
    expect(await screen.findByText('سلمان بن خالد بن سعد بن إبراهيم · الاصطناعي')).toBeTruthy();
    expect(panel.textContent).toContain('مولد ١٩٩٠م');
    expect(panel.textContent).toContain('الرياض');
    expect(panel.textContent).toContain('نشط');
    // Never news, messages, privacy settings or money.
    expect(panel.textContent).not.toMatch(/الأخبار|الرسائل|الخصوصية|الصندوق|تبرع/);
    expect(fetch.mock.calls.some(([u]) => String(u) === '/api/admin/families/family/people/salman/details')).toBe(true);

    fireEvent.click(screen.getByRole('button', { name: 'أوقف الحساب' }));
    const confirm = screen.getByRole('button', { name: 'أكّد إيقاف الحساب' });
    expect(confirm.hasAttribute('disabled')).toBe(true);
    fireEvent.change(screen.getAllByLabelText('السبب').at(-1)!, { target: { value: 'مخالفة تجريبية' } });
    await act(async () => { fireEvent.click(confirm); });
    const call = fetch.mock.calls.find(([u]) => u === '/api/admin/suspend');
    expect(body(call?.[1])).toEqual({ personId: 'salman', suspend: true, reason: 'مخالفة تجريبية' });
    expect(onChange).toHaveBeenCalledWith('أُوقف الحساب.');
    expect(await screen.findByRole('button', { name: 'أعِد الحساب' })).toBeTruthy();
  });

  it('a moderator\'s four-part name opens his details; a platform admin\'s account cannot be suspended or reset from here', async () => {
    vi.stubGlobal('fetch', vi.fn((url: string) => {
      if (url.endsWith('/people/fahd/details')) return reply(details({ id: 'fahd', fullName: 'فهد عبدالله إبراهيم الاصطناعي', lineage: ['فهد', 'عبدالله', 'إبراهيم'], moderator: true, platformAdmin: true }));
      return reply({});
    }));
    render(<FamilyMaintenance family={base} onChange={vi.fn()} />);
    fireEvent.click(screen.getByRole('button', { name: 'تفاصيل فهد عبدالله إبراهيم الاصطناعي' }));
    const panel = await screen.findByRole('region', { name: 'تفاصيل الشخص' });
    expect(await screen.findByText(/من مشرفي هذه العائلة · مشرف المنصة/)).toBeTruthy();
    expect(panel.textContent).toContain('فهد بن عبدالله بن إبراهيم');
    expect(screen.queryByRole('button', { name: 'أوقف الحساب' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'أعِد الحساب' })).toBeNull();
    expect(screen.queryAllByRole('button', { name: 'ألغِ حساب قُربى' })).toHaveLength(0);
    expect(screen.getAllByRole('button', { name: 'أنهِ إشرافه' }).length).toBe(2);
  });

  it('the family app section: hidden while the feature is off, a wizard link when there is none, and suspend or resume with a reason', async () => {
    const fetch = vi.fn((_url: string, init?: RequestInit) => reply({ id: 'app1', status: body(init).status ?? 'draft', entitlementState: 'trial' }));
    vi.stubGlobal('fetch', fetch);
    const { rerender } = render(<FamilyMaintenance family={{ ...base, app: null, appsEnabled: false }} onChange={vi.fn()} />);
    expect(screen.queryByText('تطبيق العائلة')).toBeNull();

    rerender(<FamilyMaintenance family={{ ...base, app: null, appsEnabled: true }} onChange={vi.fn()} />);
    expect(screen.getByRole('link', { name: 'أنشئ تطبيق العائلة' }).getAttribute('href')).toBe('/family-app/wizard?groupId=family');

    const app: AdminFamilyApp = { id: 'app1', address: 'alistinai', status: 'published', entitlement: 'active', published: true, unpublishedChanges: true, installed: false };
    const onChange = vi.fn();
    rerender(<FamilyMaintenance family={{ ...base, app, appsEnabled: true }} onChange={onChange} />);
    expect(screen.getByRole('link', { name: 'افتح لوحة التطبيق' }).getAttribute('href')).toBe('/family-app/console?groupId=family');
    expect(screen.getByText(/منشور · الاشتراك: مفعّل · فيه تعديلات لم تُنشر/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'أوقف التطبيق' }));
    const confirm = screen.getByRole('button', { name: 'أكّد إيقاف التطبيق' });
    expect(confirm.hasAttribute('disabled')).toBe(true);
    fireEvent.change(screen.getByLabelText('السبب'), { target: { value: 'طلب العائلة' } });
    await act(async () => { fireEvent.click(confirm); });
    expect(fetch.mock.calls[0]?.[0]).toBe('/api/admin/family-apps/app1/entitlement');
    expect(fetch.mock.calls[0]?.[1]?.method).toBe('PUT');
    expect(body(fetch.mock.calls[0]?.[1])).toEqual({ status: 'suspended', reason: 'طلب العائلة' });
    expect(onChange).toHaveBeenCalledWith('أُوقف تطبيق العائلة.');

    // An app that was never published resumes as a draft, not as published.
    rerender(<FamilyMaintenance family={{ ...base, app: { ...app, status: 'suspended', published: false }, appsEnabled: true }} onChange={onChange} />);
    fireEvent.click(screen.getByRole('button', { name: 'أعِد تشغيل التطبيق' }));
    expect(screen.getByText('يعود التطبيق مسودة، لأنه لم يُنشر من قبل.')).toBeTruthy();
    fireEvent.change(screen.getByLabelText('السبب'), { target: { value: 'انتهت المراجعة' } });
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'أكّد إعادة التشغيل' })); });
    expect(body(fetch.mock.calls[1]?.[1])).toEqual({ status: 'draft', reason: 'انتهت المراجعة' });

    fireEvent.click(screen.getByRole('button', { name: 'غيّر حالة الاشتراك' }));
    expect(screen.getByRole('button', { name: 'احفظ حالة الاشتراك' }).hasAttribute('disabled')).toBe(true);
    fireEvent.change(screen.getByLabelText('حالة الاشتراك'), { target: { value: 'grace' } });
    fireEvent.change(screen.getByLabelText('السبب'), { target: { value: 'تأخر السداد' } });
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'احفظ حالة الاشتراك' })); });
    expect(body(fetch.mock.calls[2]?.[1])).toEqual({ entitlementState: 'grace', reason: 'تأخر السداد' });
  });
});
