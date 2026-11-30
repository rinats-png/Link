import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

const here = (p: string) => fileURLToPath(new URL(p, import.meta.url));
const api = `http://127.0.0.1:${process.env.PORT ?? 4517}`;

export default defineConfig({
  root: here('./web'),
  plugins: [react()],
  resolve: { alias: { '@shared': here('./shared') } },
  build: { outDir: here('./dist/web'), emptyOutDir: true },
  server: {
    port: Number(process.env.VITE_PORT ?? 5173),
    strictPort: true,
    proxy: {
      // xfwd: the server checks the page's origin against X-Forwarded-Host (server/security.ts).
      '/api': { target: api, xfwd: true },
      '/vault-raw': { target: api, xfwd: true },
      '/ws': { target: api, ws: true, xfwd: true },
    },
    watch: { ignored: ['**/.vault-dev/**', '**/.tools/**', '**/.claude/**'] },
  },
});
