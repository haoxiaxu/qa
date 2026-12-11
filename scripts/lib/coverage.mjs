/**
 * 覆盖口径计算 —— 四个率分开统计，避免「需求都有关联用例」被读成「功能都验证过」。
 *
 * 指标定义（与 docs/改造方案-20261207.md 一致）：
 *   设计关联率 = 被任一条用例引用的需求数 / 需求总数
 *   实现率     = 已实现用例编号数 / 设计用例编号数
 *   执行率     = 已实现用例中真正跑过（PASS/FAIL）的编号数 / 已实现编号数
 *   通过率     = PASS /（PASS + FAIL），只统计已实现用例
 *
 * 「关键缺口」单列：需求索引里 priority=高 的需求，若没有任何**已实现**用例覆盖，
 * 说明它仍停在骨架阶段，不能算已验证。
 *
 * 本模块只读文件，不写盘；CLI 与 release-gate 共用同一份计算，避免两处口径漂移。
 */
import fs from 'node:fs'
import path from 'node:path'
import { expandCatalog, paramStats, catalogAssertPredicate } from './catalog.mjs'
import { scanSpecs, summarize } from './implemented.mjs'
// 与 check-traceability 共用同一份需求索引加载口径：旧 docs/requirements/index.json
// 被治理快照取代后，发布门禁的覆盖口径不能因为「文件不在」而整条中断。
import { loadRequirementIndex } from './trace.mjs'

function readJson(file, fallback = null) {
  if (!fs.existsSync(file)) return fallback
  return JSON.parse(fs.readFileSync(file, 'utf8'))
}

export function computeCoverage({ root, version }) {
  const index = loadRequirementIndex(root)
  if (!index) throw new Error('缺少需求索引：既没有 docs/requirements/index.json，也没有治理快照 versions/<版本>/index.json')
  const resultsDoc = readJson(path.join(root, 'docs', `results-${version}.json`))
  const cases = expandCatalog()
  const scan = scanSpecs(path.join(root, 'specs'), { catalogAssert: catalogAssertPredicate() })
  const impl = summarize(scan)
  const implemented = new Set(impl.implementedIds)

  const linked = new Set()
  const linkedImplemented = new Set()
  const moduleRows = new Map()

  for (const c of cases) {
    const row = moduleRows.get(c.prefix) || {
      prefix: c.prefix,
      module: c.module,
      cases: 0,
      implemented: 0,
      executed: 0,
      passed: 0,
      failed: 0,
      keyGaps: 0
    }
    row.cases += 1
    const isImpl = implemented.has(c.id)
    if (isImpl) row.implemented += 1

    for (const r of c.reqs || []) {
      linked.add(r)
      if (isImpl) linkedImplemented.add(r)
    }
    moduleRows.set(c.prefix, row)
  }

  const executed = []
  const passed = []
  const failed = []
  const skipped = []
  const notRun = []
  for (const id of implemented) {
    const r = resultsDoc?.cases?.[id]?.result || 'NOT_RUN'
    if (r === 'PASS') {
      passed.push(id)
      executed.push(id)
    } else if (r === 'FAIL') {
      failed.push(id)
      executed.push(id)
    } else if (r === 'SKIP') {
      skipped.push(id)
    } else {
      notRun.push(id)
    }
    const prefix = id.split('-')[0]
    const row = moduleRows.get(prefix)
    if (row) {
      if (r === 'PASS') {
        row.executed += 1
        row.passed += 1
      } else if (r === 'FAIL') {
        row.executed += 1
        row.failed += 1
      }
    }
  }

  const requirements = index.requirements || []
  const totalReqs = requirements.length
  const keyRequirements = requirements.filter((r) => String(r.priority || '').trim() === '高')
  const keyGaps = keyRequirements
    .filter((r) => !linkedImplemented.has(r.id))
    .map((r) => ({
      id: r.id,
      section: r.section,
      sectionTitle: r.sectionTitle,
      text: String(r.text || '').slice(0, 80),
      linked: linked.has(r.id)
    }))

  for (const gap of keyGaps) {
    const prefixes = new Set(cases.filter((c) => (c.reqs || []).includes(gap.id)).map((c) => c.prefix))
    for (const prefix of prefixes) {
      const row = moduleRows.get(prefix)
      if (row) row.keyGaps += 1
    }
  }

  const p0Cases = cases.filter((c) => c.prio === 'P0')
  const p0Implemented = p0Cases.filter((c) => implemented.has(c.id))
  const ps = paramStats(cases)

  const pct = (a, b) => (b ? Number(((a / b) * 100).toFixed(1)) : 0)

  return {
    version,
    at: new Date().toISOString(),
    requirements: {
      total: totalReqs,
      linked: linked.size,
      unlinked: totalReqs - linked.size,
      linkRate: pct(linked.size, totalReqs),
      keyTotal: keyRequirements.length,
      keyGaps: keyGaps.length,
      keyGapList: keyGaps
    },
    cases: {
      total: cases.length,
      instances: ps.instances,
      implemented: implemented.size,
      suspended: cases.length - implemented.size,
      implementationRate: pct(implemented.size, cases.length),
      p0Total: p0Cases.length,
      p0Implemented: p0Implemented.length,
      p0ImplementationRate: pct(p0Implemented.length, p0Cases.length)
    },
    execution: {
      executed: executed.length,
      pass: passed.length,
      fail: failed.length,
      skipped: skipped.length,
      notRun: notRun.length,
      executionRate: pct(executed.length, implemented.size),
      passRate: pct(passed.length, passed.length + failed.length)
    },
    byModule: [...moduleRows.values()].sort((a, b) => b.cases - a.cases),
    failIds: failed.sort(),
    notRunIds: notRun.sort()
  }
}

export function formatCoverage(cov) {
  const { requirements: r, cases: c, execution: e } = cov
  const lines = []
  lines.push(`覆盖口径 · ${cov.version}`)
  lines.push(
    `  需求 ${r.total} 条：设计关联 ${r.linked}（${r.linkRate}%），未关联 ${r.unlinked}，` +
      `关键（高优先级）${r.keyTotal} 条，其中无已实现用例 ${r.keyGaps} 条`
  )
  lines.push(
    `  用例 ${c.total} 条 / ${c.instances} 实例：已实现 ${c.implemented}（${c.implementationRate}%），` +
      `未实现 ${c.suspended}；P0 已实现 ${c.p0Implemented}/${c.p0Total}（${c.p0ImplementationRate}%）`
  )
  lines.push(
    `  已实现执行 ${e.executed}/${c.implemented}（${e.executionRate}%）；` +
      `通过 ${e.pass}（${e.passRate}%），失败 ${e.fail}，跳过 ${e.skipped}，未跑 ${e.notRun}`
  )
  lines.push('')
  lines.push('  按模块：')
  lines.push('    模块      用例  已实现  已执行  通过  失败  关键缺口')
  for (const m of cov.byModule) {
    lines.push(
      `    ${m.prefix.padEnd(9)} ${String(m.cases).padStart(4)} ${String(m.implemented).padStart(6)} ` +
        `${String(m.executed).padStart(6)} ${String(m.passed).padStart(5)} ${String(m.failed).padStart(5)} ` +
        `${String(m.keyGaps).padStart(7)}`
    )
  }
  if (r.keyGapList.length) {
    lines.push('')
    lines.push('  关键缺口（高优先级需求，仍无已实现用例）：')
    for (const g of r.keyGapList.slice(0, 10)) {
      lines.push(`    ${g.id} [${g.section}] ${g.text}${g.linked ? '（仅骨架关联）' : '（无用例）'}`)
    }
    if (r.keyGapList.length > 10) lines.push(`    ……另有 ${r.keyGapList.length - 10} 条`)
  }
  return lines.join('\n')
}

/** 生成可直接落盘的 Markdown 版本 */
export function coverageMarkdown(cov) {
  const { requirements: r, cases: c, execution: e } = cov
  const rows = cov.byModule
    .map(
      (m) =>
        `| ${m.module}（${m.prefix}） | ${m.cases} | ${m.implemented} | ${m.executed} | ${m.passed} | ${m.failed} | ${m.keyGaps} |`
    )
    .join('\n')
  const gaps = r.keyGapList.length
    ? r.keyGapList
        .map((g) => `| ${g.id} | ${g.section} | ${g.text} | ${g.linked ? '仅骨架关联' : '无用例'} |`)
        .join('\n')
    : '| - | - | 无 | - |'
  return `# 覆盖口径报告 · ${cov.version}

生成时间：${cov.at}

## 四个率

| 指标 | 数值 | 定义 |
|---|---|---|
| 设计关联率 | ${r.linkRate}%（${r.linked}/${r.total}） | 被任一条用例引用的需求数 / 需求总数 |
| 实现率 | ${c.implementationRate}%（${c.implemented}/${c.total}） | 已实现用例编号数 / 设计用例编号数 |
| 执行率 | ${e.executionRate}%（${e.executed}/${c.implemented}） | 已实现用例中跑出 PASS/FAIL 的比例 |
| 通过率 | ${e.passRate}%（${e.pass}/${e.pass + e.fail}） | PASS /（PASS + FAIL） |

- 参数化实例：${c.instances} 个。
- P0 用例实现：${c.p0Implemented}/${c.p0Total}（${c.p0ImplementationRate}%）。
- 已实现用例中：失败 ${e.fail}，跳过 ${e.skipped}，未跑 ${e.notRun}。

## 按模块

| 模块 | 用例 | 已实现 | 已执行 | 通过 | 失败 | 关键缺口 |
|---|---:|---:|---:|---:|---:|---:|
${rows}

## 关键缺口

高优先级需求共 ${r.keyTotal} 条，其中 ${r.keyGaps} 条仍无已实现用例。

| 需求 | 章节 | 内容 | 关联状态 |
|---|---|---|---|
${gaps}
`
}
