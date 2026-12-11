import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Root } from '../Root';

/*
 * Phase 2 D-273 Independent Acceptance Tests (Web)
 * Covers:
 *  1. ImportScreen U-1 Rollback Preview UI (/rollback/preview -> summary -> /rollback { confirm: true, fingerprint })
 *  2. U-8 PWA Update & Cache Policy (sw.js cache bump + text/html guard + /api/ network-only, and pwa-update.ts)
 */

const reply = (body: unknown, status = 200) =>
  Promise.resolve(new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } }));

const BATCH_ID = '11111111-1111-1111-1111-111111111111';

const committedBatch = {
  id: BATCH_ID,
  state: 'committed',
  fileName: 'family.ged',
  version: '5.5.1',
  encoding: 'utf-8',
  needsConfirmation: false,
  encodingConfirmed: false,
  sample: [],
  counts: {
    individuals: 7,
    families: 2,
    men: 3,
    women: 4,
    unknownSex: 0,
    alive: 7,
    deceased: 0,
    parentLinks: 6,
    maternalLinks: 1,
    spouseLinks: 1,
    generations: 3,
  },
  notImported: {},
  issues: [],
  blocking: false,
  inFileDuplicates: [],
  candidates: [],
  people: [],
  anchorXref: '@I1@',
  anchorPersonId: 'fahd',
  result: { persons: 6, relations: 7, pendingLinks: 1, skipped: 0, matched: 2, created: 3, linked: 3, deferred: 0 },
};

const shareStub = {
  suggestedSlug: 'almasri',
  invite: { slug: 'almasri', link: 'https://qorbaa.com/f/almasri', text: 'شجرة العائلة' },
  canEdit: false,
  about: null,
  publishedAbout: false,
  aboutUpToDate: true,
};

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('R1 Phase 2 Owner Decisions — Web (D-273)', () => {
  describe('1. ImportScreen U-1 Rollback Preview UI', () => {
    it('calls POST /api/imports/:id/rollback/preview first, shows truthful summary, and confirms with fingerprint', async () => {
      const previewPayload = {
        fingerprint: 'fp-u1-preview-987',
        removed: 4,
        kept: 2,
        keptPeople: [
          { personId: 'p-saud', reason: 'member' },
          { personId: 'p-majed', reason: 'father_of_member' },
        ],
        transfers: 1,
        redundantRemoved: 1,
        ambiguous: [{ linkId: 'lnk-1', xref: '@I6@', name: 'نورة' }],
        laterEdits: { count: 0, links: 0, data: 0 },
      };

      const calls: Array<{ url: string; method: string; body: unknown }> = [];
      const fetchMock = vi.fn((url: string, init?: RequestInit) => {
        const u = String(url);
        const method = init?.method ?? 'GET';
        const parsedBody = init?.body ? JSON.parse(String(init.body)) : undefined;
        calls.push({ url: u, method, body: parsedBody });

        if (u.includes('/api/tree/focus/me')) return reply({ me: 'fahd' });
        if (u.includes('/api/family/share')) return reply(shareStub);
        if (u.includes('/people?q=')) return reply([]);
        if (u.endsWith(`/api/imports/${BATCH_ID}/rollback/preview`)) return reply(previewPayload);
        if (u.endsWith(`/api/imports/${BATCH_ID}/rollback`)) {
          return reply({
            ...committedBatch,
            state: 'rolled_back',
            rollback: {
              removed: 4,
              kept: 2,
              keptPeople: previewPayload.keptPeople,
            },
          });
        }
        return reply(committedBatch);
      });
      vi.stubGlobal('fetch', fetchMock);

      render(<Root path={`/import/${BATCH_ID}`} search="" />);

      const undoBtn = await screen.findByRole('button', { name: 'تراجع عن هذا الاستيراد' });
      await act(async () => {
        fireEvent.click(undoBtn);
      });

      await waitFor(() => {
        expect(calls.some(c => c.url.endsWith(`/api/imports/${BATCH_ID}/rollback/preview`))).toBe(true);
      });

      // Must NOT call /rollback directly before user confirms the preview
      expect(calls.some(c => c.url.endsWith(`/api/imports/${BATCH_ID}/rollback`))).toBe(false);

      // Truthful preview summary must reflect removed, kept, transfers, and ambiguous items
      const previewRegion = (await screen.findByRole('alert')).textContent ?? document.body.textContent ?? '';
      expect(previewRegion).toMatch(/(4|٤)/);
      expect(previewRegion).toMatch(/(2|٢)/);
      expect(previewRegion).toMatch(/(1|١|نورة)/);

      const confirmBtn = screen.getByRole('button', { name: /تراجع رغم ذلك|تأكيد التراجع|نفّذ التراجع/ });
      await act(async () => {
        fireEvent.click(confirmBtn);
      });

      await waitFor(() => {
        const rbCall = calls.find(c => c.url.endsWith(`/api/imports/${BATCH_ID}/rollback`));
        expect(rbCall).toBeDefined();
        expect(rbCall!.body).toEqual({ confirm: true, fingerprint: 'fp-u1-preview-987' });
      });
    });
  });

  describe('2. U-8 PWA Update & Cache Policy', () => {
    it('verifies sw.js bumped CACHE from qurba-shell-v2, skips caching text/html under /assets/, and keeps /api/ network-only', () => {
      const swPath = resolve(__dirname, '../../public/sw.js');
      const sw = readFileSync(swPath, 'utf8');

      // CACHE must be bumped past qurba-shell-v2 (e.g., qurba-shell-v3 or newer)
      expect(sw).not.toMatch(/const\s+CACHE\s*=\s*['"]qurba-shell-v2['"]/);
      expect(sw).toMatch(/const\s+CACHE\s*=\s*['"]qurba-shell-v([3-9]|\d{2,})['"]/);

      // /assets/ cache handler must inspect content-type and skip text/html
      const assetsBlockMatch = sw.match(/url\.pathname\.startsWith\(['"]\/assets\/['"]\)[\s\S]*?return;/);
      expect(assetsBlockMatch).not.toBeNull();
      const assetsBlock = assetsBlockMatch![0];
      expect(assetsBlock).toMatch(/content-type/i);
      expect(assetsBlock).toMatch(/text\/html/i);

      // /api/ stays network-only (early return without caching)
      expect(sw).toMatch(/if\s*\(\s*url\.pathname\.startsWith\(['"]\/api\/['"]\)\s*\)\s*return;/);
    });

    it('registerPwaUpdateRecovery reloads once per guard window on vite:preloadError and controllerchange without clearing cookies or user localStorage', async () => {
      localStorage.clear();
      sessionStorage.clear();
      localStorage.setItem('qurba_user_pref', 'preserve-me');
      document.cookie = 'qurba_test_cookie=keep';

      const reloadMock = vi.fn();
      const originalLocation = window.location;
      Object.defineProperty(window, 'location', {
        configurable: true,
        value: { ...originalLocation, reload: reloadMock },
      });

      const swListeners = new Map<string, Set<EventListener>>();
      const mockServiceWorker = {
        addEventListener: vi.fn((type: string, fn: EventListener) => {
          if (!swListeners.has(type)) swListeners.set(type, new Set());
          swListeners.get(type)!.add(fn);
        }),
        removeEventListener: vi.fn((type: string, fn: EventListener) => {
          swListeners.get(type)?.delete(fn);
        }),
        dispatchEvent: (ev: Event) => {
          for (const fn of swListeners.get(ev.type) ?? []) fn(ev);
          return true;
        },
      };
      Object.defineProperty(navigator, 'serviceWorker', {
        configurable: true,
        value: mockServiceWorker,
      });

      try {
        const pwaUpdatePath = '../frame/pwa-update';
        const mod = await import(/* @vite-ignore */ pwaUpdatePath);
        expect(typeof mod.registerPwaUpdateRecovery).toBe('function');

        const cleanupFn = mod.registerPwaUpdateRecovery();

        // 1) vite:preloadError triggers reload at most once in the sessionStorage guard window
        window.dispatchEvent(new Event('vite:preloadError'));
        window.dispatchEvent(new Event('vite:preloadError'));
        expect(reloadMock).toHaveBeenCalledTimes(1);
        expect(sessionStorage.length).toBeGreaterThan(0);
        expect(localStorage.getItem('qurba_user_pref')).toBe('preserve-me');
        expect(document.cookie).toContain('qurba_test_cookie=keep');

        // 2) Fresh guard window: SW controllerchange triggers reload at most once
        sessionStorage.clear();
        reloadMock.mockClear();
        mockServiceWorker.dispatchEvent(new Event('controllerchange'));
        mockServiceWorker.dispatchEvent(new Event('controllerchange'));
        expect(reloadMock).toHaveBeenCalledTimes(1);
        expect(sessionStorage.length).toBeGreaterThan(0);
        expect(localStorage.getItem('qurba_user_pref')).toBe('preserve-me');
        expect(document.cookie).toContain('qurba_test_cookie=keep');

        if (typeof cleanupFn === 'function') cleanupFn();

        // 3) ignoreInitialClaim ignores initial null->SW claim without consuming the update reload guard,
        // and subsequent controllerchange triggers reload once after prior guard window expires
        sessionStorage.clear();
        reloadMock.mockClear();
        const cleanupInit = mod.registerPwaUpdateRecovery({ ignoreInitialClaim: true });
        mockServiceWorker.dispatchEvent(new Event('controllerchange'));
        expect(reloadMock).toHaveBeenCalledTimes(0);
        mockServiceWorker.dispatchEvent(new Event('controllerchange'));
        expect(reloadMock).toHaveBeenCalledTimes(1);
        cleanupInit();
      } finally {
        Object.defineProperty(window, 'location', {
          configurable: true,
          value: originalLocation,
        });
      }
    });
  });
});
