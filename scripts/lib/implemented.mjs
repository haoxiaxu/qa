/**
 * 「用例是否已实现」的**唯一判定入口**。
 *
 * 口径（改这里就等于改全局，改之前先跑 `--list` 看名单）：
 *   suspended   用例体内出现 blocked.*（需求缺口/样本缺失/已知缺陷/定位漂移）或 test.fixme/test.skip
 *               → 无论后面还写了什么断言，都算挂起。防「先 blocked 再补一句断言」两头讨好。
 *   hasAssertion 体内有 must / should / sanity 三族断言（形如 mustEqual(...)），
 *               或 await expect / await expectXxx（封装断言），
 *               或 runAiCase / runAiUiCase / runMarketCase / runPromotionCase
 *               （三页面统一的 expected 业务断言入口；断言实现集中在 case-oracle.ts）
 *   implemented = !suspended && hasAssertion
 *               「写了断言且没挂起」才算已实现；骨架和挂起都不是已实现。
 
 */

import fs from 'node:fs'
import path from 'node:path'

/**
 * 用例声明行：`test('...')` / `apiTest('...')` / `test.fixme('...')` / `test.describe('...')`。
 *
 * 必须带引号：体内 `test.fixme(true, '...')` 的调用不算声明行，否则一个用例会被切成两段。
 * 必须兼容 `xxxTest(`：参数化用例是 `for (const p of PARAMS) { test(...) }`，
 */
const DECL = /^\s*(?:test|[A-Za-z_$][\w$]*Test)(?:\.(?:describe|only|fail|skip|fixme))?\s*\(\s*([`'"])([^`'"]*)\1/

/** 挂起判定：blocked.* 或 test.fixme / test.skip */
const SUSPENDED = /\bblocked\.(?:notImplemented|missingSample|knownDefect|locatorDrift)\s*\(|\btest\.(?:fixme|skip)\s*\(/

/** 挂起类型，用于分类报数 */
const SUSPEND_KIND = /\bblocked\.(notImplemented|missingSample|knownDefect|locatorDrift)\s*\(/

/**
 * 断言：三族封装 + Playwright 自动等待（含跨行的 `await expect\n .poll(...)`）+ 自研封装（expectIntentDialog 这类）
 * + 语义断言执行入口（run<Ui|Api>Assertion）。
 *
 */
const ASSERT_CALL =
  /\b(?:must|should|sanity)[A-Z]\w*\s*\(|\bawait\s+expect\b|\bawait\s+expect[A-Z]\w*\s*\(|\brun(?:Ai|AiUi|Market|Promotion)Case\s*\(/g
/** 委托式断言：run<Ui|Api>Assertion(<夹具>, [await] caseById('<编号>'), testInfo) */
const DELEGATED_CALL = /\brun(?:Ui|Api)Assertion\s*\(\s*\w+\s*,\s*(?:await\s+)?caseById\(\s*(['"])([A-Z]{2,10}-\d{2,3})\1\s*(?:,\s*p\.key\s*)?\)/g
const MUST_CALL = /\bmust[A-Z]\w*\s*\(/g

export function walkSpecs(dir) {
  const out = []
  if (!fs.existsSync(dir)) return out
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, ent.name)
    if (ent.isDirectory()) out.push(...walkSpecs(full))
    else if (ent.name.endsWith('.spec.ts')) out.push(full)
  }
  return out.sort()
}

/**
 * 从源码切出用例块。没有编号的声明（describe 分组行）直接丢弃：
 * 它们不参与覆盖率分母，留在名单里只会制造「多出一条用例」的错觉。
 */
export function readCases(source, file = '') {
  const lines = source.split(/\r?\n/)
  const starts = []
  lines.forEach((line, i) => {
    const m = DECL.exec(line)
    if (m) starts.push({ i, title: m[2], decl: line })
  })
  const cases = []
  for (let k = 0; k < starts.length; k++) {
    const from = starts[k].i
    const to = k + 1 < starts.length ? starts[k + 1].i : lines.length
    const body = lines.slice(from, to).join('\n')
    const id = /\b([A-Z]{2,10}-\d{2,3})\b/.exec(starts[k].title)?.[1] || ''
    if (!id) continue
    cases.push({ id, title: starts[k].title, file, startLine: from + 1, endLine: to, body })
  }
  return cases
}

function countCalls(text, re) {
  let n = 0
  for (const _ of text.matchAll(re)) n += 1
  return n
}

/** 去掉整行注释后再判断言，避免「注释掉的断言」被当成已实现 */
function stripComments(text) {
  return text
    .split(/\r?\n/)
    .filter((line) => {
      const t = line.trim()
      return !(t.startsWith('//') || t.startsWith('*') || t.startsWith('/*'))
    })
    .join('\n')
}

export function classifyCase(body, catalogAssert) {
  const code = stripComments(body)
  const suspended = SUSPENDED.test(code)
  const suspendKind = SUSPEND_KIND.exec(code)?.[1] || (/\btest\.(?:fixme|skip)\s*\(/.test(code) ? 'skeleton' : '')
  let assertionCount = countCalls(code, ASSERT_CALL)

  // 委托式断言：解释器确实会跑，但前提是清单里这条用例带 assert。
  // 缺 assert 时不算已实现 —— check-oracle 会把它报成错，这里不替它放行。
  const delegated = [...code.matchAll(DELEGATED_CALL)].map((m) => m[2])
  const delegatedChecked = delegated.filter((id) => !catalogAssert || catalogAssert(id))
  assertionCount += delegatedChecked.length

  return {
    suspended,
    suspendKind,
    assertionCount,
    mustCount: countCalls(code, MUST_CALL),
    hasAssertion: assertionCount > 0,
    implemented: !suspended && assertionCount > 0,
    delegatedIds: delegated,
    isKnownDefect: /\bblocked\.knownDefect\s*\(|\btest\.fail\s*\(/.test(code)
  }
}

/**
 * 扫描整个 specs 目录。
 * 返回的 `cases` 以编号为键：同一编号多实例（参数化）时「任一实例已实现即视为已实现」，
 * 与覆盖率口径一致——参数化实例同进同退。
 *
 * @param {string} specsDir
 * @param {{ catalogAssert?: (id: string) => boolean }} [opts]
 *   catalogAssert 判定「清单里该编号是否带 assert」。不传时退化为「只认字面断言」，
 *   调用方应尽量传（check-execution-coverage / check-assertion-strength 都从清单构造）。
 */
export function scanSpecs(specsDir, opts = {}) {
  const catalogAssert = opts.catalogAssert
  const files = walkSpecs(specsDir)
  const cases = new Map()
  const duplicates = []
  for (const file of files) {
    for (const c of readCases(fs.readFileSync(file, 'utf8'), file)) {
      const info = { ...c, ...classifyCase(c.body, catalogAssert) }
      const prev = cases.get(c.id)
      if (prev) {
        duplicates.push({ id: c.id, file })
        if (info.implemented) cases.set(c.id, info)
        continue
      }
      cases.set(c.id, info)
    }
  }
  return { files, cases, duplicates }
}

/** 汇总口径：所有报数都从这里出，避免两个脚本各算一遍 */
export function summarize(scan) {
  const all = [...scan.cases.values()]
  const implemented = all.filter((c) => c.implemented)
  const suspended = all.filter((c) => c.suspended)
  const byKind = { notImplemented: 0, missingSample: 0, knownDefect: 0, locatorDrift: 0, skeleton: 0 }
  for (const c of suspended) {
    if (c.suspendKind in byKind) byKind[c.suspendKind] += 1
    else byKind.skeleton += 1
  }
  return {
    total: all.length,
    implemented: implemented.length,
    implementedIds: implemented.map((c) => c.id).sort(),
    suspended: suspended.length,
    byKind,
    files: scan.files.length,
    duplicates: scan.duplicates
  }
}

/** 给人看的一句话，qa:check 各步与文档统一引用它 */
export function describe(summarizeResult) {
  const { total, implemented, suspended, byKind } = summarizeResult
  const parts = [
    `已实现 ${implemented}`,
    `挂起 ${suspended}（blocked ${byKind.notImplemented + byKind.missingSample + byKind.knownDefect + byKind.locatorDrift} / 骨架 ${byKind.skeleton}）`
  ]
  return `用例 ${total} 条｜${parts.join('｜')}`
}
