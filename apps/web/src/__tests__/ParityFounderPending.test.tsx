// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AppWizard } from '../family-apps/AppWizard';
import { GROUP, stubServer } from './parityFounderMock';

// P2 defect 4 (prototype PublishPending): publishing accepted but not finished. NOTE FOR THE LEAD: the API has no such state
// today (POST /publish is synchronous and answers 200). This pins the UI contract: HTTP 202 (body {status:'pending'}) from
// POST /api/family-apps/:id/publish means «accepted, not yet published»; GET draft keeps status 'draft' until it finishes.
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe('P2: publish pending', () => {
  it('shows «طلب النشر قيد المعالجة» instead of the celebration or an error, then completes on «تحقق من الحالة»', async () => {
    const server = stubServer({ publish: 'pending' });
    render(<AppWizard groupId={GROUP} />);
    await screen.findByLabelText('اسم التطبيق');
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'انشر التطبيق' })); });
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'تأكيد النشر' })); });

    expect(await screen.findByRole('heading', { name: 'طلب النشر قيد المعالجة' })).toBeTruthy();
    expect(document.body.textContent).toContain('لم يُنشر التطبيق بعد');
    expect(screen.queryByRole('heading', { name: 'مبروك! أصبح لعائلتكم تطبيقها الخاص' })).toBeNull();
    expect(screen.queryByRole('alert')).toBeNull();

    // still not done: checking again keeps the pending screen
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'تحقق من الحالة' })); });
    expect(screen.getByRole('heading', { name: 'طلب النشر قيد المعالجة' })).toBeTruthy();

    // the server finishes: the next check leads to the celebration
    server.finish();
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'تحقق من الحالة' })); });
    expect(await screen.findByRole('heading', { name: 'مبروك! أصبح لعائلتكم تطبيقها الخاص' })).toBeTruthy();
  });
});
