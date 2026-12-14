import fs from 'node:fs'
import path from 'node:path'
import {
  WEB_ROOT, argValues, ensureDir, readJson, relative, runId, runDir, siteConfigDir, writeJson
} from './lib/util.mjs'
import { componentClues, parseRouteFile, pathParams } from './lib/route-parse.mjs'
import { words } from './lib/classify.mjs'

const ROUTE_FILES = [
  { source: 'web', file: path.join(WEB_ROOT, 'src/router/routes/webRoutes.ts') },
  { source: 'platform', file: path.join(WEB_ROOT, 'src/router/routes/platformRoutes.ts') }
]

const DASHBOARD = /dataBoard|dataGovernance|dataSolute|benefitOverview|statistics|overview/i
const FORM = /add|edit|update|create|config|setting|submit|import/i
const DETAIL = /detail|infoManage.*detail|view/i
const DYNAMIC_FORM_TOKENS = new Set(['add', 'edit', 'create', 'update'])

export function classifyRoute(route) {
  const { path: routePath, name, clues, isLayoutComponent } = route
  if (route.hasChildren || isLayoutComponent) return 'layout'

  // 动态编辑页（/patentManage/edit/:id）不能因为「有路径参数」就先归成详情页。
  // 只有名字里出现编辑动作且组件确实有表单时才判 form，避免把纯详情误升成表单。
  if (pathParams(routePath).length) {
    const tokens = words(name)
    if (tokens.some((item) => DYNAMIC_FORM_TOKENS.has(item)) && clues?.elForm) return 'form'
    return 'detail'
  }

  if (DETAIL.test(name) && !clues.searchForm) return 'detail'
  if (FORM.test(name)) return 'form'
  if (clues.searchForm || clues.commonTable || clues.elTable) return 'list'
  if (DASHBOARD.test(routePath) || DASHBOARD.test(name)) return 'dashboard'
  if (clues.elForm) return 'form'
  return 'custom'
}

export function scanRoutes() {
  const records = []
  const seen = new Set()
  for (const { source, file } of ROUTE_FILES) {
    if (!fs.existsSync(file)) throw new Error(`路由文件不存在：${relative(file)}`)
    const routes = parseRouteFile(file)
    for (const route of routes) {
      const clues = componentClues(route.componentFile)
      const base = {
        id: `${source}.${route.name || route.path.replace(/[^A-Za-z0-9]+/g, '_')}`,
        source,
        path: route.path,
        name: route.name,
        title: route.title,
        parentPath: route.parentPath,
        layout: route.layout,
        isLayoutComponent: route.isLayoutComponent,
        component: route.componentFile ? relative(route.componentFile) : '',
        componentFile: route.componentFile,
        params: pathParams(route.path),
        clues,
        line: route.line
      }
      base.pageType = classifyRoute({ ...base, hasChildren: route.hasChildren })
      let id = base.id
      let suffix = 2
      while (seen.has(id)) { id = `${base.id}~${suffix}`; suffix += 1 }
      seen.add(id)
      records.push({ ...base, id })
    }
  }
  return records
}

function stats(records) {
  const pageRoutes = records.filter((item) => item.pageType !== 'layout')
  const componentSet = new Set(pageRoutes.map((item) => item.component).filter(Boolean))
  return {
    total: records.length,
    layout: records.length - pageRoutes.length,
    pages: pageRoutes.length,
    web: records.filter((item) => item.source === 'web').length,
    platform: records.filter((item) => item.source === 'platform').length,
    distinctComponents: componentSet.size,
    dynamic: records.filter((item) => item.params.length).length,
    list: pageRoutes.filter((item) => item.pageType === 'list').length,
    detail: pageRoutes.filter((item) => item.pageType === 'detail').length,
    form: pageRoutes.filter((item) => item.pageType === 'form').length,
    dashboard: pageRoutes.filter((item) => item.pageType === 'dashboard').length,
    custom: pageRoutes.filter((item) => item.pageType === 'custom').length,
    commonTable: records.filter((item) => item.clues.commonTable).length,
    searchForm: records.filter((item) => item.clues.searchForm).length,
    searchAndTable: records.filter((item) => item.clues.searchForm && item.clues.commonTable).length
  }
}

function main() {
  const flags = argValues()
  const id = flags.get('run') || runId()
  const records = scanRoutes()
  const summary = stats(records)
  const dir = runDir(id)
  ensureDir(dir)
  // 生成文件只写仓库相对路径；componentFile 仅作为进程内扫描用的绝对路径，不落盘。
  const portable = records.map(({ componentFile, ...rest }) => rest)
  writeJson(path.join(siteConfigDir(), 'routes.generated.json'), { generatedAt: new Date().toISOString(), summary, routes: portable })
  writeJson(path.join(dir, 'route-scan.json'), { generatedAt: new Date().toISOString(), files: ROUTE_FILES.map((item) => relative(item.file)), summary })

  const baselineFile = path.join(siteConfigDir(), 'route-baseline.json')
  const baseline = readJson(baselineFile, null)
  if (!baseline) {
    writeJson(baselineFile, { note: '首次扫描生成，人工确认后冻结', ...summary })
  }
  const diffs = []
  if (baseline && !flags.get('no-baseline')) {
    for (const key of ['total', 'web', 'platform', 'pages', 'distinctComponents', 'dynamic']) {
      if (typeof baseline[key] === 'number' && baseline[key] !== summary[key]) diffs.push({ key, baseline: baseline[key], actual: summary[key] })
    }
  }
  console.log(JSON.stringify({ summary, baseline: baseline ? { total: baseline.total, web: baseline.web, platform: baseline.platform, pages: baseline.pages, distinctComponents: baseline.distinctComponents, dynamic: baseline.dynamic } : null, diffs, output: relative(path.join(siteConfigDir(), 'routes.generated.json')) }, null, 2))
  if (diffs.length) {
    console.error('路由数量与基线不一致：请人工确认后再冻结基线（确认无误可加 --no-baseline 或更新 route-baseline.json）')
    process.exitCode = 1
  }
}

if (process.argv[1] && process.argv[1].endsWith('scan-routes.mjs')) main()
