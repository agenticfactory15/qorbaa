import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { App } from '../App';

describe('welcome screen', () => {
  it('shows the wordmark, the tagline, the verse and only the working sign-in link (D-027)', () => {
    const { container } = render(<App />);
    expect(screen.getByRole('heading', { name: 'قُربى' })).toBeTruthy();
    expect(screen.getByText('صِل رحمك يصلك ربك')).toBeTruthy();
    expect(screen.getByText('سورة النساء: ١')).toBeTruthy();
    // Links: only the two working ways in. Buttons: only the carousel's own controls (WP8, D-267 F6).
    // #260 REC-01: the three approved entries (prototype #236 U02) keep their intent; sign-in stays.
    // Lead, owner ruling 2026-12-15 (D-295, item 7): one start button to founding in the first screen, before the carousel.
    expect([...container.querySelectorAll('a')].map(c => c.getAttribute('href'))).toEqual(['/sign-in', '/join?intent=app', '/join?intent=app', '/join?intent=tree', '/join?intent=join']);
    const buttons = [...container.querySelectorAll('button')].map(b => b.getAttribute('aria-label'));
    expect(buttons).toEqual(['البطاقة السابقة', 'شجرة عائلتك... وعالم أقاربك', 'اعرف صلتك بكل قريب', 'لست مجرد اسم في شجرة',
      'ألعاب وتحديات تجمع العائلة', 'مجتمع عائلي ينبض بالحياة', 'تواصل بخصوصية واطمئنان', 'البطاقة التالية']);
  });
});
