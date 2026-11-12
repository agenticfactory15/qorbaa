import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { App } from '../App';

describe('welcome screen', () => {
  it('shows the wordmark, the tagline, the verse and only the working sign-in link (D-027)', () => {
    const { container } = render(<App />);
    expect(screen.getByRole('heading', { name: 'قُربى' })).toBeTruthy();
    expect(screen.getByText('صِل رحمك يصلك ربك')).toBeTruthy();
    expect(screen.getByText('سورة النساء: ١')).toBeTruthy();
    const controls = container.querySelectorAll('button, a');
    expect(controls.length).toBe(1);
    expect(controls[0]!.getAttribute('href')).toBe('/sign-in');
  });
});
