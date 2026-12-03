import { describe, expect, it, vi } from 'vitest';
import { redactCapture, route } from '../frame/analytics';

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


describe('analytics outbound capture privacy', () => {
  const placeholder = 'test-only-route-marker';

  it('uses fixed labels for public links and drops unexpected paths, queries and fragments', () => {
    expect(route('/c/' + placeholder + '?sample=' + placeholder)).toBe('/c/:token');
    expect(route('/g/' + placeholder + '#' + placeholder)).toBe('/g/:token');
    expect(route('/reset/test%20only#' + placeholder)).toBe('/reset/:token');
    expect(route('/family/' + placeholder + '/booklet')).toBe('/family/:id/booklet');
    expect(route('/games/matrix/play?mode=tutorial')).toBe('/games/matrix/play');
    expect(route('/games/' + placeholder + '/play')).toBe('/other');
    expect(route('/not-a-known-route/' + placeholder)).toBe('/other');
    expect(route('HTTPS://site.example.invalid/feed?demo=1#fragment')).toBe('/feed');
  });

  it('removes referrer, campaign and profile context from a synthetic outbound payload', () => {
    const source = 'https://test.example.invalid';
    const event = {
      uuid: 'test-event-id',
      event: '$pageview',
      properties: {
        distinct_id: 'test-analytics-id',
        route: '/c/' + placeholder,
        $current_url: source + '/c/' + placeholder + '?ref=' + placeholder + '#mark',
        $pathname: '/g/' + placeholder,
        $session_entry_url: source + '/g/' + placeholder,
        $initial_current_url: source + '/c/' + placeholder,
        $referrer: source + '/c/' + placeholder,
        $initial_referring_domain: 'test.example.invalid',
        $host: 'test.example.invalid',
        $gclid: placeholder,
        utm_source: placeholder,
        $initial_gclid: placeholder,
        $search_keyword: placeholder,
        $set: { $initial_current_url: source + '/c/' + placeholder },
        $set_once: { $initial_referrer: source + '/g/' + placeholder },
        count: 2,
      },
      $set: { $initial_current_url: source + '/c/' + placeholder },
      $set_once: { $initial_referrer: source + '/g/' + placeholder },
    };

    expect(redactCapture(event)).toEqual({
      uuid: 'test-event-id',
      event: '$pageview',
      properties: {
        distinct_id: 'test-analytics-id',
        route: '/c/:token',
        $current_url: '/c/:token',
        $pathname: '/g/:token',
        count: 2,
      },
    });
    expect(redactCapture(null)).toBeNull();
  });
});


it('applies outbound filtering through the configured SDK hook, with no real provider', async () => {
  const init = vi.fn();
  const capture = vi.fn();
  vi.doMock('posthog-js', () => ({ default: { init, capture } }));
  vi.resetModules();
  vi.stubEnv('VITE_POSTHOG_KEY', 'test-only-configured-marker');
  vi.stubEnv('MODE', 'production');
  vi.stubGlobal('window', {});
  vi.stubGlobal('location', { origin: 'https://test.example.invalid' });
  try {
    const { pageview } = await import('../frame/analytics');
    pageview('/g/test-only-opaque-marker');
    await vi.waitFor(() => expect(capture).toHaveBeenCalledWith('$pageview', {
      route: '/g/:token',
      $current_url: '/g/:token',
    }));
    expect(init).toHaveBeenCalledOnce();
    const config = init.mock.calls[0]![1];
    expect(config).toMatchObject({
      autocapture: false,
      disable_session_recording: true,
      save_referrer: false,
      store_google: false,
    });
    const payload = config.before_send({
      event: '$identify',
      properties: { $referrer: 'https://test.example.invalid/g/test-only-opaque-marker', distinct_id: 'test-analytics-id' },
    });
    expect(payload.properties).toEqual({ distinct_id: 'test-analytics-id' });
  } finally {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
    vi.doUnmock('posthog-js');
    vi.resetModules();
  }
});
