import { describe, expect, it } from 'vitest';
import { route } from '../frame/analytics';

// D-098: addresses sent to analytics never carry a token or an id.
describe('analytics route', () => {
  it('replaces tokens, ids and query strings', () => {
    expect(route('/i/AbCdEf0123456789_-AbCdEf0123456789_-AbCdEf0')).toBe('/i/:token');
    expect(route('/join/abc_DEF-123')).toBe('/join/:token');
    expect(route('/reset/xyz')).toBe('/reset/:token');
    expect(route('/verify-email/xyz')).toBe('/verify-email/:token');
    expect(route('/tree/0f8fad5b-d9cb-469f-a165-70867728950e')).toBe('/tree/:id');
    expect(route('/import/0f8fad5b-d9cb-469f-a165-70867728950e?x=1')).toBe('/import/:id');
    expect(route('/feed')).toBe('/feed');
    expect(route('/f/ExampleFamily')).toBe('/f/:family');
  });
});
