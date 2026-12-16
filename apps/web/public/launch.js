// Runs before the first paint (loaded from index.html; no inline scripts because of the CSP).
// The launch screen shows only when the installed app opens cold: standalone display, first page of this session.
// Every later page of the session opens straight away (pages change with a view transition instead).
(function () {
  var root = document.documentElement;
  // D-295 (8): the first frame is already in this device's theme and this family's colours, instead of the phone's
  // light/dark setting and Qurba's teal until the bundle has loaded (frame/theme.ts, family-apps/branding.tsx keep them).
  try {
    var dark = localStorage.getItem('qurba.theme') === 'dark';
    root.dataset.theme = dark ? 'dark' : 'light';
    // design-system/tokens.json surface (light, dark): the status bar takes the top bar's colour.
    var surface = dark ? '#1A2522' : '#FFFCF6';
    var cached = JSON.parse(localStorage.getItem('qurba.brand.vars') || 'null');
    var vars = cached && cached[dark ? 'dark' : 'light'];
    if (vars && typeof vars === 'object') {
      var keys = [];
      for (var k in vars) {
        if (/^--[a-z-]+$/.test(k) && typeof vars[k] === 'string' && /^#[0-9a-fA-F]{6}$/.test(vars[k])) { root.style.setProperty(k, vars[k]); keys.push(k); }
      }
      root.dataset.brandPre = keys.join(' ');
      if (vars['--surface'] && keys.indexOf('--surface') >= 0) surface = vars['--surface'];
    }
    var meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', surface);
    // D-295 (8): a member signed in last time sees the app's bars at once (index.html #boot) instead of an empty page
    // while the bundle loads; the app frame replaces them (frame/AppFrame.tsx). Pages without the frame are left out.
    var path = location.pathname;
    if (localStorage.getItem('qurba.signed') === '1' && !/^\/(i|join|f|g|c|reset|verify-email|sign-in|general|auth)(\/|$)|^\/games\/[a-z]+\/play/.test(path)) {
      root.classList.add('boot-frame');
    }
  } catch (e) { /* storage blocked: the bundle applies the theme */ }
  try {
    var standalone = (window.matchMedia && matchMedia('(display-mode: standalone)').matches) || navigator.standalone === true;
    if (!standalone || sessionStorage.getItem('qurba.launched')) return;
    sessionStorage.setItem('qurba.launched', '1');
    root.classList.add('launching');
  } catch (e) { /* private mode: no launch screen */ }
})();
