import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

/**
 * The operator console (ADR 0031) is served from the same origin as its API (a proxy in
 * production), so the strict same-site session cookie works and requests carry no CORS. In
 * development Vite forwards /v1 to the console's API (EW_ADMIN_API_URL).
 */
export default defineConfig({
  root: import.meta.dirname,
  plugins: [react(), tailwindcss()],
  resolve: { tsconfigPaths: true },
  server: {
    port: 5174,
    proxy: { '/v1': { target: process.env['EW_ADMIN_API_URL'] ?? 'http://localhost:3100', changeOrigin: false } },
  },
  build: { outDir: '../../dist/apps/admin', emptyOutDir: true, sourcemap: true },
});
