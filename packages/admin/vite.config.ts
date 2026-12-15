import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

/**
 * Admin SPA (spec §14). During dev, API calls to /v1 are proxied to the backend
 * so the cookie session works from a single origin.
 */
export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    proxy: {
      '/v1': { target: 'http://localhost:4000', changeOrigin: true },
      '/healthz': 'http://localhost:4000',
    },
  },
  build: { outDir: 'dist', sourcemap: true },
});
