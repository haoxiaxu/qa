import fs from 'node:fs'
import path from 'node:path'
import { argValues, readJson, relative, siteConfigDir, writeJson } from './lib/util.mjs'

const QUERY_TAIL = /(page|list|query|search)$/i

function guessMainQuery(apis = []) {
  const candidates = apis.filter((item) => QUERY_TAIL.test(item.url.split('?')[0]))
  const post = candidates.find((item) => item.method === 'post')
  const get = candidates.find((item) => item.method === 'get')
  const picked = post || get
  return picked ? { name: picked.name, url: picked.url, method: picked.method } : null
}

function main() {
  const flags = argValues()
  const routesFile = path.join(siteConfigDir(), 'routes.generated.json')
  const apisFile = path.join(siteConfigDir(), 'apis.generated.json')
  const routes = readJson(routesFile, null)
  const apis = readJson(apisFile, null)
  if (!routes) throw new Error('缺少 routes.generated.json，请先执行 npm run site:scan')
  if (!apis) throw new Error('缺少 apis.generated.json，请先执行 npm run site:scan:api')

  const pagesFile = path.join(siteConfigDir(), 'pages.json')
  const overridesFile = path.join(siteConfigDir(), 'page-overrides.json')
  const previous = flags.get('force') ? null : readJson(pagesFile, null)
  const overrides = readJson(overridesFile, { pages: {} })
  const previousById = new Map((previous?.pages || []).map((item) => [item.id, item]))
  const overrideById = new Map(Object.entries(overrides?.pages || {}))

  const pages = routes.routes.map((route) => {
    const old = previousById.get(route.id) || {}
    const override = overrideById.get(route.id) || {}
    const apisOfPage = (route.apis || []).map((item) => ({ name: item.name, url: item.url.split('?')[0], method: item.method }))
    const mainQuery = Object.prototype.hasOwnProperty.call(override, 'mainQuery')
      ? override.mainQuery
      : (old.mainQuery || guessMainQuery(apisOfPage))
    return {
      id: route.id,
      source: route.source,
      path: route.path,
      title: route.title,
      name: route.name,
      parentPath: route.parentPath,
      pageType: override.pageType || route.pageType,
      component: route.component,
      params: route.params,
      // 菜单与角色只能来自真实登录会话的接口返回，扫描阶段一律 unknown，不猜。
      menuStatus: old.menuStatus || 'unknown',
      roles: old.roles || [],
      sample: old.sample ?? null,
      mainQuery,
      requiredQueries: override.requiredQueries ?? old.requiredQueries ?? [],
      apiCount: apisOfPage.length,
      apis: apisOfPage,
      notes: old.notes || ''
    }
  })

  const missingComponent = pages.filter((item) => item.pageType !== 'layout' && !fs.existsSync(path.join(path.dirname(routesFile), '../../', item.component)))
  const unmatchedDynamic = pages.filter((item) => item.params.length && !item.sample)

  writeJson(pagesFile, {
    note: '页面注册表：自动扫描生成；menuStatus / roles / sample / notes 从旧表保留，pageType / mainQuery / requiredQueries 的人工定点覆盖维护在 page-overrides.json',
    generatedAt: new Date().toISOString(),
    totals: {
      pages: pages.length,
      pageLevel: pages.filter((item) => item.pageType !== 'layout').length,
      layout: pages.filter((item) => item.pageType === 'layout').length,
      withMainQuery: pages.filter((item) => item.mainQuery).length,
      withRequiredQueries: pages.filter((item) => item.requiredQueries?.length).length,
      dynamicWithoutSample: unmatchedDynamic.length
    },
    pages
  })

  console.log(JSON.stringify({
    output: relative(pagesFile),
    totals: {
      pages: pages.length,
      dynamicWithoutSample: unmatchedDynamic.length,
      missingComponent: missingComponent.length
    },
    missingComponent: missingComponent.map((item) => ({ id: item.id, component: item.component }))
  }, null, 2))
  if (missingComponent.length) process.exitCode = 1
}

main()
