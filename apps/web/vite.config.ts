import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  server: { port: 5173, fs: { allow: ['../..'] } },
  test: { environment: 'jsdom' },
} as never);
