// Fails when the web app uses a colour, font or radius that does not come from the design system (D-066/D-067, AGENTS.md §0).
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, extname } from 'node:path';
import { fileURLToPath } from 'node:url';
const root = fileURLToPath(new URL('..', import.meta.url));
const tokens = JSON.parse(readFileSync(join(root, '../../design-system/tokens.json'), 'utf8'));
const light = Object.fromEntries(tokens.color.tokens.map(t => [t.name, t.value.light.toUpperCase()]));
const problems = [];
const walk = d => readdirSync(d).flatMap(f => { const p = join(d, f); return statSync(p).isDirectory() ? (f === '__tests__' ? [] : walk(p)) : [p]; });
// Third-party brand marks whose colours their owner fixes (owner, 2026-11-24: Google's sign-in button must follow
// Google's branding guidelines). Only these exact colours, only in these exact files; everything else stays tokens.
const BRAND_EXCEPTIONS = {
  'src/auth/GoogleButton.tsx': ['#EA4335', '#4285F4', '#FBBC05', '#34A853'],
  'src/auth/google-button.css': ['#747775', '#FFFFFF', '#1F1F1F', '#F2F2F2', '#131314', '#8E918F', '#E3E3E3'],
};
for (const file of walk(join(root, 'src')).filter(f => ['.css', '.tsx', '.ts'].includes(extname(f)))) {
  const text = readFileSync(file, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
  const allowed = BRAND_EXCEPTIONS[file.slice(root.length).replace(/\\/g, '/')] ?? [];
  for (const m of text.matchAll(/#[0-9a-fA-F]{3,8}\b|rgba?\(|hsla?\(/g)) if (!allowed.includes(m[0].toUpperCase())) problems.push(`${file}: literal colour ${m[0]} (use var(--token))`);
  for (const m of text.matchAll(/font-family:\s*(?![\s]|var\()([^;]+)/g)) problems.push(`${file}: font-family "${m[1]}" (use var(--font-*))`);
  for (const m of text.matchAll(/border-radius:\s*(\d+px)/g)) problems.push(`${file}: border-radius ${m[1]} (use var(--radius-*))`);
}
// index.html and the manifest cannot use CSS variables: their colours must equal the tokens.
const html = readFileSync(join(root, 'index.html'), 'utf8');
const theme = (html.match(/name="theme-color" content="([^"]+)"/) || [])[1]?.toUpperCase();
if (theme !== light.primary) problems.push(`index.html theme-color ${theme} ≠ primary ${light.primary}`);
const man = JSON.parse(readFileSync(join(root, 'public/manifest.webmanifest'), 'utf8'));
if (man.theme_color.toUpperCase() !== light.primary) problems.push('manifest theme_color ≠ primary');
if (man.background_color.toUpperCase() !== light.paper) problems.push('manifest background_color ≠ paper');
for (const f of ['qurba-app-icon.svg', 'qurba-favicon.svg']) {
  if (readFileSync(join(root, 'public/icons', f), 'utf8') !== readFileSync(join(root, '../../design-system/logos', f), 'utf8')) problems.push(`public/icons/${f} differs from design-system/logos/${f}`);
}
if (problems.length) { console.error('Design-system check failed:\n' + problems.join('\n')); process.exit(1); }
console.log('design-system check: ok (colours, fonts, radii from tokens; icons and theme colours match)');
