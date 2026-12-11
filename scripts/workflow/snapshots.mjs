import fs from 'node:fs'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { RUNTIME_ROOT as ROOT } from '../lib/qa-runtime.mjs'
import { digest } from './model.mjs'
import { PROJECT_CONFIG } from '../../config/project-settings.mjs'

/**
 * 规划前的确定性快照采集。
 *
 * 目的：把「浏览器」从模型循环里移出去。原来规划阶段靠 planner 现场一页页点，
 * 一页 3–5 分钟、串行、不可复现，超时被杀就全丢；现在登录一次、按路由表 dump 结构，
 * 规划只读 JSON。浏览器这一层失败会显式落到 pages.json 的 unavailable 上，不会变成
 * 「模型还在想」。
 */

/** 静态路由由页面对象的 open() 反推，避免在第二个地方手抄一遍路由。 */
const PAGE_MODULE = {
  'ai-assistant': 'AI',
  market: 'MARKET',
  promotion: 'PROMOTION',
  'outcome-detail': 'MARKET',
  'activity-detail': 'PROMOTION'
}

/** 详情页没有稳定 ID：从列表页点第一个入口，落到的 URL 就是事实。 */
const DETAIL_ENTRIES = {
  'outcome-detail': { from: '/achievementfair', selector: '.el-carousel__item.is-active .title1, .contentitem .title1' },
  'activity-detail': { from: '/promotionManage', selector: 'button:has-text("进入活动")' }
}

export function pageRoutes(root = ROOT) {
  const dir = path.join(root, 'src/pages')
  const routes = (PROJECT_CONFIG.routes || []).map((item) => {
    if (!/^[A-Za-z0-9_-]+$/.test(item.key || '') || (!item.route && !(item.from && item.selector))) throw new Error('项目 routes 必须包含安全 key 和 route 或 from/selector')
    return { ...item }
  })
  if (PROJECT_CONFIG.routes || PROJECT_CONFIG.modules) return routes.length ? routes : [{key:'entry',module:null,route:'/'}]
  for (const file of (fs.existsSync(dir) ? fs.readdirSync(dir) : []).filter((name) => name.endsWith('.page.ts'))) {
    const key = file.replace('.page.ts', '')
    if (routes.some((item) => item.key === key)) continue
    if (key === 'base') continue
    const source = fs.readFileSync(path.join(dir, file), 'utf8')
    // 有的页面是 open('/route', async () => {...})：只认路由字面量，不要求闭合括号。
    const route = /this\.open\('([^']+)'/.exec(source)?.[1]
    const module = PAGE_MODULE[key] ?? null
    if (route) { routes.push({ key, module, route }); continue }
    const entry = DETAIL_ENTRIES[key]
    if (entry) routes.push({ key, module, ...entry })
  }
  return routes.length ? routes : [{ key: 'entry', module: null, route: '/' }]
}

export function readSnapshotIndex(dir) {
  const file = path.join(dir, 'snapshots', 'pages.json')
  if (!fs.existsSync(file)) return null
  try { return JSON.parse(fs.readFileSync(file, 'utf8')) } catch { return null }
}

/**
 * 采集一次快照。命中同一份 index.json 的缓存直接复用——
 * 规划阶段重跑不应该把浏览器再开一遍。
 */
export function collectSnapshots({ dir, task, env = process.env, force = false, timeoutMs = 180000, root = ROOT }) {
  const outDir = path.join(dir, 'snapshots')
  const indexDigest = digest({ index: fs.readFileSync(path.join(dir, 'index.json'), 'utf8'), baseUrl: task.baseUrl, project: PROJECT_CONFIG })
  const cached = readSnapshotIndex(dir)
  if (!force && cached?.indexDigest === indexDigest && cached.pages?.some((p) => p.status === 'ok')) {
    console.log(`[workflow] 快照复用：${path.relative(root, path.join(outDir, 'pages.json'))}`)
    return { ok: true, cached: true, ...cached }
  }

  const routes = pageRoutes(root)
  if (!routes.length) throw new Error('没有从 src/pages 解析出任何路由，无法采集快照')
  const cli = path.join(root, 'node_modules/@playwright/test/cli.js')
  if (!fs.existsSync(cli)) throw new Error(`找不到 Playwright CLI：${cli}`)

  fs.mkdirSync(outDir, { recursive: true })
  const startedAt = new Date().toISOString()
  const run = spawnSync(process.execPath, [cli, 'test', '--config', 'playwright.snapshot.config.ts'], {
    cwd: root,
    env: {
      ...env,
      QA_SNAPSHOT_DIR: outDir,
      QA_SNAPSHOT_ROUTES: JSON.stringify(routes),
      BASE_URL: task.baseUrl,
      BASE_URL_181: task.baseUrl
    },
    encoding: 'utf8',
    windowsHide: true,
    timeout: timeoutMs
  })
  const log = path.join(outDir, 'collect.log')
  fs.writeFileSync(log, `${run.stdout || ''}\n${run.stderr || ''}`.trim() + '\n')

  const pages = readSnapshotIndex(dir)
  if (!pages) {
    throw new Error(`快照采集没有产出 pages.json（退出码 ${run.status ?? 'timeout'}）；现场见 ${path.relative(root, log)}`)
  }
  const summary = { indexDigest, startedAt, finishedAt: new Date().toISOString(), exitCode: run.status,
    ...pages, pages: pages.pages, log: path.relative(root, log) }
  fs.writeFileSync(path.join(outDir, 'pages.json'), JSON.stringify(summary, null, 2) + '\n')
  const ok = summary.pages.filter((p) => p.status === 'ok').length
  console.log(`[workflow] 快照完成：${ok}/${summary.pages.length} 页可用（${path.relative(root, outDir)}）`)
  return { ok: ok > 0, cached: false, ...summary }
}
