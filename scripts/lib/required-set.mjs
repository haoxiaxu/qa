/**
 * 「本版本必测用例集合」的唯一来源。
*  从三处交叉验证，任一处不一致即视为配置错误：
 *   1) spec 源码里实际声明的编号（真相）
 *   2) 该版本标签（如 @181）下应有的编号（选集）
 *   3) 该版本的 known-failures / known-skips 清单引用的编号（台账）
 *
 * ══ 版本标签规则（2026-12-04 简化）══
 *
 * **一个版本一个标签，一对一。** 比如 1.8.1 ↔ @181、1.8.0-r ↔ @r180、1.7 ↔ @170。
 *

 *
 * 现在端层由 @api / @ui / @track 表达，版本只由 @<version> 表达，两者正交。
 * 参数化用例的重复编号问题改由「必须显式认领实例数」处理（见 requirementOf 的
 * duplicateInstances 与台账的 instanceCount），不再靠拆分标签绕过。
 */
import fs from 'node:fs'
import path from 'node:path'
import { idOf, CASE_ID_BODY } from './case-id.mjs'
import { VERSIONS } from '../../config/project.mjs'
import { MODULE_PREFIXES } from '../../config/modules.mjs'
import { expandCatalog } from './catalog.mjs'

/**
 * 版本 → 版本标签。每个值必须是**单个**标签（不接受空格分隔的多标签）。
 * 这是有意的：多标签意味着「一个版本对应多个必测集合」，会让集合边界变得不可言说。
 */
export const VERSION_TAG = Object.fromEntries(
  Object.entries(VERSIONS).map(([version, profile]) => [version, profile.requiredTag])
)

/** 校验版本标签配置本身：单标签、以 @ 开头、全局不重复 */
export function validateVersionTags() {
  const problems = []
  const seen = new Map()
  for (const [version, tag] of Object.entries(VERSION_TAG)) {
    const t = String(tag || '').trim()
    if (!t) {
      problems.push(`${version}: requiredTag 为空`)
      continue
    }
    if (/\s/.test(t)) {
      problems.push(`${version}: requiredTag "${t}" 含空格。一个版本只能有一个标签，端层请用 @api/@ui/@track`)
    }
    if (!t.startsWith('@')) problems.push(`${version}: requiredTag "${t}" 必须以 @ 开头`)
    if (seen.has(t)) problems.push(`标签 ${t} 被 ${seen.get(t)} 与 ${version} 同时使用`)
    seen.set(t, version)
  }
  return problems
}

/** 递归收集 specs 下所有 .spec.ts */
function specFiles(dir) {
  const out = []
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) out.push(...specFiles(full))
    else if (entry.name.endsWith('.spec.ts')) out.push(full)
  }
  return out
}

/** 取标题里的标签 */
function tagsOf(text) {
  return [...String(text).matchAll(/@[A-Za-z0-9_]+/g)].map((x) => x[0])
}

/**
 * 用例声明行的解析：`test('编号 标题 @标签…')` / `apiTest('…')` / `apiTest.fixme('…')`。
 * 分组：1 = 引号（单/双/反引号），2 = 用例编号，3 = 标题其余部分（用于取标签）。
 * 编号部分引用 case-id.mjs 的 BODY，不在这里重写一遍模块前缀。
 *
 * 必须认反引号：参数化用例的标题里内嵌 `${p.label}`，只能用模板字符串写，
 * 早先只认单/双引号，于是参数化用例整条从必测集合里静默消失。
 */
const TEST_DECL_PATTERN =
  `\\b(?:test|[a-zA-Z]+Test)(?:\\.(?:only|fail|skip|fixme|todo))?\\(\\s*(['"\`])(${CASE_ID_BODY})[\\s\\S]{0,2}?([^'"\`]*?)\\1`

/**
 * 扫 spec 源码，把每个编号归属到它所在的 describe 标题链上。
 * 只做「文本层」判定：编号声明行之前最近的若干 describe(...) 标题，
 * 够用来判断该用例属于哪个版本标签，不追求 AST 精确。
 */
export function scanSpecs(rootDir) {
  const specsDir = path.join(rootDir, 'specs')
  if (!fs.existsSync(specsDir)) throw new Error(`specs 目录不存在：${specsDir}`)

  const files = specFiles(specsDir)
  /** @type {{ id: string, file: string, tags: string[], kind: string }[]} */
  const found = []

  for (const file of files) {
    const src = fs.readFileSync(file, 'utf8')
    const rel = path.relative(rootDir, file).replace(/\\/g, '/')

    /** 每个文件独立的 describe 列表：`test.describe('标题 @181', …)` 的标题标签是版本归属的唯一依据 */
    const describes = [...src.matchAll(/test\.describe\(\s*(['"`])([\s\S]*?)\1/g)].map((m) => ({
      at: m.index,
      tags: tagsOf(m[2])
    }))

    /**
     * 把源码里所有用例声明抽出来（编号 + 标题标签）。
     *
     * 必须**每个文件新建**一个 RegExp：带 `g` 的正则在 `exec`/`matchAll` 之间
     * 共享 `lastIndex`，复用同一个实例会让后续文件静默跳过若干条声明
     * （曾导致参数化用例的 5 个实例只被认出 1 个）。
     */
    const decls = [...src.matchAll(new RegExp(TEST_DECL_PATTERN, 'g'))]
    const declIds = new Set(decls.map((m) => m[2]))

    /**
     * 用例声明行有两种写法：
     *   - `test('AI-001 …')`   —— 界面/埋点用例，用 ui fixture
     *   - `apiTest('AI-004 …')` —— 接口用例，用 api fixture（`import { test as apiTest }`）
     *
     * **必须同时认**：早先这里只写死 `test(`，于是 52 条 `apiTest(` 声明的接口用例
     * 全部扫不到，必测集合从 168 静默缩到 116 —— 门禁照样「通过」，因为它比的是
     * 自己扫出来的集合。现在统一复用 case-id.mjs 的 TEST_DECL，编号规则只此一份。
     */
    for (const m of decls) {
      const id = m[2]
      let tags = []
      for (const d of describes) if (d.at < m.index) tags = d.tags
      tags = [...new Set([...tags, ...tagsOf(m[3])])]
      // 反引号声明 = 标题里内嵌 ${p.label}，通常写在 for 循环里，运行期才展开成 N 个实例。
      // 文本层只数得到 1 处，实例数对账时要认这一点，否则每条参数化用例都会报「少了 4 个声明」。
      found.push({ id, file: rel, tags, kind: 'test', template: m[1] === '`' })
    }

    // 数据驱动用例：编号只写在 cases 数组的 id 字段里，标题里没有编号。
    // 判据是「该编号没有任何 test(...) 声明」，否则参数化用例的 `id: 'AI-004'`
    // 会被重复计一次，实例数凭空翻倍。
    for (const m of src.matchAll(/\bid:\s*(['"`])([A-Z]{2,10}-\d{3})\1/g)) {
      const id = m[2]
      if (declIds.has(id)) continue
      let tags = []
      for (const d of describes) if (d.at < m.index) tags = d.tags
      if (!tags.length && describes.length === 1) tags = describes[0].tags
      found.push({ id, file: rel, tags: [...new Set(tags)], kind: 'data-driven' })
    }
  }
  return found
}

/**
 * 计算某版本应有的必测编号集合。
 * 返回 { ids, problems, warnings, instances }：problems 非空说明配置本身有问题，门禁应 BLOCK。
 */
export function requiredSet(rootDir, version, knownFailures, knownSkips) {
  const problems = validateVersionTags()
  const warnings = []
  const tag = VERSION_TAG[version]
  if (!tag) problems.push(`未登记版本 ${version} 对应的标签（见 config/project.mjs 的 VERSIONS[].requiredTag）`)

  const scanned = scanSpecs(rootDir)
  /** 编号 → 清单声明的实例数 */
  const catalogInstances = new Map(expandCatalog().map((c) => [c.id, c.instances]))
  const matches = (s) => tag && s.tags.includes(String(tag).trim())

  const taggedList = scanned.filter(matches)
  const taggedIds = taggedList.map((s) => s.id)
  const taggedSet = new Set(taggedIds)

  /**
   * 重复编号：同一编号在当前必测集合里被声明多次。
   *
   * 参数化用例共用编号是正常写法（`AI-28` 按 16 个指标码展开）。这里**不判错**，
   * 而是统计实例数并交给台账认领：台账里该编号必须声明 instanceCount ≥ 实际实例数，
   * 否则门禁判「未认领的重复实例」。这样既允许参数化，又不给「一批同名实例里
   * 偷偷红一条也被算作已登记」留口子。
   */
  const counts = new Map()
  for (const id of taggedIds) counts.set(id, (counts.get(id) || 0) + 1)
  const instances = new Map([...counts.entries()].filter(([, n]) => n > 1))

  /**
   * 参数化实例数与清单对账。
   *
   * 清单（config/case-catalog.mjs）是唯一事实源：它说某条用例有几组 params，
   * 源码里就必须有同样多个同名声明。少一个 = 数据组丢了，多一个 = 标题被复制粘贴，
   * 两种都会让「实例数」与台账认领数悄悄错位，所以在门禁里当错误处理。
   */
  for (const [id, actual] of instances) {
    const declared = catalogInstances.get(id)
    if (declared === undefined) {
      problems.push(`${id} 在 spec 里声明了 ${actual} 个同名实例，但用例清单里没有对应的 params`)
    } else if (declared !== actual) {
      problems.push(`${id} 的实例数不一致：清单 params ${declared} 组，spec 实际声明 ${actual} 个`)
    }
  }
  for (const [id, declared] of catalogInstances) {
    if (declared > 1 && !instances.has(id)) {
      const single = taggedList.find((s) => s.id === id)
      // 循环生成（标题是模板字符串）：实例数在运行期展开，文本层只看到 1 处声明是正常的。
      // 这里降级为提醒——真正的护栏在运行期：实例数由 Playwright 报出的同名用例数决定，
      // 少展开一个会在「expected/instanceCount」核对与台账认领处暴露。
      if (single?.template) {
        warnings.push(`${id} 参数化由循环生成，文本层只看到 1 处声明（清单 ${declared} 组）；实例数以运行期为准`)
        continue
      }
      problems.push(`${id} 清单声明了 ${declared} 组 params，但 spec 里只找到 1 个声明（或全被别的标签覆盖）`)
    }
  }

  // 清单引用的编号必须真实存在。允许把「仍未实现」的编号放在 unimplemented 段里
  // 单独管理，但**不允许**把它们混进 failures/skips——那会让清单看起来登记了缺口，
  // 实际门禁永远等不到该用例。
  const unimplementedIds = new Set([
    ...((knownFailures.unimplemented && knownFailures.unimplemented.items) || []).map((x) => x.plannedId),
    ...((knownSkips.unimplementedSkips && knownSkips.unimplementedSkips.items) || []).map((x) => x.plannedId)
  ])

  const ledgerIds = [
    ...(knownFailures.failures || []).map((x) => x.id),
    ...(knownFailures.knownDefects || []).map((x) => x.id),
    ...(knownSkips.skips || []).map((x) => x.id)
  ].filter(Boolean)

  const allSpecIds = new Set(scanned.map((s) => s.id))
  const ghosts = ledgerIds.filter((id) => !allSpecIds.has(id))
  const misplaced = ledgerIds.filter((id) => unimplementedIds.has(id) && allSpecIds.has(id))

  if (ghosts.length) {
    problems.push(`清单引用了 spec 中不存在的编号（幽灵编号，必须移到 unimplemented 段或删除）：${ghosts.join('、')}`)
  }
  if (misplaced.length) {
    problems.push(`编号已实现却仍留在 unimplemented 段：${misplaced.join('、')}`)
  }

  // 台账里出现、但该版本标签下没有的编号：多数是版本归属写错，
  // 但也可能是「别的版本标签」下的用例。只提示、不阻断，真正阻断的是幽灵编号。
  const ledgerNotInTag = ledgerIds.filter((id) => allSpecIds.has(id) && !taggedSet.has(id))
  if (ledgerNotInTag.length) {
    warnings.push(`清单中这些编号存在但不带 ${tag}（属其它版本标签，不计入本版本必测集合）：${ledgerNotInTag.join('、')}`)
  }

  // 数字必须与集合一致，禁止手填
  const declared = Number(knownFailures.caseCount || 0)
  if (declared && taggedSet.size && declared !== taggedSet.size) {
    problems.push(`caseCount=${declared} 与 ${tag} 实际集合 ${taggedSet.size} 条不一致`)
  }

  return { ids: taggedSet, problems, warnings, tag, scanned, unimplementedIds, instances, catalogInstances }
}

/**
 * 模块分布统计：每个前缀下有多少条、落在哪些文件。
 * 用途是用例表分组与「新增页面该往哪个模块加」的提示。
 */
export function moduleCoverage(scanned) {
  const out = new Map()
  for (const prefix of MODULE_PREFIXES) out.set(prefix, { ids: new Set(), files: new Set() })
  for (const s of scanned) {
    const prefix = s.id.split('-')[0]
    const entry = out.get(prefix)
    if (!entry) continue
    entry.ids.add(s.id)
    entry.files.add(s.file)
  }
  return out
}
