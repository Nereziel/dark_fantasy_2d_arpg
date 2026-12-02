import { defineConfig, devices } from '@playwright/test';

// The real game smoke suite deliberately runs the exact production bundle.
// This independent suite exercises only the local development entry.
export default defineConfig({
  testDir: './tests/region-preview',
  timeout: 120_000,
  expect: { timeout: 90_000 },
  retries: 0,
  workers: 1,
  reporter: [['list'], ['json', { outputFile: 'test-results/region-preview-results.json' }]],
  outputDir: 'test-results/region-preview',
  use: {
    ...devices['Desktop Chrome'],
    baseURL: 'http://127.0.0.1:4174/dark_fantasy_2d_arpg/',
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure'
  },
  webServer: {
    command: 'npm run dev -- --host 127.0.0.1 --port 4174 --strictPort',
    url: 'http://127.0.0.1:4174/dark_fantasy_2d_arpg/region-preview.html',
    env: { VITE_BASE_PATH: '/dark_fantasy_2d_arpg/' },
    reuseExistingServer: false,
    timeout: 60_000
  }
});
