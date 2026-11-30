// Bundles the server (server/index.ts) into dist/server/index.mjs, so it runs without tsx:
//   node dist/server/index.mjs        (or Electron's node in the desktop app)
// Native and lazily loaded packages stay external and ship as real dependencies.
import { build } from 'esbuild';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));

await build({
  absWorkingDir: root,
  entryPoints: ['server/index.ts'],
  outfile: 'dist/server/index.mjs',
  bundle: true,
  platform: 'node',
  format: 'esm',
  // Electron 45 runs Node 24; plain `node` needs 22 (package.json engines of the dev setup).
  target: 'node22',
  tsconfig: 'tsconfig.json',
  alias: { '@shared': './shared' },
  external: [
    'node-pty', // native, loaded with require() in server/term/sessions.ts
    '@anthropic-ai/claude-agent-sdk', // imported on first Claude turn; ships its own chunks
    'fsevents', // optional native watcher of chokidar on macOS
  ],
  sourcemap: 'linked',
  legalComments: 'none',
  logLevel: 'warning',
  banner: {
    js: [
      // Bundled CommonJS packages (express, ws …) call require(); ESM has none of its own.
      "import { createRequire as __tesseraCreateRequire } from 'node:module';",
      "import { fileURLToPath as __tesseraFileURLToPath } from 'node:url';",
      'const require = __tesseraCreateRequire(import.meta.url);',
      // server/config.ts derives the app root (seed/, dist/web, bin/, package.json) from its own path;
      // in the bundle that path is dist/server/, two levels below the root.
      "process.env.TESSERA_APP_ROOT ||= __tesseraFileURLToPath(new URL('../..', import.meta.url));",
    ].join('\n'),
  },
});

console.log('[build-server] dist/server/index.mjs');
