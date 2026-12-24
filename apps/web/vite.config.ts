import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

/**
 * The web app is served from the same origin as the API (a reverse proxy in production), so
 * requests carry no CORS. In development Vite forwards /v1 to the API (EW_API_URL).
 */
export default defineConfig({
  root: import.meta.dirname,
  plugins: [react(), tailwindcss()],
  resolve: { tsconfigPaths: true },
  server: {
    port: 5173,
    proxy: { '/v1': { target: process.env['EW_API_URL'] ?? 'http://localhost:3000', changeOrigin: true } },
  },
  build: { outDir: '../../dist/apps/web', emptyOutDir: true, sourcemap: true },
});
