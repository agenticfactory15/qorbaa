import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { App } from '../App';

describe('welcome screen', () => {
  it('shows the wordmark, the tagline, the verse and no controls (D-027)', () => {
    const { container } = render(<App />);
    expect(screen.getByRole('heading', { name: 'قُربى' })).toBeTruthy();
    expect(screen.getByText('صِل رحمك يصلك ربك')).toBeTruthy();
    expect(screen.getByText('سورة النساء: ١')).toBeTruthy();
    expect(container.querySelectorAll('button, a').length).toBe(0);
  });
});
