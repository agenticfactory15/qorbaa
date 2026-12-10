// The prototype builds with apps/web's own Vite and React (no new dependencies) and imports the real screens from
// apps/web/src. Run from apps/web: npx vite build --config ../../prototype/family-apps-r1/vite.config.ts
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';
const here = fileURLToPath(new URL('.', import.meta.url));
const web = resolve(here, '../../apps/web');
const req = createRequire(resolve(web, 'package.json'));
const { defineConfig } = req('vite');
const react = req('@vitejs/plugin-react').default;
const nm = (p: string) => resolve(web, 'node_modules', p);
export default defineConfig({
  root: here,
  base: './',
  plugins: [react()],
  resolve: {
    alias: [
      { find: '@web', replacement: resolve(web, 'src') },
      { find: /^react$/, replacement: nm('react') },
      { find: /^react\/(.*)$/, replacement: nm('react') + '/$1' },
      { find: /^react-dom$/, replacement: nm('react-dom') },
      { find: /^react-dom\/(.*)$/, replacement: nm('react-dom') + '/$1' },
      { find: /^@fontsource\/(.*)$/, replacement: nm('@fontsource') + '/$1' },
      { find: /^@qurba\/tokens\/tokens.css$/, replacement: resolve(web, '../../packages/tokens/dist/tokens.css') },
      { find: /^qrcode$/, replacement: nm('qrcode') },
    ],
  },
  build: { outDir: resolve(here, 'dist'), emptyOutDir: true, chunkSizeWarningLimit: 4000 },
  server: { fs: { allow: [resolve(here, '../..')] } },
});
