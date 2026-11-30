// Builds what the desktop app adds on top of `npm run build` and `npm run build:server`:
//   dist/icons/            app icons (scripts/build-icons.mjs)
//   dist/electron/main.cjs Electron main process (desktop/main.ts)
//   dist/electron/server-host.mjs   runs dist/server/index.mjs inside Electron's Node
import { build } from 'esbuild';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
await import('./build-icons.mjs');

const common = {
  absWorkingDir: root,
  bundle: true,
  platform: 'node',
  // Electron 45 = Node 24.
  target: 'node22',
  tsconfig: 'desktop/tsconfig.json',
  external: ['electron'],
  legalComments: 'none',
  logLevel: 'warning',
};
await build({ ...common, entryPoints: ['desktop/main.ts'], outfile: 'dist/electron/main.cjs', format: 'cjs' });
await build({ ...common, entryPoints: ['desktop/server-host.ts'], outfile: 'dist/electron/server-host.mjs', format: 'esm' });
console.log('[build-desktop] dist/electron/main.cjs, dist/electron/server-host.mjs');
