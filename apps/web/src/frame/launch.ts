// The installed app's launch screen (owner, 2026-11-24): index.html draws it and public/launch.js decides whether it
// shows. Once the first page is drawn, it stays long enough for the logo to settle (shorter with reduced motion), then
// fades out and is removed.

/** How long the launch screen stays at least, counted from the start of the page load (ms). */
export const launchHold = (reduced: boolean) => (reduced ? 0 : 650);

/** Removes the bars index.html drew before the bundle (D-295 (8)); the app frame or the first page replaces them. */
export function removeBootFrame(doc: Document = document) {
  doc.getElementById('boot')?.remove();
  doc.documentElement.classList.remove('boot-frame');
}

export function endLaunch(doc: Document = document, now = () => performance.now(), later: (f: () => void, ms: number) => unknown = setTimeout) {
  removeBootFrame(doc);
  const root = doc.documentElement;
  const el = doc.getElementById('launch');
  if (!root.classList.contains('launching') || !el) { el?.remove(); return; }
  const reduced = !!doc.defaultView?.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  const wait = Math.max(0, launchHold(reduced) - now());
  later(() => {
    el.classList.add('out');
    later(() => { root.classList.remove('launching'); el.remove(); }, reduced ? 0 : 300);
  }, wait);
}
