import { continueRender, delayRender, staticFile } from 'remotion';

const faces: Array<[string, string, string]> = [
  ['IBM Plex Sans Arabic', 'ibm-plex-sans-arabic-arabic-400-normal.woff2', '400'],
  ['IBM Plex Sans Arabic', 'ibm-plex-sans-arabic-arabic-600-normal.woff2', '600'],
  ['IBM Plex Sans Arabic', 'ibm-plex-sans-arabic-arabic-700-normal.woff2', '700'],
  ['IBM Plex Sans Arabic', 'ibm-plex-sans-arabic-latin-400-normal.woff2', '400'],
  ['IBM Plex Sans Arabic', 'ibm-plex-sans-arabic-latin-700-normal.woff2', '700'],
  ['Reem Kufi', 'reem-kufi-arabic-700-normal.woff2', '700'],
  ['Reem Kufi', 'reem-kufi-latin-700-normal.woff2', '700'],
];

let started = false;
export function loadFonts() {
  if (started || typeof document === 'undefined') return;
  started = true;
  const handle = delayRender('fonts');
  Promise.all(
    faces.map(async ([family, file, weight]) => {
      const face = new FontFace(family, `url(${staticFile(`fonts/${file}`)}) format('woff2')`, { weight });
      await face.load();
      (document.fonts as unknown as { add(f: FontFace): void }).add(face);
    }),
  )
    .then(() => continueRender(handle))
    .catch(err => {
      console.error(err);
      continueRender(handle);
    });
}
