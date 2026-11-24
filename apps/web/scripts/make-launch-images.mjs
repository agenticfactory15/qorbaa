// Makes the launch images of the installed app from the design system (owner, 2026-11-24: a splash screen for the
// stores). iPhone splash screens (apple-touch-startup-image) for common sizes, and the maskable Android icon.
// Colours come from design-system/tokens.json and the mark from design-system/logos; nothing is drawn by hand.
// Run after a logo or colour change: NODE_PATH=$(npm root -g) node apps/web/scripts/make-launch-images.mjs
import { createRequire } from 'node:module';
import { readFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const web = new URL('..', import.meta.url).pathname;
const tokens = JSON.parse(readFileSync(join(web, '../../design-system/tokens.json'), 'utf8'));
const light = Object.fromEntries(tokens.color.tokens.map(t => [t.name, t.value.light]));
const mark = readFileSync(join(web, '../../design-system/logos/qurba-mark.svg'), 'utf8').replace(/<title>.*?<\/title>/, '');
const icon = readFileSync(join(web, '../../design-system/logos/qurba-app-icon.svg'), 'utf8').replace(/<title>.*?<\/title>/, '');
const font = 'file://' + join(web, 'node_modules/@fontsource/reem-kufi/files/reem-kufi-arabic-700-normal.woff2');

/** Portrait iPhone screens: CSS width, height and pixel ratio (the media query of each image uses them). */
export const IPHONES = [
  [440, 956, 3], [402, 874, 3], [430, 932, 3], [393, 852, 3], [428, 926, 3], [390, 844, 3],
  [375, 812, 3], [414, 896, 3], [414, 896, 2], [375, 667, 2],
];

const splash = (w, h) => `<!doctype html><html dir="rtl"><head><style>
@font-face { font-family: Kufi; src: url(${font}) format('woff2'); font-weight: 700; }
html, body { margin: 0; width: ${w}px; height: ${h}px; background: ${light.paper}; }
body { display: flex; flex-direction: column; align-items: center; justify-content: center; gap: ${Math.round(w * 0.03)}px; }
svg { width: ${Math.round(w * 0.3)}px; height: ${Math.round(w * 0.3)}px; }
p { margin: 0; font-family: Kufi; font-weight: 700; font-size: ${Math.round(w * 0.13)}px; line-height: 1; color: ${light.primary}; }
</style></head><body>${mark}<p>قُربى</p></body></html>`;

const browser = await chromium.launch();
const out = join(web, 'public/splash');
mkdirSync(out, { recursive: true });
for (const [w, h, dpr] of IPHONES) {
  const page = await browser.newPage({ viewport: { width: w, height: h }, deviceScaleFactor: dpr });
  await page.setContent(splash(w, h));
  await page.evaluate(() => document.fonts.ready);
  await page.screenshot({ path: join(out, `iphone-${w * dpr}x${h * dpr}.png`) });
  await page.close();
}
// Maskable icon: the full-bleed teal square with the mark inside the 80 % safe circle (Android adaptive icons).
const page = await browser.newPage({ viewport: { width: 512, height: 512 } });
await page.setContent(`<!doctype html><html><body style="margin:0;width:512px;height:512px;background:${light.primary};display:grid;place-items:center">
<div style="width:410px;height:410px">${icon.replace(/<rect[^>]*\/>/, '').replace('width="1024" height="1024"', 'width="410" height="410"')}</div></body></html>`);
await page.screenshot({ path: join(web, 'public/icons/qurba-maskable-512.png') });
await browser.close();
console.log(`launch images: ${IPHONES.length} iPhone splash screens and the maskable icon`);
