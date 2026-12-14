import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { join } from 'node:path'
import { QA_ROOT, WEB_ROOT } from '../site/lib/util.mjs'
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

test('meta.title 能从被抹平的路由块里正确提取', () => {
  const web = parseRouteFile(join(WEB_ROOT, 'src/router/routes/webRoutes.ts'))
  const platform = parseRouteFile(join(WEB_ROOT, 'src/router/routes/platformRoutes.ts'))
  assert.equal(web.find((item) => item.name === 'AIAssitant')?.title, 'AI助手')
  assert.equal(web.find((item) => item.name === 'achievementfair')?.title, '成果集市')
  assert.equal(platform.find((item) => item.name === 'PatentEdit')?.title, '编辑专利')
  assert.equal(platform.find((item) => item.name === 'UserInfo')?.title, '个人中心')
  // 106 个业务页面必须都有标题；只有两个 layout 根块允许没有 title
  assert.equal(web.filter((item) => !item.hasChildren && !item.title).length, 0)
  assert.equal(platform.filter((item) => !item.hasChildren && !item.title).length, 0)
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
  assert.equal(records.filter((item) => item.pageType === 'layout').length, 2)
})

test('动态编辑表单不再自动归为详情页', () => {
  const records = scanRoutes()
  const byId = new Map(records.map((item) => [item.id, item]))
  for (const id of [
    'platform.PatentEdit', 'platform.PaperEdit', 'platform.StandardEdit', 'platform.CopyrightEdit',
    'platform.AwardEdit', 'platform.ThreeTopEdit', 'platform.ListEdit', 'platform.ResearchEdit',
    'platform.ActivityListEdit'
  ]) {
    assert.equal(byId.get(id)?.pageType, 'form', `${id} 应为 form`)
  }
  // 纯详情页不能被误升级
  assert.equal(byId.get('platform.BusinessFinish')?.pageType, 'detail')
  assert.equal(byId.get('platform.Flowconfig')?.pageType, 'detail')
  const pages = records.filter((item) => item.pageType !== 'layout')
  assert.equal(pages.filter((item) => item.pageType === 'form').length, 32)
  assert.equal(pages.filter((item) => item.pageType === 'detail').length, 26)
})

test('生成文件不保留本机绝对路径', () => {
  for (const file of ['routes.generated.json', 'pages.json', 'apis.generated.json']) {
    const full = path.join(QA_ROOT, 'config/site', file)
    const text = fs.readFileSync(full, 'utf8')
    assert.equal(/[A-Za-z]:\\\\/.test(text), false, `${file} 不应包含 Windows 绝对路径`)
    assert.equal(/[A-Za-z]:\//.test(text), false, `${file} 不应包含盘符路径`)
  }
  const routes = JSON.parse(fs.readFileSync(path.join(QA_ROOT, 'config/site/routes.generated.json'), 'utf8'))
  assert.equal(routes.routes.some((item) => 'componentFile' in item), false)
  assert.equal(routes.routes.some((item) => path.isAbsolute(item.component || '')), false)
})