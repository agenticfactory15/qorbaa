import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { CityPicker } from '../locations/CityPicker';

// Owner's note: a long list of cities was hard to use. The field is type-then-pick: from one letter, at most eight
// matches directly under it; tap or Enter picks; the chosen city shows in the field with a clear button.
const reply = (body: unknown) => Promise.resolve(new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } }));
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

const city = (i: number, name: string, region: string | null = null) => ({ id: 1000 + i, country: 'SA', name, region });
const many = Array.from({ length: 12 }, (_, i) => city(i, `مدينة ${i + 1}`, 'منطقة المثال'));

function setup(value: ReturnType<typeof city> | null = null, onClear?: () => void) {
  const fetch = vi.fn((url: string) => {
    if (url.endsWith('/locations/countries')) return reply([{ code: 'SA', name: 'السعودية' }]);
    if (url.includes('/locations/cities')) return reply(many);
    return reply({});
  });
  vi.stubGlobal('fetch', fetch);
  const onSelect = vi.fn();
  render(<CityPicker value={value} onSelect={onSelect} onClear={onClear} />);
  return { fetch, onSelect, search: screen.getByRole('combobox', { name: 'ابحث عن مدينة' }) as HTMLInputElement };
}

describe('city picker: type, then pick', () => {
  it('shows no suggestions before a letter is typed', async () => {
    const { fetch, search } = setup();
    await act(async () => { await new Promise(r => setTimeout(r, 250)); });
    expect(search.getAttribute('aria-expanded')).toBe('false');
    expect(screen.queryByRole('listbox')).toBeNull();
    expect(fetch.mock.calls.some(([url]) => String(url).includes('/locations/cities'))).toBe(false);
  });

  it('typing shows at most eight matches directly under the field, and tapping one selects it', async () => {
    const { search, onSelect } = setup();
    fireEvent.change(search, { target: { value: 'م' } });
    const list = await screen.findByRole('listbox', { name: 'المدن المطابقة' });
    const options = within(list).getAllByRole('option');
    expect(options).toHaveLength(8);
    expect(search.getAttribute('aria-expanded')).toBe('true');
    expect(search.getAttribute('aria-controls')).toBe(list.id);
    expect(list.previousElementSibling?.classList.contains('city-search')).toBe(true); // directly under the field
    fireEvent.click(options[2]!);
    expect(onSelect).toHaveBeenCalledWith(many[2]);
    expect(search.value).toBe('مدينة 3');
    expect(screen.queryByRole('listbox')).toBeNull();
  });

  it('arrow keys move the highlight (aria-activedescendant) and Enter picks it', async () => {
    const { search, onSelect } = setup();
    fireEvent.change(search, { target: { value: 'مدينة' } });
    const list = await screen.findByRole('listbox', { name: 'المدن المطابقة' });
    fireEvent.keyDown(search, { key: 'ArrowDown' });
    fireEvent.keyDown(search, { key: 'ArrowDown' });
    const second = within(list).getAllByRole('option')[1]!;
    expect(search.getAttribute('aria-activedescendant')).toBe(second.id);
    expect(second.getAttribute('aria-selected')).toBe('true');
    fireEvent.keyDown(search, { key: 'Enter' });
    expect(onSelect).toHaveBeenCalledWith(many[1]);
  });

  it('a selected city shows in the field with a clear button that empties the selection', async () => {
    const onClear = vi.fn();
    const { search } = setup(city(5, 'بريدة', 'القصيم'), onClear);
    expect(search.value).toBe('بريدة');
    expect(screen.getByText('المدينة المختارة بريدة، السعودية')).toBeTruthy();
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'إزالة المدينة' })); });
    expect(onClear).toHaveBeenCalledTimes(1);
    expect(search.value).toBe('');
  });
});
