/**
 * 可维护性体检：按《可维护性与成本评估方案-v1.8.0》§3 的 9 项指标自动采集。
 *
 * 用法：
 *   node scripts/audit-maintainability.mjs            # 输出 docs/maintainability-report.json
 *   node scripts/audit-maintainability.mjs --verbose  # 打印各指标原始计数与样本
 *
 * 设计原则：所有指标只用静态代码 + git 历史 + 清单文件，不依赖人工打分；
 * 打分公式写在 definitions 里，报告里原样输出，便于复核与季度重测。
 */
import fs from 'node:fs'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { expandCatalog } from './lib/catalog.mjs'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const VERBOSE = process.argv.includes('--verbose')

const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8')
const exists = (p) => fs.existsSync(path.join(ROOT, p))

function walk(dir, filter, out = []) {
  const abs = path.join(ROOT, dir)
  if (!fs.existsSync(abs)) return out
  for (const entry of fs.readdirSync(abs, { withFileTypes: true })) {
    const rel = dir.split(path.sep).join('/') + '/' + entry.name
    if (entry.isDirectory()) walk(rel, filter, out)
    else if (filter.test(entry.name)) out.push(rel)
  }
  return out
}

const count = (text, re) => (text.match(re) || []).length
const clamp = (v, lo = 0, hi = 5) => Math.max(lo, Math.min(hi, v))
const r1 = (v) => Math.round(v * 10) / 10
const pct = (a, b) => r1((a / (b || 1)) * 100) / 100

// ---------- 文件集合 ----------
const specOnly = walk('specs', /\.spec\.ts$/)
const pageFiles = walk('src/pages', /\.ts$/)
const srcFiles = walk('src', /\.ts$/)
const scriptFiles = walk('scripts', /\.mjs$/)

const specText = Object.fromEntries(specOnly.map((f) => [f, read(f)]))
const pageText = Object.fromEntries(pageFiles.map((f) => [f, read(f)]))
const themes = {
  specs: Object.values(specText).join('\n'),
  pages: Object.values(pageText).join('\n'),
  src: srcFiles.map(read).join('\n'),
  scripts: scriptFiles.map(read).join('\n')
}

// ---------- M1 分层完备度 ----------
const UI_CALL = /\.(locator|getByRole|getByText|getByTestId|getByPlaceholder)\(/g
const uiSpecs = specOnly.filter((f) => UI_CALL.test(specText[f]) || /\.(click|fill|press|hover)\(/.test(specText[f]))
const pomSpecs = uiSpecs.filter((f) => /from ['"][^'"]*src\/pages['"]/.test(specText[f]))
const bareLocators = count(themes.specs, UI_CALL)
const pomLocators = count(themes.pages, UI_CALL)
const M1 = {
  uiSpecs: uiSpecs.length,
  pomSpecs: pomSpecs.length,
  pomCoverage: pct(pomSpecs.length, uiSpecs.length),
  bareLocators,
  pomLocators,
  bareShare: pct(bareLocators, bareLocators + pomLocators),
  formula: '5 * (0.5 * POM覆盖率 + 0.5 * (1 - 裸定位占比))',
  score: r1(clamp(5 * (0.5 * (pomSpecs.length / (uiSpecs.length || 1)) + 0.5 * (1 - bareLocators / (bareLocators + pomLocators || 1)))))
}

// ---------- M2 定位器稳定性 ----------
// 逐个交互点分类：strong=testid/role 断言属性；weak=文案/placeholder/模糊 class；medium=其余（自有 class、role+文案名）
const locatorSites = []
for (const [file, text] of Object.entries({ ...pageText, ...specText })) {
  text.split('\n').forEach((line, i) => {
    const t = line.trim()
    if (t.startsWith('//') || t.startsWith('*') || t.startsWith('/*')) return
    if (!/\b(?:page|dialog|this\.page|frame)\b.*\.(locator|getByRole|getByText|getByTestId|getByPlaceholder)\(/.test(t)) return
    if (/(?:api|expect)\./.test(t)) return
    let kind = 'medium'
    if (/data-testid|getByTestId|\[role="|\[role='/.test(t)) kind = 'strong'
    else if (/getByText|getByPlaceholder|placeholder|hasText|hasNotText|\[class\*=|el-carousel|el-tabs/.test(t)) kind = 'weak'
    locatorSites.push({ file, line: i + 1, kind, text: t.slice(0, 110) })
  })
}
const kinds = { strong: 0, medium: 0, weak: 0 }
for (const s of locatorSites) kinds[s.kind]++
const M2 = {
  sites: locatorSites.length,
  ...kinds,
  weakShare: pct(kinds.weak, locatorSites.length),
  formula: '(strong*5 + medium*3 + weak*1) / 交互点总数',
  score: r1(clamp((kinds.strong * 5 + kinds.medium * 3 + kinds.weak * 1) / (locatorSites.length || 1))),
  // 全量输出，便于逐条整改复核
  weakSamples: locatorSites.filter((s) => s.kind === 'weak')
}

// ---------- M3 契约集中度 ----------
const encCalls = count(themes.specs, /\bapi\.\w+\(/g) + count(themes.specs, /\bapi\.\w+\.\w+\(/g)
const rawPaths = count(themes.specs, /['"`]\/api\//g)
const rawRequest = count(themes.specs, /\b(?:request|fetch)\s*\(/g)
const M3 = {
  encapsulatedCalls: encCalls,
  hardcodedPaths: rawPaths,
  directRequest: rawRequest,
  formula: '5 * 封装调用 / (封装调用 + 硬编码路径 + 2*直连请求)',
  score: r1(clamp((5 * encCalls) / (encCalls + rawPaths + rawRequest * 2 || 1)))
}
// 0 分不是缺陷，是「分母为 0」：spec 目前是从清单派生的待实现骨架，还没有真实调用。
// 用例体写起来之后这个分数会自己恢复，审计不因此报错。
if (encCalls + rawPaths + rawRequest === 0) M3.note = 'spec 尚未实现真实调用，契约集中度暂不可测'

// ---------- M4 断言复用率 ----------
// 改为按共享断言目录的导出名自动识别：spec 内调用这些函数即算共享断言，新增函数无需改脚本。
// 2026-12-01：断言包从 src/assertions/content.ts 拆到 src/capabilities/{assertions,block-assertions}.ts
// 扫描范围改为 src/capabilities，同时保留 src/assertions 以兼容后续可能重新引入的目录。
const ASSERTION_DIRS = ['src/capabilities', 'src/assertions'].filter((d) => exists(d))
const localExpects = count(themes.specs, /expect(?:\.soft)?\s*\(/g)
const assertionFns = [
  ...new Set(
    ASSERTION_DIRS.flatMap((d) => walk(d, /\.ts$/)).flatMap((f) =>
      [...read(f).matchAll(/export (?:async )?function (\w+)/g)].map((m) => m[1])
    )
  )
].filter((n) => /^expect/.test(n))
const legacySharedRe = /\.(?:expectCapability|expectStructured|expectBlocks|expectMetric|expectSection)\(/g
const assertionCallRe = assertionFns.length ? new RegExp(`\\b(?:${assertionFns.join('|')})\\(`, 'g') : null
const sharedCalls = count(themes.specs, legacySharedRe) + (assertionCallRe ? count(themes.specs, assertionCallRe) : 0)
const helperExpects = count(themes.src, /expect(?:\.soft)?\s*\(/g)
const M4 = {
  localExpects,
  sharedAssertionCalls: sharedCalls,
  sharedAssertionFns: assertionFns,
  helperExpectsInSrc: helperExpects,
  sharedShare: pct(sharedCalls, sharedCalls + localExpects),
  formula: '5 * 共享断言调用 / (共享断言调用 + spec 内断言)',
  score: r1(clamp((5 * sharedCalls) / (sharedCalls + localExpects || 1)))
}
if (sharedCalls + localExpects === 0) M4.note = 'spec 尚未写断言，断言复用率暂不可测'

// ---------- M5 数据隔离 ----------
const allCode = themes.specs + themes.src + themes.scripts
// 写用例是否落地：以 @write 标签为准（通用）。
// 历史：原来只认 `@news-write|news.publish|/news/addNews`，是 1.8.0 资讯发布场景的专用判断；
const writeSpecs = specOnly.filter((f) => /@write\b/.test(specText[f]))
const hasNewsWrite = specOnly.some((f) => /@news-write|news\.publish|\/news\/addNews/.test(specText[f]))
const checks = {
  prefixNamespace: /【QA[-\d]|QA\d{3}|RUN_ID/.test(allCode),
  baselineSnapshot: /COUNT\(\*\)|GROUP_CONCAT|MD5\(/i.test(allCode),
  logicalDelete: /del_flag/.test(allCode),
  noPhysicalDelete: !/DELETE\s+FROM/i.test(allCode)
}
const writeSpecsPresent = writeSpecs.length > 0 || hasNewsWrite
const M5 = {
  checks,
  writeSpecsPresent,
  writeSpecs: writeSpecs.length,
  formula: '四项机制各 1.25 分；写操作用例未落地时封顶 3.5（设计有、未验证）',
  score: r1(clamp((Object.values(checks).filter(Boolean).length / 4) * 5, 0, writeSpecsPresent ? 5 : 3.5))
}

// ---------- M6 追溯完备度 ----------
// 现在直接读**唯一真源**：config/case-catalog.mjs 展开后的用例 + 需求索引，
// 复用 check-traceability 的判定口径，避免审计和门禁各算一套。
const M6 = (() => {
  try {
    const index = JSON.parse(read('docs/requirements/index.json'))
    const waiversDoc = exists('docs/requirement-waivers.json')
      ? JSON.parse(read('docs/requirement-waivers.json'))
      : { waivers: {} }
    const cases = expandCatalog()
    const waivers = waiversDoc.waivers || {}
    const covered = new Set(cases.flatMap((c) => c.reqs))
    const units = (index.requirements || []).map((r) => r.id)
    const gap = units.filter((id) => !covered.has(id) && !(id in waivers))
    return {
      cases: cases.length,
      requirementUnits: units.length,
      coveredUnits: units.filter((id) => covered.has(id)).length,
      waivedUnits: units.filter((id) => id in waivers && !covered.has(id)).length,
      uncoveredUnits: gap.length,
      coverage: pct(units.length - gap.length, units.length),
      formula: '5 * 需求单元覆盖率（覆盖 + 已登记豁免）/ 需求单元总数',
      score: r1(clamp(5 * ((units.length - gap.length) / (units.length || 1))))
    }
  } catch (err) {
    return { error: String(err && err.message), formula: '读取用例清单/需求索引失败', score: 0 }
  }
})()

// ---------- M7 门禁自动化率 ----------
const GATE_SOURCES = ['scripts/lib/gate-core.mjs', 'scripts/release-gate.mjs']
const failMessages = []
for (const f of GATE_SOURCES) {
  if (!exists(f)) continue
  for (const m of read(f).matchAll(/(?:fail|block)\(\s*[`'"]([^`'"]{6,})/g)) failMessages.push(m[1])
}
const hardRules = new Set(failMessages.map((s) => s.slice(0, 24))).size
// 台账按「未退役的版本文件」合并读取。无后缀的 known-failures.json / known-skips.json
const RETIRED_LEDGER_VERSIONS = new Set(['1.8.0'])
const ledgerFiles = walk('docs', /^known-(failures|skips)-\d+\.\d+\.\d+(?:-[a-z0-9]+)?\.json$/).filter((f) => {
  const m = f.match(/known-(?:failures|skips)-(\d+\.\d+\.\d+(?:-[a-z0-9]+)?)\.json/)
  return m && !RETIRED_LEDGER_VERSIONS.has(m[1])
})
const ledgerField = (kind, field) =>
  ledgerFiles
    .filter((f) => f.includes(`known-${kind}-`))
    .reduce((acc, f) => {
      try {
        return acc.concat(JSON.parse(read(f))[field] || [])
      } catch {
        return acc
      }
    }, [])
const dedupeById = (arr) => [...new Map(arr.filter((x) => x && x.id).map((x) => [x.id, x])).values()]
const failureItems = ledgerField('failures', 'failures')
const defectItems = ledgerField('failures', 'knownDefects')
const skipItems = ledgerField('skips', 'skips')
const knownItems = dedupeById([...failureItems, ...defectItems, ...skipItems])
const withExpiry = knownItems.filter((x) => x.expires)
const M7 = {
  hardRules,
  gateSources: GATE_SOURCES.filter((f) => exists(f)),
  ledgerFiles,
  knownFailures: failureItems.length,
  knownDefects: defectItems.length,
  knownSkips: skipItems.length,
  knownWithExpiry: withExpiry.length,
  expiryCoverage: pct(withExpiry.length, knownItems.length),
  formula: 'min(5, 硬阻断规则数) * 0.6 + 5 * 到期覆盖率 * 0.4',
  score: r1(clamp(Math.min(5, hardRules) * 0.6 + 5 * (withExpiry.length / (knownItems.length || 1)) * 0.4))
}

// ---------- M8 变更成本 ----------
const gitBins = [process.env.GIT_BIN, 'git'].filter(Boolean)
const git = (args) => {
  for (const bin of gitBins) {
    const r = spawnSync(bin, args, { cwd: ROOT, encoding: 'utf8' })
    if (r.status === 0) return r.stdout
  }
  return ''
}
const logRaw = git(['log', '--since=30.days.ago', '--name-only', '--pretty=format:@@%H|%ad|%s', '--date=short'])
const commits = []
for (const block of logRaw.split('@@').filter(Boolean)) {
  const lines = block.split('\n')
  const files = lines.slice(1).map((s) => s.trim()).filter(Boolean)
  commits.push({ head: lines[0].slice(0, 50), files })
}
const commitsWithSpecs = commits.filter((c) => c.files.some((f) => /^specs\//.test(f)))
const specFileCounts = commitsWithSpecs.map((c) => c.files.filter((f) => /^specs\//.test(f)).length)
const avgSpecFiles = specFileCounts.length ? r1((specFileCounts.reduce((a, b) => a + b, 0) / specFileCounts.length) * 10) / 10 : 0
const coupling = new Map()
for (const c of commitsWithSpecs) {
  const specs = c.files.filter((f) => /^specs\//.test(f))
  for (let i = 0; i < specs.length; i++)
    for (let j = i + 1; j < specs.length; j++) {
      const key = [specs[i].replace(/^specs\//, ''), specs[j].replace(/^specs\//, '')].sort().join(' + ')
      coupling.set(key, (coupling.get(key) || 0) + 1)
    }
}
const topCoupling = [...coupling.entries()].sort((a, b) => b[1] - a[1]).slice(0, 3)
let m8 = 2
if (commitsWithSpecs.length) m8 = avgSpecFiles > 3 ? 1.5 : avgSpecFiles > 2 ? 2.5 : avgSpecFiles > 1 ? 3.5 : 5
const M8 = {
  commits30d: commits.length,
  commitsTouchingSpecs: commitsWithSpecs.length,
  avgSpecFilesPerCommit: avgSpecFiles,
  maxSpecFilesPerCommit: specFileCounts.length ? Math.max(...specFileCounts) : 0,
  topCoupling: topCoupling.map(([k, v]) => `${k} ×${v}`),
  formula: '平均触碰 spec 数 ≤1→5，≤2→3.5，≤3→2.5，>3→1.5',
  score: r1(m8)
}

// ---------- M9 环境可复现 ----------
const envChecks = {
  docker: exists('Dockerfile') || exists('docker-compose.yml'),
  ci: exists('.github/workflows') || exists('.gitlab-ci.yml') || exists('Jenkinsfile'),
  envTemplate: exists('.env.example'),
  oneCommand: /"test"\s*:|"batch"\s*:/.test(read('package.json')),
  handoffDoc: walk('docs', /交接|handoff|README/i).length > 0
}
const M9 = {
  checks: envChecks,
  formula: '五项机制各 1 分，满分 5',
  score: r1(clamp(Object.values(envChecks).filter(Boolean).length))
}

// ---------- 加权总分 ----------
const weights = { M1: 0.12, M2: 0.18, M3: 0.1, M4: 0.12, M5: 0.08, M6: 0.12, M7: 0.1, M8: 0.1, M9: 0.08 }
const metrics = { M1, M2, M3, M4, M5, M6, M7, M8, M9 }
const weighted = Object.entries(weights).map(([k, w]) => ({ key: k, weight: w, score: metrics[k].score, points: r1(w * metrics[k].score) }))
const total = r1(weighted.reduce((a, b) => a + b.points, 0))
const gapRank = weighted
  .map((w) => ({ key: w.key, weight: w.weight, score: w.score, gap: r1(w.weight * (5 - w.score)) }))
  .sort((a, b) => b.gap - a.gap)

const report = {
  generatedAt: new Date().toISOString(),
  scope: 'qa-automation 测试资产（确认口径：Tier 四层、ρ=20%、工时参数沿用估算）',
  weights,
  metrics,
  weighted,
  total,
  verdict: total < 3 ? '维护成本不可控' : total < 4 ? '可维持但需改造' : '可长期持有',
  gapRank,
  codeSize: {
    specs: specOnly.reduce((a, f) => a + read(f).split('\n').length, 0),
    src: srcFiles.reduce((a, f) => a + read(f).split('\n').length, 0),
    scripts: scriptFiles.reduce((a, f) => a + read(f).split('\n').length, 0)
  }
}

fs.mkdirSync(path.join(ROOT, 'docs'), { recursive: true })
fs.writeFileSync(path.join(ROOT, 'docs', 'maintainability-report.json'), JSON.stringify(report, null, 2), 'utf8')

const pad = (s, n) => String(s).padEnd(n)
console.log('\n指标   权重  得分  加权  缺口')
for (const w of weighted) console.log(`${pad(w.key, 6)}${pad(w.weight, 6)}${pad(w.score, 6)}${pad(w.points, 6)}${r1(w.weight * (5 - w.score))}`)
console.log(`\n总分 ${total} / 5 → ${report.verdict}`)
console.log(`代码规模 specs=${report.codeSize.specs} src=${report.codeSize.src} scripts=${report.codeSize.scripts}`)
if (VERBOSE) {
  console.log('\n--- 原始计数 ---')
  for (const [k, v] of Object.entries(metrics)) console.log(k, JSON.stringify(v))
}
console.log('\n报告：docs/maintainability-report.json')
