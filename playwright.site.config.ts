import 'dotenv/config'
import { defineConfig } from '@playwright/test'
import { baseURL } from './src/config/env'

/**
 * 全站巡检独立配置：不改动 playwright.config.ts，也不复用它的 projects。
 * 巡检是「采集器」不是断言套件，因此单条用例给足时间（逐路由超时由用例内部控制），
 * 默认 1 worker，避免多浏览器并发把 106 条页面日志搅在一起。
 */
const RUN_ID = process.env.SITE_RUN_ID?.trim() || `site-${Date.now()}`
process.env.SITE_RUN_ID = RUN_ID

export default defineConfig({
  testDir: './site/tests',
  outputDir: `test-results/site/${RUN_ID}`,
  timeout: 90 * 60_000,
  expect: { timeout: 10_000 },
  retries: 0,
  workers: 1,
  fullyParallel: false,
  reporter: [
    ['list'],
    ['json', { outputFile: `reports/site/${RUN_ID}/playwright.json` }]
  ],
  use: {
    baseURL: baseURL(),
    // Service Worker 接管的请求会绕过 context.route，只读巡检必须显式关闭；
    // 若将来确认业务依赖 SW，需要单独开白名单并重做这套审计。
    serviceWorkers: 'block',
    actionTimeout: 15_000,
    navigationTimeout: 30_000,
    trace: 'off',
    video: 'off',
    screenshot: 'off'
  }
})
