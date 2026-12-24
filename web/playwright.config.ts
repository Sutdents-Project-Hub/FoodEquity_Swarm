import { defineConfig, devices } from '@playwright/test'

export default defineConfig({
  testDir: './e2e',
  timeout: 20_000,
  fullyParallel: true,
  workers: 2,
  use: { baseURL: 'http://127.0.0.1:5194', trace: 'retain-on-failure' },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
  webServer: {
    command: 'pnpm build && pnpm exec vite preview --host 127.0.0.1 --port 5194 --strictPort --config e2e/preview.config.ts',
    url: 'http://127.0.0.1:5194',
    reuseExistingServer: false,
    timeout: 30_000,
  },
})
