import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Root } from '../Root';

// Owner report 2026-12-12: on sign-up, the tribe field lost focus after every letter, so each letter needed a new tap.
// The step title moved focus to itself on every render. Typing must keep the focus in the field.
const reply = (body: unknown, status = 200) => Promise.resolve(new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } }));
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe('tribe field keeps focus while typing', () => {
  it('stays focused across several letters', async () => {
    vi.stubGlobal('fetch', vi.fn((url: string) => url.includes('join/families') ? reply([]) : url.includes('join/tribes') ? reply([]) : reply({ google: false, password: true, mail: false })));
    render(<Root path="/join" search="" />);
    fireEvent.change(screen.getByLabelText(/^اسم العائلة/), { target: { value: 'الدخيل' } });
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'التالي' })); });
    fireEvent.click(await screen.findByRole('button', { name: /إنشاء عائلة جديدة/ }));
    const field = screen.getByLabelText('اسم القبيلة') as HTMLInputElement;
    field.focus();
    for (const v of ['ب', 'بن', 'بني']) {
      await act(async () => { fireEvent.change(field, { target: { value: v } }); });
      expect(document.activeElement).toBe(field);
    }
    expect(field.value).toBe('بني');
  });
});
