import { defineConfig, devices } from '@playwright/test';

const PORT = 4173;
const chrome = process.env['EW_E2E_CHROME'];

/** The client's day in a phone-size browser, against the API, the worker and the built web app. */
export default defineConfig({
  testDir: 'e2e',
  outputDir: '../../dist/e2e/web',
  timeout: 60_000,
  forbidOnly: process.env['CI'] !== undefined,
  // Every test shares one small server; more at once only makes each slower.
  workers: 2,
  reporter: process.env['CI'] !== undefined ? [['list'], ['github']] : 'list',
  use: {
    ...devices['Pixel 7'],
    viewport: { width: 390, height: 844 },
    baseURL: `http://localhost:${String(PORT)}`,
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    ...(chrome !== undefined ? { launchOptions: { executablePath: chrome } } : {}),
  },
  webServer: {
    // Without a shell or tsx's own process in between, so that it hears when to stop and can tidy up.
    command: `exec node --import tsx e2e/stack.ts ${String(PORT)}`,
    env: { TSX_TSCONFIG_PATH: '../../tsconfig.base.json' },
    url: `http://localhost:${String(PORT)}/`,
    timeout: 120_000,
    gracefulShutdown: { signal: 'SIGTERM', timeout: 20_000 },
    stdout: 'pipe',
  },
});
