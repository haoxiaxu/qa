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

/**
 * 运行档位：本地有头调试 / CI 无头 / 深度排查。
 *
 * 原来 ui 项目写死 `video:'on' + trace:'on' + slowMo:600`，等于每次全量都录视频、
 * 留 trace、每个动作慢 600ms；按 40 条 UI 用例、每条 20 个动作粗估，仅 slowMo
 * 就带来约 8 分钟纯等待，视频与 trace 再叠加磁盘和收尾时间。
 *
 * 现在按档位取值，判定口径不动（retries 仍为 0，flaky 语义不跟着改）：
 *   - local（默认）：不录视频，保留 trace，slowMo 300（本地手点时仍看得清）
 *   - ci：仅失败留视频与 trace，slowMo 0
 *   - debug：全开，slowMo 800
 *
 * 用法：PW_PROFILE=ci npx playwright test ...；本机排查用 PW_PROFILE=debug。
 */
const PROFILE = (process.env.PW_PROFILE || 'local').trim().toLowerCase()
const IS_CI = PROFILE === 'ci'
const IS_DEBUG = PROFILE === 'debug'
const MEDIA_VIDEO = (IS_CI ? 'retain-on-failure' : IS_DEBUG ? 'on' : 'off') as 'off' | 'on' | 'retain-on-failure'
const MEDIA_TRACE = (IS_CI ? 'retain-on-failure' : 'on') as 'on' | 'retain-on-failure'
const UI_SLOW_MO = IS_CI ? 0 : IS_DEBUG ? 800 : 300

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
        video: MEDIA_VIDEO,
        trace: MEDIA_TRACE,
        screenshot: 'only-on-failure',
        launchOptions: { slowMo: UI_SLOW_MO }
      }
    },
    {
      name: 'analytics',
      testMatch: /specs[\\/]analytics[\\/].*\.spec\.ts/,
      use: {
        viewport: { width: 1440, height: 860 },
        trace: MEDIA_TRACE,
        screenshot: 'only-on-failure'
      }
    },
    {
      name: 'smoke',
      testMatch: /specs[\\/]smoke[\\/].*\.spec\.ts/,
      use: {
        viewport: { width: 1440, height: 860 },
        trace: MEDIA_TRACE,
        screenshot: 'only-on-failure'
      }
    },
    {
      // 验收基线截图：不参与功能回归计数，首轮拍完由人工签字入库
      name: 'visual',
      testMatch: /specs[\\/]visual[\\/].*\.spec\.ts/,
      use: {
        viewport: { width: 1440, height: 900 },
        video: 'off',
        trace: 'off',
        screenshot: 'off'
      }
    }
  ]
})
