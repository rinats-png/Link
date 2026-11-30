import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

// Servers started in tests keep their app data here, never in the user's own app-data folder.
process.env.AETHER_DATA_DIR ??= path.join(os.tmpdir(), `aether-test-data-${process.pid}`);

export default defineConfig({
  resolve: { alias: { '@shared': fileURLToPath(new URL('./shared', import.meta.url)) } },
  test: {
    include: ['tests/**/*.test.ts'],
    exclude: ['node_modules/**', '.tools/**', '.claude/**', 'dist/**', 'tests/e2e/**'],
    environment: 'node',
    globalSetup: ['tests/global-setup.ts'],
    testTimeout: 15000,
  },
});
