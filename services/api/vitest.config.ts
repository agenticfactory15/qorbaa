import { defineConfig } from 'vitest/config';

// The API tests share one real PostgreSQL test database and wipe it before each test: run files one after another.
export default defineConfig({ test: { fileParallelism: false } });
