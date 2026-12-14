import fs from 'node:fs'
import path from 'node:path'
import {
  QA_ROOT, SERVER_ROOT, WEB_ROOT, argValues, ensureDir, readJson, relative, runId, runDir, siteConfigDir, writeJson
} from './lib/util.mjs'
import { stripComments } from './lib/route-parse.mjs'
import { getRisk, postReadOnly } from './lib/classify.mjs'

function walk(dir, filter, list = []) {
  if (!fs.existsSync(dir)) return list
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) walk(full, filter, list)
    else if (filter(full)) list.push(full)
  }
  return list
}

/** 生成文件不允许出现本机绝对路径：组件路径统一落到 QA_ROOT 相对路径。 */
function componentPath(record) {
  if (record.component) return path.resolve(QA_ROOT, record.component)
  if (record.componentFile) return path.isAbsolute(record.componentFile) ? record.componentFile : path.resolve(QA_ROOT, record.componentFile)
  return ''
}

function portableRoutes(routes) {
  return {
    ...routes,
    routes: routes.routes.map(({ componentFile, ...rest }) => ({ ...rest }))
  }
}

/** 前端 API 定义：`export const name = (...) => defRequest({ url, method })`，按 export 切片避免跨函数误配。 */
function parseFrontendApis(file) {
  const text = stripComments(fs.readFileSync(file, 'utf8'))
  const chunks = text.split(/\nexport\s+(?:const|function)\s+/).slice(1)
  const entries = []
  for (const chunk of chunks) {
    const nameMatch = /^(\w+)/.exec(chunk)
    const urlMatch = /url\s*:\s*['"`]([^'"`]+)['"`]/.exec(chunk)
    const methodMatch = /method\s*:\s*['"`](\w+)['"`]/.exec(chunk)
    if (!urlMatch) continue
    entries.push({
      file: relative(file),
      name: nameMatch ? nameMatch[1] : '',
      url: urlMatch[1],
      method: (methodMatch ? methodMatch[1] : 'get').toLowerCase(),
      hasData: /data\s*:/.test(chunk),
      hasParams: /params\s*:/.test(chunk)
    })
  }
  return entries
}

function parseBackendControllers(root) {
  const entries = []
  for (const file of walk(root, (item) => item.endsWith('Controller.java'))) {
    const text = fs.readFileSync(file, 'utf8')
    const classMapping = /@RequestMapping\s*\(\s*(?:value\s*=\s*)?\{?\s*["']([^"']+)["']/.exec(text)
    const basePath = classMapping ? classMapping[1] : ''
    const methodRe = /@(Get|Post|Put|Delete|Patch)Mapping\s*(?:\(\s*(?:value\s*=\s*)?\{?\s*["']([^"']*)["'])?/g
    let match
    while ((match = methodRe.exec(text))) {
      const http = (match[1] || '').toUpperCase()
      const sub = match[2] || ''
      entries.push({
        file: relative(file),
        controller: path.basename(file, '.java'),
        http,
        url: `${basePath}${sub}`.replace(/\/{2,}/g, '/')
      })
    }
  }
  return entries
}

/** 归一化路径：去 /api 前缀，把 `{id}`、`${id}`、`:id` 统一成 `{}`。 */
function normalizeUrl(url) {
  return url
    .replace(/^\/api(?=\/)/, '')
    .replace(/\$\{[^}]*\}/g, '{}')
    .replace(/\{[^}]*\}/g, '{}')
    .replace(/:[A-Za-z0-9_]+/g, '{}')
    .split('?')[0]
    .toLowerCase()
}

/** 页面组件引用的 API 模块 → 函数名 → 具体接口。 */
function linkPagesToApis(records) {
  const moduleCache = new Map()
  const loadModule = (spec) => {
    if (moduleCache.has(spec)) return moduleCache.get(spec)
    const base = path.join(WEB_ROOT, 'src', spec.replace(/^@\//, ''))
    const candidates = [`${base}.ts`, `${base}/index.ts`, base]
    const hit = candidates.find((item) => fs.existsSync(item) && fs.statSync(item).isFile())
    const entries = hit ? parseFrontendApis(hit) : []
    moduleCache.set(spec, entries)
    return entries
  }
  for (const record of records) {
    const file = componentPath(record)
    if (!file || !fs.existsSync(file)) { record.apis = []; continue }
    const source = stripComments(fs.readFileSync(file, 'utf8'))
    const importRe = /import\s*\{([^}]+)\}\s*from\s*['"](@\/apis\/[^'"]+)['"]/g
    const apis = []
    let match
    while ((match = importRe.exec(source))) {
      const names = match[1].split(',').map((item) => item.trim().split(/\s+as\s+/)[0]).filter(Boolean)
      for (const entry of loadModule(match[2])) {
        if (names.includes(entry.name)) apis.push({ ...entry, module: match[2] })
      }
    }
    record.apis = apis
  }
  return records
}

function main() {
  const flags = argValues()
  const id = flags.get('run') || runId()
  const dir = ensureDir(runDir(id))
  const routesFile = path.join(siteConfigDir(), 'routes.generated.json')
  const routes = readJson(routesFile, null)
  if (!routes) throw new Error('缺少 routes.generated.json，请先执行 npm run site:scan')

  const frontend = walk(path.join(WEB_ROOT, 'src/apis'), (item) => item.endsWith('.ts') && !item.endsWith('.d.ts')).flatMap(parseFrontendApis)
  const backend = parseBackendControllers(path.join(SERVER_ROOT, 'innoachieve-core/src/main/java'))

  const backendByPath = new Map()
  for (const entry of backend) {
    const key = normalizeUrl(entry.url)
    if (!backendByPath.has(key)) backendByPath.set(key, [])
    backendByPath.get(key).push(entry)
  }

  const apis = frontend.map((entry) => {
    const key = normalizeUrl(entry.url)
    const matched = backendByPath.get(key) || []
    const httpMismatch = matched.length > 0 && !matched.some((item) => item.http === entry.method.toUpperCase())
    const risk = entry.method === 'get' ? getRisk(entry.url, entry.name) : (postReadOnly(entry.url, entry.name) ? 'read' : 'write')
    return { ...entry, key, backend: matched.map((item) => ({ controller: item.controller, http: item.http, file: item.file })), httpMismatch, risk }
  })

  const pages = linkPagesToApis(routes.routes)
  const summary = {
    frontendApis: frontend.length,
    backendEndpoints: backend.length,
    matched: apis.filter((item) => item.backend.length).length,
    unmatched: apis.filter((item) => !item.backend.length).length,
    httpMismatch: apis.filter((item) => item.httpMismatch).length,
    getApis: apis.filter((item) => item.method === 'get').length,
    postApis: apis.filter((item) => item.method === 'post').length,
    dangerGets: apis.filter((item) => item.method === 'get' && item.risk === 'danger').length,
    suspectGets: apis.filter((item) => item.method === 'get' && item.risk === 'suspect').length,
    readPosts: apis.filter((item) => item.method === 'post' && item.risk === 'read').length,
    pagesWithApis: pages.filter((item) => item.apis.length).length,
    pagesWithoutApis: pages.filter((item) => item.pageType !== 'layout' && !item.apis.length).length
  }

  writeJson(path.join(siteConfigDir(), 'apis.generated.json'), { generatedAt: new Date().toISOString(), summary, apis })
  writeJson(path.join(siteConfigDir(), 'routes.generated.json'), portableRoutes(routes))
  writeJson(path.join(dir, 'api-scan.json'), {
    generatedAt: new Date().toISOString(),
    summary,
    dangerGets: apis.filter((item) => item.risk === 'danger'),
    suspectGets: apis.filter((item) => item.method === 'get' && item.risk === 'suspect'),
    mismatches: apis.filter((item) => item.httpMismatch),
    pagesWithoutApis: pages.filter((item) => item.pageType !== 'layout' && !item.apis.length).map((item) => ({ id: item.id, path: item.path, type: item.pageType })),
    backendWithoutFrontend: backend.filter((item) => !apis.some((api) => api.key === normalizeUrl(item.url))).length
  })
  console.log(JSON.stringify({ summary, output: relative(path.join(siteConfigDir(), 'apis.generated.json')) }, null, 2))
}

main()
