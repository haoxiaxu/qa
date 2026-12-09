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
const UI_SLOW_MO = IS_CI ? 0 : IS_DEBUG ? 800 : 300

/** 失败重试次数；只有 >0 时 trace 的 retry 档才有意义 */
const RETRIES = 0

/**
 * trace 策略（2026-12-09 收敛体积）。
 *
 * 失败批次的实测量级：19 条失败留下 16 个 trace 共 538 MB，单条最大 73 MB。
 * 主因是每个动作都录 DOM 快照，而页面现场已经由 src/fixtures/evidence-auto 另存
 * （99-page.html 全量源码 + 截图 + 页面文本 + 控制台 + 网络），trace 里的快照是重复取证。
 *
 * 因此默认保留 retain-on-failure（失败必有 trace），但关掉快照、源码与附件，
 * 只留动作时间线和截图；需要逐帧回放时用 PW_TRACE=full 临时全开。
 * PW_TRACE=retry 只在首次重试录制，配合把 RETRIES 提到 ≥1 使用（当前 RETRIES=0 时会自动回退到默认档，
 * 否则会静默什么都不录）。PW_TRACE=off 完全关闭。
 */
const TRACE_PLAN = (process.env.PW_TRACE || 'default').trim().toLowerCase()
const TRACE_FULL = TRACE_PLAN === 'full' || process.env.PW_TRACE_SNAPSHOTS === '1'
const TRACE_LIGHT = { mode: 'retain-on-failure' as const, snapshots: false, screenshots: false, sources: false, attachments: false }
const MEDIA_TRACE = TRACE_PLAN === 'off'
  ? 'off'
  : TRACE_PLAN === 'retry' && RETRIES > 0
    ? 'on-first-retry'
    : TRACE_FULL
      ? 'on'
      : TRACE_LIGHT

/**
 * 「这条用例要不要浏览器」——用**标签**判定，不用文件名。
 * grep 标签：编号与端层标签一一对应（`@api` / `@ui` / `@track`），
 * 由 `config/case-catalog.mjs` 的 tier 生成，不会漂移。
 *
 * 注意 Playwright 的两处坑：
 *   1. `grepInvert: /@api/` 会把标题里含 "@api" 的**任何**用例排掉，
 *      因此 browser 项目要同时反向排除 `@api`，api 项目只需正向匹配；
 *   2. `--grep` 在命令行传入时**会覆盖**这里的配置，所以运行脚本时必须
 *      显式带上端层标签，否则项目划分就失效了（run-batch / qa-run 已处理）。
 */
const API_TAG = /@api\b/
/** 需要浏览器的端层：界面、埋点。visual 另立项目。 */
const BROWSER_TAG = /@(ui|track|visual)\b/

export default defineConfig({
  testDir: './specs',
  outputDir: OUT_DIR,
  timeout: 150_000,
  expect: { timeout: 15_000 },
  retries: RETRIES,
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
  /**
   * 按**端层标签**切，不再按文件。
   *
   * spec 目录已改为 specs/<模块>/，同一模块的接口/界面/埋点平铺在一个文件里——
   * 这是有意的：改一个页面时，它的三层用例就在眼前，不用跨三个目录跳。
   * 代价是文件级 testMatch 不再能表达端层，改为 grep 标签：
   *
   *   api      纯 HTTP，不启动浏览器（@api）
   *   browser  需要浏览器：界面与埋点（@ui / @track），埋点靠真实点击产生事件
   *   visual   截图基线（@visual 或 baseline-*.spec.ts），不参与功能回归计数
   */
  projects: [
    {
      name: 'api',
      grep: API_TAG
    },
    {
      name: 'browser',
      grep: BROWSER_TAG,
      use: {
        viewport: { width: 1600, height: 900 },
        video: MEDIA_VIDEO,
        trace: MEDIA_TRACE,
        screenshot: 'only-on-failure',
        launchOptions: { slowMo: UI_SLOW_MO }
      }
    },
    {
      // 验收基线截图：不参与功能回归计数，首轮拍完由人工签字入库
      name: 'visual',
      testMatch: /baseline-\d+\.spec\.ts$/,
      use: {
        viewport: { width: 1440, height: 900 },
        video: 'off',
        trace: 'off',
        screenshot: 'off'
      }
    }
  ]
})
