import { defineConfig, devices } from '@playwright/test'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const directory = path.dirname(fileURLToPath(import.meta.url))

export default defineConfig({
  testDir: './e2e',
  timeout: 60_000,
  expect: { timeout: 15_000 },
  outputDir: '../output/playwright/test-results',
  reporter: process.env.CI ? [['line'], ['html', { outputFolder: '../output/playwright/report', open: 'never' }]] : 'list',
  use: {
    baseURL: 'http://127.0.0.1:5174',
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure'
  },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
  webServer: [
    {
      command: 'npm start',
      cwd: path.resolve(directory, '../backend'),
      env: { PORT: '5001', AUTH_RATE_LIMIT_MAX: '100', CORS_ORIGINS: 'http://127.0.0.1:5174' },
      url: 'http://127.0.0.1:5001/api/health',
      reuseExistingServer: false,
      timeout: 120_000
    },
    {
      command: 'npm run dev -- --host 127.0.0.1 --port 5174 --strictPort',
      cwd: directory,
      env: { VITE_API_URL: 'http://127.0.0.1:5001/api' },
      url: 'http://127.0.0.1:5174',
      reuseExistingServer: false,
      timeout: 120_000
    }
  ]
})
