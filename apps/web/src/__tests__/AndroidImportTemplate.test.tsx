import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ImportScreen } from '../imports/ImportScreen';

const state = vi.hoisted(() => ({ store: false, save: vi.fn() }));
vi.mock('../platform/buildTarget', async importOriginal => ({
  ...await importOriginal<typeof import('../platform/buildTarget')>(),
  get isStoreBuild() { return state.store; },
}));
vi.mock('@capacitor/core', async importOriginal => {
  const original = await importOriginal<typeof import('@capacitor/core')>();
  return { ...original, Capacitor: { ...original.Capacitor, getPlatform: () => (state.store ? 'android' : 'web') } };
});
vi.mock('../platform/previewApi', () => ({ previewApi: { saveImportTemplate: state.save } }));

beforeEach(() => {
  state.store = false;
  state.save.mockReset();
  vi.stubGlobal('fetch', vi.fn((url: string) => Promise.resolve(new Response(JSON.stringify(
    url === '/api/imports' ? [] : null,
  ), { status: url === '/api/imports' ? 200 : 401 }))));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe('Android-only XLSX template save', () => {
  it('keeps the authenticated download anchor on the website', () => {
    render(<ImportScreen />);
    const link = screen.getByText('نزّل قالب Excel');
    expect(link.tagName).toBe('A');
    expect(link.getAttribute('href')).toBe('/api/imports/template.xlsx');
    expect(link.hasAttribute('download')).toBe(true);
    expect(state.save).not.toHaveBeenCalled();
  });

  it.each([
    ['saved', 'تم حفظ قالب Excel.'],
    ['cancelled', 'أُلغيت عملية الحفظ.'],
    ['session_changed', 'سجّل الدخول مرة أخرى ثم حاول تنزيل القالب.'],
    ['error', 'تعذّر تنزيل القالب. تحقق من الاتصال ثم أعد المحاولة.'],
  ])('uses argument-free SAF bridge on member tap; handles %s', async (status, message) => {
    state.store = true;
    state.save.mockResolvedValue({ status });
    render(<ImportScreen />);
    expect(state.save).not.toHaveBeenCalled();
    const button = screen.getByText('نزّل قالب Excel');
    expect(button.tagName).toBe('BUTTON');
    fireEvent.click(button);
    expect(await screen.findByText(message)).toBeTruthy();
    expect(state.save.mock.calls).toEqual([[]]);
  });
});
