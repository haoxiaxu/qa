import { test } from 'node:test'
import assert from 'node:assert/strict'
import { join } from 'node:path'
import { WEB_ROOT } from '../site/lib/util.mjs'
import { parseRouteFile, stripComments } from '../site/lib/route-parse.mjs'
import { scanRoutes } from '../site/scan-routes.mjs'

test('去注释保留行数与字符串', () => {
  const source = "path: '/a', // 注释\n/* 块注释 */ name: 'x'"
  const stripped = stripComments(source)
  assert.equal(stripped.split('\n').length, source.split('\n').length)
  assert.ok(stripped.includes("'/a'"))
  assert.ok(!stripped.includes('块注释'))
})

test('两份路由文件的页面数量与基线一致', () => {
  const web = parseRouteFile(join(WEB_ROOT, 'src/router/routes/webRoutes.ts'))
  const platform = parseRouteFile(join(WEB_ROOT, 'src/router/routes/platformRoutes.ts'))
  const webPages = web.filter((item) => !item.hasChildren).length
  const platformPages = platform.filter((item) => !item.hasChildren).length
  assert.equal(webPages, 16, '前台页面应为 16 条（不含 layout 容器）')
  assert.equal(platformPages, 90, '平台页面应为 90 条（不含 layout 容器）')
  assert.equal(webPages + platformPages, 106)
  // 被注释掉的路由块不得进入结果（例如 promotionManageCollection）。
  assert.ok(!web.some((item) => item.path.includes('promotionManageCollection')))
})

test('全站扫描：106 页面 / 95 组件 / 26 动态路由', () => {
  const records = scanRoutes()
  const pages = records.filter((item) => item.pageType !== 'layout')
  assert.equal(pages.length, 106)
  assert.equal(new Set(pages.map((item) => item.component).filter(Boolean)).size, 95)
  assert.equal(records.filter((item) => item.params.length > 0).length, 26)
  assert.equal(records.filter((item) => item.clues.commonTable).length, 36)
  assert.equal(records.filter((item) => item.clues.searchForm).length, 25)
  assert.equal(records.filter((item) => item.clues.searchForm && item.clues.commonTable).length, 23)
})
