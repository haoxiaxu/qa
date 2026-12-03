import 'dotenv/config'
import { defineConfig } from '@playwright/test'
import { baseURL } from './src/config/env'

/**
 * 配置读取已收口到 src/config/env.ts。
 *
 * 原来这里写的是 `process.env.BASE_URL || 'http://192.168.100.153:8861'`——
 * 一个指向具体内网设备的内置默认值。`.env` 不入库，换机器后必然丢失，
 * 于是测试会**静默打到那台旧机器**，产出一批「全绿但测错对象」的结论。
 * 现在缺 BASE_URL 直接在启动时报错，且错误信息里写清怎么填。
 */
const BASE_URL = baseURL()
const TOKEN = process.env.TOKEN || ''
/** run-batch 注入的正式批次号；直接 `npx playwright test` 时生成独立 local 批次，避免落到全局 test-results 被下一次运行覆盖 */
const OFFICIAL_RUN_ID = process.env.PW_RUN_ID?.trim() || ''
const STAMP = new Date()
  .toISOString()
  .replace(/[-:]/g, '')
  .replace(/\..+/, '')
  .replace('T', '-')
const RUN_ID = OFFICIAL_RUN_ID || `local-${STAMP}`
process.env.PW_RUN_ID = RUN_ID
process.env.PW_RUN_ID_OFFICIAL = OFFICIAL_RUN_ID ? '1' : '0'
const OUT_DIR = `test-results/${RUN_ID}`
const REPORT_DIR = OFFICIAL_RUN_ID ? `reports/runs/${RUN_ID}` : `reports/local/${RUN_ID}`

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
