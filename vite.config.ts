import { fileURLToPath } from 'node:url';
import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';

const here = (p: string) => fileURLToPath(new URL(p, import.meta.url));
const api = `http://127.0.0.1:${process.env.PORT ?? 4517}`;
/** The same policy as the server's pages (server/security.ts APP_CSP). */
const APP_CSP = "frame-ancestors 'none'; media-src 'self' blob:; object-src 'none'; base-uri 'self'; form-action 'self'";

/** Same page headers as the server (server/security.ts appHeaders); /vault-raw keeps the server's own. */
const appHeaders: Plugin = {
  name: 'tessera-app-headers',
  configureServer(server) {
    server.middlewares.use((req, res, next) => {
      const p = (req.url ?? '/').split('?')[0]!;
      if (!p.startsWith('/vault-raw')) {
        res.setHeader('Content-Security-Policy', APP_CSP);
        res.setHeader('X-Frame-Options', 'DENY');
        res.setHeader('Referrer-Policy', 'no-referrer');
        res.setHeader('X-Content-Type-Options', 'nosniff');
      }
      next();
    });
  },
};

export default defineConfig({
  root: here('./web'),
  plugins: [react(), appHeaders],
  resolve: { alias: { '@shared': here('./shared') } },
  build: { outDir: here('./dist/web'), emptyOutDir: true },
  server: {
    port: Number(process.env.VITE_PORT ?? 5173),
    strictPort: true,
    proxy: {
      // xfwd: the server checks the page's origin against X-Forwarded-Host (server/security.ts).
      '/api': { target: api, xfwd: true },
      // The sign-in address printed by the server (sets the window cookie for this page's host).
      '/auth': { target: api, xfwd: true },
      '/vault-raw': { target: api, xfwd: true },
      '/ws': { target: api, ws: true, xfwd: true },
    },
    watch: { ignored: ['**/.vault-dev/**', '**/.tools/**', '**/.claude/**'] },
  },
});
