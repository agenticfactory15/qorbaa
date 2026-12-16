import { defineConfig } from 'vitest/config';

// Most API test files skip themselves when TEST_DATABASE_URL is missing (describe.skipIf(!testUrl)).
// That is fine on a laptop, but in CI it would turn the run green while testing almost nothing,
// so CI refuses to start without a test database.
if (!process.env.TEST_DATABASE_URL) {
  if (process.env.CI) {
    throw new Error('TEST_DATABASE_URL is not set: in CI the API tests need their PostgreSQL test database, otherwise most of them would be skipped silently.');
  }
  console.warn('[api tests] TEST_DATABASE_URL is not set: the database tests will be skipped. Set it to run them.');
}

// The API tests share one real PostgreSQL test database and wipe it before each test: run files one after another.
export default defineConfig({ test: { fileParallelism: false } });
