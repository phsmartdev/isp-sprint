import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { collectBuildIdentity } from '../../scripts/buildIdentity';

const apiTarget = process.env.VITE_API_TARGET ?? 'http://127.0.0.1:3333';
const port = Number(process.env.WEB_PORT ?? 5173);

export default defineConfig({
  plugins: [react()],
  define: { __REVOPS_BUILD__: JSON.stringify(collectBuildIdentity()) },
  server: {
    port,
    strictPort: true,
    proxy: { '/api': { target: apiTarget, changeOrigin: false } },
  },
  preview: {
    port: 4173,
    proxy: { '/api': { target: apiTarget, changeOrigin: false } },
  },
  test: { environment: 'jsdom', globals: false },
} as never);
