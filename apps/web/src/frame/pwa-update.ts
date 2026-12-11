// U-8: safe PWA update recovery without clearing session cookies or user localStorage preferences.
const RELOAD_GUARD_KEY = 'qurba_pwa_reloaded';

export function registerPwaUpdateRecovery(): () => void {
  const reloadOnce = () => {
    try {
      if (sessionStorage.getItem(RELOAD_GUARD_KEY)) return;
      sessionStorage.setItem(RELOAD_GUARD_KEY, '1');
    } catch {
      /* sessionStorage unavailable: proceed once */
    }
    window.location.reload();
  };

  window.addEventListener('vite:preloadError', reloadOnce);
  navigator.serviceWorker?.addEventListener('controllerchange', reloadOnce);

  return () => {
    window.removeEventListener('vite:preloadError', reloadOnce);
    navigator.serviceWorker?.removeEventListener('controllerchange', reloadOnce);
  };
}

export function initPwaServiceWorker(): void {
  if (!('serviceWorker' in navigator)) return;
  registerPwaUpdateRecovery();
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
