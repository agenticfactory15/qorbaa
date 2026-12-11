// U-8: safe PWA update recovery without clearing session cookies or user localStorage preferences.
const RELOAD_GUARD_KEY = 'qurba_pwa_reloaded';
const GUARD_WINDOW_MS = 10_000;

export function registerPwaUpdateRecovery(opts: { ignoreInitialClaim?: boolean } = {}): () => void {
  let hadController = Boolean(navigator.serviceWorker?.controller);
  const reloadOnce = () => {
    try {
      const prev = Number(sessionStorage.getItem(RELOAD_GUARD_KEY) || '0');
      const now = Date.now();
      if (prev && now - prev < GUARD_WINDOW_MS) return;
      sessionStorage.setItem(RELOAD_GUARD_KEY, String(now));
    } catch {
      /* sessionStorage unavailable: proceed once */
    }
    window.location.reload();
  };

  const onControllerChange = () => {
    if (opts.ignoreInitialClaim && !hadController) {
      hadController = true;
      return;
    }
    hadController = true;
    reloadOnce();
  };

  window.addEventListener('vite:preloadError', reloadOnce);
  navigator.serviceWorker?.addEventListener('controllerchange', onControllerChange);

  return () => {
    window.removeEventListener('vite:preloadError', reloadOnce);
    navigator.serviceWorker?.removeEventListener('controllerchange', onControllerChange);
  };
}

export function initPwaServiceWorker(): void {
  if (!('serviceWorker' in navigator)) return;
  registerPwaUpdateRecovery({ ignoreInitialClaim: true });
  navigator.serviceWorker
    .register('/sw.js')
    .then(reg => {
      const checkUpdate = () => {
        if (document.visibilityState === 'visible') reg.update().catch(() => {});
      };
      document.addEventListener('visibilitychange', checkUpdate);
    })
    .catch(() => {
      /* offline shell is optional */
    });
}
