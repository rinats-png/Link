import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  resolve: { alias: { '@shared': fileURLToPath(new URL('./shared', import.meta.url)) } },
  test: {
    include: ['tests/**/*.test.ts'],
    exclude: ['node_modules/**', '.tools/**', '.claude/**', 'dist/**', 'tests/e2e/**'],
    environment: 'node',
    testTimeout: 15000,
  },
});
