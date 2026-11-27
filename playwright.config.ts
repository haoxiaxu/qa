import 'dotenv/config'
import { defineConfig } from '@playwright/test'

const BASE_URL = process.env.BASE_URL || 'http://192.168.100.153:8861'
const TOKEN = process.env.TOKEN || ''
/** 由 scripts/run-batch.mjs 注入；不注入时保持原有单次输出路径 */
const RUN_ID = process.env.PW_RUN_ID?.trim() || ''
const OUT_DIR = RUN_ID ? `test-results/${RUN_ID}` : 'test-results'
const REPORT_DIR = RUN_ID ? `reports/runs/${RUN_ID}` : 'reports'

export default defineConfig({
  testDir: './specs',
  outputDir: OUT_DIR,
  timeout: 150_000,
  expect: { timeout: 15_000 },
  retries: 0,
  workers: 2,
  fullyParallel: false,
  reporter: [
    ['list'],
    ['html', { outputFolder: `${REPORT_DIR}/html`, open: 'never' }],
    ['json', { outputFile: `${REPORT_DIR}/results.json` }]
  ],
  use: {
    baseURL: BASE_URL,
    extraHTTPHeaders: { token: TOKEN },
    actionTimeout: 20_000,
    navigationTimeout: 40_000
  },
  projects: [
    {
      name: 'api',
      testMatch: /specs[\\/]api[\\/].*\.spec\.ts/
    },
    {
      name: 'ui',
      testMatch: /specs[\\/]ui[\\/].*\.spec\.ts/,
      use: {
        viewport: { width: 1600, height: 900 },
        video: 'on',
        trace: 'on',
        screenshot: 'only-on-failure',
        launchOptions: { slowMo: 600 }
      }
    },
    {
      name: 'analytics',
      testMatch: /specs[\\/]analytics[\\/].*\.spec\.ts/,
      use: {
        viewport: { width: 1440, height: 860 },
        trace: 'on',
        screenshot: 'only-on-failure'
      }
    },
    {
      name: 'smoke',
      testMatch: /specs[\\/]smoke[\\/].*\.spec\.ts/,
      use: {
        viewport: { width: 1440, height: 860 },
        trace: 'on',
        screenshot: 'only-on-failure'
      }
    }
  ]
})
