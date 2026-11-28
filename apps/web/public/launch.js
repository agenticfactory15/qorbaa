// Runs before the first paint (loaded from index.html; no inline scripts because of the CSP).
// The launch screen shows only when the installed app opens cold: standalone display, first page of this session.
// Every later page of the session opens straight away (pages change with a view transition instead).
(function () {
  try {
    var standalone = (window.matchMedia && matchMedia('(display-mode: standalone)').matches) || navigator.standalone === true;
    if (!standalone || sessionStorage.getItem('qurba.launched')) return;
    sessionStorage.setItem('qurba.launched', '1');
    document.documentElement.classList.add('launching');
  } catch (e) { /* private mode: no launch screen */ }
})();
