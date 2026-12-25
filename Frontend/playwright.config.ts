import { defineConfig } from '@playwright/test'

const executablePath = process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE
export default defineConfig({
  testDir: './tests',
  workers: 1,
  timeout: 60_000,
  use: {
    baseURL: 'http://127.0.0.1:5174',
    launchOptions: executablePath ? { executablePath } : {},
  },
  webServer: [
    {
      command: 'npm run mock',
      url: 'http://127.0.0.1:8182/api/v1/health',
      env: { MOCK_PORT: '8182' },
    },
    {
      command: 'npm run dev:mock -- --host 127.0.0.1 --port 5174 --strictPort',
      url: 'http://127.0.0.1:5174',
      env: { API_TARGET: 'http://127.0.0.1:8182' },
    },
    {
      command: 'npm run mock',
      url: 'http://127.0.0.1:8183/api/v1/health',
      env: { MOCK_PORT: '8183', MOCK_AI_ENABLED: '0' },
    },
    {
      command: 'npm run dev:mock -- --host 127.0.0.1 --port 5175 --strictPort',
      url: 'http://127.0.0.1:5175',
      env: { API_TARGET: 'http://127.0.0.1:8183' },
    },
    {
      command: 'npm run mock',
      url: 'http://127.0.0.1:8184/api/v1/health',
      env: {
        MOCK_PORT: '8184',
        MOCK_AI_FAILURE: '1',
        MOCK_BACKUP_FAILURE: '1',
      },
    },
    {
      command: 'npm run dev:mock -- --host 127.0.0.1 --port 5176 --strictPort',
      url: 'http://127.0.0.1:5176',
      env: { API_TARGET: 'http://127.0.0.1:8184' },
    },
  ],
})
