import { defineConfig, devices } from '@playwright/test';

const WEB_PORT = 5174;
const API_PORT = 4100;

/**
 * End-to-end tests run the real stack: a throwaway MongoDB, the API and worker in one
 * process (emails go to .data/e2e-outbox), and the Vite dev server in front of it.
 */
export default defineConfig({
  testDir: './e2e',
  fullyParallel: false,
  workers: 1,
  timeout: 90_000,
  expect: { timeout: 15_000 },
  reporter: process.env.CI ? 'github' : 'list',
  use: {
    baseURL: `http://localhost:${WEB_PORT}`,
    trace: 'retain-on-failure',
  },
  projects: [
    { name: 'desktop', use: { ...devices['Desktop Chrome'] }, testIgnore: /mobile\.spec\.ts/ },
    { name: 'mobile', use: { ...devices['Pixel 7'] }, testMatch: /mobile\.spec\.ts/ },
  ],
  webServer: [
    {
      command: 'npm run e2e:server -w @teevrakarya/worker',
      url: `http://127.0.0.1:${API_PORT}/healthz`,
      reuseExistingServer: !process.env.CI,
      timeout: 180_000,
      env: { E2E_API_PORT: String(API_PORT), E2E_WEB_URL: `http://localhost:${WEB_PORT}` },
    },
    {
      command: `npm run dev -w @teevrakarya/web -- --port ${WEB_PORT} --strictPort`,
      url: `http://localhost:${WEB_PORT}`,
      reuseExistingServer: !process.env.CI,
      timeout: 120_000,
      env: { VITE_API_PROXY_TARGET: `http://127.0.0.1:${API_PORT}`, VITE_GOOGLE_CLIENT_ID: '' },
    },
  ],
});
