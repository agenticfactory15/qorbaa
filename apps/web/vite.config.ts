import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig(({ mode }) => ({
  build: { outDir: mode === 'mobile' ? 'mobile-dist' : 'dist' },
  plugins: [react()],
  // /api goes to the NestJS API in development (pnpm dev:api); in production both sit behind one origin.
  server: { port: 5173, fs: { allow: ['../..'] }, proxy: { '/api': 'http://localhost:3000' } },
  test: { environment: 'jsdom' },
} as never));
