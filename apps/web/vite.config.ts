import path from 'node:path';
import { fileURLToPath } from 'node:url';
import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { loadEnv } from 'vite';
import { defineConfig } from 'vitest/config';

const dirname = path.dirname(fileURLToPath(import.meta.url));
/** One .env at the repo root. Only VITE_* values reach the browser bundle. */
const envDir = path.resolve(dirname, '../..');

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, envDir, ['VITE_', 'PORT']);
  // The browser calls /api on its own origin; Vite forwards it to the API (no CORS, first-party cookies).
  const apiTarget = env.VITE_API_PROXY_TARGET ?? `http://localhost:${env.PORT ?? '4000'}`;
  const proxy = {
    '/api': { target: apiTarget, changeOrigin: false },
    '/socket.io': { target: apiTarget, changeOrigin: false, ws: true },
  };

  return {
    envDir,
    plugins: [react(), tailwindcss()],
    resolve: { alias: { '@': path.resolve(dirname, 'src') } },
    server: { port: 5173, proxy },
    preview: { port: 4173, proxy },
    build: {
      // Source maps are generated for debugging but not linked from the public files.
      sourcemap: 'hidden',
      target: 'es2022',
      // three.js (~700 kB) is one chunk on its own and loads only when the 3D map is opened.
      chunkSizeWarningLimit: 800,
      rolldownOptions: {
        output: {
          codeSplitting: {
            // React and the router change rarely: one long-cached chunk shared by every page.
            groups: [
              {
                name: 'react',
                test: /[\\/]node_modules[\\/](react|react-dom|scheduler|react-router)[\\/]/,
              },
              // The 3D engine: long-cached, downloaded only by people who open the 3D map.
              { name: 'three', test: /[\\/]node_modules[\\/]three[\\/]/ },
            ],
          },
        },
      },
    },
    test: {
      environment: 'jsdom',
      setupFiles: ['./src/test/setup.ts'],
      include: ['src/**/*.test.{ts,tsx}'],
    },
  };
});
