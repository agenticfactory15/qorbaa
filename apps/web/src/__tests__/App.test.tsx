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
    expect([...container.querySelectorAll('a')].map(c => c.getAttribute('href'))).toEqual(['/join', '/sign-in']);
    const buttons = [...container.querySelectorAll('button')].map(b => b.getAttribute('aria-label'));
    expect(buttons.filter(n => n !== 'البطاقة السابقة' && n !== 'البطاقة التالية' && !container.querySelector(`[role="tab"][aria-label="${n}"]`))).toEqual([]);
    expect(buttons).toHaveLength(8);
  });
});
