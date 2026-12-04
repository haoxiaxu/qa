/**
 * 「本版本必测用例集合」的唯一来源。
 *
 * 为什么需要它：原门禁只比 `discovered >= expectedTests`，而 `expectedTests` 是手填数字。
 * 实测可被 21 条无关用例（ZZ-01..ZZ-21）全部通过而放行——数量对、内容全错。
 *
 * 现在改为从三处交叉验证，任一处不一致即视为配置错误：
 *   1) spec 源码里实际声明的编号（真相）
 *   2) 该版本标签（如 @180）下应有的编号（选集）
 *   3) 该版本的 known-failures / known-skips 清单引用的编号（台账）
 *
 * 用法上，`--version 1.8.0` 同时决定：读哪份清单、核哪组必测集合。
 */
import fs from 'node:fs'
import path from 'node:path'
import { idOf } from './case-id.mjs'
import { VERSIONS } from '../../config/project.mjs'

/**
 * 版本 → 标签的唯一来源在 config/project.mjs 的 VERSIONS[].requiredTag。
 * 这里只负责把标签字符串拆成 tokens，并和 spec 源码交叉验证。
 *
 * 值可以是空格分隔的多个标签，表示该版本必测集合是这几个标签的并集。
 * 只在确有需要时使用（目前只有 1.8.0-r），不要为了"多挂一点"就随手加。
 */
export const VERSION_TAG = Object.fromEntries(
  Object.entries(VERSIONS).map(([version, profile]) => [version, profile.requiredTag])
)

/** 把 VERSION_TAG 的值拆成标签数组（兼容历史上的单标签字符串） */
function tagTokens(tag) {
  return String(tag || '')
    .split(/\s+/)
    .filter(Boolean)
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

/**
 * 扫 spec 源码，把每个编号归属到它所在的 describe 标题链上。
 * 只做「文本层」判定：编号声明行之前最近的若干 describe(...) 标题，
 * 够用来判断该用例属于哪个版本标签，不追求 AST 精确。
 */
export function scanSpecs(rootDir) {
  const specsDir = path.join(rootDir, 'specs')
  if (!fs.existsSync(specsDir)) throw new Error(`specs 目录不存在：${specsDir}`)

  const files = specFiles(specsDir)
  /** @type {{ id: string, file: string, tags: string[] }[]} */
  const found = []

  for (const file of files) {
    const src = fs.readFileSync(file, 'utf8')
    const rel = path.relative(rootDir, file).replace(/\\/g, '/')

    // describe 标题出现的位置及其标签，用于给后面的 test 归属标签
    const describes = [...src.matchAll(/test\.describe\(\s*(['"`])([\s\S]*?)\1/g)].map((m) => ({
      at: m.index,
      tags: [...m[2].matchAll(/@[A-Za-z0-9_]+/g)].map((x) => x[0])
    }))

    for (const m of src.matchAll(/test(?:\.(?:only|fail|skip|fixme))?\(\s*(['"`])([\s\S]*?)\1/g)) {
      const title = m[2]
      // 这里拿到的是纯标题（不含 test(...) 包装），必须用 idOf 而不是 declaredIds
      const id = idOf(title)
      if (!id) continue
      // 该 test 前面最近的 describe 决定它的标签
      let tags = []
      for (const d of describes) {
        if (d.at < m.index) tags = d.tags
      }
      // 标题自身也可能带标签
      tags = [...new Set([...tags, ...[...title.matchAll(/@[A-Za-z0-9_]+/g)].map((x) => x[0])])]
      found.push({ id, file: rel, tags, kind: 'test' })
    }

    // 数据驱动用例：编号写在 cases 数组的 id 字段里，标题里没有编号。
    // 例如 capabilities.spec.ts 的 CAP-01..12。这类用例的标签取所属 describe。
    // 特例：数组定义在 describe 之前时（capabilities.spec.ts 就是这种写法），
    // id 字面量前面没有任何 describe，会漏标签；当该文件只有一个 describe 时回退到它。
    for (const m of src.matchAll(/\bid:\s*(['"`])([A-Z][A-Z0-9]*(?:-[A-Z0-9]+)*-[A-Z]?\d{2}[a-z]?)\1/g)) {
      const id = m[2]
      let tags = []
      for (const d of describes) {
        if (d.at < m.index) tags = d.tags
      }
      if (!tags.length && describes.length === 1) tags = describes[0].tags
      found.push({ id, file: rel, tags: [...new Set(tags)], kind: 'data-driven' })
    }
  }
  return found
}

/**
 * 计算某版本应有的必测编号集合。
 * 返回 { ids, problems }：problems 非空说明配置本身有问题，门禁应 BLOCK。
 */
export function requiredSet(rootDir, version, knownFailures, knownSkips) {
  const problems = []
  const tag = VERSION_TAG[version]
  if (!tag) problems.push(`未登记版本 ${version} 对应的标签（见 scripts/lib/required-set.mjs 的 VERSION_TAG）`)
  const tokens = tagTokens(tag)

  const scanned = scanSpecs(rootDir)

  const tagged = tag ? scanned.filter((s) => s.tags.some((t) => tokens.includes(t))).map((s) => s.id) : []
  const taggedSet = new Set(tagged)

  /**
   * 重复编号：同一编号在当前必测集合里被声明多次，说明复制粘贴出了错，也会让「集合」失去意义。
   *
   * 只对**必测集合内**的编号查重，不对全仓库查重。原因：参数化用例共用编号是正常写法
   * （r180-trimary.spec.ts 的 AIA-A02 按 16 个指标码展开），这类编号在集合外，
   * 全仓库查重会把它们误判成配置错误并阻断整个门禁——这正是 AIA-A01..A16 曾经
   * 被排除在门禁之外的直接原因。
   */
  const counts = new Map()
  for (const s of scanned) {
    if (!taggedSet.has(s.id)) continue
    counts.set(s.id, (counts.get(s.id) || 0) + 1)
  }
  const duplicated = [...counts.entries()].filter(([, n]) => n > 1).map(([id, n]) => `${id}(×${n})`)
  if (duplicated.length) problems.push(`必测集合内用例编号重复声明：${duplicated.join('、')}`)

  // 清单引用的编号必须真实存在。允许把「仍未实现」的编号放在 unimplemented /
  // unimplementedSkips 段里单独管理，但**不允许**把它们混进 failures/skips——
  // 那会让清单看起来登记了缺口，实际门禁永远等不到该用例。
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
    problems.push(
      `清单引用了 spec 中不存在的编号（幽灵编号，必须移到 unimplemented 段或删除）：${ghosts.join('、')}`
    )
  }
  if (misplaced.length) {
    problems.push(`编号已实现却仍留在 unimplemented 段：${misplaced.join('、')}`)
  }

  // 清单登记了、但该版本标签下并没有这条用例：多数是版本归属写错，但也可能是
  // 「同版本、另一个标签族」的用例（如 PC-04b 属 @content，仍是 1.8.0 的缺口）。
  // 因此只提示、不阻断，真正阻断的是幽灵编号。
  const ledgerNotInTag = ledgerIds.filter((id) => allSpecIds.has(id) && !taggedSet.has(id))
  const offTagWarnings =
    tag && ledgerNotInTag.length
      ? [`清单中这些编号存在但不带 ${tag}（属其它标签族，不计入本版本必测集合）：${ledgerNotInTag.join('、')}`]
      : []

  // 数字必须与集合一致，禁止手填
  const declared = Number(knownFailures.caseCount || 0)
  if (declared && taggedSet.size && declared !== taggedSet.size) {
    problems.push(`caseCount=${declared} 与 ${tag} 实际集合 ${taggedSet.size} 条不一致`)
  }

  return { ids: taggedSet, problems, warnings: offTagWarnings, tag, scanned, unimplementedIds }
}
