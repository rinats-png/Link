import fs from 'node:fs/promises';

/** Removes the app-data folder of this test run (vitest.config.ts sets AETHER_DATA_DIR). */
export async function teardown(): Promise<void> {
  const dir = process.env.AETHER_DATA_DIR;
  if (dir?.includes('aether-test-data-')) await fs.rm(dir, { recursive: true, force: true });
}
